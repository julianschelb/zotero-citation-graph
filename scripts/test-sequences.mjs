#!/usr/bin/env node
// Replay from a seed alone and check every handoff before running the plan in Zotero.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const context = vm.createContext({});
loadScript(context, "dev/scenarios/sequences.js");
const sequence = vm.runInContext("Sequence.prototype", context);
const required = [
	"selectList", "selectGraph", "timeline", "selectTimeline", "graph", "canvas", "selectCanvas",
	"drag", "resize", "returnToGraph", "clear", "child", "parent", "openPanel", "closePanel",
	"openPDF", "closePDF", "openTab", "closeTab", "edit", "newWindow", "otherTab", "focusFirst",
	"focusSecond", "closeWindow", "layout", "theme", "startLookup", "cancelLookup", "dismissLookup"
];
const orders = new Set();

for (const seed of [...Array.from({ length: 100 }, (_, index) => index + 1), 2147483647]) {
	const actions = context.sequencePlan(seed);
	assert.deepEqual(actions, context.sequencePlan(seed));
	assert.equal(actions.length, 40);
	const kinds = actions.map(action => action.kind);
	assert.deepEqual(new Set(kinds), new Set(required));
	orders.add(kinds.join());
	const remaining = [];
	let panel = true, pdf = true, board = false, lookup = false, parent = true;
	let selected = 7, layouts = 0, themes = 0, layer = null;
	for (const { kind, paper, layer: changed } of actions) {
		assert.equal(typeof sequence[kind], "function", kind);
		if (paper !== undefined) {
			assert.notEqual(selected, paper, "must make a new selection");
			selected = paper;
		}
		if (["timeline", "canvas", "layout", "openTab", "child", "startLookup", "closePanel"].includes(kind)) {
			assert.ok(panel && !remaining.length, "panel unavailable for " + kind + " at " + seed);
		}
		switch (kind) {
			case "openPanel": panel = true; break;
			case "closePanel": panel = false; break;
			case "openPDF": pdf = true; break;
			case "closePDF": pdf = false; break;
			case "layout": layouts++; break;
			case "theme": themes++; break;
			case "canvas": board = true; break;
			case "returnToGraph": board = false; break;
			case "child": parent = false; break;
			case "parent": parent = true; break;
			case "selectList": if (!parent) assert.ok(paper >= 1 && paper <= 4); break;
			case "selectCanvas": case "drag": case "resize": assert.ok(board); break;
			case "openTab": case "otherTab": remaining.push("tab"); break;
			case "closeTab": assert.equal(remaining.pop(), "tab"); break;
			case "newWindow": remaining.push("window"); break;
			case "closeWindow": assert.equal(remaining.pop(), "window"); break;
			case "focusFirst": case "focusSecond": assert.deepEqual(remaining, ["window", "tab"]); break;
			case "edit":
				assert.equal(remaining.at(-1), "tab");
				assert.ok(!board);
				if (layer) assert.equal(changed, layer);
				layer = layer ? null : changed;
				break;
			case "clear": selected = null; break;
			case "startLookup": assert.equal(selected, null); lookup = true; break;
			case "cancelLookup": assert.ok(lookup); lookup = false; break;
		}
	}
	assert.deepEqual(remaining, []);
	assert.ok(panel && pdf && parent && !board && !lookup && !layer);
	assert.equal(layouts, 2);
	assert.equal(themes, 2);
	assert.equal(selected, 7);
}
assert.equal(orders.size, 101);
console.log("Replayed 101 distinct 40-action sequences");

// Seed 3 on Zotero 11 returned from Canvas while the graph was still
// restoring its camera. An earlier position, even on screen, is not a hit.
async function movingPaper() {
	let frame = 0;
	const centred = [];
	const iframe = {
		getBoundingClientRect: () => ({ left: 100.25, top: 50 }),
		ownerDocument: { elementFromPoint: () => frame === 2 ? null : iframe },
		contentDocument: {
			querySelector: () => ({
				getBoundingClientRect: () => ({ left: frame < 5 ? 10 : 30.5, top: 40, width: 10, height: 10 })
			}),
			elementFromPoint: () => ({ closest: () => ({ dataset: { item: frame === 3 ? "1" : "8" } }) })
		}
	};
	const session = {
		nodePoint: sequence.nodePoint, panel: { entry: { iframe } },
		page: () => ({
			view: {
				svg: { getBoundingClientRect: () => ({ width: frame ? 120 : 0 }) },
				viewport: { _raf: frame === 1 ? 34 : null },
				centre(id) { centred.push([frame, id]); }
			}
		}),
		wait(label, sample) {
			for (; frame <= 6; frame++) {
				const point = sample();
				if (point) return point;
			}
			assert.fail(label);
		}
	};
	const point = await sequence.targetPaper.call(session, "8");
	assert.equal(frame, 6);
	assert.deepEqual(centred, [[2, "8"], [3, "8"]]);
	assert.deepEqual([point.x, point.y], [136, 95]);
}
await movingPaper();

// Exercise the actual transport replacement. No fixture request may reach a catalogue.
const request = async () => "local fixture";
context.Zotero = { HTTP: { request } };
const held = context.holdCatalogueRequests();
try {
	const cancel = [];
	for (const url of ["https://api.openalex.org/works", "https://api.semanticscholar.org/graph/v1/paper/batch"]) {
		const pending = context.Zotero.HTTP.request("GET", url, { cancellerReceiver: callback => cancel.push(callback) });
		assert.equal(held.pending, 1);
		cancel.pop()();
		await assert.rejects(pending, /Cancelled/);
		assert.equal(held.pending, 0);
	}
	assert.equal(held.cancelled, 2);
	assert.equal(await context.Zotero.HTTP.request("GET", "file:///test"), "local fixture");
}
finally {
	held.restore();
}
assert.equal(context.Zotero.HTTP.request, request);

// A failed action still leaves a complete replay plan, including the target
// and order of actions that had not yet run when the invariant failed.
async function simulate(seed, failAt) {
	const report = { labels: [] };
	const session = {
		dev: {
			report,
			async action(label, perform) {
				report.labels.push(label);
				await perform();
				if (report.labels.length === failAt) throw Error("Injected failure");
			},
			ok(name, trace) { report.completed = { name, trace }; }
		},
		table: { getSelectedItems: () => [] },
		dark: { matches: false },
		panel: { layout: { effectiveLayout: "below" } }
	};
	for (const kind of required) session[kind] = () => {};
	const run = sequence.run.call(session, seed);
	if (failAt) await assert.rejects(run, /Injected failure/);
	else await run;
	return report;
}
const failed = await simulate(17, 8);
assert.equal(failed.completed, undefined);
assert.equal(failed.sequence.completed, 7);
assert.equal(failed.sequence.actions.length, 40);
const replay = await simulate(17);
assert.equal(replay.completed.name, "seed 17");
assert.equal(replay.completed.trace.completed, 40);
assert.deepEqual(failed.labels, replay.labels.slice(0, 8));
assert.deepEqual(failed.sequence.actions.map(step => step.kind), replay.completed.trace.actions.map(step => step.kind));
