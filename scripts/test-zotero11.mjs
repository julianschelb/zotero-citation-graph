#!/usr/bin/env node
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const context = vm.createContext({ Zotero: { Libraries: { userLibraryID: 1 } }, setTimeout, clearTimeout });
loadScript(context, "src/plugin.js");
loadScript(context, "src/model.js");
const plugin = context.CitationGraph;

function makeWindow() {
	const document = {
		createXULElement() {
			return {
				ownerDocument: document,
				setAttribute() {},
				addEventListener(name, callback) { this[name] = callback; },
				after(node) { this.toolbar.appendChild(node); },
				remove() { this.removed = true; }
			};
		}
	};
	return { document };
}
function makeView(win, tabID, collectionID) {
	const toolbar = {
		children: [],
		querySelector() { return this.children.find(button => !button.removed) || null; },
		querySelectorAll() { return this.children.filter(button => !button.removed); },
		appendChild(button) {
			button.toolbar = this;
			this.children.push(button);
		}
	};
	return {
		loaded: true,
		tabID,
		getElement(id) { return id === "zotero-items-toolbar" ? toolbar : null; },
		getCollectionTreeRows() { return [{ isCollection: () => true, ref: { id: collectionID } }]; },
		toolbar,
		win
	};
}
const win = makeWindow();
const firstView = makeView(win, "first", 10);
const secondView = makeView(win, "second", 20);
let opened;
plugin.openGraph = (scope, options) => { opened = { scope, options }; };
plugin.onLibraryViewLoad(win, firstView);
plugin.onLibraryViewLoad(win, secondView);
plugin.onLibraryViewLoad(win, firstView);
assert.equal(firstView.toolbar.children.length, 1, "library view gets only one toolbar button");
assert.equal(secondView.toolbar.children.length, 1, "each view gets its own button");
assert.equal(secondView.toolbar.children[0].id, "citation-graph-tb-second");
secondView.toolbar.children[0].command();
assert.equal(opened.scope.id, 20, "toolbar acts on its own library view");
assert.equal(opened.options.win, win, "graph opens in the originating window");
plugin.onLibraryViewUnload(win, secondView);
assert.equal(secondView.toolbar.children[0].removed, true);
assert.equal(firstView.toolbar.children[0].removed, undefined);

// Where Zotero can show a PDF in a side pane, each view also gets a button for
// the PDF of the selected paper. It toggles the pane of its own library view.
{
	context.Zotero.Reader = { openPreview() {} };
	const third = makeView(win, "third", 30), fourth = makeView(win, "fourth", 40);
	const toggled = [];
	plugin.onLibraryViewLoad(win, third);
	plugin.onLibraryViewLoad(win, fourth);
	plugin.onLibraryViewLoad(win, third);
	assert.deepEqual(third.toolbar.children.map(button => button.id), ["citation-graph-tb-third", "citation-graph-tb-pdf-third"],
		"the two buttons, once");
	assert.deepEqual(third.toolbar.children.map(button => button.className), ["zotero-tb-button citation-graph-tb", "zotero-tb-button citation-graph-tb-pdf"]);
	for (const view of [third, fourth]) plugin._libraryReaders.set(view, { toggle: () => toggled.push(view.tabID), destroy() {} });
	fourth.toolbar.children[1].command();
	third.toolbar.children[1].command();
	assert.deepEqual(toggled, ["fourth", "third"]);
	plugin._libraryReaders.delete(third);
	third.toolbar.children[1].command();
	assert.deepEqual(toggled, ["fourth", "third"], "a view without a list to read beside does nothing");
	plugin.onLibraryViewUnload(win, third);
	assert.deepEqual(third.toolbar.children.map(button => button.removed), [true, true], "both go with their view");
	assert.equal(fourth.toolbar.children.some(button => button.removed), false);
	plugin.onLibraryViewUnload(win, fourth);
	delete context.Zotero.Reader;
}

let selected;
const window11 = {
	ZoteroPane: { openLibraryViewForLibrary() {}, async selectItem(id) { selected = id; } },
	Zotero_Tabs: { select() { throw new Error("must not assume a fixed library tab"); } }
};
await plugin.selectItem("42", window11);
assert.equal(selected, 42);
let tabSelected;
const window10 = {
	ZoteroPane: { async selectItem(id) { selected = id; } },
	Zotero_Tabs: { select(id) { tabSelected = id; } }
};
await plugin.selectItem("43", window10);
assert.equal(tabSelected, "zotero-pane");
assert.equal(selected, 43);
let section;
context.Zotero.ItemPaneManager = { registerSection(config) { section = config; return config.paneID; } };
context.Zotero.debug = () => {};
plugin.registerSection(true);
assert.equal(plugin._previewPaneID, "citation-graph-preview");
plugin.registerSection();
const sectionWindow = { Zotero_Tabs: {} };
sectionWindow.top = sectionWindow;
const item = { id: 7, libraryID: 1, isRegularItem: () => true, getCollections: () => [11] };
await section.sectionButtons[0].onClick({ item, doc: { defaultView: sectionWindow } });
assert.equal(opened.scope.id, 11);
assert.equal(opened.options.win, sectionWindow, "section opens graph in the originating tabbed window");
await section.sectionButtons[0].onClick({ item, doc: { defaultView: { top: {} } } });
assert.equal(opened.options.win, null, "standalone reader falls back to a main window");

// Zotero asks a section for a paper once. If another paper passes while the section is out
// of view, the emptied section must fill itself again when the selection returns.
{
	const asked = [];
	const renderSection = plugin.renderSection;
	plugin.renderSection = async (body, paper) => { asked.push(paper.id); };
	const body = { replaceChildren() {}, classList: { add() {} } };
	const props = paper => ({ body, item: paper, setEnabled() {}, setSectionSummary() {} });
	const other = { ...item, id: 70 };
	section.onItemChange(props(item));
	await section.onAsyncRender(props(item));
	section.onItemChange(props(other));
	assert.deepEqual(asked, [7], "a paper out of view waits for Zotero");
	section.onItemChange(props(item));
	assert.deepEqual(asked, [7, 7], "returning to the rendered paper");
	section.onItemChange(props(item));
	assert.deepEqual(asked, [7, 7], "the same paper keeps its rows");
	await section.onAsyncRender(props(other));
	section.onItemChange(props(item));
	assert.deepEqual(asked, [7, 7, 70], "Zotero asks again after rendering another paper");
	plugin.renderSection = renderSection;
}

let readerArgs;
context.CitationGraphDesk = { attachment: async () => ({ id: 99 }) };
context.Zotero.Reader = { async open(...args) { readerArgs = args; } };
const host = plugin.makeHost("tab", { scope: {}, itemIDs: new Set(["7"]), iframe: { ownerDocument: { defaultView: win } } });
await host.openPDF(7, 2);
assert.equal(readerArgs[0], 99);
assert.equal(readerArgs[1].pageIndex, 2);
assert.equal(readerArgs[2].window, win, "PDF opens in the graph's window");
console.log("ok - Zotero 11 per-view toolbar and library selection; Zotero 10 fallback");

// The menu uses the full library, even when only one paper is in the graph.
const reference = { id: 8, libraryID: 1, itemType: "conferencePaper", getField: () => "Smith" };
const citing = { id: 9, libraryID: 1, getField: () => "Jones" };
const child = {
	id: 12, key: "TESTNOTE", libraryID: 1, parentID: item.id, topLevelItem: item,
	isRegularItem: () => false, isNote: () => true, getNoteTitle: () => "Results"
};
const entries = new Map([item, reference, citing, child].map(entry => [entry.id, entry]));
item.getNotes = () => [child.id];
context.Zotero.Items = {
	get(ids) { return Array.isArray(ids) ? ids.map(id => entries.get(id)) : entries.get(ids); },
	async loadDataTypes() {}
};
const root = { id: 10, libraryID: 1, name: "Library" };
const collection = { id: 11, parentID: root.id, libraryID: 1, name: "Studies" };
context.Zotero.Collections = { get: id => id === 10 ? root : collection };
context.CitationGraphResolver = { meta: paper => ({ title: "Work " + paper.id, year: 2020 }) };
let lookups = 0;
context.CitationGraphModel.neighbours = async () => {
	lookups++;
	return { cites: [reference], citedBy: [citing] };
};
context.CitationGraphModel.build = async () => ({ nodes: [{ id: String(item.id) }] });
const graphEntry = { scope: { type: "collection", id: 10 }, tabID: "graph", win };
const navigationHost = plugin.makeHost(graphEntry.tabID, graphEntry);
await navigationHost.getGraph();
const destinations = await navigationHost.navigation("7");
assert.equal(destinations.cites[0].id, "8");
assert.equal(destinations.cites[0].itemType, "conferencePaper");
assert.equal(plugin.itemIconURI("conferencePaper", "dark"), "chrome://zotero/skin/item-type/16/dark/conference-paper.svg");
assert.equal(plugin.itemIconURI("../invalid", "light"), "");
assert.equal(destinations.citedBy[0].label, "Jones 2020");
assert.equal(destinations.notes[0].title, "Results");
assert.equal(destinations.collections[0].title, "Library › Studies");
const notesOnly = await navigationHost.navigation("7", "notes");
assert.equal(notesOnly.notes[0].title, "Results");
assert.equal(notesOnly.notes[0].key, child.key);
assert.equal(lookups, 1, "using the notes shortcut skips a second library citation search");
await assert.rejects(navigationHost.navigation("8"), /no longer in the graph/);
await assert.rejects(navigationHost.navigate("7", "paper", 42), /no longer linked/);
await assert.rejects(navigationHost.navigate("7", "collection", 10), /no longer linked/);
item.getNotes = () => [];
await assert.rejects(navigationHost.navigate("7", "note", 12), /no longer linked/);
item.getNotes = () => [child.id];

// Only the explicitly pinned note may cross the host boundary, as plain
// text. Recheck all relationships if a library change races the async load.
{
	const html = "<p>A &amp; B</p><p>Second paragraph</p>";
	let reads = 0, loads = 0, duringLoad;
	child.getNote = () => { reads++; return html; };
	context.Components = {
		interfaces: { nsIParserUtils: 1 },
		classes: { "@mozilla.org/parserutils;1": { getService: () => ({
			convertToPlainText(value) {
				assert.equal(value, html);
				return "A & B\n\nSecond paragraph\n";
			}
		}) } }
	};
	const items = context.Zotero.Items;
	const other = { ...child, key: "OTHERKEY", id: 13, getNote() { throw Error("Read an unpinned note"); } };
	item.getNotes = () => [child.id, other.id];
	items.getByLibraryAndKey = (libraryID, key) => {
		assert.equal(libraryID, item.libraryID);
		return [child, other].find(entry => entry.key === key);
	};
	const load = items.loadDataTypes;
	items.loadDataTypes = async (rows, fields) => {
		assert.deepEqual([...rows], [child]);
		assert.ok(fields.includes("note"));
		loads++;
		duringLoad?.();
	};
	const preview = () => navigationHost.deskNote("7", child.key);
	assert.deepEqual({ ...await preview() }, { id: "12", key: child.key, title: "Results", text: "A & B\n\nSecond paragraph" });
	await assert.rejects(navigationHost.deskNote("8", child.key), /no longer in the graph/);
	assert.equal(await navigationHost.deskNote("7", "DEADNOTE"), null);
	assert.equal(await navigationHost.deskNote("7", {}), null);
	for (const change of [{ deleted: true }, { parentID: 8 }, { libraryID: 2 }, { isNote: () => false }]) {
		const before = { ...child };
		Object.assign(child, change);
		assert.equal(await preview(), null);
		delete child.deleted;
		Object.assign(child, before);
	}
	assert.equal(loads, 1, "reject stale and unrelated notes before loading any bodies");
	duringLoad = () => { item.getNotes = () => []; };
	assert.equal(await preview(), null);
	item.getNotes = () => [child.id];
	duringLoad = () => { graphEntry.itemIDs.clear(); };
	await assert.rejects(preview(), /no longer in the graph/);
	graphEntry.itemIDs.add("7");
	duringLoad = () => { graphEntry.closed = true; };
	assert.equal(await preview(), null);
	graphEntry.closed = false;
	assert.equal(reads, 1, "never return note contents after losing access");
	items.loadDataTypes = load;
	console.log("ok - Desk previews load one attached note and recheck access after library changes");
}

let back;
let selectedCollection;
const collectionsView = { async selectCollection(id) { selectedCollection = id; } };
firstView.collectionsView = collectionsView;
firstView.toolbar.children[0].before = button => { back = button; };
win.Zotero_Tabs = window11.Zotero_Tabs;
win.ZoteroPane = {
	libraryView: firstView,
	async openLibraryViewForLibrary(libraryID) {
		assert.equal(libraryID, 1);
		return firstView;
	},
	async selectItem(id, { libraryView }) {
		if (selectedCollection) assert.equal(libraryView, firstView, "use the tab that just switched collections");
		selected = id;
	}
};
plugin._tabs.set("other", { win, scope: { type: "library", libraryID: 1 }, itemIDs: new Set(["7"]) });
plugin._tabs.set("graph", graphEntry);
await navigationHost.showInLibrary("7");
assert.equal(selected, 7);
const originalBack = back;
await navigationHost.navigate("7", "paper", "8");
assert.equal(selected, 8);
assert.equal(originalBack.removed, true, "keep a single return button in this library view");
back.command();
assert.equal(back.removed, true);
assert.equal(opened.scope, graphEntry.scope);
assert.equal(opened.options.focus, "7");
await navigationHost.navigate("7", "note", "12");
assert.equal(selected, 12);
let focusCommand;
context.Zotero.MenuManager = { registerMenu(config) {
	if (config.target === "main/library/item") focusCommand = config.menus.find(menu => menu.l10nID === "citation-graph-item-focus");
	return config.menuID;
} };
plugin.registerMenus();
let enabled;
const setEnabled = value => { enabled = value; };
focusCommand.onShowing(null, { items: [child, item], setEnabled });
assert.equal(enabled, false, "multiple items still use the selection command");
focusCommand.onShowing(null, { items: [child], setEnabled });
assert.equal(enabled, true);
await focusCommand.onCommand({ target: { ownerDocument: { defaultView: win } } }, { items: [child] });
assert.equal(opened.scope, graphEntry.scope, "prefer the source graph for a note's parent");
assert.equal(opened.options.focus, "7");
assert.equal(back.removed, true);
await navigationHost.navigate("7", "collection", "11");
assert.equal(selectedCollection, 11);
assert.equal(selected, 7);
plugin.onLibraryViewUnload(win, firstView);
assert.equal(back.removed, true);
assert.equal(plugin._graphReturns.size, 0);
selectedCollection = null;
window10.ZoteroPane.collectionsView = collectionsView;
await plugin.selectItem(7, window10, collection);
assert.equal(selectedCollection, 11);
assert.equal(selected, 7);
console.log("ok - library citations, notes, collections and return to the originating graph");
