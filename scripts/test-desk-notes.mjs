#!/usr/bin/env node
// Exercise the real Desk editor, saved board and source navigation. The
// native desk-canvas scenario covers Gecko selections and the format bar.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

class Element {
	constructor(tag) {
		this.tag = tag;
	}

	children = [];
	dataset = {};
	classList = { toggle() {}, add() {}, remove() {} };
	isConnected = true;
	get innerText() { return this.textContent; }
	get isContentEditable() { return this.contentEditable === "true"; }
	get firstElementChild() { return this.children[0]; }
	append(child) {
		if (typeof child === "string") {
			this.textContent = child;
			return;
		}
		child.parent = this;
		this.children.push(child);
	}
	replaceChildren() { this.children = []; }
	insertAdjacentHTML(position, html) { this[position] = html; }
	querySelector(selector) {
		for (const child of this.children) {
			if (selector === child.tag || selector === "." + child.className) return child;
			const found = child.querySelector(selector);
			if (found) return found;
		}
	}
	addEventListener() {}
	setAttribute() {}
	focus() {}
	remove() {
		this.isConnected = false;
		if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
	}
	click() { if (!this.disabled) return this.onclick(); }
}

function fixture(desk = {}) {
	const document = {
		createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag),
		getSelection: () => ({ selectAllChildren() {} }),
		documentElement: new Element()
	};
	const context = vm.createContext({ window: {}, document, setTimeout() {}, clearTimeout() {} });
	loadScript(context, "content/desknotes.js");
	loadScript(context, "content/deskview.js");
	const page = context.window;
	page.CGDeskNotes.toolbar = () => ({ place() {}, close() {}, key() {} });
	const papers = [
		{ id: "1", key: "PAPER1", type: "conferencePaper", label: "Long 2023", title: "First" },
		{ id: "2", key: "PAPER2", type: "journalArticle", label: "Long 2023", title: "Second" }
	];
	const app = {
		state: { desk },
		byID: new Map(papers.map(paper => [paper.id, paper])),
		byKey: new Map(papers.map(paper => [paper.key, paper])),
		typeIcon: paper => '<img class="ti" data-type="' + paper.type + '">',
		selected: new Set(["1"]),
		select(ids) { this.selected = new Set(ids); },
		goToPaper(id) { this.destination = { id, from: this.view.selectedNoteID() }; },
		async navigatePaper(id, action, note) { this.destination = { id, action, note }; },
		host: {},
		navigation: { remember() {}, update() {} },
		save() {}
	};
	const view = app.view = new page.CGDeskView(app);
	const board = view.canvas = new page.CGDeskCanvas(view);
	Object.assign(board, board.state.restore());
	// Replace only geometry and DOM lookup. Use actual editing, checkpoints,
	// removal, undo, persistence, view teardown and asynchronous note reads.
	const elements = new Map();
	board.root = new Element();
	board.root.querySelector = () => new Element();
	board.root.querySelectorAll = () => [];
	board.viewport = { shows: () => true, centre() {}, stop() {}, destroy() {} };
	board.active = true;
	board.point = () => ({ x: 100, y: 120 });
	board.pieces = {
		querySelector: () => elements.get(board.selection),
		get children() { return [...elements.values()].filter(element => element.isConnected); }
	};
	board.lines = new Element("g");
	board.updateTools = () => {};
	board.renderCard = card => {
		const el = new Element("article");
		el.append(new Element("header"));
		el.dataset.piece = card.id;
		elements.set(card.id, el);
		if (card.kind === "note") board.notes.render(el, card);
		if (card.key && app.byKey.has(card.key)) {
			const paper = app.byKey.get(card.key);
			board.paperHeading(el, card, paper);
			const body = new Element("div");
			body.className = "scratch-body";
			el.append(body);
			el.append(new Element("footer"));
			if (paper.pdf) board.pdfViews.set(el, { card, paper, body, refreshSource() { this.checked = true; } });
		}
		return el;
	};
	board.render = () => {
		for (const element of elements.values()) element.remove();
		elements.clear();
		for (const card of board.cards) board.renderCard(card);
	};
	board.render();
	return { app, context, page, papers, view, board, elements, saved: () => desk.canvas.cards };
}

function press(editor, key) {
	editor.onkeydown({ key, ctrlKey: true, preventDefault() {}, stopPropagation() {} });
}

test("A linked Desk note saves drafts, keeps its paper icon and commits one undo step per edit", () => {
	const { app, papers, view, board, elements, saved } = fixture();
	view.command("note", { paper: papers[0] });
	const [note] = board.cards;
	const element = elements.get(note.id);
	const editor = element.querySelector(".note-text");
	const button = element.querySelector(".note-paper");
	assert.deepEqual([...note.paperKeys], ["PAPER1"]);
	assert.equal(button.textContent, "Long 2023");
	assert.equal(button.afterbegin, app.typeIcon(papers[0]));
	const historySize = board.history.length;
	const lateBlur = editor.onblur;
	for (const text of ["Compare", "Compare methods"]) {
		editor.textContent = text;
		editor.oninput();
		assert.equal(saved()[0].text, text, "save before blur without the paper caption");
	}
	assert.equal(board.history.length, historySize);
	press(editor, "Enter");
	lateBlur();
	assert.equal(board.history.length, historySize + 1);
	assert.equal(board.history.at(-1).cards[0].text, "");
	button.click();
	assert.deepEqual(app.destination, { id: "1", from: String(note.id) });

	board.notes.edit(element, note);
	editor.textContent = "Discard this";
	editor.oninput();
	press(editor, "Escape");
	assert.equal(note.text, "Compare methods");
	assert.equal(saved()[0].text, "Compare methods", "Escape restores the saved draft too");
	assert.equal(board.history.length, historySize + 1);
	board.undo();
	assert.equal(saved()[0].text, "");
	board.undo(true);
	assert.equal(saved()[0].text, "Compare methods");
});

test("An independent note keeps unfinished Unicode edits during removal, undo and view teardown", () => {
	const { board, elements, view, saved } = fixture();
	board.addNote();
	const [note] = board.cards;
	assert.deepEqual([...note.paperKeys], []);
	assert.ok(!elements.get(note.id).querySelector(".note-paper"));
	const editor = elements.get(note.id).querySelector(".note-text");
	editor.textContent = "Reading list";
	board.remove();
	assert.equal(view.goToNote(note.id), false);
	assert.equal(saved().length, 0);
	board.undo();
	assert.equal(view.goToNote(String(note.id)), true);
	assert.equal(saved()[0].text, "Reading list");

	const restored = elements.get(note.id);
	board.notes.edit(restored, board.cards[0]);
	const text = "漢🧪 ".repeat(1100).trim();
	const field = restored.querySelector(".note-text");
	field.textContent = text;
	field.oninput();
	assert.equal(saved()[0].text, text);
	field.textContent += "\nFinal line";
	const lateBlur = field.onblur;
	const stack = board.history.length;
	view.unmount();
	lateBlur();
	assert.equal(saved()[0].text, text + "\nFinal line");
	assert.equal(board.history.length, stack + 1);
	assert.equal(board.notes.current, null);
	assert.equal(board.root, null);
});

test("Legacy notes retain stable paper keys, multiple links and formatting options", async () => {
	const { app, board, elements, papers, saved } = fixture({
		notes: [{ id: "old", paperKeys: ["PAPER1", "PAPER2"], text: "Compare", colour: "sky" }]
	});
	assert.equal(board.goToNote("removed"), false);
	assert.equal(board.goToNote("old"), true);
	const [card] = board.cards;
	const el = elements.get(card.id);
	const buttons = el.querySelector(".scratch-sources").children;
	assert.deepEqual(buttons.map(button => button.title), ["First", "Second"]);
	buttons[1].click();
	assert.equal(app.destination.id, "2");
	app.host.menu = async () => "colour:sage";
	await board.notes.menu({ preventDefault() {} }, el, card);
	assert.equal(el.dataset.colour, "sage");
	assert.equal(saved()[0].colour, "sage");
	board.undo();
	assert.equal(saved()[0].colour, "sky");
	app.byKey.delete("PAPER2");
	papers[0].type = "book";
	board.render();
	const [remaining] = elements.get(card.id).querySelector(".scratch-sources").children;
	assert.equal(remaining.afterbegin, app.typeIcon(papers[0]));
	assert.deepEqual([...saved()[0].paperKeys], ["PAPER1", "PAPER2"], "a removed paper may return after sync");
	app.byKey.delete("PAPER1");
	board.render();
	assert.ok(!elements.get(card.id).querySelector(".scratch-sources"), "no empty row once every linked paper has left");
});

test("A Zotero preview follows its original, ignores late reads and saves only the source keys", async () => {
	const { app, board, papers, elements, view, saved } = fixture();
	const requests = [];
	const paper = papers[0];
	const source = { id: "33", key: "NOTE1", title: "Original", text: "A private draft" };
	app.host.deskNote = (id, key) => {
		assert.equal(id, paper.id);
		assert.equal(key, source.key);
		return new Promise(resolve => requests.push(resolve));
	};
	const respond = async data => {
		requests.pop()(data);
		await new Promise(resolve => setImmediate(resolve));
	};
	await view.pinZoteroNote(paper, source);
	await view.pinZoteroNote(paper, source);
	assert.equal(board.cards.length, 1, "return to an existing pin");
	const [pin] = board.cards;
	assert.equal(board.selection, pin.id);
	assert.equal(saved()[0].zoteroKey, source.key);
	assert.deepEqual([...saved()[0].paperKeys], [paper.key]);
	const original = elements.get(pin.id);
	app.data = {};
	view.restyle();
	view.restyle();
	assert.equal(requests.length, 2, "one fresh read for a notification followed by a restyle");
	const refreshed = elements.get(pin.id);
	await respond({ ...source, title: "Current", text: "Changed in Zotero\nLiteral <img>" });
	await respond(source);
	assert.equal(view.zoteroNotes.get(pin.id).title, "Current");
	const text = refreshed.querySelector(".note-text");
	assert.equal(text.textContent, "Changed in Zotero\nLiteral <img>");
	assert.equal(text.children.length, 0);
	assert.ok(!text.isContentEditable);
	assert.doesNotMatch(original.querySelector(".note-text").textContent, /private draft/);
	board.notes.edit(refreshed, pin);
	assert.deepEqual(app.destination, { id: paper.id, action: "note", note: source.id });
	assert.equal(board.notes.current, undefined);
	board.save();
	assert.doesNotMatch(JSON.stringify(saved()), /private draft|Changed in Zotero|Literal|Original/);
	app.data = {};
	view.setData();
	await respond(null);
	assert.equal(view.zoteroNotes.has(pin.id), false);
	assert.equal(elements.get(pin.id).querySelector(".note-text").textContent, "Note unavailable");
	assert.equal(elements.get(pin.id).querySelector(".note-open").disabled, true);
});

test("Desk drags ignore other pointers and release listeners on cancellation or view teardown", () => {
	const { view, page } = fixture();
	const events = new Map();
	page.addEventListener = (name, fn) => events.set(name, fn);
	page.removeEventListener = (name, fn) => {
		assert.equal(events.get(name), fn);
		events.delete(name);
	};
	let moved = 0, dropped = 0;
	const drag = () => view.trackDrag(5, () => moved++, event => { if (event) dropped++; });
	drag();
	events.get("pointermove")({ pointerId: 6 });
	events.get("pointerup")({ pointerId: 6 });
	events.get("pointermove")({ pointerId: 5 });
	assert.equal(moved, 1);
	for (const event of ["pointercancel", "blur", "pointerup"]) {
		events.get(event)({ pointerId: 5 });
		assert.equal(events.size, 0);
		drag();
	}
	view.unmount();
	assert.equal(events.size, 0);
	assert.equal(dropped, 1);
});

test("Metadata refresh preserves an active edit, its caret and pending PDF reads", () => {
	const { app, papers, view, board, elements, saved } = fixture();
	const [paper] = papers;
	paper.pdf = { key: "PDF1" };
	board.addPaper(paper);
	const original = elements.get(board.selection);
	const originalPDF = board.pdfViews.get(original);
	const revision = board.revision;
	board.addPin(paper, 4);
	const pinned = board.cards.at(-1);
	board.addNote(paper);
	const note = board.cards.at(-1);
	const element = elements.get(note.id);
	const current = board.notes.current;
	const editor = current.text;
	editor.textContent = "First";
	editor.oninput();
	const undoSteps = board.history.length;

	// App.updatePapers mutates existing objects when positions stay valid.
	// An unrelated tags change should leave the editable node untouched.
	paper.tags = ["New"];
	app.data = {};
	view.restyle();
	view.selection();
	assert.equal(board.notes.current, current);
	assert.equal(elements.get(note.id), element);
	assert.equal(board.selection, note.id);
	assert.ok(editor.isContentEditable);
	editor.textContent += " and second";
	editor.oninput();
	assert.equal(saved().at(-1).text, "First and second");
	assert.equal(board.history.length, undoSteps);

	paper.title = "Renamed";
	paper.type = "book";
	paper.label = "Long 2024";
	app.data = {};
	view.setData();
	assert.equal(original.title, paper.title);
	assert.equal(original.firstElementChild.textContent, paper.label);
	assert.equal(element.querySelector(".note-paper").afterbegin, app.typeIcon(paper));
	assert.equal(elements.get(original.dataset.piece), original);
	assert.equal(board.pdfViews.get(original), originalPDF);
	assert.equal(originalPDF.checked, true, "check the file even when the Zotero attachment key is unchanged");
	assert.equal(board.revision, revision, "metadata changes keep pending PDF reads valid");

	// A replacement attachment does require a fresh paper card. Its original
	// page pin must not be silently reassigned to the replacement.
	paper.pdf = { key: "PDF2" };
	app.data = {};
	view.setData();
	assert.ok(!original.isConnected);
	assert.notEqual(elements.get(original.dataset.piece), original);
	assert.equal(pinned.attachment, "PDF1");
	assert.equal(pinned.page, 4);
	assert.equal(board.notes.current, current);
	press(editor, "Enter");
	assert.equal(board.history.length, undoSteps + 1);
});

test("Linked-note counts use committed state after add, remove, undo and redo", () => {
	const { app, board, papers, view, saved } = fixture();
	const counts = [];
	app.renderStatus = () => counts.push(saved().filter(card => card.paperKeys?.includes("PAPER1")).length);
	board.addNote(papers[0]);
	board.remove();
	board.undo();
	board.undo(true);
	assert.deepEqual(counts, [1, 0, 1, 0]);

	let calls = 0;
	app.save = () => {
		calls++;
		view.remember();
	};
	view.remember();
	view.unmount();
	assert.equal(calls, 2, "capturing a save does not queue another snapshot");
});

test("Outlines select the source paper and redraw keeps a pending link on the board", () => {
	const { app, board, view } = fixture();
	board.cards = Array.from({ length: 65 }, (_, i) => ({
		id: i + 1, key: i ? "PAPER1" : "PAPER2", kind: "paper", x: 200 * i, y: 0, w: 160, h: 250
	}));
	board.bindTools();
	board.root.onclick({ target: board.root });
	assert.deepEqual([...app.selected], ["2"]);
	assert.equal(board.selection, 1);

	let drop;
	view.trackDrag = (_, move, finish) => { drop = finish; };
	board.startLink({ button: 0, preventDefault() {} }, board.cards[0]);
	const [pending] = board.lines.children;
	assert.ok(pending);
	board.drawLinks();
	assert.deepEqual(board.lines.children, [pending]);
	drop(null);
	board.drawLinks();
	assert.equal(board.lines.children.length, 0);
	assert.equal(board.links.length, 0);
});

test("A library drop places distinct papers in one undo step and mirrors native row selection", async () => {
	const { app, context, page, view, board, saved } = fixture();
	for (const file of ["pageTools", "pageBridge", "libraryView", "boardView"]) loadScript(context, "content/" + file + ".js");
	Object.assign(app, page.CGLibraryView, page.CGBoardView);
	app.settings = { embedded: true };
	app.hidden = new Set();
	board.viewport.fit = () => {};
	const bridge = new page.CGPageBridge();
	const drop = { cg: "libraryDrop", ids: ["1", "2", "2", "999"], x: 350, y: 97 };
	// The host has allowed these papers. The page loads the ones it does not know yet.
	let refreshes = 0;
	app.refresh = async () => { refreshes++; };
	await bridge.handleCommand(app, drop);
	assert.equal(board.cards.length, 0, "a page without a board takes no papers");
	app.settings.board = { id: "B1", name: "Review" };
	await bridge.handleCommand(app, { ...drop, ids: [] });
	assert.deepEqual([board.cards.length, refreshes], [0, 0]);
	// The panel toolbar occupies the first 37 px inside the frame.
	board.point = event => event ? { x: event.clientX, y: event.clientY - 37 } : { x: 100, y: 120 };
	await bridge.handleCommand(app, drop);
	assert.equal(refreshes, 1, "one refresh for a paper that is new to the page");
	const [first, second] = board.cards;
	assert.equal(board.cards.length, 2);
	assert.equal(saved().length, 2);
	assert.equal(board.history.length, 1);
	assert.equal(first.x + first.w / 2, 350);
	assert.equal(first.y + first.h / 2, 60);
	assert.ok(first.x + first.w <= second.x, "neighbouring papers do not overlap");

	app.select(["2"]);
	view.selection();
	assert.equal(board.selection, second.id);
	app.select([]);
	view.selection();
	assert.equal(board.selection, null);
	board.undo();
	assert.equal(saved().length, 0);
	board.undo(true);
	assert.equal(saved().length, 2);

	// Add Paper takes what is selected in Zotero's own list, which only the host
	// knows. Without a place the paper goes beside the cards.
	let selection = [];
	let feedback;
	app.host = { addSelection: async () => selection };
	board.message = text => { feedback = text; };
	board.bindTools();
	const addPaper = async () => {
		board.root.onclick({ target: { dataset: { tool: "paper" } } });
		await new Promise(setImmediate);
	};
	await addPaper();
	assert.equal(board.cards.length, 2);
	assert.match(feedback, /Select a paper in the list first/);
	selection = ["1"];
	await addPaper();
	assert.equal(board.cards.length, 3);
	assert.equal(saved().at(-1).key, "PAPER1");
	assert.equal(refreshes, 1, "a paper that the page already has needs no refresh");
});

test("An oversized library drop leaves the Desk and its undo history untouched", () => {
	const { board } = fixture();
	board.cards = Array.from({ length: 499 }, (_, id) => ({ id: id + 1, kind: "paper", key: "PAPER1" }));
	let feedback;
	board.message = text => { feedback = text; };
	board.addLibraryPapers(["1", "2"]);
	assert.match(feedback, /500/);
	assert.equal(board.cards.length, 499);
	assert.equal(board.history.length, 0);
});
