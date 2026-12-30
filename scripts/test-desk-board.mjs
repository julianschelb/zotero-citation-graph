#!/usr/bin/env node
// Mount the real Desk board on a small DOM: keys, drags, arrows and undo run
// through the production handlers. PDF pages are replaced by a recorder.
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
	textContent = "";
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
	// Enough for the flat markup of a card and its page controls.
	set innerHTML(html) {
		this.replaceChildren();
		this.textContent = "";
		for (const [, tag, names] of html.matchAll(/<(\w+)(?: class="([^"]*)")?[^>]*>/g)) {
			const child = new Element(tag);
			child.className = names || "";
			this.append(child);
		}
	}

	append(...nodes) {
		for (const node of nodes) {
			if (typeof node === "string") this.textContent += node;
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
	// Record which cards build a page view and which pages they are asked for.
	const pdfViews = [];
	context.CGCanvasPDF = class {
		constructor(board, card, el) {
			Object.assign(this, { board, card, live: card.kind === "paper", turned: [] });
			el.classList.add("scratch-pdf");
			pdfViews.push(card.id);
		}
		go(page) { this.turned.push(page); }
		refine() {}
		open() {}
	};

	const papers = ["A", "B", "C"].map((key, index) => ({
		id: String(index + 1), key, label: "Paper " + key, title: "Title " + key, type: "book",
		authors: ["Author"], venue: "", pdf: key === "C" ? null : { key: "PDF" + key }
	}));
	const app = {
		state: { desk: { canvas } }, saves: 0,
		byID: new Map(papers.map(paper => [paper.id, paper])),
		byKey: new Map(papers.map(paper => [paper.key, paper])),
		selected: new Set(), hidden: new Set(), query: "",
		host: {}, navigation: { remember() {}, update() {} },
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
	return { app, view, board, papers, document, row, pdfViews, element, press, runTimers, saved: () => app.state.desk.canvas };
}

// Compare elements by identity. A deep comparison would walk the whole tree.
const same = (elements, expected) => elements.length === expected.length && elements.every((element, index) => element === expected[index]);
const paperCard = (id, key, x) => ({ id, kind: "paper", key, attachment: "PDF" + key, page: 1, x, y: 0, w: 276, h: 414 });
const noteCard = (id, x, text) => ({ id, kind: "note", text, paperKeys: [], x, y: 0, w: 212, h: 148 });

test("Desk keys stay with the focused control and act on the focused card", () => {
	const { board, document, row, element, press } = fixture({
		version: 1, links: [],
		cards: [paperCard(1, "A", 0), paperCard(2, "B", 400), noteCard(3, 800, "Keep")]
	});
	const [first, second, note] = board.cards;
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
	assert.deepEqual(board.pdfView(second.id).turned, [2]);
	assert.deepEqual(board.pdfView(first.id).turned, []);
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
