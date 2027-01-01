#!/usr/bin/env node
// F06–08. Exercise the catalogue clients entirely offline with a fake clock.
import assert from "node:assert/strict";
import { fixture, library, manualClock } from "./model-fixture.mjs";

function setup(count) {
	const env = fixture();
	const { resolver, zotero, Paper } = env;
	const errors = [], sleeps = [], calls = [];
	zotero.logError = e => errors.push(String(e));
	resolver.sleep = async ms => sleeps.push(ms);
	const papers = Array.from({ length: count }, (_, i) =>
		new Paper(i + 1, [], { title: "", DOI: "10.0000/" + (i + 1) }));
	const metas = new Map(papers.map(p => [p.id, resolver.meta(p)]));
	const respond = fn => {
		zotero.HTTP = { async request(method, url, options) {
			const call = { method, url: new URL(url), options };
			calls.push(call);
			return fn(call);
		} };
	};
	return { ...env, errors, sleeps, calls, papers, metas, respond };
}
const success = response => ({ status: 200, response });
const noop = () => {};

for (const count of [39, 40, 41]) {
	const { resolver, calls, papers, metas, respond } = setup(count);
	respond(({ url }) => {
		const dois = url.searchParams.get("filter").slice(4).split("|");
		return success({ results: dois.reverse().map(doi => ({ doi, id: "W" + doi })) });
	});
	const { works, failed } = await resolver.resolveOpenAlex(papers, metas, noop);
	assert.equal(calls.length, Math.ceil(count / 40));
	assert.equal(failed.size, 0);
	for (const paper of papers) assert.equal(works.get(paper.id).id, "W" + paper.DOI);
}
for (const count of [49, 50, 51]) {
	const { resolver, calls, papers, respond } = setup(count);
	const ids = papers.map(p => "DOI:" + p.DOI);
	respond(({ options }) => success(JSON.parse(options.body).ids.reverse().map(id =>
		({ paperId: "S" + id, externalIds: { DOI: id.slice(4) } }))));
	const { found, failed } = await resolver.s2Batch(ids, resolver.breaker());
	assert.equal(calls.length, Math.ceil(count / 50));
	assert.equal(failed.size, 0);
	for (const id of ids) assert.equal(found.get(id).id, "S" + id);
}
{
	const { resolver, papers, respond } = setup(3);
	respond(() => success([{ paperId: "third", externalIds: { DOI: papers[2].DOI } }, { paperId: "unknown" }]));
	const ids = papers.map(p => "DOI:" + p.DOI);
	const { found, failed } = await resolver.s2Batch(ids, resolver.breaker());
	assert.equal(found.get(ids[2]).id, "third");
	assert.deepEqual([...failed], ids.slice(0, 2));
}
console.log("ok - catalogue batch boundaries, reordered partial answers and unidentified rows");

{
	const { resolver, papers, respond } = setup(5);
	const ids = papers.map(p => "DOI:" + p.DOI);
	const row = (paperId, DOI) => ({ paperId, externalIds: { DOI } });
	const published = row("published", "10.0000/published");

	// The service files the third preprint under its published DOI. That record
	// is not accepted, and the two unknown papers are still plain negatives.
	respond(() => success([row("first", papers[0].DOI), null, published, null, row("fifth", papers[4].DOI)]));
	const answer = await resolver.s2Batch(ids, resolver.breaker());
	assert.deepEqual([...answer.found.keys()], [ids[0], ids[4]]);
	assert.equal(answer.failed.size, 0);

	// A requested paper at another position still leaves every gap undecided.
	respond(() => success([row("second", papers[1].DOI), null, published, null, row("fifth", papers[4].DOI)]));
	const moved = await resolver.s2Batch(ids, resolver.breaker());
	assert.deepEqual([...moved.found.keys()], [ids[1], ids[4]]);
	assert.deepEqual([...moved.failed], [ids[0], ids[2], ids[3]]);

	respond(({ method }) => method === "GET" ? success({ results: [] }) :
		success([row("first", papers[0].DOI), null, published, null, row("fifth", papers[4].DOI)]));
	const summary = await resolver.resolveItems(papers);
	assert.equal(summary.resolved, 2);
	assert.equal(summary.incomplete, 0, "an answered lookup leaves nothing to retry");
	assert.equal(resolver.entry(papers[2]).s2, null);
	assert.ok(papers.every(paper => !resolver.entry(paper).failed));
}
console.log("ok - a record under another DOI neither answers its request nor fails the unknown papers beside it");

{
	const { resolver, calls, sleeps, respond } = setup(1);
	const url = resolver.oaURL("/works", { search: "private-title", mailto: "private-mail", api_key: "private-key", filter: "private-doi" });
	respond(() => ({ status: 404 }));
	assert.equal(await resolver.getJSON(url), null);
	respond(() => ({ status: 429, getResponseHeader: () => "2" }));
	await assert.rejects(resolver.getJSON(url), error => error.status === 429 && !/private/.test(error.message));
	assert.deepEqual(sleeps.splice(0), [2000, 2000, 2000]);
	respond(() => ({ status: 429, getResponseHeader: () => "3600" }));
	await assert.rejects(resolver.getJSON(url), error => error.status === 429);
	assert.equal(sleeps.length, 0);
	respond(() => ({ status: 503 }));
	await assert.rejects(resolver.getJSON(url), error => error.status === 503);
	assert.deepEqual(sleeps.splice(0), [2000, 5000, 12000]);
	respond(() => success(null));
	await assert.rejects(resolver.getJSON(url), /Invalid catalogue response/);
	respond(() => { throw new Error("Timeout " + url + " private-header"); });
	await assert.rejects(resolver.getJSON(url), error => /Request failed/.test(error.message) && !/private/.test(error.message));
	assert.equal(calls.length, 12);
	assert.ok(calls.every(call => call.options.successCodes === false && call.options.timeout === 60000));
}
console.log("ok - 404, short and long throttling, bounded 5xx retries, malformed JSON and private transport errors");

{
	const { resolver, cache, errors, calls, model, papers: [paper], respond, zotero } = setup(1);
	zotero.Prefs.get = key => ({
		"citationgraph.openalexMailto": "private-mail", "citationgraph.openalexApiKey": "private-oa",
		"citationgraph.s2ApiKey": "private-s2"
	})[key];
	paper.abstractNote = "private-abstract";
	paper.extra = "private-note";
	cache(paper, ["old"]);
	await model.build(library);
	await model.neighbours(paper);
	assert.equal(calls.length, 0);
	respond(({ method }) => method === "GET" ? success({ nonsense: [] }) :
		success([{ paperId: "healthy", externalIds: { DOI: paper.DOI } }]));
	const first = await resolver.resolveItems([paper], { force: true });
	assert.equal(first.incomplete, 1);
	assert.equal(resolver.entry(paper).openalex.referenced_works[0], "old");
	assert.equal(resolver.entry(paper).s2.id, "healthy");
	assert.ok(resolver.needsFetch(paper));
	assert.equal(calls.length, 2);
	assert.equal(calls[0].url.searchParams.get("api_key"), "private-oa");
	assert.equal(calls[1].options.headers["x-api-key"], "private-s2");
	assert.doesNotMatch(JSON.stringify(calls[0]), /private-s2|private-abstract|private-note/);
	assert.doesNotMatch(JSON.stringify(calls[1]), /private-oa|private-mail|private-abstract|private-note/);
	assert.doesNotMatch(errors.join(" "), /private/);
	respond(({ method }) => method === "GET" ? success({ results: [{ id: "new", doi: paper.DOI }] }) :
		success([{ paperId: "healthy" }]));
	assert.equal((await resolver.resolveItems([paper])).incomplete, 0);
	assert.ok(!resolver.needsFetch(paper));
	assert.equal(resolver.entry(paper).openalex.id, "new");
}
console.log("ok - offline viewing, per-service privacy, retained good data and recovery");

{
	const { resolver, papers: [paper], respond, zotero } = setup(1);
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	respond(() => {
		const doi = paper.DOI;
		paper.DOI = "10.0000/edited";
		return success({ results: [{ id: "wrong", doi }] });
	});
	assert.equal((await resolver.resolveItems([paper])).incomplete, 1);
	assert.equal(resolver.entry(paper), null);
	respond(() => {
		resolver.cancelLookups();
		return success({ results: [{ id: "stale", doi: paper.DOI }] });
	});
	await assert.rejects(resolver.resolveItems([paper]), /disabled/);
	assert.equal(resolver.entry(paper), null);
}
console.log("ok - edits during lookup and plugin shutdown cannot publish stale results");

// A long lookup is stored in slices. Each catalogue knows every paper by its DOI.
function catalogues(env, { beforeRequest = () => {}, semantic = null } = {}) {
	env.respond(({ method, url, options }) => {
		beforeRequest(env.calls.length);
		if (method === "GET") {
			const dois = url.searchParams.get("filter").slice(4).split("|");
			return success({ results: dois.map(doi => ({ doi, id: "W" + doi })) });
		}
		return semantic || success(JSON.parse(options.body).ids.map(id =>
			({ paperId: "S" + id, externalIds: { DOI: id.slice(4) } })));
	});
}
// A pending OpenAlex request must not unexpectedly enlist a second catalogue.
for (const initiallyEnabled of [true, false]) {
	const env = setup(201);
	let enabled = initiallyEnabled;
	env.zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? enabled : undefined;
	catalogues(env, { beforeRequest() { enabled = !initiallyEnabled; } });
	const job = env.resolver.newLookup();
	await env.resolver.resolveItems(env.papers, { job });
	assert.ok(env.calls.every(call => call.method === "GET"), "A settings change sent papers to a disabled service");
	assert.equal(job.openAlexOnly, true);
}

// A skipped catalogue and a completed search with no match used to look
// identical. Only the skipped one should need a lookup after enabling it.
{
	const { resolver, model, papers, zotero, calls, respond } = setup(2);
	const [match, unknown] = papers;
	let enabled = false;
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? enabled : undefined;
	respond(({ method }) => method === "GET"
		? success({ results: [{ doi: match.DOI, id: "W1", referenced_works: ["W2"] }] })
		: success([{ paperId: "S1", references: [{ paperId: "S2" }] }, null]));
	const statuses = new Map();
	const onSource = (paper, source, status) => {
		if (source === "s2") statuses.set(paper, status);
	};
	await resolver.resolveItems(papers, { onSource });
	assert.equal(statuses.get(match), "skipped");
	assert.equal((await resolver.resolveItems(papers)).attempted, 0);
	assert.ok(papers.every(paper => !model.incomplete(resolver.entry(paper))));

	// Reopening the graph or changing settings alone cannot send requests.
	resolver._cache = JSON.parse(JSON.stringify(resolver._cache));
	enabled = true;
	assert.ok(papers.every(paper => model.incomplete(resolver.entry(paper)) && resolver.needsFetch(paper)));
	const legacy = { openalex: resolver.entry(match).openalex, s2: null };
	assert.equal(resolver.needsFetch(match, legacy), false, "an older null may be a genuine miss");
	assert.ok(model.nodeSummary(match, null, { metadata: resolver.meta(match), entry: resolver.entry(match) }).pendingSemantic);
	assert.equal(calls.length, 1);
	assert.equal((await resolver.resolveItems(papers, { onSource })).attempted, 2);
	assert.equal(statuses.get(match), "done");
	assert.equal(statuses.get(unknown), "missing");
	assert.ok(papers.every(paper => !model.incomplete(resolver.entry(paper))));

	// An OpenAlex-only refresh keeps both a previous answer and a genuine miss.
	enabled = false;
	await resolver.resolveItems(papers, { force: true, onSource });
	enabled = true;
	assert.equal((await resolver.resolveItems(papers, { onSource })).attempted, 0);
	assert.equal(statuses.get(match), "cached");
	assert.equal(statuses.get(unknown), "missing");
	assert.equal(calls.filter(call => call.method === "POST").length, 1);
}
console.log("ok - enabling Semantic Scholar checks skipped papers on the next lookup and keeps known answers");

const stored = ({ resolver, papers }) => papers.filter(paper => resolver.entry(paper)).length;

{
	const env = setup(450);
	const { resolver, papers, calls, io } = env;
	const writes = [], progress = [];
	io.writeJSON = async (path, data) => { writes.push(Object.keys(data.items).length); };
	catalogues(env);
	const summary = await resolver.resolveItems(papers, { progress: (fraction, text) => progress.push({ fraction, text }) });
	assert.deepEqual({ ...summary, throttled: [...summary.throttled] }, { attempted: 450, resolved: 450, incomplete: 0, throttled: [] });
	assert.deepEqual(writes, [200, 400, 450], "one write per slice");
	assert.equal(calls.length, 5 + 4 + 5 + 4 + 2 + 1, "full batches inside each slice");
	const fractions = progress.map(step => step.fraction);
	assert.deepEqual(fractions, fractions.toSorted((a, b) => a - b), "progress never runs backwards");
	assert.equal(new Set(fractions).size, 7, "two steps per slice and the end");
	assert.equal(fractions[0], 0.25 * 200 / 450);
	assert.equal(fractions.at(-1), 1);
	assert.match(progress[0].text, /^OpenAlex: 40 of 200 DOIs looked up · items 1–200 of 450$/);
	assert.match(progress.at(-2).text, /items 401–450 of 450$/);
	assert.equal(progress.at(-1).text, "450 of 450 items found");

	// A lookup that fits one slice reports as it always did.
	const short = [];
	await resolver.resolveItems(papers.slice(0, 40), { force: true, progress: (fraction, text) => short.push([fraction, text]) });
	assert.deepEqual(short[0], [0.25, "OpenAlex: 40 of 40 DOIs looked up"]);
	assert.equal(writes.length, 4);
}
console.log("ok - a long lookup is written once per slice and reports its overall progress");

{
	// Zotero quits during the last slice.
	const env = setup(450);
	catalogues(env, { beforeRequest: count => { if (count === 20) env.resolver.cancelLookups(); } });
	await assert.rejects(env.resolver.resolveItems(env.papers), /disabled/);
	assert.equal(stored(env), 400);
	assert.equal(env.resolver.entry(env.papers[399]).s2.id, "SDOI:10.0000/400");
	assert.equal(env.resolver.entry(env.papers[400]), null);

	// The next lookup asks only for what is missing.
	env.calls.length = 0;
	catalogues(env);
	assert.equal((await env.resolver.resolveItems(env.papers)).attempted, 50);
	assert.equal(env.calls.length, 3);
	assert.equal(stored(env), 450);
}
{
	const env = setup(450);
	let writes = 0;
	env.io.writeJSON = async () => { if (++writes === 2) throw new Error("disk full"); };
	catalogues(env);
	await assert.rejects(env.resolver.resolveItems(env.papers), /disk full/);
	assert.equal(stored(env), 200);
	assert.equal(env.calls.length, 18, "nothing is requested after a failed write");
}
console.log("ok - a cancelled or failed lookup keeps the slices it stored");

{
	const env = setup(450);
	catalogues(env, { semantic: { status: 429, getResponseHeader: () => "3600" } });
	const summary = await env.resolver.resolveItems(env.papers);
	assert.deepEqual([...summary.throttled], ["Semantic Scholar"]);
	assert.equal(summary.resolved, 450);
	assert.equal(summary.incomplete, 450);
	assert.equal(env.calls.filter(call => call.method === "POST").length, 1, "a throttled service is not asked again by a later slice");
	assert.ok(env.papers.every(paper => env.resolver.entry(paper).failed.s2 && env.resolver.needsFetch(paper)));
}
console.log("ok - a service that gave up stays out for the remaining slices");

// Two lookups that overlap share the pauses of each service.
{
	const { resolver, respond } = setup(0);
	const clock = manualClock(resolver);
	const starts = [];
	respond(({ options }) => {
		starts.push(clock.now);
		return success(JSON.parse(options.body).ids.map(paperId => ({ paperId })));
	});
	const ids = prefix => Array.from({ length: 100 }, (_, i) => prefix + i);
	const lookups = Promise.all(["a", "b"].map(prefix => resolver.s2Batch(ids(prefix), resolver.breaker())));
	await clock.advance(4400);
	const [first, second] = await lookups;
	assert.equal(first.found.size + second.found.size, 200);
	assert.deepEqual(starts, [0, 0, 1100, 2200], "one request per pause, whoever asks");
}
{
	const { resolver, papers, metas, calls, respond } = setup(80);
	const clock = manualClock(resolver);
	const starts = [];
	respond(({ url }) => {
		starts.push(clock.now);
		const [field, values] = url.searchParams.get("filter").split(":");
		return success({ results: field === "doi" ? [] : values.split("|").map(id => ({ id, title: "Work " + id })) });
	});
	const works = Array.from({ length: 100 }, (_, i) => "W" + i);
	const preview = resolver.lookupWorks(works);
	const lookup = resolver.resolveOpenAlex(papers, metas, noop);
	await clock.advance(600);
	assert.equal((await preview).at(-1).title, "Work W99");
	assert.equal((await lookup).works.size, 0);
	assert.equal(calls.length, 4);
	assert.deepEqual(starts, [0, 0, 150, 300], "reference previews and a lookup take turns");
}
console.log("ok - overlapping lookups and reference previews keep one service's pause between their requests");

// F06. A slower lookup of A+B misses B. A later one of B+C already resolved it.
{
	const { resolver, model, papers: [a, b, c], respond, zotero } = setup(3);
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	let finish;
	respond(() => new Promise(resolve => { finish = resolve; }));
	const earlier = resolver.resolveItems([a, b], { force: true });
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(typeof finish, "function", "the first DOI batch is in flight");
	respond(() => success({ results: [
		{ id: "W2", doi: b.DOI, referenced_works: ["W3"] },
		{ id: "W3", doi: c.DOI }
	] }));
	await resolver.resolveItems([b, c], { force: true });
	assert.equal((await model.neighbours(b)).cites[0], c);
	finish(success({ results: [{ id: "W1", doi: a.DOI, referenced_works: ["W2"] }] }));
	assert.equal((await earlier).resolved, 2, "the completion summary includes B's newer answer");
	const graph = await model.build(library);
	assert.deepEqual(Array.from(graph.relations.citation, edge => edge.s + ">" + edge.t).sort(), ["2>1", "3>2"]);
	assert.equal((await model.neighbours(b)).cites[0], c);
}
console.log("ok - a late overlapping batch retains both the newest citation and unrelated answers");

{
	const { resolver, respond, calls } = setup(1);
	let cancelled = false;
	respond(({ options }) => new Promise((resolve, reject) => {
		options.cancellerReceiver(() => { cancelled = true; reject(new Error("aborted")); });
	}));
	const pending = resolver.getJSON("https://example.invalid/");
	resolver.cancelLookups();
	await assert.rejects(pending, /disabled/);
	assert.ok(cancelled);
	assert.equal(calls[0].options.logBodyLength, 0);
	assert.ok(calls[0].options.anon);
	assert.equal(calls[0].options.followRedirects, false);
	assert.equal(resolver._requests.size, 0);
}
console.log("ok - in-flight HTTP cancellation and anonymous requests without body logging");

{
	const { resolver, cache, model, papers: [a, b], respond } = setup(2);
	a.title = "Original work with a matching identifier";
	const stored = cache(a, [], { ...resolver.meta(a), s2: { id: "original" } });
	cache(b, ["W1"]);
	assert.equal((await model.build(library)).relations.citation.length, 1);
	assert.equal((await model.neighbours(b)).cites[0], a);
	a.DOI = "https://doi.org/10.0000/NEW";
	a.title = "Entirely different material after a merge";
	resolver._libraryIndex.clear();
	assert.ok(resolver.needsFetch(a));
	assert.equal(resolver.entry(a), null);
	assert.equal((await model.build(library)).relations.citation.length, 0);
	assert.equal((await model.neighbours(b)).cites.length, 0);
	respond(() => ({ status: 503 }));
	const retry = await resolver.resolveItems([a], { force: true });
	assert.equal(retry.incomplete, 1);
	assert.equal(retry.resolved, 0);
	assert.equal(resolver._cache.items[resolver.idOf(a)], stored);
	assert.equal(resolver.entry(a), null);
	assert.equal((await model.neighbours(b)).cites.length, 0);
	respond(({ method }) => method === "GET" ? success({ results: [{ id: "replacement", doi: a.DOI }] }) :
		({ status: 503 }));
	assert.equal((await resolver.resolveItems([a])).resolved, 1);
	assert.equal(resolver.entry(a).openalex.id, "replacement");
	assert.equal(resolver.entry(a).s2, null);
	assert.equal((await model.build(library)).relations.citation.length, 0);
	a.DOI = "";
	cache(a, [], resolver.meta(a));
	a.title = "Other title with no DOI";
	assert.ok(resolver.needsFetch(a));
}
console.log("ok - stale identities cannot supply old citations, including failed provider refreshes");

{
	const { resolver, cache, model, papers: [a, b], respond, zotero } = setup(2);
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	cache(a, []);
	b.title = "Work with a separately indexed preprint";
	const doi = { id: "W2", doi: b.DOI, referenced_works: [] };
	const preprint = { id: "preprint", title: b.title, referenced_works: ["W1"] };
	let throttled = false;
	respond(({ url }) => {
		if (url.searchParams.has("filter")) return success({ results: [doi] });
		if (throttled) return { status: 429, getResponseHeader: () => "600" };
		return success({ results: [preprint] });
	});
	assert.equal((await resolver.resolveItems([b])).incomplete, 0);
	assert.equal((await model.build(library)).relations.citation.length, 1);
	throttled = true;
	const failed = await resolver.resolveItems([b], { force: true });
	assert.deepEqual([...failed.throttled], ["OpenAlex"]);
	assert.equal(failed.incomplete, 1);
	assert.ok(resolver.needsFetch(b));
	assert.deepEqual([...resolver.entry(b).openalex.ids], ["W2", "preprint"]);
	assert.equal((await model.neighbours(b)).cites[0], a);
	assert.equal((await model.build(library)).relations.citation.length, 1);
	throttled = false;
	assert.equal((await resolver.resolveItems([b])).incomplete, 0);
	assert.ok(!resolver.needsFetch(b));
}
console.log("ok - title enrichment throttled after DOI success preserves preprint evidence for retry");

{
	const { resolver, papers, respond, calls } = setup(4);
	const [open, semantic, empty, unknown] = papers;
	const job = resolver.newLookup();
	const states = new Map(), events = [];
	const onSource = (item, provider, status) => {
		states.set(item.id + provider, status);
		events.push([item.id, provider, status]);
	};
	respond(({ method }) => method === "GET" ? success({ results: [
		{ id: "W1", doi: open.DOI, referenced_works: ["W2"] },
		{ id: "W3", doi: empty.DOI, referenced_works: [] }
	] }) : success([null, { paperId: "S2", references: [{ paperId: "S1" }] }, null, null]));
	await resolver.resolveItems(papers, { job, force: true, onSource });
	assert.equal(states.get(open.id + "openalex"), "done");
	assert.equal(states.get(semantic.id + "s2"), "done");
	assert.equal(states.get(empty.id + "openalex"), "empty");
	assert.equal(states.get(unknown.id + "s2"), "missing");
	assert.deepEqual([...job.verified.keys()], [open.id, semantic.id]);
	assert.equal(job.verified.get(open.id), resolver.entry(open));
	assert.equal(job.verified.get(semantic.id), resolver.entry(semantic));
	assert.equal(events.filter(([, , status]) => status === "running").length, 8);
	await resolver.resolveItems(papers, { job, onSource });
	assert.equal(calls.length, 2, "progress reporting must not fetch cached papers again");
	assert.equal(states.get(open.id + "openalex"), "cached");
	assert.equal(job.verified.size, 0, "a cached answer never authorizes replacement");

	respond(({ method }) => method === "GET" ? success({ results: [
		{ id: "W1", doi: open.DOI, referenced_works: ["W2"] }
	] }) : { status: 503 });
	await resolver.resolveItems(papers, { job, force: true, onSource });
	assert.equal(states.get(open.id + "s2"), "failed");
	assert.equal(job.verified.size, 0, "a partial result cannot replace PDF matches");
}
{
	const { resolver, papers, respond, zotero } = setup(1);
	const job = resolver.newLookup();
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	const states = {};
	const onSource = (item, provider, status) => { states[provider] = status; };
	respond(() => success({ results: [{ id: "W1", doi: papers[0].DOI, referenced_works: ["W2"] }] }));
	await resolver.resolveItems(papers, { job, force: true, onSource });
	assert.deepEqual(states, { openalex: "done", s2: "skipped" });
	assert.equal(job.verified.size, 1, "an intentionally disabled catalogue is not a failure");
	respond(() => { resolver.cancelLookup(job); return success({ results: [] }); });
	await assert.rejects(resolver.resolveItems(papers, { job, force: true, onSource }), /cancelled/);
	assert.deepEqual(states, { openalex: "cancelled", s2: "skipped" });
	assert.equal(job.verified.size, 0);
}
console.log("ok - per-provider verification distinguishes cached, missing, empty, failed and cancelled replies");

{
	const { resolver, papers, respond, zotero } = setup(2);
	const job = resolver.newLookup();
	respond(({ method }) => method === "GET" ? success({ results: [] }) : success([
		{ paperId: "S1", references: [{ paperId: "S3" }] }, null
	]));
	await resolver.resolveItems(papers, { job, force: true });
	assert.deepEqual([...job.verified.keys()], [1]);

	// The stored Semantic Scholar bibliography remains visible, but it no
	// longer qualifies this paper for a fresh OpenAlex-only overwrite.
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	respond(() => success({ results: papers.map(item => ({
		doi: item.DOI, id: "W" + item.id, referenced_works: item.id === 1 ? [] : ["W1"]
	})) }));
	await resolver.resolveItems(papers, { job, force: true });
	assert.equal(resolver.entry(papers[0]).s2.references[0].paperId, "S3");
	assert.deepEqual([...job.verified.keys()], [2]);

	// The previous verification must not authorize any replacement after
	// this attempt failed to commit the newly retrieved lists.
	resolver.storage.write = async () => { throw Error("disk full"); };
	await assert.rejects(resolver.resolveItems(papers, { job, force: true }), /disk full/);
	assert.equal(job.verified.size, 0);
}
console.log("ok - retained answers from a disabled source and failed writes cannot authorize replacement");
