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

const graph = async (host, mode) => JSON.parse(await host.getGraph(mode));
const ids = count => Array.from({ length: count }, (_, i) => String(i + 1));

{
	const { model, Paper, collection } = fixture();
	const threshold = model.OVERVIEW_THRESHOLD;
	assert.ok(Number.isInteger(threshold) && threshold > 0 && threshold < model.CITATION_ONLY_THRESHOLD);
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
	const superseded = host.searchScope("article", 0, 100);
	const filtered = await host.searchScope("article", 0, 100, { year: "1984" });
	assert.equal(await superseded, null, "cancel the previous search when filters change");
	assert.deepEqual(Array.from(filtered.items, row => row.id), ["1"]);
	assert.equal((await graph(host, "detail")).nodes.length, total);
	assert.equal((await graph(host)).nodes.length, total, "a refresh keeps the user's decision");
	await assert.rejects(async () => host.searchScope("", 0, 100));
	await assert.rejects(host.openSubset(["1"]));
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
			for (let i = model.OVERVIEW_THRESHOLD + 2; i <= model.CITATION_ONLY_THRESHOLD + 1; i++) new Paper(i);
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
	const opening = host.openSubset(["1"]);
	await graph(host, "detail");
	verify(true);
	await assert.rejects(opening);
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
		await assert.rejects(parent.openSubset(["1"]), "selection requires the explicit picker");
		assert.equal((await graph(parent, "overview")).total, model.MAX_ITEMS + 1);
		assert.equal(entryIDs().size, 0);
	}
	const foreign = new Paper(model.MAX_ITEMS + 2, [], { libraryID: 2 });
	for (const invalid of [[], ["1", "1"], [String(foreign.id)], ids(501)]) {
		await assert.rejects(parent.openSubset(invalid));
	}
	items.get(501).deleted = true;
	await assert.rejects(parent.openSubset(["501"]), "verify current membership before opening");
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
	const citedBy = Array.from({ length: model.CITATION_ONLY_THRESHOLD }, (_, index) => new Paper(index + 2));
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
