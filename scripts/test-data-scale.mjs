#!/usr/bin/env node
// Count work at scale boundaries. Absolute timings belong to bench-model.mjs.
import assert from "node:assert/strict";
import { fixture, library } from "./model-fixture.mjs";

{
	const { model, resolver, cache, Paper } = fixture();
	const size = 1500;
	for (let id = 1; id <= size; id++) {
		const paper = new Paper(id);
		cache(paper, id === 1 ? [] : ["W" + (id - 1)], resolver.meta(paper));
	}
	let reads = 0;
	const readMetadata = resolver.meta.bind(resolver);
	resolver.meta = paper => { reads++; return readMetadata(paper); };
	const graph = await model.build(library);
	assert.equal(graph.nodes.length, size);
	assert.equal(graph.relations.citation.length, size - 1);
	assert.equal(reads, size, "read the full identity of each paper once per graph");
}
console.log("ok - identity-bearing caches reuse metadata across every graph phase");

{
	const { model, resolver, Paper, cache } = fixture();
	const papers = Array.from({ length: 10 }, (_, index) => new Paper(index + 1));
	for (const paper of papers) cache(paper, papers.map(other => "W" + other.id));
	// Scale the budget down to exercise both sides of the production memory limit.
	resolver.MAX_INDEX_REFERENCES = 100;
	const [target, other] = papers;
	const visit = resolver.visitCitations.bind(resolver);
	let scans = 0;
	resolver.visitCitations = (...args) => { scans++; return visit(...args); };
	await model.neighbours(target);
	await model.neighbours(other);
	assert.equal(scans, 10);
	resolver.MAX_INDEX_REFERENCES = 99;
	resolver._libraryIndex.clear();
	scans = 0;
	const [first, second] = await Promise.all([model.neighbours(target), model.neighbours(target)]);
	assert.equal(first.cites.length, 9);
	assert.equal(second.citedBy.length, 9);
	await model.neighbours(target);
	assert.equal(scans, 10, "parallel and repeated dense queries share the latest paper");
	await model.neighbours(other);
	await model.neighbours(target);
	assert.equal(scans, 30, "keep at most one dense neighbourhood");
	other.deleted = true;
	resolver.itemsChanged("modify", [other.id]);
	assert.equal((await model.neighbours(target)).citedBy.length, 8);
	cache(target, []);
	assert.equal((await model.neighbours(target)).cites.length, 0);
}
console.log("ok - dense neighbourhood reuse remains bounded and observes library and cache changes");

{
	const { model, Paper, collection } = fixture();
	const index = {};
	for (let id = 1; id <= 1000; id++) new Paper(id, [collection("Branch " + id)]);
	const page = (offset, summaryRevision, filters = {}) =>
		model.searchScope(library, "", { index, offset, filters, summaryRevision });
	const first = await page(0);
	assert.equal(first.facets.groups.length, 1000);
	assert.ok(Number.isSafeInteger(first.summaryRevision));
	const second = await page(100, first.summaryRevision);
	assert.equal(second.items[0].id, "101");
	assert.equal(second.facets, undefined, "already displayed groups stay on the page");
	assert.equal(second.summaryRevision, first.summaryRevision);
	assert.equal((await page(200)).facets.groups.length, 1000, "a lost acknowledgement resends the counts");
	const filtered = await page(0, first.summaryRevision, { year: "1901" });
	assert.ok(filtered.facets);
	assert.notEqual(filtered.summaryRevision, first.summaryRevision);

	// After notifier invalidation an old page can acknowledge the previous index.
	const replacement = await model.searchScope(library, "", { index: {}, filters: {}, summaryRevision: first.summaryRevision });
	assert.notEqual(replacement.summaryRevision, first.summaryRevision);
	assert.ok(replacement.facets);
}
console.log("ok - paging skips only acknowledged counts for the same query revision");

{
	const { model, counters, Paper } = fixture();
	for (let id = 1; id <= 100; id++) new Paper(id, [], { numAttachments: () => 1 });
	assert.equal(await model.build(library, { shouldCancel: () => true }), null);
	assert.equal(counters.attachments, 0);
	const cancelled = await model.build(library, { shouldCancel: () => counters.attachments > 0 });
	assert.equal(cancelled, null);
	assert.equal(counters.attachments, 16, "cancel before the second attachment batch");
	const complete = await model.build(library);
	assert.equal(complete.nodes.length, 100);
}
console.log("ok - superseded or closed graph builds stop between attachment batches");

function assertLimited(graph, count, reason) {
	assert.equal(graph.reason, reason);
	assert.equal(graph.total, count);
	assert.equal(graph.nodes.length, 0);
	assert.ok(!("relations" in graph), "a limited response cannot expose a partial graph");
}

// Automatic overview, selection size and the hard cap have different meanings.
// Check an empty library and both sides of each boundary with the same records.
{
	const { model, Paper } = fixture();
	let created = 0;
	for (const count of [0, 1, 49, 100, 101, 500, 501, 1500, 2500, 2501]) {
		while (created < count) new Paper(++created);
		const graph = await model.build(library, { mode: "auto" });
		if (count <= 100) assert.equal(graph.nodes.length, count);
		else assertLimited(graph, count, count > 2500 ? "items" : "overview");

		const detail = await model.build(library);
		if (count <= 2500) assert.equal(detail.nodes.length, count);
		else assertLimited(detail, count, "items");
		const page = await model.searchScope(library, "", { filters: {} });
		assert.equal(page.matchIDs.length, count <= 500 ? count : 0);
	}
}
console.log("ok - opening, selecting and drawing have independent size limits");

// Each relation type consumes the same budget. One extra pair must
// switch the whole response to the overview, with no incomplete edge lists.
for (const kind of ["citation", "coauthor", "related", "coupling"]) {
	const { model, Paper, cache } = fixture();
	const first = new Paper(1, [], { firstCreator: "Lee" });
	const second = new Paper(2, [], { firstCreator: "Davis" });
	if (kind === "coauthor") second.firstCreator = first.firstCreator;
	if (kind === "related") first.relatedItems = [second.key];
	const common = kind === "coupling" ? ["A", "B", "C"] : [];
	cache(first, common);
	cache(second, kind === "citation" ? ["W1"] : common);
	model.MAX_EDGES = 1;
	const atLimit = await model.build(library);
	assert.equal(atLimit.relations[kind].length, 1, kind);
	model.MAX_EDGES = 0;
	assertLimited(await model.build(library), 2, "edges");
	if (kind === "coupling") {
		model.MAX_EDGES = 1;
		model.MAX_PAIR_VISITS = 3;
		assert.equal((await model.build(library)).relations.coupling.length, 1);
		model.MAX_PAIR_VISITS = 2;
		assertLimited(await model.build(library), 2, "edges");
	}
}
console.log("ok - each relation and shared reference budget returns a full graph or none");
