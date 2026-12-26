#!/usr/bin/env node
// Exercise the real page commands, layouts and SVG drawing without a Zotero window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

	constructor(tag) { this.tag = tag; }
	appendChild(child) { this.children.push(child); child.parent = this; }
	replaceChildren() { this.children = []; }
	remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
	setAttribute(key, value) {
		this.attributes[key] = String(value);
		if (key === "data-item") this.dataset.item = value;
	}
	getAttribute(key) { return this.attributes[key]; }
	getComputedTextLength() { return this.textContent.length * 7; }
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
const context = vm.createContext({
	document, setTimeout, clearTimeout, setInterval, clearInterval, performance,
	addEventListener() {}, postMessage() {}, cancelAnimationFrame() {}
});
context.window = context;
for (const file of ["lib/d3.min.js", "analysis.js", "viewport.js", "graphlayouts.js", "graphview.js", "app.js"]) {
	vm.runInContext(readFileSync(new URL(`../content/${file}`, import.meta.url), "utf8"), context, { filename: file });
}
const app = context.CitationGraphPage.app;
app.el = { stage: new Element("main"), toolbar: new Element("header"), sidebar: new Element("aside") };
for (const method of ["renderSidebar", "renderStatus", "paintList", "loadIcons", "hideTip", "setZoom", "save"]) {
	app[method] = () => {};
}

function paper(id, group) {
	return {
		id: String(id), key: `KEY${id}`, title: `Paper ${id}`, first_author: `Author ${id}`,
		group, year: id === 6 ? null : 2000 + id, resolved: true, status: id % 2 ? "Read" : null
	};
}
const data = {
	groups: ["A", "B", "C"], statuses: ["Read"],
	nodes: ["A", "A", "A", "B", "B", "C"].map((group, i) => paper(i + 1, group)),
	relations: {
		citation: [{ s: "1", t: "2" }, { s: "2", t: "3" }, { s: "2", t: "4" }],
		coauthor: [{ s: "2", t: "5" }]
	}
};

// A pre-upgrade collection already has hand-placed papers and a custom zoom.
const positions = Object.fromEntries(data.nodes.map((n, i) => [n.key, [i * 60, i * 15]]));
app.state = app.merge(app.defaults(), { graph: { positions: structuredClone(positions), transform: [245, 270, 1.25] } });
app.setData(structuredClone(data), { first: true });
const graph = app.view;
const node = id => app.byID.get(String(id));
const zoom = () => ({ ...graph.viewport.t });
const forceZoom = zoom();
assert.equal(app.state.graph.layout, "force");
assert.deepEqual(forceZoom, { x: 245, y: 270, k: 1.25 });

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
		assert.doesNotMatch(n._g.children[3].getAttribute("transform"), /NaN|Infinity|undefined/);
	}
	for (const link of graph.links) {
		assert.doesNotMatch(link._p.getAttribute("d"), /NaN|Infinity|undefined/);
		assert.equal(link._p.getAttribute("marker-end"), link.kind === "citation" ? "url(#arrow)" : undefined);
	}
}

drag(node(1));
positions.KEY1 = [40, 20];
assert.deepEqual([...app.state.graph.positions.KEY1], positions.KEY1, "dragging accounts for the current zoom");
await app.command("layout", "neighborhoods");
checkDrawing();
assert.equal(guides("ellipse").length, 3);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
assert.ok(distance(node(1), node(2)) < distance(node(1), node(4)), "collection members are close together");
await app.command("colour", "status");
assert.equal(guides("ellipse").length, 2, "the current colour setting defines the groups");
app.setHidden(["s:Read"]);
assert.equal(graph.nodes.length, 3);
assert.equal(guides("ellipse").length, 1, "hidden groups leave no guide behind");
const update = structuredClone(data);
update.nodes[0].status = null;
app.setData(update);
assert.equal(graph.nodes.length, 4, "a status edit moves the paper out of the hidden group");
app.setData(structuredClone(data));
await app.command("colour", "group");
app.setHidden(app.groups.map(g => g.key));
checkDrawing();
assert.equal(graph.nodes.length, 0);
assert.equal(guides("ellipse").length, 0);
app.setHidden([]);

await app.command("layout", "wheel");
checkDrawing();
assert.equal(guides("path").length, 3, "one wheel arc per visible group");
const beforeDrag = [node(1).x, node(1).y];
drag(node(1));
assert.deepEqual([node(1).x, node(1).y], beforeDrag, "dragging cannot break the wheel");
const radius = Math.hypot(node(1).x, node(1).y);
for (const n of graph.nodes) {
	assert.ok(Math.abs(Math.hypot(n.x, n.y) - radius) < 1e-6);
	assert.match(n._g.children[3].getAttribute("transform"), /rotate/);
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

await app.command("view", "timeline");
await app.command("view", "graph");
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
	assert.doesNotMatch(n._g.children[3].getAttribute("transform"), /rotate/);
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
graph.unmount();
console.log("ok - graph layouts, grouping, focal papers, bundled edges and saved positions");
