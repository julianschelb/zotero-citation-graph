// The scenario runner decides what a native test run reports. Drive it without Zotero:
// a profile check that protects real libraries, a report for every ending and waits that explain a timeout.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

// Every delay ends after a few milliseconds. `requested` keeps what the runner asked for.
function launch({ scenario, prefs = {}, window: mainWindow = { ZoteroPane: {}, Zotero_Tabs: {} }, ...layout }) {
	const { data = "/run/data", profile = "/run/profile", sync = false } = layout;
	const written = new Map(), logged = [], requested = [], pending = new Set();
	let quits = 0, loaded = 0;
	const context = vm.createContext({
		setTimeout(callback, ms, ...args) {
			requested.push(ms);
			const timer = setTimeout(() => { pending.delete(timer); callback(...args); }, Math.min(ms, 5));
			pending.add(timer);
			return timer;
		},
		clearTimeout(timer) { pending.delete(timer); clearTimeout(timer); },
		atob,
		Zotero: {
			DataDirectory: { dir: data }, Prefs: { get: name => name === "sync.autoSync" ? sync : undefined },
			File: { pathToFile: path => path }, getMainWindow: () => mainWindow, logError: error => logged.push(error.message)
		},
		Services: {
			io: { newFileURI: path => ({ spec: "file://" + path }) },
			scriptloader: { loadSubScriptWithOptions(url, { target }) { loaded++; target.scenario = scenario; } },
			startup: { eForceQuit: 3, quit: () => quits++ }
		},
		IOUtils: {
			makeDirectory() {}, write: (path, bytes) => written.set(path, bytes),
			writeJSON: (path, value) => written.set(path, JSON.parse(JSON.stringify(value)))
		},
		PathUtils: {
			profileDir: profile, join: (...parts) => parts.join("/"),
			parent: path => path.slice(0, path.lastIndexOf("/")), filename: path => path.slice(path.lastIndexOf("/") + 1)
		},
		CitationGraph: {}, CitationGraphResolver: { dir: data + "/citation-graph" }
	});
	loadScript(context, "dev/runner.js");
	const dev = context.CitationGraphDev;
	const plugin = { rootURI: "resource://test/", log() {}, pref: (name, fallback) => prefs[name] ?? fallback };
	const report = () => written.get(data + "/citation-graph/dev/report.json");
	return {
		dev, written, logged, requested, pending, report,
		quits: () => quits, loaded: () => loaded,
		run: () => dev.run(plugin, "/checkout/dev/scenarios/citations.js")
	};
}
const isolated = { devDataDir: "/run/data", devQuit: true };

// Scenarios create items and change tags. Refuse every profile that is not a throwaway one.
for (const unsafe of [
	{ prefs: {} },
	{ prefs: { devDataDir: "/Users/me/Zotero" } },
	{ prefs: isolated, data: "/Users/me/Zotero" },
	{ prefs: isolated, profile: "/Users/me/Library/Application Support/Zotero/Profiles/default" },
	{ prefs: { devDataDir: "/run/library" }, data: "/run/library" },
	{ prefs: isolated, sync: true },
	{ prefs: isolated, sync: null }
]) {
	const zotero = launch({ scenario() { assert.fail("ran in an everyday profile"); }, ...unsafe });
	await assert.rejects(zotero.run(), /Scenarios require isolated sibling profile and data folders/);
	assert.deepEqual([zotero.loaded(), zotero.written.size, zotero.quits()], [0, 0, 0]);
}
// macOS reports the same temporary folder with and without /private.
{
	const zotero = launch({ scenario() {}, prefs: { ...isolated, devDataDir: "/private/tmp/run/data" }, data: "/tmp/run/data", profile: "/tmp/run/profile" });
	await zotero.run();
	assert.deepEqual(zotero.written.get("/tmp/run/data/citation-graph/dev/report.json").steps, []);
}

// A scenario that ends is reported with its steps, and nothing keeps waiting for it.
{
	const zotero = launch({
		prefs: isolated,
		async scenario(dev) {
			dev.ok("seed", { pdfs: 2 });
			assert.equal(await dev.step("returns its detail", () => 7), 7);
			assert.equal(await dev.step("records a throw and continues", () => { throw new Error("broken"); }), undefined);
			await dev.step("no detail", async () => {});
		}
	});
	await zotero.run();
	const report = zotero.report();
	assert.equal(report.scenario, "/checkout/dev/scenarios/citations.js");
	assert.ok(Date.parse(report.finished) >= Date.parse(report.started));
	assert.deepEqual(report.steps, [
		{ name: "seed", ok: true, detail: { pdfs: 2 } },
		{ name: "returns its detail", ok: true, detail: 7 },
		{ name: "records a throw and continues", ok: false, error: "broken" },
		{ name: "no detail", ok: true, detail: null }
	]);
	assert.deepEqual(zotero.logged, ["broken"]);
	assert.equal(zotero.quits(), 1);
	assert.ok(zotero.requested.includes(600000), "ten minutes unless the launcher sets another limit");
	assert.equal(zotero.pending.size, 0);
}

// An interactive demo stays open unless the scenario asks to quit.
for (const [scenario, quits] of [[() => {}, 0], [dev => dev.quit(), 1]]) {
	const zotero = launch({ scenario, prefs: { devDataDir: "/run/data" } });
	await zotero.run();
	assert.equal(zotero.quits(), quits);
}

// An error outside a step ends the scenario but still produces a report.
{
	const zotero = launch({ prefs: isolated, async scenario(dev) { dev.ok("seed"); throw new Error("lost the tab"); } });
	await zotero.run();
	assert.deepEqual(zotero.report().steps.map(step => [step.name, step.ok, step.error]),
		[["seed", true, undefined], ["scenario", false, "lost the tab"]]);
	assert.deepEqual([zotero.quits(), zotero.pending.size], [1, 0]);
}
{
	const zotero = launch({ prefs: isolated, scenario: undefined });
	await zotero.run();
	assert.match(zotero.report().steps[0].error, /scenario is not a function/);
}
{
	const zotero = launch({ prefs: isolated, scenario() {}, window: null });
	zotero.dev.until = async (fn, timeout, what) => { throw new Error("timed out waiting for " + what); };
	await zotero.run();
	assert.deepEqual(zotero.report().steps, [{ name: "scenario", ok: false, error: "timed out waiting for main window" }]);
}

// A scenario that hangs is given up after the launcher's limit: the report names it and Zotero quits.
{
	const canvas = {
		getContext: () => ({ scale() {}, drawWindow() {} }),
		toDataURL: () => "data:image/png;base64," + btoa("PNG")
	};
	const window = { ZoteroPane: {}, Zotero_Tabs: {}, innerWidth: 4, innerHeight: 3, document: { createElementNS: () => canvas } };
	const zotero = launch({ prefs: { ...isolated, devTimeout: 1680000 }, window, async scenario(dev) { dev.ok("seed"); await new Promise(() => {}); } });
	await zotero.run();
	assert.deepEqual(zotero.report().steps.map(step => [step.name, step.ok, step.error]),
		[["seed", true, undefined], ["scenario", false, "still running after 28 minutes"]]);
	assert.ok(zotero.requested.includes(1680000) && !zotero.requested.includes(600000));
	assert.deepEqual([...zotero.written.get("/run/data/citation-graph/dev/failure-hung.png")], [80, 78, 71]);
	assert.deepEqual([canvas.width, canvas.height, zotero.quits(), zotero.pending.size], [4, 3, 1, 0]);
}
// The picture is optional. Without a window to draw, the report is still written.
for (const devTimeout of [undefined, 0, -5, "soon"]) {
	const zotero = launch({ prefs: { ...isolated, devTimeout }, scenario: () => new Promise(() => {}) });
	await zotero.run();
	assert.deepEqual(zotero.report().steps, [{ name: "scenario", ok: false, error: "still running after 10 minutes" }]);
	assert.deepEqual([zotero.written.size, zotero.quits()], [1, 1]);
}

// Waiting returns the first truthy value. A timeout names the condition and, when the last attempt threw, why.
{
	const { dev } = launch({ scenario() {} });
	const answers = [0, () => { throw new Error("frame.doc is null"); }, null, "ready", "late"];
	const next = () => {
		const answer = answers.shift();
		return typeof answer === "function" ? answer() : answer;
	};
	assert.equal(await dev.until(next), "ready");
	assert.deepEqual(answers, ["late"]);
	await assert.rejects(dev.until(() => false, 20), { message: "timed out waiting for condition" });
	await assert.rejects(dev.until(() => null, 20, "#search"), { message: "timed out waiting for #search" });
	await assert.rejects(dev.until(() => { throw new Error("frame.doc is null"); }, 20, "#search"),
		{ message: "timed out waiting for #search: frame.doc is null" });
	await assert.rejects(dev.until(async () => { throw "closed"; }, 20), { message: "timed out waiting for condition: closed" });
	// An error while the page loads is not the reason once the page answers. Allow time for a second attempt.
	let attempts = 0;
	await assert.rejects(dev.until(() => { if (!attempts++) throw new Error("loading"); }, 300, "a row"),
		{ message: "timed out waiting for a row" });
	assert.ok(attempts > 1);
}

// Local content remains available offline. Even swallowed requests count,
// and a failed scenario must restore the host's network hooks.
{
	const io = { offline: false };
	const observers = new Set();
	const obs = { addObserver: fn => observers.add(fn), removeObserver: fn => observers.delete(fn) };
	const request = (method, url) => url;
	const getJSON = () => null;
	const resolver = { getJSON };
	const HTTP = { request };
	const context = vm.createContext({ Services: { io, obs }, Zotero: { HTTP } });
	loadScript(context, "dev/runner.js");
	const dev = context.CitationGraphDev;
	dev.plugin = { resolver: () => resolver };
	dev.report = { steps: [] };
	await dev.offline(async () => {
		assert.equal(io.offline, true);
		assert.equal(await HTTP.request("GET", "file:///test.pdf"), "file:///test.pdf");
	});
	assert.deepEqual(JSON.parse(JSON.stringify(dev.report.steps[0].detail)), { catalogue: 0, http: 0, channels: 0 });
	await assert.rejects(dev.offline(async () => {
		await assert.rejects(resolver.getJSON(), /Unexpected catalogue request/);
		await assert.rejects(HTTP.request("GET", "https://example.invalid"), /Unexpected HTTP request/);
		for (const notify of observers) notify();
	}), /"catalogue":1,"http":1,"channels":1/);
	await assert.rejects(dev.offline(() => { throw Error("failed read"); }), /failed read/);
	assert.equal(dev.report.steps.length, 1);
	assert.equal(io.offline, false);
	assert.equal(HTTP.request, request);
	assert.equal(resolver.getJSON, getJSON);
	assert.equal(observers.size, 0);
}
console.log("ok - the scenario runner refuses everyday profiles, reports hung and failed scenarios and explains timeouts");
