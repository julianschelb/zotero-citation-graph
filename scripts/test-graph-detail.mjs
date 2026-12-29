#!/usr/bin/env node
// Run the same projections as the graph tab, without Zotero or SVG timing.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const page = vm.createContext({ performance, setTimeout, clearTimeout, setInterval, clearInterval });
page.window = page;
for (const name of ["lib/d3.min", "analysis", "citationCommunities", "graphDetail", "graphDensity"]) {
	loadScript(page, "content/" + name + ".js");
}
const { landmarks, communities, lens, importance } = page.CGGraphDetail;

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
	const ranked = papers.slice().sort((a, b) => importance(b) - importance(a));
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
		const members = point.region?.members || [point.paper];
		assert.equal(members.length, point.count);
		for (const paper of members) {
			assert.equal(model.papers[Number(paper.id)], paper);
			assert.ok(!owners.has(paper.id), "a paper cannot belong to two displayed groups");
			owners.set(paper.id, point);
		}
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

const large = (count, area, links) => page.CGGraphDensity.large({
	nodes: { length: count }, links: { length: links }, svg: { getBoundingClientRect: () => area }
});
const small = { width: 650, height: 610 }, wide = { width: 1440, height: 900 };
for (const count of [1, 4, 50, 100]) assert.equal(large(count, small, count * 8), false);
assert.equal(large(150, small, 300), true);
assert.equal(large(150, wide, 300), false);
assert.equal(large(1000, wide, 0), true);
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
	const overview = communities(model, frame);
	const layout = model.groups;
	let prior = checkProjection(model, overview);
	assert.equal(prior.size, model.papers.length);
	assert.ok(overview.points.some(point => point.region));
	const count = overview.points.length;

	// Grow the observation window with the camera to separate grouping
	// behaviour from clipping. Splits cannot move a paper to another branch.
	for (const ratio of [1.5, 2, 4, 8, 16, 32, 64]) {
		const next = communities(model, { ...frame, ratio, k: frame.fit * ratio,
			x: frame.x * ratio, y: frame.y * ratio, width: frame.width * ratio, height: frame.height * ratio });
		const current = checkProjection(model, next);
		assert.equal(model.groups, layout, "zoom must reuse the community layout");
		assert.equal(current.size, model.papers.length);
		for (const point of next.points) {
			const members = point.region?.members || [point.paper];
			assert.ok(members.every(paper => prior.get(paper.id) === prior.get(members[0].id)));
		}
		prior = current;
	}
	assert.equal(new Set(prior.values()).size, model.papers.length, "deep zoom reaches individual papers");
	assert.equal(communities(model, frame).points.length, count);

	const last = model.papers.at(-1);
	model.pinned = [last];
	const selected = communities(model, frame);
	assert.ok(selected.points.some(point => point.paper === last));
	checkProjection(model, selected);
	const position = layout.positions.get(last.id);
	const k = 12;
	const close = communities(model, { ...frame, k, ratio: k / frame.fit, x: frame.x - position.x * k, y: frame.y - position.y * k });
	const focused = checkProjection(model, close).get(last.id);
	assert.equal(focused.paper, last);
	assert.ok(Math.hypot(focused.x - frame.x, focused.y - frame.y) < .001);
}
{
	// A block of citations between two groups can contain arrows in both
	// directions. Non-citation relations must keep their own weights.
	const model = fixture(5, [[0, 2], [1, 2], [0, 3], [3, 0], [1, 2, "related"], [0, 1]]);
	const left = { id: "cluster:a", x: 20, y: 80, r: 12, count: 2, region: { members: model.papers.slice(0, 2) } };
	const right = { id: "cluster:b", x: 200, y: 80, r: 12, count: 2, region: { members: model.papers.slice(2, 4) } };
	const isolated = { id: "4", x: 60, y: 120, r: 6, count: 1, paper: model.papers[4] };
	const points = [left, right, isolated];
	const owners = new Map([["0", left], ["1", left], ["2", right], ["3", right], ["4", isolated]]);
	const links = page.CGGraphDetail.connections(model, owners, points.length, camera(5));
	checkProjection(model, { points, links });
	assert.equal(links.length, 3);
	assert.equal(links.find(link => link.a === left && link.kind === "citation").count, 3);
}
console.log("ok - community membership, directed aggregates, progressive detail, return and focus");

{
	const model = fixture(8, [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [1, 2], [7, 0]]);
	const frame = camera(8);
	const view = lens(model, frame);
	assert.equal(view.focal.paper, model.papers[0]);
	checkProjection(model, view);
	assert.equal(view.links.length, 7, "every visible focal citation must survive neighbour pruning");
	for (const { a, b } of view.links) {
		assert.ok(a === view.focal || b === view.focal);
		assert.ok(a.x < b.x, "references on the left, citing papers on the right");
	}
	model.pinned = [model.papers[7]];
	const chosen = lens(model, frame);
	assert.equal(chosen.focal.paper, model.pinned[0]);
	assert.equal(chosen.links.length, 1);
}

{
	const model = fixture(5, [[0, 1], [1, 2], [1, 3, "coauthor"], [4, 1, "related"], [1, 2, "coupling"]]);
	model.pinned = [model.papers[1]];
	const view = lens(model, camera(5));
	checkProjection(model, view);
	assert.equal(view.links.filter(link => link.kind === "citation").length, 2);
	assert.ok(view.guides.every(guide => guide.text.endsWith("1")), "other enabled layers are not citation counts");
	const isolated = lens(fixture(1), camera(1));
	assert.equal(isolated.links.length, 0);
	assert.equal(isolated.focal.id, "0");
}
{
	// The focal paper has more references than can fit in a narrow pane.
	// The heading has to disclose how many were left out.
	const model = fixture(501, Array.from({ length: 500 }, (_, i) => [i + 1, 0]));
	const view = lens(model, camera(501, 640, 450));
	checkProjection(model, view);
	assert.equal(view.focal.id, "0");
	assert.ok(view.links.length > 0 && view.links.length < 500);
	assert.ok(view.links.every(link => link.b === view.focal));
	assert.ok(view.guides[0].text.includes(view.links.length + " of 500"));
}
console.log("ok - reading lens shows the right paper and true citation directions and counts");

// Record timings, without a machine-specific cutoff. The deterministic
// performance checks concern output size and reuse of the expensive layout.
for (const count of [1000, 3000, 10000]) {
	const model = network(count);
	const frame = camera(count);
	const measurements = {};
	for (const project of [landmarks, communities, lens]) {
		const start = performance.now();
		const result = project(model, frame);
		const initial = performance.now() - start;
		checkProjection(model, result);
		assert.ok(result.points.length && result.points.length <= 400, "bounded marks at fit");
		const warm = performance.now();
		for (let i = 0; i < 6; i++) {
			const ratio = 1 + .2 * i;
			project(model, { ...frame, ratio, k: frame.fit * ratio });
		}
		const average = (performance.now() - warm) / 6;
		measurements[project.name] = { marks: result.points.length, initial: +initial.toFixed(1), frame: +average.toFixed(1) };
	}
	console.log("projection ms", count, "papers,", model.links.length, "edges", JSON.stringify(measurements));
}
