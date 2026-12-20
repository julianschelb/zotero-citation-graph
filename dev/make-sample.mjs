#!/usr/bin/env node
/* Builds dev/sample-library.json, the test library of the scenario runner (dev/runner.js):
 * the 49 papers of dev/sample-host.js with their real OpenAlex reference lists and topics,
 * so that clustering, coupling and "missing papers" have realistic data without any lookup
 * at test time. One DOI batch per 40 papers; run it again only to refresh the data.
 *
 *   node dev/make-sample.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const window = {};
vm.runInNewContext(readFileSync(join(here, "sample-host.js"), "utf8"), { window, location: { hash: "#full" }, console });
const graph = JSON.parse(await window.CitationGraphHost.getGraph());

const SELECT = "id,doi,title,publication_year,cited_by_count,referenced_works,primary_topic";
const norm = d => (d || "").replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();
const byDOI = new Map();
const withDOI = graph.nodes.filter(n => n.doi && !/[,|]/.test(n.doi));
for (let i = 0; i < withDOI.length; i += 40) {
	const chunk = withDOI.slice(i, i + 40);
	const url = new URL("https://api.openalex.org/works");
	url.searchParams.set("filter", "doi:" + chunk.map(n => norm(n.doi)).join("|"));
	url.searchParams.set("per-page", "50");
	url.searchParams.set("select", SELECT);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);
	for (const w of (await res.json()).results) byDOI.set(norm(w.doi), w);
}

const oaID = new Map();          // node id -> OpenAlex ID (real, or a stand-in for papers OpenAlex did not return)
const nodes = graph.nodes.map((n) => {
	const w = byDOI.get(norm(n.doi));
	oaID.set(n.id, w ? w.id : `https://openalex.org/S${n.id}`);
	return { n, w };
});
// The sample's own links stay the ground truth: a link found only by Semantic Scholar is added to the list
const cites = new Map(graph.nodes.map(n => [n.id, new Set()]));
for (const e of graph.edges) cites.get(e.target).add(oaID.get(e.source));

const out = {
	name: "Edit Plan Generation",
	groups: graph.groups.map(g => g.name),
	statuses: graph.statuses,
	items: nodes.map(({ n, w }) => {
		const topic = w && w.primary_topic;
		return {
			title: n.title, authors: n.authors, year: n.year, venue: n.venue, doi: n.doi, abstract: n.abstract,
			group: n.group, status: n.status,
			openalex: {
				id: oaID.get(n.id), ids: [oaID.get(n.id)], doi: norm(n.doi), title: n.title, year: n.year,
				cited_by_count: (w && w.cited_by_count) || n.citations.openalex || 0,
				referenced_works: [...new Set([...((w && w.referenced_works) || []), ...cites.get(n.id)])],
				topic: topic ? { name: topic.display_name, subfield: (topic.subfield || {}).display_name || null, field: (topic.field || {}).display_name || null } : null,
				abstract: null, venue: n.venue || null, authors: []
			}
		};
	})
};
writeFileSync(join(here, "sample-library.json"), JSON.stringify(out, null, "\t") + "\n");
const refs = out.items.map(i => i.openalex.referenced_works.length);
console.log(`${out.items.length} items, ${byDOI.size} found in OpenAlex, ${refs.reduce((a, b) => a + b, 0)} references, ${out.items.filter(i => i.openalex.topic).length} with a topic`);
