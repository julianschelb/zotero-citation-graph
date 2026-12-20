#!/usr/bin/env node
/* Refreshes dev/sample-library.json, the test library of the scenario runner (dev/runner.js):
 * 49 papers of a real research collection with their OpenAlex reference lists and topics, so that
 * clustering, "similar references" and "often cited, not here" have realistic data without any
 * lookup at test time. One request per 40 papers; run it only to refresh the data.
 *
 *   node dev/make-sample.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "sample-library.json");
const sample = JSON.parse(readFileSync(file, "utf8"));
const SELECT = "id,doi,title,publication_year,cited_by_count,referenced_works,primary_topic";
const norm = d => (d || "").replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();

const byDOI = new Map();
const withDOI = sample.items.filter(it => it.doi && !/[,|]/.test(it.doi));
for (let i = 0; i < withDOI.length; i += 40) {
	const url = new URL("https://api.openalex.org/works");
	url.searchParams.set("filter", "doi:" + withDOI.slice(i, i + 40).map(it => norm(it.doi)).join("|"));
	url.searchParams.set("per-page", "50");
	url.searchParams.set("select", SELECT);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);
	for (const w of (await res.json()).results) byDOI.set(norm(w.doi), w);
}

// References to other papers of the sample are kept whatever OpenAlex says now: some of them were
// found by Semantic Scholar only, and the tests count on them.
const own = new Set(sample.items.map(it => it.openalex.id));
for (const it of sample.items) {
	const w = byDOI.get(norm(it.doi));
	if (!w) continue;
	const topic = w.primary_topic;
	const internal = it.openalex.referenced_works.filter(r => own.has(r));
	it.openalex.cited_by_count = w.cited_by_count || it.openalex.cited_by_count;
	it.openalex.referenced_works = [...new Set([...(w.referenced_works || []), ...internal])];
	it.openalex.topic = topic ? { name: topic.display_name, subfield: (topic.subfield || {}).display_name || null, field: (topic.field || {}).display_name || null } : it.openalex.topic;
}
writeFileSync(file, JSON.stringify(sample, null, "\t") + "\n");
console.log(`${sample.items.length} items, ${byDOI.size} refreshed from OpenAlex, ${sample.items.reduce((a, it) => a + it.openalex.referenced_works.length, 0)} references`);
