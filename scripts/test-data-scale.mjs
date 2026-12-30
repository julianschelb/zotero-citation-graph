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
	const { model, resolver, zotero, cache, Paper } = fixture();
	const size = 50;
	for (let id = 1; id <= size; id++) cache(new Paper(id), id === 1 ? [] : ["W" + (id - 1)]);
	model.MAX_EDGES = size - 2;
	let reads = 0, loaded = 0;
	const readMetadata = resolver.meta.bind(resolver);
	resolver.meta = paper => { reads++; return readMetadata(paper); };
	zotero.Items.loadDataTypes = async batch => { loaded += batch.length; };
	const graph = await model.build(library);
	assert.equal(graph.citationOnly, true, "one citation more than the detailed graph may hold");
	assert.equal(graph.relations.citation.length, size - 1);
	assert.equal(reads, size, "the compact graph reuses the papers already read");
	assert.equal(loaded, size);
}
console.log("ok - a graph over its relation budget does not read its papers a second time");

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
	const { resolver, zotero, cache, Paper } = fixture();
	const source = new Paper(1), target = new Paper(2, [], { DOI: "10.0000/target" });
	const children = [3, 4, 5].map(id => new Paper(id, [], { isRegularItem: () => false }));
	const foreign = new Paper(6, [], { libraryID: 2, isRegularItem: () => false });
	cache(source, [], { s2: { references: [{ doi: target.DOI }] } });
	const first = await resolver.libraryEdges(1);
	for (const event of ["add", "modify", "trash", "refresh"]) {
		resolver.itemsChanged(event, [...children, foreign].map(child => child.id));
	}
	assert.equal(await resolver.libraryEdges(1), first, "a highlight, attachment or note is not in the index");

	// One paper among them, or an item nobody can identify, still drops it.
	resolver.itemsChanged("modify", [children[0].id, target.id]);
	const second = await resolver.libraryEdges(1);
	assert.notEqual(second, first);
	resolver.itemsChanged("delete", [children[0].id, 9999]);
	assert.equal(resolver._libraryIndex.size, 0);
	const third = await resolver.libraryEdges(1);
	const get = zotero.Items.get;
	zotero.Items.get = () => { throw new Error("Item 3 not yet loaded"); };
	resolver.itemsChanged("modify", [children[0].id]);
	zotero.Items.get = get;
	assert.notEqual(await resolver.libraryEdges(1), third);
}
console.log("ok - changes to highlights, attachments and notes keep the library index, unknown items drop it");

// Fifty library changes, 5 ms apart, arrive while a reader waits for the index.
// A scan of the library takes 8 ms on the simulated clock.
{
	const { resolver, zotero, cache, Paper } = fixture();
	const source = new Paper(1), target = new Paper(2, [], { DOI: "10.0000/target" });
	cache(source, [], { s2: { references: [{ doi: target.DOI }] } });
	const timers = [];
	let clock = 0, scans = 0, edges;
	resolver.sleep = ms => new Promise(resolve => timers.push({ due: clock + ms, resolve }));
	const advance = async ms => {
		for (const end = clock + ms; clock < end;) {
			clock++;
			for (const timer of timers.filter(timer => timer.due <= clock)) {
				timers.splice(timers.indexOf(timer), 1);
				timer.resolve();
			}
			await new Promise(resolve => setImmediate(resolve));
		}
	};
	const getAll = zotero.Items.getAll;
	zotero.Items.getAll = async lib => {
		scans++;
		await resolver.sleep(8);
		return getAll(lib);
	};
	resolver.libraryEdges(1).then(result => { edges = result; });
	for (let change = 0; change < 50; change++) {
		await advance(5);
		resolver.itemsChanged("modify", [target.id]);
	}
	assert.equal(edges, undefined, "no answer from a library that is still changing");
	await advance(300);
	assert.equal(edges.citedBy.get(target.id)[0], source);
	assert.equal(scans, 2, "one scan that the burst overtook and one after it");
}
console.log("ok - a burst of library changes does not restart the identity scan for each change");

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

// The picker is explicit. Neither its selection limit nor the write guard
// should truncate the set of IDs that can be read in a graph.
{
	const { model, Paper } = fixture();
	let created = 0;
	for (const count of [0, 1, 2, 49, 100, 101, 500, 501, 1500, 2500, 2501]) {
		while (created < count) new Paper(++created);
		const ids = Array.from({ length: count }, (_, index) => String(index + 1));
		for (const mode of ["auto", "detail"]) {
			const graph = await model.build(library, { mode });
			assert.deepEqual(Array.from(graph.nodes, node => node.id), ids);
			assert.equal(!!graph.citationOnly, count > 2500);
			assert.equal(graph.relations.citation.length, 0);
		}

		const picker = await model.build(library, { mode: "overview" });
		if (count < 2) assert.equal(picker.nodes.length, count);
		else {
			assert.equal(picker.reason, "overview");
			assert.equal(picker.total, count);
			assert.equal(picker.nodes.length, 0);
			assert.ok(!("relations" in picker), "a picker cannot expose a partial graph");
		}
		const page = await model.searchScope(library, "", { filters: {} });
		assert.equal(page.matchIDs.length, count <= 500 ? count : 0);
		assert.equal(await model.checkIDsInScope(library, ids), count > 0 && count <= model.MAX_GRAPH_PAPERS);
	}
}
console.log("ok - graph access, picker selections and write validation have independent limits");

// An exhausted analysis budget drops all optional layers together.
// Even if citations alone exceed that budget, none may be lost.
function assertCitationFallback(graph, original) {
	assert.equal(graph.citationOnly, true);
	assert.deepEqual(Array.from(graph.nodes, node => node.id), ["1", "2"]);
	assert.deepEqual(graph.relations.citation, original.relations.citation);
	for (const layer of ["coauthor", "related", "coupling"]) assert.equal(graph.relations[layer].length, 0);
}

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
	assert.ok(!atLimit.citationOnly);
	assert.equal(atLimit.relations[kind].length, 1, kind);
	model.MAX_EDGES = 0;
	assertCitationFallback(await model.build(library), atLimit);
	if (kind === "coupling") {
		model.MAX_EDGES = 1;
		model.MAX_PAIR_VISITS = 3;
		assert.equal((await model.build(library)).relations.coupling.length, 1);
		model.MAX_PAIR_VISITS = 2;
		assertCitationFallback(await model.build(library), atLimit);
	}
}
console.log("ok - every analysis budget preserves all citations and drops incomplete optional layers");
