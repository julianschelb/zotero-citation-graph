// Exercise layout and movement handlers with a sized, in-memory DOM.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";

let termChecks = 0;
class Element {
	children = [];
	style = { setProperty() {} };
	classList = {
		toggle: (key, enabled) => { this[key] = enabled; },
		contains: key => !!this[key],
		add: key => { this[key] = true; },
		remove: key => { this[key] = false; }
	};
	dataset = {};
	addEventListener() {}
	removeEventListener() {}
	focus() {}
	before() {}
	append(element) {
		if (typeof element === "string") return;
		element.parent = this;
		this.children.push(element);
	}
	replaceChildren() { this.children = []; }
	remove() {
		if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
	}
	setAttribute(key, value) { this[key] = value; }
	querySelector(selector) {
		if (selector.startsWith("[data-piece=")) {
			return this.children.find(child => String(child.dataset.piece) === selector.split('"')[1]);
		}
		return this.children.find(child => "." + child.className === selector) || new Element();
	}
	getBoundingClientRect() { return { left: 0, top: 0, width: 755, height: 790 }; }
	getComputedTextLength() { return this.textContent.length * 7; }
}

const page = vm.createContext({
	document: {
		createElement: () => new Element(),
		createElementNS: () => new Element(),
		documentElement: new Element()
	},
	setTimeout() {}, clearTimeout() {},
	Set: class extends Set {
		has(key) { termChecks++; return super.has(key); }
	}
});
page.window = page;
for (const name of ["analysis", "viewport", "graphview", "desknotes", "deskview"]) {
	loadScript(page, `content/${name}.js`);
}

// Mount the production board with simple card bodies in place of decoded PDF
// pages. Keep the actual viewport, state conversion, links and drag handlers.
function fixture(size, extra = {}) {
	const papers = Array.from({ length: size }, (_, i) => ({
		id: String(i), key: "P" + i, label: "Paper " + i, tags: [], pdf: { key: "PDF" + i }
	}));
	const cards = Object.fromEntries(papers.map((paper, index) => [
		paper.key, { x: index % 120 * 200, y: Math.floor(index / 120) * 300, page: 1 }
	]));
	const desk = { cards, ...extra };
	const app = {
		byID: new Map(papers.map(paper => [paper.id, paper])),
		byKey: new Map(papers.map(paper => [paper.key, paper])),
		state: { desk }, selected: new Set(), hidden: new Set(),
		matches: (paper, query) => paper.tags.includes(query),
		select(ids) { this.selected = new Set(ids); },
		save() {}, setZoom() {}, drawPaperList() {}
	};
	const view = new page.CGDeskView(app);
	const board = view.canvas = new page.CGDeskCanvas(view);
	board.createRoot = () => {
		board.root = new Element();
		board.world = new Element();
		board.pieces = new Element();
		board.lines = new Element();
		board.root.querySelectorAll = selector => selector === "[data-item]"
			? board.pieces.children.filter(element => element.dataset.item)
			: [...board.pieces.children, ...board.lines.children];
	};
	board.bindTools = board.updateTools = () => {};
	board.renderContent = (element, card) => {
		const paper = app.byKey.get(card.key);
		if (!paper) return;
		element.dataset.item = paper.id;
		const pdf = Object.create(page.CGCanvasPDF.prototype);
		Object.assign(pdf, { board, card, paper, count: 15, live: card.kind === "paper", render() {} });
		board.pdfViews.set(element, pdf);
	};
	view.mount(new Element());
	return { app, view, board, papers, desk };
}

test("Fit includes every imported card, frame and note without changing saved coordinates", () => {
	for (const size of [1, 100, 1500, 2500, 15000]) {
		const { board, view, desk } = fixture(size, {
			notes: [{ id: "memo", x: -50000, y: 120, text: "Remember this" }],
			frames: [{ title: "Work", x: 100, y: -900, w: 600, h: 700 }],
			labels: [{ title: "Heading", x: 10, y: 12 }]
		});
		const expected = JSON.stringify(desk);
		view.fit(false);
		assert.equal(board.cards.length, size + 3);
		for (const { x, y, w, h } of board.cards) {
			assert.ok(view.viewport.shows({ x0: x, y0: y, x1: x + w, y1: y + h }), "visible after fit");
		}
		assert.equal(JSON.stringify(desk), expected);
	}
});

test("Large Desks draw one outline per distant card and reuse mounted previews during zoom", () => {
	const { board, view, desk } = fixture(15000);
	const mounted = () => board.pieces.children.map(element => element.dataset.piece);
	const outlineCount = () => board.outlines.d.match(/M/g).length;
	board.updateVisibleCards();
	assert.equal(mounted().length, 64);
	assert.equal(outlineCount(), 15000 - 64);
	const sameCards = [...board.pieces.children];
	board.updateVisibleCards();
	assert.ok(sameCards.every((element, index) => element === board.pieces.children[index]));

	// A selected or edited card must survive moving to another part of the Desk.
	const last = board.cards.at(-1);
	board.pick(last.id);
	board.updateVisibleCards();
	assert.ok(mounted().includes(last.id));
	assert.ok(mounted().length <= 65);
	view.viewport.set({ x: 0, y: 0, k: 1 });
	board.updateVisibleCards();
	assert.ok(mounted().includes(board.cards[0].id));
	assert.ok(mounted().includes(last.id));
	assert.ok(mounted().length < 20);
	assert.equal(outlineCount() + mounted().length, 15000);
	view.remember();
	assert.equal(desk.canvas.cards.length, 15000, "offscreen cards remain in the save");
});

test("Topic ranking keeps title weights, Unicode, duplicate terms and empty clusters", () => {
	const papers = [
		{ title: "Optical spectra", abstract: "spectra gravity gravity" },
		{ title: "Optical spectra", abstract: "Gravity and gravity" },
		{ title: "量子 物理", abstract: "Optical spectra" },
		{ title: "量子 物理", abstract: "biology" },
		{ title: "", abstract: "adaptive decoding" }, { title: "", abstract: null }
	].map((paper, id) => ({ ...paper, id }));
	const analysis = page.CGAnalysis;
	assert.deepEqual([...analysis.labels(papers, [0, 0, 1, 1, 2, 2])], ["Optical Spectra · Gravity", "量子 物理", ""]);
	assert.equal(analysis.clusters(papers, {}).clusters[0].label, "Optical Spectra · 量子 物理");

	// A capital belongs at the start of a word, in any alphabet.
	const named = title => analysis.labels([{ title }, { title }], [0, 0])[0];
	assert.equal(named("Größe der Straße"), "Der Straße · Große");
	assert.equal(named("Łódź"), "Łodz");
	assert.equal(named("машинное обучение"), "Машинное Обучение");
	assert.equal(named("2nd order"), "2nd Order");
});

test("Topics beyond the limit are gathered as other topics, not as unconnected papers", () => {
	// Twelve cited pairs and one paper without a link. Ten pairs keep a topic of their own.
	const nodes = Array.from({ length: 25 }, (_, id) => ({ id, title: "Subject" + (id >> 1) }));
	const citation = Array.from({ length: 12 }, (_, pair) => ({ s: 2 * pair, t: 2 * pair + 1 }));
	const { clusters, of } = page.CGAnalysis.clusters(nodes, { citation });
	assert.deepEqual(Array.from(clusters, cluster => cluster.rest), [...Array(10).fill(false), true]);
	assert.equal(clusters[10].label, "Other Topics");
	assert.deepEqual([...clusters[10].ids], [20, 21, 22, 23, 24]);
	assert.equal(of.get(24), clusters[10].index);

	const few = page.CGAnalysis.clusters(nodes.slice(0, 5), { citation });
	assert.deepEqual(Array.from(few.clusters, cluster => cluster.label), ["Subject0", "Subject1", "Unconnected"]);
	assert.equal(few.clusters[2].rest, true);
	const unlinked = page.CGAnalysis.clusters(nodes.slice(0, 2), {}).clusters;
	assert.equal(unlinked.length, 1);
	assert.equal(unlinked[0].rest, false, "papers without any relation still form a named topic");
});

test("Topic naming does bounded work per distinct word even in unrelated abstracts", () => {
	const nodes = Array.from({ length: 250 }, (_, id) => ({
		id, title: "Study", abstract: Array.from({ length: 20 }, (_, term) => "term" + id + "v" + term).join(" ")
	}));
	termChecks = 0;
	page.CGAnalysis.clusters(nodes, {});
	assert.ok(termChecks < nodes.length * 300, `${termChecks} term checks for ${nodes.length} papers`);
});

test("Negative lookup results hide the prompt without layout or selection changes", () => {
	const paper = { resolved: false, notFound: false };
	const graph = new page.CGGraphView({ nodes: [paper], state: {} });
	graph.nodes = [paper];
	graph.mode = "graph";
	graph.links = [];
	graph.style = graph.draw = graph.selection = () => {};
	graph.notice = new Element();
	graph.showNotice("nodata");
	paper.notFound = true;
	graph.restyle();
	assert.equal(graph.showingLookup, false);
	assert.ok(graph.notice.hidden);
	assert.equal(graph.layouts, 0);
});

test("Dragging and resizing update arrows, survive undo and preserve later page turns", () => {
	const { board, view, desk } = fixture(2, { links: [{ a: "P0", b: "P1", label: "Compare" }] });
	const [paper, other] = board.cards;
	const element = board.pieces.children[0];
	const path = () => board.lines.children[0].d;
	const before = path();
	const nextID = board.nextID;
	board.connect(paper.id, paper.id);
	board.connect(paper.id, other.id);
	board.connect(paper.id, 1000);
	assert.equal(board.nextID, nextID, "reject self, duplicate and missing endpoints");

	let drag, finish;
	view.trackDrag = (_, move, up) => { drag = move; finish = up; };
	const start = { button: 0, target: { closest() {} }, clientX: 0, clientY: 0 };
	element.onpointerdown(start);
	drag({ clientX: 1, clientY: 1 });
	assert.equal(board.history.length, 0, "a slight press is not a drag");
	for (let x = 10; x <= 30; x++) drag({ clientX: x, clientY: 20 });
	finish(null);
	assert.equal(board.history.length, 1);
	assert.notEqual(path(), before);
	assert.equal(desk.canvas.cards[0].x, 30);
	const grip = element.querySelector(".scratch-resize");
	grip.onkeydown({ key: "ArrowRight", stopPropagation() {}, preventDefault() {} });
	assert.equal(desk.canvas.cards[0].w, 168);
	board.pdfView(paper.id).go(4);
	assert.equal(desk.canvas.cards[0].page, 4);
	assert.equal(view.pageOf("0"), 3, "the reader expects a zero-based index");
	board.undo();
	assert.equal(desk.canvas.cards[0].w, 160);
	board.undo();
	assert.equal(path(), before);
	assert.equal(desk.canvas.cards[0].page, 4);
	board.undo(true);
	assert.equal(desk.canvas.cards[0].x, 30);
	assert.equal(desk.canvas.links[0].label, "Compare");
});

test("Page pins, links and camera survive returning to the Desk, including undo after removal", () => {
	const { board, view, papers, desk } = fixture(1);
	const [paper] = board.cards;
	board.addPin(papers[0], 4);
	const pin = board.cards.at(-1);
	board.addPaper(papers[0]);
	const copy = board.cards.at(-1);
	assert.equal(copy.page, 1);
	assert.equal(pin.page, 4);
	board.connect(paper.id, pin.id);
	board.connect(pin.id, copy.id);
	assert.equal(desk.canvas.links.length, 2);
	board.pick(pin.id);
	board.remove();
	assert.equal(desk.canvas.links.length, 0);
	board.undo();
	assert.equal(desk.canvas.links.length, 2);
	assert.equal(desk.canvas.cards[1].page, 4);
	const saved = JSON.stringify(desk.canvas);
	const camera = { x: 91, y: 128, k: .85 };
	view.viewport.set(camera);
	view.viewport.moved = true;
	view.unmount();
	view.mount(new Element());
	assert.deepEqual({ ...view.viewport.t }, camera);
	assert.equal(JSON.stringify(desk.canvas), saved);
	assert.equal(board.lines.children.length, 2);
	assert.equal(board.nextID, 6);
});

test("Undo keeps unique card IDs across remounts and cannot repopulate an empty saved board", () => {
	const { board, view, desk, papers } = fixture(1);
	board.addPin(papers[0], 2);
	board.remove();
	view.unmount();
	view.mount(new Element());
	board.undo();
	board.addPin(papers[0], 3);
	assert.equal(new Set(board.cards.map(card => card.id)).size, 3);
	for (const card of [...board.cards]) {
		board.pick(card.id);
		board.remove();
	}
	view.unmount();
	view.mount(new Element());
	assert.equal(board.cards.length, 0);
	assert.ok(desk.cards.P0, "the old Desk remains available for recovery");
	for (let count = 0; count < 30; count++) board.addPin(papers[0], 1);
	assert.equal(board.history.length, 20, "undo history stays bounded");
});

test("Changing only Zotero tags updates Desk search dimming in place", () => {
	const { app, view, papers, board } = fixture(1);
	app.query = "review";
	const card = board.pieces.children[0];
	view.restyle();
	assert.equal(card.dim, true);
	papers[0].tags.push("review");
	view.restyle();
	assert.equal(card.dim, false);
	assert.equal(board.pieces.children[0], card);
});

test("Timeline columns retain year gaps, separate same-year labels and isolate undated papers", () => {
	const papers = [2020, 2020, 2024, 2024, null].map((year, id) => ({
		year, local: 1, label: "Paper " + id, g: id === 3 ? "B" : "A", _r: 12, _labelWidth: 90
	}));
	const layout = page.CGTimelineLayout.arrange(papers, [{ key: "A" }, { key: "B" }], 760);
	assert.equal(layout.gaps[0].years, 3);
	assert.equal(papers[0].x, papers[1].x);
	assert.notEqual(papers[0].y, papers[1].y);
	assert.equal(papers[2].x, papers[3].x);
	assert.ok(papers[3].y > layout.lanes[1].top);
	assert.ok(papers[4].y > layout.axisBottom && papers[4].y < layout.box.y1);
});
