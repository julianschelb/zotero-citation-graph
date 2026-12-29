#!/usr/bin/env node
// Regression tests for refreshing the page without a browser or Zotero.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const elements = new Map();
const document = { querySelector(selector) {
	if (!elements.has(selector)) elements.set(selector, { hidden: false, setAttribute() {} });
	return elements.get(selector);
} };
let receiveMessage;
const window = {
	addEventListener(type, handler) {
		if (type === "message") receiveMessage = handler;
	},
	postMessage() {}
};
const context = vm.createContext({ window, document, console, setTimeout, clearTimeout });
loadScript(context, "content/navigation.js");
loadScript(context, "content/app.js");
const app = window.CitationGraphPage.app;
const renderToolbarState = app.renderToolbarState;

// Host requests can complete after switching the visible list or the theme.
{
	const originalHost = app.host;
	const requests = [];
	const book = { type: "book" };
	const image = { dataset: book, hidden: true };
	document.querySelectorAll = () => [image];
	app.host = { itemIcons(types) {
		return new Promise(resolve => requests.push({ types: [...types], resolve }));
	} };
	assert.match(app.typeIcon(book), /hidden/);
	const first = app.loadIcons(["book", "book", null]);
	const next = app.loadIcons(["book", "conferencePaper"]);
	assert.deepEqual(requests.map(request => request.types), [["book"], ["conferencePaper"]]);
	requests[1].resolve({ conferencePaper: { light: "light-paper", dark: "dark-paper" } });
	await next;
	assert.equal(image.hidden, true);
	app.iconTheme = { matches: true };
	requests[0].resolve({ book: { light: "light-book", dark: "dark-book" } });
	await first;
	assert.equal(image.hidden, false);
	assert.equal(image.src, "dark-book");
	assert.match(app.typeIcon({ type: "conferencePaper" }), /src="dark-paper"/);
	app.iconTheme.matches = false;
	app.refreshIcons();
	assert.equal(image.src, "light-book");
	assert.equal(app.typeIcon({}), "");
	await app.loadIcons(["book"]);
	assert.equal(requests.length, 2);
	app.host = originalHost;
	console.log("ok - native icons follow theme changes and overlapping requests");
}

// Item formatting is a sidebar preference. Existing collections should
// get the new order without changing their graph labels or their sort.
{
	const paper = {
		id: "2", title: "Writing & Editing", authors: ["Kim, Anna", "Hart, Ben"],
		creator: "Kim and Hart", first_author: "Kim", year: 2020, local: 3, cited: 124,
		label: "Kim 2020", resolved: true
	};
	app.state = app.restoreState({ sidebar: { open: true }, sort: "total", labels: "author" });
	app.data = { nodes: [paper] };
	assert.deepEqual([...app.itemLines(paper)], ["Writing & Editing", "Kim and Hart 2020"]);
	assert.deepEqual([...app.itemLines({ title: "Anonymous", year: 1940 })], ["Anonymous", "1940"]);
	assert.equal(app.itemDisplayMenu().find(item => item.checked).label, "Title First");
	assert.match(app.paperRow(paper, 1, 2), /Writing &amp; Editing\nKim, Anna; Hart, Ben 2020/);
	assert.match(app.paperCount(paper), />124</);
	const drawList = app.drawPaperList, save = app.save;
	let redraws = 0, writes = 0;
	app.drawPaperList = () => redraws++;
	app.save = () => writes++;
	await app.command("item-display", "authorFirst");
	await app.command("item-display", "showYear");
	assert.deepEqual([...app.itemLines(paper)], ["Kim and Hart", paper.title]);
	await app.command("item-display", "titleOnly");
	assert.deepEqual([...app.itemLines(paper)], [paper.title]);
	assert.doesNotMatch(app.paperRow(paper, 1, 2), /class="sub"/);
	await app.command("item-display", "authorOnly");
	await app.command("item-display", "showCounts");
	await app.command("item-display", "bogus");
	assert.equal(redraws, 5);
	assert.equal(writes, 5);
	app.drawPaperList = drawList;
	app.save = save;
	app.data = null;
	app.state = app.restoreState(JSON.parse(JSON.stringify(app.state)));
	assert.deepEqual([...app.itemLines(paper)], ["Kim and Hart"]);
	assert.deepEqual([...app.itemLines({ title: "Anonymous" })], ["Anonymous"]);
	assert.equal(app.paperCount(paper), "");
	assert.equal(app.state.labels, "author");
	assert.equal(app.state.sort, "total");
	assert.equal(app.restoreState({ sidebar: { itemDisplay: "bad" } }).sidebar.itemDisplay, "titleFirst");
	console.log("ok - item list layouts, optional fields, missing authors and saved preferences");
}

{
	const paper = { title: "Writing & Editing", creator: "Kim and Hart", first_author: "Kim", year: 2020 };
	app.state = app.restoreState({ view: "desk", desk: { cards: { PAPER: { x: 7, y: 8, page: 2 } } } });
	const { view, save } = app;
	const sidebar = JSON.stringify(app.state.sidebar);
	const desk = JSON.stringify(app.state.desk);
	let captions = 0, writes = 0;
	app.view = { refreshCaptions() { captions++; } };
	app.save = () => writes++;
	const lines = () => [...app.itemLines(paper, app.state.cardDetails)];
	assert.deepEqual(lines(), ["Kim 2020", paper.title]);
	assert.equal(app.cardDetailsMenu().find(item => item.checked).label, "Author First");
	for (const key of ["titleFirst", "showYear", "showVenue", "showCitations", "showReferences", "showNotes", "bogus"]) {
		await app.command("card-detail", key);
	}
	app.state = app.restoreState(JSON.parse(JSON.stringify(app.state)));
	assert.deepEqual(lines(), [paper.title, "Kim"]);
	assert.deepEqual(app.cardDetailsMenu().filter(item => item.checked).map(item => item.id).join(","),
		"card-detail:titleFirst,card-detail:showVenue,card-detail:showCitations,card-detail:showReferences,card-detail:showNotes");
	assert.equal(captions, 6);
	assert.equal(writes, 6);
	assert.equal(JSON.stringify(app.state.sidebar), sidebar);
	assert.equal(JSON.stringify(app.state.desk), desk);
	assert.equal(app.restoreState({ cardDetails: { order: "bad" } }).cardDetails.order, "authorFirst");
	assert.equal(app.restoreState({ cardDetails: null }).cardDetails.showYear, true);
	app.view = view;
	app.save = save;
	console.log("ok - Desk captions retain their own fields, page and positions");
}

app.state = app.defaults();
const counts = app.paperStatus({ label: "Paper", editable: true, resolved: true, builds: 2, local: 7, cited: 31 });
assert.ok(counts.includes("References (2 here)"));
assert.ok(counts.includes("Cited by (7 here)"));
assert.ok(counts.includes("31 citations overall"));
assert.doesNotMatch(counts, /status-menu|Set Status|Status:/);
app.derive = app.renderSidebar = app.renderStatus = app.renderToolbarState = () => {};
let updates = 0, restyles = 0;
app.view = { setData() { updates++; }, restyle() { restyles++; } };
const node = (tag) => ({ id: "1", key: "KEY", title: "A paper", authors: ["Alice"], tags: [tag], group: "G" });
const graph = (tag, target) => ({ nodes: [node(tag)], relations: { coauthor: [{ s: "1", t: target }] } });
app.setData(graph("reading", "2"));
assert.equal(app.matches(app.nodes[0], "reading"), true);
app.setData(graph("finished", "2"));
assert.equal(app.matches(app.nodes[0], "finished"), true);
assert.equal(app.matches(app.nodes[0], "reading"), false);
assert.equal(restyles, 1);
app.setData(graph("finished", "3"));
assert.equal(updates, 2, "a changed relation with the same count updates the view");
app.el = { sidebar: { hidden: false } };
app.nodes[0].resolved = true;
app.nodes[0].incomplete = true;
renderToolbarState.call(app);
assert.equal(elements.get("#tb-lookup").hidden, false, "incomplete resolved items can be retried");
app.setData(graph("status:reading", "3"));
assert.ok(app.matches(app.nodes[0], "status:reading"));
assert.equal(updates, 2, "a tag edit only refreshes search and appearance");
console.log("ok - refresh updates search and detects changed relations");

{
	const full = {
		nodes: [{ ...node("full"), pdf: { id: "14" }, notes: 2, venue: "Book" }, { ...node("second"), id: "2", key: "P2" }],
		relations: { citation: [], coauthor: [{ s: "1", t: "2" }] },
		overviewThreshold: 2
	};
	const compact = {
		nodes: [node("compact"), { ...node("second"), id: "2", key: "P2" }],
		relations: { citation: [], coauthor: [] },
		citationOnly: true, overviewThreshold: 2
	};
	app.settings.readerAvailable = true;
	const update = (data, overview) => {
		app.setData(data);
		renderToolbarState.call(app);
		assert.equal(elements.get("#tb-overview").hidden, !overview);
		assert.equal(elements.get("#tb-reader").hidden, false);
	};
	update(full, false);
	update({ ...full, overviewThreshold: 1 }, true);
	const selected = app.nodes[0];
	update(compact, true);
	assert.equal(app.nodes[0], selected);
	assert.equal(selected.pdf, undefined);
	assert.equal(selected.notes, undefined);
	assert.equal(selected.venue, undefined);
	assert.equal(app.links.coauthor.length, 0);
	await app.loadSuggestions(null, null);
	update({ ...full, nodes: [{ ...node("restored"), pdf: { id: "15" }, notes: 1 }, full.nodes[1]] }, false);
	assert.equal(app.links.coauthor.length, 1);
	assert.equal(selected.pdf.id, "15");
	assert.equal(selected.notes, 1);
	app.setData(graph("finished", "3"));
}
console.log("ok - optional filters and reader survive transitions between compact and full graphs");

const oldPositions = { KEY: [100, 50] };
app.state = app.restoreState({ colorBy: "status", hidden: ["s:Read", "s-none"], rings: true, graph: { positions: oldPositions } });
assert.equal(app.state.colorBy, "group");
assert.equal(app.state.hidden.length, 0);
assert.equal("rings" in app.state, false);
const saved = app.restoreState({ colorBy: "group", hidden: ["g:A"] });
assert.deepEqual([...saved.hidden], ["g:A"]);
assert.equal(app.state.graph.layout, "force");
assert.deepEqual(app.state.graph.positions.KEY, oldPositions.KEY, "old saved graphs keep their positions");
assert.equal(app.layoutMenu().filter(item => item.checked)[0].id, "layout:force");
let saves = 0;
app.save = () => saves++;
let layoutRequest;
app.view.setLayout = (layout, anchor) => {
	layoutRequest = { layout, anchor };
	app.state.graph.layout = layout;
};
app.selected = new Set(["1"]);
app.hidden = new Set();
await app.command("layout", "pathways");
assert.deepEqual(layoutRequest, { layout: "pathways", anchor: "KEY" }, "Pathways follows an explicitly selected paper");
assert.equal(app.displayMenu().find(item => item.id === "relayout").disabled, true);
await app.command("layout", "wheel");
assert.deepEqual(layoutRequest, { layout: "wheel", anchor: null });
assert.equal(app.layoutMenu().filter(item => item.checked)[0].id, "layout:wheel");
await app.command("layout", "unknown");
app.state.view = "timeline";
await app.command("layout", "force");
assert.equal(app.state.graph.layout, "wheel");
assert.equal(saves, 2, "only valid graph layout changes are saved");
app.state.view = "graph";
app.state.graph.layout = "pathways";
window.postMessage = message => {
	assert.equal(message.method, "menu");
	assert.doesNotMatch(JSON.stringify(message.args[0]), /\bStatus\b/);
	const choice = message.args[0].find(item => item.label === "Use as Focal Paper");
	assert.equal(choice.id, "layout:pathways");
	receiveMessage({ data: { cgReply: message.id, ok: true, result: choice.id } });
};
await app.paperMenu({ preventDefault() {} }, "1");
assert.deepEqual(layoutRequest, { layout: "pathways", anchor: "KEY" });
console.log("ok - layout menu, focal paper, and previous saved graphs");

const requests = [];
window.postMessage = message => requests.push(message);
app.started = true;
const earlier = app.refresh();
const later = app.refresh();
for (const [i, tag] of [[1, "current"], [0, "stale"]]) {
	receiveMessage({ data: { cgReply: requests[i].id, ok: true, result: JSON.stringify(graph(tag, "3")) } });
}
await Promise.all([earlier, later]);
assert.equal(app.nodes[0].tags[0], "current");
app.setData({ ...graph("latest", "3"), sequence: 8 });
app.setData({ ...graph("old", "3"), sequence: 7 });
assert.equal(app.nodes[0].tags[0], "latest");
assert.equal(app.matches({ title: "Re\u0301sume\u0301", authors: [] }, "résumé"), true);
const unsafe = { ...node("review"), title: '  =SUM(1,2)\n<"literal">', doi: "+123", label: "Paper", authors: ["@Formula"] };
app.nodes = [unsafe, { ...unsafe, id: "2", key: "HIDDEN", title: "كتاب" }];
app.data.name = "Sample";
app.hidden = new Set(["G"]);
const writing = app.exportAs("papers");
const csv = requests.at(-1);
assert.equal(csv.method, "exportText");
assert.doesNotMatch(csv.args[1], /"Status"/);
assert.ok(csv.args[1].includes("'  =SUM(1,2)\n<\"\"literal\"\">"));
assert.ok(csv.args[1].includes("'@Formula"));
assert.ok(csv.args[1].includes("'+123"));
assert.ok(csv.args[1].includes('"HIDDEN","كتاب"'));
receiveMessage({ data: { cgReply: csv.id, ok: true, result: true } });
await writing;
console.log("ok - ordered refresh, Unicode search and full-scope spreadsheet-safe CSV");

for (const layout of ["force", "wheel", "neighborhoods", "pathways"]) {
	let snapshot;
	context.CustomEvent = class { constructor(type, options) { this.detail = options.detail; } };
	window.dispatchEvent = event => { snapshot = JSON.parse(event.detail); };
	app.state.view = "graph";
	app.state.graph.transforms = {};
	app.edit = app.saved = 9;
	app.view = {
		camera: () => layout === "force" ? [app.state.graph, "transform"] : [app.state.graph.transforms, layout],
		remember() { const [store, key] = this.camera(); store[key] = [1, 2, 1.5]; }
	};
	app.flush();
	assert.equal(snapshot?.edit, 10, "final camera snapshot for " + layout);
}
app.state = null;
app.el = null;
await app.refresh();
assert.ok(app.refreshPending);

// Expansion should respect a saved Desk and the collection's chosen layout.
{
	let focused;
	app.state = app.restoreState({ view: "desk", graph: { layout: "wheel" }, layers: { citation: false } });
	app.state.desk.notes.push({ text: "Read this" });
	app.view = null;
	app.goToPaper = id => { focused = id; };
	app.setView = name => {
		app.state.view = name;
		app.view = { setData() {} };
	};
	receiveMessage({ data: { cg: "expandGraph", focus: "1" } });
	assert.equal(focused, undefined, "wait while the overview is visible");
	app.setData(graph("preview", "2"));
	assert.equal(focused, "1");
	assert.equal(app.state.view, "graph");
	assert.equal(app.state.graph.layout, "wheel");
	assert.equal(app.state.layers.citation, true);
	assert.equal(app.state.desk.notes[0].text, "Read this");
	app.state.view = "timeline";
	app.state.layers.citation = false;
	app.hidden = new Set(["G"]);
	receiveMessage({ data: { cg: "expandGraph" } });
	assert.equal(app.state.view, "graph");
	assert.equal(app.state.layers.citation, true);
	assert.ok(app.hidden.has("G"), "preserve collection visibility settings");
	receiveMessage({ data: { cg: "expandGraph", focus: "2" } });
	assert.equal(focused, "2");
	assert.equal(app.hidden.size, 0, "show all direct connections");
}
console.log("ok - expand straight into Graph from a saved Desk, overview or open Timeline");
