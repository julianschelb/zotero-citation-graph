#!/usr/bin/env node
/* Unit tests for the parts that do not need a running Zotero: the resolver's
 * metadata extraction, reference matching, edge building and its handling of
 * throttled or failing services, and the plugin's item selection, run against
 * a minimal mock of the Zotero API. `node scripts/test.mjs`
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- mock Zotero
class MockItem {
	constructor({ id, key, libraryID = 1, fields = {}, tags = [], related = [], creators = [], notes = [], parent = null }) {
		this.id = id; this.key = key; this.libraryID = libraryID; this.deleted = false;
		this._fields = fields; this._tags = tags; this.relatedItems = related; this._creators = creators; this._notes = notes;
		this.itemTypeID = 1;
		this._parent = parent;                       // set for an attachment or note
	}
	isRegularItem() { return !this._parent; }
	get topLevelItem() { return this._parent || this; }
	isEditable() { return true; }
	getField(name) { return this._fields[name] || ""; }
	getTags() { return this._tags.map(t => ({ tag: t })); }
	getCreators() { return this._creators; }
	getNotes() { return this._notes; }
	getCollections() { return []; }
}
const items = new Map();
const prefs = {};                                // "citationgraph.<name>" -> value
// What the two services answer: respond(method, url, options, callNumber) -> { status, response, headers }
const http = { calls: [], respond: () => ({ status: 200, response: {} }), failing: false, logged: [] };
const Zotero = {
	HTTP: {
		request: async (method, url, options) => {
			http.calls.push({ method, url, options });
			const r = http.respond(method, url, options, http.calls.length);
			return { status: r.status, response: r.response ?? null, getResponseHeader: h => (r.headers || {})[h] ?? null };
		}
	},
	debug() {},
	logError(e) { if (http.failing) http.logged.push(e); else throw e; },   // an error nobody expected fails the test
	Prefs: { get: name => prefs[name] },
	DataDirectory: { dir: "/tmp" },
	Date: { strToDate: s => ({ year: (String(s).match(/\d{4}/) || [])[0] }) },
	Items: {
		get: id => (Array.isArray(id) ? id.map(i => items.get(i)) : items.get(id)),
		getByLibraryAndKey: (lib, key) => [...items.values()].find(i => i.libraryID === lib && i.key === key) || false
	},
	CreatorTypes: { getPrimaryIDForType: () => 1 }
};
const context = vm.createContext({ Zotero, IOUtils: {}, PathUtils: { join: (...p) => p.join("/") }, setTimeout, URL, console });
vm.runInContext(readFileSync(join(root, "src/resolver.js"), "utf8"), context, { filename: "resolver.js" });
vm.runInContext(readFileSync(join(root, "src/plugin.js"), "utf8"), context, { filename: "plugin.js" });
const R = context.CitationGraphResolver;
const P = context.CitationGraph;
R.sleep = async () => {};                        // no waiting between requests or before retries
R.save = async () => {};                         // no cache file

// ---------------------------------------------------------------- fixtures
const gector = new MockItem({ id: 1, key: "AAAA0001", fields: { title: "GECToR – Grammatical Error Correction: Tag, Not Rewrite", DOI: "https://doi.org/10.18653/v1/2020.bea-1.16", date: "2020-07-10" } });
const pie = new MockItem({ id: 2, key: "AAAA0002", fields: { title: "Parallel Iterative Edit Models for Local Sequence Transduction", date: "2019", extra: "DOI: 10.18653/v1/D19-1435" } });
const laser = new MockItem({ id: 3, key: "AAAA0003", fields: { title: "Encode, Tag, Realize: High-Precision Text Editing", date: "2019" }, related: ["AAAA0001"] });
const lone = new MockItem({ id: 4, key: "AAAA0004", fields: { title: "An unrelated paper about something else entirely", date: "2021" } });
[gector, pie, laser, lone].forEach(i => items.set(i.id, i));

R._cache = { version: 1, items: {} };
R._cache.items["1/AAAA0001"] = {
	openalex: { id: "https://openalex.org/W1", ids: ["https://openalex.org/W1", "https://openalex.org/W1arxiv"], doi: "10.18653/v1/2020.bea-1.16", referenced_works: ["https://openalex.org/W2", "https://openalex.org/W999"] },
	s2: { id: "s2-gector", externalIds: { DOI: "10.18653/V1/2020.BEA-1.16" }, references: [{ paperId: "s2-other", title: "Encode, Tag, Realize: High-Precision Text Editing", doi: "", year: 2019 }] }
};
R._cache.items["1/AAAA0002"] = { openalex: { id: "https://openalex.org/W2", ids: ["https://openalex.org/W2"], doi: "10.18653/v1/d19-1435", referenced_works: [] }, s2: null };
R._cache.items["1/AAAA0003"] = { openalex: null, s2: { id: "s2-laser", externalIds: {}, references: [{ paperId: "x", title: "", doi: "10.18653/v1/D19-1435", year: 2019 }] } };

// ---------------------------------------------------------------- tests
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`ok - ${name}`); };
const emptyCache = () => { R._cache = { version: 1, items: {} }; R._stamp++; R._libraryIndex.clear(); http.calls = []; };
const isS2 = url => url.includes("semanticscholar.org");
const oaWork = (id, doi, refs = []) => ({ id: `https://openalex.org/${id}`, doi: `https://doi.org/${doi}`, title: "t", referenced_works: refs });
// OpenAlex answers the DOI batch with both works and finds nothing by title
const openAlexOK = url => (url.includes("filter=doi")
	? { status: 200, response: { results: [oaWork("W1", "10.18653/v1/2020.bea-1.16", ["https://openalex.org/W2"]), oaWork("W2", "10.18653/v1/d19-1435")] } }
	: { status: 200, response: { results: [] } });

await test("meta: DOI from field, prefix stripped and lower-cased", () => {
	assert.equal(R.meta(gector).doi, "10.18653/v1/2020.bea-1.16");
	assert.equal(R.meta(gector).year, 2020);
});
await test("meta: DOI from Extra", () => {
	assert.equal(R.meta(pie).doi, "10.18653/v1/d19-1435");
});
await test("isResolved", () => {
	assert.equal(R.isResolved(gector), true);
	assert.equal(R.isResolved(lone), false);
});
await test("edges: OpenAlex ID, S2 title, S2 DOI and related links", () => {
	const edges = R.buildEdges([gector, pie, laser, lone]);
	const key = e => `${e.source}>${e.target}:${e.via.join("+")}`;
	const got = new Set(edges.map(key));
	// GECToR cites PIE (OpenAlex ID) and LaserTagger (S2 title); LaserTagger cites PIE (S2 DOI);
	// LaserTagger is "related" to GECToR -> older (2019) -> newer (2020)
	assert.ok(got.has("2>1:openalex"), "PIE -> GECToR via OpenAlex");
	assert.ok(got.has("3>1:related+semanticscholar"), "LaserTagger -> GECToR via S2 title + related");
	assert.ok(got.has("2>3:semanticscholar"), "PIE -> LaserTagger via S2 DOI");
	assert.equal(edges.filter(e => e.source === "4" || e.target === "4" || e.source === 4 || e.target === 4).length, 0, "the unrelated item has no edges");
	assert.equal(edges.length, 3);
});
await test("edges: no self-citations, no edges to items outside the set", () => {
	const edges = R.buildEdges([gector]);
	assert.equal(edges.length, 0);
});
await test("libraryEdges is memoised until the cache changes", () => {
	const a = R.libraryEdges(1);
	const b = R.libraryEdges(1);
	assert.equal(a, b);
	R._stamp++;
	assert.notEqual(R.libraryEdges(1), a);
});
await test("OpenAlex abstract is rebuilt from the inverted index", () => {
	const w = R._oaWork({ id: "W", abstract_inverted_index: { the: [0, 3], cat: [1], sat: [2], mat: [4] }, referenced_works: [] });
	assert.equal(w.abstract, "the cat sat the mat");
});

// ---------------------------------------------------------------- services that throttle or fail
http.failing = true;                             // from here on the services misbehave on purpose
await test("getJSON: a throttled request is repeated and the retry's answer returned", async () => {
	http.calls = [];
	http.respond = (m, u, o, call) => (call < 3 ? { status: 429 } : { status: 200, response: { ok: 1 } });
	assert.deepEqual(await R.getJSON("https://example.org/a"), { ok: 1 });
	assert.equal(http.calls.length, 3);
	assert.equal(http.calls[0].options.successCodes, false, "Zotero's own retry (unbounded Retry-After) stays off");
});
await test("getJSON: a long Retry-After is not waited for; the error has the status and no API key", async () => {
	http.calls = [];
	http.respond = () => ({ status: 429, headers: { "Retry-After": "3600" } });
	await assert.rejects(R.getJSON("https://example.org/a?api_key=SECRET&x=1"), e => e.status === 429 && !e.message.includes("SECRET") && e.message.includes("x=1"));
	assert.equal(http.calls.length, 1);
});
await test("getJSON: 404 is null, a persistent 500 fails after the retries", async () => {
	http.calls = [];
	http.respond = () => ({ status: 404 });
	assert.equal(await R.getJSON("https://example.org/a"), null);
	http.calls = [];
	http.respond = () => ({ status: 500 });
	await assert.rejects(R.getJSON("https://example.org/a"), e => e.status === 500);
	assert.equal(http.calls.length, 1 + R.RETRY_DELAYS.length);
});
await test("oaURL: the API key is sent when set", () => {
	assert.ok(!R.oaURL("/works", { search: "x" }).includes("api_key"));
	prefs["citationgraph.openalexApiKey"] = "K123";
	assert.ok(R.oaURL("/works", { search: "x" }).includes("api_key=K123"));
	assert.ok(!R.redact(R.oaURL("/works", { search: "x" })).includes("K123"));
	delete prefs["citationgraph.openalexApiKey"];
});
await test("resolveItems: a throttling service is left alone, its items are marked for the next fetch", async () => {
	emptyCache();
	http.respond = (m, url) => (isS2(url) ? { status: 429 } : openAlexOK(url));
	const summary = await R.resolveItems([gector, pie, lone]);
	assert.deepEqual({ ...summary, throttled: [...summary.throttled] }, { attempted: 3, resolved: 2, incomplete: 3, throttled: ["Semantic Scholar"] });
	assert.equal(http.calls.filter(c => isS2(c.url)).length, 1 + R.RETRY_DELAYS.length, "one batch and its retries, then no further Semantic Scholar request");
	assert.equal(R.entry(gector).openalex.id, "https://openalex.org/W1");
	assert.equal(R.entry(gector).failed.s2, true);
	assert.equal(R.isResolved(gector), true);
	assert.equal(R.needsFetch(gector), true, "resolved by OpenAlex, but Semantic Scholar still owes an answer");
	assert.equal(R.buildEdges([gector, pie, lone]).length, 1, "the OpenAlex edge is there meanwhile");
});
await test("resolveItems: the next fetch completes those items and then leaves them alone", async () => {
	http.calls = [];
	http.respond = (m, url, options) => {
		if (!isS2(url)) return openAlexOK(url);
		if (m === "POST") return { status: 200, response: JSON.parse(options.body).ids.map((id, i) => ({ paperId: `s2-${i}`, title: "t", references: [] })) };
		return { status: 200, response: { data: [] } };
	};
	const summary = await R.resolveItems([gector, pie, lone]);
	assert.equal(summary.attempted, 3);
	assert.equal(summary.incomplete, 0);
	assert.equal(R.entry(gector).failed, undefined);
	assert.equal(R.needsFetch(gector), false);
	assert.equal(R.needsFetch(lone), true, "found nowhere: tried again whenever asked");
	http.calls = [];
	assert.equal((await R.resolveItems([gector, pie])).attempted, 0);
	assert.equal(http.calls.length, 0);
});
await test("resolveItems: a forced re-fetch that fails keeps what the cache had", async () => {
	const before = JSON.stringify([R.entry(gector).openalex, R.entry(gector).s2]);
	http.calls = [];
	http.respond = () => ({ status: 500 });
	const summary = await R.resolveItems([gector, pie], { force: true });
	assert.equal(JSON.stringify([R.entry(gector).openalex, R.entry(gector).s2]), before);
	assert.equal(summary.resolved, 2);
	assert.ok(http.calls.length <= 2 * (1 + R.RETRY_DELAYS.length), "each service is given up after its first failing request");
});
await test("OpenAlex: a DOI with a filter operator in it is not put into the batch", async () => {
	emptyCache();
	const odd = new MockItem({ id: 5, key: "AAAA0005", fields: { title: "A paper whose DOI contains a comma, of all things", DOI: "10.1000/a,b", date: "2001" } });
	http.respond = (m, url) => (isS2(url) ? { status: 200, response: m === "POST" ? [null, null] : { data: [] } } : openAlexOK(url));
	await R.resolveItems([gector, odd]);
	const batch = http.calls.find(c => c.url.includes("filter=doi"));
	assert.ok(batch && !decodeURIComponent(batch.url).includes("a,b"));
	assert.ok(http.calls.some(c => c.url.includes("search=A+paper+whose+DOI")), "it is searched by title instead");
});

// ---------------------------------------------------------------- plugin: what a selection stands for
await test("topLevel: attachments stand for their parent, empty slots and duplicates are dropped", () => {
	const pdf = new MockItem({ id: 10, key: "AAAA0010", parent: gector });
	const loose = new MockItem({ id: 11, key: "AAAA0011", parent: null });
	loose.isRegularItem = () => false;           // a standalone attachment has no regular item behind it
	assert.deepEqual([...P.topLevel([false, pdf, gector, pie, loose, undefined])].map(i => i.id), [1, 2]);
	assert.equal(P.scopeForItems([false]), null);
	assert.deepEqual([...P.scopeForItems([pie, pdf]).itemIDs], [1, 2]);
});
console.log(`\n${n} tests passed`);
