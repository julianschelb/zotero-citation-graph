#!/usr/bin/env node
// Run the native graph's model and tab session against simulated library data.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture, library } from "./model-fixture.mjs";

{
	const { model, Paper, counters } = fixture();
	let created = 0;
	for (const count of [0, 1, 100, 101, 500, 501, 2500, 2501]) {
		while (created < count) new Paper(++created, [], { numAttachments: () => 1 });
		const before = counters.attachments;
		const graph = await model.build(library, { mode: "auto" });
		assert.equal(graph.nodes.length, count);
		assert.equal(!!graph.citationOnly, count > 2500);
		assert.equal(counters.attachments - before, count > 2500 ? 0 : count);
	}
	const selected = await model.build(library, { mode: "overview" });
	assert.equal(selected.reason, "overview");
	assert.equal(selected.total, 2501);
}
console.log("ok - graphs open at every threshold and the picker is opt-in");

// A crowded viewport changes the drawing, not the underlying papers. Test
// a full-sized scope with every relation layer and real sidebar fields.
{
	const { model, Paper, collection, cache } = fixture();
	const folder = collection("Methods");
	const author = { firstCreator: "García", itemType: "journalArticle" };
	const first = new Paper(1, [folder], {
		...author, publicationTitle: "Journal of Methods", abstractNote: "Paper abstract",
		tags: ["review"], getNotes: () => [11, 12], numAttachments: () => 1,
		getBestAttachment: async () => ({ id: 7001, key: "PDF1", isPDFAttachment: () => true })
	});
	const second = new Paper(2, [folder], { ...author, relatedItems: [first.key] });
	const shared = ["A", "B", "C"];
	cache(first, shared);
	cache(second, ["W1", ...shared]);
	for (let id = 3; id <= 2500; id++) {
		const paper = new Paper(id, [folder]);
		if (id <= 125) cache(paper, ["A"]);
	}

	const scope = { type: "collection", id: folder.id };
	const graph = await model.build(scope, { mode: "auto" });
	assert.ok(!graph.citationOnly);
	assert.equal(graph.nodes.length, 2500);
	for (const layer of ["citation", "related", "coauthor", "coupling"]) {
		assert.deepEqual(Array.from(graph.relations[layer], edge => [edge.s, edge.t]), [["1", "2"]], layer);
	}
	const node = graph.nodes[0];
	assert.equal(node.venue, "Journal of Methods");
	assert.equal(node.abstract, "Paper abstract");
	assert.equal(node.authors[0], "García, A");
	assert.equal(node.pdf.id, "7001");
	assert.equal(node.notes, 2);
	assert.deepEqual([...node.tags], ["review"]);
	assert.equal(graph.missing, 1);
}
console.log("ok - the full 2,500-paper budget retains relations, attachments and metadata");

function tabFor(model, scope) {
	const context = vm.createContext({ CitationGraphModel: model });
	loadScript(context, "src/graphTabSession.js");
	return new context.CitationGraphTabSession({ schedulePDFRead() {} }, { scope });
}

for (const count of [3000, 10000]) {
	const { model, Paper, collection, cache, zotero } = fixture();
	const folders = Array.from({ length: 12 }, (_, i) => collection("Lab " + (i + 1)));
	const expensive = () => assert.fail("Unexpected pair analysis, attachment, or bibliography lookup");
	for (let id = 1; id <= count; id++) {
		const paper = new Paper(id, [folders[(id - 1) % 12]], {
			getBestAttachment: expensive, getTags: expensive, getNotes: expensive, getCreators: expensive,
			itemType: "journalArticle", date: "2019", firstCreator: "García et al."
		});
		const references = Array.from({ length: 12 }, (_, i) => "W" + ((id + i) % count + 1));
		cache(paper, [...references, references[0], "W" + id]);
	}
	model.buildRelations = model.findPDF = model.missingWorks = expensive;
	zotero.Items.loadDataTypes = async (batch, types) => {
		assert.ok(batch.length <= 512);
		assert.deepEqual([...types], ["itemData", "collections"]);
	};
	const session = tabFor(model, library);
	const start = Date.now();
	const graph = await session.buildGraph();
	const elapsed = Date.now() - start;
	assert.equal(graph.citationOnly, true);
	assert.equal(graph.nodes.length, count);
	assert.equal(graph.groups.length, 12);
	assert.equal(graph.unresolved, 0);
	assert.equal(graph.incomplete, 0);
	assert.equal(graph.nodes[0].group, "Lab 1");
	assert.equal(graph.nodes[0].first_author, "García");
	assert.equal(graph.nodes[0].authors.join(" "), "García et al.");
	assert.equal(graph.nodes[0].tags.join(" "), "");
	assert.equal(graph.nodes[0].year, 2019);
	assert.equal(graph.nodes[0].title, "Article about a distinct topic 1");
	assert.equal(graph.nodes[0].type, "journalArticle");
	assert.equal(graph.relations.citation.length, count * 12);
	for (const layer of ["coauthor", "coupling", "related"]) assert.equal(graph.relations[layer].length, 0);
	assert.equal(session.paperID(String(count)), count, "last item still opens in the native pane");
	assert.throws(() => session.paperID(String(count + 1)));
	assert.equal((await session.buildGraph("overview")).total, count);
	assert.throws(() => session.paperID("1"), "opening the picker revokes stale permissions");
	assert.equal((await session.buildGraph("detail")).nodes.length, count);
	console.log(count, "papers,", count * 12, "links in", elapsed, "ms");
}

// True citation direction, merged provider provenance and scope exclusions
// must match ordinary graphs even when the target has a different edition.
{
	const { model, Paper, collection, cache } = fixture();
	const folder = collection("Methods");
	cache(new Paper(1, [folder]), [], {
		openalex: { id: "W1", ids: ["W1", "W9"], cited_by_count: 81 }, s2: { id: "S1" }
	});
	cache(new Paper(2, [folder]), ["W1", "W1", "W2", "W9"], {
		s2: { references: [{ paperId: "S1" }, { paperId: "S1" }] }
	});
	cache(new Paper(3, [folder]), ["W9"]);
	cache(new Paper(9), []);
	const scope = { type: "collection", id: folder.id };
	const small = await model.build(scope);
	for (let id = 10; id <= 2510; id++) new Paper(id, [folder]);
	const large = await model.build(scope);
	assert.deepEqual(large.relations.citation, small.relations.citation);
	assert.equal(large.relations.citation.length, 1);
	assert.equal(large.relations.citation[0].s, "1");
	assert.equal(large.relations.citation[0].t, "2");
	assert.deepEqual([...large.relations.citation[0].via], ["openalex", "semanticscholar"]);
	assert.equal(large.nodes[0].cited, 81);
	assert.equal(large.nodes[1].refs, 4);
	assert.equal(large.unresolved, 2501);
}

{
	const { model, Paper, cache, zotero } = fixture();
	const ids = Array.from({ length: 180 }, (_, i) => "W" + (i + 1));
	for (let i = 1; i <= 180; i++) cache(new Paper(i), ids);
	const graph = await model.build(library);
	assert.equal(graph.citationOnly, true);
	assert.equal(graph.relations.citation.length, 180 * 179);
	for (let i = 181; i <= 3000; i++) new Paper(i);
	let batches = 0;
	zotero.Items.loadDataTypes = async () => { batches++; };
	assert.equal(await model.build(library, { shouldCancel: () => batches > 0 }), null);
	assert.equal(batches, 1);
}
console.log("ok - scope identity, duplicate citations, dense graphs and cancellation");
