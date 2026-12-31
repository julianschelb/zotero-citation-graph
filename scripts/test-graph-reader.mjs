import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const desk = { pdfInfo: async () => ({ version: "original" }) };
const errors = [];
const alerts = [];
const openTabs = [];
const Zotero = {
	alert(win, title, message) { alerts.push(message); },
	logError(error) { errors.push(error); },
	Reader: {
		open(itemID, location) { openTabs.push([itemID, location?.pageIndex]); },
		openPreview: async id => new Preview(id)
	},
	Items: { exists: () => true },
	Promise: { delay: () => new Promise(setImmediate) }
};
// A frame that its tab has removed leaves dead objects behind.
const Components = { utils: { isDeadWrapper: object => object.dead === true } };
const scope = vm.createContext({ CitationGraphDesk: desk, Zotero, Components });
loadScript(scope, "src/graphReader.js");
const policy = scope.CitationGraphPDFPolicy;
policy.needsDownload = () => false;
const a = { id: 1, getField: () => "Paper A" };
const b = { id: 2, getField: () => "Paper B" };
const attachment = id => ({ id: id + 10, fileExists: async () => true });

class NativeReader {
	constructor(id) {
		this.itemID = id;
		this._instanceID = "embedded";
	}
	_isReadOnly() { return this.itemID === 12; }
	_getState() { return { pageIndex: 2 }; }
	_setState() { assert.fail("Changed the reading position of a Zotero tab"); }
	async _open(options) {
		assert.equal(options.preview, false);
		this._internalReader = {
			_state: { primaryViewStats: options.location || this._getState(), readOnly: this._isReadOnly() },
			_annotationManager: { _unsavedAnnotations: new Map(), async _triggerSaving() {} }
		};
		return true;
	}
	uninit() {
		this.closed = (this.closed || 0) + 1;
	}
}
class Preview extends NativeReader {
	_isReadOnly() { return true; }
	_getState() { return { pageIndex: 0 }; }
	_open() { assert.fail("Used the read-only preview"); }
}

function pane() {
	const reader = Object.create(scope.CitationGraphReader.prototype);
	const frames = [];
	// The reader keeps several timers. Each test steps the one set last.
	const tasks = new Map();
	let timers = 0;
	const element = () => ({ setAttribute(name, value) { this[name] = value; } });
	const win = {
		document: {
			createXULElement() {
				const frame = {
					style: {}, setAttribute() {}, listeners: new Map(),
					addEventListener(type, fn) { this.listeners.set(type, fn); },
					removeEventListener(type, fn) { if (this.listeners.get(type) === fn) this.listeners.delete(type); },
					contentWindow: { wrappedJSObject: { createReader() {} } },
					remove() { this.removed = true; }
				};
				frames.push(frame);
				return frame;
			}
		},
		setTimeout(fn) {
			tasks.set(++timers, fn);
			return timers;
		},
		removeEventListener() {},
		clearTimeout(id) { tasks.delete(id); }
	};
	Object.assign(reader, {
		win, title: {}, message: element(), notice: element(), open: {}, keep: element(),
		root: { append() {}, remove() {} },
		splitter: { remove() {} }, popupset: { replaceChildren() {} }, fitToolbar() {}, connectControls() {}
	});
	desk.attachment = attachment;
	const tick = () => {
		const [id, task] = [...tasks].at(-1);
		tasks.delete(id);
		return task();
	};
	return { reader, frames, tick, tasks };
}

// A slow attachment lookup must never replace a more recent selection.
{
	const { reader, frames, tick } = pane();
	let resolve;
	const slow = new Promise(done => { resolve = done; });
	desk.attachment = id => id === a.id ? slow : attachment(id);
	reader.select([a]);
	const old = tick();
	reader.select([b]);
	await tick();
	resolve(attachment(a.id));
	await old;
	await new Promise(setImmediate);
	assert.equal(frames.length, 1);
	assert.equal(reader.native.itemID, 12);
	assert.equal(reader.native._internalReader._state.readOnly, true);
	assert.equal(reader.title.textContent, "Paper B");
	reader.select([b]);
	assert.equal(reader.browser.style.visibility, "visible");
	await tick();
	assert.equal(frames.length, 1);
}

// Clearing the selection or selecting several papers keeps the last single
// paper open. Only another single paper or the loss of the kept one changes it.
{
	const { reader, frames, tick } = pane();
	const lookups = [];
	desk.attachment = id => {
		lookups.push(id);
		return attachment(id);
	};
	reader.select([]);
	assert.match(reader.message.textContent, /Select one paper/);
	await tick();
	assert.equal(frames.length, 0);
	assert.equal(reader.open.disabled, true);

	// An explicit attachment applies to its own call. Later refreshes ask again.
	reader.select([a], attachment(a.id));
	await tick();
	assert.deepEqual(lookups, []);
	const native = reader.native;
	for (const selection of [[], [a, b], []]) {
		reader.select(selection);
		assert.equal(reader.browser.style.visibility, "visible", "no loading message for the kept paper");
		assert.equal(reader.title.textContent, "Paper A");
		await tick();
		assert.equal(reader.native, native);
		assert.equal(reader.displayed, a.id);
		assert.equal(reader.open.disabled, false);
	}
	assert.deepEqual(lookups, [a.id, a.id, a.id]);
	assert.equal(frames.length, 1);
	assert.equal(native.closed, undefined);

	const other = { id: 2, getField: () => "Paper B" };
	reader.select([other]);
	await tick();
	assert.equal(reader.native.itemID, 12);
	assert.equal(native.closed, 1);
	reader.select([a, other]);
	await tick();
	assert.equal(reader.displayed, other.id);

	// A paper in the trash, under a trashed parent or erased is let go.
	for (const lose of [paper => { paper.deleted = true; }, paper => { paper.parentItem = { deleted: true }; },
		paper => { Zotero.Items.exists = id => id !== paper.id; }]) {
		const paper = { id: 2, getField: () => "Paper B" };
		reader.select([paper]);
		await tick();
		assert.equal(reader.displayed, paper.id);
		lose(paper);
		reader.select([]);
		assert.match(reader.message.textContent, /Select one paper/);
		assert.equal(reader.title.textContent, "PDF reader");
		await tick();
		assert.equal(reader.native, null);
		assert.equal(reader.open.disabled, true);
		assert.equal(reader.displayed, null);
		Zotero.Items.exists = () => true;
	}
}

// Open a Desk page directly, then reuse the same editor for another page.
// A normal activation should leave the current page alone.
{
	const { reader, frames, tick } = pane();
	const pdf = attachment(a.id);
	reader.select([a], pdf, { pageIndex: 0 });
	await tick();
	const state = reader.native._internalReader._state;
	assert.equal(state.primaryViewStats.pageIndex, 0);
	reader.native.navigate = location => { state.primaryViewStats = location; };
	reader.select([a], pdf, { pageIndex: 5 });
	await tick();
	reader.select([a], pdf);
	await tick();
	assert.equal(state.primaryViewStats.pageIndex, 5);
	assert.equal(frames.length, 1);
}

// Only the embedded instance uses normal permissions and the saved page.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	assert.equal(native._internalReader._state.readOnly, false);
	assert.equal(native._isReadOnly, NativeReader.prototype._isReadOnly);
	assert.equal(native._getState, NativeReader.prototype._getState);
	assert.notEqual(native._setState, NativeReader.prototype._setState, "leave the position saved by a Zotero tab alone");
	assert.deepEqual([native._window, native._popupset], [reader.win, reader.popupset]);
	await reader.openTab();
	assert.deepEqual(openTabs, [[11, 2]]);

	// The sidebar of the next document opens the way this one was left.
	native._onToggleSidebarCallback(true);
	native._onChangeSidebarWidthCallback(310);
	reader.select([b]);
	await tick();
	assert.deepEqual([reader.native._sidebarOpen, reader.native._sidebarWidth], [true, 310]);
	reader.select([a]);
	await tick();
	const added = [];
	const removed = [];
	reader.native.setAnnotations = items => added.push(...items);
	reader.native.unsetAnnotations = keys => removed.push(...keys);
	Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [{ id: 1 }, { id: 2 }] }) };
	await reader.notify("modify", [1, 2, 3], { 1: { instanceID: "embedded" } });
	await reader.notify("delete", [2, 3], { 2: { key: "external" }, 3: { key: "unrelated" } });
	assert.deepEqual(added, [{ id: 2 }]);
	assert.deepEqual(removed, ["external"]);
}

// A user can close the pane while handing off to another tab. The last
// keystroke must be saved once and no tab should open after cancellation.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	const manager = native._internalReader._annotationManager;
	manager._unsavedAnnotations.set("annotation", "comment");
	let saves = 0;
	manager._triggerSaving = async () => {
		saves++;
		manager._savingInProgress = true;
		manager._unsavedAnnotations.clear();
		await new Promise(setImmediate);
		assert.equal(manager._skipAnnotationSavingDebounce, true);
		assert.equal(native.closed, undefined);
		manager._savingInProgress = false;
	};
	const handoff = reader.openTab();
	reader.destroy();
	await Promise.all([handoff, scope.CitationGraphReader.flush()]);
	assert.equal(manager._skipAnnotationSavingDebounce, undefined);
	assert.equal(native.closed, 1);
	assert.equal(saves, 1);
	assert.equal(openTabs.length, 1);
}

// Closing during open must release even observers that registered late.
{
	const { reader, frames, tick } = pane();
	let finish;
	const opening = new Promise(resolve => { finish = resolve; });
	const original = NativeReader.prototype._open;
	NativeReader.prototype._open = async function (options) {
		await opening;
		return original.call(this, options);
	};
	reader.select([a]);
	const pending = tick();
	await new Promise(setImmediate);
	const native = reader.native;
	reader.destroy();
	let flushed = false;
	const flush = scope.CitationGraphReader.flush().then(() => { flushed = true; });
	await new Promise(setImmediate);
	assert.equal(flushed, false);
	finish();
	await pending;
	await flush;
	assert.equal(native.closed, 1);
	assert.equal(frames[0].removed, true);
	assert.equal(reader.request, null);
	assert.equal(reader.open.disabled, true);
	NativeReader.prototype._open = original;
}

// Refreshes can be in flight while an edit is being written. Closing the
// panel must keep the original browser alive until the write completes.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	const manager = native._internalReader._annotationManager;
	manager._savingInProgress = true;
	reader.select([a]);
	const refresh = tick();
	reader.destroy();
	await refresh;
	assert.equal(native.closed, undefined);
	manager._savingInProgress = false;
	await scope.CitationGraphReader.flush();
	assert.equal(native.closed, 1);
}
assert.deepEqual(errors, []);

// A closing tab removes the frame within the same turn, while Zotero is still
// writing an earlier state. The comment typed last is written from a copy, a
// removal is completed, a read-only annotation is left alone, nothing is reported.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	const manager = native._internalReader._annotationManager;
	manager._unsavedAnnotations.set("NEW", { id: "NEW", type: "highlight", comment: "Last words", authorName: "Me" });
	manager._unsavedAnnotations.set("SHARED", { id: "SHARED", comment: "Not mine to change" });
	manager._unsavedAnnotations.set("GONE", null);
	manager._triggerSaving = () => assert.fail("The frame cannot finish another save");
	const pdf = { id: 11, libraryID: 1 };
	const saved = [], erased = [];
	const records = {
		GONE: { parentID: 11, isAnnotation: () => true, eraseTx: async () => erased.push("GONE") },
		SHARED: { parentID: 11, isAnnotation: () => true, isEditable: () => false }
	};
	Zotero.Items = { exists: () => true, get: () => pdf, getByLibraryAndKey: (libraryID, key) => records[key] };
	Zotero.DB = { waitForTransaction: async () => {} };
	Zotero.Annotations = { saveFromJSON: async (attachment, json, options) => saved.push([attachment === pdf, json, options]) };
	let live = true;
	Object.defineProperty(manager, "_savingInProgress", { get() {
		assert.ok(live, "Read the editor of a removed frame");
		return true;
	} });
	reader.destroy();
	assert.equal(manager._unsavedAnnotations.size, 0, "the copies are taken before the frame goes");
	await new Promise(setImmediate);
	assert.deepEqual(saved, [], "wait for Zotero's own write while the frame lives");
	live = false;
	manager.dead = true;
	await scope.CitationGraphReader.flush();
	assert.equal(JSON.stringify(saved), JSON.stringify([[true,
		{ id: "NEW", type: "highlight", comment: "Last words", key: "NEW" }, { notifierData: { instanceID: "embedded" } }]]));
	assert.deepEqual(erased, ["GONE"]);
	assert.deepEqual([errors, alerts], [[], []]);
	assert.equal(native.closed, 1);
	Zotero.Items = { exists: () => true };
	delete Zotero.DB;
	delete Zotero.Annotations;
}

// A failed save must leave the original editor intact for inspection.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	const manager = native._internalReader._annotationManager;
	manager._unsavedAnnotations.set("annotation", "pending");
	manager._triggerSaving = async () => { throw Error("Storage unavailable"); };
	reader.select([b]);
	await tick();
	assert.equal(errors.pop().message, "Storage unavailable");
	assert.equal(native.closed, undefined);
	assert.equal(reader.title.textContent, "Paper A");
	assert.equal(reader.browser.style.visibility, "visible");
	// The document is still the one on screen, with its header buttons.
	assert.equal(reader.open.disabled, false);
	assert.equal(reader.displayed, a.id);
	reader.select([]);
	await tick();
	assert.equal(reader.native, native, "clearing the selection keeps the editor that could not save");
	reader.select([a]);
	await tick();
	assert.equal(reader.native, native);
	assert.equal(reader.browser.style.visibility, "visible");
	assert.equal(manager._skipAnnotationSavingDebounce, undefined);
}

// A completed native save can leave an empty queue and an error, and Zotero
// keeps that error for as long as the document is open. Both closing the
// panel and handing off to another tab must see it until it was shown once.
// After that the same failure cannot stop the pane again.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	Object.assign(native._internalReader._state, { readOnly: true, errorMessage: "Write failed" });
	alerts.length = 0;
	await assert.rejects(reader.openTab(), /Write failed/);
	assert.equal(await reader.canClose(), false);
	assert.equal(errors.pop().message, "Write failed");
	assert.deepEqual(alerts.splice(0), ["Write failed"]);
	assert.equal(reader.browser.style.visibility, "visible");
	assert.equal(await reader.canClose(), true);
	const tabs = openTabs.length;
	await reader.openTab();
	assert.equal(openTabs.length, tabs + 1);
	reader.select([b]);
	await tick();
	assert.equal(native.closed, 1);
	assert.equal(reader.native.itemID, 12);

	// Each document reports its own failure, and a refresh of the selection
	// that follows the report replaces the failed editor.
	const next = reader.native;
	Object.assign(next._internalReader._state, { readOnly: true, errorMessage: "Write failed" });
	reader.select([a]);
	await tick();
	assert.equal(errors.pop().message, "Write failed");
	assert.deepEqual(alerts.splice(0), ["Write failed"]);
	assert.equal(reader.native, next);
	reader.select([a]);
	await tick();
	assert.equal(next.closed, 1);
	assert.equal(reader.native.itemID, 11);
	reader.destroy();
	await scope.CitationGraphReader.flush();
	assert.deepEqual([errors, alerts], [[], []]);
}

// A removal that Zotero could not complete stays in the database, and a
// stuck write never finishes. Wait and report once. The next close goes ahead.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const clock = vm.runInContext("Date", scope);
	const { now } = clock;
	const { delay } = Zotero.Promise;
	let elapsed = 0, polls = 0;
	clock.now = () => now() + elapsed;
	Zotero.Promise.delay = () => {
		polls++;
		elapsed += 4000;
		return delay();
	};
	Zotero.Items = { exists: () => true, get: () => ({ id: 11, libraryID: 1 }), getByLibraryAndKey: () => ({ parentID: 11 }) };
	reader.deleting = new Set(["annotation"]);
	assert.equal(await reader.canClose(), false);
	assert.match(errors.pop().message, /Timed out/);
	assert.equal(alerts.splice(0).length, 1);
	polls = 0;
	assert.equal(await reader.canClose(), true);
	assert.equal(polls, 0, "do not wait again for a removal that failed");

	const manager = reader.native._internalReader._annotationManager;
	manager._savingInProgress = true;
	assert.equal(await reader.canClose(), false);
	assert.match(errors.pop().message, /Timed out/);
	assert.equal(await reader.canClose(), true);
	assert.equal(alerts.splice(0).length, 1);

	// A save that succeeds in between makes the next failure a new one.
	manager._savingInProgress = false;
	assert.equal(await reader.canClose(), true);
	manager._savingInProgress = true;
	assert.equal(await reader.canClose(), false);
	assert.match(errors.pop().message, /Timed out/);
	assert.equal(alerts.splice(0).length, 1);
	manager._savingInProgress = false;

	// Teardown waits for a write that never completes until the deadline.
	// It then reports the loss and still releases the document.
	const closing = pane();
	closing.reader.select([a]);
	await closing.tick();
	const native = closing.reader.native;
	native._internalReader._annotationManager._savingInProgress = true;
	closing.reader.destroy();
	await scope.CitationGraphReader.flush();
	assert.match(errors.pop().message, /Timed out/);
	assert.equal(alerts.splice(0).length, 1);
	assert.equal(native.closed, 1);
	assert.equal(closing.frames[0].removed, true);
	clock.now = now;
	Zotero.Promise.delay = delay;
	Zotero.Items = { exists: () => true };
}

// Unlike a reader tab, the embedded preview does not import annotations made
// outside Zotero. The check must finish before the annotation list loads, in
// a graph tab as well as beside the library.
{
	const { reader, frames, tick } = pane();
	const order = [];
	const { openPreview } = Zotero.Reader;
	let finishImport;
	Zotero.Reader.triggerAnnotationsImportCheck = id => new Promise(resolve => {
		order.push("import " + id);
		finishImport = resolve;
	});
	Zotero.Reader.openPreview = id => {
		order.push("open " + id);
		return openPreview(id);
	};
	reader.select([a], attachment(a.id), { pageIndex: 4 });
	const loading = tick();
	await new Promise(setImmediate);
	assert.deepEqual(order, ["import 11"]);
	assert.equal(frames.length, 0);
	assert.match(reader.message.textContent, /Loading PDF/);
	finishImport();
	await loading;
	assert.deepEqual(order, ["import 11", "open 11"]);
	assert.equal(reader.displayed, a.id);
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 4,
		"the Desk page survives the annotation import check");

	// A file that cannot be imported can still be read.
	Zotero.Reader.triggerAnnotationsImportCheck = async () => { throw Error("Encrypted"); };
	reader.select([b]);
	await tick();
	assert.equal(errors.pop().message, "Encrypted");
	assert.equal(reader.displayed, b.id);

	// Closing the pane during the check leaves no document behind.
	Zotero.Reader.triggerAnnotationsImportCheck = () => new Promise(resolve => { finishImport = resolve; });
	reader.select([a]);
	const pending = tick();
	await new Promise(setImmediate);
	reader.destroy();
	finishImport();
	await pending;
	await scope.CitationGraphReader.flush();
	assert.equal(frames.length, 2);
	assert.equal(order.length, 3);
	delete Zotero.Reader.triggerAnnotationsImportCheck;
	Zotero.Reader.openPreview = openPreview;
}

// A graph preview should never allow edits to an obsolete copy of a PDF.
{
	const { reader, tick } = pane();
	policy.needsDownload = () => true;
	reader.select([a]);
	await tick();
	assert.match(reader.message.textContent, /download/);
	assert.equal(reader.open.disabled, true);
	assert.equal(reader.native, undefined);
	policy.needsDownload = () => false;
}

// A replacement can keep the Zotero attachment ID. Reuse an unchanged
// native reader, but retire the old document and its observer on replacement.
{
	const { reader, frames, tick } = pane();
	const originalInfo = desk.pdfInfo;
	let version = "first";
	desk.pdfInfo = async () => ({ version });
	reader.select([a]);
	await tick();
	const original = reader.native;
	reader.select([a]);
	await tick();
	assert.equal(reader.native, original);
	version = "replacement";
	reader.select([a]);
	await tick();
	assert.notEqual(reader.native, original);
	assert.equal(original.closed, 1);
	assert.equal(frames[0].removed, true);
	desk.pdfInfo = originalInfo;
}

// A late modification cannot resurrect a deletion, and a pending local
// comment cannot write the removed annotation back on the next save.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	const order = [];
	let finish;
	Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [{ id: 21, key: "external" }] }) };
	native.setAnnotations = () => new Promise(resolve => {
		finish = () => { order.push("modify"); resolve(); };
	});
	native.unsetAnnotations = () => order.push("delete");
	const modify = reader.notify("modify", [21]);
	const pending = native._internalReader._annotationManager._unsavedAnnotations;
	pending.set("external", "unsaved");
	const removal = reader.notify("delete", [21], { 21: { key: "external" } });
	assert.equal(pending.size, 0, "cancel pending edits before the earlier update finishes");
	finish();
	await Promise.all([modify, removal]);
	assert.deepEqual(order, ["modify", "delete"]);
	assert.equal(pending.size, 0);
}

// A batch modification already sees the database after a deletion, but
// the reader must retain enough information to remove the old highlight.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	native.annotationItemIDs = [21];
	const removed = [];
	native.unsetAnnotations = keys => removed.push(...keys);
	native.setAnnotations = () => {};
	const pending = native._internalReader._annotationManager._unsavedAnnotations;
	pending.set("gone", "editing");
	Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [{ id: 22, key: "new" }] }) };
	await reader.notify("add", [22]);
	await reader.notify("delete", [21], { 21: { key: "gone" } });
	assert.deepEqual(removed, ["gone"]);
	assert.deepEqual([...native.annotationItemIDs], [22]);
	assert.equal(pending.size, 0);
}

// Deletions are asynchronous and finish outside Zotero's save callback.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	let stored = { parentID: 11 };
	Zotero.Items = { exists: () => true, get: () => ({ id: 11, libraryID: 1 }), getByLibraryAndKey: () => stored };
	reader.deleting = new Set(["annotation"]);
	const count = openTabs.length;
	const handoff = reader.openTab();
	await new Promise(setImmediate);
	assert.equal(openTabs.length, count);
	stored = null;
	await handoff;
	assert.equal(openTabs.length, count + 1);
}

// Repeating a double-click during setup reuses the mounted document.
// Zotero should still see one open and one close for the library reader.
{
	const { reader, frames, tick } = pane();
	reader.library = true;
	const events = [];
	Zotero.Notifier = { trigger: (...args) => events.push(args) };
	const openPreview = Zotero.Reader.openPreview;
	const activate = () => reader.select([a], null, undefined, true);
	Zotero.Reader.openPreview = async id => {
		Zotero.Reader.openPreview = openPreview;
		activate();
		return openPreview(id);
	};
	activate();
	await tick();
	await reader.loading;
	assert.equal(reader.displayed, a.id);
	assert.equal(frames.length, 1);
	assert.deepEqual(events, [["open", "file", 11]]);

	activate();
	await tick();
	reader.destroy();
	await scope.CitationGraphReader.flush();
	assert.deepEqual(events, [["open", "file", 11], ["close", "file", 11]]);
}

// An attachment can go to the trash or be erased while it is open. The pane
// lets that document go and looks at its paper again.
{
	const { reader, tick } = pane();
	const paper = { id: 1, getField: () => "Paper A" };
	for (const [stored, next, message] of [
		[{ deleted: true }, { id: 21, fileExists: async () => true }, ""],
		[null, null, "This paper has no PDF attachment."],
		[{ parentItem: paper }, null, "Select one paper to see its PDF."]
	]) {
		paper.deleted = false;
		desk.attachment = attachment;
		Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [] }) };
		reader.select([paper]);
		await tick();
		const native = reader.native;
		assert.equal(native.itemID, 11);

		paper.deleted = !!stored?.parentItem;
		Zotero.Items.get = () => stored;
		desk.attachment = async () => next;
		await reader.notify("modify", [11]);
		await tick();
		assert.equal(native.closed, 1);
		assert.equal(reader.native?.itemID, next?.id);
		assert.equal(reader.message.textContent, message);
		assert.equal(reader.open.disabled, !next);
	}
	desk.attachment = attachment;
	Zotero.Items = { exists: () => true };
}

// Changes that arrive while a document opens wait until it is ready and
// then apply in the order Zotero sent them.
{
	const { reader, tick } = pane();
	const applied = [];
	let finish;
	const { _open } = NativeReader.prototype;
	Object.assign(NativeReader.prototype, {
		async _open(options) {
			await new Promise(resolve => { finish = resolve; });
			return _open.call(this, options);
		},
		setAnnotations(items) { applied.push(...items.map(item => item.id)); },
		unsetAnnotations(keys) { applied.push(...keys); }
	});
	Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [{ id: 31, key: "first" }, { id: 32, key: "second" }] }) };
	reader.select([a]);
	const opening = tick();
	await new Promise(setImmediate);
	await reader.notify("add", [31]);
	await reader.notify("modify", [32]);
	await reader.notify("delete", [31], { 31: { key: "first" } });
	assert.deepEqual(applied, []);
	finish();
	await opening;
	assert.deepEqual(applied, [31, 32, "first"]);
	assert.deepEqual([...reader.native.annotationItemIDs], [32]);
	assert.equal(reader.duringOpen, null);
	NativeReader.prototype._open = _open;
	delete NativeReader.prototype.setAnnotations;
	delete NativeReader.prototype.unsetAnnotations;
	Zotero.Items = { exists: () => true };
}

// Zotero's editor reports a removal outside its save callback. Remember the
// key until the record is gone, and send keyboard users leaving the embedded
// document to the two buttons around it.
{
	const { reader, tick } = pane();
	delete reader.connectControls;
	const frame = {}, focused = [], removed = [];
	Components.utils.exportFunction = (callback, target) => {
		assert.equal(target, frame);
		return callback;
	};
	reader.closeButton = { focus: () => focused.push("close") };
	reader.open.focus = () => focused.push("open");
	const { _open } = NativeReader.prototype;
	let editor = ids => removed.push(...ids);
	NativeReader.prototype._open = async function (options) {
		const opened = await _open.call(this, options);
		this._iframeWindow = frame;
		this._internalReader._onDeleteAnnotations = editor;
		return opened;
	};
	reader.select([a]);
	await tick();
	const native = reader.native;
	const internal = native._internalReader;
	internal._onToolbarShiftTab();
	internal._onIframeTab();
	assert.deepEqual(focused, ["close", "open"]);

	internal._onDeleteAnnotations(["gone"]);
	assert.deepEqual(removed, ["gone"]);
	assert.deepEqual([...reader.deleting], ["gone"]);
	// A late update from another reader must not bring the annotation back.
	const restored = [];
	native.setAnnotations = items => restored.push(...items);
	native.unsetAnnotations = () => {};
	native.annotationItemIDs = [41];
	Zotero.Items = { exists: () => true, get: () => ({ getAnnotations: () => [{ id: 41, key: "gone" }] }) };
	await reader.notify("modify", [41]);
	assert.deepEqual(restored, []);
	await reader.notify("delete", [41], { 41: { key: "gone" } });
	assert.equal(reader.deleting.size, 0);

	// An editor without that callback is left as it is.
	editor = undefined;
	reader.select([b]);
	await tick();
	assert.equal(reader.native._internalReader._onDeleteAnnotations, undefined);
	assert.equal(reader.deleting, null);
	NativeReader.prototype._open = _open;
	delete Components.utils.exportFunction;
	Zotero.Items = { exists: () => true };
}

// A changed private API must leave a usable Open in Tab action.
{
	const { reader, tick } = pane();
	Zotero.Reader.openPreview = async () => ({});
	reader.select([a]);
	await tick();
	assert.equal(errors.length, 1);
	assert.equal(reader.browser, null);
	assert.equal(reader.open.disabled, false);
	await reader.openTab();
	assert.deepEqual(openTabs.at(-1), [11, undefined]);
	Zotero.Reader.openPreview = async id => new Preview(id);
	errors.length = 0;
}

// Following a selection keeps the PDF on screen until the next one is ready,
// and a paper that was only passed over is not reported to Zotero as read.
{
	const { reader, frames, tick, tasks } = pane();
	reader.library = true;
	const events = [];
	Zotero.Notifier = { trigger: (...args) => events.push(args) };
	// The host hears which file is about to be reported, before Zotero saves it.
	Zotero.CitationGraph = { attachmentRead: file => events.push(["about to mark", file.id]) };
	const { READ_DELAY, FOLLOW_DELAY, OPEN_DELAY } = scope.CitationGraphReader;
	assert.ok(FOLLOW_DELAY >= 200 && FOLLOW_DELAY > OPEN_DELAY && READ_DELAY >= 3000);
	reader.select([a]);
	await tick();
	assert.equal(reader.displayed, a.id);
	assert.deepEqual(events, [], "showing a file is not yet reading it");
	assert.equal(tasks.size, 1, "one timer waits for the paper to count as read");

	reader.select([b]);
	assert.equal(reader.browser.style.visibility, "visible", "the old PDF stays while the next one waits");
	assert.equal(reader.title.textContent, "Paper A");
	assert.equal(reader.message["aria-live"], "off");
	await tick();
	assert.equal(reader.native.itemID, 12);
	assert.equal(reader.title.textContent, "Paper B");
	assert.deepEqual(events, [], "no open and no close for a paper that was passed over");
	assert.equal(frames[0].listeners.has("wheel"), false);

	// Staying on a paper marks it once. Scrolling or clicking does so at once.
	await tick();
	assert.deepEqual(events.splice(0, 1), [["about to mark", 12]]);
	assert.deepEqual(events, [["open", "file", 12]]);
	assert.equal(frames[1].listeners.has("wheel"), false);
	reader.select([a]);
	await tick();
	assert.deepEqual(events.splice(0), [["open", "file", 12], ["close", "file", 12]]);
	frames[2].listeners.get("wheel")();
	assert.deepEqual(events.splice(0, 1), [["about to mark", 11]]);
	assert.deepEqual(events, [["open", "file", 11]]);
	assert.equal(tasks.size, 0);
	reader.select([a]);
	await tick();
	assert.deepEqual(events, [["open", "file", 11]], "a repeated selection does not mark the paper again");

	// Clearing the selection cancels a switch that has not started.
	reader.select([b]);
	reader.select([]);
	await tick();
	assert.equal(reader.native.itemID, 11);
	reader.destroy();
	await scope.CitationGraphReader.flush();
	assert.deepEqual(events, [["open", "file", 11], ["close", "file", 11]]);
	delete Zotero.Notifier;
	delete Zotero.CitationGraph;
}

// A paper without a PDF on this computer takes the place of the last PDF, under
// its own title. The item pane beside it shows the paper this pane is about.
{
	const { reader, frames, tick } = pane();
	const missing = { id: 3, getField: () => "Paper C" };
	const queued = { id: 4, getField: () => "" };
	const files = { 3: null, 4: { id: 14, fileExists: async () => true } };
	desk.attachment = id => id in files ? files[id] : attachment(id);
	policy.needsDownload = file => file.id === 14;
	assert.equal(reader.subject, null, "an empty pane is about no paper");
	reader.select([missing]);
	assert.equal(reader.subject, missing, "the pane is about a paper as soon as it is selected");
	await tick();
	assert.equal(reader.message.textContent, "This paper has no PDF attachment.");
	assert.equal(reader.title.textContent, "Paper C");

	reader.select([a]);
	await tick();
	const native = reader.native;
	assert.deepEqual([reader.subject, reader.displayed], [a, a.id]);
	reader.select([missing]);
	assert.equal(reader.browser.style.visibility, "visible", "the PDF stays until it is known that the next paper has none");
	await tick();
	assert.equal(native.closed, 1, "the PDF of the last paper is released");
	assert.equal(reader.title.textContent, "Paper C");
	assert.equal(reader.message.textContent, "This paper has no PDF attachment.");
	assert.equal(reader.message.hidden, false);
	assert.deepEqual([reader.subject, reader.displayed, reader.native, reader.open.disabled, reader.keep.disabled], [missing, null, null, true, true]);

	// Clearing the selection or selecting several papers leaves the pane on that
	// paper. It asks again without saying Loading in between.
	for (const selection of [[], [a, b], [missing]]) {
		reader.select(selection);
		assert.equal(reader.message.textContent, "This paper has no PDF attachment.", "no Loading in between");
		await tick();
		assert.deepEqual([reader.subject, reader.title.textContent, reader.message.textContent],
			[missing, "Paper C", "This paper has no PDF attachment."]);
	}
	// A file that has since been attached is shown when the paper is asked for again.
	files[3] = { id: 13, parentItemID: 3, fileExists: async () => true };
	reader.select([]);
	await tick();
	assert.deepEqual([reader.displayed, reader.native.itemID, reader.message.hidden], [missing.id, 13, true]);
	files[3] = null;

	reader.select([queued]);
	await tick();
	assert.equal(reader.message.textContent, "Open this PDF in Zotero to download the latest copy.");
	assert.deepEqual([reader.subject, reader.displayed, reader.title.textContent], [queued, null, "PDF reader"]);

	// The paper on screen loses its own file: the PDF goes and the pane says so.
	reader.select([a]);
	await tick();
	const shown = reader.native;
	const file = reader.attachment;
	file.fileExists = async () => false;
	reader.select([a], file);
	await tick();
	assert.equal(shown.closed, 1);
	assert.equal(reader.message.textContent, "The PDF is missing on this computer.");
	assert.equal(reader.subject, a);

	// A paper that has left Zotero is no subject for the item pane.
	Zotero.Items.exists = id => id !== a.id;
	assert.equal(reader.subject, null);
	Zotero.Items.exists = () => true;
	assert.ok(frames.length >= 3);
	policy.needsDownload = () => false;
	desk.attachment = attachment;
}

// Keep This PDF holds the document against selection. A double-click, a
// pinned page or the loss of the file end it.
{
	const { reader, tick, tasks } = pane();
	reader.select([a]);
	await tick();
	const native = reader.native;
	reader.setKept(true);
	assert.equal(reader.keep["aria-pressed"], "true");
	for (const selection of [[b], [], [a, b]]) {
		reader.select(selection);
		assert.equal(tasks.size, 0, "nothing is scheduled while the PDF is kept");
	}
	assert.equal(reader.native, native);
	reader.select([b], null, { pageIndex: 3 }, true);
	assert.equal(reader.keep["aria-pressed"], "false");
	await tick();
	assert.equal(reader.native.itemID, 12);
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 3);

	reader.setKept(true);
	reader.attachment.deleted = true;
	desk.attachment = async () => null;
	reader.select([]);
	assert.equal(reader.kept, false, "a file that left Zotero is not kept");
	await tick();
	assert.equal(reader.native, null);
	desk.attachment = attachment;
}

// Letting go of a PDF follows the current row even without a second click.
{
	const { reader, tick } = pane();
	reader.select([a]);
	await tick();
	reader.setKept(true);
	reader.select([b]);
	reader.setKept(false);
	assert.equal(reader.subject, b, "resume from the latest selection");
	await tick();
	assert.equal(reader.displayed, b.id);
	reader.setKept(true);
	reader.select([a]);
	reader.select([]);
	reader.setKept(false);
	assert.equal(reader.subject, b, "the current selection is empty");
}

// The selection notice that follows a double-click or a pinned page names the
// same paper. It must not undo the page. A file opened from its own row stays
// the file of its paper.
{
	const { reader, frames, tick } = pane();
	const second = { id: 31, parentItemID: a.id, fileExists: async () => true };
	const lookups = [];
	desk.attachment = id => {
		lookups.push(id);
		return attachment(id);
	};
	reader.select([a], second, { pageIndex: 4 }, true);
	reader.select([a]);
	await tick();
	assert.equal(reader.native.itemID, 31);
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 4);
	reader.select([a]);
	await tick();
	assert.equal(reader.native.itemID, 31);
	assert.deepEqual(lookups, [], "the paper keeps the file that was chosen for it");
	reader.select([b]);
	await tick();
	reader.select([a]);
	await tick();
	assert.equal(reader.native.itemID, 11, "another paper ends the choice");
	assert.equal(frames.length, 3);
	desk.attachment = attachment;
}

// The pane remembers where each PDF was left, for this session. It never
// writes the position that a Zotero tab saved.
{
	const { reader, tick } = pane();
	const { pages } = scope.CitationGraphNativeReader;
	pages.clear();
	reader.select([a]);
	await tick();
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 2, "Zotero's saved page the first time");
	reader.native._setState({ pageIndex: 9 });
	assert.equal(pages.size, 0, "the page is read when the document leaves, not from the reader's first reports");
	reader.native._internalReader._state.primaryViewStats = { pageIndex: 7 };
	reader.select([b]);
	await tick();
	assert.equal(JSON.stringify([...pages]), "[[11,7]]");

	reader.select([a]);
	await tick();
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 7);
	assert.equal(JSON.stringify([...pages]), "[[11,7],[12,2]]");

	// A document that was replaced before anyone saw it, or before its view
	// had gone to its place, keeps the page it was left at earlier.
	reader.native._internalReader._state.primaryViewStats = { pageIndex: 0 };
	reader.seen = false;
	reader.rememberPage();
	Object.assign(reader, { seen: true, settled: false });
	reader.rememberPage();
	assert.equal(pages.get(11), 7);
	reader.select([b]);
	await tick();
	reader.select([a], attachment(a.id), { pageIndex: 0 }, true);
	await tick();
	assert.equal(reader.native._internalReader._state.primaryViewStats.pageIndex, 0, "a pinned page wins, page one included");
	assert.equal(pages.get(11), 7, "a view that had not settled did not report its page");
	for (const pageIndex of [-1, 1.5, undefined]) scope.CitationGraphNativeReader.rememberPage(11, pageIndex);
	assert.equal(pages.get(11), 7);

	// Only the papers read most recently are remembered.
	const limit = scope.CitationGraphNativeReader.MAX_PAGES;
	for (let id = 100; id < 100 + limit; id++) scope.CitationGraphNativeReader.rememberPage(id, 1);
	assert.equal(pages.size, limit);
	assert.equal(pages.has(11), false);
	pages.clear();
}
console.log("ok - native reader selection, permissions, tab handoff, annotation sync, teardown and fallback");
console.log("ok - following a selection, the kept PDF, read marking and the remembered page");
