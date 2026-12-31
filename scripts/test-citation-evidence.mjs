// Graph and item details must draw the same citations from independent sources.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fixture, library } from "./model-fixture.mjs";
import { loadScript } from "./load-app-script.mjs";

function setup() {
	const state = fixture();
	const findings = new Map(), requests = [];
	const pdfs = { findings(libraryID) { requests.push(libraryID); return findings; } };
	const context = vm.createContext({ Zotero: state.zotero, CitationGraphResolver: state.resolver, CitationGraphPDFs: pdfs });
	loadScript(context, "src/model.js");
	const mode = name => {
		state.zotero.Prefs.get = key => key === "citationgraph.sources" ? name : undefined;
	};
	return { ...state, model: context.CitationGraphModel, findings, requests, mode, context };
}

const via = group => Array.from(group, ([id, link]) => [id, ...link.via]);
const edges = graph => Array.from(graph.relations.citation, row => [row.s, row.t, ...row.via]);
const finding = (id, grade) => ({ id, grade, snippet: "<b>From a reference to paper " + id + "</b>" });

{
	const { model, Paper, cache, collection, findings, mode, requests, resolver } = setup();
	const folder = collection("First");
	const a = new Paper(1, [folder]), b = new Paper(2, [folder]), c = new Paper(3, [folder]);
	const d = new Paper(4);
	const e = new Paper(5, [], { libraryID: 2 });
	const deleted = new Paper(6, [], { deleted: true });
	cache(a, [], { s2: { id: "S1" } });
	cache(b, ["W1", "W1", "W3", "outside"], { s2: { references: [{ paperId: "S1" }], citationCount: 19 } });
	cache(c, []);
	findings.set(a.id, { status: "empty", findings: [] });
	findings.set(b.id, { status: "read", findings: [
		finding(a.id, "certain"), finding(b.id, "certain"), finding(c.id, "possible"),
		finding(d.id, "likely"), finding(e.id, "certain"), finding(deleted.id, "certain")
	] });
	findings.set(c.id, { status: "read", findings: [finding(a.id, "likely")] });
	findings.set(d.id, { status: "read", findings: [finding(b.id, "certain")] });
	const expected = [
		["1", "2", "openalex", "semanticscholar", "pdf"], ["3", "2", "openalex"], ["4", "2", "pdf"],
		["1", "3", "pdf"], ["2", "4", "pdf"]
	];
	for (const threshold of [2500, 1]) {
		model.MAX_ITEMS = threshold;
		const graph = await model.build(library);
		assert.deepEqual(edges(graph), expected);
		assert.equal(JSON.stringify(graph).includes("From a reference"), false, "no snippets sent to content");
		const scoped = await model.build({ type: "collection", id: folder.id });
		assert.deepEqual(edges(scoped), expected.filter(link => !link.includes("4")));
		assert.equal(graph.nodes[1].cited, 19);
		assert.equal(graph.nodes[1].refs, 4);
	}
	for (const threshold of [500000, 1]) {
		resolver.MAX_INDEX_REFERENCES = threshold;
		resolver._libraryIndex.clear();
		const info = await model.neighbours(b);
		assert.deepEqual(via(info.links.cites), [[1, "openalex", "semanticscholar", "pdf"], [3, "openalex"], [4, "pdf"]]);
		assert.deepEqual(via(info.links.citedBy), [[4, "pdf"]]);
		assert.deepEqual(via(info.links.possible), [[3, "pdf"]]);
		assert.equal(info.links.citedBy.get(4).finding.snippet, finding(2).snippet);
		assert.equal(info.links.cites.get(4).finding.snippet, finding(4).snippet);
		assert.equal(info.references, 4);
		assert.equal(info.citations, 19);
		assert.deepEqual([...info.outside], ["outside"]);
		assert.equal((await model.neighbours(a)).pdfStatus, "empty");
	}

	mode("pdf");
	const local = await model.build(library);
	assert.deepEqual(edges(local), expected.filter(link => link.includes("pdf")).map(([s, t]) => [s, t, "pdf"]));
	const info = await model.neighbours(b);
	assert.deepEqual(via(info.links.cites), [[1, "pdf"], [4, "pdf"]]);
	assert.equal(info.citations, 19);
	assert.equal(info.outside.length, 0);
	assert.ok(requests.length && requests.every(id => id === library.libraryID));

	mode("catalogue");
	requests.length = 0;
	assert.deepEqual(edges(await model.build(library)), [["1", "2", "openalex", "semanticscholar"], ["3", "2", "openalex"]]);
	assert.deepEqual(via((await model.neighbours(b)).links.cites), [[1, "openalex", "semanticscholar"], [3, "openalex"]]);
	assert.deepEqual(requests, [], "disabled PDFs do not open the store");
}
console.log("ok - local and catalogue citations share provenance, scope, counts and confidence rules");

{
	const { model, Paper, cache, collection, mode } = setup();
	const sample = JSON.parse(readFileSync(new URL("../dev/sample-library.json", import.meta.url), "utf8"));
	const folder = collection("Sample");
	const folders = new Map(sample.groups.map(group => [group, collection(group, folder)]));
	for (const [index, spec] of sample.items.entries()) {
		const paper = new Paper(index + 1, [folders.get(spec.group)], {
			title: spec.title, firstCreator: spec.authors[0], DOI: spec.doi, date: String(spec.year)
		});
		cache(paper, [], { openalex: spec.openalex });
	}
	mode("catalogue");
	// Golden graph from the 0.11.0 model at 9c940db with this same fixture.
	// Only the wall clock and the new UI setting are outside the comparison.
	const graph = await model.build(library);
	assert.equal(graph.nodes.length, 49);
	assert.equal(graph.relations.citation.length, 135);
	delete graph.generated;
	delete graph.sources;
	const hash = createHash("sha256").update(JSON.stringify(graph)).digest("hex");
	assert.equal(hash, "c8779bc586b8ddfe75f4eb9dbcc6ae189d139e27bad4d16f7a5c6600c55ae40a");
}
console.log("ok - disabling PDFs reproduces the complete 0.11.0 sample graph");

function element(name) {
	return {
		name, children: [], dataset: {}, attributes: {},
		append(...nodes) { this.children.push(...nodes); },
		appendChild(node) { this.append(node); },
		addEventListener(type, action) { this[type] = action; },
		setAttribute(name, value) { this.attributes[name] = value; }
	};
}

// A source disclosure has its own focus target and cannot redirect the row.
// Even a snippet that looks like markup must be shown as literal text.
{
	const { model, Paper, findings, context } = setup();
	const source = new Paper(1), target = new Paper(2);
	findings.set(source.id, { status: "read", findings: [finding(target.id, "likely")] });
	const info = await model.neighbours(source);
	loadScript(context, "src/citations.js");
	const body = { ownerDocument: { createElement: element } };
	const plugin = { tabOf: () => null, string: (name, args) => args ? args.label + " " + args.title : name };
	const section = new context.CitationGraphSection(plugin, body, source);
	const row = section.localRow({ item: target, title: target.title, link: info.links.cites.get(target.id), kind: "cites" });
	assert.equal(row.dataset.sources, "pdf");
	const [box, details] = row.children;
	const [summary, quote] = details.children;
	assert.equal(box.attributes.role, "button");
	assert.equal(details.name, "details");
	assert.equal(summary.tabIndex, 0);
	assert.ok(summary.attributes["aria-label"].includes(target.title));
	assert.match(summary.textContent, /PDF.*likely/);
	assert.equal(quote.textContent, finding(2).snippet);
	assert.equal(quote.children.length, 0);
	for (const [key, expected] of [["Enter", true], [" ", false]]) {
		let prevented = false, consumed = false;
		summary.keydown({ key, preventDefault() { prevented = true; }, stopPropagation() { consumed = true; } });
		assert.equal(details.open, expected);
		assert.ok(prevented && consumed);
	}
	const possible = section.localRow({ title: "Short name", item: target, link: {
		via: ["pdf"], finding: finding(2, "possible")
	}, kind: "possible" });
	assert.equal(possible.children.length, 1);
	assert.equal(possible.children[0].name, "details");
}
console.log("ok - keyboard access and literal PDF text in separate disclosure controls");

// A long dash is reserved for references supported by PDF text alone.
// Highlighting a paper or switching to the landmark renderer must retain it.
{
	const window = {};
	const document = { createElementNS: (namespace, name) => element(name) };
	const context = vm.createContext({ window, document });
	loadScript(context, "content/graphview.js");
	const view = new window.CGGraphView({});
	view.gLinks = element("g");
	const motion = new window.CGLandmarkMotion({ view });
	for (const via of [["pdf"], ["openalex", "pdf"], ["semanticscholar"], ["openalex"]]) {
		const source = { id: "1" }, target = { id: "2" };
		const normal = { s: source.id, t: target.id, kind: "citation", source, target, via };
		view.createPath(normal);
		const landmark = motion.createEdge(source, target, "citation", via);
		view.highlightLinks([normal, landmark], new Set(["2"]));
		for (const link of [normal, landmark]) {
			const attrs = link._p.attributes;
			assert.equal(attrs["marker-end"], "url(#arrow)");
			assert.equal(attrs.class, "link citation in");
			assert.equal(Object.hasOwn(attrs, "data-pdf-only"), via.join() === "pdf");
		}
	}
}
console.log("ok - PDF-only links have their own line style in regular and landmark graphs");

// A catalogue result can coexist with a failed read. Offer to retry just
// the PDF while keeping the available totals in view.
{
	const { context, Paper } = setup();
	loadScript(context, "src/citations.js");
	const body = element("div");
	body.ownerDocument = { createElement: element };
	body.replaceChildren = () => { body.children = []; };
	const plugin = {
		tabOf: () => null, string: key => key, pref: () => "oldest",
		citationSources: () => ({ catalogue: true, pdf: true })
	};
	const pane = new context.CitationGraphSection(plugin, body, new Paper(1));
	for (const pdfStatus of ["error", "truncated", "read"]) {
		pane.render({
			cites: [], citedBy: [], links: {}, outside: [], resolved: true,
			pdfStatus, references: 3, citations: 2, sources: ["OpenAlex"]
		});
		const actions = body.children.filter(node => node.className === "cg-lookup");
		assert.deepEqual(actions.map(action => action.textContent), pdfStatus === "read" ? [] : ["citation-graph-section-read"]);
		assert.equal(body.children.at(-1).className, "cg-footer");
	}
}
console.log("ok - an incomplete PDF can be retried alongside a catalogue answer");
