// Lookup failures are ordinary results. Keep their diagnostics private and cancellation local to one graph.
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture } from "./model-fixture.mjs";

function setup() {
	const { resolver, zotero, Paper } = fixture();
	const errors = [], calls = [];
	zotero.logError = error => errors.push(error);
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	zotero.HTTP = {
		request(method, url, options) {
			return new Promise(resolve => {
				const call = { resolve, options, cancelled: 0 };
				calls.push(call);
				// A stalled channel does not settle even when asked to abort.
				options.cancellerReceiver(() => call.cancelled++);
			});
		}
	};
	const papers = [1, 2].map(id => new Paper(id, [], { title: "", DOI: "10.0000/" + id }));
	return { resolver, zotero, calls, errors, papers };
}

test("a service outage leaves a retryable paper and no application error", async () => {
	const { resolver, zotero, errors, papers } = setup();
	zotero.HTTP.request = async () => { throw Error("offline api_key=secret"); };
	assert.equal((await resolver.resolveItems(papers)).incomplete, 2);
	assert.deepEqual(errors, []);
	assert.ok(papers.every(item => resolver.needsFetch(item)));
});

test("a false reference list is malformed, not evidence for a paper with no links", () => {
	const { resolver } = setup();
	assert.throws(() => resolver._oaWork({ id: "W1", referenced_works: false }), /Invalid/);
	assert.throws(() => resolver._s2Paper({ paperId: "S1", references: "" }), /Invalid/);
});

test("a request that never returns and ignores abort has a deadline", async () => {
	const { resolver, calls, papers } = setup();
	assert.equal(resolver.REQUEST_TIMEOUT, 60000);
	resolver.REQUEST_TIMEOUT = 15;
	const summary = await resolver.resolveItems([papers[0]]);
	assert.equal(summary.incomplete, 1);
	assert.equal(calls[0].options.timeout, 15);
	assert.equal(calls[0].cancelled, 1);
	assert.equal(resolver._requests.size, 0);
});

test("cancel one graph without dropping another graph's response", async () => {
	const { resolver, calls, papers } = setup();
	const job = resolver.newLookup();
	const cancelled = resolver.resolveItems([papers[0]], { job });
	const other = resolver.resolveItems([papers[1]]);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(calls.length, 2);
	resolver.cancelLookup(job);
	await assert.rejects(cancelled, /cancelled/);
	assert.deepEqual(calls.map(call => call.cancelled), [1, 0]);
	calls[1].resolve({ status: 200, response: { results: [{ id: "W2", doi: papers[1].DOI }] } });
	assert.equal((await other).resolved, 1);
	calls[0].resolve({ status: 200, response: { results: [{ id: "W1", doi: papers[0].DOI }] } });
	assert.equal(resolver.entry(papers[0]), null);
	assert.equal(resolver.entry(papers[1]).openalex.id, "W2");
	assert.equal(resolver._requests.size, 0);
});

test("cancelling while a cache write waits in the queue does not add a late paper", async () => {
	const { resolver, zotero, papers } = setup();
	zotero.HTTP.request = async () => ({ status: 200, response: { results: [] } });
	const job = resolver.newLookup();
	resolver.storage.enqueue = async action => {
		resolver.cancelLookup(job);
		return action();
	};
	await assert.rejects(resolver.resolveItems(papers, { job }), /cancelled/);
	assert.equal(resolver.size, 0);
});

test("shutdown can interrupt a transport before it hands back an abort callback", async () => {
	const { resolver, zotero } = setup();
	let register, stopped = 0;
	zotero.HTTP.request = (method, url, options) => {
		register = options.cancellerReceiver;
		return new Promise(() => {});
	};
	const request = resolver.getJSON("https://example.invalid/");
	resolver.cancelLookups();
	await assert.rejects(request, /disabled/);
	register(() => stopped++);
	assert.equal(stopped, 1);
	assert.equal(resolver._requests.size, 0);
});

test("cancel while waiting for a retry without starting another request", async () => {
	const { resolver, zotero } = setup();
	const job = resolver.newLookup();
	let attempts = 0;
	// Exercise the real delay implementation, not the fixture's fast clock.
	let retry;
	const context = vm.createContext({ clearTimeout, setTimeout(callback, ms) {
		retry = ms;
		return setTimeout(callback, ms);
	} });
	loadScript(context, "src/citationProviders.js");
	resolver.sleep = context.CitationGraphProviders.sleep;
	zotero.HTTP.request = async () => {
		attempts++;
		return { status: 429, getResponseHeader: () => "20" };
	};
	const request = resolver.getJSON("https://example.invalid/", {}, job);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(retry, 20000);
	resolver.cancelLookup(job);
	await assert.rejects(request, /cancelled/);
	assert.equal(attempts, 1);
	assert.equal(resolver._requests.size, 0);
});

test("time out and shut down only our own progress windows, returning their native close method", () => {
	const windows = [];
	class ProgressWindow {
		constructor() {
			this.ItemProgress = class { setProgress() {} };
			this.closed = 0;
			windows.push(this);
		}
		changeHeadline() {}
		show() {}
		close() { this.closed++; }
	}
	const context = vm.createContext({ Zotero: { ProgressWindow } });
	loadScript(context, "src/lookupReport.js");
	const plugin = context.CitationGraphLookupReport;
	plugin.string = key => key;
	const unrelated = new ProgressWindow();
	plugin.windowLookupReport(1);
	plugin.windowLookupReport(2);
	const [, timedOut, busy] = windows;
	timedOut.close();
	assert.equal(timedOut.close, ProgressWindow.prototype.close);
	plugin.closeLookupWindows();
	assert.equal(busy.close, ProgressWindow.prototype.close);
	assert.equal(plugin._lookupWindows.size, 0);
	assert.deepEqual([unrelated.closed, timedOut.closed, busy.closed], [0, 1, 1]);
});

test("every stage of a one-paper lookup uses the singular", async () => {
	const { resolver, zotero, papers: [paper] } = setup();
	paper.title = "An example";
	const messages = [];
	zotero.Prefs.get = () => undefined;
	zotero.HTTP.request = async (method, url) => ({
		status: 200,
		response: method === "POST" ? [null] : url.includes("semanticscholar") ? { data: [] } : { results: [] }
	});
	await resolver.resolveItems([paper], { progress: (_, text) => messages.push(text) });
	assert.equal(messages.length, 5);
	assert.doesNotMatch(messages.join("\n"), /\b1 (items|DOIs|titles)\b/);
});
