// Lifecycle contract for the shared sandbox Zotero can reuse immediately after disabling a plugin.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const errors = [], resources = [];
const protocol = {
	QueryInterface() { return this; },
	setSubstitution(name, value) { resources.push([name, value]); }
};
const environment = vm.createContext({
	Components: { interfaces: {} },
	Services: { io: { getProtocolHandler: () => protocol, newURI: url => url }, scriptloader: {} },
	Zotero: { debug() {}, logError: error => errors.push(error.message) }
});
vm.runInContext(readFileSync(new URL("../bootstrap.js", import.meta.url), "utf8"), environment);

let starts = 0;
const fresh = { startup() { starts++; } };
environment.Services.scriptloader.loadSubScriptWithOptions = source => {
	if (source.endsWith("/plugin.js")) environment.CitationGraph = fresh;
};
let rejectStop;
environment.CitationGraphReader = {};
environment.CitationGraphLibraryReader = {};
environment.CitationGraph = { shutdown: () => new Promise((resolve, reject) => { rejectStop = reject; }) };
const stopping = environment.shutdown();
const restarting = environment.startup({ rootURI: "resource://test/", version: "next" });
assert.equal(starts, 0);
rejectStop(new Error("broken cleanup"));
await stopping;
await restarting;
assert.equal(starts, 1);
assert.deepEqual(errors, ["broken cleanup"]);
assert.equal(environment.CitationGraphReader, undefined);
assert.equal(environment.CitationGraphLibraryReader, undefined);
assert.deepEqual(resources, [["citationgraph", null], ["citationgraph", "resource://test/content/"]]);
assert.equal(environment.CitationGraph, fresh);
console.log("ok - re-enable waits for cleanup and survives a rejected shutdown");
