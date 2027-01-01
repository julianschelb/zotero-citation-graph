#!/usr/bin/env node
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fixture } from "./model-fixture.mjs";

let observer;
let invalidations = 0;
const context = vm.createContext({
	Zotero: { Notifier: { registerObserver(value) { observer = value; return 1; } } },
	CitationGraphResolver: { _libraryIndex: { clear() { invalidations++; } } },
	setTimeout, clearTimeout
});
loadScript(context, "src/plugin.js");
loadScript(context, "src/model.js");
let useS2 = false;
context.Zotero.Prefs = { get: () => useS2 };
assert.equal(context.CitationGraphModel.incomplete({ failed: { s2: true } }), false);
useS2 = true;
assert.equal(context.CitationGraphModel.incomplete({ failed: { s2: true } }), true);
assert.equal(context.CitationGraphModel.incomplete({ failed: { openalex: true } }), true);
const plugin = context.CitationGraph;
plugin.refreshViews = () => {};
plugin.registerNotifier();
observer.notify();
assert.equal(invalidations, 1, "item changes invalidate the citation index");
clearTimeout(plugin._refreshTimer);

let finish;
let created = 0;
let selected = 0;
plugin.createGraphTab = async (scope, key) => {
	created++;
	await new Promise(resolve => { finish = resolve; });
	plugin._tabs.set("tab1", { key, win: { Zotero_Tabs: { select() { selected++; } }, focus() {} }, iframe: {} });
	return "tab1";
};
const scope = { type: "library", libraryID: 1 };
const first = plugin.openGraph(scope);
const second = plugin.openGraph(scope);
assert.equal(created, 1, "concurrent calls create only one tab");
finish();
assert.equal(await first, "tab1");
assert.equal(await second, "tab1");
assert.equal(selected, 1);
assert.equal(plugin._opening.size, 0);

let finishCollect;
context.CitationGraphModel.collect = () => new Promise(resolve => { finishCollect = resolve; });
const item = { isEditable: () => true, deleted: false };
context.Zotero.Items = { get: ids => ids.map(() => item) };
const sidenav = { toggleDefaultStatus(disabled) { this.disabled = disabled; } };
const entry = { scope, text: {}, deck: {}, details: { render: async () => {} }, message: {}, sidenav };
const emptySelection = plugin.showSelection(entry, []);
await plugin.showSelection(entry, [1]);
finishCollect({ items: [item] });
await emptySelection;
assert.equal(entry.deck.selectedPanel, entry.details, "an older empty selection must not hide a newer selected item");
assert.equal(sidenav.disabled, false, "an older empty selection must not disable the item buttons");
entry.count = 2;
for (const ids of [[], [1, 2]]) {
	await plugin.showSelection(entry, ids);
	assert.equal(entry.deck.selectedPanel, entry.message);
	assert.equal(sidenav.disabled, true, "section buttons need one paper");
	await plugin.showSelection(entry, [1]);
	assert.equal(sidenav.disabled, false, "selecting one paper restores the section buttons");
}

// Beside an open PDF the item pane stays on the paper of that PDF while nothing is selected.
{
	const reading = { id: 9, isEditable: () => true, deleted: false };
	entry.reader = { subject: reading, select() {} };
	await plugin.showSelection(entry, []);
	assert.deepEqual([entry.deck.selectedPanel, entry.details.item, sidenav.disabled], [entry.details, reading, false],
		"nothing selected: the paper of the PDF");
	await plugin.showSelection(entry, [1, 2]);
	assert.equal(entry.deck.selectedPanel, entry.message, "several papers are counted as before");
	await plugin.showSelection(entry, [1]);
	assert.equal(entry.details.item, item);
	entry.reader.subject = null;
	await plugin.showSelection(entry, []);
	assert.equal(entry.deck.selectedPanel, entry.message, "a PDF pane that is about no paper leaves the count");
	delete entry.reader;
}

// The PDF and the item pane follow the same selection. A PDF refresh should
// leave the user's current section and scroll position alone.
{
	let renders = 0;
	const selections = [];
	const tab = {
		win: { innerWidth: 1200 }, pane: { collapsed: false }, splitter: { setAttribute() {} },
		deck: {}, sidenav, initialPinHandled: true, details: { async render() { renders++; } },
		reader: { select(items) { selections.push(items); } }
	};
	await plugin.showSelection(tab, [1]);
	assert.equal(tab.details.item, item);
	assert.equal(selections[0][0], item);
	plugin.refreshReader(tab);
	assert.equal(selections.length, 2);
	assert.equal(renders, 1);
	tab.win.innerWidth = 900;
	plugin.resizeTabPane(tab);
	assert.equal(tab.pane.collapsed, true);
	plugin.togglePane(tab);
	plugin.resizeTabPane(tab);
	assert.equal(tab.pane.collapsed, false, "respect an explicitly reopened sidebar");
}

// A narrow window hides the pane when the first paper is selected. Zotero
// may defer a request to pin a custom section until a later render.
{
	let ready = false, pin = "", scrolls = 0, finishScroll;
	const tab = {
		pane: { collapsed: true }, win: { innerWidth: 900 }, splitter: { setAttribute() {} }, deck: {}, sidenav,
		details: {
			async render() {},
			get pinnedPane() { return pin; },
			set pinnedPane(value) { if (ready) pin = value; },
			async scrollToPane() {
				scrolls++;
				if (scrolls === 1) await new Promise(resolve => { finishScroll = resolve; });
			}
		}
	};
	plugin._paneID = "citations";
	await plugin.showSelection(tab, [1]);
	assert.equal(scrolls, 0);
	plugin.togglePane(tab, true);
	await new Promise(resolve => setImmediate(resolve));
	assert.ok(!tab.initialPinHandled, "a deferred pin must not be recorded as successful");
	ready = true;
	const initialScroll = plugin.showSelection(tab, [2]);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(pin, "citations");
	assert.equal(scrolls, 1);
	tab.details.pinnedPane = "info";
	await plugin.showSelection(tab, [3]);
	assert.equal(pin, "info", "respect a new pin while the first scroll is pending");
	finishScroll();
	await initialScroll;
	tab.initialPinHandled = false;
	plugin.togglePane(tab, false);
	plugin.togglePane(tab, true);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(scrolls, 2, "opening a hidden pane retries a pending pin");
	tab.initialPinHandled = false;
	tab.details.pinnedPane = "";
	tab.tabID = "restored";
	tab.win.Zotero_Tabs = { selectedID: "other" };
	tab.details.skipRender = true;
	await plugin.showSelection(tab, [1]);
	assert.equal(tab.details.skipRender, true, "background panes stay suspended");
	assert.equal(pin, "citations", "a restored background tab still receives the initial pin");
	assert.equal(scrolls, 2, "let Zotero scroll when the tab becomes active");
	tab.win.Zotero_Tabs.selectedID = tab.tabID;
	let renderedItem;
	tab.details.render = () => { if (!tab.details.skipRender) renderedItem = tab.details.item; };
	await plugin.showSelection(tab, [2]);
	assert.equal(renderedItem, item, "an active tab cannot silently skip a new selection");
	plugin._paneID = null;
}
let logged;
context.Zotero.logError = e => { logged = e; };
const failure = new Error("lookup failed");
await plugin.runFetchCommand(async () => { throw failure; });
assert.equal(logged, failure, "menu command failures are handled and logged");
console.log("Integration tests passed");

const resolver = context.CitationGraphResolver;
resolver._lookupEpoch = 0;
resolver.checkLookup = epoch => { if (epoch !== resolver._lookupEpoch) throw Error("cancelled"); };
plugin.fetchItems = () => assert.fail("request after clear");
const lookup = plugin.fetchScope(scope);
resolver._lookupEpoch++;
finishCollect({ items: [item] });
await assert.rejects(lookup, /cancelled/);

const model = context.CitationGraphModel;
context.Zotero.Utilities = { Internal: { md5: text => text === "AB" ? "000000000001" : "000000000002" } };
context.Zotero.Items.get = id => ({ key: id === 1 ? "A" : "B" });
const selection = { type: "items", itemIDs: [1, 2], libraryID: 1 };
const desk = model.scopeKey(selection);
plugin._tabs = new Map([["pair", { scope: selection }]]);
const persisted = {};
plugin.setPref = (key, value) => { persisted[key] = value; };
plugin.rememberTabs();
plugin.pref = key => persisted[key];
context.Zotero.Items.get = id => id === 1 ? { key: "A" } : null;
plugin._tabs.clear();
let restored;
plugin.openGraph = scope => { restored = scope; };
await plugin.restoreTabs();
assert.equal(model.scopeKey(restored), desk);
assert.equal(JSON.stringify(restored), JSON.stringify(selection));
const differentLibrary = { ...selection, libraryID: 2 };
model.restoreSelection(differentLibrary, desk);
assert.notEqual(model.scopeKey(differentLibrary), desk);
console.log("ok - clear during collection and restored selection desk identity");

// L11. Colliding keys and identical names must not mix a read-only group with a personal library.
{
	const { model, resolver, zotero, Paper, collection, cache } = fixture();
	const personal = collection("Methods"), group = collection("Methods", null, 2);
	group.key = personal.key;
	const a = new Paper(1, [personal]), b = new Paper(2, [personal]);
	const copy = paper => new Paper(paper.id + 2, [group], { libraryID: 2, key: paper.key, title: paper.title });
	const c = copy(a), d = copy(b);
	cache(a, ["W2"]);
	cache(b, []);
	cache(c, ["W5"]);
	cache(d, ["W3", "W5"]);
	zotero.Libraries.get = id => ({ editable: id === 1 });
	const doi = "10.0000/missing";
	resolver.lookupWorks = async ids => {
		assert.deepEqual([...ids], ["W5"]);
		return [{ doi, title: "Missing work" }];
	};
	const ctx = vm.createContext({ Zotero: zotero, CitationGraphModel: model, CitationGraphResolver: resolver });
	loadScript(ctx, "src/plugin.js");
	const iframe = { contentWindow: { postMessage() {} } };
	const host = ctx.CitationGraph.makeHost("group", { scope: { type: "collection", id: group.id }, iframe });
	const graph = JSON.parse(await host.getGraph());
	assert.notEqual(graph.key, model.scopeKey({ type: "collection", id: personal.id }));
	assert.deepEqual(graph.relations.citation.map(({ s, t }) => [s, t]), [["3", "4"]]);
	assert.deepEqual(Array.from((await host.navigation("4")).cites, item => item.id), ["3"]);
	assert.equal(host.setStatus, undefined);
	await assert.rejects(host.makeCollection("Private", ["1"]), /no longer in this view/);
	assert.ok(graph.nodes.every(node => !node.editable));
	await assert.rejects(host.makeCollection("Private", ["3"]), /read-only/);
	assert.equal(JSON.parse(await host.suggestions())[0].doi, doi);
	await assert.rejects(host.addWork(doi), /read-only/);
	group.items.pop();
	await assert.rejects(host.makeCollection("Private", ["4"]), /collection changed/);
}
console.log("ok - group citations, suggestions and writes stay in the correct library");
