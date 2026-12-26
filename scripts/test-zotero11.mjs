#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const context = vm.createContext({ Zotero: { Libraries: { userLibraryID: 1 } }, setTimeout, clearTimeout });
vm.runInContext(readFileSync(new URL("../src/plugin.js", import.meta.url), "utf8"), context);
const plugin = context.CitationGraph;

function makeWindow() {
	const document = {
		createXULElement() {
			return {
				ownerDocument: document,
				setAttribute() {},
				addEventListener(name, callback) { this[name] = callback; },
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
		appendChild(button) { this.children.push(button); }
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
context.Zotero.ItemPaneManager = { registerSection(config) { section = config; } };
context.Zotero.debug = () => {};
plugin.registerSection();
const sectionWindow = { Zotero_Tabs: {} };
sectionWindow.top = sectionWindow;
const item = { id: 7, libraryID: 1, getCollections: () => [11] };
await section.sectionButtons[0].onClick({ item, doc: { defaultView: sectionWindow } });
assert.equal(opened.scope.id, 11);
assert.equal(opened.options.win, sectionWindow, "section opens graph in the originating tabbed window");
await section.sectionButtons[0].onClick({ item, doc: { defaultView: { top: {} } } });
assert.equal(opened.options.win, null, "standalone reader falls back to a main window");

let readerArgs;
context.CitationGraphDesk = { attachment: async () => ({ id: 99 }) };
context.Zotero.Reader = { async open(...args) { readerArgs = args; } };
const host = plugin.makeHost("tab", { scope: {}, iframe: { ownerDocument: { defaultView: win } } });
await host.openPDF(7, 2);
assert.equal(readerArgs[0], 99);
assert.equal(readerArgs[1].pageIndex, 2);
assert.equal(readerArgs[2].window, win, "PDF opens in the graph's window");
console.log("ok - Zotero 11 per-view toolbar and library selection; Zotero 10 fallback");
