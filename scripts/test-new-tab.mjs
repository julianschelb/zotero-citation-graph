import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fixture } from "./model-fixture.mjs";

const { model, Paper, zotero } = fixture();
const context = vm.createContext({ Zotero: zotero, CitationGraphModel: model });
vm.runInContext(readFileSync(new URL("../src/plugin.js", import.meta.url), "utf8"), context);
const plugin = context.CitationGraph;
const paper = new Paper(7, [], { libraryID: 3, title: "Text reuse" });
const win = {
	ZoteroPane: { selectItem() { assert.fail("changed the original library selection"); } },
	Zotero_Tabs: {}
};
const opened = [];
zotero.Reader = { open(id, location, options) { opened.push({ id, location, options }); } };
zotero.getMainWindow = () => win;
const file = (id, type, exists) => ({ id, attachmentReaderType: type, fileExists: async () => exists });

// Missing files and unsupported links shouldn't hide another local copy.
for (const type of ["pdf", "epub", "snapshot"]) {
	paper.getBestAttachments = async () => [
		file(10, "pdf", false), file(11, undefined, true), file(12, type, true)
	];
	await plugin.openPaperInNewTab(paper, win);
	const reader = opened.pop();
	assert.equal(reader.id, 12);
	assert.equal(reader.location, null);
	assert.equal(reader.options.window, win);
	assert.equal(reader.options.allowDuplicate, true);
}

// If the paper is deleted while the file is checked, don't open a stale tab.
paper.getBestAttachments = async () => [{
	attachmentReaderType: "pdf",
	async fileExists() { paper.deleted = true; return true; }
}];
await plugin.openPaperInNewTab(paper, win);
assert.equal(opened.length, 0);
paper.deleted = false;

// Zotero 11 can restore the item in a new tab in the right group library.
paper.getBestAttachments = async () => [file(12, "pdf", false)];
let tab;
win.Zotero_Tabs.addLibraryTab = options => { tab = options; };
await plugin.openPaperInNewTab(paper, {});
assert.equal(tab.select, true);
assert.deepEqual([...tab.state.collections], ["L3"]);
assert.deepEqual([...tab.state.items], [paper.id]);

// Zotero 8 to 10 only have one library tab. Keep the original pane setting.
delete win.Zotero_Tabs.addLibraryTab;
const pane = { collapsed: true };
let splitterState = "collapsed";
const splitter = { setAttribute(key, value) { assert.equal(key, "state"); splitterState = value; } };
plugin.openGraph = async (scope, options) => {
	assert.equal(scope.type, "items");
	assert.deepEqual([...scope.itemIDs], [7]);
	assert.equal(scope.libraryID, 3);
	assert.equal(await model.scopeName(scope), paper.title);
	assert.equal(options.win, win);
	assert.equal(options.focus, "7");
	plugin._tabs.set("paper", { pane, splitter });
	return "paper";
};
await plugin.openPaperInNewTab(paper, win);
assert.equal(pane.collapsed, false);
assert.equal(splitterState, "");
assert.equal(opened.length, 0);
assert.equal(await model.scopeName({ type: "items", itemIDs: [7, 8] }), "2 items");
assert.equal(await model.scopeName({ type: "items", itemIDs: [7], libraryID: 42 }), "1 item");
console.log("ok - new citation tabs open local files or the paper without replacing the source");
