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
for (const name of ["analysis", "viewport", "graphview"]) {
	loadScript(page, `content/${name}.js`);
}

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
