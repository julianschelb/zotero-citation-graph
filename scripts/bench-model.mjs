#!/usr/bin/env node
// Run with optional paths to additional checkouts, e.g. node scripts/bench-model.mjs ../stable.
// Each sample uses a fresh bounded Node process. Numbers measure model work, never host latency.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { basename } from "node:path";
import { checkout, fixture, library } from "./model-fixture.mjs";

async function sample(root, size) {
	const { model, resolver, Paper, collection, cache, items, counters } = fixture(root);
	const focus = collection("First 20");
	const other = collection("Other papers");
	for (let id = 1; id <= size; id++) {
		const paper = new Paper(id, [id <= 20 ? focus : other]);
		cache(paper, id === 1 ? [] : ["W" + (id - 1)]);
	}
	const result = {};
	async function timed(key, task) {
		const start = performance.now();
		const data = await task();
		result[key] = +(performance.now() - start).toFixed(3);
		return data;
	}
	// Unlike a live session the fixture injects records without reading a file.
	// Time the cache preparation normally performed at load separately.
	if (resolver.duplicateWorks) await timed("cacheSetup", () => resolver.duplicateWorks());
	const local = await timed("build20", () => model.build({ type: "collection", id: focus.id }));
	assert.equal(local.nodes.length, 20);
	assert.equal(local.relations.citation.length, 19);
	counters.paperVisits = 0;
	const solo = await timed("build1", () => model.build({ type: "items", itemIDs: [10], libraryID: 1 }));
	assert.equal(solo.nodes.length, 1);
	result.groupVisits = counters.paperVisits;
	const lookup = () => model.neighbours(items.get(10));
	const cold = await timed("indexAndLookup", lookup);
	assert.equal(cold.cites[0].id, 9);
	assert.equal(cold.citedBy[0].id, 11);
	await timed("repeatLookup", lookup);
	if (size === 1500) {
		const graph = await timed("build1500", () => model.build(library));
		assert.equal(graph.nodes.length, size);
		assert.equal(graph.relations.citation.length, size - 1);
		const dense = [...items.values()].slice(0, 1000);
		for (const paper of dense) cache(paper, paper.id <= 500 ? ["H1", "H2", "H3"] : []);
		const edges = await timed("coupling1000", () => model.couplingEdges(dense));
		assert.equal(edges.length, 2485);
	}
	if (size > 2500 && model.searchScope) {
		assert.equal((await timed("limited", () => model.build(library))).total, size);
		assert.equal((await timed("search", () => model.searchScope(library, "topic author 10000"))).matches, size === 100000 ? 2 : 1);
	}
	result.peakMiB = Math.round(process.resourceUsage().maxRSS / 1024);
	// A lookup stores Semantic Scholar's bibliography too unless it is switched off. A
	// collection then checks its citations against the identities of the whole library.
	for (const id of focus.items) cache(items.get(id), id === 1 ? [] : ["W" + (id - 1)], {}, { s2: true });
	const both = await timed("build20s2", () => model.build({ type: "collection", id: focus.id }));
	assert.equal(both.relations.citation.length, 19);
	assert.deepEqual([...both.relations.citation[0].via], ["openalex", "semanticscholar"]);
	return result;
}

const [, file, ...roots] = process.argv;
if (roots[0] === "--sample") {
	console.log(JSON.stringify(await sample(roots[1], Number(roots[2]))));
}
else {
	const sources = [...roots, checkout];
	for (const size of [20, 1500, 10000, 100000]) {
		const runs = new Map(sources.map(root => [root, []]));
		for (let i = 0; i < 5; i++) {
			for (const root of sources) {
				const args = ["--max-old-space-size=768", file, "--sample", root, String(size)];
				runs.get(root).push(JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" })));
			}
			sources.reverse();
		}
		for (const [root, samples] of runs) {
			const results = {};
			for (const key of Object.keys(samples[0])) {
				const values = samples.map(sample => sample[key]).sort((a, b) => a - b);
				results[key] = { median: values[2], max: values[4] };
			}
			console.log(JSON.stringify({ root: basename(root), size, results, samples }));
		}
	}
}
