#!/usr/bin/env node
// Mount the real Desk board on a small DOM: keys, drags, arrows and undo run
// through the production handlers. Only the decoding of a PDF page is replaced.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

// One simple selector: a tag, classes and attributes, such as input[type="file"].
function matchesSimple(element, selector) {
	const [, tag, classes, attributes] = /^([a-z]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/.exec(selector);
	if (tag && element.tag !== tag) return false;
	for (const name of classes.split(".").filter(Boolean)) {
		if (!element.classList.contains(name)) return false;
	}
	for (const [, name, value] of attributes.matchAll(/\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g)) {
		const actual = name.startsWith("data-")
			? element.dataset[name.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase())]
			: element[name === "contenteditable" ? "contentEditable" : name];
		if (actual == null || (value !== undefined && String(actual) !== value)) return false;
	}
	return true;
}

class Element {
	constructor(tag = "div") {
		this.tag = tag;
	}

	children = [];
	dataset = {};
	style = { setProperty() {} };
	listeners = {};
	text = "";
	parentElement = null;
	classList = {
		names: new Set(),
		add(name) { this.names.add(name); },
		remove(name) { this.names.delete(name); },
		contains(name) { return this.names.has(name); },
		toggle(name, on) { if (on) this.names.add(name); else this.names.delete(name); }
	};

	get className() { return [...this.classList.names].join(" "); }
	set className(names) { this.classList.names = new Set(names.split(" ").filter(Boolean)); }
	get firstElementChild() { return this.children[0]; }
	get isConnected() { return this.parentElement ? this.parentElement.isConnected : this.connected === true; }
	get isContentEditable() { return this.contentEditable === "true"; }
	get innerText() { return this.textContent; }
	get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
	set textContent(text) {
		this.replaceChildren();
		this.text = String(text);
	}
	// Enough for the flat markup of a card and its page controls.
	set innerHTML(html) {
		this.replaceChildren();
		for (const [, tag, names] of html.matchAll(/<(\w+)(?: class="([^"]*)")?[^>]*>/g)) {
			const child = new Element(tag);
			child.className = names || "";
			this.append(child);
		}
	}

	append(...nodes) {
		for (const node of nodes) {
			if (typeof node === "string") this.text += node;
			else this.insert(node, this.children.length);
		}
	}
	insert(node, index) {
		node.remove();
		node.parentElement = this;
		this.children.splice(index, 0, node);
	}
	before(node) {
		const parent = this.parentElement;
		node.remove();
		parent.insert(node, parent.children.indexOf(this));
	}
	remove() {
		const parent = this.parentElement;
		if (!parent) return;
		parent.children.splice(parent.children.indexOf(this), 1);
		this.parentElement = null;
	}
	replaceChildren(...nodes) {
		for (const child of [...this.children]) child.remove();
		this.text = "";
		this.append(...nodes);
	}
	contains(node) {
		for (let element = node; element; element = element.parentElement) {
			if (element === this) return true;
		}
		return false;
	}
	matches(selector) {
		return selector.split(",").some(option => {
			const steps = option.trim().split(/\s+/);
			if (!matchesSimple(this, steps.pop())) return false;
			let ancestor = this.parentElement;
			while (steps.length && ancestor) {
				if (matchesSimple(ancestor, steps.at(-1))) steps.pop();
				ancestor = ancestor.parentElement;
			}
			return !steps.length;
		});
	}
	closest(selector) {
		for (let element = this; element; element = element.parentElement) {
			if (element.matches(selector)) return element;
		}
		return null;
	}
	querySelectorAll(selector) {
		const found = [];
		for (const child of this.children) {
			if (child.matches(selector)) found.push(child);
			found.push(...child.querySelectorAll(selector));
		}
		return found;
	}
	querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
	setAttribute(name, value) { this[name] = String(value); }
	getAttribute(name) { return this[name] ?? null; }
	addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
	removeEventListener(type, listener) {
		this.listeners[type] = (this.listeners[type] || []).filter(known => known !== listener);
	}
	focus() { this.ownerDocument.activeElement = this; }
	click() { this.onclick?.({ detail: 0, target: this, currentTarget: this }); }
	getBoundingClientRect() { return { left: 0, top: 0, width: 900, height: 700 }; }
	getComputedTextLength() { return this.text.length * 7; }
	getContext() { return { drawImage: source => { this.copied = source; } }; }
}

function fixture(canvas = { version: 1, cards: [], links: [] }) {
	const timers = [];
	const document = {
		createElement: tag => Object.assign(new Element(tag), { ownerDocument: document }),
		createElementNS: (_, tag) => Object.assign(new Element(tag), { ownerDocument: document }),
		getSelection: () => ({ selectAllChildren() {} })
	};
	document.documentElement = document.createElement("html");
	document.body = document.createElement("body");
	document.body.connected = true;
	const sidebar = document.createElement("nav");
	const row = document.createElement("button");
	sidebar.className = "sidebar";
	sidebar.append(row);
	const stage = document.createElement("main");
	document.body.append(sidebar, stage);
	const context = vm.createContext({
		document,
		setTimeout(callback) { timers.push(callback); return callback; },
		clearTimeout(callback) {
			if (timers.includes(callback)) timers.splice(timers.indexOf(callback), 1);
		}
	});
	context.window = context;
	for (const name of ["viewport", "desknotes", "deskview"]) loadScript(context, `content/${name}.js`);
	context.CGDeskNotes.toolbar = () => ({ place() {}, close() {}, key() {} });
	// Every PDF has three pages. Record each page that is decoded.
	const renders = [];
	Object.assign(context.CGDeskPages.prototype, {
		doc: async () => ({ numPages: 3 }),
		async render(pdf, page, width) {
			renders.push(page);
			return Object.assign(document.createElement("canvas"), { width, height: 700 });
		}
	});

	const papers = ["A", "B", "C"].map((key, index) => ({
		id: String(index + 1), key, label: "Paper " + key, title: "Title " + key, type: "book",
		authors: ["Author"], venue: "", pdf: key === "C" ? null : { key: "PDF" + key }
	}));
	const app = {
		state: { desk: { canvas } }, saves: 0,
		byID: new Map(papers.map(paper => [paper.id, paper])),
		byKey: new Map(papers.map(paper => [paper.key, paper])),
		selected: new Set(), hidden: new Set(), query: "",
		host: { pdfVersion: async id => "file-" + id }, navigation: { remember() {}, update() {} },
		typeIcon: () => "", matches: () => true,
		select(ids) { this.selected = new Set(ids); },
		save() { this.saves++; }, setZoom() {}, drawPaperList() {}
	};
	const view = app.view = new context.CGDeskView(app);
	const board = view.canvas = new context.CGDeskCanvas(view);
	// The toolbar markup is nested. Build the parts the board looks up.
	board.createRoot = () => {
		const part = (tag, names, parent) => {
			const element = document.createElement(tag);
			element.className = names;
			parent.append(element);
			return element;
		};
		const root = board.root = part("section", "scratch", stage);
		board.world = part("div", "world", root);
		board.lines = part("g", "", part("svg", "links", board.world));
		board.pieces = part("div", "pieces", board.world);
		part("div", "scratch-hint", root);
		const tools = part("div", "scratch-tools", root);
		for (const tool of ["paper", "page", "image", "note", "remove", "undo", "redo"]) {
			part("button", "tb", tools).dataset.tool = tool;
		}
		part("input", "", part("span", "scratch-pin", tools)).dataset.source = "";
		part("input", "", tools).type = "file";
		part("div", "scratch-feedback", root);
	};
	view.mount(stage);
	const element = card => board.pieces.querySelector('[data-piece="' + card.id + '"]');
	const press = (key, target = board.root, options = {}) => board.key({ key, target, ...options });
	const runTimers = () => {
		for (const callback of timers.splice(0)) callback();
	};
	// Wait until the page queue has decoded what the cards asked for.
	const settle = async () => {
		do await new Promise(resolve => setImmediate(resolve));
		while (view.pages.running || view.pages.queue.length);
	};
	return { app, view, board, papers, document, row, renders, element, press, runTimers, settle };
}

// Compare elements by identity. A deep comparison would walk the whole tree.
const same = (elements, expected) => elements.length === expected.length && elements.every((element, index) => element === expected[index]);
const paperCard = (id, key, x) => ({ id, kind: "paper", key, attachment: "PDF" + key, page: 1, x, y: 0, w: 276, h: 414 });
const noteCard = (id, x, text) => ({ id, kind: "note", text, paperKeys: [], x, y: 0, w: 212, h: 148 });

test("A compact card exposes full captions, titles and venues after a metadata change", () => {
	const { board, papers, element } = fixture({
		version: 1, links: [], cards: [{ ...paperCard(1, "C", 0), attachment: null, w: 152, h: 110 }]
	});
	const [card] = board.cards;
	const paper = papers[2];
	const article = element(card);
	const heading = article.querySelector("header");
	const body = article.querySelector(".scratch-body");
	const footer = article.querySelector("footer");
	assert.equal(footer.title, "Author");

	// Zotero can send edits without remounting an existing card.
	paper.label = "عبد الرحمن وآخرون 2024";
	paper.title = "Multilingual reference title ".repeat(9);
	paper.venue = "Proceedings of the annual meeting of the society";
	board.refreshPaper(article, card);
	assert.equal(heading.title, paper.label + "\n" + paper.title);
	assert.equal(body.title, paper.title);
	assert.equal(footer.title, paper.venue);
	assert.equal(body.style.webkitLineClamp, "2");
	assert.equal(body.style.maxHeight, "36px", "no partial third line below the ellipsis");
	article.querySelector(".scratch-resize").onkeydown({
		key: "ArrowDown", shiftKey: true, preventDefault() {}, stopPropagation() {}
	});
	assert.ok(Number(body.style.webkitLineClamp) > 2);
});

test("Desk keys stay with the focused control and act on the focused card", async () => {
	const { board, document, row, element, press, settle } = fixture({
		version: 1, links: [],
		cards: [paperCard(1, "A", 0), paperCard(2, "B", 400), noteCard(3, 800, "Keep")]
	});
	const [first, second, note] = board.cards;
	await settle();
	board.pick(first.id);
	for (const key of ["Backspace", "Delete", "n", "PageDown", "Escape"]) {
		assert.equal(press(key, row), false, key + " in the sidebar is not a Desk key");
	}
	assert.equal(press("z", row, { ctrlKey: true }), false);
	assert.equal(board.cards.length, 3);
	assert.equal(board.selection, first.id);
	assert.equal(board.history.length, 0);

	// Tab reached the handle of another card while the first stayed selected.
	const handle = element(second).querySelector(".port");
	assert.equal(press("PageDown", handle), true);
	assert.equal(board.selection, second.id);
	assert.deepEqual([first.page, second.page], [1, 2], "turn the page of the focused card");
	board.pick(first.id);
	assert.equal(press("Backspace", element(note).querySelector(".note-text")), true);
	assert.deepEqual(board.cards.map(card => card.id), [first.id, second.id], "remove the focused note, not the selection");

	// The removed card took the focus with it. The Desk still answers.
	assert.equal(press("z", document.body, { ctrlKey: true }), true);
	assert.equal(board.cards.length, 3);
	board.pick(second.id);
	assert.equal(press("Delete"), true);
	assert.deepEqual(board.cards.map(card => card.id), [first.id, note.id]);
});

test("Panning writes nothing until an edit, a closing tab or leaving the view records the camera", () => {
	const { app, view, runTimers } = fixture({ version: 1, links: [], cards: [noteCard(1, 0, "Keep")] });
	const saves = app.saves;
	view.viewport.set({ x: 40, y: -25, k: 0.5 });
	view.viewport.moved = true;
	runTimers();
	assert.equal(app.saves, saves, "a camera change alone starts no save");
	assert.equal(app.state.desk.transform ?? null, null);

	// A closing tab asks the view to remember before it takes the snapshot.
	view.remember();
	assert.deepEqual([...app.state.desk.transform], [40, -25, 0.5]);
	view.viewport.set({ x: 12, y: 8, k: 2 });
	view.unmount();
	assert.deepEqual([...app.state.desk.transform], [12, 8, 2]);
	view.mount(new Element("main"));
	assert.deepEqual({ ...view.viewport.t }, { x: 12, y: 8, k: 2 });
});

test("A connection on a migrated 0.8 Desk clears the paper above it and the collection frames", () => {
	const cards = [
		{ id: 1, kind: "paper", key: "C", x: 293, y: 346, w: 160, h: 268 },
		{ id: 2, kind: "paper", key: "A", x: 16, y: 630, w: 160, h: 268 },
		{ id: 3, kind: "paper", key: "B", x: 192, y: 62, w: 160, h: 268 },
		{ id: 4, kind: "frame", x: 0, y: 0, w: 368, h: 914, title: "First group" },
		{ id: 5, kind: "frame", x: 0, y: 942, w: 544, h: 914, title: "Second group" }
	];
	const links = [{ id: 6, from: 1, to: 2, label: "Verify statement" }];
	const { board, app } = fixture({ version: 1, cards, links });
	const [arrow] = board.arrows;
	assert.ok(Number(arrow.label.x) > 453, "the only free route is on the right");
	assert.match(arrow.label.getAttribute("transform"), /^rotate/);
	assert.equal(Number(arrow.label.y), 622);
	assert.deepEqual(Array.from(board.cards, ({ x, y }) => [x, y]), cards.map(({ x, y }) => [x, y]));
	assert.equal(app.saves, 0);
});

test("A labelled connection clears the five-pixel gap on a restored 0.9.2 board", () => {
	const cards = [
		{ id: 1, kind: "paper", key: "C", x: -5, y: -73, w: 212, h: 146 },
		{ ...paperCard(2, "B", 212), y: -207 }
	];
	const caption = "Verify statement";
	const { board, app } = fixture({ version: 1, cards, links: [{ id: 4, from: 1, to: 2, label: caption }] });
	const [{ label, line, from, to }] = board.arrows;
	assert.ok(Number(label.y) < Math.min(from.y, to.y), "the label must clear both papers");
	assert.deepEqual(Array.from(board.cards, card => ({ ...card })), cards);
	assert.equal(app.saves, 0, "drawing must not write new card positions");
	assert.equal(label.querySelector("title").textContent, caption);
	assert.equal(line.querySelector("title").textContent, caption);
	assert.equal(line.getAttribute("tabindex"), "0");
	assert.ok(line.getAttribute("aria-label").includes(caption));
	line.onkeydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
	assert.equal(board.selection, 4);
	assert.equal(line.getAttribute("aria-pressed"), "true");

	// A wider gap restores the direct route, centred between the facing edges.
	const detour = line.d;
	to.x += 180;
	board.followCard(to);
	assert.notEqual(line.d, detour);
	assert.equal(Number(label.x), (from.x + from.w + to.x) / 2);
	assert.ok(Math.abs(Number(label.y)) < 10);

	// Two stacked cards with the same small gap need a route along the side.
	to.x = from.x;
	to.y = from.y + from.h + 5;
	board.followCard(to);
	assert.ok(Number(label.x) > Math.max(from.x + from.w, to.x + to.w));

	board.pick(1);
	board.key({ target: line, key: "Delete" });
	assert.equal(board.cards.length, 2, "Delete on the focused arrow must leave both papers alone");
	assert.equal(board.links.length, 0);
});

test("A drag or resize moves the arrows of that card and leaves the others as they are", () => {
	const { board, view, element } = fixture({
		version: 1,
		cards: [paperCard(1, "A", 0), paperCard(2, "B", 400), noteCard(3, 800, "Keep")],
		links: [{ id: 4, from: 1, to: 2, label: "Compare" }, { id: 5, from: 2, to: 3 }]
	});
	const [first] = board.cards;
	const drawn = [...board.lines.children];
	const [arrow, label, other] = drawn;
	const before = { arrow: arrow.d, label: label.x, other: other.d };
	let drag, finish;
	view.trackDrag = (_, move, up) => { drag = move; finish = up; };
	element(first).onpointerdown({ button: 0, target: element(first), clientX: 0, clientY: 0 });
	for (let x = 10; x <= 60; x += 10) drag({ clientX: x, clientY: 30 });
	finish({});
	assert.ok(first.x > 0 && first.y > 0);
	assert.ok(same(board.lines.children, drawn), "the arrows on screen are moved, not replaced");
	assert.notEqual(arrow.d, before.arrow);
	assert.notEqual(label.x, before.label);
	assert.equal(other.d, before.other);

	const moved = arrow.d;
	element(first).querySelector(".scratch-resize").onkeydown({ key: "ArrowDown", preventDefault() {}, stopPropagation() {} });
	assert.equal(first.h, 422);
	assert.notEqual(arrow.d, moved);
	assert.ok(same(board.lines.children, drawn));
	assert.equal(board.history.length, 2);
});

test("Undo and redo draw the cards again and keep the pages already decoded", async () => {
	const { board, view, element, renders, settle } = fixture({
		version: 1, links: [{ id: 4, from: 1, to: 2 }],
		cards: [paperCard(1, "A", 0), paperCard(2, "B", 400), noteCard(3, 800, "Keep")]
	});
	const sheet = card => element(card).querySelector("canvas");
	await settle();
	board.pdfView(2).go(2);
	await settle();
	assert.deepEqual(renders, [1, 1, 2]);
	const decoded = [sheet(board.cards[0]), sheet(board.cards[1])];

	let drag, finish;
	view.trackDrag = (_, move, up) => { drag = move; finish = up; };
	const moved = element(board.cards[0]);
	moved.onpointerdown({ button: 0, target: moved, clientX: 0, clientY: 0 });
	drag({ clientX: 50, clientY: 40 });
	finish({});
	for (const redo of [false, true]) {
		board.undo(redo);
		const [paper, reader] = board.cards;
		assert.equal(paper.x > 0, redo);
		assert.equal(reader.page, 2, "the reading position is not part of the step");
		assert.ok(!moved.isConnected && element(paper) !== moved);
		assert.equal(sheet(paper), decoded[0], "a decoded page moves to the card drawn again");
		assert.equal(sheet(reader), decoded[1]);
		assert.equal(element(reader).querySelector(".scratch-body").textContent, "");
		await settle();
		assert.deepEqual(renders, [1, 1, 2], "no page is decoded a second time");
		assert.deepEqual([board.pdfView(reader.id).count, board.pdfView(reader.id).ready], [3, true]);
	}

	// The page controls of the card drawn again work on the saved card.
	board.pdfView(2).go(3);
	await settle();
	assert.equal(board.cards[1].page, 3);
	assert.notEqual(sheet(board.cards[1]), decoded[1]);

	// A card that comes back after its removal has no page to take over. It
	// asks the page queue, which still keeps a small copy of that page.
	board.pick(1);
	board.remove();
	board.undo();
	assert.equal(sheet(board.cards[0]), null);
	await settle();
	assert.equal(sheet(board.cards[0]).copied, decoded[0]);
	assert.deepEqual(renders, [1, 1, 2, 3]);
});
