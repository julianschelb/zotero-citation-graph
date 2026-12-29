#!/usr/bin/env node
// Desk notes survive rearranging and link to stable Zotero keys, not temporary item IDs.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

class Element {
	children = [];
	dataset = {};
	style = {};
	listeners = {};
	classList = { toggle() {}, add() {}, remove() {} };
	isConnected = true;
	get firstChild() { return this.children[0]; }
	get innerText() { return this.textContent; }
	getBoundingClientRect() { return { left: 0, bottom: 600, width: 800, height: 600 }; }
	appendChild(child) { this.children.push(child); child.parentElement = this; }
	insertAdjacentHTML(position, html) { this[position] = html; }
	replaceChildren() { this.children = []; }
	querySelector(selector) {
		if (selector === ".note-paper[data-paper-key]") return this.children.find(child => child.dataset.paperKey);
		if (selector.startsWith(".note-")) return this.children.find(child => child.className === selector.slice(1));
		return null;
	}
	addEventListener(name, fn) { this.listeners[name] = fn; }
	removeEventListener(name) { delete this.listeners[name]; }
	setAttribute() {}
	focus() {}
}

const document = { createElement: () => new Element(), getSelection: () => ({ selectAllChildren() {} }) };
const context = vm.createContext({ window: {}, document, setTimeout: fn => fn(), clearTimeout() {} });
loadScript(context, "content/desknotes.js");
loadScript(context, "content/deskview.js");

const papers = [
	{ id: "1", key: "PAPER1", type: "conferencePaper", label: "Long 2023", title: "First" },
	{ id: "2", key: "PAPER2", type: "journalArticle", label: "Long 2023", title: "Second" }
];
let nextChoice, menu, destination;
const history = [];
const app = {
	state: { desk: { cards: { PAPER1: { x: 100, y: 120 }, PAPER2: { x: 100, y: 430 } }, notes: [], frames: [], labels: [], links: [] } },
	byID: new Map(papers.map(n => [n.id, n])),
	byKey: new Map(papers.map(n => [n.key, n])),
	typeIcon: paper => `<img class="ti" data-type="${paper.type}">`,
	selected: new Set(["1"]),
	select(ids) { this.selected = new Set(ids); },
	goToPaper(id) { destination = { id, from: this.view.selectedNoteID() }; },
	host: { async menu(items) { menu = items; return nextChoice; } },
	navigation: { remember(place) { history.push(place); }, update() {} },
	buildManualLinks() {}, renderStatus() {}, save() {}
};
const view = app.view = new context.window.CGDeskView(app);
view.root = new Element();
view.world = new Element();
view.elNotes = new Element();
view.elFrames = new Element();
view.nodes = papers;
view.cards = app.byID;
view.viewport = {
	t: { k: 0.25 }, toWorld: (x, y) => ({ x, y }), shows: () => false,
	animate(t) { this.t = t; }, destroy() {}
};
view.paintLinks = view.fit = () => {};
view.setData = () => view.renderNotes();

// Missing catalogue data and a known zero should look different on the Desk.
app.state.cardDetails = {};
const counts = { resolved: true, cited: 1, refs: 0, notes: 1 };
assert.equal(view.cardStats(counts), "");
app.state.cardDetails = { showCitations: true, showReferences: true };
assert.equal(view.cardStats(counts), "1 citation · 0 refs");
app.state.cardDetails.showNotes = true;
assert.equal(view.cardStats(counts), "1 cit. · 0 refs · 1 note");
assert.equal(view.cardStats({ resolved: false, notes: 0 }), "– cit. · – refs · 0 notes");

{
	const paper = { ...papers[0], authors: ["Long"] };
	const desk = new context.window.CGDeskView({ ...app, itemLines: n => [n.label, n.title] });
	desk.nodes = [paper];
	let writes = 0;
	const caption = { dataset: {}, set innerHTML(html) { this.html = html; writes++; } };
	const card = { querySelector: () => caption };
	desk.cards.set(paper.id, card);
	desk.refreshCaptions();
	paper.authors.push("Wu");
	desk.refreshCaptions();
	assert.match(card.title, /Long; Wu/);
	assert.equal(writes, 1, "metadata refresh preserves an unchanged caption and its icon");
	paper.type = "book";
	desk.refreshCaptions();
	assert.equal(writes, 2);
	assert.match(caption.html, /data-type="book"/);
}

// Changing the selection in place must cancel a pin. Replacing the Set
// during a metadata refresh can leave the same paper selected.
{
	const requests = [];
	const paper = papers[0];
	const source = { key: "NOTE1", title: "Original", text: "A private draft" };
	const local = {
		...app,
		state: { desk: { cards: app.state.desk.cards, notes: [] } },
		selected: new Set([paper.id]),
		navigation: { remember() {}, update() {} },
		host: { deskNote: () => new Promise(resolve => requests.push(resolve)) }
	};
	const desk = local.view = new context.window.CGDeskView(local);
	Object.assign(desk, {
		elNotes: new Element(), elFrames: new Element(), root: new Element(), nodes: papers,
		viewport: { ...view.viewport }, paintLinks() {}
	});
	const stale = desk.pinZoteroNote(paper, source);
	local.selected.add(papers[1].id);
	requests.shift()(source);
	await stale;
	assert.equal(desk.desk.notes.length, 0);

	local.select([paper.id]);
	const pin = desk.pinZoteroNote(paper, source);
	local.select([paper.id]);
	requests.shift()(source);
	await pin;
	const [linked] = desk.desk.notes;
	assert.equal(linked.zoteroKey, source.key);
	assert.doesNotMatch(JSON.stringify(desk.desk), /private draft/);

	const refresh = desk.notes.refreshZoteroNote(linked);
	desk.renderNotes();
	assert.equal(requests.length, 1, "a redraw reuses the pending note read");
	requests.shift()({ ...source, text: "Changed in Zotero" });
	await refresh;
	assert.equal(desk.noteElements.get(linked).firstChild.textContent, "Changed in Zotero");
	const earlier = desk.notes.refreshZoteroNote(linked);
	const removal = desk.notes.refreshZoteroNote(linked);
	requests.pop()(null);
	await removal;
	requests.shift()(source);
	await earlier;
	assert.equal(desk.noteElements.get(linked).firstChild.textContent, "Note unavailable");
	assert.equal(desk.zoteroNotes.size, 0);
	console.log("ok - asynchronous note pinning, redraws and removal");
}

// Fill each neighbouring slot before placing a note for the first paper.
view.desk.notes = [
	{ x: 290, y: 120 }, { x: -110, y: 120 },
	{ x: 100, y: -70 }, { x: 100, y: 405 }
];
const packed = view.notePosition(papers[0]);
assert.equal(packed.x, 90);
assert.equal(packed.y, -251, "a packed grid uses the nearest open edge of the column");
view.desk.notes = [];

view.command("note");
const note = view.desk.notes[0];
assert.deepEqual([...note.paperKeys], ["PAPER1"]);
assert.equal(history[0].note, note.id);
assert.ok(note.x > 260, "the note leaves its paper uncovered");
assert.ok(view.viewport.t.k >= 0.8, "creating a note zooms to a readable scale");
const [editor, button] = view.noteElements.get(note).children;
const stack = view.history.snapshots.length;
const lateBlur = editor.listeners.blur;
editor.textContent = "Compare";
editor.listeners.input();
editor.textContent = "Compare methods";
editor.listeners.input();
assert.equal(note.text, "Compare methods", "typing updates the draft, even if blur is never fired");
assert.equal(view.history.snapshots.length, stack, "typing does not add one undo step per keystroke");
await button.listeners.click();
assert.equal(note.text, "Compare methods", "the shortcut label stays out of editable text");
assert.equal(button.textContent, "Long 2023");
assert.equal(button.afterbegin, app.typeIcon(papers[0]), "the note link uses its paper's item type");
papers[0].type = "book";
view.notes.refreshNoteLinks();
assert.equal(button.afterbegin, app.typeIcon(papers[0]), "changing the paper type refreshes the link");
assert.equal(view.noteElements.get(note).firstChild, editor, "metadata refresh keeps the note editor");
papers[0].type = "conferencePaper";
assert.deepEqual(destination, { id: "1", from: note.id });
lateBlur();
assert.equal(view.history.snapshots.length, stack + 1, "following the paper commits just once");
assert.equal(JSON.parse(view.history.snapshots.at(-1)).notes[0].text, "", "undo restores the beginning of the edit");

const edit = text => {
	view.editText(editor, note, "text", { multiline: true });
	editor.textContent = text;
};
const press = key => editor.onkeydown({ key, ctrlKey: true, preventDefault() {}, stopPropagation() {} });
edit("Discard this");
editor.listeners.input();
press("Escape");
assert.equal(note.text, "Compare methods", "Escape restores the note even after saving a draft");
assert.equal(view.history.snapshots.length, stack + 1);
edit("New paragraph");
press("Enter");
assert.equal(note.text, "New paragraph");
edit("Previous work");
editor.listeners.blur();
assert.equal(note.text, "Previous work");
edit("Compare methods");
view.unmount();
assert.equal(note.text, "Compare methods", "switching views saves a pending edit even without input or blur");
assert.equal(view.noteElements.size, 0, "the inactive Desk releases detached elements");
view.cards = app.byID;
view.nodes = papers;
view.renderNotes();

const event = { preventDefault() {}, target: {} };
app.select(["1", "2"]);
nextChoice = "add";
await view.notes.noteMenu(event, note);
assert.deepEqual([...note.paperKeys], ["PAPER1", "PAPER2"], "linking skips duplicates");
assert.equal(view.noteElements.get(note).children[1].afterbegin, undefined, "a group has no single paper icon");
nextChoice = "2";
await view.noteElements.get(note).children[1].listeners.click();
assert.ok(menu[0].label.includes("First") && menu[1].label.includes("Second"));
assert.deepEqual(Array.from(menu, item => item.itemType), papers.map(paper => paper.type));
assert.deepEqual(destination, { id: "2", from: note.id });

nextChoice = "PAPER1";
await view.notes.noteMenu(event, note);
assert.deepEqual([...note.paperKeys], ["PAPER2"]);
assert.equal(view.noteElements.get(note).children[1].afterbegin, app.typeIcon(papers[1]), "the icon follows the remaining link");
nextChoice = "clear";
await view.notes.noteMenu(event, note);
assert.equal(view.noteElements.get(note).children.some(el => el.className === "note-paper"), false, "an unlinked note has no shortcut");
view.undo();
const restored = view.desk.notes[0];
assert.deepEqual([...restored.paperKeys], ["PAPER2"]);
assert.equal(view.goToNote("removed"), false);
assert.equal(view.goToNote(restored.id), true);

view.desk.own = { notes: [{ id: note.id, x: 12, y: 20, text: "Older text" }] };
view.arrange("own");
assert.equal(restored.x, 12);
assert.equal(restored.text, "Compare methods");
assert.deepEqual([...restored.paperKeys], ["PAPER2"]);
app.byKey.delete("PAPER2");
view.renderNotes();
assert.equal(view.noteElements.get(restored).children.some(el => el.className === "note-paper"), false, "removed papers have no dangling shortcuts");
app.select([]);
view.command("note");
const freeNote = view.desk.notes.at(-1);
assert.equal(freeNote.paperKeys, undefined, "notes without selected papers remain independent");
const freeEditor = view.noteElements.get(freeNote).firstChild;
freeEditor.textContent = "Reading list";
view.renderNotes();
assert.equal(freeNote.text, "Reading list", "refreshing the Desk preserves an unfinished edit");
assert.equal(view.removePicked(), true);
assert.equal(view.goToNote(freeNote.id), false);
view.undo();
assert.equal(view.desk.notes.at(-1).text, "Reading list", "undoing deletion restores the latest text");
console.log("ok - Desk note creation, paper shortcuts, editing, linking, unlinking, undo and arrangement");

// A text field can still have focus on tab close. Commit each edit just once.
view.renderFrames = view.renderLinks = () => {};
const d = view.desk;
d.frames = [{ id: "group", title: "Work", x: 1, y: 2 }, { id: "new", title: "New", x: 3, y: 4 }];
d.links = [{ id: "link", label: "Link" }];
for (const [object, field] of [[d.frames[0], "title"], [d.links[0], "label"], [d.notes[0], "text"]]) {
	const element = new Element();
	element.parentElement = new Element();
	view.editText(element, object, field, { multiline: field === "text" });
	const blur = element.listeners.blur;
	const long = "漢🧪 ".repeat(1100).trim();
	element.textContent = long;
	element.listeners.input();
	assert.equal(object[field], long, "autosave receives full Unicode text");
	const change = view.history.snapshots.length;
	view.unmount();
	blur();
	assert.equal(object[field], long);
	assert.equal(view.history.snapshots.length, change + 1);
}
// A fresh Desk starts grouped. Notes and groups already make it personal,
// even if the user has not dragged a card yet.
d.arranged = "group";
d.own = null;
view.arrangement = by => by;
view.applyArrangement = () => { d.cards.PAPER1.x = 999; };
const startingX = d.cards.PAPER1.x;
view.arrange("year");
assert.equal(d.own?.cards.PAPER1.x, startingX);
view.arrange("topic");
view.arrange("own");
assert.equal(d.cards.PAPER1.x, startingX);
d.cards.PAPER1.page = 8;
d.own = {
	cards: { PAPER1: { x: 1, y: 2, page: 1 } },
	frames: [{ id: "group", title: "Old", x: 31, y: 32 }, { id: "deleted", title: "Deleted" }]
};
view.arrange("own");
assert.equal(d.cards.PAPER1.page, 8);
assert.equal(d.cards.PAPER1.x, 1);
assert.equal(d.frames[0].x, 31);
assert.notEqual(d.frames[0].title, "Old");
assert.deepEqual(Array.from(d.frames, frame => frame.id), ["group", "new"]);

for (let i = 0; i < 45; i++) view.pushUndo("notes");
assert.equal(view.history.snapshots.length, 40);
assert.ok(!("cards" in JSON.parse(view.history.snapshots[0])), "note edits do not copy all card positions");
d.cards.PAPER1.page = 9;
view.undo();
assert.equal(d.cards.PAPER1.page, 9);
d.notes[0].text = "a".repeat(3000000);
for (let i = 0; i < 3; i++) view.pushUndo("notes");
assert.equal(view.history.snapshots.length, 2, "large snapshots are limited by total size");
assert.equal(view.history.length, view.history.snapshots.reduce((n, value) => n + value.length, 0));
console.log("ok - Desk group, link and long Unicode note edits, personal arrangement and bounded undo");

// Compare the indexed group counts with the same centre-in-frame rule used
// when dragging groups, including exact boundaries and overlapping groups.
loadScript(context, "content/analysis.js");
context.CGAnalysis = context.window.CGAnalysis;
const nodes = Array.from({ length: 2500 }, (_, i) => ({
	id: String(i), key: "P" + i, label: "Paper " + i, year: i, local: 1, builds: 1
}));
const citation = nodes.slice(1).map((paper, i) => ({ s: nodes[i].id, t: paper.id }));
const cards = Object.fromEntries(nodes.map((n, i) => [n.key, { x: (i % 50) * 200, y: Math.floor(i / 50) * 300 }]));
const large = new context.window.CGDeskView({
	host: {}, nodes, data: { relations: { citation } }, state: { desk: { cards } }
});
const frames = Array.from({ length: 70 }, (_, i) => ({
	x: i * 120 + 80, y: (i % 4) * 300 + 107, w: 200 * (i % 11), h: 300 * (i % 7)
}));
const expected = frames.map(frame => large.cardsInside(frame).length);
assert.deepEqual([...large.countPapers(frames)], expected);
assert.equal(expected[0], 1, "an exact centre on the boundary counts");
const years = context.window.CGDeskLayouts.columnGroups("year", nodes.slice().reverse(), citation);
assert.equal(years[0].title, "No Year");
assert.equal(years.length, 2500);
assert.deepEqual(Array.from(years, col => col.ids[0]), nodes.map(n => n.id));
const lineage = context.window.CGDeskLayouts.columnGroups("depth", nodes, citation);
assert.equal(lineage.length, 2500);
assert.deepEqual(Array.from(lineage, col => col.ids[0]), nodes.map(n => n.id));
const unlinked = context.window.CGDeskLayouts.columnGroups("depth", papers, citation);
assert.equal(unlinked[0].title, "No Links Here");
assert.deepEqual([...unlinked[0].ids], ["1", "2"]);
large.pushUndo("cards", "arranged");
cards.P0.x = -100;
cards.P0.page = 4;
large.world = new Element();
large.app.buildManualLinks = large.app.save = large.setData = () => {};
large.desk.links = [];
large.undo();
assert.equal(cards.P0.x, 0);
assert.equal(cards.P0.page, 4, "undoing a move preserves later page turns");
console.log("ok - indexed Desk membership and 2,500-card chronology, lineage and movement");

const events = new Map();
context.window.addEventListener = (name, fn) => events.set(name, fn);
context.window.removeEventListener = (name, fn) => {
	assert.equal(events.get(name), fn);
	events.delete(name);
};
let moved = 0, dropped = 0;
const drag = () => view.trackDrag(5, () => moved++, event => { if (event) dropped++; });
drag();
events.get("pointermove")({ pointerId: 6 });
events.get("pointerup")({ pointerId: 6 });
events.get("pointermove")({ pointerId: 5 });
assert.equal(moved, 1, "ignore a different pointer");
events.get("pointercancel")({ pointerId: 5 });
assert.equal(events.size, 0);
drag();
events.get("blur")({});
assert.equal(events.size, 0);
drag();
view.unmount();
assert.equal(events.size, 0);
assert.equal(dropped, 0);
drag();
events.get("pointerup")({ pointerId: 5 });
assert.equal(events.size, 0);
assert.equal(dropped, 1);
console.log("ok - Desk drag release, cancellation, focus loss and view teardown");
