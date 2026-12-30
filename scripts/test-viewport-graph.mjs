#!/usr/bin/env node
// Focused tests for the shared viewport and placement of newly added papers.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const listeners = new Map();
const window = {
	addEventListener(name, callback) { listeners.set(name, callback); },
	removeEventListener(name, callback) {
		assert.equal(listeners.get(name), callback);
		listeners.delete(name);
	}
};
const d3 = {
	mean(values, select) {
		return values.length ? values.reduce((sum, value) => sum + select(value), 0) / values.length : undefined;
	},
	max(values, select) {
		return values.length ? Math.max(...values.map(select)) : undefined;
	}
};
const context = vm.createContext({ window, d3, setTimeout, clearTimeout });
for (const file of ["../content/viewport.js", "../content/graphview.js"]) {
	loadScript(context, file.slice(3));
}
const element = {
	addEventListener() {}, removeEventListener() {},
	getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 })
};
const viewport = new window.CGViewport(element, () => {}, { min: 0.5, max: 2 });
viewport.set({ x: 10, y: -20, k: 1 });
const before = viewport.toWorld(120, 80);
viewport.zoomAt(120, 80, 20);
const after = viewport.toWorld(120, 80);
assert.equal(viewport.t.k, 2, "zoom clamps to the maximum scale");
assert.equal(after.x, before.x, "zoom preserves the world point under the pointer");
assert.equal(after.y, before.y, "zoom preserves the world point under the pointer");
viewport.zoomAt(120, 80, 0.01);
assert.equal(viewport.t.k, 0.5, "zoom clamps to the minimum scale");
assert.equal(viewport.toWorld(120, 80).x, before.x);
assert.equal(viewport.toWorld(120, 80).y, before.y);

const frames = new Map();
context.performance = performance;
context.requestAnimationFrame = callback => frames.set(1, callback).size;
context.cancelAnimationFrame = id => frames.delete(id);
viewport.zoomBy(1.5);
assert.equal(frames.size, 1);
viewport.fit({ x0: 0, x1: 500, y0: 0, y1: 500 });
assert.equal(frames.size, 0, "an older animation cannot move the newly fitted layout");
const valid = { ...viewport.t };
viewport.set({ x: Infinity, y: 1, k: NaN });
assert.deepEqual({ ...viewport.t }, valid, "ignore a damaged transform");
window.matchMedia = query => ({ matches: query === "(prefers-reduced-motion: reduce)" });
viewport.zoomBy(1.5);
assert.equal(frames.size, 0, "reduced motion performs an immediate zoom");
assert.equal(viewport.t.k, 1.5);

// Fit shows the whole box inside its padding, and no larger than the given zoom.
const wide = { x0: 0, x1: 1440, y0: 0, y1: 520 };
assert.equal(viewport.fitScale(wide), 0.5);
assert.equal(viewport.fitScale({ x0: 0, x1: 10, y0: 0, y1: 10 }, { maxZoom: 1.6, padding: 100 }), 1.6);
viewport.fit(wide);
assert.deepEqual({ ...viewport.t }, { x: 40, y: 170, k: 0.5 });
assert.equal(viewport.moved, false);

element.classList = { add() {}, remove() {} };
const begin = () => viewport._down({ button: 0, pointerId: 7, clientX: 90, clientY: 40 });
for (const cause of ["pointercancel", "blur", "destroy"]) {
	const old = viewport.t.x;
	begin();
	listeners.get("pointermove")({ pointerId: 8, clientX: 120, clientY: 70 });
	assert.equal(viewport.t.x, old, "an unrelated touch does not pan the viewport");
	listeners.get("pointermove")({ pointerId: 7, clientX: 120, clientY: 70 });
	assert.equal(viewport.t.x, old + 30);
	if (cause === "destroy") viewport.destroy();
	else listeners.get(cause)({});
	assert.equal(listeners.size, 0, `remove all window listeners on ${cause}`);
}

const saved = { id: "old", x: 200, y: 100 };
const near = { id: "near" };
const alone = { id: "alone" };
const graph = new window.CGGraphView({});
graph.nodes = [saved, near, alone];
graph.links = [{ source: saved, target: near }];
graph.placeNewPapers([near, alone]);
assert.equal(saved.x, 200, "existing paper remains in place");
assert.equal(saved.y, 100);
assert.ok(Math.abs(Math.hypot(near.x - 200, near.y - 100) - 70) < 1e-10, "linked paper is placed near its saved neighbour");
const fallbackX = (saved.x + near.x) / 2;
const fallbackY = Math.max(saved.y, near.y) + 90;
assert.ok(Math.abs(Math.hypot(alone.x - fallbackX, alone.y - fallbackY) - 70) < 1e-10, "unlinked paper uses the existing layout as its fallback");
console.log("ok - viewport zoom and new-paper placement");
