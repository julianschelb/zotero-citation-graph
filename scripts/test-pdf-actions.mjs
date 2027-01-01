// Exercise the real menus, graph host and settings with local in-memory papers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture } from "./model-fixture.mjs";

const summary = { read: 1, cached: 2, links: 3, possible: 1, missing: 1, empty: 0, truncated: 0, stopped: false };
const strings = readFileSync(new URL("../locale/en-US/citation-graph.ftl", import.meta.url), "utf8");

function prepare() {
	const { zotero, resolver, model, collection, Paper } = fixture();
	const observers = new Map(), preferences = new Map(), settings = new Map();
	const win = { Zotero_Tabs: { selectedID: "zotero-pane" } };
	const shelf = collection("Shelf");
	const paper = new Paper(1, [shelf]);
	const attachment = { isRegularItem: () => false, topLevelItem: paper };
	const read = [], messages = [], refresh = [];
	const files = {
		async read(items, options) {
			read.push({ items, options });
			options.progress(1, "Extracting references");
			return summary;
		},
		async shutdown() {}
	};
	zotero.Prefs = {
		get: name => preferences.get(name),
		set(name, value) { preferences.set(name, value); observers.get(name)?.(); },
		registerObserver(name, callback) { observers.set(name, callback); return name; },
		unregisterObserver: name => observers.delete(name)
	};
	zotero.getMainWindow = () => win;
	zotero.HTTP = { request: () => assert.fail("A local read cannot send a request") };
	const document = {
		addEventListener() {},
		querySelector(selector) { return this.getElementById(selector.slice(1)); },
		getElementById(id) {
			if (!settings.has(id)) {
				settings.set(id, {
					addEventListener(type, handler) { this[type] = handler; },
					setAttribute(name, value) { this[name] = value; }
				});
			}
			return settings.get(id);
		}
	};
	const context = vm.createContext({
		document, Zotero: zotero, CitationGraphModel: model, CitationGraphResolver: resolver,
		CitationGraphDesk: { async flush() {} }, CitationGraphReader: { async flush() {} }, clearTimeout
	});
	loadScript(context, "src/plugin.js");
	loadScript(context, "content/preferences.js");
	const plugin = context.CitationGraph;
	zotero.CitationGraph = plugin;
	plugin.pdfs = () => files;
	plugin.post = (page, message) => messages.push({ page, message });
	plugin.refreshViews = except => refresh.push(except);
	plugin.watchCitationSources();
	return { plugin, zotero, resolver, context, observers, settings, win, shelf, paper, attachment, read, messages, refresh, files };
}

test("Settings separate visible sources, cancel stale work, and apply the network boundary to stale menus", async () => {
	const { plugin, resolver, context, settings, paper, observers, refresh } = prepare();
	context.CitationGraphPrefs.init(context.document);
	const menu = settings.get("cg-sources");
	assert.deepEqual({ ...plugin.citationSources() }, { pdf: true, catalogue: true, readOnOpen: true });
	assert.equal(settings.get("cg-sources").value, "both");
	const before = resolver._lookupEpoch;
	menu.value = "pdf";
	menu.command();
	assert.equal(resolver._lookupEpoch, before + 1);
	assert.equal(settings.get("cg-use-s2").disabled, true);
	assert.equal(settings.get("cg-oa-key").disabled, true);
	assert.equal(settings.get("cg-read-on-open").disabled, false);
	await assert.rejects(plugin.fetchItems([paper]), /Enable catalogues/);
	await assert.rejects(resolver.requestJSON("https://example.invalid/", {}, resolver._lookupEpoch), /disabled/);
	menu.value = "catalogue";
	menu.command();
	assert.equal(settings.get("cg-use-s2").disabled, false);
	assert.equal(settings.get("cg-read-on-open").disabled, true);
	await assert.rejects(plugin.readPDFs([paper]), /Enable PDFs/);
	assert.equal(refresh.length, 2);
	await plugin.shutdown();
	assert.equal(observers.size, 0);
});

test("Every native lookup has a preceding local command and only enabled sources can run", async () => {
	const { plugin, win, zotero, paper, attachment, shelf, read } = prepare();
	const menus = [], sections = [];
	zotero.MenuManager = { registerMenu(menu) { menus.push(menu); return menu.menuID; } };
	zotero.ItemPaneManager = { registerSection(section) { sections.push(section); return section.paneID; } };
	const row = { isCollection: () => true, ref: shelf };
	win.ZoteroPane = { getCollectionTreeRows: () => [row] };
	const frame = { _cgReady: true };
	plugin._tabs.set("tab", { win, iframe: frame });
	win.Zotero_Tabs.selectedID = "tab";
	plugin.registerMenus();
	plugin.registerSection();
	const context = { items: [attachment, paper], collectionTreeRows: [row] };
	const event = { target: { ownerDocument: { defaultView: win } } };
	const entries = menus.flatMap(({ menus }) => menus.flatMap(menu => menu.menus || [menu]));
	const check = (entry, expected) => {
		let enabled;
		entry.onShowing(event, { ...context, setEnabled: value => { enabled = value; } });
		assert.equal(enabled, expected, entry.l10nID);
	};
	const online = entries.filter(entry => entry.l10nID?.includes("-fetch"));
	assert.equal(online.length, 4);
	plugin.setPref("sources", "pdf");
	for (const entry of online) {
		const local = entries[entries.indexOf(entry) - 1];
		assert.equal(local.l10nID, entry.l10nID.replace("-fetch", "-read"));
		assert.ok(strings.includes(local.l10nID + " ="));
		check(entry, false);
		check(local, true);
		await local.onCommand(event, context);
	}
	const buttons = sections[0].sectionButtons;
	assert.deepEqual(Array.from(buttons, button => button.type), ["cg-open", "cg-read", "cg-fetch"]);
	const hidden = new Map();
	sections[0].onRender({ body: { classList: { add() {} } }, setSectionButtonStatus: (type, options) => hidden.set(type, options.hidden) });
	assert.deepEqual([...hidden], [["cg-read", false], ["cg-fetch", true]]);
	await buttons[1].onClick({ item: paper });
	assert.equal(read.length, 5);
	assert.ok(read.every(call => call.items.length === 1 && call.items[0] === paper));
	check(entries.find(entry => entry.l10nID === "citation-graph-menu-stop-reading"), false);
});

test("The graph can read only its papers, and receives one summary, progress and an updated graph", async () => {
	const { plugin, win, read, messages, refresh, shelf } = prepare();
	const frame = { _cgReady: true };
	const entry = { iframe: frame, win, itemIDs: new Set(["1"]), scope: { type: "collection", id: shelf.id } };
	const host = plugin.makeHost("tab", entry);
	entry.session.buildGraph = async () => ({ sequence: 4 });
	await assert.rejects(host.readPDFs(["2"]), /no longer/);
	assert.equal(read.length, 0);
	assert.deepEqual(JSON.parse(await host.readPDFs(["1"], true)), { summary, graph: { sequence: 4 } });
	assert.equal(read[0].options.force, true, "rebuild ignores the saved matches");
	assert.deepEqual(messages.map(({ message }) => message.phase), ["start", "progress", "done"]);
	assert.ok(messages.every(({ page, message }) => page === frame && message.cg === "lookup" && message.pdf));
	assert.deepEqual(refresh, [frame]);
	await host.readPDFs();
	assert.equal(read[1].options.force, false, "reading normally reuses saved matches");
	entry.limited = true;
	await assert.rejects(host.readPDFs(), /Open a graph/);
	assert.equal(read.length, 2);
});

test("Stop cancels active and queued work without cancelling a later read", async () => {
	const { plugin, files, paper, refresh } = prepare();
	const waiting = [];
	const except = { _cgReady: true };
	files.read = (items, { stopped }) => new Promise(resolve => {
		waiting.push(() => resolve({ ...summary, stopped: stopped() }));
	});
	const run = () => plugin.readPDFs([paper], { except });
	const requests = [run(), run()];
	plugin.stopReading();
	requests.push(run());
	waiting.forEach(finish => finish());
	assert.deepEqual((await Promise.all(requests)).map(result => result.stopped), [true, true, false]);
	assert.equal(refresh.length, 3, "the views can show partial results");
	assert.equal(plugin._pdfReads.size, 0);
});

test("Clearing citation data includes PDF findings and never skips an independent store", async () => {
	const { plugin, files, resolver, context, refresh } = prepare();
	const cleared = [];
	let allowed = false;
	context.Services = { prompt: { confirm: () => allowed } };
	context.CitationGraphDesk.clearThumbs = async () => cleared.push("thumbs");
	files.clear = async () => cleared.push("pdfs");
	resolver.clear = () => { throw Error("Catalogue store unavailable"); };
	await plugin.clearCache();
	assert.deepEqual(cleared, []);
	allowed = true;
	await assert.rejects(plugin.clearCache(), /Catalogue store/);
	assert.deepEqual(cleared, ["pdfs", "thumbs"]);
	assert.equal(refresh.length, 1);
	assert.match(strings, /citation-graph-clear-confirm =\s+\{ \$count ->\s+\[one\].*PDF findings and excerpts/);
});

test("Native reads use two short progress lines only while no graph is in front", async () => {
	const { plugin, zotero, paper, messages, files } = prepare();
	const popups = [];
	zotero.ProgressWindow = class {
		constructor() {
			const lines = this.lines = [];
			this.ItemProgress = class {
				constructor(icon, text) { this.text = text; lines.push(this); }
				setText(text) { this.text = text; }
				setProgress(value) { assert.equal(value, 100); }
				setError() { this.error = true; }
			};
		}
		changeHeadline(text) { this.title = text; }
		show() { popups.push(this); }
		startCloseTimer() { this.done = true; }
	};
	await plugin.readPDFs([paper]);
	assert.equal(messages.length, 0);
	assert.ok(popups[0].done);
	assert.deepEqual(popups[0].lines.map(line => line.text), ["citation-graph-reading-done", "citation-graph-reading-files"]);
	files.read = async () => { throw Error("Error at /private/tmp/test/local/file"); };
	await assert.rejects(plugin.readPDFs([paper]), /Error at/);
	assert.ok(popups[1].done && popups[1].lines[0].text.startsWith("✕ "));
	assert.equal(popups[1].lines[1].text, "Error at …/file");
	const shown = {};
	plugin.string = (name, args) => { shown[name] = args; return name; };
	files.read = async () => ({ ...summary, empty: 3, error: 2, truncated: 4 });
	await plugin.readPDFs([paper]);
	assert.deepEqual({ ...shown["citation-graph-reading-files"] }, { read: 1, cached: 2, skipped: 10 });
	files.read = async () => { throw Error("W".repeat(90)); };
	await assert.rejects(plugin.readPDFs([paper]), /WW/);
	assert.equal(popups[3].lines[1].text, "W".repeat(27) + "…");
});

test("Stop during collection loading prevents a late read, even after the selection has loaded", async () => {
	const { plugin, paper, shelf } = prepare();
	let finish;
	plugin.collectForLookup = () => new Promise(resolve => { finish = resolve; });
	plugin.readPDFs = () => assert.fail("Cancelled while waiting for the collection");
	const pending = plugin.readPDFScope({ type: "collection", id: shelf.id });
	plugin.stopReading();
	finish({ items: [paper] });
	await pending;
	assert.equal(plugin._pdfReads.size, 0);
});

test("The graph in front receives the result if a collection switch replaces the original graph", async () => {
	const { plugin, paper, files, messages, win } = prepare();
	const old = { _cgReady: true, isConnected: true };
	const current = { _cgReady: true, isConnected: true };
	plugin._tabs.set("tab", { win, iframe: current });
	win.Zotero_Tabs.selectedID = "tab";
	files.read = async (items, { progress }) => {
		for (let i = 0; i < 5000; i++) progress(i / 5000, "Extracting references");
		progress(1, "Done");
		old.isConnected = false;
		return summary;
	};
	await plugin.readPDFs([paper], { except: old });
	assert.equal(messages[0].page, old);
	assert.ok(messages.length < 50, "avoid flooding the page with one update per paper");
	assert.equal(messages.at(-1).page, current);
	assert.equal(messages.at(-1).message.phase, "done");
});

// Advance collection opening explicitly so fast switching is deterministic.
function opening() {
	const fixture = prepare();
	const { plugin, context, shelf, win } = fixture;
	const timers = new Map();
	context.setTimeout = (run, ms) => { timers.set(run, ms); return run; };
	context.clearTimeout = run => timers.delete(run);
	const entry = {
		win, iframe: { _cgReady: true }, libraryID: shelf.libraryID, scope: { type: "collection", id: shelf.id },
		itemIDs: new Set(["1"])
	};
	plugin._tabs.set("graph", entry);
	plugin.makeHost("graph", entry);
	function select(id) {
		win.Zotero_Tabs.selectedID = id;
		plugin.editors.changed(plugin, win);
	}
	const start = () => {
		const [timer] = [...timers.keys()];
		assert.equal(timers.get(timer), 600);
		timers.delete(timer);
		return timer();
	};
	return { ...fixture, timers, entry, select, start };
}

test("Only a visible collection starts a read, once, after navigation settles", async () => {
	const { plugin, entry, timers, select, start, read, messages, refresh, files } = opening();
	const readFiles = files.read;
	files.read = async (...args) => ({ ...await readFiles(...args), cached: 1, scanned: 0, changed: false });
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 0, "restored in a background tab");
	select("graph");
	assert.equal(timers.size, 1);
	select("zotero-pane");
	assert.equal(timers.size, 0, "quickly passing through cancels the timer");
	select("graph");
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 1, "a metadata refresh cannot duplicate the read");
	await start();
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 0);
	assert.equal(read.length, 1);
	assert.equal(refresh.length, 0, "reusing a saved reading does not refresh every open view");
	assert.equal(plugin._pdfReads.size, 0);
	assert.deepEqual(messages.map(row => row.message.phase), ["idle"]);
	assert.ok(messages.every(row => row.page === entry.iframe && row.message.automatic));
});

test("An inventory without links refreshes the sidebar without redrawing the graph", async () => {
	const { plugin, files, select, start, refresh, entry } = opening();
	const sections = [];
	plugin.refreshItemSections = ids => sections.push(...ids);
	files.read = async () => ({ ...summary, changed: true, linksChanged: false, missing: 3000 });
	select("graph");
	await start();
	assert.deepEqual(sections, [entry.libraryID]);
	assert.deepEqual(refresh, []);
});

test("Switching to Canvas pauses local work and returning to the graph resumes it", async () => {
	const { plugin, entry, win, files, timers, start, select, messages, refresh } = opening();
	const canvas = { win, board: {}, iframe: { _cgReady: true } };
	const pane = { win, activeEntry: canvas };
	plugin._libraryPanes.set({}, pane);
	const show = visible => { pane.activeEntry = visible; select("zotero-pane"); };
	show(canvas);
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 0);
	show(entry);
	let finish;
	const reading = new Promise(resolve => {
		files.read = (items, { stopped }) => new Promise(complete => {
			finish = () => complete({ ...summary, changed: true, linksChanged: true, stopped: stopped() });
			resolve(stopped);
		});
	});
	const pending = start();
	const stopped = await reading;
	pane.activeEntry = canvas;
	assert.equal(stopped(), true, "the native selection may change before its notification");
	show(canvas);
	assert.equal(stopped(), true);
	show(entry);
	assert.equal(stopped(), true, "the old job cannot start again");
	finish();
	await pending;
	assert.equal(refresh.length, 1, "partial findings are available");
	assert.deepEqual(messages.map(row => row.message.phase), ["idle"]);
	assert.ok(messages.every(row => row.page === entry.iframe));
	files.read = async () => ({ ...summary, scanned: 1, changed: true, linksChanged: true });
	await start();
	assert.equal(messages.at(-1).message.phase, "done");
	assert.equal(timers.size, 0);
	assert.equal(plugin._pdfReads.size, 0);
});

test("Stop, opting out and opening a non-collection never enqueue a later background read", async () => {
	const { plugin, entry, timers, select, read } = opening();
	select("graph");
	plugin.stopReading();
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 0);
	for (const change of [{ limited: true }, { scope: { type: "library" } }, { board: {} }, { itemIDs: new Set() }]) {
		plugin.schedulePDFRead({ ...entry, readOnOpenHandled: false, ...change });
	}
	assert.equal(timers.size, 0);
	entry.readOnOpenHandled = false;
	plugin.schedulePDFRead(entry);
	assert.equal(timers.size, 1);
	plugin.setPref("readOnOpen", false);
	assert.equal(timers.size, 0);
	await plugin.readPDFScope(entry.scope, { entry });
	assert.equal(read.length, 1, "the explicit Extract References command still works");
});
