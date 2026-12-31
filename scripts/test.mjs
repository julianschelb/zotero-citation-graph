#!/usr/bin/env node
/* Unit tests for the parts that do not need a running Zotero: the resolver's
 * metadata extraction, reference matching, edge building and its handling of
 * throttled or failing services, and the plugin's item selection, run against
 * a minimal mock of the Zotero API. `node scripts/test.mjs`
 */

import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";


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
	debug(message) {
		const failure = /^Citation Graph catalogue unavailable \((\d+)\)$/.exec(message);
		if (failure) http.logged.push({ status: Number(failure[1]) });
	},
	logError(e) { if (http.failing && /disabled/.test(e.message)) http.logged.push(e); else throw e; },   // an error nobody expected fails the test
	Prefs: { get: name => prefs[name] },
	DataDirectory: { dir: "/tmp" },
	Date: { strToDate: s => ({ year: (String(s).match(/\d{4}/) || [])[0] }) },
	Items: {
		getAll: async lib => [...items.values()].filter(item => item.libraryID === lib),
		async loadDataTypes() {},
		get: id => (Array.isArray(id) ? id.map(i => items.get(i)) : items.get(id)),
		getByLibraryAndKey: (lib, key) => [...items.values()].find(i => i.libraryID === lib && i.key === key) || false
	},
	CreatorTypes: { getPrimaryIDForType: () => 1 }
};
const context = vm.createContext({ Zotero, IOUtils: {}, PathUtils: { join: (...p) => p.join("/") }, setTimeout, clearTimeout, URL, console, window: {} });
loadScript(context, "src/resolver.js");
for (const file of ["src/model.js", "src/desk.js", "src/plugin.js", "content/analysis.js"]) {
	loadScript(context, file);
}
const R = context.CitationGraphResolver;
const P = context.CitationGraph;
const M = context.CitationGraphModel;
const A = context.window.CGAnalysis;
const D = context.CitationGraphDesk;
R.sleep = async () => {};                        // no waiting between requests or before retries
R.storage.write = async () => {};                         // no cache file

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
// Semantic Scholar knows every paper it is asked for by DOI and finds none by title
const servicesOK = (method, url, options) => {
	if (!isS2(url)) return openAlexOK(url);
	if (method === "POST") return { status: 200, response: JSON.parse(options.body).ids.map((id, i) => ({ paperId: `s2-${i}`, title: "t", references: [] })) };
	return { status: 200, response: { data: [] } };
};

await test("meta: DOI from field, prefix stripped and lower-cased", () => {
	assert.equal(R.meta(gector).doi, "10.18653/v1/2020.bea-1.16");
	assert.equal(R.meta(gector).year, 2020);
});
await test("meta: DOI from Extra", () => {
	assert.equal(R.meta(pie).doi, "10.18653/v1/d19-1435");
	const extra = text => R.meta(new MockItem({ id: 6, key: "AAAA0006", fields: { extra: text } })).doi;
	assert.equal(extra("PMID: 1\n  doi: https://doi.org/10.1000/ABC \nPMCID: 2"), "10.1000/abc");
	assert.equal(extra("DOI:\nPMID: 31234567"), "", "an empty line does not borrow the next field");
});
await test("isResolved", () => {
	assert.equal(R.isResolved(gector), true);
	assert.equal(R.isResolved(lone), false);
});
await test("edges: OpenAlex ID, S2 title and S2 DOI, but no Related links", () => {
	const edges = R.buildEdges([gector, pie, laser, lone]);
	const key = e => `${e.source}>${e.target}:${e.via.join("+")}`;
	const got = new Set(edges.map(key));
	// GECToR cites PIE (OpenAlex ID) and LaserTagger (S2 title); LaserTagger cites PIE (S2 DOI).
	// That LaserTagger is "related" to GECToR in Zotero adds no evidence of a citation.
	assert.ok(got.has("2>1:openalex"), "PIE -> GECToR via OpenAlex");
	assert.ok(got.has("3>1:semanticscholar"), "LaserTagger -> GECToR via S2 title");
	assert.ok(got.has("2>3:semanticscholar"), "PIE -> LaserTagger via S2 DOI");
	assert.equal(edges.filter(e => e.source === "4" || e.target === "4" || e.source === 4 || e.target === 4).length, 0, "the unrelated item has no edges");
	assert.equal(edges.length, 3);
});
await test("edges: no self-citations, no edges to items outside the set", () => {
	const edges = R.buildEdges([gector]);
	assert.equal(edges.length, 0);
});
await test("libraryEdges is memoised until the cache changes", async () => {
	const a = await R.libraryEdges(1);
	const b = await R.libraryEdges(1);
	assert.equal(a, b);
	R._stamp++;
	assert.notEqual(await R.libraryEdges(1), a);
});
await test("OpenAlex abstract is rebuilt from the inverted index", () => {
	const w = R._oaWork({ id: "W", abstract_inverted_index: { the: [0, 3], cat: [1], sat: [2], mat: [4] }, referenced_works: [] });
	assert.equal(w.abstract, "the cat sat the mat");
});
await test("stored records hold what a view reads: no catalogue authors, arXiv numbers or abstract beyond its excerpt", async () => {
	const words = Array.from({ length: 400 }, (_, position) => [`word${position}`, [position]]);
	const row = { id: "W", abstract_inverted_index: Object.fromEntries(words), authorships: [{ author: { display_name: "A. Author" } }] };
	const work = R._oaWork(row);
	assert.equal(work.abstract.length, R.MAX_ABSTRACT);
	assert.ok(work.abstract.startsWith("word0 word1 "));
	assert.deepEqual(Object.keys(work).sort(), ["abstract", "cited_by_count", "doi", "id", "ids", "referenced_works", "title", "topic", "venue", "year"]);
	assert.ok(!R.OA_SELECT.includes("authorships"), "what is not stored is not requested");
	const paper = R._s2Paper({ paperId: "P", references: [{ paperId: "Q", externalIds: { DOI: "10.1/Q", ArXiv: "2001.00001" } }] });
	assert.deepEqual({ ...paper.references[0] }, { paperId: "Q", title: "", year: null, doi: "10.1/q" });

	// A record written by an earlier version keeps its extra fields and reads the same.
	const item = new MockItem({ id: 40, key: "EEEE0040", fields: { title: "A paper stored by an earlier version", date: "2020" } });
	const full = words.map(([word]) => word).join(" ");
	R._cache.items["1/EEEE0040"] = { openalex: { id: "W40", abstract: full, authors: ["A. Author"], referenced_works: [] }, s2: null };
	const node = await M.nodeOf(item, "G");
	assert.equal(node.abstract, work.abstract);
	delete R._cache.items["1/EEEE0040"];
});
await test("load does not replace a cache cleared while disk is being read", async () => {
	const previous = R._cache;
	let finishRead;
	context.IOUtils.exists = async () => true;
	context.IOUtils.readJSON = () => new Promise(resolve => { finishRead = resolve; });
	R._cache = null;
	const loading = R.load();
	await Promise.resolve();
	await R.clear();
	finishRead({ version: 1, items: { stale: {} } });
	await loading;
	assert.equal(R._cache.items.stale, undefined);
	R._cache = previous;
	delete context.IOUtils.exists;
	delete context.IOUtils.readJSON;
});
await test("desk saves for the same scope are written in order", async () => {
	const writes = [];
	let finishFirst;
	context.IOUtils.makeDirectory = async () => {};
	context.IOUtils.writeUTF8 = async (file, json) => {
		writes.push(json);
		if (writes.length === 1) await new Promise(resolve => { finishFirst = resolve; });
	};
	const first = D.save("scope", '{"value":1}');
	const second = D.save("scope", '{"value":2}');
	while (!finishFirst) await Promise.resolve();
	assert.equal(writes.length, 1);
	finishFirst();
	await Promise.all([first, second]);
	assert.deepEqual(writes, ['{"value":1}', '{"value":2}']);
	assert.equal(D._saves.size, 0);
	delete context.IOUtils.makeDirectory;
	delete context.IOUtils.writeUTF8;
});

// ---------------------------------------------------------------- services that throttle or fail
http.failing = true;                             // in this part the services misbehave on purpose
// The status of each request the plugin gave up on and logged since the last call.
const logged = () => http.logged.splice(0).map(error => error.status || error.message);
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
	assert.deepEqual(logged(), [429], "one report for the service, none for the requests it was spared");
});
await test("resolveItems: the next fetch completes those items and then leaves them alone", async () => {
	http.calls = [];
	http.respond = servicesOK;
	const summary = await R.resolveItems([gector, pie, lone]);
	assert.equal(summary.attempted, 3);
	assert.equal(summary.incomplete, 0);
	assert.equal(R.entry(gector).failed, undefined);
	assert.equal(R.needsFetch(gector), false);
	assert.equal(R.needsFetch(lone), false, "found nowhere: an answer too, for now");
	http.calls = [];
	assert.equal((await R.resolveItems([gector, pie, lone])).attempted, 0);
	assert.equal(http.calls.length, 0);
});
await test("resolveItems: a paper no catalogue knows is asked for again when forced or a month later", async () => {
	http.calls = [];
	assert.equal((await R.resolveItems([lone], { force: true })).attempted, 1);
	assert.equal(http.calls.length, 2, "one title search per service");
	const entry = R.entry(lone);
	assert.equal(R.needsFetch(lone), false);
	const daysAgo = days => new Date(Date.now() - days * 86400000).toISOString();
	entry.updated = daysAgo(R.NOT_FOUND_RETRY_DAYS + 1);
	assert.equal(R.needsFetch(lone), true);
	assert.equal((await R.resolveItems([lone])).attempted, 1);
	assert.equal(R.needsFetch(lone), false);
	for (const undated of [daysAgo(-1), "", undefined]) {
		R.entry(lone).updated = undated;
		assert.equal(R.needsFetch(lone), true, "only a past lookup date postpones the next one");
	}

	// The catalogues were asked about this title, DOI and year. A correction is a new question.
	R.entry(lone).updated = daysAgo(1);
	assert.equal(R.needsFetch(lone), false);
	for (const [field, value] of [["DOI", "10.1000/found"], ["date", "2019"], ["title", "An unrelated paper about something else, entirely"]]) {
		const before = lone._fields[field];
		lone._fields[field] = value;
		assert.equal(R.needsFetch(lone), true, `a corrected ${field} is looked up at once`);
		lone._fields[field] = before;
	}
	assert.equal(R.needsFetch(lone), false);
});
await test("resolveItems: a forced re-fetch that fails keeps what the cache had", async () => {
	const before = JSON.stringify([R.entry(gector).openalex, R.entry(gector).s2]);
	http.calls = [];
	http.respond = () => ({ status: 500 });
	const summary = await R.resolveItems([gector, pie], { force: true });
	assert.equal(JSON.stringify([R.entry(gector).openalex, R.entry(gector).s2]), before);
	assert.equal(summary.resolved, 2);
	assert.equal(summary.incomplete, 2);
	assert.equal(R.needsFetch(gector), true, "retained data is retried after a failed refresh");
	assert.ok(http.calls.length <= 2 * (1 + R.RETRY_DELAYS.length), "each service is given up after its first failing request");
	assert.deepEqual(logged(), [500, 500]);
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
assert.deepEqual(logged(), [], "a test that expects no failure logged none");
http.failing = false;

// ---------------------------------------------------------------- plugin: a lookup and how it reports
await test("fetchItems: a lookup reports in the page in front, or in a small window with one short line for each thing", async () => {
	const windows = [], refreshed = [], posted = [];
	Zotero.ProgressWindow = class {
		constructor() {
			const lines = this.lines = [];
			this.ItemProgress = class {
				constructor(icon, text, parent) {
					Object.assign(this, { icon, text, parent });
					lines.push(this);
				}
				// A part of the way is a missing picture in current versions of Zotero.
				setProgress(percent) {
					assert.equal(percent, 100, "a line is never shown as partly done");
					this.percent = percent;
				}
				setText(text) { this.text = text; }
				setError() { assert.fail("setError loads a missing image on Zotero 8 to 11"); }
			};
			windows.push(this);
		}
		changeHeadline(text) { this.headline = text; }
		show() { this.shown = true; }
		addDescription() { assert.fail("a description stretches the window to the full length of its text"); }
		startCloseTimer(delay) { this.closeAfter = delay; }
	};
	const refreshViews = P.refreshViews, post = P.post;
	P.refreshViews = except => refreshed.push(except);
	P.post = (frame, message) => posted.push([frame, message]);
	const mainWindow = { Zotero_Tabs: { selectedID: "zotero-pane" } };
	Zotero.getMainWindow = () => mainWindow;
	// Without Zotero's localization a string is its identifier.
	const outcome = () => {
		const [shown] = windows.splice(0);
		assert.ok(shown.shown && shown.headline === "citation-graph-progress-title");
		const [line, ...more] = shown.lines;
		assert.ok(more.every(extra => extra.parent === line && extra.icon === null && extra.percent === 100),
			"each further line belongs to the first and is not dimmed");
		return [line.percent, line.text, ...more.map(extra => extra.text), shown.closeAfter];
	};
	const told = frame => posted.splice(0).map(([target, message]) => {
		assert.equal(target, frame);
		assert.equal(message.cg, "lookup");
		return message;
	});
	const pdf = new MockItem({ id: 10, key: "AAAA0010", parent: gector });

	// A page that asks for a lookup reports it itself. No window opens beside it.
	const page = { _cgReady: true, isConnected: true };
	emptyCache();
	http.respond = servicesOK;
	const summary = await P.fetchItems([false, pdf, pie, lone], { except: page });
	assert.deepEqual({ ...summary, throttled: [...summary.throttled] }, { attempted: 3, resolved: 2, incomplete: 0, throttled: [] });
	assert.equal(R.isResolved(gector), true, "an attachment stands for its paper");
	assert.equal(windows.length, 0);
	const phases = told(page);
	assert.deepEqual({ ...phases[0] }, { cg: "lookup", phase: "start", count: 3 });
	assert.ok(phases.length > 2 && phases.slice(1, -1).every(step => step.phase === "progress"
		&& step.fraction >= 0 && step.fraction <= 1 && typeof step.text === "string"), "each step says how far it is");
	assert.equal(phases.at(-1).phase, "done");
	assert.deepEqual({ ...phases.at(-1).summary, throttled: [] }, { attempted: 3, resolved: 2, incomplete: 0, throttled: [] });
	assert.deepEqual(refreshed.splice(0), [page], "the calling page gets the new graph as its answer");

	// A command of Zotero with no graph in front uses Zotero's small window.
	emptyCache();
	await P.fetchItems([gector, pie, lone]);
	assert.deepEqual(outcome(), [100, "citation-graph-progress-done", "citation-graph-progress-not-found", 10000]);
	await P.fetchItems([gector, pie, lone]);
	assert.deepEqual(outcome(), [100, "citation-graph-progress-nothing", 5000]);

	http.failing = true;
	http.respond = (m, url) => (isS2(url) ? { status: 429, headers: { "Retry-After": "3600" } } : openAlexOK(url));
	assert.equal((await P.fetchItems([gector], { force: true })).incomplete, 1);
	assert.deepEqual(outcome(), [100, "citation-graph-progress-done", "citation-graph-progress-throttled", 10000],
		"a paper that a service did not answer for is not said to be in neither catalogue");
	assert.deepEqual(logged(), [429]);

	// A lookup that stops is reported in the window and to the caller. The views still refresh.
	const stop = () => {
		R.cancelLookups();
		return { status: 200, response: { results: [] } };
	};
	http.respond = stop;
	refreshed.length = 0;
	await assert.rejects(P.fetchItems([gector], { force: true }), /disabled/);
	{
		const [shown] = windows.splice(0);
		const [line, reason] = shown.lines;
		assert.deepEqual([line.text, shown.lines.length, shown.closeAfter], ["✕ citation-graph-progress-failed", 2, 12000]);
		assert.match(reason.text, /disabled/);
		assert.deepEqual([reason.parent, reason.percent], [line, 100]);
	}
	assert.equal(refreshed.length, 1);
	assert.match(logged().join(), /disabled/);

	// With a graph in front, a command of Zotero reports in that page.
	const front = { _cgReady: true, isConnected: true };
	P._tabs.set("tab-1", { iframe: front, win: mainWindow });
	mainWindow.Zotero_Tabs.selectedID = "tab-1";
	http.respond = servicesOK;
	await P.fetchItems([gector], { force: true, win: mainWindow });
	assert.deepEqual(told(front).map(step => step.phase).filter(phase => phase !== "progress"), ["start", "done"]);
	http.respond = stop;
	await assert.rejects(P.fetchItems([gector], { force: true }), /disabled/);
	const failed = told(front).at(-1);
	assert.equal(failed.phase, "failed");
	assert.match(failed.message, /disabled/);
	assert.equal(windows.length, 0);
	// The page that asked gets a failure as the answer to its call, not a second time as a message.
	await assert.rejects(P.fetchItems([gector], { force: true, except: page }), /disabled/);
	assert.ok(told(page).every(step => step.phase !== "failed"));
	// A page that was replaced while the lookup ran cannot say how it ended. The window does.
	http.respond = (...args) => {
		front._cgReady = false;
		return servicesOK(...args);
	};
	await P.fetchItems([gector], { force: true });
	assert.deepEqual(told(front).map(step => step.phase), ["start"]);
	assert.equal(outcome()[1], "citation-graph-progress-done");
	// A page that is closed or still loading is not in front.
	P._tabs.set("tab-1", { iframe: { _cgReady: true }, win: mainWindow, closed: true });
	http.respond = servicesOK;
	await P.fetchItems([gector], { force: true });
	assert.equal(posted.length, 0);
	assert.equal(outcome()[1], "citation-graph-progress-done");
	P._tabs.delete("tab-1");
	logged();
	http.failing = false;

	// What is left is told in short sentences, and an error without the folders it names.
	const sentences = summary => Array.from(P.lookupSummary({ throttled: [], ...summary }).details);
	assert.deepEqual(sentences({ attempted: 1, resolved: 0, incomplete: 0, openAlexOnly: true }), ["citation-graph-progress-no-openalex"]);
	assert.deepEqual(sentences({ attempted: 12, resolved: 0, incomplete: 11 }),
		["citation-graph-progress-incomplete", "citation-graph-progress-not-found"]);
	assert.deepEqual(sentences({ attempted: 12, resolved: 0, incomplete: 12 }), ["citation-graph-progress-incomplete"]);
	assert.deepEqual(sentences({ attempted: 12, resolved: 12, incomplete: 0 }), []);
	assert.equal(P.shortError(new Error("Could not write /Users/reader/Zotero/citation-graph/cache.json: the disk is full\nat write")),
		"Could not write …/cache.json: the disk is full");
	assert.equal(P.shortError(new Error("C:\\Users\\reader\\Zotero\\cache.json is locked")), "…/cache.json is locked");
	assert.equal(P.shortError("x".repeat(300)).length, 140);

	assert.equal((await P.fetchItems([false])).attempted, 0);
	assert.equal(windows.length, 0, "nothing to look up opens no window");
	Object.assign(P, { refreshViews, post });
	delete Zotero.ProgressWindow;
	delete Zotero.getMainWindow;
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

// ---------------------------------------------------------------- model: relations beyond citations
const author = (lastName, firstName, fieldMode = 0) => ({ lastName, firstName, fieldMode, creatorTypeID: 1 });
await test("authorKey: one key per person, whatever the accents, initials or name order", () => {
	assert.equal(M.authorKey(author("Müller", "Anna")), "muller|a");
	assert.equal(M.authorKey(author("Muller", "A.")), "muller|a");
	assert.equal(M.authorKey(author("Anna Müller", "", 1)), "muller|a");
	assert.notEqual(M.authorKey(author("Müller", "Bernd")), M.authorKey(author("Müller", "Anna")));
});
await test("coauthorEdges: papers that share an author", () => {
	const a = new MockItem({ id: 21, key: "CCCC0021", creators: [author("Malmi", "Eric"), author("Severyn", "Aliaksei")] });
	const b = new MockItem({ id: 22, key: "CCCC0022", creators: [author("Mallinson", "Jonathan"), author("Malmi", "E."), author("Severyn", "A.")] });
	const c = new MockItem({ id: 23, key: "CCCC0023", creators: [author("Brown", "Peter")] });
	const edges = M.coauthorEdges([a, b, c]);
	assert.equal(edges.length, 1);
	assert.deepEqual([edges[0].s, edges[0].t, edges[0].n, [...edges[0].names].sort().join()], ["21", "22", 2, "Malmi,Severyn"]);
});
await test("couplingEdges and missingWorks: what reference lists have in common", () => {
	const mk = (id, refs) => {
		const it = new MockItem({ id, key: `DDDD00${id}`, fields: { title: `Paper number ${id} about something`, date: "2020" } });
		R._cache.items[`1/DDDD00${id}`] = { openalex: { id: `https://openalex.org/L${id}`, ids: [`https://openalex.org/L${id}`], referenced_works: refs.map(r => `https://openalex.org/${r}`) }, s2: null };
		return it;
	};
	const p1 = mk(31, ["X1", "X2", "X3", "X4", "L33"]), p2 = mk(32, ["X1", "X2", "X3", "X9"]), p3 = mk(33, ["X7", "X8"]), p4 = mk(34, []);
	const coupling = M.couplingEdges([p1, p2, p3, p4]);
	assert.equal(coupling.length, 1);
	assert.deepEqual([coupling[0].s, coupling[0].t, coupling[0].n], ["31", "32", 3]);
	assert.ok(Math.abs(coupling[0].w - 3 / Math.sqrt(5 * 4)) < 0.001);
	const missing = M.missingWorks([p1, p2, p3, p4]);
	assert.deepEqual([...missing.map(m => `${m.id.split("/").pop()}:${m.count}`)].sort(), ["X1:2", "X2:2", "X3:2"], "cited twice and not an item; L33 is an item, X4 is cited once");
});
await test("relatedEdges: Zotero's Related links, each pair once", () => {
	assert.deepEqual([...M.relatedEdges([gector, pie, laser]).map(e => `${e.s}-${e.t}`)], ["1-3"]);
});

// ---------------------------------------------------------------- analysis: clusters, depth, arrangements
await test("louvain: two groups joined by one link are two communities", () => {
	const clique = (ids) => ids.flatMap((a, i) => ids.slice(i + 1).map(b => ({ s: a, t: b, w: 1 })));
	const comm = [...A.louvain(9, [...clique([0, 1, 2, 3, 4]), ...clique([5, 6, 7, 8]), { s: 4, t: 5, w: 1 }])];
	assert.deepEqual(comm, [0, 0, 0, 0, 0, 1, 1, 1, 1]);
	assert.deepEqual([...A.louvain(3, [])], [0, 1, 2], "no links: every node alone");
});
await test("clusters: topics with names from the titles; unlinked papers are gathered", () => {
	const nodes = [
		["a", "Word alignment with hidden Markov models"], ["b", "Neural word alignment without parallel data"], ["c", "Supervised word alignment by span prediction"],
		["d", "Grammatical error correction as tagging"], ["e", "Grammatical error correction with large language models"], ["f", "Evaluating grammatical error correction"],
		["g", "The Hungarian method"], ["h", "A study of butterflies"]
	].map(([id, title]) => ({ id, title, abstract: "" }));
	const citation = [["a", "b"], ["a", "c"], ["b", "c"], ["d", "e"], ["d", "f"], ["e", "f"]].map(([s, t]) => ({ s, t }));
	const { of, clusters } = A.clusters(nodes, { citation });
	assert.equal(clusters.length, 3);
	assert.equal(of.get("a"), of.get("c"));
	assert.notEqual(of.get("a"), of.get("d"));
	assert.equal(of.get("g"), of.get("h"));
	const label = id => clusters.find(c => c.index === of.get(id)).label;
	assert.match(label("a"), /Word Alignment/);
	assert.match(label("d"), /Grammatical Error|Error Correction/);
	assert.equal(label("g"), "Unconnected");
});
await test("depths: how far down the line of descent a paper sits", () => {
	const nodes = [{ id: "a", year: 1990 }, { id: "b", year: 2000 }, { id: "c", year: 2010 }, { id: "d", year: 2010 }, { id: "e", year: 1980 }];
	const depth = A.depths(nodes, [{ s: "a", t: "b" }, { s: "b", t: "c" }, { s: "a", t: "c" }, { s: "c", t: "a" }]);
	assert.deepEqual([...["a", "b", "c", "d", "e"].map(id => depth.get(id))], [0, 1, 2, 0, 0], "the citation of the newer by the older paper is ignored");
});
await test("blocks: every card has its own place inside its block, blocks keep their order", () => {
	const groups = [{ title: "A", ids: ["1", "2", "3", "4", "5"] }, { title: "empty", ids: [] }, { title: "B", ids: ["6"] }, { title: "C", ids: ["7", "8", "9"] }];
	const { positions, frames } = A.blocks(groups, { w: 160, h: 268, aspect: 1.5 });
	assert.deepEqual([...frames.map(f => f.title)], ["A", "B", "C"]);
	assert.equal(positions.size, 9);
	const cells = new Set([...positions.values()].map(p => `${p.x},${p.y}`));
	assert.equal(cells.size, 9);
	for (const [id, p] of positions) {
		const f = frames[["1", "2", "3", "4", "5"].includes(id) ? 0 : id === "6" ? 1 : 2];
		assert.ok(p.x >= f.x && p.x + 160 <= f.x + f.w && p.y >= f.y && p.y + 268 <= f.y + f.h, `card ${id} lies in its block`);
	}
	for (let i = 0; i < frames.length; i++) {
		for (let j = i + 1; j < frames.length; j++) {
			const a = frames[i], b = frames[j];
			assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, "blocks do not overlap");
		}
	}
});
console.log(`\n${n} tests passed`);
