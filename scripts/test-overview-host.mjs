#!/usr/bin/env node
// Exercise the real tab host and model. Only Zotero's window and item store are simulated.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fixture, library } from "./model-fixture.mjs";

function workspace() {
	const data = fixture();
	const { zotero, model, resolver } = data;
	const context = vm.createContext({ setTimeout, clearTimeout, Zotero: zotero, CitationGraphModel: model, CitationGraphResolver: resolver });
	loadScript(context, "src/plugin.js");
	// This window has no styles to resolve. test-native-colours.mjs has one that does.
	context.CitationGraphNativeColours.read = () => null;
	const plugin = context.CitationGraph;
	let serial = 0;
	const win = {
		focus() {},
		getComputedStyle: () => ({}),
		Zotero_Tabs: { add: () => ({ id: ++serial }), select() {} }
	};
	zotero.Prefs.set = () => {};
	plugin.buildTab = (win, tab, scope) => ({
		win, scope, pane: {}, iframe: {
			ownerDocument: { defaultView: win, documentElement: { getAttribute() {} } },
			contentWindow: { postMessage() {} }
		}
	});
	const hostFor = id => plugin._tabs.get(id).iframe._cgHost;
	return { ...data, plugin, win, hostFor };
}

const graph = async (host, mode, focus) => JSON.parse(await host.getGraph(mode, focus));
const ids = count => Array.from({ length: count }, (_, i) => String(i + 1));

{
	const { model, Paper, collection } = fixture();
	const threshold = model.OVERVIEW_THRESHOLD;
	assert.ok(Number.isInteger(threshold) && threshold > 0 && threshold < model.MAX_ITEMS);
	const root = collection("Methods");
	const child = collection("Meta-analysis", root);
	const scope = { type: "collection", id: root.id };
	for (let i = 1; i <= threshold; i++) new Paper(i, [root, child]);
	new Paper(threshold + 1, [root], { deleted: true });
	assert.equal((await model.build(scope, { mode: "auto" })).nodes.length, threshold);
	new Paper(threshold + 2, [child]);
	const graph = await model.build(scope, { mode: "auto" });
	assert.equal(graph.nodes.length, threshold + 1, "crossing the picker threshold still opens the graph");
	assert.equal(graph.overviewThreshold, threshold);
	assert.equal(graph.nodes.at(-1).id, String(threshold + 2), "preserve Zotero IDs across deleted records");
	model.collect = () => assert.fail("overview must skip full metadata, relations and attachments");
	model.buildCitations = () => assert.fail("the picker should not load citations");
	const summary = await model.build(scope, { mode: "overview" });
	assert.ok(summary.limited);
	assert.equal(summary.reason, "overview");
	assert.equal(summary.total, threshold + 1, "count regular papers once across descendants");
	assert.equal(summary.nodes.length, 0);
}
console.log("ok - optional selection threshold, duplicate memberships and early exit on request");

{
	const { model, Paper, plugin, win, hostFor } = workspace();
	const total = model.OVERVIEW_THRESHOLD + 1;
	for (let i = 1; i <= total; i++) new Paper(i, [], { date: i === 1 ? "1984" : "2010" });
	const id = await plugin.openGraph(library, { win });
	const host = hostFor(id);
	const entry = plugin._tabs.get(id);
	assert.equal((await graph(host)).nodes.length, total);
	assert.equal(entry.itemIDs.size, total);
	assert.equal((await graph(host, "overview")).reason, "overview");
	assert.equal(entry.itemIDs.size, 0);
	// Closing a content browser invalidates its objects while Zotero reads items.
	const page = Proxy.revocable({ type: "17" }, {});
	const superseded = host.searchScope("article", 0, 100, page.proxy);
	page.revoke();
	const filtered = await host.searchScope("article", 0, 100, { year: "1984" });
	assert.equal(await superseded, null, "cancel the previous search when filters change");
	assert.deepEqual(Array.from(filtered.items, row => row.id), ["1"]);
	assert.equal((await graph(host, "detail")).nodes.length, total);
	assert.equal((await graph(host)).nodes.length, total, "a refresh keeps the user's decision");
	await assert.rejects(async () => host.searchScope("", 0, 100), /no longer needs a smaller selection/);
	await assert.rejects(host.openSubset(["1"]), /selection changed/);
	assert.equal((await graph(host, "overview")).reason, "overview");
	assert.equal((await graph(host)).reason, "overview");
	assert.equal(entry.itemIDs.size, 0, "no stale item permissions");
	await assert.rejects(host.makeCollection("Private", ["1"]), /no longer in this view/);
	await assert.rejects(host.openSubset(ids(total)), /fewer|selection/i);
	assert.equal(plugin._tabs.size, 1);
}
console.log("ok - filters, mode changes, refresh and host permissions");

{
	const { plugin, win, zotero, Paper, hostFor } = workspace();
	let notify, scans = 0;
	zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
	plugin.registerNotifier();
	for (let i = 1; i <= 350; i++) new Paper(i, [], { date: "2019" });
	const host = hostFor(await plugin.openGraph(library, { win }));
	await graph(host, "overview");
	const getAll = zotero.Items.getAll;
	zotero.Items.getAll = lib => { scans++; return getAll(lib); };
	const page = offset => host.searchScope("article", offset, 100, { year: "2019" });
	assert.equal((await page(0)).matchIDs.length, 350);
	assert.equal((await page(100)).items[0].id, "101");
	assert.equal((await page(300)).items.length, 50);
	assert.equal((await page(0)).facets.years[0].count, 350);
	assert.equal(scans, 1, "moving between pages should not rescan the library");
	assert.equal((await host.searchScope("article", 0, 100, { year: "2020" })).matches, 0);
	assert.equal((await page(0)).matches, 350);
	zotero.Items.get(101).date = "2021";
	notify("modify", "item", [101]);
	clearTimeout(plugin._refreshTimer);
	assert.equal((await page(100)).items[0].id, "102", "a notifier invalidates cached matches immediately");
	assert.equal(scans, 4);
}
console.log("ok - reuse page index until the filters or the library change");

{
	const { plugin, win, zotero, model, Paper, collection, hostFor } = workspace();
	let notify;
	zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
	plugin.registerNotifier();
	const inbox = collection("Inbox");
	const archive = collection("Archive");
	new Paper(1, [inbox]);
	const moved = new Paper(2, [inbox]);
	new Paper(3, [inbox]);
	const host = hostFor(await plugin.openGraph(library, { win }));
	await graph(host, "overview");
	const page = (offset, revision) => host.searchScope("", offset, 1, { group: String(inbox.id) }, revision);
	const first = await page(0);
	assert.deepEqual(Array.from(first.matchIDs), ["1", "2", "3"]);

	// Hold the second row while Zotero reports that it left the filtered collection.
	const read = Promise.withResolvers();
	const itemsByIDs = model.itemsByIDs;
	let requested;
	model.itemsByIDs = paperIDs => {
		requested = Array.from(paperIDs);
		return read.promise;
	};
	const pending = page(1, first.summaryRevision);
	assert.deepEqual(requested, [moved.id]);
	model.itemsByIDs = itemsByIDs;

	inbox.items.splice(inbox.items.indexOf(moved.id), 1);
	archive.items.push(moved.id);
	moved.owners = [archive];
	notify("remove", "collection-item", [`${inbox.id}-${moved.id}`]);
	notify("add", "collection-item", [`${archive.id}-${moved.id}`]);
	clearTimeout(plugin._refreshTimer);
	read.resolve([moved]);
	assert.equal(await pending, null, "discard the stale page before another query starts");

	// Acknowledging the old summary must still return fresh counts and selection IDs.
	const refreshed = await page(1, first.summaryRevision);
	assert.notEqual(refreshed.summaryRevision, first.summaryRevision);
	assert.deepEqual(Array.from(refreshed.matchIDs), ["1", "3"]);
	assert.equal(refreshed.items[0].id, "3");
	assert.deepEqual(Array.from(refreshed.facets.groups, group => [group.label, group.count]), [["Inbox", 2], ["Archive", 1]]);
}
console.log("ok - moving a paper cancels a cached page read and refreshes the filtered results");

{
	const { model, Paper, plugin, win, hostFor } = workspace();
	for (let i = 1; i <= model.OVERVIEW_THRESHOLD; i++) new Paper(i);
	const id = await plugin.openGraph(library, { win });
	const host = hostFor(id);
	assert.equal((await graph(host)).nodes.length, model.OVERVIEW_THRESHOLD);
	new Paper(model.OVERVIEW_THRESHOLD + 1);
	assert.equal((await graph(host)).nodes.length, model.OVERVIEW_THRESHOLD + 1, "an import must not interrupt a Desk edit");

	// Hold a real read in each graph mode until the user returns to the picker.
	for (const method of ["collect", "citationPapers"]) {
		if (method === "citationPapers") {
			for (let i = model.OVERVIEW_THRESHOLD + 2; i <= model.MAX_ITEMS + 1; i++) new Paper(i);
		}
		const read = model[method];
		const started = Promise.withResolvers();
		const resume = Promise.withResolvers();
		model[method] = async (...args) => {
			started.resolve();
			await resume.promise;
			return read.apply(model, args);
		};
		const pending = graph(host, "detail");
		await started.promise;
		const overview = await graph(host, "overview");
		resume.resolve();
		assert.ok(overview.sequence > 0);
		assert.equal(await pending, null, "the newer mode cancels an older detail request");
		assert.equal(plugin._tabs.get(id).itemIDs.size, 0);
		assert.equal((await graph(host)).reason, "overview");
		model[method] = read;
	}

	// A tab can switch modes while Zotero is still reading the chosen papers.
	let verify;
	model.checkIDsInScope = () => new Promise(resolve => { verify = resolve; });
	const selection = Proxy.revocable(["1"], {});
	const opening = host.openSubset(selection.proxy);
	selection.revoke();
	await graph(host, "detail");
	verify(true);
	await assert.rejects(opening, /select fewer papers/);
	assert.equal(plugin._tabs.size, 1);
}
console.log("ok - active view survives imports and stale detail responses cannot restore permissions");

{
	const { model, Paper, plugin, win, hostFor, items } = workspace();
	for (let i = 1; i <= model.MAX_ITEMS + 1; i++) new Paper(i);
	const parentID = await plugin.openGraph(library, { win });
	const parent = hostFor(parentID);
	const entryIDs = () => plugin._tabs.get(parentID).itemIDs;
	for (const mode of [undefined, "detail"]) {
		const data = await graph(parent, mode);
		assert.equal(data.citationOnly, true);
		assert.deepEqual(data.nodes.map(node => node.id), ids(model.MAX_ITEMS + 1));
		assert.equal(entryIDs().size, data.nodes.length);
		assert.ok(entryIDs().has(String(model.MAX_ITEMS + 1)));
		await assert.rejects(parent.openSubset(["1"]), /selection changed/, "selection requires the explicit picker");
		assert.equal((await graph(parent, "overview")).total, model.MAX_ITEMS + 1);
		assert.equal(entryIDs().size, 0);
	}
	const foreign = new Paper(model.MAX_ITEMS + 2, [], { libraryID: 2 });
	for (const invalid of [[], ["1", "1"], [String(foreign.id)], ids(501)]) {
		await assert.rejects(parent.openSubset(invalid), /selection changed/);
	}
	items.get(501).deleted = true;
	await assert.rejects(parent.openSubset(["501"]), /selection changed/, "verify current membership before opening");
	assert.equal(plugin._tabs.size, 1);

	const [first, second] = await Promise.all([parent.openSubset(ids(500)), parent.openSubset(ids(500).reverse())]);
	assert.equal(first, second, "same selection in reverse order reuses the new tab");
	assert.notEqual(first, parentID);
	assert.equal(plugin._tabs.size, 2);
	const entry = plugin._tabs.get(first);
	assert.equal(entry.win, win);
	assert.equal(entry.detail, true);
	assert.notEqual(model.scopeKey(entry.scope), model.scopeKey(library));
	assert.deepEqual((await graph(hostFor(first))).nodes.map(node => node.id), ids(500));
	assert.equal(plugin._tabs.get(parentID).itemIDs.size, 0);
	await graph(hostFor(first), "overview");
	assert.equal(await parent.openSubset(ids(500)), first);
	assert.equal((await graph(hostFor(first))).nodes.length, 500, "reopen an existing selection directly");
	const single = await parent.openSubset(["1"], true);
	assert.equal(hostFor(single).getSettings().focus, "1");
}
console.log("ok - read access beyond the write guard, revalidation and independent, deduplicated subset tabs");

{
	const { model, Paper, cache, plugin, win, hostFor } = workspace();
	const papers = Array.from({ length: model.OVERVIEW_THRESHOLD + 1 }, (_, i) => new Paper(i + 1, [], { firstCreator: "" }));
	const id = await plugin.openGraphForItem(papers[0], win);
	const host = hostFor(id);
	assert.equal(host.getSettings().focus, "1");
	assert.equal((await graph(host)).nodes.length, papers.length, "focus survives settings being consumed first");
	assert.equal(await plugin.openGraphForItem(papers[1], win), id);
	assert.equal(plugin._tabs.size, 1);
	await graph(host, "overview");
	model.MAX_EDGES = 1;
	cache(papers[0], ["W2", "W3"]);
	cache(papers[1], []);
	cache(papers[2], []);
	const dense = await graph(host, "detail");
	assert.equal(dense.citationOnly, true);
	assert.deepEqual(dense.relations.citation.map(edge => edge.s + ">" + edge.t).sort(), ["2>1", "3>1"]);
	assert.equal(plugin._tabs.get(id).itemIDs.size, papers.length);
	await graph(host, "overview");
	const subset = await host.openSubset(["1", "2"]);
	const small = await graph(hostFor(subset));
	assert.ok(!small.citationOnly);
	assert.equal(small.relations.citation.length, 1);
}
console.log("ok - item focus and complete citations when optional analysis exceeds its budget");

{
	const { plugin, win, hostFor, Paper, cache, collection } = workspace();
	const group = collection("Methods");
	const centre = new Paper(1, [group]);
	cache(centre, ["W2", "W3"]);
	cache(new Paper(2), []);
	cache(new Paper(3), ["W1"]);
	cache(new Paper(4), ["W1"]);
	cache(new Paper(5, [group]), ["W2"]);
	const id = await plugin.openLocalGraph(centre, win);
	const host = hostFor(id);
	const settings = host.getSettings();
	assert.equal(settings.focus, "1");
	assert.equal(settings.graphOnly, true);
	assert.equal(host.getSettings().graphOnly, false, "expansion is a one-time request");
	assert.deepEqual((await graph(host)).nodes.map(node => node.id), ids(4), "both directions, no duplicates or second-hop papers");
	const frame = plugin._tabs.get(id).iframe;
	frame._cgReady = true;
	let message;
	frame.contentWindow.postMessage = data => { message = data; };
	assert.equal(await plugin.openLocalGraph(centre, win), id);
	assert.equal(message.cg, "expandGraph");
	assert.equal(message.focus, "1");
	const full = await plugin.openGraph({ type: "collection", id: group.id }, { win, graphOnly: true });
	assert.notEqual(full, id);
	assert.equal(hostFor(full).getSettings().graphOnly, true);
	assert.deepEqual((await graph(hostFor(full))).nodes.map(node => node.id), ["1", "5"]);
}
console.log("ok - preview expansion includes all direct neighbours and reuses the correct tab");

{
	const { plugin, win, model, Paper, hostFor } = workspace();
	const centre = new Paper(1);
	const citedBy = Array.from({ length: model.MAX_ITEMS }, (_, index) => new Paper(index + 2));
	const foreign = new Paper(citedBy.length + 2, [], { libraryID: 2 });
	const unrelated = new Paper(citedBy.length + 3);
	model.neighbours = async () => ({ cites: [foreign], citedBy });
	const id = await plugin.openLocalGraph(centre, win);
	const host = hostFor(id);
	assert.equal(host.getSettings().focus, String(centre.id));
	const local = await graph(host);
	assert.equal(local.citationOnly, true);
	assert.deepEqual(local.nodes.map(node => node.id), ids(citedBy.length + 1));
	const allowed = plugin._tabs.get(id).itemIDs;
	assert.ok(!allowed.has(String(foreign.id)));
	assert.ok(!allowed.has(String(unrelated.id)));
}
console.log("ok - large local previews open directly and authorize only same-library neighbours");

// Use smaller budgets to exercise a ranked graph, a jump into the omitted
// tail, and full-scope filters without depending on machine speed.
{
	const { plugin, win, Paper, model, hostFor, cache } = workspace();
	model.MAX_ITEMS = 4;
	model.MAX_GRAPH_PAPERS = 6;
	const papers = Array.from({ length: 20 }, (_, i) => new Paper(i + 1));
	for (const paper of papers) cache(paper, [], { openalex: { id: "W" + paper.id, cited_by_count: paper.id } });
	const id = await plugin.openGraph(library, { win, focus: "2" });
	const host = hostFor(id);
	await host.getSettings();
	const first = await graph(host);
	assert.equal(first.total, 20);
	assert.deepEqual(first.nodes.map(node => node.id), ["2", "16", "17", "18", "19", "20"]);
	const lookup = await plugin.collectForLookup(library, plugin._tabs.get(id));
	assert.deepEqual(Array.from(lookup.items, item => item.id), [2, 16, 17, 18, 19, 20]);
	assert.equal(await host.suggestions(), "[]");
	assert.equal((await graph(host, "overview")).ranked, true);
	assert.equal((await host.searchScope("", 0, 100)).matches, 20);
	assert.equal((await graph(host, "detail", "1")).nodes[0].id, "1");
	await assert.rejects(host.makeCollection("Private", ["2"]), /no longer in this view/);
	const entry = plugin._tabs.get(id);
	entry.selected = ["1"];
	assert.equal((await graph(host)).nodes[0].id, "1");
	assert.equal((await graph(host, "detail", "999")).nodes[0].id, "15", "never insert a foreign paper");
}
console.log("ok - ranked subset, actual lookup scope, focus, selection and full-scope filters");

{
	const { model, Paper, cache } = fixture();
	model.MAX_EDGES = 10;
	model.MAX_GRAPH_CITATIONS = 20;
	const papers = Array.from({ length: 10 }, (_, i) => new Paper(i + 1));
	for (const paper of papers) cache(paper, papers.map(other => "W" + other.id));
	const graph = await model.build(library);
	assert.equal(graph.total, 10);
	assert.equal(graph.nodes.length, 5);
	assert.equal(graph.relations.citation.length, 20);
	assert.equal(new Set(graph.relations.citation.map(edge => edge.s + ">" + edge.t)).size, 20);
}
console.log("ok - ultra-dense graphs keep all directed citations within the displayed set");

{
	const { plugin, win, Paper, model, hostFor, zotero } = workspace();
	model.MAX_ITEMS = 2;
	new Paper(1);
	new Paper(2);
	const third = new Paper(3);
	const id = await plugin.openGraph(library, { win });
	const host = hostFor(id);
	const entry = plugin._tabs.get(id);
	const displayed = [];
	const reader = {
		select: items => displayed.push(items[0].id),
		canClose: async () => false
	};
	zotero.Reader = { openPreview() {} };
	Object.assign(entry, { selected: ["1"], deck: {}, sidenav: {}, splitter: {}, reader });
	assert.equal(host.getSettings().readerAvailable, true);
	assert.equal((await graph(host)).citationOnly, true);
	assert.equal(await graph(host, "overview"), null, "respect unsaved annotations");
	assert.equal(entry.limited, false);
	assert.ok(entry.itemIDs.has("1"));
	third.deleted = true;
	assert.ok(!(await graph(host)).citationOnly);
	assert.equal(entry.reader, reader);
	assert.deepEqual(displayed, [1, 1]);
}
console.log("ok - native reader follows a compact graph back to full detail and can veto closing");

// An import can finish before the tab receives the notifier. Only the
// existing papers belong to a lookup launched from that still-visible tab.
{
	const { plugin, win, Paper, hostFor, zotero } = workspace();
	new Paper(1);
	new Paper(2);
	const id = await plugin.openGraph(library, { win });
	const entry = plugin._tabs.get(id);
	const host = hostFor(id);
	await assert.rejects(host.fetch(true), /Open a graph/);
	await graph(host);
	new Paper(3);
	const getAll = zotero.Items.getAll;
	zotero.Items.getAll = () => assert.fail("a graph lookup must not load the entire library");
	const lookup = await plugin.collectForLookup(library, entry);
	assert.deepEqual(Array.from(lookup.items, item => item.id), [1, 2]);
	zotero.Items.getAll = getAll;
	const menu = await plugin.collectForLookup(library);
	assert.equal(menu.items.length, 3, "the native library action keeps its original scope");

	// The user opens Overview while metadata is loading. Do not send the
	// previous tab contents to the catalogue after it has closed.
	const started = Promise.withResolvers(), resume = Promise.withResolvers();
	zotero.Items.loadDataTypes = () => {
		started.resolve();
		return resume.promise;
	};
	plugin.fetchItems = () => assert.fail("a stale graph cannot start a lookup");
	const pending = host.fetch(true);
	await started.promise;
	await graph(host, "overview");
	resume.resolve();
	await assert.rejects(pending, /graph changed/);
	await assert.rejects(host.fetch(false), /Open a graph/);
}
console.log("ok - an unrefreshed tab cannot look up new imports and stale requests never reach the catalogue");

// A group may exceed the full metadata budget. Its graph ID permissions
// and actual collection membership must both be checked before writing.
{
	const { plugin, win, Paper, collection, model, hostFor, zotero } = workspace();
	const parent = collection("Research");
	const child = collection("Recent", parent);
	const scope = { type: "collection", id: parent.id };
	parent.isEditable = () => true;
	zotero.Libraries.get = () => ({ editable: true });
	const count = model.MAX_ITEMS + 1;
	for (let i = 1; i <= count; i++) new Paper(i, [child]);
	const id = await plugin.openGraph(scope, { win });
	const host = hostFor(id);
	assert.equal((await graph(host)).citationOnly, true);
	const newcomer = new Paper(count + 1, [child]);
	const calls = [];
	zotero.DB = { executeTransaction: write => write() };
	zotero.Collection = class {
		async save() {}
		async addItems(ids) { calls.push(Array.from(ids)); }
	};
	await host.makeCollection("Set", ids(count));
	assert.deepEqual(calls, [ids(count).map(Number)]);
	await assert.rejects(host.makeCollection("Unseen", [String(newcomer.id)]), /no longer in this view/);
	child.items.shift();
	await assert.rejects(host.makeCollection("Removed", ids(count)), /collection changed/);
	const lookup = await plugin.collectForLookup(scope, plugin._tabs.get(id));
	assert.deepEqual(Array.from(lookup.items, item => item.id), ids(count).map(Number).slice(1));
	assert.equal(calls.length, 1);
}
console.log("ok - compact graphs can group visible papers while excluding removed and new papers");
