// One page edits a saved view at a time: in the library pane, in tabs and in several windows.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const files = new Map();                 // what each saved file holds
const revisions = new Map();             // how often each file was written
const log = [];
let front = null, active = null;
const context = vm.createContext({
	setTimeout, clearTimeout,
	CitationGraphDesk: { async flush() { log.push("store flushed"); } },
	IOUtils: {
		async readUTF8(path) {
			if (!files.has(path)) throw new Error("unreadable");
			return files.get(path);
		}
	},
	Services: { focus: { get activeWindow() { return active; } } },
	Zotero: { logError(error) { throw error; }, getMainWindow: () => front }
});
loadScript(context, "src/editors.js");
const editors = context.CitationGraphEditors;
editors.REFRESH_DELAY = 5;

const plugin = {
	_libraryPanes: new Map(), _tabs: new Map(), _windows: new Set(), _shuttingDown: false,
	pausePDFRead() {}, schedulePDFRead() {},
	deliverDrops(entry) { log.push("drops to " + entry.name); }
};
const makeWindow = name => {
	const win = { name, Zotero_Tabs: { selectedID: "zotero-pane" } };
	plugin._windows.add(win);
	return win;
};
// A page as the host keeps it. Its desk exists once the page has asked for its file.
function page(name, win, file, { tabID = null, pane = null } = {}) {
	const entry = {
		name, win, tabID,
		iframe: { _cgReady: true, contentWindow: Object.assign(new EventTarget(), { Event, location: { reload() { log.push(name + " reloads"); } } }) }
	};
	entry.iframe.contentWindow.addEventListener("citation-graph-flush", () => log.push(name + " flushes" + (entry.suspended ? " while resting" : "")));
	entry.read = () => {
		entry.session = {
			desk: {
				file, conflict: null, revision: revisions.get(file) || 0, seen: files.get(file),
				get currentRevision() { return revisions.get(file) || 0; },
				// The same work, apart from a selection or a camera.
				isUpToDate(current) { return current.split("|")[0] === String(this.seen).split("|")[0]; }
			}
		};
		editors.opened(plugin, entry);
		return entry;
	};
	if (tabID) plugin._tabs.set(tabID, entry);
	if (pane) {
		pane.win = win;
		pane.activeEntry = entry;
		pane.reload = page => log.push(page.name + " reloads in the pane");
		entry.libraryPane = pane;
	}
	return entry;
}
const write = (file, contents) => {
	files.set(file, contents);
	revisions.set(file, (revisions.get(file) || 0) + 1);
};
const settle = () => new Promise(resolve => setImmediate(resolve));
const took = () => log.splice(0);

// ---------------------------------------------------------------- one window: the pane and tabs
const win = makeWindow("first");
front = win;
const FILE = "/data/citation-graph/desks/1-CMETHODS.json";
write(FILE, "work 1|camera a");
const libraryPane = {};
plugin._libraryPanes.set({ tabID: null }, libraryPane);
const pane = page("pane", win, FILE, { pane: libraryPane });
assert.equal(editors.edits(pane), false, "a page that has not asked for its file edits nothing");
editors.changed(plugin, win);
assert.deepEqual(took(), [], "and takes no turn");
pane.read();
assert.deepEqual([editors.edits(pane), pane.suspended], [true, false], "the only page of a file edits it");

// Zotero restores a graph tab behind the library. It has never been in front.
const restored = page("restored tab", win, FILE, { tabID: "tab-1" }).read();
assert.deepEqual([editors.edits(restored), restored.suspended, pane.suspended], [false, true, false],
	"a page that opens behind the editor rests, and the editor is not disturbed");
assert.deepEqual(took(), []);

// Selecting that tab gives it the turn. The editor saves first, then rests.
win.Zotero_Tabs.selectedID = "tab-1";
editors.changed(plugin, win);
assert.deepEqual(took(), ["pane flushes", "store flushed"], "the outgoing editor hands over its last edit, and the store writes it");
assert.deepEqual([editors.edits(restored), restored.suspended, pane.suspended], [true, true, true],
	"nobody saves until the page that takes over is known to be up to date");
await settle();
assert.deepEqual(took(), []);
assert.equal(restored.suspended, false, "the file holds what the tab read, so it edits without loading again");

// A selection or a camera that the other page saved is no reason to load again.
write(FILE, "work 1|camera b");
win.Zotero_Tabs.selectedID = "zotero-pane";
editors.changed(plugin, win);
await settle();
assert.deepEqual(took(), ["restored tab flushes", "store flushed"]);
assert.deepEqual([editors.edits(pane), pane.suspended], [true, false]);

// Work that the other page saved is: the pane loads its page again, a tab its document.
restored.initialSelection = ["13"];
restored.selected = [];
write(FILE, "work 2|camera b");
win.Zotero_Tabs.selectedID = "tab-1";
editors.changed(plugin, win);
await settle();
assert.deepEqual(took(), ["pane flushes", "store flushed", "restored tab reloads"]);
assert.deepEqual(restored.initialSelection, [], "a cleared tab cannot inherit another window’s selection");
assert.deepEqual([restored.suspended, restored.iframe._cgReady], [true, false], "the old document may neither save nor take messages");
restored.read();
assert.deepEqual([editors.edits(restored), restored.suspended], [true, false], "the new document edits");
write(FILE, "work 3|camera b");
win.Zotero_Tabs.selectedID = "zotero-pane";
editors.changed(plugin, win);
await settle();
assert.deepEqual(took(), ["restored tab flushes", "store flushed", "pane reloads in the pane"]);
assert.equal(pane.suspended, true);

// The pane replaces its page. The old one is closed, and the new one has the file to itself.
pane.closed = true;
const paneAgain = page("pane again", win, FILE, { pane: libraryPane }).read();
assert.deepEqual([editors.edits(paneAgain), paneAgain.suspended], [true, false]);
assert.deepEqual(took(), [], "a closed page is not asked for a snapshot");

// A file that cannot be read counts as changed.
files.delete(FILE);
revisions.set(FILE, revisions.get(FILE) + 1);
win.Zotero_Tabs.selectedID = "tab-1";
editors.changed(plugin, win);
await settle();
assert.deepEqual(took(), ["pane again flushes", "store flushed", "restored tab reloads"]);
write(FILE, "work 4|camera b");
restored.read();

// A turn that was taken again before it began is not woken.
win.Zotero_Tabs.selectedID = "zotero-pane";
editors.changed(plugin, win);
win.Zotero_Tabs.selectedID = "tab-1";
editors.changed(plugin, win);
await settle();
assert.deepEqual([editors.edits(restored), restored.suspended, paneAgain.suspended], [true, false, true]);
took();
console.log("ok - the page in front edits, a page behind it rests, and a page loads again only for work it has not read");

// ---------------------------------------------------------------- a page that has its file to itself
{
	const file = "/data/citation-graph/desks/1-CALONE.json";
	write(file, "work 1");
	plugin._libraryPanes.clear();
	const alone = page("lone tab", win, file, { tabID: "tab-x" });
	win.Zotero_Tabs.selectedID = "tab-x";
	editors.changed(plugin, win);
	assert.deepEqual(took(), ["restored tab flushes"], "the page that leaves the front saves once more");
	alone.read();
	assert.deepEqual([editors.edits(alone), alone.suspended], [true, false]);
	win.Zotero_Tabs.selectedID = "zotero-pane";
	editors.changed(plugin, win);
	assert.deepEqual(took(), ["lone tab flushes"]);
	assert.deepEqual([editors.edits(alone), alone.suspended], [true, true], "hidden, it keeps its file and stops saving");
	editors.changed(plugin, win);
	assert.deepEqual(took(), [], "the same page in front again changes nothing");
	win.Zotero_Tabs.selectedID = "tab-x";
	editors.changed(plugin, win);
	await settle();
	assert.deepEqual([took(), alone.suspended], [["store flushed"], false], "in front again, it saves without loading");

	// A tab that was never in front and has its file to itself saves, as a restored tab does.
	const behind = page("tab behind", win, "/data/citation-graph/desks/1-CBEHIND.json", { tabID: "tab-y" }).read();
	assert.deepEqual([editors.edits(behind), behind.suspended], [true, false]);
	console.log("ok - a page that leaves the front rests, and edits again when it is back");
}

// ---------------------------------------------------------------- a flush sees the page as an editor
{
	const file = "/data/citation-graph/boards/1-BREVIEW1.json";
	write(file, "cards 1");
	const board = { libraryID: 1, id: "BREVIEW1" };
	const tab = page("canvas tab", win, file, { tabID: "tab-2" });
	tab.board = board;
	win.Zotero_Tabs.selectedID = "tab-2";
	editors.changed(plugin, win);
	assert.deepEqual(took(), ["lone tab flushes"]);
	tab.read();
	const boardPane = {};
	plugin._libraryPanes.clear();
	plugin._libraryPanes.set({ tabID: null }, boardPane);
	const canvas = page("canvas in the pane", win, file, { pane: boardPane });
	canvas.board = board;
	// The pane is in front when its page reads the file, so it takes the turn at once.
	win.Zotero_Tabs.selectedID = "zotero-pane";
	canvas.read();
	assert.deepEqual(took(), ["canvas tab flushes"], "the snapshot is taken while the page still counts as the editor");
	assert.deepEqual([editors.edits(canvas), canvas.suspended, tab.suspended], [true, false, true]);

	// Papers that Zotero gave a resting page reach it when it wakes.
	win.Zotero_Tabs.selectedID = "tab-2";
	editors.changed(plugin, win);
	await settle();
	assert.deepEqual(took(), ["canvas in the pane flushes", "store flushed", "drops to canvas tab"]);
	assert.deepEqual([editors.editors.get(file), editors.shown.get(win)], [tab, tab]);
	editors.flush(tab, true);
	assert.deepEqual([tab.closed, took()], [true, ["canvas tab flushes"]], "a closing page gets its final save");
	assert.deepEqual([editors.editors.has(file), editors.shown.has(win)], [false, false], "and nothing keeps it alive afterwards");
	editors.flush(tab, true);
	assert.deepEqual(took(), [], "once");
	// A resting page that closes sends nothing, and leaves the editor of its file alone.
	const later = page("later tab", win, file, { tabID: "tab-3" });
	win.Zotero_Tabs.selectedID = "tab-3";
	later.board = board;
	later.read();
	const resting = page("resting tab", win, file, { tabID: "tab-4" }).read();
	assert.deepEqual([editors.edits(later), resting.suspended], [true, true]);
	editors.flush(resting, true);
	assert.deepEqual([took(), editors.edits(later)], [[], true]);
	editors.left(later);
	assert.equal(editors.editors.has(file), false, "a tab that Zotero closes frees its file too");
	console.log("ok - a page is flushed before it rests, and a page that wakes takes the papers Zotero gave it");
}

// ---------------------------------------------------------------- two windows
{
	const file = "/data/citation-graph/desks/1-CSHARED.json";
	write(file, "work 1");
	plugin._libraryPanes.clear();
	plugin._tabs.clear();
	const other = makeWindow("second");
	const here = page("first window", win, file, { tabID: "tab-a" });
	const there = page("second window", other, file, { tabID: "tab-b" });
	win.Zotero_Tabs.selectedID = "tab-a";
	other.Zotero_Tabs.selectedID = "tab-b";
	front = win;
	here.read();
	there.read();
	assert.deepEqual([editors.edits(here), there.suspended], [true, true], "a page in a window that is not in use leaves the editor alone");
	editors.changed(plugin, other);
	assert.deepEqual(took(), [], "also when its window is told about a change of tab");

	// Each tab keeps its own current selection, even after an earlier handoff.
	there.initialSelection = ["11"];
	there.selected = ["13", "15"];
	// What the editor stores reaches the page that the other window shows.
	write(file, "work 2");
	here.session.desk.seen = "work 2";
	here.session.desk.revision = revisions.get(file);
	editors.saved(plugin, here);
	editors.saved(plugin, here);
	await new Promise(resolve => setTimeout(resolve, 30));
	assert.deepEqual(took(), ["second window reloads"], "once for a burst of saves");
	assert.equal(there.suspended, true, "and it still rests");
	assert.deepEqual(there.initialSelection, there.selected, "restore the current selection on reload");
	assert.notEqual(there.initialSelection, there.selected, "pass a snapshot to the loading page");
	there.read();
	assert.deepEqual([editors.edits(here), there.suspended], [true, true]);
	editors.saved(plugin, there);
	await new Promise(resolve => setTimeout(resolve, 30));
	assert.deepEqual(took(), [], "a resting page announces nothing");

	// The window that comes to the front takes the turn. A dialog in front changes nothing.
	active = { name: "a dialog" };
	front = other;
	assert.equal(editors.inFront(other), true, "a dialog has the focus: the last main window counts");
	active = win;
	assert.deepEqual([editors.inFront(win), editors.inFront(other)], [true, false], "the focused main window counts");
	active = other;
	editors.changed(plugin, win);
	editors.changed(plugin, other);
	await settle();
	assert.deepEqual(took(), ["first window flushes", "store flushed"]);
	assert.deepEqual([editors.edits(there), there.suspended, here.suspended], [true, false, true]);

	// A page that only this window has is not loaded again behind the user's back.
	win.Zotero_Tabs.selectedID = "zotero-pane";
	write(file, "work 3");
	there.session.desk.seen = "work 3";
	there.session.desk.revision = revisions.get(file);
	editors.saved(plugin, there);
	await new Promise(resolve => setTimeout(resolve, 30));
	assert.deepEqual(took(), [], "a page that no window shows waits until it is shown");

	// With one window nothing is scheduled at all.
	plugin._windows.delete(other);
	editors.saved(plugin, there);
	assert.equal(editors.timers?.size || 0, 0);
	plugin._shuttingDown = true;
	editors.changed(plugin, win);
	assert.deepEqual(took(), []);
	editors.reset();
	assert.equal(editors.editors.size, 0);
	console.log("ok - the window in use edits, and the page another window shows follows what it stores");
}
