#!/usr/bin/env node
// Which graph tabs the next session restores, for each way a tab can close.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const prefs = new Map();
const errors = [];
const context = vm.createContext({
	Zotero: {
		Prefs: { get: name => prefs.get(name), set: (name, value) => prefs.set(name, value) },
		logError: error => errors.push(error),
		debug() {}
	},
	setTimeout, clearTimeout
});
loadScript(context, "src/plugin.js");
loadScript(context, "src/model.js");
const plugin = context.CitationGraph;
context.CitationGraphModel.scopeName = async scope => "Collection " + scope.id;
plugin.buildTab = (win, tab, scope) => ({ tabID: tab.id, win, scope });
plugin.attachHost = () => {};
plugin.finishTab = entry => { entry.closed = true; };
const remembered = () => JSON.parse(prefs.get("citationgraph.openTabs")).map(scope => scope.id);

function makeWindow() {
	const tabs = [], listeners = new Map();
	const document = { createElement: () => ({}), documentElement: { appendChild() {} }, querySelector: () => null };
	const win = {
		document,
		MozXULElement: { insertFTLIfNeeded() {} },
		ZoteroPane: { libraryViews: [] },
		addEventListener: (type, listener) => listeners.set(type, listener),
		removeEventListener: type => listeners.delete(type),
		matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
		Zotero_Tabs: {
			add({ onClose }) {
				const tab = { id: "tab-" + Math.random(), onClose };
				tabs.push(tab);
				return tab;
			},
			close(id) { tabs.splice(tabs.findIndex(tab => tab.id === id), 1)[0].onClose(); }
		},
		// Zotero's unload handler closes every tab. The window's pagehide precedes it.
		unload() {
			listeners.get("pagehide")?.handleEvent({ type: "pagehide", target: document, currentTarget: win });
			for (const tab of tabs.splice(0)) tab.onClose();
		}
	};
	plugin.onMainWindowLoad(win);
	return win;
}
const open = (win, id) => plugin.createGraphTab({ type: "collection", id }, "collection:" + id, { win });

const first = makeWindow();
const closedByUser = await open(first, 1);
await open(first, 2);
await open(first, 3);
assert.deepEqual(remembered(), [1, 2, 3]);
first.Zotero_Tabs.close(closedByUser);
assert.deepEqual(remembered(), [2, 3], "a tab the user closed stays closed");

// On quit Zotero announces the unloading window before it closes the tabs.
plugin.onMainWindowUnload(first);
first.unload();
assert.deepEqual(remembered(), [2, 3], "quitting keeps the open graphs");

// When only the window closes, the announcement can follow the tabs.
const second = makeWindow();
await open(second, 4);
assert.deepEqual(remembered(), [4]);
second.unload();
plugin.onMainWindowUnload(second);
assert.deepEqual(remembered(), [4], "closing the window keeps its graphs");
assert.equal(plugin._tabs.size, 0);

// macOS keeps Zotero running without a window. A plugin that starts then has
// nowhere to reopen the graphs and must not forget them.
context.Zotero.getMainWindow = () => null;
await plugin.restoreTabs();
assert.deepEqual(remembered(), [4], "the graphs wait for a session with a window");
const third = makeWindow();
context.Zotero.getMainWindow = () => third;
prefs.set("citationgraph.openTabs", JSON.stringify([0, null, { type: "collection", id: 4 }]));
await plugin.restoreTabs();
assert.deepEqual(Array.from(plugin._tabs.values(), tab => tab.scope.id), [4]);
assert.deepEqual(remembered(), [4], "entries that are no scope are dropped");
assert.deepEqual(errors, []);
// Canvas tabs are remembered in a list of their own, which an earlier version
// ignores. Opening a restored graph writes both lists again, so the canvases
// must have been read before the first tab opens.
{
	const boards = [{ libraryID: 1, id: "BREVIEW1", name: "Review" }, { libraryID: 1, id: "BGONE0001", name: "Deleted since" }];
	const store = context.CitationGraphBoards;
	Object.assign(store, {
		get: async (libraryID, id) => id === "BREVIEW1" ? { ...boards[0] } : null,
		scanLegacy: async () => assert.fail("only the first session of this version looks for earlier Desks"),
		leftOnDesk: async () => assert.fail("a later session leaves graph tabs as graphs")
	});
	third.unload();
	plugin.onMainWindowUnload(third);
	const win = makeWindow();
	context.Zotero.getMainWindow = () => win;
	plugin.canvasFields = board => ({ board, key: plugin.boardKey(board), scope: { type: "items", libraryID: 1, itemIDs: [] } });
	prefs.set("citationgraph.openTabs", JSON.stringify([{ type: "collection", id: 7 }]));
	prefs.set("citationgraph.openCanvasTabs", JSON.stringify(boards.map(board => [board.libraryID, board.id])));
	await plugin.restoreTabs();
	const restored = [...plugin._tabs.values()].map(entry => entry.board ? entry.board.name : "collection " + entry.scope.id);
	assert.deepEqual(restored, ["collection 7", "Review"], "the graph and the canvas that still exists");
	assert.deepEqual(remembered(), [7], "the list of graphs holds no canvas");
	assert.deepEqual(JSON.parse(prefs.get("citationgraph.openCanvasTabs")), [[1, "BREVIEW1"]]);
	assert.equal(plugin.firstCanvasSession(), false);

	// Until this version has ended a session, the list of canvases was never written.
	prefs.delete("citationgraph.openCanvasTabs");
	assert.equal(plugin.firstCanvasSession(), true);
	prefs.set("citationgraph.openCanvasTabs", "");
	assert.equal(plugin.firstCanvasSession(), true, "the default of a new profile");
	win.unload();
	plugin.onMainWindowUnload(win);
}
console.log("ok - user-closed tabs are forgotten; quitting, closing the window or starting without one keeps the open graphs");
