// Exercise the real library pane, graph hosts and model against a small native tree.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture } from "./model-fixture.mjs";

const { model, resolver, zotero, Paper, collection } = fixture();
const context = vm.createContext({
	Zotero: zotero, CitationGraphModel: model, CitationGraphResolver: resolver,
	CitationGraphDesk: { async flush() {} }, setTimeout, clearTimeout
});
loadScript(context, "src/plugin.js");
const plugin = context.CitationGraph;
const observer = new context.CitationGraphLibraryChanges(plugin);
const root = collection("Methods");
const alpha = collection("Alpha", root), beta = collection("Beta", root);
const first = new Paper(1, [alpha]), second = new Paper(2, [beta]), third = new Paper(3, [beta]);
const note = { isRegularItem: () => false, topLevelItem: first };
const row = ref => ({ ref, isCollection: () => true });
const messages = [], listeners = new Map();
const tree = { isConnected: true, ownerDocument: { getElementById() {} } };
const table = {
	collectionTreeRows: [row(root)], rows: [first, note, second, third], selected: [note],
	getSortedItems() { return this.rows; },
	getSelectedItems() { return this.selected; },
	addListener(name, callback) { listeners.set(name, callback); },
	removeListener(name) { listeners.delete(name); },
	selectItems(ids, noRecurse) {
		assert.equal(noRecurse, true, "never clear native filters to find an absent row");
		this.selected = zotero.Items.get(ids);
		listeners.get("select")();
	}
};
const view = {
	tabID: "library", itemsView: table, getCollectionTreeRows: () => table.collectionTreeRows,
	// Zotero 10 removed this getter. It throws while several collections are selected.
	getSelectedLibraryID() { assert.fail("asked Zotero for one selected library"); }
};
const win = {
	focus() {},
	Zotero_Tabs: {
		selectedID: view.tabID,
		add() { this.selectedID = "full"; return { id: this.selectedID }; },
		select(id) { this.selectedID = id; observer.notify("select", "tab", [id]); },
		rename(id) { assert.equal(id, "full", "the embedded view must not rename a native tab"); }
	}
};
let reloads = 0;
plugin.createFrame = () => ({
	addEventListener() {},
	contentWindow: Object.assign(new EventTarget(), {
		Event, postMessage: message => messages.push(structuredClone(message)),
		location: { reload() { reloads++; } }
	})
});
plugin.buildTab = (win, tab, scope) => ({ tabID: tab.id, win, scope, iframe: plugin.createFrame() });
plugin._windows.add(win);
zotero.Prefs.set = () => {};
function startPage(entry) {
	assert.equal(entry.iframe._cgSession, entry.session);
	plugin.connectPage(entry.iframe, {});
	assert.deepEqual(messages.pop(), { cg: "start" });
	return entry.iframe._cgHost;
}

function snapshot(entry, note, edit) {
	const detail = JSON.stringify({ state: { note }, edit });
	entry.iframe.contentWindow.dispatchEvent(new CustomEvent("citation-graph-snapshot", { detail }));
}

const layout = { mount() {}, setView() {}, unmount() {} };
const pane = new context.CitationGraphLibraryPane(plugin, win, view, tree, layout);
plugin._libraryPanes.set(view, pane);
pane.open();
const entry = pane.entry;
assert.equal(entry.libraryID, 1, "the library comes from the collection that is shown");
const host = startPage(entry);
const graph = async host => JSON.parse(await host.getGraph());
assert.deepEqual((await graph(host)).nodes.map(node => node.id), ["1", "2", "3"]);
host.libraryReady("timeline");
assert.deepEqual(messages.pop(), { cg: "librarySelection", ids: ["1"] });

// Selecting the parent again must leave its child selected. Neither selection
// feedback nor changing the native sort order should trigger a graph rebuild.
await host.select(["1"]);
assert.equal(table.selected[0], note);
await host.select(["2"]);
assert.equal(table.selected[0], second);
table.rows.reverse();
pane.refresh();
assert.deepEqual(messages, []);
table.selected = [third];
listeners.get("select")();
assert.deepEqual(messages.pop(), { cg: "librarySelection", ids: ["3"] });

// Keep the Desk key and palette stable when a filter removes the first group.
table.rows = [second, third];
pane.refresh();
assert.deepEqual(messages.pop(), { cg: "refresh" });
await host.select(["1"]);
assert.equal(table.selected[0], third, "ignore a stale node during refresh");
const filtered = await graph(host);
assert.equal(filtered.key, entry.key);
assert.deepEqual(filtered.groups, ["Alpha", "Beta"]);
assert.deepEqual(filtered.nodes.map(node => node.id), ["2", "3"]);

// A hidden page can still send a final snapshot after the active editor saves.
const saves = [];
const save = json => saves.push(JSON.parse(json).note);
entry.session.desk = { revision: 1, currentRevision: 1, save };
entry.iframe.contentWindow.addEventListener("citation-graph-flush", () => snapshot(entry, "draft", 1), { once: true });
await pane.openTab();
const full = plugin._tabs.get("full");
const fullHost = startPage(full);
snapshot(entry, "late pagehide", 2);
assert.deepEqual(saves, ["draft"]);
assert.equal(full.initialView, "timeline");
assert.deepEqual([...full.selected], ["3"]);
assert.notEqual(full.resultIDs, entry.resultIDs);
await fullHost.getGraph("overview");
const matches = await fullHost.searchScope("", 0, 10);
assert.deepEqual(Array.from(matches.items, paper => paper.id), ["2", "3"]);
await assert.rejects(fullHost.openSubset(["1"]), /selection changed/);

// Reuse a full tab for a different filter of the same size. Reload its saved
// Desk only when the other editor changed it and reject old unload snapshots.
full.session.desk = { revision: 1, currentRevision: 1, save, load: () => "updated" };
win.Zotero_Tabs.select(view.tabID);
await new Promise(setImmediate);
assert.equal(pane.entry, entry);
snapshot(entry, "edit", 3);
full.session.desk.currentRevision++;
table.rows = [first, second];
table.selected = [first];
pane.refresh();
await pane.openTab();
await new Promise(setImmediate);
assert.equal(reloads, 1);
snapshot(full, "old full tab", 4);
assert.deepEqual(saves, ["draft", "edit"]);
assert.equal(fullHost.getState(), "updated");
assert.equal(full.suspended, false);
assert.deepEqual(messages.pop(), { cg: "libraryView", view: "timeline", ids: ["1"], refresh: true });
assert.deepEqual((await graph(fullHost)).nodes.map(node => node.id), ["1", "2"]);

// Changing scopes closes the old pane. Its final edit goes through the host's
// closing-save path, even if the page did not get a blur event.
win.Zotero_Tabs.select(view.tabID);
await new Promise(setImmediate);
let finalSave;
entry.session.desk.save = (json, closing) => { finalSave = { note: JSON.parse(json).note, closing }; };
entry.iframe.contentWindow.addEventListener("citation-graph-flush", () => snapshot(entry, "final", 5));
table.collectionTreeRows = [row(alpha), row(beta)];
pane.refresh();
assert.deepEqual(finalSave, { note: "final", closing: true });

// Multiple collections can share one library, but mixed libraries cannot.
assert.equal(pane.entry.scope.type, "library");
assert.deepEqual([...pane.entry.resultIDs], [1, 2]);
table.collectionTreeRows.push(row(collection("Other", null, 2)));
pane.refresh();
assert.equal(pane.entry, null);
assert.equal(listeners.size, 0);
console.log("ok - native selections, filtered graph tabs and suspended Desk snapshots");
