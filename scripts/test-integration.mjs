#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let observer;
let invalidations = 0;
const context = vm.createContext({
	Zotero: { Notifier: { registerObserver(value) { observer = value; return 1; } } },
	CitationGraphResolver: { _libraryIndex: { clear() { invalidations++; } } },
	setTimeout, clearTimeout
});
vm.runInContext(readFileSync(new URL("../src/plugin.js", import.meta.url), "utf8"), context);
vm.runInContext(readFileSync(new URL("../src/model.js", import.meta.url), "utf8"), context);
let useS2 = false;
context.Zotero.Prefs = { get: () => useS2 };
assert.equal(context.CitationGraphModel.incomplete({ failed: { s2: true } }), false);
useS2 = true;
assert.equal(context.CitationGraphModel.incomplete({ failed: { s2: true } }), true);
assert.equal(context.CitationGraphModel.incomplete({ failed: { openalex: true } }), true);
const plugin = context.CitationGraph;
plugin.refreshViews = () => {};
plugin.registerNotifier();
observer.notify();
assert.equal(invalidations, 1, "item changes invalidate the citation index");
clearTimeout(plugin._refreshTimer);

let finish;
let created = 0;
let selected = 0;
plugin.createGraphTab = async (scope, key) => {
	created++;
	await new Promise(resolve => { finish = resolve; });
	plugin._tabs.set("tab1", { key, win: { Zotero_Tabs: { select() { selected++; } }, focus() {} }, iframe: {} });
	return "tab1";
};
const scope = { type: "library", libraryID: 1 };
const first = plugin.openGraph(scope);
const second = plugin.openGraph(scope);
assert.equal(created, 1, "concurrent calls create only one tab");
finish();
assert.equal(await first, "tab1");
assert.equal(await second, "tab1");
assert.equal(selected, 1);
assert.equal(plugin._opening.size, 0);

let finishCollect;
context.CitationGraphModel.collect = () => new Promise(resolve => { finishCollect = resolve; });
const item = { isEditable: () => true, deleted: false };
context.Zotero.Items = { get: ids => ids.map(() => item) };
const entry = { scope, text: {}, deck: {}, details: { render: async () => {} }, message: {} };
const emptySelection = plugin.showSelection(entry, []);
await plugin.showSelection(entry, [1]);
finishCollect({ items: [item] });
await emptySelection;
assert.equal(entry.deck.selectedPanel, entry.details, "an older empty selection must not hide a newer selected item");
let logged;
context.Zotero.logError = e => { logged = e; };
const failure = new Error("lookup failed");
await plugin.runFetchCommand(async () => { throw failure; });
assert.equal(logged, failure, "menu command failures are handled and logged");
console.log("5 integration tests passed");
