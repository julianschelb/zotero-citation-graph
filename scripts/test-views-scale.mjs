// Check the actual layout and movement handlers with a sized, in-memory DOM.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";

let created = 0, pathsDrawn = 0, termChecks = 0;
const scheduled = new Map();
let nextFrame = 0;
class Element {
	constructor() { created++; }
	children = [];
	style = { setProperty() {} };
	classList = {
		toggle: (key, enabled) => { this[key] = enabled; },
		add() {},
		remove() {}
	};
	dataset = {};
	addEventListener() {}
	focus() {}
	appendChild(element) { this.children.push(element); }
	replaceChildren() { this.children = []; }
	setAttribute(key, value) {
		if (key === "d") pathsDrawn++;
		this[key] = value;
	}
	querySelector() { return new Element(); }
	getBoundingClientRect() { return { width: 755, height: 790 }; }
}

const page = vm.createContext({
	document: {
		createElement: () => new Element(),
		createElementNS: () => new Element()
	},
	requestAnimationFrame(callback) { scheduled.set(++nextFrame, callback); return nextFrame; },
	cancelAnimationFrame(id) { scheduled.delete(id); },
	Set: class extends Set {
		has(key) { termChecks++; return super.has(key); }
	}
});
page.window = page;
for (const name of ["analysis", "viewport", "graphview", "deskview"]) {
	loadScript(page, `content/${name}.js`);
}

function fixture(size) {
	const papers = Array.from({ length: size }, (_, i) => ({
		id: String(i), key: "P" + i, label: "Paper " + i, year: i, group: "All", local: 1
	}));
	const citation = papers.slice(1).map((paper, i) => ({
		kind: "citation", source: papers[i], target: paper, s: papers[i].id, t: paper.id
	}));
	const links = [...citation];
	const view = new page.CGDeskView({
		nodes: papers, byID: new Map(papers.map(paper => [paper.id, paper])),
		state: { desk: { cards: {}, frames: [], labels: [], notes: [], links: [] }, deskAll: true },
		data: { groups: ["All"], relations: { citation } },
		selected: new Set(), save() {}, visibleLinks: () => links
	});
	view.nodes = papers;
	view.root = new Element();
	view.viewport = new page.CGViewport(view.root, () => {}, { min: 0.06, max: 5 });
	for (const paper of papers) view.cards.set(paper.id, new Element());
	view.applyArrangement(view.arrangement("group"), { animate: false });
	return { view, papers, links };
}

test("Fit includes every Desk card, frame and note without changing saved coordinates", () => {
	for (const size of [1, 100, 1500, 2500]) {
		const { view } = fixture(size);
		for (const order of ["group", "year", "depth"]) {
			view.applyArrangement(view.arrangement(order), { animate: false });
			const expected = JSON.stringify(view.desk);
			view.fit(false);
			assert.ok(view.viewport.shows(view.bounds(), 20), `${size} papers grouped by ${order}`);
			assert.equal(JSON.stringify(view.desk), expected);
		}
		view.desk.notes.push({ x: -50000, y: 120, text: "Remember this" });
		view.fit(false);
		assert.ok(view.viewport.shows(view.bounds(), 20));
	}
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
	assert.deepEqual([...analysis.labels(papers, [0, 0, 1, 1, 2, 2], 3)], ["Optical Spectra · Gravity", "量子 物理", ""]);
	assert.equal(analysis.clusters(papers, {}).clusters[0].label, "Optical Spectra · 量子 物理");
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

test("Overlapping Desk labels separate without hanging on extreme saved coordinates", () => {
	const links = new page.CGDeskLinks({});
	for (const y of [100, 1e30, -1e30]) {
		links.manual = ["First", "Second"].map(label => ({
			x: 200, y, label: new Element(), link: { label }
		}));
		// Interrupt a synchronous loop so a regression cannot stall the test suite.
		vm.runInNewContext("links.placeLabels()", { links }, { timeout: 1000 });
		const [first, second] = links.manual;
		assert.equal(first.label.style.top, `${y}px`);
		assert.equal(second.label.style.top, `${y + 24}px`);
	}
});

test("Moving a card redraws incident links at most once per frame and releases pending work", () => {
	const { view, papers, links } = fixture(1500);
	links.push({ ...links[0], kind: "manual", id: "manual", label: "Compare" });
	view.gLines = new Element();
	view.gTop = new Element();
	view.elLabels = new Element();
	view.elFrames = new Element();
	view.elNotes = new Element();
	view.app.selected.add("0");
	view.renderLinks();
	const initial = view.gLines.children[0].d;
	let drag, finish, frames = 0, reloads = 0;
	view.trackDrag = (_, move, up) => { drag = move; finish = up; };
	view.renderFrames = () => frames++;
	view.loadVisibleSoon = () => reloads++;
	view.cardDown({ button: 0, target: { closest() {} }, stopPropagation() {}, clientX: 0, clientY: 0 }, papers[0]);
	created = pathsDrawn = 0;
	for (let x = 10; x < 30; x++) drag({ clientX: x, clientY: 20 });
	assert.equal(created, 0, "reuse all SVG elements during the drag");
	assert.equal(scheduled.size, 1);
	for (const [id, callback] of scheduled) {
		scheduled.delete(id);
		callback();
	}
	assert.equal(pathsDrawn, 3, "one citation and one manual link with a hit path");
	assert.notEqual(initial, view.gLines.children[0].d);
	assert.equal(view.gTop.children[0].d, view.gTop.children[1].d);
	drag({ clientX: 40, clientY: 25 });
	finish(null);
	assert.equal(scheduled.size, 0);
	assert.equal(frames, 1);
	assert.equal(reloads, 1);
});

test("Frame moves and keyboard adjustments refresh group counts and visible PDF work", () => {
	const { view, papers } = fixture(10);
	view.gLines = new Element();
	view.gTop = new Element();
	view.elLabels = new Element();
	view.elFrames = new Element();
	view.elNotes = new Element();
	view.renderLinks();
	let drag, finish, frames = 0, reloads = 0;
	view.trackDrag = (_, move, up) => { drag = move; finish = up; };
	view.renderFrames = () => frames++;
	view.loadVisibleSoon = () => reloads++;

	// All cards share a frame, so each endpoint is moved in the same gesture.
	const original = view.pos(papers[0]).x;
	const event = { button: 0, target: {}, stopPropagation() {}, clientX: 0, clientY: 0 };
	view.frameDown(event, view.desk.frames[0], new Element());
	pathsDrawn = 0;
	drag({ clientX: 40, clientY: 0 });
	finish(event);
	assert.equal(pathsDrawn, 9);
	assert.equal(view.pos(papers[0]).x, original + 40);
	assert.equal(frames, 1);
	assert.equal(reloads, 1);

	view.app.selected.add("0");
	const historySize = view.history.snapshots.length;
	for (let press = 0; press < 2; press++) view.key({ key: "ArrowLeft", altKey: true });
	assert.equal(view.pos(papers[0]).x, original + 40 - 48);
	assert.equal(view.history.snapshots.length, historySize + 1);
	assert.equal(frames, 3);
	assert.equal(reloads, 3);
	assert.equal(scheduled.size, 0);
});

test("Changing only the Zotero tags updates Desk search dimming in place", () => {
	const { view, papers } = fixture(1);
	const paper = papers[0];
	paper.pdf = true;
	paper.tags = [];
	view.app.query = "review";
	view.app.matches = (item, query) => item.tags.includes(query);
	view.refreshCaptions = view.paintPageNumber = view.loadVisibleSoon = () => {};
	const card = view.cards.get(paper.id);
	view.restyle();
	assert.equal(card.dim, true);
	paper.tags.push("review");
	view.restyle();
	assert.equal(card.dim, false);
	assert.equal(view.cards.get(paper.id), card);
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
