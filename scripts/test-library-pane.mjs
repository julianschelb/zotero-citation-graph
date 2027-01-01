// Exercise the real library pane, graph hosts and model against a small native tree.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture } from "./model-fixture.mjs";

const { model, resolver, zotero, Paper, collection } = fixture();
const context = vm.createContext({
	Zotero: zotero, CitationGraphModel: model, CitationGraphResolver: resolver,
	CitationGraphDesk: { async flush() {} }, setTimeout, clearTimeout,
	// What the file of a saved view holds, for a page that has to decide whether it is behind.
	IOUtils: { readUTF8: async () => "the work of another page" },
	Services: { focus: { activeWindow: null } }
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
	document: { activeElement: null },
	focus() {},
	Zotero_Tabs: {
		selectedID: view.tabID,
		add() { this.selectedID = "full"; return { id: this.selectedID }; },
		select(id) { this.selectedID = id; observer.notify("select", "tab", [id]); },
		rename(id) { assert.equal(id, "full", "the embedded view must not rename a native tab"); }
	}
};
let reloads = 0;
// A page asks for its settings, which the host reads from the frame's window.
const ownerDocument = {
	documentElement: { getAttribute: () => null },
	defaultView: { getComputedStyle: () => ({ fontSize: "13px", fontFamily: "sans-serif" }) }
};
context.CitationGraphNativeColours.read = () => null;
plugin.createFrame = () => ({
	ownerDocument,
	getBoundingClientRect: () => ({ left: 300, top: 80 }),
	isConnected: true,
	focus() { win.document.activeElement = this; },
	addEventListener() {}, removeEventListener() {},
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

// The graph panel without a window. The real header is checked in Zotero.
const layout = {
	sizes: {}, saves: 0,
	mount() {}, setView() {}, unmount() {},
	setFrame(frame) { this.frame = frame; },
	save() { this.saves++; }
};
const pane = new context.CitationGraphLibraryPane(plugin, win, view, tree, layout);
plugin._libraryPanes.set(view, pane);
pane.open();
const entry = pane.entry;
assert.equal(entry.libraryID, 1, "the library comes from the collection that is shown");
const host = startPage(entry);
const graph = async host => JSON.parse(await host.getGraph());
assert.deepEqual((await graph(host)).nodes.map(node => node.id), ["1", "2", "3"]);
host.libraryReady("timeline");
assert.deepEqual(messages.pop(), { cg: "librarySelection", ids: ["1"], heard: 0 });

// While Zotero changes the collection, its tree can name the next one before the
// list holds its items. The panel shows the papers of the list, so it goes by the list.
{
	const tree = view.getCollectionTreeRows;
	view.getCollectionTreeRows = () => [row(alpha)];
	const scope = table => ({ ...pane.scopeForTree(table) });
	assert.deepEqual(scope({ collectionTreeRows: [row(beta)] }), { type: "collection", id: beta.id });
	assert.deepEqual(scope({ collectionTreeRow: row(root) }), { type: "collection", id: root.id }, "the one row of an earlier Zotero");
	assert.deepEqual(scope({ collectionTreeRows: [{ ref: { libraryID: 1 }, isCollection: () => false }] }), { type: "library", libraryID: 1 });
	assert.deepEqual(scope({ collectionTreeRows: [] }), { type: "collection", id: alpha.id }, "a list that names no row yet leaves it to the tree");
	view.getCollectionTreeRows = tree;
}

// Selecting the parent again must leave its child selected. Neither selection
// feedback nor changing the native sort order should trigger a graph rebuild.
await host.select(["1"]);
assert.equal(table.selected[0], note);
await host.select(["2"]);
assert.equal(table.selected[0], second);

// Some versions of Zotero give their list the focus with a selection. A
// selection that was made in the panel leaves the keyboard in the panel.
{
	const selectItems = table.selectItems;
	table.selectItems = function (...args) {
		win.document.activeElement = tree;
		return selectItems.apply(this, args);
	};
	entry.iframe.focus();
	await host.select(["3"]);
	assert.equal(win.document.activeElement, entry.iframe, "the panel keeps the keyboard");
	win.document.activeElement = null;
	await host.select(["2"]);
	assert.equal(win.document.activeElement, tree, "a selection from elsewhere takes no focus for the panel");
	table.selectItems = selectItems;
	win.document.activeElement = null;
}
table.rows.reverse();
pane.refresh();
assert.deepEqual(messages, []);
table.selected = [third];
listeners.get("select")();
// The list answers with the number of selections it has heard from the page,
// so that the page can tell an answer that was sent before its last selection.
assert.deepEqual(messages.pop(), { cg: "librarySelection", ids: ["3"], heard: 4 });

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

// One page edits a file at a time. The pane has its file to itself at first.
const saves = [];
const save = json => saves.push(JSON.parse(json).note);
const editors = context.CitationGraphEditors;
zotero.getMainWindow = () => win;
const desk = (load = async () => null) => ({
	file: "/data/citation-graph/desks/1-CMETHODS.json", revision: 1, currentRevision: 1, save, load,
	isUpToDate: current => current === "what this page read"
});
entry.session.desk = desk();
await host.getState();
assert.deepEqual([editors.edits(entry), entry.suspended], [true, false], "the only page of a file edits it");
entry.iframe.contentWindow.addEventListener("citation-graph-flush", () => snapshot(entry, "draft", 1), { once: true });
await pane.openTab();
const full = plugin._tabs.get("full");
const fullHost = startPage(full);
assert.equal(editors.edits(entry), true, "the pane keeps its turn until the tab has asked for the file");
// The tab is in front when it reads the file, so it takes the turn. A page
// that rests can still send a snapshot after that. The host drops it.
full.session.desk = desk(() => "updated");
assert.equal(fullHost.getState(), "updated");
assert.deepEqual([editors.edits(full), full.suspended, entry.suspended], [true, false, true]);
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
win.Zotero_Tabs.select(view.tabID);
await new Promise(setImmediate);
assert.equal(pane.entry, entry);
assert.deepEqual([editors.edits(entry), entry.suspended, full.suspended, reloads], [true, false, true, 0],
	"the pane takes the turn back and keeps its page, because the file holds nothing new");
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

// The next list opens in the view that was shown. Its page is not ready yet,
// and a list chosen in the meantime still opens in that view.
assert.deepEqual([pane.entry.initialView, pane.entry.activeView], ["timeline", undefined]);
table.collectionTreeRows = [row(beta)];
pane.refresh();
assert.equal(pane.entry.scope.type, "collection");
assert.equal(pane.entry.initialView, "timeline", "a page that was replaced before it was ready passes its view on");
table.collectionTreeRows = [row(alpha), row(beta)];
pane.refresh();
assert.equal(pane.entry.initialView, "timeline");

// Multiple collections can share one library, but mixed libraries cannot.
assert.equal(pane.entry.scope.type, "library");
assert.deepEqual([...pane.entry.resultIDs], [1, 2]);
table.collectionTreeRows.push(row(collection("Other", null, 2)));
pane.refresh();
assert.equal(pane.entry, null);
assert.equal(listeners.size, 0);
console.log("ok - native selections, filtered graph tabs and the snapshots of a resting page");

// Do not consume the notice if its panel closed while the check was running.
{
	let notices = 0, shown = false, open, destination;
	plugin.pref = key => key === "migrationNoticeShown" && shown;
	plugin.setPref = (key, value) => {
		assert.equal(key, "migrationNoticeShown");
		shown = value;
	};
	plugin.openURL = url => { destination = url; };
	layout.showMigration = action => { notices++; open = action; };
	context.CitationGraphDesk.hasEarlierWork = async () => false;
	layout.root = {};
	await pane.migrationNotice(layout.root);
	assert.deepEqual([notices, shown], [0, false]);
	context.CitationGraphDesk.hasEarlierWork = async () => true;
	const stale = pane.migrationNotice(layout.root);
	layout.root = {};
	await stale;
	assert.deepEqual([notices, shown], [0, false]);
	await Promise.all([pane.migrationNotice(layout.root), pane.migrationNotice(layout.root)]);
	await pane.migrationNotice(layout.root);
	assert.deepEqual([notices, shown], [1, true]);
	open();
	assert.equal(destination, "https://github.com/julianschelb/zotero-paper-canvas/releases/latest");
}
console.log("ok - only a visible panel announces the move, once");
