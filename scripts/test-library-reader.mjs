import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const errors = [], delegated = [], opened = [];
const imports = [], notifications = [];
const storage = { getEnabledForLibrary: () => true, SYNC_STATE_TO_DOWNLOAD: 1, SYNC_STATE_FORCE_DOWNLOAD: 3 };
const context = vm.createContext({
	Zotero: {
		Prefs: { get: () => true },
		Sync: { Storage: { Local: storage } },
		Reader: { triggerAnnotationsImportCheck(id) { imports.push(id); } },
		Notifier: { trigger(...args) { notifications.push(args); } },
		logError(error) { errors.push(error); }
	}
});
vm.runInContext(readFileSync(new URL("../src/libraryReader.js", import.meta.url), "utf8"), context);

let handler;
const tree = {
	isConnected: true,
	contains: () => true,
	addEventListener(type, fn, capture) {
		assert.equal(type, "dblclick");
		assert.equal(capture, true);
		handler = fn;
	},
	removeEventListener(type, fn, capture) {
		assert.equal(type, "dblclick");
		assert.equal(capture, true);
		assert.equal(fn, handler);
		handler = null;
	}
};
let item;
const win = { ZoteroPane: { viewItems(items) { delegated.push(items[0]); } } };
const plugin = { pref: () => true };
const view = { itemsView: { getRow: index => index === 1 && { ref: item } } };
const library = new context.CitationGraphLibraryReader(plugin, win, view, tree);
library.mount = () => {
	library.reader = { select([paper], pdf) { opened.push([paper.id, pdf.id]); } };
};
const click = (ref, options = {}) => {
	item = ref;
	const event = {
		button: 0,
		target: { closest: selector => selector.includes("-row-") ? { id: "items-tree-row-1" } : null },
		preventDefault() { this.prevented = true; },
		stopPropagation() { this.stopped = true; },
		...options
	};
	handler(event);
	assert.equal(event.prevented, event.stopped);
	return !!event.stopped;
};
const pdf = {
	id: 2, isPDFAttachment: () => true, isRegularItem: () => false,
	isStoredFileAttachment: () => true, fileExists: async () => true
};
const paper = { id: 1, isRegularItem: () => true, getAttachments: () => [2], getBestAttachment: async () => pdf };
for (const options of [{ button: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
	{ defaultPrevented: true }, { target: { closest: () => ({}) } }]) {
	assert.equal(click(paper, options), false);
}
for (const ref of [null, { isRegularItem: () => false }, { ...paper, getAttachments: () => [] },
	{ ...pdf, deleted: true }, { ...pdf, parentItem: { deleted: true } }]) {
	assert.equal(click(ref), false);
}
plugin.pref = () => false;
assert.equal(click(paper), false);
plugin.pref = () => true;
assert.equal(click(paper), true);
await new Promise(setImmediate);
assert.deepEqual(opened, [[1, 2]]);

// Missing files use Zotero's own locate and download flow. A non-PDF
// primary attachment must retain Zotero's normal handler, too.
const missing = { ...pdf, fileExists: async () => false };
const snapshot = { ...paper, getBestAttachment: async () => ({ isPDFAttachment: () => false }) };
const link = { ...paper, getBestAttachment: async () => false };
const fallback = [missing, snapshot, link,
	{ ...pdf, attachmentSyncState: storage.SYNC_STATE_TO_DOWNLOAD },
	{ ...pdf, attachmentSyncState: storage.SYNC_STATE_FORCE_DOWNLOAD }];
for (const ref of fallback) {
	assert.equal(click(ref), true);
	await new Promise(setImmediate);
}
assert.deepEqual(delegated, fallback);
assert.deepEqual(imports, [2]);
assert.deepEqual(notifications, [["open", "file", 2]]);

// A slow best-attachment lookup must never displace a later double-click.
let finish;
const slow = { ...paper, getBestAttachment: () => new Promise(resolve => { finish = resolve; }) };
click(slow);
click(pdf);
finish(pdf);
await new Promise(setImmediate);
assert.deepEqual(opened, [[1, 2], [2, 2]]);
library.reader = null;
click(slow);
library.destroy();
finish(pdf);
await new Promise(setImmediate);
assert.equal(handler, null);
assert.equal(library.reader, null);
assert.equal(opened.length, 2);
assert.deepEqual(errors, []);
console.log("ok - library double-click routing, native fallback, stale activations and removal");
