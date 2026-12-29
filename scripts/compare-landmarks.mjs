import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = path => {
	const file = [path, join(path, "positions.json"), join(path, "data/citation-graph/dev/positions.json")]
		.find(candidate => candidate.endsWith("positions.json") && existsSync(candidate));
	assert.ok(file, "No positions.json in " + path);
	return JSON.parse(readFileSync(file, "utf8"));
};
// Disposable profiles generate different Zotero keys. Match the unique
// synthetic titles and verify the collection names and directed citations.
const [baseline, candidate] = process.argv.slice(2);
assert.ok(candidate, "Usage: node scripts/compare-landmarks.mjs <before> <after>");
const before = read(baseline), after = read(candidate);
const orderedLinks = view => view.citations.map(pair => JSON.stringify(pair)).sort();
assert.deepEqual(orderedLinks(after), orderedLinks(before), "Directed citations changed");
const index = rows => new Map(rows.map(row => [row.title, row]));
const prior = index(before.nodes), next = index(after.nodes);
assert.equal(prior.size, 300);
assert.equal(next.size, prior.size);
assert.equal(next.size, after.nodes.length);
const differences = [];
for (const [title, a] of prior) {
	const b = next.get(title);
	assert.ok(b, "Missing " + title);
	assert.equal(b.group, a.group, "Changed folder for " + title);
	differences.push({
		title, world: Math.hypot(b.x - a.x, b.y - a.y),
		screen: Math.hypot(b.screenX - a.screenX, b.screenY - a.screenY),
		drawn: a.drawn && b.drawn ? Math.hypot(b.drawn.x - a.drawn.x, b.drawn.y - a.drawn.y) : null
	});
}
const maximum = key => Math.max(...differences.map(row => row[key] ?? 0));
const maxRenderError = view => Math.max(...view.nodes.filter(row => row.drawn)
	.map(row => Math.hypot(row.drawn.x - row.screenX, row.drawn.y - row.screenY)));
const summary = {
	before: before.counts, after: after.counts,
	identicalWorld: differences.filter(row => row.world === 0).length,
	identicalProjection: differences.filter(row => row.screen === 0).length,
	maxWorldShift: maximum("world"), maxProjectedShift: maximum("screen"),
	comparedCircles: differences.filter(row => row.drawn != null).length,
	maxCircleShift: maximum("drawn"),
	maxSVGErrorBefore: maxRenderError(before), maxSVGErrorAfter: maxRenderError(after)
};
console.log(JSON.stringify(summary, null, 2));
assert.deepEqual(after.viewport, before.viewport, "Different screen area");
assert.deepEqual(after.bounds, before.bounds, "World extents shifted");
assert.deepEqual(after.camera, before.camera, "Different camera");
assert.equal(summary.maxWorldShift, 0);
assert.equal(summary.maxProjectedShift, 0);
assert.ok(summary.comparedCircles > 0 && summary.maxCircleShift < .1, "Rendered centres moved");
assert.ok(summary.maxSVGErrorBefore < .1 && summary.maxSVGErrorAfter < .1, "Actual and projected centres differ");
