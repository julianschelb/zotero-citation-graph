#!/usr/bin/env node
// The Timeline of the library pane: its arrangements at each boundary, then the
// real page in a sized, in-memory DOM for scrolling, selection and the tab's camera.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import vm from "node:vm";

// ---------------------------------------------------------------- arrangements
const layoutPage = vm.createContext({});
layoutPage.window = layoutPage;
loadScript(layoutPage, "content/timelineLayout.js");
const { arrange, arrangePanel, panelLine } = layoutPage.CGTimelineLayout;

const ROW = 27, DOT = 8, LABEL = 80;
// One column: 30 before the dot for the lines, the dot, 6 before the label, the label, 6 after it.
const START = 30, COLUMN = START + 2 * DOT + 6 + LABEL + 6;
const groups = ["A", "B", "C"].map(key => ({ key, name: "Group " + key }));
let serial = 0;
const paper = (year, group = "A", local = 0) => {
	const id = String(++serial);
	return { id, year, g: group, local, label: "Paper " + id.padStart(5, "0"), _r: 5, _labelWidth: LABEL };
};
// Under its last row a pane keeps 4 pixels for the lines of that row.
const pane = (width, rows, more = 0) => ({ width, height: rows * ROW + 4 + more, top: ROW, rowHeight: ROW, dot: DOT, minColumn: 72 });
// The page has its own Array. Lists read from it are copied before they are compared.
const cells = plan => plan.columns.flatMap(column => column.papers);
// Every paper has a place of its own, or belongs to exactly one counted year.
function reachable(papers, plan) {
	const counted = plan.spans.filter(span => span.collapsed).flatMap(span => span.papers);
	assert.equal(new Set([...cells(plan), ...counted]).size, papers.length, "no paper is left out");
	assert.equal(cells(plan).length + counted.length, papers.length, "no paper appears twice");
	assert.equal(new Set(cells(plan).map(item => item.x + "," + item.y)).size, cells(plan).length, "one place per paper");
	const bottom = plan.rows * ROW + ROW;
	for (const item of cells(plan)) assert.ok(item.y - ROW / 2 >= ROW && item.y + ROW / 2 <= bottom, "rows stay under the axis and inside the pane");
	for (const item of papers) assert.ok(Number.isFinite(item.x) && Number.isFinite(item.y));
}

{
	// Group A needs two rows in 2020, B and C one each: with headings 3 + 2 + 2 rows.
	const make = () => [paper(2019, "A"), paper(2020, "A", 3), paper(2020, "A"), paper(2020, "B"), paper(2021, "C"), paper(2021, "B")];
	const fit = make(), lanes = arrangePanel(fit, groups, pane(900, 7));
	assert.equal(lanes.mode, "lanes");
	assert.deepEqual(Array.from(lanes.lanes, lane => [lane.group.key, lane.row, lane.rows]), [["A", 0, 2], ["B", 3, 1], ["C", 5, 1]]);
	assert.deepEqual(fit.map(item => item._row), [1, 1, 2, 4, 6, 4], "a heading row, then the papers of each group");
	assert.equal(fit[1].x, fit[3].x, "one column per year");
	assert.ok(lanes.spans.every(span => span.columns === 1 && !span.collapsed));
	reachable(fit, lanes);

	// One pixel less leaves six full rows: the lanes no longer fit.
	const tight = make(), packed = arrangePanel(tight, groups, pane(900, 6, ROW - 1));
	assert.equal(packed.rows, 6);
	assert.equal(packed.mode, "packed");
	assert.equal(packed.lanes.length, 0, "no lane headings");
	assert.deepEqual(tight.slice(1, 4).map(item => [item._column, item._row]), [[0, 0], [0, 1], [0, 2]], "a year fills its rows from the top");
	reachable(tight, packed);
	assert.equal(arrangePanel(make(), groups, pane(900, 7, ROW - 1)).mode, "lanes", "a part of a row changes nothing");
	console.log("ok - lanes while every group fits under the axis, packed rows one row earlier");
}

{
	// Twelve papers in three rows take four columns: exactly the width of the pane.
	const year = count => Array.from({ length: count }, (_, i) => paper(2020, "ABC"[i % 3], i));
	const exact = year(12), packed = arrangePanel(exact, groups, pane(4 * COLUMN, 3));
	assert.equal(packed.mode, "packed");
	assert.deepEqual(Array.from(packed.spans, span => [span.columns, span.width, span.collapsed]), [[4, 4 * COLUMN, false]]);
	assert.equal(packed.width, 4 * COLUMN, "nothing to scroll");
	assert.equal(cells(packed).map(item => item.g).join(""), "AAAABBBBCCCC", "groups stay together");
	assert.ok(cells(packed)[0].local > cells(packed)[1].local, "most cited first within a group");
	reachable(exact, packed);

	// One more paper needs a fifth column. The year shows its count instead.
	const over = year(13), counted = arrangePanel(over, groups, pane(4 * COLUMN, 3));
	assert.deepEqual(Array.from(counted.spans, span => [span.collapsed, span.papers.length, span.columns]), [[true, 13, 1]]);
	assert.equal(counted.width, 4 * COLUMN, "a count never needs scrolling");
	assert.equal(cells(counted).length, 0);
	reachable(over, counted);

	// Only the year that is too wide is counted. Its neighbours keep their papers.
	const mixed = [...year(13), paper(2021), paper(2023)], plan = arrangePanel(mixed, groups, pane(4 * COLUMN, 3));
	assert.deepEqual(Array.from(plan.spans, span => span.collapsed), [true, false, false]);
	assert.deepEqual(Array.from(plan.gaps, gap => gap.years), [1], "the empty year in between is one gap");
	assert.ok(plan.spans.every(span => span.width <= 4 * COLUMN), "no year is wider than the pane");
	reachable(mixed, plan);

	// Too low for a single row: every year is a count, and every paper still belongs to one.
	const low = [...year(5), paper(2021)], flat = arrangePanel(low, groups, pane(600, 0, ROW - 1));
	assert.ok(flat.spans.every(span => span.collapsed));
	reachable(low, flat);
	console.log("ok - a year as wide as the pane keeps its papers, one more paper turns it into a count");
}

{
	const dated = [paper(2020), paper(2022, "B")], loose = [paper(null, "B"), paper(0, "A"), paper(undefined, "C")];
	const all = [...loose, ...dated], plan = arrangePanel(all, groups, pane(1200, 12));
	assert.deepEqual(Array.from(plan.spans, span => span.label), ["2020", "2022", "No year"]);
	assert.equal(plan.spans.at(-1).papers.length, 3);
	assert.equal(plan.gaps.length, 1, "no gap before the papers without a year");
	assert.equal(plan.mode, "lanes");
	assert.ok(loose.every(item => item.x > dated[1].x), "after the last year");
	assert.equal(new Set(loose.map(item => item._row)).size, 3, "in the lane of their group");
	reachable(all, plan);
	const many = Array.from({ length: 9 }, () => paper(null)), narrow = arrangePanel([paper(2020), ...many], groups, pane(2 * COLUMN, 3));
	assert.deepEqual(Array.from(narrow.spans, span => span.collapsed), [false, true], "papers without a year follow the same rules");

	const none = arrangePanel([], groups, pane(640, 5));
	assert.deepEqual([none.mode, none.spans.length, none.columns.length, none.width], ["empty", 0, 0, 640]);

	// One paper, and one year of several, use the pane without anything to scroll to.
	const single = [paper(2021)], one = arrangePanel(single, groups, pane(640, 5));
	assert.deepEqual([one.width, one.spans[0].x, one.spans[0].width, one.columns.length], [640, 0, 640, 1]);
	assert.equal(single[0].x, START + DOT, "the dot stays behind the strip for the lines");
	assert.equal(single[0]._r, 5, "and keeps its size");
	const year = [paper(2021), paper(2021), paper(2021, "B")], same = arrangePanel(year, groups, pane(640, 2));
	assert.deepEqual([same.mode, same.width, same.spans[0].columns, same.spans[0].width], ["packed", 640, 2, 640]);
	assert.equal(same.columns[1].x, COLUMN, "columns keep their width when a year is stretched");
	const few = [paper(2019), paper(2020), paper(2021)], spread = arrangePanel(few, groups, pane(1000, 5));
	assert.equal(spread.width, 1000);
	assert.equal(spread.spans.reduce((sum, span) => sum + span.width, 0), 1000, "the years share the spare width");
	console.log("ok - papers without a year, an empty result, one paper and one year");
}

{
	// Collections hold up to 10,000 papers. 3,000 over forty years, in twelve groups.
	const twelve = Array.from({ length: 12 }, (_, i) => ({ key: "g" + i, name: "Group " + i }));
	const large = count => Array.from({ length: count }, (_, i) => paper(1985 + i % 40, "g" + i % 12, i % 17));
	const timed = (count, size) => {
		let best = Infinity, plan;
		// The fastest of three runs: a collection pause must not fail the suite.
		for (let run = 0; run < 3; run++) {
			const papers = large(count), start = performance.now();
			plan = arrangePanel(papers, twelve, size);
			best = Math.min(best, performance.now() - start);
			reachable(papers, plan);
		}
		return { best, plan };
	};
	const tall = timed(3000, pane(1400, 28));
	assert.equal(tall.plan.mode, "packed");
	assert.ok(tall.plan.spans.every(span => !span.collapsed && span.columns === 3));
	assert.ok(tall.best < 300, `3,000 papers arranged in ${tall.best.toFixed(1)} ms`);
	const small = timed(3000, pane(650, 4));
	assert.ok(small.plan.spans.every(span => span.collapsed && span.papers.length === 75), "a small pane counts every year");
	assert.ok(small.plan.width < 5 * 650);
	const most = timed(10000, pane(1400, 28));
	assert.ok(most.best < 1000, `10,000 papers arranged in ${most.best.toFixed(1)} ms`);
	console.log(`ok - 3,000 papers arranged in ${tall.best.toFixed(1)} ms and 10,000 in ${most.best.toFixed(1)} ms`);
}

{
	// The Timeline of a tab keeps the arrangement it had before the pane got its own.
	const rows = [[1995, "A", 3, 60, 9], [2003, "B", 0, 90, 5], [2003, "A", 1, 75, 7], [2019, "A", 4, 82, 10], [2019, "A", 2, 110, 8],
		[2019, "B", 0, 64, 5], [2019, "C", 6, 95, 12], [2020, "C", 1, 70, 7], [2020, "C", 1, 88, 7], [2020, "B", 9, 101, 14],
		[null, "A", 0, 77, 5], [null, "C", 2, 93, 8], [2021, "B", 0, 58, 5]];
	const make = () => rows.map(([year, g, local, width, r], i) => ({ id: String(i + 1), year, g, local, label: "P" + String(i + 1).padStart(2, "0"), _labelWidth: width, _r: r }));
	const papers = make(), layout = arrange(papers, groups, 594);
	const round = value => Math.round(value * 10) / 10;
	assert.deepEqual(papers.map(item => [round(item.x), item.y]), [[76.4, 81], [179.2, 204], [179.2, 81], [282, 107], [282, 133], [282, 236],
		[282, 308], [366.8, 336], [366.8, 364], [366.8, 204], [39, 435], [192, 435], [451.6, 236]]);
	assert.deepEqual(Array.from(layout.lanes, lane => [lane.top, lane.height]), [[38, 116], [158, 102], [264, 122]]);
	assert.deepEqual([layout.axisBottom, layout.undatedTop, layout.box.x1, layout.box.y1], [386, 390, 594, 454]);
	assert.deepEqual(Array.from(layout.gaps, gap => [round(gap.x), gap.years]), [[127.8, 7], [230.6, 15]]);
	// Arranging the same papers for the pane first changes nothing for the tab.
	const again = make();
	arrangePanel(again, groups, pane(594, 14));
	arrange(again, groups, 594);
	assert.deepEqual(again.map(item => [item.x, item.y]), papers.map(item => [item.x, item.y]));
	console.log("ok - the Timeline of a tab is arranged as before");
}

{
	// A line between two papers runs in the gaps of the rows and in the strip before a column.
	// HEAD is the part of the arrowhead that lies on the line, RING the ring of a selected paper.
	const HEAD = 5.6, RING = 5.5;
	const corners = path => path.match(/-?[\d.]+,-?[\d.]+/g).map(point => point.split(",").map(Number));
	// The straight pieces of a path. A rounded corner lies between two of them.
	const pieces = path => {
		const points = corners(path), straight = [];
		for (let i = 1; i < points.length; i++) {
			const [ax, ay] = points[i - 1], [bx, by] = points[i];
			if (ax === bx || ay === by) straight.push({ x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by) });
		}
		return straight;
	};
	const check = (papers, plan, arriving, row = ROW) => {
		const placed = cells(plan);
		// Where the line of another paper may not pass: a dot with its label, as high as its text.
		const boxes = placed.map(item => ({ item, x0: item.x - item._r, x1: item.x + plan.labelX + LABEL, y0: item.y - 9, y1: item.y + 9 }));
		let lines = 0;
		for (const from of placed) {
			for (const to of placed) {
				if (from === to) continue;
				// An arriving line ends at the ring of a selected paper, a leaving one nearer the dot.
				const reach = to._r + (arriving ? RING + 4.6 : 5);
				const path = panelLine(from, to, plan, reach, arriving);
				const points = corners(path);
				assert.ok(points.every(point => point.every(Number.isFinite)), path);
				assert.deepEqual(points[0], [from.x, from.y + from._r + 1], "it starts under its dot");
				assert.deepEqual(points.at(-1), [to.x - reach, to.y], "and ends before the other one, coming from the left");
				const shaft = points.at(-1)[0] - points.at(-2)[0] - HEAD;
				assert.ok(points.at(-2)[1] === to.y && shaft >= 6, `the arrow follows ${shaft.toFixed(1)} px of straight line along the row: ${path}`);
				for (let i = 1; i < points.length; i++) {
					const [ax, ay] = points[i - 1], [bx, by] = points[i];
					const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
					assert.ok(y0 >= row && y1 <= row + plan.rows * row + 3 && x0 >= 0, "inside the pane: " + path);
					for (const box of boxes) {
						// The two papers of the line are touched at their dots only.
						const own = box.item === from || box.item === to;
						const left = own ? box.item.x + box.item._r + 0.5 : box.x0;
						const crossed = x1 > left && x0 < box.x1 && y1 > box.y0 && y0 < box.y1;
						assert.ok(!crossed, `the line from ${from.id} to ${to.id} crosses ${box.item.id}: ${path}`);
					}
				}
				lines++;
			}
		}
		return lines;
	};
	// A line that arrives at a selected paper and one that leaves a selected paper have other
	// colours. They may cross, but one never lies on the other.
	const apart = plan => {
		const placed = cells(plan), arriving = [], leaving = [];
		for (const from of placed) {
			for (const to of placed) {
				if (from === to) continue;
				arriving.push({ from, to, lines: pieces(panelLine(from, to, plan, to._r + RING + 4.6, true)) });
				leaving.push({ from, to, lines: pieces(panelLine(from, to, plan, to._r + 5, false)) });
			}
		}
		let pairs = 0;
		for (const one of arriving) {
			for (const other of leaving) {
				// A line into a selected paper arrives. No leaving line ends at the same paper.
				if (one.to === other.to) continue;
				// Both lines of one paper start under its dot.
				const shared = one.from === other.from ? one.from.x : null;
				for (const a of one.lines.filter(line => line.x0 !== shared || line.x1 !== shared)) {
					for (const b of other.lines.filter(line => line.x0 !== shared || line.x1 !== shared)) {
						const level = a.y0 === a.y1 && b.y0 === b.y1 && a.y0 === b.y0 && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.01;
						const upright = a.x0 === a.x1 && b.x0 === b.x1 && a.x0 === b.x0 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.01;
						assert.ok(!level && !upright, `the line arriving from ${one.from.id} at ${one.to.id} lies on the line leaving ${other.from.id} for ${other.to.id}: ${JSON.stringify([a, b])}, rows ${[one.from._row, one.to._row, other.from._row, other.to._row]}`);
					}
				}
				pairs++;
			}
		}
		return pairs;
	};
	// Dots as large as a row allows, and one small one, have the least and the most room for an arrow.
	const make = () => [paper(2017, "A"), paper(2019, "A", 3), paper(2019, "B"), paper(2019, "C"), paper(2020, "A", 5), paper(2020, "A"), paper(2020, "B"),
		paper(2020, "C"), paper(2021, "C"), paper(2021, "B"), paper(2023, "A"), paper(null, "B")].map((item, index) => ({ ...item, _r: index === 3 ? 3 : DOT }));
	const fit = make(), lanes = arrangePanel(fit, groups, pane(1400, 9));
	assert.equal(lanes.mode, "lanes");
	const tight = make(), packed = arrangePanel(tight, groups, pane(1400, 3));
	assert.equal(packed.mode, "packed");
	assert.ok(packed.spans.some(span => span.columns > 1), "a year with two columns");
	assert.ok(fit.some(item => item.x < START + DOT + 1), "a paper in the first column, where a line cannot come from further left");
	let count = 0;
	for (const arriving of [true, false]) count += check(fit, lanes, arriving) + check(tight, packed, arriving);
	// Every row has the gap under it, with one lane for each colour.
	const first = tight.filter(item => item._row === 0), last = tight.filter(item => item._row === packed.rows - 1);
	const level = (from, to, arriving) => corners(panelLine(from, to, packed, 9, arriving))[2][1];
	for (const from of [first[0], last[0]]) {
		for (const to of [first[1], last[1]]) {
			assert.deepEqual([level(from, to, true), level(from, to, false)], [from.y + ROW / 2 - 2, from.y + ROW / 2 + 2]);
		}
	}
	assert.ok(last[0].y + ROW / 2 + 3 <= ROW + pane(1400, 3).height, "also under the last row");
	// Zotero's compact rows are 22 high, with smaller dots. The two lanes move closer, so that
	// neither touches an icon, and an arrow keeps its straight piece.
	const compact = make().map(item => ({ ...item, _r: Math.min(item._r, 5.5) }));
	const low = arrangePanel(compact, groups, { width: 1400, height: 3 * 22 + 4, top: 22, rowHeight: 22, dot: 5.5, minColumn: 72 });
	assert.deepEqual([lanes.lane, low.lane, low.mode, low.rows], [4, 3, "packed", 3]);
	for (const arriving of [true, false]) count += check(compact, low, arriving, 22);
	const pairs = apart(lanes) + apart(packed) + apart(low);
	console.log(`ok - ${count} lines cross no label and no other dot, end on a straight piece, and ${pairs} pairs of the two colours never lie on each other`);
}

// ---------------------------------------------------------------- the page in a pane
const bounds = { left: 0, top: 0, width: 320, height: 166 };
class Element {
	children = [];
	dataset = {};
	attributes = {};
	listeners = {};
	style = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
	scrollTop = 0;
	classes = new Set();
	classList = {
		toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
		add: name => this.classes.add(name),
		remove: name => this.classes.delete(name),
		contains: name => this.classes.has(name)
	};

	constructor(tag) { this.tag = tag; }
	get firstChild() { return this.children[0]; }
	get isConnected() { return !!this.parent; }
	get clientWidth() { return bounds.width; }
	get clientHeight() { return bounds.height; }
	// A real pane cannot scroll past its last year, or at all while every year fits.
	get scrollLeft() { return this.left || 0; }
	set scrollLeft(value) {
		const end = Math.max(0, (parseFloat(this.children[0]?.style.width) || 0) - bounds.width);
		const left = Math.max(0, Math.min(end, value));
		if (left === this.scrollLeft) return;
		this.left = left;
		this.listeners.scroll?.({});
	}
	scrollTo({ left }) { this.scrollLeft = left; }
	appendChild(child) { this.insertBefore(child); }
	insertBefore(child, next) {
		child.remove();
		this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, child);
		child.parent = this;
	}
	replaceChildren() {
		for (const child of this.children) child.parent = null;
		this.children = [];
	}
	remove() {
		const index = this.parent ? this.parent.children.indexOf(this) : -1;
		if (index >= 0) this.parent.children.splice(index, 1);
		this.parent = null;
	}
	contains(other) {
		for (let element = other; element; element = element.parent) if (element === this) return true;
		return false;
	}
	closest(selector) {
		for (let element = this; element; element = element.parent) if ("." + element.className === selector) return element;
		return null;
	}
	focus() { document.activeElement = this; }
	setAttribute(key, value) {
		this.attributes[key] = String(value);
		if (key === "data-item") this.dataset.item = value;
	}
	getAttribute(key) { return this.attributes[key]; }
	removeAttribute(key) { delete this.attributes[key]; }
	getContext() { return { measureText: text => ({ width: text.length * 7 }) }; }
	getComputedTextLength() { return this.textContent.length * 7; }
	getBoundingClientRect() { return { ...bounds, right: bounds.width, bottom: bounds.height }; }
	querySelectorAll() { return []; }
	addEventListener(name, callback) { this.listeners[name] = callback; }
	removeEventListener(name) { delete this.listeners[name]; }
	setPointerCapture() {}
}

const document = {
	documentElement: new Element("html"),
	body: new Element("body"),
	createElement: tag => new Element(tag),
	createElementNS: (_, tag) => new Element(tag),
	querySelector: () => new Element()
};
document.activeElement = document.body;
const messages = [];
const metrics = { "--row": "27px", "--font-size": "13px" };
const context = vm.createContext({
	document, setTimeout, clearTimeout, setInterval, clearInterval, performance,
	addEventListener() {}, postMessage: message => messages.push(message),
	cancelAnimationFrame: clearTimeout, requestAnimationFrame: handler => setTimeout(handler, 5),
	getComputedStyle: () => ({ fontFamily: "sans-serif", getPropertyValue: name => metrics[name] || "" })
});
// The tests call resized() where the page hears from its observers.
context.ResizeObserver = context.MutationObserver = class { observe() {} disconnect() {} };
context.window = context;
for (const file of ["lib/d3.min.js", "analysis.js", "viewport.js", "graphlayouts.js", "graphview.js", "navigation.js", "app.js"]) {
	loadScript(context, "content/" + file);
}
const app = context.CitationGraphPage.app;
const bridge = new context.CGPageBridge();
app.el = { stage: new Element("main"), toolbar: new Element("header"), sidebar: new Element("aside") };
let saves = 0;
for (const method of ["renderSidebar", "renderStatus", "paintList", "loadIcons", "hideTip", "setZoom"]) app[method] = () => {};
app.save = () => saves++;
const calls = method => messages.filter(message => message.method === method);
const selectRows = ids => bridge.handleCommand(app, { cg: "librarySelection", ids });
const press = (key, more = {}) => app.key({ key, target: {}, preventDefault() {}, ...more });
const frames = () => wait(30);

// Sixteen years as in the sample collection, seven groups, at most five papers a year.
const sample = { 1995: 1, 2003: 1, 2006: 1, 2013: 2, 2014: 1, 2015: 1, 2016: 1, 2017: 1, 2018: 1, 2019: 4, 2020: 5, 2021: 3, 2022: 3, 2023: 5, 2024: 1, 2025: 1 };
function collection(years, groupCount = 7) {
	const nodes = [];
	for (const [year, count] of Object.entries(years)) {
		for (let i = 0; i < count; i++) {
			const id = String(nodes.length + 1);
			nodes.push({ id, key: "KEY" + id, title: "Paper " + id, first_author: "Author " + id, authors: ["Author " + id],
				group: "G" + nodes.length % groupCount, year: Number(year) || null, resolved: true, type: "journalArticle" });
		}
	}
	return { groups: Array.from({ length: groupCount }, (_, i) => "G" + i), nodes, relations: { citation: [{ s: "1", t: "2" }, { s: "2", t: nodes.at(-1).id }] } };
}
function open(data, { width, height, selected = [], embedded = true }) {
	Object.assign(bounds, { width, height });
	app.view?.unmount();
	app.view = null;
	app.views = {};
	app.settings = embedded ? { embedded: true } : {};
	app.state = app.restoreState({ view: "timeline", timeline: { transform: [900, 450, 1.3] } });
	app.pendingLibrarySelection = embedded ? selected : null;
	app.setData(structuredClone(data), { first: true });
	return app.view;
}
const camera = () => JSON.stringify(app.state.timeline.transform);
const drawn = view => view.gNodes.children.map(node => node.dataset.item);
const inPane = (view, id) => {
	const item = app.byID.get(id), left = view.panel.scroller.scrollLeft;
	return item.x - 14 >= left && item.x + item._labelWidth <= left + bounds.width;
};

{
	// Beside the list the pane is tall: lanes. Below it, at the same width, packed rows.
	const data = collection(sample);
	let view = open(data, { width: 594, height: 700 });
	const { panel } = view;
	assert.ok(panel && view.viewport === panel.camera, "the pane has no free camera");
	assert.equal(view.svg.attributes["data-arrangement"], "lanes");
	assert.equal(panel.plan.lanes.length, 7);
	assert.equal(panel.axis.children.filter(child => child.className === "tl-lane").length, 7, "a heading per lane");
	assert.deepEqual(panel.axis.children.filter(child => child.className === "tl-year").map(year => year.children[0].textContent), Object.keys(sample));
	assert.equal(panel.axis.children.filter(child => child.className === "tl-gap").length, 3, "gaps between distant years as in the tab");
	assert.equal(view.svg.parent.parent, panel.scroller, "the drawing scrolls inside the pane");
	assert.ok(app.nodes.every(item => item._r <= 8 && item.y + item._r + 5.5 <= 700), "dots and their rings fit Zotero's rows");
	assert.match(view.metrics.font, /^400 13px/, "labels are measured at Zotero's text size");
	assert.equal(calls("libraryReady").at(-1).args[0], "timeline");

	view = open(data, { width: 594, height: 166 });
	assert.equal(view.svg.attributes["data-arrangement"], "packed");
	assert.equal(view.panel.plan.rows, 5, "the axis takes one row of the pane");
	assert.equal(view.panel.axis.children.filter(child => child.className === "tl-lane").length, 0);
	assert.equal(view.gLanes.children.length, 0);
	assert.ok(view.panel.plan.width > 594, "more years than fit: the pane scrolls");
	assert.ok(app.nodes.every(item => item.y + 13.5 <= 162), "no row below the pane");

	// Lines would cross the labels of every row. Only a selected or hovered paper shows its own.
	assert.equal(view.gLinks.children.length, 0, "no lines without a selection");
	selectRows(["2"]);
	assert.deepEqual(view.gLinks.children.map(line => line.attributes.class), ["link citation in", "link citation out"]);
	assert.ok(!app.byID.get("32")._g, "a line may lead to a paper outside the drawn columns");
	selectRows([]);
	view.setHover(app.byID.get("1"));
	assert.deepEqual(view.gLinks.children.map(line => line.attributes.class), ["link citation out"], "the paper under the pointer");
	view.setHover(null);
	assert.equal(view.gLinks.children.length, 0);

	// Density and text size reach the page through its root element.
	metrics["--row"] = "22px";
	view.resized();
	assert.equal(view.panel.plan.rows, 6, "compact rows");
	assert.ok(app.nodes.every(item => item._r <= 5.5));
	metrics["--row"] = "27px";
	metrics["--font-size"] = "16px";
	view.resized();
	assert.match(view.metrics.font, /^400 16px/);
	metrics["--font-size"] = "13px";
	view.resized();
	console.log("ok - lanes in a tall pane, packed rows in a low one, at Zotero's row height and text size");
}

{
	// The saved camera belongs to the Timeline of a tab. The pane neither reads nor writes it.
	const data = collection(sample);
	const view = open(data, { width: 594, height: 166 }), panel = view.panel, before = camera();
	const layouts = view.layouts, edits = app.edit, end = panel.plan.width - 594;
	assert.equal(panel.scroller.scrollLeft, 0, "a saved pan of 900 pixels does not move the pane");
	saves = 0;

	press("End");
	assert.equal(panel.scroller.scrollLeft, end, "End shows the last year");
	press("PageDown");
	assert.equal(panel.scroller.scrollLeft, end, "nothing beyond the last column");
	press("PageUp");
	assert.equal(panel.scroller.scrollLeft, end - 594, "a page is one pane wide");
	press("Home");
	press("PageUp");
	assert.equal(panel.scroller.scrollLeft, 0, "nothing before the first column");

	// A wheel has no vertical target, so it moves through the years. It never zooms.
	let prevented = 0;
	const wheel = event => panel.scroller.listeners.wheel({ deltaX: 0, deltaY: 0, deltaMode: 0, preventDefault() { prevented++; }, ...event });
	wheel({ deltaY: 120 });
	assert.equal(panel.scroller.scrollLeft, 120);
	wheel({ deltaY: 3, deltaMode: 1 });
	assert.equal(panel.scroller.scrollLeft, 240, "a mouse wheel reports lines");
	wheel({ deltaY: -100000 });
	assert.equal(panel.scroller.scrollLeft, 0);
	wheel({ deltaX: 50, deltaY: 4 });
	assert.equal(prevented, 3, "a sideways gesture scrolls natively");
	wheel({ deltaY: 300, ctrlKey: true });
	assert.deepEqual([prevented, panel.scroller.scrollLeft], [4, 0], "no wheel zoom");
	view.zoom(1.25);
	view.fit(true);
	assert.deepEqual({ ...view.viewport.t }, { x: 0, y: 0, k: 1 });

	// Rows selected in Zotero's list: no new arrangement, no echo, no save.
	for (let i = 0; i < 100; i++) selectRows([String(i % 32 + 1)]);
	selectRows(["1", "3", "999"]);
	assert.deepEqual([...app.selected], ["1", "3"]);
	assert.equal(view.layouts, layouts, "selecting in the list arranges nothing");
	assert.deepEqual([calls("select").length, saves], [0, 0]);

	// Resizing, leaving and closing leave the tab's camera as it was saved.
	press("End");
	Object.assign(bounds, { width: 700, height: 240 });
	view.resized();
	app.frameLibraryView();
	assert.equal(app.state.libraryFrames?.timeline, undefined, "the pane's size is not the frame of the tab's camera");
	app.flush();
	assert.equal(app.edit, edits, "closing has no camera to save");
	app.setView("graph");
	app.setView("timeline");
	const returned = app.view.panel;
	assert.ok(returned !== panel && returned.scroller.scrollLeft > 0, "coming back from Graph");
	assert.equal(returned.scroller.scrollLeft, returned.plan.width - 700, "the Timeline is where it was left, at its end");
	app.view.unmount();
	assert.equal(camera(), before);

	// The tab still has its free camera, at the saved position.
	const tab = open(data, { width: 1100, height: 750, embedded: false });
	assert.equal(tab.panel, null);
	assert.ok(tab.viewport instanceof context.CGViewport);
	assert.deepEqual({ ...tab.viewport.t }, { x: 900, y: 450, k: 1.3 });
	assert.equal(tab.gNodes.children.length, 32, "and draws every paper");

	// Zoom to Fit in a tab shows every lane while the labels stay legible at that size.
	// A Timeline that is much longer than the tab starts at the top at full size.
	const box = tab.bounds(), wide = box.x1 - box.x0, high = box.y1 - box.y0;
	const fitted = (width, height) => {
		Object.assign(bounds, { width, height });
		tab.fit(false);
		return { ...tab.viewport.t };
	};
	assert.deepEqual(fitted(wide + 200, high + 100), { x: 100, y: 0, k: 1 }, "room for all of it");
	const low = Math.round(high * 0.9), some = fitted(wide + 200, low);
	assert.equal(some.k, (low - 8) / high, "a little too low: every lane, a little smaller");
	assert.ok(some.y === 0 && some.k * box.y1 <= low - 8 + 1e-9 && some.k < 0.9, "the last lane ends above the edge");
	assert.equal(fitted(wide + 200, Math.ceil(high * 0.7) + 8).k, Math.ceil(high * 0.7) / high, "down to 70%");
	assert.deepEqual(fitted(wide + 200, Math.round(high * 0.5)), { x: 100, y: 0, k: 1 }, "far too low: full size from the top");
	const narrow = fitted(Math.round(wide * 0.8), high + 100);
	assert.ok(Math.abs(narrow.k - Math.round(wide * 0.8) / wide) < 1e-9 && narrow.x === 0, "a narrow tab still fits the years");
	console.log("ok - Home, End, pages and the wheel stay within the years, and the tab keeps its camera");
}

{
	// A selection from the list comes into view after it rests, by the shortest way.
	const data = collection(sample);
	const view = open(data, { width: 594, height: 166 }), panel = view.panel;
	const last = String(data.nodes.length), middle = "17";
	document.activeElement = document.body;
	selectRows([last]);
	assert.equal(panel.scroller.scrollLeft, 0, "not while the selection may still move");
	selectRows([middle]);
	selectRows([last]);
	selectRows([middle]);
	await wait(260);
	assert.ok(inPane(view, middle), "the paper the selection stopped at");
	const span = app.byID.get(middle)._span, column = span.x + app.byID.get(middle)._column * span.columnWidth;
	assert.equal(panel.scroller.scrollLeft, column + span.columnWidth - 594, "its column ends at the right edge");
	assert.equal(document.activeElement, document.body, "the focus stays where it was");
	const at = panel.scroller.scrollLeft;
	selectRows(["16"]);
	await wait(260);
	assert.ok(inPane(view, "16"));
	assert.equal(panel.scroller.scrollLeft, at, "a paper in view moves nothing");
	selectRows(["1"]);
	await wait(260);
	assert.equal(panel.scroller.scrollLeft, 0, "back at the first year, its column at the left edge");

	// The lines of a selected paper. An arrow in the rows has a head of its own and stops before
	// the ring of a selected paper, or a little before the dot of another one.
	selectRows(["2"]);
	await wait(260);
	const arriving = view.links.find(link => link.t === "2"), leaving = view.links.find(link => link.s === "2");
	const end = link => Number(link._p.attributes.d.split(" L").at(-1).split(",")[0]);
	for (const link of [arriving, leaving]) assert.equal(link._p.attributes["marker-end"], "url(#arrow-row)");
	assert.deepEqual([arriving._p.attributes.class, leaving._p.attributes.class], ["link citation in", "link citation out"]);
	assert.equal(end(arriving), arriving.target.x - (arriving.target._r + (5.5 + 4.6)), "before the ring");
	assert.equal(end(leaving), leaving.target.x - (leaving.target._r + 5), "before the dot");
	// The first corner of a line lies in the gap under its paper.
	const level = link => Number(link._p.attributes.d.match(/Q-?[\d.]+,(-?[\d.]+)/)[1]) - link.source.y - panel.size.row / 2;
	assert.deepEqual([level(arriving), level(leaving)], [-panel.plan.lane / 2, panel.plan.lane / 2], "each colour has a lane of its own in a gap");
	selectRows(["1"]);
	await wait(260);

	// A new size keeps the year at the left edge. At the end, the last year stays.
	panel.scrollTo(app.byID.get(middle)._span.x + 30);
	const year = panel.place().year;
	Object.assign(bounds, { width: 420, height: 300 });
	view.resized();
	assert.equal(panel.place().year, year, "the same year after the pane changed size");
	press("End");
	Object.assign(bounds, { width: 380, height: 139 });
	view.resized();
	assert.equal(panel.scroller.scrollLeft, panel.plan.width - 380, "still at the end");
	press("Home");
	Object.assign(bounds, { width: 594, height: 166 });
	view.resized();
	assert.equal(panel.scroller.scrollLeft, 0, "still at the start");

	// Opening the Timeline shows the paper that is selected in the list.
	const opened = open(data, { width: 594, height: 166, selected: [last] });
	assert.ok(inPane(opened, last));
	assert.equal(opened.panel.scroller.scrollLeft, opened.panel.plan.width - 594);
	console.log("ok - a rested selection scrolls into view, and a new size keeps the year");
}

{
	// Arrow keys walk the columns. Every paper can be reached without a pointer.
	const data = collection(sample);
	const view = open(data, { width: 594, height: 166 }), panel = view.panel;
	document.activeElement = view.svg;
	const reached = new Set();
	press("ArrowDown");
	assert.deepEqual([...app.selected], [panel.plan.columns[0].papers[0].id], "the first paper in view");
	for (const column of panel.plan.columns) {
		for (const item of column.papers) {
			reached.add([...app.selected][0]);
			assert.equal([...app.selected][0], item.id);
			press("ArrowDown");
		}
		press("ArrowDown");
		assert.equal([...app.selected][0], column.papers.at(-1).id, "the last row is the end of a column");
		for (let row = column.papers.length; row > 1; row--) press("ArrowUp");
		press("ArrowRight");
	}
	assert.equal(reached.size, 32);
	await frames();
	assert.ok(inPane(view, [...app.selected][0]), "the pane follows the keyboard");
	press("ArrowLeft", { shiftKey: true });
	assert.equal(app.selected.size, 2, "Shift extends the selection");
	document.activeElement = app.el.toolbar;
	press("Home");
	assert.ok(panel.scroller.scrollLeft > 0, "keys of another control are not the Timeline's");
	console.log("ok - the arrow keys reach every paper");
}

{
	// 3,000 papers in a large pane: only the columns in and around it have elements.
	const years = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [1985 + i, 75]));
	const data = collection(years, 12);
	let best = Infinity, view;
	for (let run = 0; run < 3; run++) {
		const start = performance.now();
		view = open(data, { width: 1400, height: 800 });
		best = Math.min(best, performance.now() - start);
	}
	const panel = view.panel;
	assert.equal(panel.plan.mode, "packed");
	assert.ok(best < 300, `first layout of 3,000 papers in ${best.toFixed(1)} ms`);
	const visible = () => app.nodes.filter(item => item.x >= panel.scroller.scrollLeft && item.x <= panel.scroller.scrollLeft + 1400);
	const first = drawn(view);
	assert.ok(first.length < 1200 && first.length >= visible().length, `${first.length} of 3,000 papers drawn`);
	assert.ok(visible().every(item => item._g), "every paper in the pane is drawn");

	// Scrolling a short way reuses the drawing. Further on, other papers take its place.
	const layouts = view.layouts, seen = new Set(first);
	panel.scroller.scrollLeft = 200;
	await frames();
	assert.deepEqual(drawn(view), first);
	for (let left = 700; left < panel.plan.width; left += 700) {
		panel.scroller.scrollLeft = left;
		await frames();
		assert.ok(visible().every(item => item._g), "drawn at " + left);
		assert.ok(view.gNodes.children.length < 1200);
		for (const id of drawn(view)) seen.add(id);
	}
	assert.equal(seen.size, 3000, "scrolling reaches every paper");
	assert.equal(app.nodes.filter(item => item._g).length, view.gNodes.children.length, "papers that left the pane have no element");
	assert.equal(view.gLinks.children.length, 0, "and nothing is selected, so there are no lines");
	selectRows(["1500"]);
	await wait(260);
	assert.ok(inPane(view, "1500") && app.byID.get("1500")._g);
	assert.equal(view.layouts, layouts, "scrolling and selecting arrange nothing");
	console.log(`ok - 3,000 papers: first layout in ${best.toFixed(1)} ms with ${first.length} papers drawn`);
}

{
	// In a small pane a full year is a count. Its list selects papers, also by keyboard.
	const data = collection({ 2019: 2, 2020: 40, 2021: 3, none: 30 }, 4);
	const view = open(data, { width: 320, height: 166 }), panel = view.panel;
	assert.deepEqual(Array.from(panel.plan.spans, span => [span.label, span.collapsed]), [["2019", false], ["2020", true], ["2021", false], ["No year", true]]);
	const [busy, loose] = [...panel.chips.values()];
	assert.deepEqual([busy.children[0].textContent, loose.children[0].textContent], ["40", "30"]);
	assert.deepEqual([busy.tabIndex, loose.tabIndex], [0, -1], "the counts are one stop for the Tab key");
	assert.equal(view.gNodes.children.length, 5, "papers of a counted year have no dot");
	assert.equal(busy.attributes["aria-label"], "2020: 40 papers");

	// The arrow keys stop at a count on their way through the years.
	document.activeElement = view.svg;
	press("ArrowRight");
	assert.deepEqual([...app.selected], ["1"]);
	press("ArrowRight");
	assert.equal(document.activeElement, busy, "the count takes the focus");
	assert.deepEqual([...app.selected], ["1"], "and leaves the selection");
	busy.listeners.click();
	const list = panel.list;
	assert.ok(list && busy.attributes["aria-expanded"] === "true");
	assert.equal(document.activeElement, list.root);
	assert.equal(list.root.attributes["aria-label"], "2020: 40 papers");
	assert.ok(list.rows.children.length > 0 && list.rows.children.length < 40, "only the rows in view exist");
	const key = name => list.key({ key: name, preventDefault() {}, stopPropagation() {} });
	key("ArrowDown");
	const top = list.papers[0].id;
	assert.deepEqual([...app.selected], [top], "the first row selects its paper");
	assert.deepEqual([...calls("select").at(-1).args[0]], [top], "in Zotero's list too");
	assert.ok(busy.classes.has("selected"), "the count shows that it holds the selection");
	assert.equal(busy.attributes["aria-label"], "2020: 40 papers, 1 selected");
	assert.equal(list.rows.children[0].attributes["aria-selected"], "true");
	key("End");
	assert.deepEqual([...app.selected], [list.papers.at(-1).id]);
	assert.equal(list.rows.children.at(-1).attributes["aria-posinset"], "40");
	assert.equal(new Set(list.papers).size, 40, "every paper of the year is in its list");

	// Zotero's list follows the selection and can take the focus with it. Focus
	// that leaves the page keeps the list. Focus on another part of the page, or a
	// selection outside the year, closes it.
	list.blurred({ relatedTarget: null });
	list.blurred({ relatedTarget: busy });
	list.blurred({ relatedTarget: list.rows.children[0] });
	assert.equal(panel.list, list, "leaving the page, the count or a row keeps the list");
	key("Escape");
	assert.equal(panel.list, null);
	assert.deepEqual([document.activeElement, busy.attributes["aria-expanded"]], [busy, "false"], "Escape returns to the count");

	// From the count, the walk goes on to the next year and to the papers without one.
	press("ArrowRight");
	assert.equal(document.activeElement, view.svg);
	assert.equal(app.byID.get([...app.selected][0]).year, 2021);
	press("ArrowRight");
	assert.equal(document.activeElement, loose);
	assert.deepEqual([busy.tabIndex, loose.tabIndex], [0, -1]);
	loose.listeners.click();
	assert.equal(panel.list.papers.length, 30);
	panel.scroller.scrollLeft = 0;
	assert.equal(panel.list, null, "scrolling the years closes the list");

	// A selection from Zotero's list inside a counted year brings the count into view.
	selectRows([String(data.nodes.length)]);
	assert.ok(loose.classes.has("selected") && !busy.classes.has("selected"));
	await wait(260);
	const span = panel.plan.spans.at(-1);
	assert.ok(span.x >= panel.scroller.scrollLeft && span.x + span.width <= panel.scroller.scrollLeft + 320);
	view.unmount();
	console.log("ok - a counted year lists its papers and shows the selection");
}

{
	// Nothing to show: the notice, no axis and nothing to scroll.
	const view = open({ groups: [], nodes: [], relations: {} }, { width: 320, height: 166 });
	assert.equal(view.panel.plan.mode, "empty");
	assert.ok(view.panel.scroller.classes.has("empty") && !view.notice.hidden);
	assert.equal(view.panel.axis.children.length, 0);
	press("End");
	assert.equal(view.panel.scroller.scrollLeft, 0);
	const one = open(collection({ 2021: 1 }, 1), { width: 640, height: 166 });
	assert.deepEqual([one.panel.plan.width, one.gNodes.children.length], [640, 1]);
	assert.equal(app.nodes[0]._g._body.attributes.r, "4.75", "one paper is not stretched to the pane");
	one.unmount();
	console.log("ok - an empty result and a single paper");
}
