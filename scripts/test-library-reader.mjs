import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const errors = [], delegated = [], opened = [];
const notifications = [];
const prefs = {};
const storage = { getEnabledForLibrary: () => true, SYNC_STATE_TO_DOWNLOAD: 1, SYNC_STATE_FORCE_DOWNLOAD: 3 };
const context = vm.createContext({
	Zotero: {
		Prefs: { get: key => prefs[key] },
		Sync: { Storage: { Local: storage } },
		// The reader itself asks Zotero to import annotations made elsewhere.
		Reader: { triggerAnnotationsImportCheck() { assert.fail("imported before the reader opened"); } },
		Notifier: { trigger(...args) { notifications.push(args); } },
		logError(error) { errors.push(error); }
	}
});
loadScript(context, "src/libraryReader.js");

// The tree gets a handler for a double-click and one for a click on the selected row.
let handler, clicked;
const tree = {
	isConnected: true,
	contains: () => true,
	addEventListener(type, fn, capture) {
		assert.ok(type === "dblclick" || type === "click");
		assert.equal(capture, true);
		if (type === "dblclick") handler = fn;
		else clicked = fn;
	},
	removeEventListener(type, fn, capture) {
		assert.equal(capture, true);
		assert.equal(fn, type === "dblclick" ? handler : clicked);
		if (type === "dblclick") handler = null;
		else clicked = null;
	}
};
let item;
// Zotero's item pane draws what its data names. Its render method belongs to the element's class.
class ItemPane {
	constructor() { this.data = []; this.drawn = []; }
	render() {
		this.drawn.push(Array.from(this.data, entry => entry.id));
		return "drawn by Zotero";
	}
}
let itemPane = null;
const win = {
	ZoteroPane: { viewItems(items) { delegated.push(items[0]); } },
	document: { getElementById: id => id === "zotero-item-pane" ? itemPane : null }
};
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
for (const [key, value] of [
	["viewOnDoubleClick", false],
	["fileHandler.pdf", "system"],
	["fileHandler.pdf", "/custom/pdf/viewer"],
	["openReaderInNewWindow", true]
]) {
	prefs[key] = value;
	assert.equal(click(paper), false);
	assert.equal(click(pdf), false);
	delete prefs[key];
}
prefs["fileHandler.pdf"] = "";
prefs.viewOnDoubleClick = true;
prefs.openReaderInNewWindow = false;
view.itemsView.collectionTreeRow = { isDuplicates: () => true };
assert.equal(click(paper), false);
delete view.itemsView.collectionTreeRow;
view.itemsView.isSelectable = () => false;
assert.equal(click(paper), false);
delete view.itemsView.isSelectable;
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
// The reader emits the open notification only after it has loaded.
assert.deepEqual(notifications, []);

const queued = { ...pdf, attachmentSyncState: storage.SYNC_STATE_FORCE_DOWNLOAD };
const { needsDownload } = context.CitationGraphPDFPolicy;
assert.equal(needsDownload(queued), true);
assert.equal(needsDownload({ ...queued, isStoredFileAttachment: () => false }), false);
storage.getEnabledForLibrary = () => false;
assert.equal(needsDownload(queued), false);
storage.getEnabledForLibrary = () => true;

// A slow best-attachment lookup must never displace a later double-click.
let finish;
const slow = { ...paper, getBestAttachment: () => new Promise(resolve => { finish = resolve; }) };
click(slow);
view.itemsView.viewMode = "duplicates";
assert.equal(click(paper), false);
assert.equal(click(pdf), true);
delete view.itemsView.viewMode;
finish(pdf);
await new Promise(setImmediate);
assert.deepEqual(opened, [[1, 2], [2, 2]]);

// A newer native activation, a detached tree or a change of handler
// while the lookup is pending must also leave the side reader alone.
click(slow);
assert.equal(click(paper, { shiftKey: true }), false);
finish(pdf);
await new Promise(setImmediate);
click(slow);
tree.isConnected = false;
finish(pdf);
await new Promise(setImmediate);
tree.isConnected = true;
click(slow);
prefs["fileHandler.pdf"] = "system";
finish(pdf);
await new Promise(setImmediate);
assert.deepEqual(delegated, [...fallback, slow]);
delete prefs["fileHandler.pdf"];

// The real pane goes after the tree. Its close button asks the reader first,
// and closing gives the tree back the width that the splitter overwrote.
{
	const stub = library.mount;
	delete library.mount;
	library.reader = null;
	const classes = new Set();
	library.host = { setAttribute() {}, removeAttribute() {}, classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
	tree.style = { width: "40%" };
	const panes = [];
	context.CitationGraphReader = class {
		root = { setAttribute() {} };
		constructor(...args) {
			Object.assign(this, { args, shown: [], closable: false });
			panes.push(this);
		}
		select([item], file) { this.shown.push([item.id, file.id]); }
		async canClose() { return this.closable; }
		destroy() { this.destroyed = true; }
	};
	click(paper);
	await new Promise(setImmediate);
	const [pane] = panes;
	const [owner, anchor, closeButton, inLibrary] = pane.args;
	assert.equal(owner, win);
	assert.equal(anchor, tree);
	assert.equal(inLibrary, true);
	assert.deepEqual([...classes], ["cg-library-reader"]);
	click(pdf);
	await new Promise(setImmediate);
	assert.equal(panes.length, 1, "a second double-click reuses the open pane");
	assert.deepEqual(pane.shown, [[1, 2], [2, 2]]);
	tree.style.width = "512px";
	await closeButton();
	assert.equal(library.reader, pane, "a comment that could not be saved keeps the pane open");
	pane.closable = true;
	await closeButton();
	assert.equal(library.reader, null);
	assert.equal(pane.destroyed, true);
	assert.deepEqual([tree.style.width, classes.size], ["40%", 0]);

	// A pane that cannot start leaves the activation to Zotero.
	context.CitationGraphReader = class {
		root = { setAttribute() {} };
		constructor() { throw Error("No reader"); }
	};
	click(paper);
	await new Promise(setImmediate);
	assert.equal(errors.pop().message, "No reader");
	assert.equal(delegated.pop(), paper);
	assert.equal(library.reader, null);
	library.mount = stub;
}

// Removing the handler while a lookup is pending must not open a reader.
library.reader = null;
click(slow);
library.destroy();
finish(pdf);
await new Promise(setImmediate);
assert.deepEqual([handler, clicked], [null, null]);
assert.equal(library.reader, null);
assert.equal(opened.length, 2);

// An external view can request page zero or a later page. For ordinary selections
// Zotero should keep its saved position, even when it opens the PDF itself.
const embeddedPages = [], nativePages = [];
const layout = { pdfDivider: {}, setReader(reader) { this.reader = reader; } };
tree.parentElement = library.host;
const embedded = new context.CitationGraphLibraryReader(plugin, win, view, tree, layout);
context.CitationGraphReader = class {
		root = { setAttribute() {} };
	constructor(owner, anchor) {
		assert.equal(owner, win);
		assert.equal(anchor, layout.pdfDivider);
	}
	select(items, file, location) { embeddedPages.push(location?.pageIndex); }
	destroy() { this.closed = true; }
};
context.Zotero.Reader.openPreview = () => {};
win.ZoteroPane.viewItems = (items, event, options) => nativePages.push(options?.location?.pageIndex);
for (const index of [0, 3, null, -1, 0.5]) await embedded.openPaper(paper, index);
await embedded.openPaper(paper);
await embedded.openPaper({ ...pdf, parentItem: { deleted: true } }, 3);
const activeReader = embedded.reader;
assert.equal(layout.reader, activeReader);
assert.deepEqual(embeddedPages, [0, 3, undefined, undefined, undefined, undefined]);
await embedded.openPaper(missing, 3);
prefs.openReaderInNewWindow = true;
await embedded.openPaper(paper, 0);
await embedded.openPaper(paper);
assert.deepEqual(nativePages, [3, 0, undefined]);
embedded.destroy();
assert.equal(activeReader.closed, true);
assert.equal(layout.reader, null);
assert.deepEqual(errors, []);

// While the reader is open it follows the list: one paper or one PDF moves it,
// anything else leaves the document alone. Nothing here reaches Zotero's viewer.
{
	delete prefs.openReaderInNewWindow;
	const follow = new context.CitationGraphLibraryReader(plugin, win, view, tree, layout);
	const selects = [], events = [];
	context.CitationGraphReader = class {
		root = { setAttribute() {} };
		select(items, file, location, explicit) { selects.push([Array.from(items, entry => entry.id), file?.id ?? null, !!explicit]); }
		destroy() { this.closed = true; }
	};
	let selected = [];
	const table = view.itemsView;
	table.getSelectedItems = () => selected;
	table.onSelect = {
		addListener(fn) { events.push(fn); },
		removeListener(fn) { events.splice(events.indexOf(fn), 1); }
	};
	const viewed = nativePages.length;
	follow.followSelection();
	assert.deepEqual(selects, [], "selection never opens a closed reader");
	assert.equal(events.length, 0);

	// A PDF is opened from a paper while another row is selected. Zotero announces
	// that row again when it draws its list anew, and the PDF must stay.
	const row = { id: 9, isRegularItem: () => true, isPDFAttachment: () => false };
	selected = [row];
	await follow.openPaper(paper);
	assert.deepEqual(selects.splice(0), [[[1], 2, true]]);
	assert.equal(events.length, 1, "the reader listens to the list while it is open");
	events[0]();
	events[0]();
	assert.deepEqual(selects, [], "the same selection again takes no PDF away");
	const select = items => {
		selected = items;
		events[0]();
		return selects.splice(0);
	};
	assert.deepEqual(select([]), [[[], null, false]]);
	assert.deepEqual(select([]), [], "an unchanged empty selection is not announced twice");
	const note = { id: 5, isRegularItem: () => false, isPDFAttachment: () => false };
	const bare = { id: 6, isRegularItem: () => true, getAttachments: () => [] };
	assert.deepEqual(select([paper]), [[[1], null, false]]);
	assert.deepEqual(select([pdf]), [[[2], 2, false]], "a PDF row shows that very file");
	assert.deepEqual(select([bare]), [[[6], null, false]], "a paper without a file still explains itself");
	for (const selection of [[], [paper, bare], [note], [{ ...paper, deleted: true }], [{ ...pdf, parentItem: { deleted: true } }]]) {
		assert.deepEqual(select(selection), [[[], null, false]]);
	}
	table.viewMode = "duplicates";
	assert.deepEqual(select([paper]), [[[], null, false]], "a duplicate group is not a paper to read");
	assert.deepEqual(select([pdf]), [[[2], 2, false]]);
	delete table.viewMode;

	// Zotero's settings say where a double-click sends a PDF. A pane that is open follows all the same.
	prefs["fileHandler.pdf"] = "system";
	assert.deepEqual(select([paper]), [[[1], null, false]]);
	delete prefs["fileHandler.pdf"];
	assert.equal(nativePages.length, viewed, "following never asks Zotero to view an item");

	// The older tree sends the same event through addListener.
	follow.close();
	assert.equal(events.length, 0);
	delete table.onSelect;
	const legacy = [];
	table.addListener = (name, fn) => legacy.push([name, fn]);
	table.removeListener = (name, fn) => legacy.splice(legacy.findIndex(entry => entry[0] === name && entry[1] === fn), 1);
	await follow.openPaper(paper);
	assert.deepEqual(legacy.map(entry => entry[0]), ["select"]);
	follow.destroy();
	assert.equal(legacy.length, 0);
	delete table.addListener;
	delete table.removeListener;
	delete table.getSelectedItems;
}
console.log("ok - library double-click routing, specific pages, native fallback, stale activations and removal");
console.log("ok - the library reader follows one selected paper or PDF and nothing else");

// Beside an open PDF, Zotero's item pane shows the paper of that PDF wherever the
// list names no row for it. Zotero still draws the pane, from the item it is given.
{
	itemPane = new ItemPane();
	const beside = new context.CitationGraphLibraryReader(plugin, win, view, tree, layout);
	let subject = null;
	const shown = [];
	context.CitationGraphReader = class {
		root = { setAttribute() {} };
		get subject() { return subject; }
		select(items) {
			shown.push(Array.from(items, entry => entry.id));
			if (items.length === 1) [subject] = items;
		}
		destroy() {}
	};
	let selected = [];
	const table = view.itemsView;
	const listeners = [];
	table.getSelectedItems = () => selected;
	table.onSelect = { addListener: fn => listeners.push(fn), removeListener: fn => listeners.splice(listeners.indexOf(fn), 1) };
	// Zotero hands its pane the selection and draws it, as after every change of selection.
	const zoteroDraws = () => {
		itemPane.data = selected;
		const result = itemPane.render();
		assert.equal(itemPane.data, selected, "the pane keeps what Zotero gave it");
		return [result, itemPane.drawn.pop()];
	};
	const select = items => {
		selected = items;
		for (const fn of listeners) fn();
		return zoteroDraws()[1];
	};
	const one = { id: 1, isRegularItem: () => true, isPDFAttachment: () => false, getAttachments: () => [2], getBestAttachment: async () => pdf };
	const two = { id: 7, isRegularItem: () => true, isPDFAttachment: () => false };
	const paperElsewhere = { id: 8, isRegularItem: () => true, isPDFAttachment: () => false, getAttachments: () => [2], getBestAttachment: async () => pdf };
	assert.deepEqual(zoteroDraws(), ["drawn by Zotero", []], "without a PDF pane the item pane is Zotero's own");
	assert.equal(Object.hasOwn(itemPane, "render"), false);

	selected = [one];
	await beside.openPaper(one);
	assert.equal(Object.hasOwn(itemPane, "render"), true, "the pane is watched while a PDF is open");
	assert.deepEqual(zoteroDraws(), ["drawn by Zotero", [1]], "a selected row is Zotero's to show");
	assert.deepEqual(select([]), [1], "nothing selected: the paper of the PDF");
	assert.deepEqual(select([one, two]), [1, 7], "several rows are Zotero's to show");
	assert.deepEqual(select([two]), [7]);
	assert.equal(subject, two);
	assert.deepEqual(select([]), [7]);

	// A paper of another collection moves the PDF while the list keeps its row.
	selected = [one];
	for (const fn of listeners) fn();
	itemPane.drawn.length = 0;
	beside.showElsewhere(paperElsewhere);
	assert.deepEqual(shown.at(-1), [8]);
	assert.deepEqual(itemPane.drawn.splice(0), [[8]], "the item pane is drawn again, for the paper's paper");
	assert.deepEqual(zoteroDraws()[1], [8], "and stays on it while Zotero announces the same row");
	// A click on that row is a choice of its paper. A modified click, or one beside the rows, is not.
	const press = (options = {}) => {
		item = one;
		clicked({ button: 0, target: { closest: selector => selector.includes("-row-") ? { id: "items-tree-row-1" } : null }, ...options });
	};
	itemPane.drawn.length = 0;
	for (const options of [{ button: 2 }, { shiftKey: true }, { metaKey: true }, { target: { closest: () => null } }]) press(options);
	assert.deepEqual([subject, itemPane.drawn.length], [paperElsewhere, 0]);
	press();
	assert.deepEqual([subject, shown.at(-1), itemPane.drawn.splice(0)], [one, [1], [[1]]], "the PDF and the item pane are back on the row");
	const before = shown.length;
	press();
	assert.equal(shown.length, before, "a click on the row whose paper is shown asks for nothing");

	// Another row ends the choice that was made elsewhere, also when it names the same papers again later.
	beside.showElsewhere(paperElsewhere);
	assert.deepEqual(select([two]), [7]);
	assert.deepEqual(select([one]), [1]);
	// With several rows selected the paper still counts, until the selection changes.
	select([one, two]);
	beside.showElsewhere(paperElsewhere);
	assert.deepEqual(zoteroDraws()[1], [8]);
	assert.deepEqual(select([two, one]), [7, 1], "the same rows in another order are the same selection");
	// A double-click on the selected row is no choice from elsewhere.
	selected = [one];
	for (const fn of listeners) fn();
	await beside.openPaper(one);
	assert.equal(beside.elsewhere, null);
	// Opening the PDF of a paper that is not the selected row is one.
	await beside.openPaper(paperElsewhere);
	assert.deepEqual(zoteroDraws()[1], [8]);

	// A paper that has left Zotero is no longer shown, and closing gives the pane back.
	subject = null;
	assert.deepEqual(select([]), []);
	subject = paperElsewhere;
	assert.deepEqual(zoteroDraws()[1], [8]);
	itemPane.drawn.length = 0;
	beside.close();
	assert.equal(Object.hasOwn(itemPane, "render"), false, "Zotero's own method is back");
	assert.deepEqual(itemPane.drawn, [[]], "and draws the selection once more");

	// The button in the toolbar opens the pane for what is selected and closes it again.
	{
		const button = { attributes: new Set(), setAttribute(name) { this.attributes.add(name); }, removeAttribute(name) { this.attributes.delete(name); } };
		tree.ownerDocument = { getElementById: id => id === "citation-graph-tb-pdf-library" ? button : null };
		plugin.PDF_BUTTON_ID = "citation-graph-tb-pdf";
		view.tabID = "library";
		const before = shown.length;
		prefs["fileHandler.pdf"] = "system";
		selected = [two];
		await beside.toggle();
		delete prefs["fileHandler.pdf"];
		assert.ok(beside.reader, "the button opens the pane whatever a double-click would do");
		assert.deepEqual([shown.slice(before), button.attributes.has("checked")], [[[7]], true], "for the paper that is selected");
		assert.equal(Object.hasOwn(itemPane, "render"), true);
		let closable = false;
		beside.reader.canClose = async () => closable;
		await beside.toggle();
		assert.ok(beside.reader, "a comment that could not be saved keeps the pane open");
		closable = true;
		await beside.toggle();
		assert.deepEqual([beside.reader, button.attributes.has("checked")], [null, false]);
		// Nothing selected, or several rows: the pane opens and asks for one paper.
		for (const rows of [[], [one, two]]) {
			selected = rows;
			await beside.toggle();
			assert.deepEqual(shown.at(-1), [], "the pane asks for one paper");
			beside.close();
		}
		// A pane that cannot start leaves no button pressed.
		const Reader = context.CitationGraphReader;
		context.CitationGraphReader = class { constructor() { throw Error("No reader"); } };
		await beside.toggle();
		assert.equal(errors.pop().message, "No reader");
		assert.deepEqual([beside.reader, button.attributes.has("checked")], [null, false]);
		context.CitationGraphReader = Reader;
		tree.isConnected = false;
		await beside.toggle();
		assert.equal(beside.reader, null, "a list that has left the window opens nothing");
		tree.isConnected = true;
		delete view.tabID;
		delete tree.ownerDocument;
	}

	// A pane that something else watches already is left alone, and so is a window without one.
	itemPane.render = () => "another watcher";
	const taken = itemPane.render;
	selected = [one];
	await beside.openPaper(one);
	assert.equal(itemPane.render, taken);
	beside.close();
	assert.equal(itemPane.render, taken);
	itemPane = null;
	await beside.openPaper(one);
	beside.destroy();
	delete table.onSelect;
	delete table.getSelectedItems;
	assert.deepEqual(errors, []);
	console.log("ok - beside an open PDF the item pane shows the paper of that PDF where the list names none");
}
