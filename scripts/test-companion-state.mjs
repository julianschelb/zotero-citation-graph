// Match a live companion update against the page's slower startup snapshot.
// Exercise both sides of a transfer without importing the other plugin.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load(context, file) {
	vm.runInContext(readFileSync(file, "utf8"), context, { filename: file });
}

function pageDuringStartup(available) {
	const document = { documentElement: { style: { setProperty() {} }, dataset: {} }, querySelectorAll: () => [] };
	let accept;
	const window = {
		CGPageTools: {}, CGNavigation: class {}, postMessage() {},
		addEventListener(type, receive) { if (type === "message") accept = receive; }
	};
	const context = vm.createContext({ window, document });
	load(context, "content/pageBridge.js");
	load(context, "content/app.js");
	const app = window.CitationGraphPage.app;
	Object.assign(app, { restoreState() {}, build() {}, setNativeColours() {} });
	accept({ data: { cg: "companion", available } });
	app.preparePage({ companion: !available }, null);
	return app.settings.companion;
}

function changeOwner(pdf) {
	const view = {};
	const controller = { reader: pdf, destroy() {} };
	const plugin = { _libraryReaders: new Map([[view, controller]]), _shuttingDown: true };
	const Zotero = { PaperCanvas: { companion: { version: 1, ownsPDF: false } } };
	const context = vm.createContext({ Zotero });
	load(context, "src/companion.js");
	const owner = new context.CitationGraphCompanion(plugin);
	owner.unwatch(view);

	// Model the receiving reader's setKept, which clears prior selections.
	const reader = {
		select([paper], attachment, location) { Object.assign(this, { paper, attachment, location }); },
		setKept(kept) { this.kept = kept; this.selectionWhileKept = null; }
	};
	plugin._libraryReaders.set(view, { reader, mount() {}, chosen() { reader.overrodeSelection = true; }, drawItemPane() {} });
	owner.restore(view, owner.resume.get(view));
	return reader;
}

const first = { id: 1 }, second = { id: 2 };
const waiting = { item: second, attachment: null };
const kept = changeOwner({ subject: first, attachment: { parentItemID: 1 }, kept: true, selectionWhileKept: waiting });
assert.equal(kept.kept, true);
assert.ok(!kept.overrodeSelection, "the native item pane still follows the selection while pinned");
assert.equal(kept.selectionWhileKept, waiting, "unpin returns to the recent selection");

const request = { item: second, attachment: null, location: { pageIndex: 6 } };
const pending = changeOwner({ subject: second, attachment: { parentItemID: 1 }, request });
assert.equal(pending.paper, second);
assert.equal(pending.attachment, null, "never open the previous paper's file while following the selection");
assert.equal(pending.location, request.location);
for (const available of [false, true]) assert.equal(pageDuringStartup(available), available);
console.log("ok - kept and pending PDFs survive an owner change, startup respects live availability");
