#!/usr/bin/env node
// Exercise the real page commands, layouts and SVG drawing without a Zotero window.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

class Element {
	children = [];
	dataset = {};
	attributes = {};
	listeners = {};
	style = { setProperty() {}, removeProperty() {} };
	classes = new Set();
	classList = {
		toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
		add: name => this.classes.add(name),
		remove: name => this.classes.delete(name)
	};

	animations = [];
	// The library Timeline scrolls its years in an element of the pane's size.
	scrollLeft = 0;

	constructor(tag) { this.tag = tag; }
	get clientWidth() { return this.getBoundingClientRect().width; }
	get clientHeight() { return this.getBoundingClientRect().height; }
	scrollTo({ left }) { this.scrollLeft = left; }
	get firstChild() { return this.children[0]; }
	append(child) { this.appendChild(child); }
	removeAttribute(key) { delete this.attributes[key]; }
	appendChild(child) { this.insertBefore(child); }
	insertBefore(child, next) {
		child.remove();
		this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, child);
		child.parent = this;
	}
	cloneNode() { return new Element(this.tag); }
	replaceChildren() { this.children = []; }
	remove() {
		const index = this.parent ? this.parent.children.indexOf(this) : -1;
		if (index >= 0) this.parent.children.splice(index, 1);
		this.parent = null;
	}
	// Record each fade, so a test can finish it without waiting for a frame.
	animate(keyframes) {
		const animation = { keyframes };
		this.animations.push(animation);
		return animation;
	}
	setAttribute(key, value) {
		this.attributes[key] = String(value);
		if (key === "data-item") this.dataset.item = value;
	}
	getAttribute(key) { return this.attributes[key]; }
	getComputedTextLength() { return this.textContent.length * 7; }
	getContext() { return { measureText: text => ({ width: text.length * 7 }) }; }
	getBoundingClientRect() { return { left: 0, top: 0, width: 1100, height: 750 }; }
	querySelectorAll() { return []; }
	addEventListener(name, callback) { this.listeners[name] = callback; }
	removeEventListener(name) { delete this.listeners[name]; }
	setPointerCapture() {}
}

const document = {
	documentElement: new Element("html"),
	createElement: tag => new Element(tag),
	createElementNS: (_, tag) => new Element(tag),
	querySelector: () => new Element()
};
let receiveReply;
const context = vm.createContext({
	document, setTimeout, clearTimeout, setInterval, clearInterval, performance,
	addEventListener(name, listener) { if (name === "message") receiveReply = listener; },
	postMessage() {}, cancelAnimationFrame: clearTimeout, requestAnimationFrame: handler => setTimeout(handler, 15),
	getComputedStyle: () => ({ fontFamily: "sans-serif", getPropertyValue: () => "" })
});
// The library Timeline watches the size of its pane and Zotero's density.
context.ResizeObserver = context.MutationObserver = class { observe() {} disconnect() {} };
context.window = context;
for (const file of ["lib/d3.min.js", "analysis.js", "viewport.js", "graphlayouts.js", "graphview.js", "navigation.js", "app.js"]) {
	loadScript(context, "content/" + file);
}
const app = context.CitationGraphPage.app;
app.el = { stage: new Element("main"), toolbar: new Element("header"), sidebar: new Element("aside") };
for (const method of ["renderSidebar", "renderStatus", "paintList", "loadIcons", "hideTip", "setZoom", "save"]) {
	app[method] = () => {};
}

function paper(id, group) {
	return {
		id: String(id), key: `KEY${id}`, title: `Paper ${id}`, first_author: `Author ${id}`,
		group, year: id === 6 ? null : 2000 + id, resolved: true,
		type: id === 6 ? null : id % 2 ? "conferencePaper" : "book"
	};
}
const data = {
	groups: ["A", "B", "C"],
	nodes: ["A", "A", "A", "B", "B", "C"].map((group, i) => paper(i + 1, group)),
	relations: {
		citation: [{ s: "1", t: "2" }, { s: "2", t: "3" }, { s: "2", t: "4" }],
		coauthor: [{ s: "2", t: "5" }]
	}
};

// A pre-upgrade collection already has hand-placed papers and a custom zoom.
const positions = Object.fromEntries(data.nodes.map((n, i) => [n.key, [i * 60, i * 15]]));
app.state = app.merge(app.defaults(), { graph: { positions: structuredClone(positions), transform: [245, 270, 1.25] } });
let sidebarRenders = 0;
app.renderSidebar = () => sidebarRenders++;
app.setData(structuredClone(data), { first: true });
assert.equal(sidebarRenders, 1, "initial load builds one list");
const graph = app.view;
const node = id => app.byID.get(String(id));
const zoom = () => ({ ...graph.viewport.t });
const forceZoom = zoom();
assert.equal(app.state.graph.layout, "force");
assert.deepEqual(forceZoom, { x: 245, y: 270, k: 1.25 });
{
	const measure = graph.metrics.measureText;
	let calls = 0;
	graph.metrics.measureText = text => { calls++; return measure(text); };
	graph.restyle();
	assert.equal(calls, 0, "metadata refresh reuses measured names");
	graph.metrics.measureText = measure;
}
assert.equal(graph.icons.size, 2, "one SVG image per type");
assert.equal(node(6)._g._label.children.length, 2, "items without a type keep a plain label");
app.icons.set("book", { light: "light-book", dark: "dark-book" });
graph.refreshIcons();
assert.equal(graph.icons.get("book").getAttribute("href"), "light-book");
app.iconTheme = { matches: true };
graph.refreshIcons();
assert.equal(graph.icons.get("book").getAttribute("href"), "dark-book");
assert.deepEqual(zoom(), forceZoom);
for (const where of ["left", "right", "above", "below"]) {
	const n = node(2);
	graph.labels.placeLabel(n, where, graph._z, app.selected.has(n.id));
	const [main, , icon] = n._g._label.children;
	assert.equal(icon.getAttribute("href"), "#" + graph.icons.get("book").getAttribute("id"));
	assert.equal(+main.getAttribute("x") - Number(icon.getAttribute("x")), 18);
	assert.equal(n._labelWidth, n._label.length * 7 + 18);
}

// Zoom opens up the preferred space below the dot. The visible title
// should stay above it, including after leaving and re-entering the view.
{
	const paper = { ...node(2), x: 200, y: 120, _r: 8, _subtitle: "A selected paper with a second line" };
	const neighbour = { x: 200, y: 145, _r: 7 };
	const options = { selected: new Set(), stableSides: true };
	const screen = { x: 0, y: 0, k: 1, scale: 1, width: 800, height: 600 };
	const place = changes => graph.labels.arrange([paper], [paper, neighbour], { ...screen, ...changes }, options);
	place();
	assert.equal(paper._where, "above", "a neighbouring dot occupies the space below");
	place({ k: 2 });
	assert.equal(paper._where, "above", "extra space should not move the label");
	options.moving = true;
	place({ y: -300 });
	assert.ok(paper._g.classes.has("nolabel"));
	place({ k: 2 });
	assert.ok(!paper._g.classes.has("nolabel"), "returning labels appear during zoom");
	assert.equal(paper._where, "above");
	options.moving = false;
	place({ k: 2, y: -230 });
	assert.equal(paper._where, "below", "avoid clipping at the top after zoom settles");

	options.selected.add(paper.id);
	place({ k: 2 });
	const title = paper._g._label.children[1];
	assert.equal(title.textContent, paper._subtitle);
	options.moving = true;
	place({ k: 2, y: 340 });
	assert.equal(title.textContent, paper._subtitle, "keep a selected title through a gesture");
	assert.equal(paper._where, "below");
	options.moving = false;
	place({ k: 2, y: 340 });
	assert.equal(paper._where, "above", "move both lines together when the camera settles");
}

// Keep the paper name legible in a narrow viewport. The full title can
// return as soon as the user zooms in or widens the view.
{
	const paper = node(1);
	const subtitle = paper._g._label.children[1];
	const original = paper._subtitle;
	paper._subtitle = "A long paper title that cannot fit in a narrow view";
	app.selected.add(paper.id);
	graph.svg.getBoundingClientRect = () => ({ width: 320, height: 350 });
	graph.thin();
	assert.equal(subtitle.textContent, "");
	graph.dress(paper);
	assert.equal(subtitle.textContent, "", "a refresh must not paint the omitted title over a neighbour");
	assert.ok(!paper._g.classes.has("nolabel"));
	delete graph.svg.getBoundingClientRect;
	graph.thin();
	assert.equal(subtitle.textContent, paper._subtitle);
	paper._subtitle = original;
	app.selected.clear();
}

// In the shared graph the title of the selected paper sits above its dot.
// The line below the neighbour must leave room for both text outlines.
{
	const paper = { ...node(2), x: 129, y: 456, _r: 4, _labelWidth: 68, _subtitle: "Paraphrase type identification for…" };
	const neighbour = { ...node(1), x: 137, y: 392, _r: 6.5, _labelWidth: 90 };
	paper._g._labelSide = "above";
	neighbour._g._labelSide = "below";
	const screen = { x: 0, y: 0, k: 1, scale: 1, width: 617, height: 764 };
	const options = { selected: new Set([paper.id]), stableSides: true };
	graph.labels.arrange([paper, neighbour], [paper, neighbour], screen, options);
	assert.equal(paper._where, "above");
	assert.equal(paper._g._label.children[1].textContent, paper._subtitle);
	assert.ok(!neighbour._g.classes.has("nolabel"));
	assert.equal(neighbour._where, "above", "give the captions room instead of stacking their outlines");
}

// At 13% in a short pane a faded dot can occupy the top edge of the
// selected caption. There is room to keep the caption just below that dot.
{
	const paper = { ...node(2), x: 216, y: 102, _r: 4, _labelWidth: 87, _subtitle: "" };
	const screen = { x: 0, y: 0, k: 1, scale: .5, width: 483, height: 137 };
	const dots = [paper, { x: 207, y: 93, _r: 9 }, { x: 239, y: 108, _r: 4 }];
	const options = { selected: new Set([paper.id]) };
	graph.labels.arrange([paper], dots, screen, options);
	const label = paper._g._label;
	assert.ok(!paper._g.classes.has("nolabel"));
	assert.equal(paper._where, "below");
	const labelTop = () => {
		const baseline = Number(label.getAttribute("transform").match(/translate\(0,([^)]+)\)/)[1]);
		// In the pane the 12px font and outline extend 16px above the baseline.
		return paper.y + baseline * screen.scale - 16;
	};
	assert.ok(labelTop() > 110, "selected caption clears the dot");
	graph.labels.arrange([paper], [paper], screen, options);
	assert.ok(labelTop() < 110, "normal spacing returns when the dot is gone");
}

// A tab opened in the background has no size yet. Its labels wait for
// one instead of all counting as clipped by the edge of the window.
{
	const hidden = () => graph.nodes.filter(n => n._g.classes.has("nolabel")).length;
	const before = hidden();
	assert.ok(before < graph.nodes.length);
	graph.svg.getBoundingClientRect = () => ({ width: 0, height: 0 });
	graph.thin();
	assert.equal(hidden(), before);
	delete graph.svg.getBoundingClientRect;
}

function guides(tag) {
	return graph.guides.children.filter(child => child.tag === tag);
}
function drag(paper) {
	const events = paper._g.listeners;
	events.pointerdown({ button: 0, pointerId: 1, clientX: 20, clientY: 20 });
	events.pointermove({ clientX: 70, clientY: 45 });
	events.pointerup({});
}
function checkDrawing() {
	graph.thin();
	assert.equal(graph.gNodes.children.length, graph.nodes.length);
	assert.equal(graph.gLinks.children.length, graph.links.length);
	for (const n of graph.nodes) {
		assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), `valid coordinates for ${n.key}`);
		assert.doesNotMatch(n._g._label.getAttribute("transform"), /NaN|Infinity|undefined/);
		if (!n.type || n._g.classes.has("nolabel")) continue;
		const [main, , icon] = n._g._label.children;
		assert.ok(Number.isFinite(Number(icon.getAttribute("x"))));
		assert.equal(Number(main.getAttribute("x")) - Number(icon.getAttribute("x")), 18);
	}
	for (const link of graph.links) {
		assert.doesNotMatch(link._p.getAttribute("d"), /NaN|Infinity|undefined/);
		assert.equal(link._p.getAttribute("marker-end"), link.kind === "citation" ? "url(#arrow)" : undefined);
	}
}

{
	const links = graph.links;
	graph.links = new Proxy(links, {
		get(target, name) {
			assert.notEqual(name, Symbol.iterator, "dragging one paper must not scan unrelated links");
			return target[name];
		}
	});
	drag(node(1));
	graph.links = links;
}
positions.KEY1 = [40, 20];
assert.deepEqual([...app.state.graph.positions.KEY1], positions.KEY1, "dragging accounts for the current zoom");
await app.command("layout", "neighborhoods");
checkDrawing();
assert.equal(guides("ellipse").length, 3);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
assert.ok(distance(node(1), node(2)) < distance(node(1), node(4)), "collection members are close together");
app.setHidden(["g:A"]);
assert.equal(graph.nodes.length, 3);
assert.equal(guides("ellipse").length, 2, "hidden groups leave no guide behind");
const update = structuredClone(data);
update.nodes[0].group = "B";
app.setData(update);
assert.equal(graph.nodes.length, 4, "moving to a visible collection reveals the paper");
app.setData(structuredClone(data));
app.setHidden(app.groups.map(g => g.key));
checkDrawing();
assert.equal(graph.nodes.length, 0);
assert.equal(guides("ellipse").length, 0);
app.setHidden([]);

await app.command("layout", "wheel");
checkDrawing();
assert.equal(guides("path").length, 3, "one wheel arc per visible group");
{
	const measure = graph.metrics.measureText;
	graph.metrics.measureText = text => ({ width: [...text].length * 12 });
	const text = "分布式研究和原始文献";
	assert.equal(graph.labels.wheelText(text, 60, text.length * 12), "分布式研…");
	assert.equal(graph.labels.wheelText(text, 200, text.length * 12), text);
	graph.metrics.measureText = measure;
}
const beforeDrag = [node(1).x, node(1).y];
drag(node(1));
assert.deepEqual([node(1).x, node(1).y], beforeDrag, "dragging cannot break the wheel");
const radius = Math.hypot(node(1).x, node(1).y);
for (const n of graph.nodes) {
	assert.ok(Math.abs(Math.hypot(n.x, n.y) - radius) < 1e-6);
	assert.match(n._g._label.getAttribute("transform"), /rotate/);
}
for (const link of graph.links) assert.match(link._p.getAttribute("d"), /C/, "a bundled cubic curve");
function controls(link) {
	const cubic = link._p.getAttribute("d").split("C")[1];
	return cubic.trim().split(/[ ,]+/).slice(0, 4);
}
assert.deepEqual(controls(graph.links[0]), controls(graph.links[1]), "links in one group share control points");
assert.notDeepEqual(controls(graph.links[0]), controls(graph.links[2]), "a different group bends the bundle");
graph.viewport.set({ x: 120, y: 180, k: 1.625 });
graph.viewport.moved = true;
const wheelZoom = zoom();
app.setData(structuredClone(data));
assert.deepEqual(zoom(), wheelZoom, "metadata refresh preserves zoom");
await app.command("labels", "title");
checkDrawing();

await app.command("layout", "pathways");
checkDrawing();
assert.ok(node(2).x < node(1).x && node(1).x < node(5).x, "highest degree, direct neighbour, other");
assert.equal(node(1).x, node(3).x, "both directions of a citation count");
graph.viewport.set({ x: 120, y: 180, k: 1.125 });
graph.viewport.moved = true;
const headingY = guides("text")[0].getAttribute("y");
await app.command("layer", "coauthor");
assert.equal(guides("text")[0].getAttribute("y"), headingY, "the heading remains pinned after a layer change");
assert.equal(node(5).x, node(3).x, "enabling a relation updates the neighbours");
app.addLink("2", "6");
assert.equal(app.manualLink("6", "2").id, app.addLink("6", "2"), "manual links are undirected");
app.removeLink("6", "2");
assert.equal(app.links.manual.length, 0, "Graph can remove manual links without the old Desk");
app.addLink("2", "6");
assert.equal(node(6).x, node(3).x, "hand-drawn links count as connections");
app.select(["6"]);
assert.ok(node(2).x < node(6).x, "ordinary selection leaves the focal paper in place");
await app.command("layout", "pathways");
assert.equal(app.state.graph.anchor, "KEY6");
assert.ok(node(6).x < node(2).x && node(2).x < node(1).x, "use the selected paper as the focal paper");
app.setHidden(["g:C"]);
assert.ok(node(2).x < node(1).x, "fall back to a visible paper");
assert.ok(!node(2)._g.classes.has("dim"), "the hidden selection does not dim every visible paper");
app.setHidden([]);
assert.ok(node(6).x < node(2).x, "restore a temporarily hidden focal paper");

const restoredSelections = [];
app.paintList = () => restoredSelections.push([...app.selected]);
await app.command("view", "timeline");
const timelineLayouts = graph.layouts;
graph.restyle();
assert.equal(graph.layouts, timelineLayouts, "unchanged label sizes keep the current Timeline rows");
await app.command("view", "graph");
assert.deepEqual(restoredSelections, [["6"], ["6"]], "switching views reveals the active paper in the sidebar");
app.paintList = () => {};
assert.ok(node(6).x < node(2).x);
await app.command("layout", "wheel");
assert.deepEqual(zoom(), wheelZoom, "each layout has independent pan and zoom");
const wheelPosition = node(1)._g.getAttribute("transform");
app.setView("graph", { first: true });
assert.equal(node(1)._g.getAttribute("transform"), wheelPosition, "remounting draws at the restored zoom");
await app.command("layout", "force");
checkDrawing();
assert.deepEqual(zoom(), forceZoom);
assert.equal(graph.guides.children.length, 0);
for (const n of graph.nodes) {
	assert.deepEqual([n.x, n.y], positions[n.key], "restore the original hand-placed coordinates");
	assert.doesNotMatch(n._g._label.getAttribute("transform"), /rotate/);
}

// Unseen papers need a real position when the user returns to the free layout.
await app.command("layout", "wheel");
data.nodes.push(paper(7, "B"));
data.relations.citation.push({ s: "1", t: "7" });
app.setData(structuredClone(data));
await app.command("layout", "force");
assert.ok(Math.abs(distance(node(7), node(1)) - 70) < 1e-6, "place a new paper near its neighbour");

// Stress skewed collections without relying on wall-clock timing.
for (const layout of ["neighborhoods", "wheel", "pathways"]) {
	for (const count of [0, 1, 1500]) {
		const nodes = Array.from({ length: count }, (_, i) => ({
			...paper(i, "A"), g: i < 1000 ? "A" : String(i), local: 0, _r: 5, label: `Label ${i}`
		}));
		const groups = [...new Set(nodes.map(n => n.g))].map(key => ({ key, name: key }));
		context.CGGraphLayouts.arrange(layout, { nodes, links: [], groups, anchor: null, aspect: 0.6 });
		const coordinates = new Set(nodes.map(n => `${n.x},${n.y}`));
		assert.equal(coordinates.size, count, `${layout} assigns each paper its own position`);
		assert.ok(nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y)));
	}
}

// At 1,500 papers the wheel spans 15,000 units. The usual minimum zoom of
// 8% would leave most dots outside a laptop window even after choosing Fit.
await app.command("layout", "wheel");
const large = Array.from({ length: 1500 }, (_, i) => paper(i + 1, i < 1000 ? "A" : String(i)));
app.setData({ ...data, nodes: large, groups: [...new Set(large.map(n => n.group))] });
for (const layout of ["wheel", "neighborhoods", "pathways"]) {
	await app.command("layout", layout);
	graph.fit(false);
	checkDrawing();
	assert.ok(graph.viewport.shows(graph.bounds(), 20), `${layout} fits the complete collection`);
}

// A minimum screen radius can make consecutive papers merge in a dense
// Pathways column. Fit must keep them separate without moving any nodes.
const columns = [...graph.nodes].sort((a, b) => a.x - b.x || a.y - b.y);
const coordinates = columns.map(paper => [paper.x, paper.y]);
for (const zoom of [0.06, 0.217, 1]) {
	graph.viewport.t.k = zoom;
	graph.draw();
	for (let index = 1; index < columns.length; index++) {
		const previous = columns[index - 1], current = columns[index];
		if (previous.x !== current.x) continue;
		assert.ok((current.y - previous.y) * zoom > (previous._r + current._r) * graph._z,
			"neighbouring Pathways dots touch at zoom " + zoom);
	}
	if (zoom === 1) assert.equal(graph._z, 1, "preserve ordinary dot sizes");
	assert.deepEqual(columns.map(paper => [paper.x, paper.y]), coordinates);
}

// Exercise a real D3 simulation and supersede it before its next batch.
const fixtures = (count, year = 2020) => ({
	groups: ["A"], nodes: Array.from({ length: count }, (_, i) => ({
		...paper(i + 1, "A"), authors: ["Kim"], year
	})),
	relations: {
		citation: Array.from({ length: count - 1 }, (_, i) => ({ s: "1", t: String(i + 2) }))
	}
});
const firstForce = count => {
	app.state = app.defaults();
	app.setData(fixtures(count), { first: true });
	assert.ok(graph._layoutJob && !graph.progress.hidden);
	checkDrawing();
};
const until = async (done, message) => {
	const deadline = performance.now() + 10000;
	while (!done() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
	assert.ok(done(), message);
};
const arranged = () => until(() => !graph._layoutJob, "the asynchronous layout must complete");
// Exercise the projected nodes first, then isolate the original renderer
// for its existing full-SVG, drag and cancellation regression tests.
const useDensity = context.CGGraphDensity.large;
app.state = app.defaults();
app.setData(fixtures(350), { first: true });
assert.ok(graph.density && graph.gNodes.children.length > 0 && graph.gNodes.children.length < 350);
assert.equal(graph.nodes.length, 350);
assert.ok(graph.density.current.points.length + graph.density.current.dust.length === 350);
const density = graph.density;
const before = graph.viewport.t;
const first = graph.gLinks.children[0];
assert.ok(first);
graph.viewport.zoomAt(450, 260, 1.25);
assert.equal(density.camera.moving, true);
assert.equal(graph.gLinks.children[0], first, "zoom must not replace the drawn links");
assert.match(graph.world.getAttribute("transform"), /scale\(1\.25\)/);
graph.viewport.set(before);

// A compressed neighbourhood must recede gradually instead of leaving a
// rectangle of full-strength marks from the previously visible screen.
const records = [...density.elements.values()];
density.camera.compress(.75);
assert.ok(records.some(({ element }) => element._opacity > 0 && element._opacity < 1));
assert.ok(records.some(({ element }) => (element._opacity ?? 1) === 1), "prominent papers stay visible");
density.camera.compress(1);
assert.ok(records.every(({ element }) => (element._opacity ?? 1) === 1));

// A pause after zooming out replaces the crowded landmarks. Marks that
// leave fade in a layer of their own, and those that stay keep their element.
await arranged();
const paused = () => until(() => !density.camera.moving, "the detail follows a pause in the gesture");
const landmark = id => density.elements.get(id)?.element;
const hub = landmark("1"), crowded = density.elements.size, arrows = [...graph.gLinks.children];
graph.viewport.zoomAt(450, 260, .5);
await paused();
assert.ok(density.elements.size < crowded);
assert.equal(landmark("1"), hub, "a retained landmark keeps its element");
assert.equal(graph.gNodes.children.length, density.elements.size);
assert.equal(graph.gLinks.children.length, density.camera.paths.size);
const [retiring] = density.camera.fading.keys();
const retired = retiring.children.filter(element => element.attributes.class === "node");
assert.ok(retired.length >= crowded - density.elements.size, "retired marks fade in a copy of the old drawing");
const fadingArrows = arrows.filter(path => path.parent === retiring.firstChild);
assert.equal(fadingArrows.length, arrows.length - arrows.filter(path => path.parent === graph.gLinks).length, "their arrows fade underneath");
assert.ok(fadingArrows.length > 0);
const layers = graph.world.children;
assert.ok(layers.indexOf(retiring) < layers.indexOf(graph.gNodes), "current labels stay above a fading mark");
retiring.animations[0].onfinish();
assert.equal(density.camera.fading.size, 0);
assert.ok(!layers.includes(retiring), "a finished fade leaves nothing behind");
const remaining = new Set(graph.gNodes.children.concat(graph.gLinks.children));
graph.viewport.zoomAt(450, 260, 2);
await paused();
const arrivals = graph.gNodes.children.concat(graph.gLinks.children).filter(element => !remaining.has(element));
assert.ok(arrivals.length);
assert.ok(arrivals.every(element => element.animations[0]?.keyframes[0].opacity === 0), "new marks and arrows fade in");
assert.equal(hub.animations.length, 0, "a mark in view does not flash");

const draggedLandmark = density.elements.values().next().value.point.paper;
const startX = draggedLandmark.x;
drag(draggedLandmark);
assert.ok(Math.abs(draggedLandmark.x - startX - 50 / graph.viewport.t.k) < .001);
assert.equal(graph.pressed, null);

// Tidy Up computes for a moment. Until the new arrangement is ready,
// the dots of the old one stay behind its landmarks.
const backdrop = graph.gLanes.children.length;
assert.ok(backdrop > 0);
graph.relayout();
assert.ok(graph._layoutJob);
assert.equal(graph.gLanes.children.length, backdrop);
await arranged();
assert.equal(graph.gLanes.children.length, backdrop);

// Only a selected paper that is on screen is a focus. One in a hidden
// group must not dim the landmarks and arrows of every other paper.
{
	const regrouped = fixtures(350);
	regrouped.groups.push("B");
	for (const paper of regrouped.nodes.slice(300)) paper.group = "B";
	app.setData(regrouped);
	const marks = () => [...density.elements.values()].map(({ element }) => element);
	const edges = () => [...density.camera.paths.values()].map(edge => edge._p._emphasis);
	app.select(["350"]);
	assert.ok(marks().some(element => element.classes.has("dim")));
	assert.deepEqual(edges(), ["in"], "a focus shows the arrows of the selected paper");
	app.setHidden(["g:B"]);
	assert.ok(marks().length > 1 && !marks().some(element => element.classes.has("dim")), "a hidden selection dims no landmark");
	assert.ok(edges().length > 1 && edges().every(emphasis => !emphasis), "a hidden selection dims no arrow");
	app.el.search = { value: "Paper 29" };
	graph.selection();
	assert.ok(edges().length > 8, "the eight promoted search results do not narrow the arrows to their own");
	app.el.search.value = "";
	app.setHidden([]);
	assert.ok(marks().some(element => element.classes.has("dim")));
	assert.deepEqual(edges(), ["in"], "the selection is a focus again");
	app.select([]);
}
graph.viewport.zoomAt(450, 260, 1.25);
context.CGGraphDensity.large = () => false;
firstForce(299);
assert.equal(density.camera.moving, false, "switching views cancels the queued detail change");
assert.equal(density.camera.frame, null);
assert.equal(density.camera.paths.size, 0);
assert.equal(graph.viewport.min, .08);
assert.equal(graph.viewport.max, 4);
assert.equal(graph.svg.classes.has("dense"), false);
const originalJob = graph._layoutJob;
await app.command("layout", "wheel");
assert.equal(graph._layoutJob, null, "layout change cancels pending D3 work");
assert.ok(graph.progress.hidden);
assert.equal(Object.keys(app.state.graph.positions).length, 0, "a provisional layout cannot overwrite saved positions");
assert.ok(originalJob.remaining > 0);

firstForce(300);
assert.equal(graph.svg.classes.has("dense"), true);
const old = node(1), oldLink = graph.links[0];
await app.command("view", "timeline");
assert.equal(graph._layoutJob, null, "changing view stops a pending force layout");
assert.ok(node(2).y - old.y >= old._r + node(2)._r, "a highly cited paper cannot cover the next row");
assert.equal(new Set(graph.nodes.map(n => n.y)).size, 300, "a single year uses distinct rows");
assert.equal(oldLink._p.parent, graph.gLinks, "only the active SVG retains a link");
app.setData(fixtures(300, null));
assert.equal(graph.gLanes.children.length, 0, "undated items do not leave empty lanes");
assert.equal(graph.gAxis.children.at(-1).textContent, "No year");
checkDrawing();

firstForce(301);
assert.equal(graph.svg.classes.has("dense"), true);
await arranged();
assert.equal(Object.keys(app.state.graph.positions).length, 301);
assert.ok(graph.progress.hidden);
checkDrawing();
const scale = graph.viewport.t.k;
graph.viewport.zoomAt(170, 140, 1.05);
assert.equal(graph._k, scale, "dense zoom reuses the already drawn paths");
graph.thin();
assert.equal(graph._k, graph.viewport.t.k, "settled labels and paths use the final zoom");
let matchCalls = 0;
app.el.search = { value: "Kim" };
const matches = app.matches.bind(app);
app.matches = (...args) => { matchCalls++; return matches(...args); };
graph.selection();
assert.equal(matchCalls, 301, "links reuse the match for each paper");
app.el.search.value = "";
app.matches = matches;

app.select(["2"]);
assert.equal(graph.links[0]._p._emphasis, "in");
assert.equal(graph.links[1]._p._emphasis, "dim");
app.select(["3"]);
assert.equal(graph.links[0]._p._emphasis, "dim", "release the previous citation");
assert.equal(graph.links[1]._p._emphasis, "in");
assert.ok(node(2)._g.classes.has("dim"));
assert.ok(!node(1)._g.classes.has("dim"), "the shared neighbour stays visible");
app.select(["1"], { add: true });
assert.equal(graph.links[0]._p._emphasis, "out");
assert.equal(graph.links[1]._p._emphasis, "in", "multi-selection preserves arrow direction");
app.select([]);
assert.ok(graph.links.every(link => !link._p._emphasis), "clearing selection restores all links");

// The rings shown while the first arrangement is computed are provisional.
// A drag must neither end the computation nor save them as the Constellation.
firstForce(1500);
const provisional = [node(2).x, node(2).y];
drag(node(2));
assert.ok(graph._layoutJob, "a drag does not interrupt the first arrangement");
assert.deepEqual([node(2).x, node(2).y], provisional);
assert.equal(Object.keys(app.state.graph.positions).length, 0, "a provisional position is never saved");
await arranged();
assert.equal(Object.keys(app.state.graph.positions).length, 1500);
const settled = node(2).x;
drag(node(2));
assert.ok(Math.abs(node(2).x - settled - 50 / graph.viewport.t.k) < .001, "papers can be placed by hand again");
const dragged = [...app.state.graph.positions.KEY2];
await app.command("layout", "pathways");
await app.command("layout", "force");
assert.deepEqual([node(2).x, node(2).y], dragged);
context.CGGraphDensity.large = useDensity;
const hiddenNode = node(2), hiddenEdge = graph.links[0];
app.setHidden(["g:A"]);
assert.equal(hiddenNode._g, null, "release the hidden SVG node");
assert.equal(hiddenEdge._p, null, "release the hidden SVG path");
app.setHidden([]);

// A selection of more papers than Constellation ever draws in full keeps to
// the landmark budget. One that it could draw shows every arrow of its papers.
{
	const marks = () => [...graph.density.elements.values()].map(({ element }) => element);
	app.select(app.nodes.map(n => n.id));
	assert.ok(marks().length < 400, "selecting a collection does not make every paper a landmark");
	assert.ok(marks().every(element => element.classes.has("selected") && !element.classes.has("dim")));
	assert.ok(graph.density.camera.paths.size <= marks().length);
	app.select(app.nodes.slice(0, 300).map(n => n.id));
	assert.equal(graph.density.camera.paths.size, 1499, "all citations of the selected hub");
	app.select([]);
}
const small = fixtures(3);
small.nodes[0].first_author = "研究".repeat(200);
small.nodes[1].title = "";
app.state.graph.positions = { KEY1: [Number.MAX_VALUE, Number.MAX_VALUE], KEY2: [15, 25], KEY3: [16, 25] };
app.setData(small, { first: true });
checkDrawing();
assert.ok(Math.abs(node(1).x) < 1000, "ignore corrupt but finite coordinates");
assert.deepEqual([node(2).x, node(2).y], [15, 25]);
assert.ok(node(1)._label.length <= 37, "bound labels from long institutional names");
node(1).x = node(2).x + 1;
node(1).y = node(2).y;
graph.draw();
assert.equal(graph.links[0]._p.getAttribute("d"), "", "touching dots must never show an arrow pointing backwards");

// Ten topics have a colour of their own. The rest share a grey group
// that is named for the topics it holds, not for papers without links.
{
	const pairs = fixtures(25);
	pairs.relations.citation = Array.from({ length: 12 }, (_, pair) => ({ s: String(2 * pair + 1), t: String(2 * pair + 2) }));
	app.state = app.merge(app.defaults(), { colorBy: "topic" });
	app.setData(structuredClone(pairs), { first: true });
	assert.equal(app.groups.length, 11);
	const { name, colour, count } = app.groups.at(-1);
	assert.deepEqual([name, colour, count], ["Other Topics", "--tag-gray", 5]);

	// Naming topics reads every abstract. A refresh that changes neither
	// the text nor the relations of a paper keeps the topics it has.
	const clusters = context.CGAnalysis.clusters;
	let runs = 0;
	context.CGAnalysis.clusters = (...inputs) => {
		runs++;
		return clusters(...inputs);
	};
	const topics = app.topics;
	pairs.nodes[0].tags = ["survey"];
	app.setData(structuredClone(pairs));
	assert.equal(runs, 0, "a new tag leaves the topics alone");
	assert.equal(app.topicClusters(), topics);
	pairs.nodes[0].title = "Another subject";
	app.setData(structuredClone(pairs));
	assert.equal(runs, 1, "a new title names the topics again");
	context.CGAnalysis.clusters = clusters;
}
const finalNode = node(1), finalLink = graph.links[0];
graph.unmount();
assert.equal(finalNode._g, null);
assert.equal(finalLink._p, null);
console.log("ok - graph layouts, grouping, focal papers, bundled edges and saved positions");

// Mount the real graph at the minimum pane size after toolbar and status bar.
// Native selection can arrive before data, or on every arrow-key press.
async function testLibraryViews() {
	const bounds = { left: 0, top: 0, width: 320, height: 162 };
	const originalBounds = Element.prototype.getBoundingClientRect;
	Element.prototype.getBoundingClientRect = () => ({ ...bounds });
	const messages = [];
	context.postMessage = message => messages.push(message);
	const calls = method => messages.filter(message => message.method === method);
	const bridge = new context.CGPageBridge();
	const selectRows = ids => bridge.handleCommand(app, { cg: "librarySelection", ids });
	app.settings = { embedded: true };
	app.view = null;
	delete app.el.search;
	app.state = app.restoreState({ graph: { transform: [900, 450, 1.3] }, selected: ["KEY2"] });
	selectRows(["1"]);
	app.setData(structuredClone(data), { first: true });
	assert.deepEqual([...app.selected], ["1"], "the native selection supersedes saved rows");
	assert.equal(calls("libraryReady")[0].args[0], "graph");
	assert.equal(graph.viewport.moved, false, "fit when the previous full tab's size is unknown");
	const colours = JSON.parse(calls("libraryColours")[0].args[0]);
	assert.equal(colours.length, data.nodes.length);
	assert.deepEqual(colours[0], ["1", "A", "--tag-blue"]);

	const originalZoom = zoom(), originalLayouts = graph.layouts;
	let saves = 0;
	app.save = () => saves++;
	for (let i = 0; i < 100; i++) selectRows([String(i % 6 + 1)]);
	selectRows(["1", "3", "999"]);
	assert.deepEqual([...app.selected], ["1", "3"]);
	selectRows([]);
	assert.equal(app.selected.size, 0);
	assert.equal(calls("select").length, 0, "native rows do not echo back to Zotero");
	assert.equal(saves, 0, "walking through rows should not rewrite a Desk");
	assert.equal(graph.layouts, originalLayouts);
	assert.deepEqual(zoom(), originalZoom);
	app.select(["2"]);
	assert.equal(calls("select").length, 1);
	// Zotero's list answers each change with the number of selections it has heard from
	// the page. An answer from before the page's last selection must not put a row back.
	const said = app.announced;
	assert.ok(said >= 1, "the page counts what it tells the host");
	bridge.handleCommand(app, { cg: "librarySelection", ids: ["5"], heard: said - 1 });
	assert.deepEqual([...app.selected], ["2"], "a row that was selected before the dot");
	bridge.handleCommand(app, { cg: "librarySelection", ids: ["2"], heard: said });
	bridge.handleCommand(app, { cg: "librarySelection", ids: ["5"], heard: said });
	assert.deepEqual([...app.selected], ["5"], "a row that was selected after the dot");
	selectRows(["2"]);
	assert.deepEqual([...app.selected], ["2"], "a host that does not count is always heard");
	app.select(["2"]);
	assert.equal(calls("select").length, 2);

	// A row brings its paper into view once the selection rests, at the same zoom.
	// A paper that is in view already leaves the graph where it is.
	{
		const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
		// The camera moves over a few frames, and a frame is told the time.
		const frames = context.requestAnimationFrame;
		context.requestAnimationFrame = handler => setTimeout(() => handler(performance.now()), 15);
		const shows = id => {
			const node = app.byID.get(id);
			return graph.viewport.shows({ x0: node.x - 20, x1: node.x + 20, y0: node.y - 20, y1: node.y + 20 }, 0);
		};
		await wait(250);
		const resting = { ...graph.viewport.t };
		selectRows(["3"]);
		await wait(400);
		assert.ok(shows("3"), "the fitted graph shows every paper");
		assert.deepEqual({ ...graph.viewport.t }, resting, "so it does not move");
		graph.viewport.set({ x: resting.x + 4000, y: resting.y + 3000, k: resting.k });
		graph.viewport.moved = true;
		assert.equal(shows("4"), false);
		for (const id of ["1", "2", "4"]) selectRows([id]);
		assert.equal(shows("4"), false, "not while the selection moves");
		await wait(600);
		assert.ok(shows("4"), "the paper of the row that the selection rested on");
		assert.equal(graph.viewport.t.k, resting.k, "at the same zoom");
		assert.equal(calls("select").length, 2, "and nothing is echoed to Zotero");
		selectRows(["2"]);
		graph.viewport.fit(graph.bounds(), false);
		await wait(250);
		context.requestAnimationFrame = frames;
	}
	await app.command("open", "2");
	assert.equal(calls("openPDF").at(-1).args[0], "2", "the library resolves missing PDF metadata");

	// The collection controls stay available without the plugin's sidebar.
	await app.command("group", "g:A");
	assert.equal(app.libraryColourMenu().find(item => item.id === "group:g:A").checked, false);
	await app.command("show-groups");
	assert.equal(app.hidden.size, 0);
	await app.command("colour", "topic");
	assert.equal(calls("libraryColours").length, 2);
	await app.command("layer", "coauthor");
	assert.equal(app.libraryRelationsMenu().find(item => item.id === "layer:coauthor").checked, true);

	graph.viewport.set({ x: 120, y: 120, k: 1.5 });
	graph.viewport.moved = true;
	const centre = () => graph.viewport.toWorld(bounds.width / 2, bounds.height / 2);
	const point = centre();
	Object.assign(bounds, { width: 670, height: 380 });
	app.frameLibraryView();
	assert.deepEqual(centre(), point, "changing split preserves the point under the centre");
	for (const layout of ["wheel", "neighborhoods", "pathways", "force"]) {
		await app.command("layout", layout);
		assert.equal(graph.layoutName, layout);
	}
	app.setView("timeline");
	assert.equal(calls("libraryReady").at(-1).args[0], "timeline");
	app.settings = { embedded: false, libraryResults: true };
	const beforeHandoff = saves;
	bridge.handleCommand(app, { cg: "libraryView", view: "graph", ids: ["3"] });
	assert.equal(app.state.view, "graph");
	assert.deepEqual([...app.selected], ["3"]);
	assert.equal(calls("libraryReady").at(-1).args[0], "timeline", "full tabs do not publish pane events");
	assert.equal(saves, beforeHandoff, "a handoff does not overwrite the source pane's save");
	await testFilteredHandoff(bridge, calls);
	graph.unmount();
	Element.prototype.getBoundingClientRect = originalBounds;
}

async function testFilteredHandoff(bridge, calls) {
	// Filtering to A must preserve the preference for B, even after the
	// visible group is toggled and restored while the search is active.
	await app.command("colour", "group");
	app.setHidden(["g:B"]);
	const filtered = structuredClone(data);
	filtered.nodes = filtered.nodes.filter(node => node.group === "A");
	app.setData(filtered);
	assert.equal(app.hidden.size, 0);
	await app.command("group", "g:A");
	await app.command("show-groups");
	assert.deepEqual([...app.state.hidden], ["g:B"]);

	// Delay both host replies until the reused tab has requested a new
	// paper missing from the old index. The earlier request must lose.
	app.started = true;
	const request = ids => bridge.handleCommand(app, { cg: "libraryView", view: "timeline", ids, refresh: true });
	const reply = (call, result) => receiveReply({ data: { cgReply: call.id, ok: true, result: JSON.stringify(result) } });
	const stale = request(["4"]);
	const current = request(["6"]);
	const refreshes = calls("getGraph");
	assert.equal(refreshes.length, 2);
	assert.equal(app.state.view, "graph");
	assert.deepEqual([...app.selected], ["3"]);
	reply(refreshes[0], filtered);
	await stale;
	assert.equal(app.state.view, "graph");
	assert.deepEqual([...app.selected], ["3"]);
	reply(refreshes[1], data);
	await current;
	assert.equal(app.state.view, "timeline");
	assert.equal(graph.layoutName, "timeline");
	assert.deepEqual([...app.selected], ["6"]);
	assert.ok(graph.nodes.includes(node(6)), "the newly selected paper is displayed");
	assert.deepEqual([...calls("select").at(-1).args[0]], ["6"]);
	assert.ok(app.hidden.has("g:B"), "the hidden group returns when search is cleared");
}

await testLibraryViews();
console.log("ok - native selections, grouping, layout controls, split resizing and full tab handoff");
