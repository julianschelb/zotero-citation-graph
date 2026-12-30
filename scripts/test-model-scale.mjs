#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, library } from "./model-fixture.mjs";

const selection = (...ids) => ({ type: "items", itemIDs: ids, libraryID: 1 });
const scopeOf = collection => ({ type: "collection", id: collection.id });
const pairs = edges => Array.from(edges, e => e.s + ">" + e.t).sort();

// L01–02. The expected graph is hand-written independently of either catalogue.
{
	const { model, collection, Paper, cache } = fixture();
	const root = collection("Methods");
	const scope = scopeOf(root);
	const left = collection("Left", root), right = collection("Right", root);
	assert.equal((await model.build(scope)).nodes.length, 0);
	const a = new Paper(1, [left], { relatedItems: ["00000003"] });
	assert.equal((await model.build(scope)).nodes.length, 1);
	const b = new Paper(2, [right, left]);
	const c = new Paper(3, [right]);
	const d = new Paper(4, [collection("Other")]);
	cache(a, [], { s2: { id: "S1" } });
	cache(b, ["W1", "W4", "E", "E", "W2"], { s2: { id: "S2", references: [{ paperId: "S1" }] } });
	cache(c, ["W1", "W2", "E"]);
	cache(d, []);
	const graph = await model.build(scope);
	assert.equal(graph.nodes.length, 3);
	assert.equal(graph.nodes.find(n => n.id === "2").group, "Left");
	assert.deepEqual(pairs(graph.relations.citation), ["1>2", "1>3", "2>3"]);
	assert.deepEqual(pairs(graph.relations.related), ["1>3"]);
	assert.deepEqual([...graph.relations.citation.find(e => e.t === "2").via], ["openalex", "semanticscholar"]);
	assert.equal(graph.missing, 1);
	const { cites, citedBy, outside } = await model.neighbours(b);
	assert.deepEqual(Array.from(cites, it => it.id), [1, 4]);
	assert.deepEqual(Array.from(citedBy, it => it.id), [3]);
	assert.deepEqual([...outside], ["E"]);
	cache(new Paper(5, [right]), [], { openalex: { id: "E" } });
	assert.equal((await model.build(scope)).missing, 0);
	assert.equal((await model.neighbours(b)).outside.length, 0);
}
console.log("ok - hand-checked citation direction, scope, provenance, duplicates and missing works");

// L03. The same 49 records without a cache, with partial answers and fully seeded.
{
	const data = JSON.parse(readFileSync(new URL("../dev/sample-library.json", import.meta.url), "utf8"));
	const { model, Paper, collection, cache, resolver } = fixture();
	const root = collection(data.name);
	const groups = new Map(data.groups.map(group => [group, collection(group, root)]));
	const papers = data.items.map((spec, i) => {
		const paper = new Paper(i + 1, [groups.get(spec.group)], {
			title: spec.title, firstCreator: spec.authors[0], DOI: spec.doi, date: String(spec.year)
		});
		paper.getCreators = () => spec.authors.map(name => {
			const [lastName, firstName] = name.split(", ");
			return { lastName, firstName, creatorTypeID: 1 };
		});
		return paper;
	});
	const gector = papers.find(paper => paper.title.startsWith("GECToR"));
	assert.equal((await model.build(library)).unresolved, 49);
	assert.equal((await model.searchScope(library, "Neubig")).matches, 3);
	const seed = paper => cache(paper, [], { openalex: data.items[paper.id - 1].openalex });
	papers.slice(0, 20).forEach(seed);
	assert.equal((await model.build(scopeOf(root))).unresolved, 29);
	papers.slice(20).forEach(seed);
	for (const scope of [scopeOf(root), selection(...papers.map(p => p.id)), library]) {
		const graph = await model.build(scope);
		assert.ok(!graph.unresolved);
		assert.equal(graph.nodes.length, 49);
		assert.equal(graph.relations.citation.filter(e => Number(e.s) === gector.id).length, 6);
	}
	for (const budget of [500000, 1]) {
		resolver.MAX_INDEX_REFERENCES = budget;
		resolver._libraryIndex.clear();
		const { cites, citedBy } = await model.neighbours(gector);
		assert.equal(cites.length, 3);
		assert.equal(citedBy.length, 6);
	}
	gector.deleted = true;
	resolver._libraryIndex.clear();
	const graph = await model.build(library);
	assert.equal(graph.nodes.length, 48);
	assert.ok(!graph.relations.citation.some(e => [e.s, e.t].includes(String(gector.id))));
}
console.log("ok - sample library coverage, secondary authors and dense on-demand navigation");

// L04–07. Deep descendants, a wide tree, a real Unfiled collection and repeated names.
{
	const { model, collection, Paper, counters, items } = fixture();
	const root = collection("Unfiled");
	const first = collection("Unfiled", root);
	const second = collection("Unfiled", root);
	let leaf = first;
	for (let n = 0; n < 200; n++) leaf = collection("Nested", leaf);
	for (let n = 0; n < 1000; n++) collection("Empty " + n, root);
	new Paper(1, [root]);
	new Paper(2, [leaf]);
	new Paper(3, [second, ...root.children.slice(2, 22)]);
	new Paper(4);
	const graph = await model.build(scopeOf(root));
	assert.equal(graph.nodes.length, 3);
	assert.equal(new Set(graph.nodes.map(n => n.group)).size, 3);
	assert.equal((await model.build(library)).groups.length, 2);
	counters.paperVisits = 0;
	assert.equal((await model.build(selection(2))).nodes.length, 1);
	assert.equal(counters.paperVisits, 0, "selection should not enumerate unrelated collections");
	const pair = selection(1, 2);
	const key = model.scopeKey(pair);
	items.delete(2);
	assert.equal(model.scopeKey(pair), key, "live desk key must not shrink");
	assert.notEqual(model.scopeKey(selection(1, 2)), model.scopeKey(selection(1)), "restored selection cannot overwrite another desk");
}
console.log("ok - deep, wide and duplicate collection paths, selection isolation, stable desk identity");

{
	const { model, collection, Paper, counters } = fixture();
	const root = collection("Large");
	for (let n = 1; n <= 10000; n++) new Paper(n, [root], { numAttachments: () => 1 });
	const expected = root.items.map(String);
	for (const scope of [library, scopeOf(root), selection(...root.items)]) {
		const graph = await model.build(scope);
		assert.equal(graph.citationOnly, true);
		assert.deepEqual(Array.from(graph.nodes, node => node.id), expected);
		assert.equal(counters.attachments, 0);
	}
	const page = await model.searchScope(library, "", { offset: 9997 });
	assert.deepEqual(Array.from(page.items, row => row.id), ["9998", "9999", "10000"]);
	const match = await model.searchScope(library, " toPIC   author 9998 ");
	assert.equal(match.matches, 1);
	assert.equal(match.items[0].id, "9998");
	assert.equal(await model.searchScope(library, "a", { shouldCancel: () => true }), null);
	assert.ok(await model.checkIDsInScope(library, ["1", "10000"]));
	assert.ok(!await model.checkIDsInScope(library, ["1", "10001"]));
	assert.ok(!await model.checkIDsInScope(library, ["1", "1"]));
}
console.log("ok - large library, collection and selection IDs, pagination, cancellation and membership checks");

// L05. An unfiled library stays browsable far beyond the item write guard.
{
	const { model, Paper, items, counters, zotero } = fixture();
	let loaded = 0;
	const loadDataTypes = zotero.Items.loadDataTypes;
	zotero.Items.loadDataTypes = async (batch, types) => {
		if (items.size > model.MAX_ITEMS) {
			assert.ok(batch.length <= 512);
			assert.deepEqual([...types], ["itemData", "collections"]);
		}
		else assert.equal(types, undefined, "load complete metadata through the item budget");
		loaded += batch.length;
	};
	for (const size of [2500, 2501, 5000, 10000, 25000, 50000, 100000]) {
		for (let i = items.size; i < size; i++) new Paper(i + 1);
		loaded = 0;
		const graph = await model.build(library);
		assert.equal(loaded, size, "read each paper once");
		assert.equal(!!graph.citationOnly, size > model.MAX_ITEMS);
		const visible = Math.min(size, model.MAX_GRAPH_PAPERS);
		assert.equal(graph.nodes.length, visible);
		assert.equal(graph.total ?? visible, size);
		assert.ok(graph.nodes.every((node, i) => node.id === String(i + 1)));
		assert.deepEqual([...graph.groups], ["Unfiled"]);
		assert.equal(graph.unresolved, visible);
	}
	assert.equal(counters.attachments, 0);
	loaded = 0;
	assert.equal(await model.build(library, { shouldCancel: () => loaded >= 1024 }), null);
	assert.equal(loaded, 1024, "stop the cancelled graph before the third batch");
	zotero.Items.loadDataTypes = loadDataTypes;
	let batches = 0;
	const cancel = () => ++batches === 4;
	assert.equal(await model.searchScope(library, "unknown", { shouldCancel: cancel }), null);
	assert.equal(batches, 4);
}
console.log("ok - unfiled graphs through 100k items, bounded reads and cancellation during builds and searches");

// L08/F01. Dense graphs retain both directions even after pair analysis stops.
{
	const { model, Paper, cache, analysis } = fixture();
	const papers = Array.from({ length: 61 }, (_, i) => new Paper(i + 1, [], { firstCreator: "Müller" }));
	for (const n of [59, 60, 61]) assert.equal(model.coauthorEdges(papers.slice(0, n)).length, n > 60 ? 0 : n * (n - 1) / 2);
	const nodes = [{ id: "1", year: 2000 }, { id: "2", year: 2000 }, { id: "3" }];
	const depth = analysis.depths(nodes, [{ s: "1", t: "2" }, { s: "2", t: "1" }]);
	assert.equal(depth.get("2"), 1);
	assert.equal(depth.get("3"), 0);
	for (let id = 62; id <= 180; id++) papers.push(new Paper(id));
	const refs = papers.map(p => "W" + p.id);
	for (const p of papers) cache(p, refs);
	const dense = await model.build(library);
	assert.equal(dense.citationOnly, true);
	const links = pairs(dense.relations.citation);
	assert.equal(links.length, papers.length * (papers.length - 1));
	assert.equal(new Set(links).size, links.length);
	assert.ok(dense.relations.citation.every(edge => edge.s !== edge.t));
	const pair = await model.build(selection(1, 2));
	assert.ok(!pair.citationOnly);
	assert.deepEqual(pairs(pair.relations.citation), ["1>2", "2>1"]);
}
console.log("ok - author threshold, cyclic citations, undated items and complete dense citation sets");

{
	const { model, Paper, cache, analysis } = fixture();
	const center = new Paper(1, [], { date: "" });
	cache(center, []);
	for (let i = 2; i <= 121; i++) {
		const start = 2 + Math.floor((i - 2) / 20) * 20;
		const cluster = Array.from({ length: 20 }, (_, j) => "W" + (start + j));
		if (i === start) cluster.push("W1");
		cache(new Paper(i, [], { date: "" }), cluster);
	}
	const graph = await model.build(library);
	assert.equal(graph.relations.citation.length, 6 * (20 * 19 + 1));
	assert.equal((await model.neighbours(center)).citedBy.length, 6);
	assert.ok(graph.nodes.every(node => node.year === null));
	assert.equal(analysis.depths(graph.nodes, graph.relations.citation).get("121"), 20);
}
console.log("ok - six dense undated clusters share a single hub without false self-citations");

// L09–10. Reordering input must never choose between two papers with conflicting identities.
{
	const { model, resolver, analysis, Paper, cache } = fixture();
	assert.notEqual(model.authorKey({ lastName: "李" }), model.authorKey({ lastName: "张" }));
	assert.notEqual(model.authorKey({ lastName: "أحمد" }), model.authorKey({ lastName: "فاطمة" }));
	assert.ok(analysis.terms("量子 物理").has("量子"));
	assert.ok(analysis.words("архив").includes("архив"));
	assert.equal(resolver.normTitle("Café"), resolver.normTitle("Cafe\u0301"));
	const title = "The title shared across two editions";
	const a = new Paper(1, [], { title, date: "1970", DOI: "https://doi.org/10.0000/ABC" });
	const b = new Paper(2, [], { title, date: "2019", DOI: "doi:10.0000/abc" });
	const c = new Paper(3);
	cache(a, [], { openalex: { id: "A", ids: ["A", "B", "shared"] }, s2: { id: "S1" } });
	cache(b, [], { openalex: { id: "B", ids: ["B", "shared"] } });
	cache(c, ["B", "shared"], { s2: { references: [{ paperId: "other", doi: "10.0000/abc", title }] } });
	for (const order of [[a, b, c], [c, b, a]]) {
		const links = resolver.buildEdges(order);
		assert.equal(links.length, 1);
		assert.equal(links[0].source, 2, "direct ID wins over alias");
		assert.deepEqual([...links[0].via], ["openalex"]);
	}
	b.DOI = "10.0000/b";
	cache(c, [], { s2: { references: [{ paperId: "S1", doi: b.DOI }, { title, year: 2020 }] } });
	assert.equal(resolver.buildEdges([a, b, c]).length, 0, "conflicting IDs or duplicate titles");
	assert.equal(resolver.buildEdges([a, c]).length, 0, "mismatched year and DOI");
	const uncached = new Paper(4, [], { DOI: "10.0000/uncached" });
	cache(c, [], { s2: { references: [{ doi: uncached.DOI }] } });
	assert.equal((await model.neighbours(uncached)).citedBy[0], c);
}
console.log("ok - Unicode names, DOI/title ambiguity, aliases, metadata conflicts and uncached targets");

// L11. Older versions treated some tags as reading states. They are ordinary tags now.
{
	const { model, Paper } = fixture();
	const tags = ["existing", "status:read", "review:pending"];
	const one = new Paper(1, [], { tags: Object.freeze(tags) });
	new Paper(3, [], { libraryID: 2, key: one.key, tags: ["shared"] });
	const graph = await model.build(selection(1));
	assert.deepEqual([...graph.nodes[0].tags], tags);
	assert.equal("status" in graph.nodes[0], false);
	assert.equal("statuses" in graph || "statusPrefix" in graph, false);
	assert.ok(!await model.checkIDsInScope(selection(1, 3), [3]));
}
console.log("ok - Zotero tags remain intact and scoped to their library");

// F02. Brute-force small reference sets with the original strongest-first rule.
function expectedLinks(lists) {
	const eligible = id => lists.filter(list => list.includes(id)).length <= Math.max(12, lists.length / 2);
	const candidates = [];
	for (let i = 0; i < lists.length; i++) {
		for (let j = i + 1; j < lists.length; j++) {
			const n = lists[i].filter(id => lists[j].includes(id) && eligible(id)).length;
			const weight = n / Math.sqrt(lists[i].length * lists[j].length);
			if (n >= 3 && weight >= 0.1) candidates.push({ s: String(i + 1), t: String(j + 1), n, w: Math.round(weight * 1000) / 1000 });
		}
	}
	const degrees = Array(lists.length + 1).fill(0);
	return candidates.sort((a, b) => b.w - a.w || a.s - b.s || a.t - b.t).filter(({ s, t }) => {
		if (degrees[s] >= 5 && degrees[t] >= 5) return false;
		degrees[s]++;
		degrees[t]++;
		return true;
	});
}

function verifyCoupling(lists) {
	const { model, Paper, cache } = fixture();
	const items = lists.map((refs, i) => {
		const paper = new Paper(i + 1);
		cache(paper, refs);
		return paper;
	});
	for (const order of [items, [...items].reverse()]) {
		assert.deepEqual(structuredClone(model.couplingEdges(order)), expectedLinks(lists));
	}
}

for (const n of [2, 3, 4]) {
	for (const length of [29, 30, 31]) {
		verifyCoupling(["A", "B"].map(key => Array.from({ length }, (_, i) => (i < n ? "same" : key) + i)));
	}
}
for (const count of [12, 13, 14, 15]) {
	verifyCoupling(Array.from({ length: 28 }, (_, i) => i < count ? ["a", "b", "c"] : []));
}
for (let seed of [42, 137, 809]) {
	const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32);
	const refs = Array.from({ length: 28 }, (_, i) => "ext" + i);
	verifyCoupling(Array.from({ length: 41 }, () => refs.filter(() => random() < 0.35)));
}
console.log("ok - independent coupling oracle, threshold ties, order and three seeded samples");

// F03. Preflight 12,497,500 pairs without building a table for them.
{
	const { model, Paper, cache } = fixture();
	const papers = Array.from({ length: 10000 }, (_, i) => new Paper(i + 1));
	const budget = { maxPairs: model.MAX_PAIR_VISITS };
	for (const ids of [["hub"], ["hub", "also", "shared"]]) {
		for (let i = 0; i <= 5000; i++) cache(papers[i], i < 5000 ? ids : []);
		assert.equal(model.couplingEdges(papers, budget), null);
		cache(papers[5000], ids);
		assert.equal(model.couplingEdges(papers, budget).length, 0);
	}
	for (let i = 0; i < 1250; i++) cache(papers[i], ["a", "b", "c", "d", "e", "f", "g"]);
	const dense = papers.slice(0, 2500);
	assert.equal(model.couplingEdges(dense, budget), null, "the seven shared references exceed the pair budget");
	const graph = await model.build(selection(...dense.map(paper => paper.id)));
	assert.equal(graph.citationOnly, true);
	assert.equal(graph.nodes.length, dense.length);
	assert.equal(graph.relations.coupling.length, 0);
	model.couplingEdges = () => assert.fail("oversized scopes should skip pair analysis entirely");
	assert.equal((await model.build(library)).citationOnly, true);
}
console.log("ok - half-library hubs and dense scopes are checked before expanding candidate pairs");

// A weak match in one collection may have a stronger owner in another.
{
	const { model, Paper, collection, cache } = fixture();
	const root = collection("Only A and B");
	const a = new Paper(1, [root]), b = new Paper(2, [root]), c = new Paper(3);
	cache(a, [], { openalex: { id: "W1", ids: ["W1", "W3"] } });
	cache(b, ["W3"]);
	cache(c, []);
	for (const scope of [scopeOf(root), selection(2, 1)]) {
		assert.deepEqual(pairs((await model.build(scope)).relations.citation), []);
	}
	assert.deepEqual(pairs((await model.build(library)).relations.citation), ["3>2"]);
	assert.deepEqual(Array.from((await model.neighbours(b)).cites, it => it.id), [3]);
	cache(a, [], { openalex: { id: "W3" } });
	assert.deepEqual(pairs((await model.build(scopeOf(root))).relations.citation), []);
	assert.equal((await model.neighbours(b)).cites.length, 0);
	cache(a, []);

	// An identical title alone is ambiguous. A unique provider ID wins.
	c.title = a.title;
	cache(c, [], { s2: { id: "S3" } });
	for (const paperId of ["unknown", "S3"]) {
		cache(b, [], { s2: { references: [{ title: a.title, paperId }] } });
		assert.deepEqual(pairs((await model.build(scopeOf(root))).relations.citation), []);
		const expected = paperId === "S3" ? [3] : [];
		assert.deepEqual(Array.from((await model.neighbours(b)).cites, it => it.id), expected);
	}
}
console.log("ok - hidden primary records and ambiguous titles cannot redirect a scoped citation");

// A native filter hides W3, whose primary ID takes precedence over W1's alias.
// Both paths into the compact graph must preserve that distinction.
{
	const { model, Paper, cache } = fixture();
	cache(new Paper(1), [], { openalex: { id: "W1", ids: ["W1", "W3"] } });
	cache(new Paper(2), ["W3", "W4"]);
	cache(new Paper(3), []);
	cache(new Paper(4), []);
	const resultIDs = new Set([1, 2, 4]);
	model.MAX_EDGES = 0;
	for (const threshold of [3, 2]) {
		model.MAX_ITEMS = threshold;
		const graph = await model.build(library, { resultIDs });
		assert.ok(graph.citationOnly);
		assert.deepEqual(pairs(graph.relations.citation), ["4>2"]);
	}
}
console.log("ok - filtered library identities survive both compact graph paths");

// A restored tab can open while its group library is still loading.
{
	const { model, resolver, zotero, Paper, cache } = fixture();
	const a = new Paper(1), b = new Paper(2);
	cache(a, []);
	cache(b, ["W1"]);
	const key = model.scopeKey(selection(1, 2));
	const { get, getByLibraryAndKey } = zotero.Items;
	const unloaded = () => { throw new zotero.Exception.UnloadedDataException("Item 1 not yet loaded"); };
	zotero.Items.get = unloaded;
	zotero.Items.getByLibraryAndKey = unloaded;
	const pair = selection(1, 2);
	assert.equal(model.scopeKey(pair), key, "a selection keeps its desk before its items are loaded");
	assert.deepEqual(pairs((await model.build(pair)).relations.citation), ["1>2"]);
	assert.deepEqual(Array.from((await model.neighbours(b)).cites, it => it.id), [1]);

	// Any other failure is reported instead of being read around.
	const locked = () => { throw new Error("database is locked"); };
	zotero.Items.get = locked;
	await assert.rejects(model.build(pair), /database is locked/);
	zotero.Items.get = get;
	zotero.Items.getByLibraryAndKey = locked;
	resolver._libraryIndex.clear();
	await assert.rejects(model.neighbours(b), /database is locked/);
	zotero.Items.getByLibraryAndKey = getByLibraryAndKey;
	assert.equal((await model.neighbours(b)).cites.length, 1);
}
console.log("ok - items of a library that is still loading are read asynchronously, other errors surface");
