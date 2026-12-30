// Zotero can disable and enable a plugin again before its previous lifecycle call has finished.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function deferred() {
	let resolve;
	const promise = new Promise(finish => { resolve = finish; });
	return { promise, resolve };
}

// Each instance records what it did, so the order across instances can be compared.
function loadBootstrap(makePlugin) {
	const protocol = { QueryInterface() { return this; }, setSubstitution() {} };
	const errors = [];
	const sandbox = vm.createContext({
		Components: { interfaces: {} },
		Services: { io: { getProtocolHandler: () => protocol, newURI: url => url }, scriptloader: {} },
		Zotero: { debug() {}, logError: error => errors.push(error.message) }
	});
	vm.runInContext(readFileSync(new URL("../bootstrap.js", import.meta.url), "utf8"), sandbox);
	sandbox.Services.scriptloader.loadSubScriptWithOptions = source => {
		if (source.endsWith("/plugin.js")) sandbox.CitationGraph = makePlugin();
	};
	return { sandbox, errors, start: () => sandbox.startup({ rootURI: "resource://test/", version: "test" }) };
}

const scenarios = {
	async "a disable during startup waits for the controls it has to remove"() {
		const log = [], registering = deferred();
		const { sandbox, errors, start } = loadBootstrap(() => ({
			async startup() {
				log.push("startup begins");
				await registering.promise;
				log.push("controls registered");
			},
			async shutdown() { log.push("controls removed"); }
		}));
		const starting = start();
		await new Promise(setImmediate);
		const stopping = sandbox.shutdown();
		await new Promise(setImmediate);
		assert.deepEqual(log, ["startup begins"]);
		registering.resolve();
		await Promise.all([starting, stopping]);
		assert.deepEqual(log, ["startup begins", "controls registered", "controls removed"]);
		assert.equal(sandbox.CitationGraph, undefined);
		assert.deepEqual(errors, []);
	},

	async "disable, enable and disable again leaves the plugin disabled"() {
		const log = [], draining = deferred();
		const { sandbox, errors, start } = loadBootstrap(() => ({
			startup() { log.push("second instance starts"); },
			async shutdown() { log.push("second instance stops"); }
		}));
		sandbox.CitationGraph = { shutdown() {
			log.push("first instance stops");
			return draining.promise;
		} };
		const calls = [sandbox.shutdown(), start(), sandbox.shutdown()];
		assert.deepEqual(log, ["first instance stops"], "a shutdown that finds nothing running starts at once");
		draining.resolve();
		await Promise.all(calls);
		assert.deepEqual(log, ["first instance stops", "second instance starts", "second instance stops"]);
		assert.equal(sandbox.CitationGraph, undefined);
		assert.deepEqual(errors, []);
	},

	async "a failed startup reports its error and lets the next calls run"() {
		let starts = 0;
		const { sandbox, start } = loadBootstrap(() => ({
			startup() {
				if (++starts === 1) throw new Error("broken startup");
			},
			async shutdown() {}
		}));
		const failing = start();
		const calls = [sandbox.shutdown(), start()];
		await assert.rejects(failing, /broken startup/);
		await Promise.all(calls);
		assert.equal(starts, 2);
		assert.equal(typeof sandbox.CitationGraph?.startup, "function");
	}
};

for (const [description, test] of Object.entries(scenarios)) {
	try {
		await test();
		console.log("ok - " + description);
	}
	catch (error) {
		console.error("failed - " + description, String(error).slice(0, 300));
		process.exitCode = 1;
	}
}
