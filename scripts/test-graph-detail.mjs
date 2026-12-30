#!/usr/bin/env node
// Run the same projections as the graph tab, without Zotero or SVG timing.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const page = vm.createContext({});
page.window = page;
loadScript(page, "content/graphDetail.js");
loadScript(page, "content/graphDensity.js");
const { landmarks, labelPriority } = page.CGGraphDetail;

// Use reproducible world coordinates. A citation arrow runs from the
// referenced paper to the paper citing it, just as in app.buildLinks.
function fixture(count, citations = []) {
	const papers = Array.from({ length: count }, (_, index) => {
		const radius = 30 * Math.sqrt(index), angle = 2.4 * index;
		return {
			id: String(index), group: "Folder " + index % 12, title: "Work " + index,
			x: radius * Math.cos(angle), y: radius * Math.sin(angle), _r: 6,
			c: "blue", local: 0, builds: 0
		};
	});
	const incident = new Map(papers.map(paper => [paper.id, []]));
	const links = citations.map(([from, to, kind = "citation"]) => {
		const source = papers[from], target = papers[to];
		const link = { s: source.id, t: target.id, kind, source, target };
		if (kind === "citation") {
			source.local++;
			target.builds++;
		}
		incident.get(source.id).push(link);
		incident.get(target.id).push(link);
		return link;
	});
	const ranked = papers.slice().sort((a, b) => labelPriority(b) - labelPriority(a));
	return { papers, ranked, links, incident, pinned: [] };
}

function network(size, degree = 2) {
	const citations = [];
	for (let i = 0; i < size; i++) {
		for (let j = 1; j <= degree; j++) citations.push([(i + j * 13) % size, i]);
	}
	return fixture(size, citations);
}

function camera(size, width = 960, height = 680) {
	const radius = 30 * Math.sqrt(size);
	const fit = Math.min(1.6, (Math.min(width, height) - 112) / (radius * 2));
	return {
		width, height, box: { x0: -radius, x1: radius, y0: -radius, y1: radius },
		fit, ratio: 1, k: fit, x: width / 2, y: height / 2
	};
}

// The expectation is independent of the renderer's edge budget. Every line
// drawn must represent real edges, with the right direction, kind and count.
function checkProjection(model, result) {
	const owners = new Map(), marks = new Set(result.points);
	assert.equal(new Set(result.points.map(point => point.id)).size, marks.size);
	for (const point of [...result.points, ...(result.dust || [])]) {
		assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && point.r > 0);
		assert.equal(model.papers[Number(point.id)], point.paper);
		assert.ok(!owners.has(point.id), "a paper cannot appear twice");
		owners.set(point.id, point);
	}
	const expected = new Map();
	const key = (a, b, kind) => JSON.stringify([a.id, b.id, kind]);
	for (const { s, t, kind } of model.links) {
		const from = owners.get(s), to = owners.get(t);
		if (!from || !to || from === to) continue;
		const pair = key(from, to, kind);
		expected.set(pair, (expected.get(pair) || 0) + 1);
	}
	for (const { a, b, kind, count } of result.links) {
		assert.ok(marks.has(a) && marks.has(b));
		const pair = key(a, b, kind);
		assert.equal(count, expected.get(pair), "wrong or duplicated edge " + pair);
		expected.delete(pair);
	}
	return owners;
}

const large = (count, area, links, density = null) => page.CGGraphDensity.large({
	nodes: { length: count }, links: { length: links }, svg: { getBoundingClientRect: () => area }, density
});
const small = { width: 650, height: 610 }, wide = { width: 1440, height: 900 };
for (const count of [1, 4, 50, 100]) assert.equal(large(count, small, count * 8), false);
assert.equal(large(150, small, 300), true);
assert.equal(large(150, wide, 300), false);
assert.equal(large(1000, wide, 0), true);

// A tab opened in the background has no size. Only the number of papers can
// decide then, and a graph that may fit keeps the renderer it already has.
const unsized = { width: 0, height: 0 };
assert.equal(large(120, unsized, 240), false);
assert.equal(large(300, unsized, 0), false);
assert.equal(large(120, unsized, 240, {}), true);
assert.equal(large(301, unsized, 0), true);
console.log("ok - small collections keep their graph and the threshold accounts for available space");

{
	const model = network(800);
	const frame = camera(model.papers.length);
	const overview = landmarks(model, frame);
	const papers = checkProjection(model, overview);
	assert.equal(papers.size, model.papers.length);
	assert.ok(overview.dust.length > 0);
	for (const [id, point] of papers) {
		const paper = model.papers[Number(id)];
		assert.equal(point.x, frame.x + paper.x * frame.k);
		assert.equal(point.y, frame.y + paper.y * frame.k);
	}

	// Selecting a faded paper promotes it at its original position.
	const hidden = overview.dust[0];
	model.pinned = [hidden.paper];
	const focus = landmarks(model, frame);
	assert.ok(focus.points.some(point => point.paper === hidden.paper));
	checkProjection(model, focus);
	const pan = { ...frame, x: 2000, y: -2000 };
	assert.equal(landmarks(model, pan).points.length, 0);
}

{
	// Two opposite corners can share a grid cell and still both fit. A
	// third dot near the first corner must not replace its neighbour.
	const model = fixture(3);
	for (const [i, offset] of [1, 52, 2].entries()) model.papers[i].x = model.papers[i].y = offset;
	const result = landmarks(model, { ...camera(3), x: 0, y: 0, k: 1 });
	assert.deepEqual(Array.from(result.points, point => point.id), ["0", "1"]);
}
{
	// Inspect two papers with overlapping neighbourhoods. Every referenced
	// work keeps its true position, including those outside the viewport.
	const model = fixture(102, Array.from({ length: 100 }, (_, i) => [0, i + 1])
		.concat([[101, 100, "related"], [0, 101]]));
	const [hub] = model.papers;
	hub._r = 24;
	for (const node of model.papers.slice(1)) node.x += 12000;
	model.papers[101].x = 100;
	model.papers[101].y = 0;
	model.pinned = [hub, model.papers[101]];
	for (const k of [.1, .45, 1.2]) {
		const frame = { ...camera(102), k };
		const { points, links, exits } = landmarks(model, frame);
		assert.equal(points[0].r, 24 * Math.min(1, Math.max(.5, k / .55)));
		assert.equal(links.length, 1, "an edge between two selected items must be drawn once");
		assert.equal(exits.length, 101, "no hidden limit on the first 80 neighbours");
		assert.equal(exits.filter(edge => edge.kind === "related").length, 1);
		for (const { b } of exits) assert.equal(b.x, frame.x + b.paper.x * k);
	}
}

{
	const count = 10000;
	const hub = fixture(count, Array.from({ length: count - 1 }, (_, i) => [0, i + 1]));
	hub.pinned = [hub.papers[0]];
	const { points, links, exits } = landmarks(hub, camera(count));
	assert.ok(points.length < 400, "a hub cannot force thousands of interactive labels");
	assert.equal(links.length + exits.length, count - 1);
}
console.log("ok - landmark positions, radii, spacing, hub selection and clipping");

{
	const model = network(1440);
	const frame = camera(model.papers.length);
	const overview = landmarks(model, frame);
	const identifiers = result => Array.from(result.points, point => point.id);

	// Enlarge the viewport along with the camera. This tests newly visible
	// detail without losing papers at the edges of a fixed-size screen.
	let prior = overview;
	for (const ratio of [1.5, 2, 4, 8, 16, 32, 64]) {
		const next = landmarks(model, { ...frame, ratio, k: frame.fit * ratio,
			x: frame.x * ratio, y: frame.y * ratio, width: frame.width * ratio, height: frame.height * ratio });
		const current = checkProjection(model, next);
		assert.equal(current.size, model.papers.length);
		assert.ok(next.points.length >= prior.points.length);
		for (const point of next.points) {
			assert.ok(point.minScale > 0 && point.minScale <= 1);
			assert.equal(point.x, frame.x * ratio + point.paper.x * (frame.fit * ratio));
			assert.equal(point.y, frame.y * ratio + point.paper.y * (frame.fit * ratio));
		}
		prior = next;
	}
	assert.equal(prior.points.length, model.papers.length, "deep zoom reaches individual papers");
	assert.deepEqual(identifiers(landmarks(model, frame)), identifiers(overview), "returning home restores the same landmarks");
}

{
	// Parallel links can share a line only for the same direction and kind.
	const model = fixture(5, [[0, 1], [1, 0], [0, 1], [0, 1, "related"]]);
	const view = landmarks(model, camera(5));
	checkProjection(model, view);
	assert.equal(view.links.length, 3);
	assert.equal(view.links.find(link => link.a.id === "0" && link.kind === "citation").count, 2);
}

{
	const model = fixture(5, [[0, 1], [1, 2], [1, 3, "coauthor"], [4, 1, "related"], [1, 2, "coupling"], [0, 4]]);
	model.pinned = [model.papers[1]];
	const frame = camera(5);
	const focus = landmarks(model, frame);
	checkProjection(model, focus);
	assert.equal(focus.points[0].minScale, 0, "the selected paper stays visible throughout a zoom");
	assert.equal(focus.links.length, 5);
	assert.equal(focus.links.filter(link => link.kind === "citation").length, 2);
	assert.ok(focus.links.every(({ a, b }) => a.id === "1" || b.id === "1"));

	// Pinning search results promotes their papers without restricting the
	// rest of the graph to the selected paper's incident links.
	model.focused = false;
	assert.ok(landmarks(model, frame).links.some(({ a, b }) => a.id === "0" && b.id === "4"));
	const isolated = landmarks(fixture(1), camera(1));
	assert.equal(isolated.links.length, 0);
	assert.equal(isolated.points[0].id, "0");
}

{
	// A narrow pane with a highly cited paper still keeps the direction
	// and endpoints of every line, including links to background dots.
	const model = fixture(501, Array.from({ length: 500 }, (_, i) => [i + 1, 0]));
	model.pinned = [model.papers[0]];
	const view = landmarks(model, camera(501, 640, 450));
	checkProjection(model, view);
	assert.ok(view.links.length > 0 && view.exits.length > 0);
	assert.equal(view.links.length + view.exits.length, 500);
	assert.ok([...view.links, ...view.exits].every(link => link.b.paper === model.pinned[0]));
}
console.log("ok - progressive zoom, stable positions, search, directed relations and focus");

// Timings are diagnostic. Check the mark and edge budgets on every machine.
for (const count of [1000, 3000, 10000]) {
	const model = network(count);
	const frame = camera(count);
	const start = performance.now();
	const result = landmarks(model, frame);
	const initial = performance.now() - start;
	checkProjection(model, result);
	assert.ok(result.points.length && result.points.length <= 400, "bounded marks at fit");
	const warm = performance.now();
	for (let i = 0; i < 6; i++) {
		const ratio = 1 + .2 * i;
		const detail = landmarks(model, { ...frame, ratio, k: frame.fit * ratio });
		assert.ok(detail.points.length <= 400, "bounded marks while zooming");
		assert.ok(detail.links.length <= Math.ceil(detail.points.length * 1.4) + 1, "bounded overview edges");
	}
	const average = (performance.now() - warm) / 6;
	const measurements = { marks: result.points.length, initial: +initial.toFixed(1), frame: +average.toFixed(1) };
	console.log("projection ms", count, "papers,", model.links.length, "edges", JSON.stringify(measurements));
}
