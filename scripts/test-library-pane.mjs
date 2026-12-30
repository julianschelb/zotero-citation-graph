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

// The panel's two tabs without a window. The real header is checked in Zotero.
const layout = {
	tab: "graph", sizes: {}, frames: {}, boardName: "", saves: 0,
	mount() {}, setView() {}, unmount() {},
	setFrame(name, frame) { this.frames[name] = frame; },
	setBoard(name) { this.boardName = name; },
	showTab(name) { this.tab = name; },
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

// ---------------------------------------------------------------- the Canvas tab
// One board of the library stays open while the list changes. It shows the papers
// on it, whichever collection they are in, and takes new ones only from Zotero.
{
	const boards = context.CitationGraphBoards;
	const review = { libraryID: 1, id: "BREVIEW1", name: "Literature review" };
	const methods = { libraryID: 1, id: "BMETHOD1", name: "Methods" };
	let listed = [review, methods];
	const onBoard = new Map([[review.id, ["00000001"]], [methods.id, []]]);
	const copy = board => board ? { ...board } : null;
	Object.assign(boards, {
		list: async libraryID => listed.filter(board => board.libraryID === libraryID).map(copy),
		get: async (libraryID, id) => copy(listed.find(board => board.libraryID === libraryID && board.id === id)),
		paperKeys: async board => new Set(onBoard.get(board.id)),
		session: () => ({ revision: 1, currentRevision: 1, load: async () => null, save: async () => {} })
	});
	zotero.Items.getIDFromLibraryAndKey = (libraryID, key) => zotero.Items.getByLibraryAndKey(libraryID, key)?.id || false;
	const ids = async page => (await graph(page)).nodes.map(node => node.id);
	messages.length = 0;
	table.collectionTreeRows = [row(root)];
	table.rows = [first, second, third];
	table.selected = [first];
	layout.tab = "graph";
	pane.open();
	const graphEntry = pane.entry;
	const graphHost = startPage(graphEntry);
	assert.equal(pane.canvas, null, "no canvas is loaded until its tab is shown");
	assert.deepEqual(Array.from(graphHost.getSettings().views), ["graph", "timeline"], "a graph page has no Canvas view");
	assert.equal(graphHost.getSettings().board, null);
	assert.throws(() => graphHost.boards(), /not a canvas/);

	await pane.showTab("canvas");
	const canvas = pane.canvas;
	assert.equal(canvas.board.id, review.id);
	assert.equal(layout.frames.canvas, canvas.iframe);
	assert.deepEqual([layout.boardName, layout.sizes.boards[1]], ["Literature review", review.id]);
	assert.equal(pane.activeEntry, canvas);
	assert.equal(editors.selectedPage(plugin, win), canvas, "the page that is shown takes the turn to edit");
	const canvasHost = startPage(canvas);
	const settings = canvasHost.getSettings();
	assert.deepEqual([Array.from(settings.views), settings.board.name, settings.embedded], [["desk"], "Literature review", true]);
	assert.deepEqual(await ids(canvasHost), ["1"], "the papers on the board, not those of the list");
	assert.deepEqual(JSON.parse(await canvasHost.boards()), {
		current: review.id, boards: [{ id: review.id, name: "Literature review" }, { id: methods.id, name: "Methods" }]
	});
	assert.throws(() => canvasHost.select(["2"]), /no longer in this view/, "the page cannot name a paper it was not given");

	// A drop from Zotero's list puts papers of this library on the board. Child
	// rows count as their paper, and an unknown row is left out.
	const drop = type => pane.handleDrag({
		type, view: canvas.iframe.contentWindow, clientX: 40, clientY: 50,
		dataTransfer: { types: ["zotero/item"], getData: () => "2,3,99" },
		preventDefault() {}, stopPropagation() {}
	});
	drop("drop");
	assert.deepEqual(messages, [], "a page that is not ready takes no drop");
	canvasHost.libraryReady("desk");
	drop("dragover");
	assert.deepEqual(messages, []);
	drop("drop");
	assert.deepEqual(messages.pop(), { cg: "libraryDrop", ids: ["2", "3"], x: 40, y: 50 });
	assert.deepEqual(await ids(canvasHost), ["1", "2", "3"]);
	table.selected = [note];
	assert.deepEqual(Array.from(canvasHost.addSelection()), ["1"], "Add Paper takes the paper of the row that is selected in the list");

	// The canvas stays while the list moves to another collection. Only the graph is rebuilt.
	const frame = canvas.iframe;
	table.collectionTreeRows = [row(alpha)];
	table.rows = [first];
	table.selected = [first];
	pane.refresh();
	assert.notEqual(pane.entry, graphEntry);
	assert.equal(graphEntry.closed, true);
	assert.deepEqual([pane.canvas, pane.canvas.iframe, layout.frames.canvas], [canvas, frame, frame]);
	assert.equal(canvas.closed, undefined);
	startPage(pane.entry);
	messages.length = 0;

	// A card selects its row where the list holds the paper. For a paper from
	// another collection the list keeps its selection and the PDF follows the card.
	const followed = [];
	plugin._libraryReaders.set(view, { showElsewhere: paper => followed.push([paper.id]) });
	table.selected = [];
	await canvasHost.select(["1"]);
	assert.equal(table.selected[0], first);
	await canvasHost.select(["3"]);
	assert.equal(table.selected[0], first, "a paper outside the list leaves the list alone");
	assert.deepEqual(followed, [[3]]);
	await canvasHost.select([]);
	assert.equal(table.selected[0], first, "clearing the cards keeps the row");
	plugin._libraryReaders.delete(view);
	let shown;
	win.ZoteroPane = { selectItem: id => { shown = id; } };
	canvasHost.showInLibrary("3");
	assert.equal(shown, 3, "Show in Library is an explicit request and may change the collection");
	messages.length = 0;

	// Show in Citation Graph looks for a graph of the paper. A canvas that shows
	// the paper is not one, so its tab is never taken for the paper's graph.
	const canvasTab = { win, board: { ...review }, itemIDs: new Set(["3"]), scope: { type: "items", libraryID: 1, itemIDs: [3] } };
	plugin._tabs.set("canvas-tab", canvasTab);
	assert.equal(plugin.findPaperTab("3", win), undefined);
	const graphTab = { win, itemIDs: new Set(["3"]), scope: { type: "collection", id: root.id } };
	plugin._tabs.set("graph-tab", graphTab);
	assert.equal(plugin.findPaperTab("3", win), graphTab);
	plugin._tabs.delete("canvas-tab");
	plugin._tabs.delete("graph-tab");

	// Each tab opens its own kind of full tab. A canvas never replaces a graph tab.
	const opened = [];
	plugin.openCanvas = async (board, options) => opened.push([board.id, options.win === win]);
	await pane.openTab();
	assert.deepEqual(opened, [[review.id, true]]);

	// Renaming reaches the header and the page. Another board replaces the frame.
	review.name = "Review 2027";
	await plugin.boardsChanged();
	assert.deepEqual([canvas.board.name, layout.boardName], ["Review 2027", "Review 2027"]);
	canvas.iframe._cgReady = true;
	review.name = "Review";
	await plugin.boardsChanged();
	assert.deepEqual(messages.pop(), { cg: "board", name: "Review" });
	await canvasHost.chooseBoard(methods.id);
	assert.equal(pane.canvas.board.id, methods.id);
	assert.notEqual(pane.canvas.iframe, frame);
	assert.equal(canvas.closed, true, "the page of the board that left took its last snapshot");
	assert.equal(layout.sizes.boards[1], methods.id, "the library remembers the board that was open last");
	assert.throws(() => canvasHost.chooseBoard(review.id), /not a canvas/, "the page that was replaced has no say any more");

	// Deleting the open board shows the next one, and at last the offer for a first canvas.
	listed = [review];
	await plugin.boardsChanged();
	await new Promise(setImmediate);
	assert.equal(pane.canvas.board.id, review.id);
	listed = [];
	const last = pane.canvas;
	await plugin.boardsChanged();
	await new Promise(setImmediate);
	assert.deepEqual([pane.canvas, layout.frames.canvas, layout.boardName], [null, null, ""]);
	assert.equal(last.suspended, true, "a deleted board is not written again");
	await pane.openTab();
	assert.equal(opened.length, 1, "nothing to open without a canvas");

	// A first board fills the empty tab. The graph tab leaves it loaded.
	listed = [methods];
	await plugin.boardsChanged();
	await new Promise(setImmediate);
	assert.equal(pane.canvas.board.id, methods.id);
	const kept = pane.canvas;
	await pane.showTab("graph");
	assert.deepEqual([pane.activeEntry, pane.canvas], [pane.entry, kept]);
	assert.equal(editors.selectedPage(plugin, win), pane.entry);
	pane.close();
	assert.deepEqual([pane.entry, pane.canvas, kept.closed], [null, null, true]);
	console.log("ok - the Canvas tab keeps one board of the library, takes papers from Zotero and follows renames and deletions");
}
