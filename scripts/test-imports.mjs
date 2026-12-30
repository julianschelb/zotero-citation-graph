#!/usr/bin/env node
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fixture } from "./model-fixture.mjs";

// Inject committed imports between batches, after getAll took its snapshot.
{
	const { model, resolver, zotero, Paper, cache } = fixture();
	let notify;
	zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
	const context = vm.createContext({ Zotero: zotero, CitationGraphResolver: resolver, setTimeout, clearTimeout });
	loadScript(context, "src/plugin.js");
	const plugin = context.CitationGraph;
	plugin.registerNotifier();
	const source = new Paper(1), old = new Paper(2, [], { DOI: "10.0000/old" });
	for (let id = 3; id <= 3000; id++) new Paper(id);
	const doi = "10.0000/import";
	cache(source, [], { s2: { references: [{ doi }, { doi: old.DOI }] } });
	let scans = 0, bursts = 0, target;
	const all = zotero.Items.getAll;
	zotero.Items.getAll = async lib => { scans++; return all(lib); };
	zotero.Items.getLibraryAndKeyFromID = id => {
		const item = zotero.Items.get(id);
		return item && { key: item.key, libraryID: item.libraryID };
	};
	zotero.Items.getAsync = async ids => zotero.Items.get(ids);
	zotero.Items.loadDataTypes = async batch => {
		if (batch.length !== 512 || bursts >= 5) return;
		const other = new Paper(4000 + bursts++, [], { libraryID: 2 });
		notify("add", "item", [other.id]);
		notify("add", "collection-item", ["1-1"]);
		notify("add", "item-tag", ["1-3"]);
		if (!target) {
			target = new Paper(3001, [], { DOI: doi });
			const duplicate = new Paper(3002, [], { DOI: old.DOI });
			notify("add", "item", [target.id, duplicate.id]);
		}
	};
	const outgoing = async () => Array.from((await model.neighbours(source)).cites, it => it.id);
	assert.deepEqual(await outgoing(), [3001], "new target found and newly ambiguous DOI dropped");
	assert.equal(bursts, 5);
	assert.equal(scans, 1, "imports must not restart the full identity scan");
	const other = await resolver.libraryEdges(2);
	target.DOI = "";
	notify("modify", "item", [target.id]);
	assert.deepEqual(await outgoing(), []);
	assert.equal(await resolver.libraryEdges(2), other, "keep unrelated indexes");
	const replacement = new Paper(3003, [], { DOI: doi });
	notify("add", "item", [replacement.id]);
	assert.deepEqual(await outgoing(), [replacement.id], "a completed semantic index must see subsequent additions");
	const beforeTrash = scans;
	notify("modify", "item", [source.id]);
	zotero.Items.loadDataTypes = async batch => {
		if (!replacement.deleted && batch[0].id > 1) {
			replacement.deleted = true;
			notify("trash", "item", [replacement.id]);
		}
	};
	assert.deepEqual(await outgoing(), [], "an intervening trash invalidates the in-flight scan");
	assert.equal(scans, beforeTrash + 2);
	assert.ok(replacement.deleted);
	notify("delete", "item", [9999]);
	assert.equal(resolver._libraryIndex.size, 0, "unknown owner requires conservative invalidation");
	clearTimeout(plugin._refreshTimer);
}
console.log("ok - imports update semantic identities without restarting unrelated scans");

{
	const { resolver, Paper, cache } = fixture();
	const source = new Paper(1);
	cache(source, ["W2"]);
	resolver._cache.items["1/RESTORED"] = { openalex: { id: "W2" } };
	const first = await resolver.libraryEdges(1);
	const unrelated = new Paper(2);
	resolver.itemsChanged("add", [unrelated.id]);
	assert.equal(await resolver.libraryEdges(1), first, "uncached imports cannot affect OpenAlex-only lists");
	const restored = new Paper(3, [], { key: "RESTORED" });
	resolver.itemsChanged("add", [restored.id]);
	assert.equal((await resolver.libraryEdges(1)).cites.get(source.id)[0], restored);
}
console.log("ok - a restored cached key invalidates OpenAlex-only lists");

// Deliberately hold searches open while the view refreshes. User input must
// still supersede both the active request and any queued background work.
{
	const node = () => ({
		children: [], focus() {}, append(...children) { this.children.push(...children); },
		insertAdjacentHTML(position, html) { this.children.push(html); },
		replaceChildren(fragment) { this.children = fragment?.children || []; },
		querySelectorAll() { return this.children.map(row => row.children[0]); }
	});
	const root = { hidden: true, querySelector: node };
	const document = { getElementById: () => root, createElement: node, createDocumentFragment: node };
	let debounce;
	const context = vm.createContext({ document, window: {},
		setTimeout(fn) { debounce = fn; }, clearTimeout() { debounce = null; } });
	loadScript(context, "content/scopepicker.js");
	const pending = [];
	const host = { searchScope(query, offset, limit, filters, revision) {
		return new Promise(resolve => pending.push({ query, resolve, revision }));
	} };
	const picker = new context.window.CGScopePicker({
		host,
		typeIcon: item => item.type,
		loadIcons: () => new Promise(() => {}) // A slow icon request must not block a search or selection.
	});
	const refresh = () => picker.show({ total: 3000, limit: 2500, subsetLimit: 500, reason: "overview" });
	const complete = async (request, id) => {
		request.resolve({ matches: 1, items: [{ id, title: "Paper " + id, type: id === "2" ? "book" : "journalArticle" }] });
		await new Promise(resolve => setImmediate(resolve));
	};
	const boxes = () => picker.results.querySelectorAll("input");
	for (let i = 0; i < 6; i++) refresh();
	assert.equal(pending.length, 1);
	await complete(pending[0], "1");
	assert.equal(boxes()[0].value, "1", "first results remain usable during catch-up");
	assert.equal(picker.page.disabled, false);
	assert.equal(pending.length, 2, "one catch-up search for five refreshes");
	picker.page.onclick();
	await complete(pending[1], "1");
	assert.ok(boxes()[0].checked, "keep selection across refreshes");
	refresh();
	refresh();
	picker.input.value = "new";
	picker.input.oninput();
	assert.equal(boxes().length, 0, "stale rows cannot be selected while typing");
	debounce();
	assert.equal(pending[3].query, "new");
	await complete(pending[3], "2");
	await complete(pending[2], "3");
	assert.equal(boxes()[0].value, "2", "late background response discarded");
	assert.equal(picker.results.children[0].children[1], "book");
	assert.equal(pending.length, 4);
	refresh();
	refresh();
	picker.hide();
	await complete(pending[4], "4");
	assert.equal(pending.length, 5, "no queued search after hiding");
	assert.ok(picker.open.disabled);

	// Only acknowledge the counts after they have been rendered. A new
	// picker has no filter chart left to reuse, even with the same query.
	picker.renderFacets = () => {};
	refresh();
	pending[5].resolve({ items: [], matches: 0, matchIDs: [], facets: {}, summaryRevision: 7 });
	await new Promise(resolve => setImmediate(resolve));
	refresh();
	assert.equal(pending[6].revision, 7);
	picker.hide();
	refresh();
	assert.equal(pending[7].revision, null);
	picker.hide();
}
console.log("ok - picker coalesces import refreshes and respects typing and cancellation");
