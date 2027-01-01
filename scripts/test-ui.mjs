#!/usr/bin/env node
// Regression tests for refreshing the page without a browser or Zotero.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

// Each page has its own document, so a test can start from an untouched tab.
function loadPage() {
	const elements = new Map();
	const document = {
		documentElement: { dataset: {}, style: { setProperty() {} } },
		querySelector(selector) {
			if (!elements.has(selector)) elements.set(selector, { hidden: false, setAttribute() {} });
			return elements.get(selector);
		}
	};
	const page = { elements, document };
	page.window = {
		addEventListener(type, handler) {
			if (type === "message") page.receiveMessage = handler;
		},
		postMessage() {}
	};
	page.context = vm.createContext({ window: page.window, document, console, setTimeout, clearTimeout });
	loadScript(page.context, "content/app.js");
	page.app = page.window.CitationGraphPage.app;
	return page;
}

// Answer host calls from a table. An Error is a failed call, anything unlisted returns null.
function answerHost(page, replies) {
	const calls = [];
	page.window.postMessage = (message) => {
		calls.push(message);
		const reply = replies[message.method];
		const outcome = reply instanceof Error ? { ok: false, error: reply.message } : { ok: true, result: reply ?? null };
		page.receiveMessage({ data: { cgReply: message.id, ...outcome } });
	};
	return calls;
}
const settled = () => new Promise(resolve => setImmediate(resolve));

const { elements, document, window, context, receiveMessage, app } = loadPage();
const renderToolbarState = app.renderToolbarState;

// A topic remains available for selection in a read-only group. Neither the
// menu nor a delayed command from an old popup should ask Zotero to write.
{
	for (const [editable, collectionID, colour, allowed] of [
		[false, 1, "topic", false], [true, null, "topic", false],
		[true, 1, "collection", false], [true, 1, "topic", true]
	]) {
		const page = loadPage();
		const calls = answerHost(page, { menu: "collection" });
		page.app.state = { colorBy: colour };
		page.app.data = { collectionID };
		page.app.groups = [{ key: "t0", name: "Travel" }];
		page.app.nodes = [{ id: "4", g: "t0", editable }];
		await page.app.groupMenu({ preventDefault() {} }, "t0");
		const command = calls[0].args[0].find(item => item.id === "collection");
		assert.equal(command.disabled, !allowed, "topic menu respects group permissions");
		assert.equal(calls.some(call => call.method === "makeCollection"), allowed);
	}
	console.log("ok - only writable collections offer a subcollection from a topic");
}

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
	// The only Desk is the Canvas. Its commands must stay local to the
	// current view, and loading older state must leave the import data intact.
	const legacy = { PAPER: { x: 7, y: 8, page: 2 } };
	app.state = app.restoreState({ view: "desk", desk: { cards: legacy } });
	const originalViews = app.views;
	const commands = [];
	app.views = { desk: { command: name => commands.push(name) } };
	await app.command("desk", "note");
	app.state.view = "graph";
	await app.command("desk", "remove");
	assert.deepEqual(commands, ["note"]);
	assert.deepEqual(JSON.parse(JSON.stringify(app.state.desk.cards)), legacy);
	app.views = originalViews;
	console.log("ok - Desk commands stay on the Canvas and legacy positions survive restore");
}

app.state = app.defaults();
const counts = app.paperStatus({ label: "Paper", editable: true, resolved: true, builds: 2, local: 7, cited: 31 });
// A short status line hides the parts marked as wide. The text is the same with them.
const shown = html => html.replace(/<[^>]+>/g, "");
assert.ok(shown(counts).includes("References (2 here)"));
assert.ok(shown(counts).includes("Cited by (7 here)"));
assert.ok(shown(counts).includes("31 citations overall"));
assert.equal((counts.match(/<span class="wide">/g) || []).length, 3, "the two counts are local, and the total may go");
assert.ok(shown(counts.replace(/<span class="wide">.*?<\/span>/g, "")).endsWith("PaperReferences (2)Cited by (7)"));
assert.doesNotMatch(counts, /status-menu|Set Status|Status:/);
// An open tab can offer a skipped provider immediately without a new lookup.
{
	const { app } = loadPage();
	app.settings = { useSemanticScholar: false };
	app.data = {};
	app.nodes = [
		{ resolved: true, incomplete: false, pendingSemantic: true },
		{ notFound: true, incomplete: false, pendingSemantic: true },
		{ notFound: true },
		{ resolved: true, incomplete: true }
	];
	const changes = [];
	app.renderToolbarState = () => changes.push(app.pendingLookups());
	app.renderStatus = () => changes.push(app.pendingLookups());
	app.setLookupServices(true);
	assert.equal(app.nodes[1].notFound, false);
	app.setLookupServices(false);
	assert.equal(app.nodes[1].notFound, true);
	assert.deepEqual(changes, [3, 3, 1, 1]);
}
const statusElement = () => ({ children: [], append(...nodes) { this.children.push(...nodes); }, prepend(...nodes) { this.children.unshift(...nodes); } });

// The panel has no toolbar button for a lookup. Its status line offers one while
// nothing is selected, and counts what a lookup would ask for.
{
	const kept = { nodes: app.nodes, data: app.data, selected: app.selected, settings: app.settings, hidden: app.hidden, command: app.command };
	document.createElement = statusElement;
	app.nodes = [{ resolved: true }, { resolved: false }, { resolved: false, notFound: true }, { resolved: true, incomplete: true }];
	Object.assign(app, { data: { total: 4 }, selected: new Set(), settings: { embedded: true }, hidden: new Set() });
	assert.equal(app.pendingLookups(), 2, "unanswered and incomplete papers, not those that no catalogue knows");
	let message = statusElement();
	app.renderLibraryStatus(message);
	assert.equal(message.children[0].textContent, "4 items");
	const [pending, link] = message.children[1].children;
	assert.equal(pending.textContent, "2 need a lookup ");
	assert.deepEqual([link.id, link.className, link.textContent], ["status-lookup", "link", "Look Up References Online"]);
	assert.match(link.title, /2 items in OpenAlex and Semantic Scholar/);
	assert.match(link.ariaDescription, /titles and DOIs/);
	assert.equal(typeof link.onfocus, "function", "keyboard users can read the disclosure before submitting");
	app.settings.useSemanticScholar = false;
	const singleService = statusElement();
	app.renderLibraryStatus(singleService);
	const lookupTitle = singleService.children[1].children.find(item => item.id === "status-lookup").title;
	assert.doesNotMatch(lookupTitle, /Semantic Scholar/);
	assert.match(lookupTitle, /OpenAlex/);
	const singlePaper = statusElement();
	app.nodes[3].incomplete = false;
	app.renderLibraryStatus(singlePaper);
	assert.equal(singlePaper.children[1].children[0].textContent, "1 needs a lookup ");
	app.nodes[3].incomplete = true;
	const commands = [];
	app.command = name => commands.push(name);
	link.onclick();
	assert.deepEqual(commands, ["lookup"]);

	// Not beside a selection, not on a canvas and not when every paper has its answer.
	app.byID = new Map([["1", { label: "Paper", g: "g" }]]);
	app.selected = new Set(["1"]);
	message = statusElement();
	app.renderLibraryStatus(message);
	assert.deepEqual([message.textContent, message.children.length], ["4 items · Paper", 0]);
	Object.assign(app, { selected: new Set(), settings: { embedded: true, board: { id: "B" } } });
	message = statusElement();
	app.renderLibraryStatus(message);
	assert.equal(message.children.length, 0);
	app.settings = { embedded: true };
	app.nodes = [{ resolved: true }, { resolved: false, notFound: true }];
	message = statusElement();
	app.renderLibraryStatus(message);
	assert.deepEqual([message.textContent, message.children.length], ["2 of 4 items", 0]);
	Object.assign(app, kept);
	delete document.createElement;
	console.log("ok - the panel offers a lookup in its status line while papers need one");
}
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

// The page is revealed before its view mounts. A failure must stay readable,
// and the tab must keep listening so the next refresh can build the view.
{
	const page = loadPage();
	const { app, elements } = page;
	const graph = JSON.stringify({ nodes: [], relations: {}, groups: [] });
	const calls = answerHost(page, { getSettings: {}, getGraph: graph, recoveryWarning: {} });
	let mounts = 0;
	page.context.CGGraphView = class {
		mount() {
			if (++mounts < 3) throw Error("no canvas");
		}

		unmount() {}
	};
	app.build = () => {
		app.el = { sidebar: { hidden: false }, toolbar: { querySelectorAll: () => [] }, stage: { replaceChildren() {} } };
	};
	app.renderSidebar = app.renderStatus = () => {};
	const failureShown = () => {
		assert.equal(elements.get("#app").hidden, true);
		assert.equal(elements.get("#boot").hidden, false);
		assert.match(elements.get("#boot").textContent, /could not be built.*no canvas/);
		assert.equal(app.view, null, "a half-mounted view is never kept");
	};
	await app.start();
	failureShown();
	page.receiveMessage({ data: { cg: "refresh" } });
	await settled();
	assert.equal(mounts, 2, "a refresh after a failed start tries again");
	failureShown();
	page.receiveMessage({ data: { cg: "refresh" } });
	await settled();
	assert.equal(elements.get("#app").hidden, false);
	assert.equal(elements.get("#boot").hidden, true);
	assert.ok(app.view);
	assert.equal(calls.filter(call => call.method === "getGraph").length, 3);
	app.save = () => {};
	app.setView("constructor");
	assert.equal(app.state.view, "graph", "only a view the page offers can be opened");
}
{
	const page = loadPage();
	const { app, elements } = page;
	answerHost(page, {
		getSettings: {}, getGraph: JSON.stringify({ nodes: [], relations: {}, groups: [] }), recoveryWarning: Error("host busy")
	});
	page.context.CGGraphView = class { mount() {} };
	app.build = () => {
		app.el = { sidebar: { hidden: false }, toolbar: { querySelectorAll: () => [] }, stage: { replaceChildren() {} } };
	};
	app.renderSidebar = app.renderStatus = () => {};
	await app.start();
	assert.equal(elements.get("#app").hidden, false, "a missing recovery notice leaves the working view alone");
	assert.equal(elements.get("#boot").hidden, true);
	assert.equal(app.started, true);
}
console.log("ok - a failed start stays visible and the next refresh builds the view");

// A file that cannot be written must say so. A cancelled dialog is not a failure.
{
	const page = loadPage();
	const { app, elements } = page;
	const calls = answerHost(page, { exportText: Error("Access denied"), exportImage: false });
	app.state = app.defaults();
	app.data = { name: "Sample" };
	await app.exportAs("papers");
	assert.deepEqual(calls.map(call => call.method), ["exportText", "showText"]);
	assert.deepEqual([...calls[1].args], ["Could not save the file", "Access denied"]);
	calls.length = 0;
	app.saveAlert("Could not save this view.", true);
	await elements.get("#save-copy").onclick();
	assert.deepEqual(calls.map(call => call.method), ["exportText", "showText"]);
	calls.length = 0;
	await app.exportAs("image");
	assert.deepEqual(calls.map(call => call.method), ["exportImage"]);
}
console.log("ok - a failed export or recovery copy is reported");

// A narrow window lets the sidebar step aside. Asking for it must always bring it back.
{
	const page = loadPage();
	const { app } = page;
	const sidebar = { hidden: false };
	let focused = 0;
	app.el = { sidebar, search: { focus() { focused++; }, select() {} } };
	app.save = () => {};
	app.view = { resized() {} };
	app.state = app.restoreState({ sidebar: { open: false } });
	const resize = (width) => {
		page.window.innerWidth = width;
		app.fitSidebar();
	};
	resize(500);
	assert.equal(sidebar.hidden, true);
	await app.command("sidebar");
	assert.equal(sidebar.hidden, false, "the first request opens a closed sidebar");
	await app.command("sidebar");
	assert.equal(sidebar.hidden, true);
	assert.equal(app.state.sidebar.open, false);
	app.key({ key: "f", metaKey: true, preventDefault() {} });
	assert.equal(sidebar.hidden, false, "the filter gets focus in a visible sidebar");
	assert.equal(focused, 1);
	resize(1200);
	resize(500);
	assert.equal(sidebar.hidden, true, "an enabled sidebar steps aside again");
	assert.equal(app.state.sidebar.open, true);
	await app.command("sidebar");
	assert.equal(sidebar.hidden, false, "and returns without being switched off first");
	assert.equal(app.state.sidebar.open, true);
	resize(1200);
	await app.command("sidebar");
	assert.equal(sidebar.hidden, true);
	await app.command("sidebar");
	assert.equal(sidebar.hidden, false);
}
console.log("ok - the sidebar opens on the first request in a narrow window");

// Zotero owns search and scroll position in the library. There are no
// duplicate sections to remember or restore across embedded refreshes.
{
	const { app } = loadPage();
	app.settings.embedded = true;
	app.el = { sidebar: {} };
	app.data = {};
	app.state = app.defaults();
	app.view = {};
	app.fitSidebar();
	app.renderSidebar();
	assert.equal(app.el.sidebar.hidden, true);
	for (const modifier of ["ctrlKey", "metaKey"]) {
		app.key({ key: "f", [modifier]: true, target: {}, preventDefault: () => assert.fail("intercepted Zotero search") });
	}
}
console.log("ok - embedded views leave search and the item list with Zotero");

// Rebuilding the sidebar replaces its scrollers and controls. The reader keeps
// their place in both lists and the control they were using.
{
	const page = loadPage();
	const { app, document, elements } = page;
	const control = (localName, dataset, id = "") => ({
		localName, dataset, id,
		focus() { document.activeElement = this; }
	});
	const build = () => ({
		list: { scrollTop: 0 }, lower: { scrollTop: 0 },
		controls: [
			control("button", {}, "sort"), control("button", { item: "7" }), control("button", { group: 'g:"A"' }),
			control("input", { layer: "citation" }), control("input", { layer: "coauthor" }), control("div", {})
		]
	});
	let dom = build();
	elements.set("#papers", { get parentElement() { return dom.list; } });
	app.el = { sections: {
		set innerHTML(html) { dom = build(); },
		contains: element => dom.controls.includes(element),
		querySelector: selector => selector === ".lower" ? dom.lower : null,
		querySelectorAll: selector => dom.controls.filter(element => element.localName === selector)
	} };
	app.state = app.defaults();
	app.data = { missing: 0 };
	app.groups = [];
	app.hidden = new Set();
	app.save = () => {};
	let windows = 0;
	app.renderPapers = app.renderMissing = app.bindSectionControls = () => {};
	app.renderRows = () => windows++;
	for (const index of [4, 2, 1, 0]) {
		const before = dom;
		dom.list.scrollTop = 640;
		dom.lower.scrollTop = 35;
		document.activeElement = dom.controls[index];
		app.renderSidebar();
		assert.notEqual(dom, before);
		assert.deepEqual([dom.list.scrollTop, dom.lower.scrollTop], [640, 35]);
		assert.equal(document.activeElement, dom.controls[index], "focus returns to control " + index);
	}
	assert.equal(windows, 0, "a short list is already complete");
	// The scrolling list itself can hold focus, but nothing tells it apart from another element.
	document.activeElement = dom.controls[5];
	app.renderSidebar();
	assert.notEqual(document.activeElement, dom.controls[5], "an element without an id or data attribute is not guessed");
	const elsewhere = document.activeElement = control("input", {}, "search");
	app.rowHeight = 20;
	dom.list.scrollTop = 640;
	app.renderSidebar();
	assert.equal(document.activeElement, elsewhere);
	assert.equal(windows, 1, "a long list draws the rows at the restored position");
	await app.command("sort", "newest");
	assert.equal(dom.list.scrollTop, 0, "a new order starts at its first item");
}
console.log("ok - rebuilding the sidebar keeps both scroll positions and the focused control");

// The paper list is a single tab stop. Tab leaves it; the arrow keys move within it.
{
	const page = loadPage();
	const { app, document } = page;
	app.state = app.defaults();
	const paper = { id: "1", title: "A paper", authors: [], resolved: true };
	assert.match(app.paperRow(paper, 1, 1), /tabindex="-1"/);
	const row = id => ({
		dataset: { item: id }, tabIndex: -1, selected: "false",
		getAttribute() { return this.selected; },
		setAttribute(name, value) { this.selected = value; },
		scrollIntoView() {}
	});
	const rows = [row("1"), row("2"), row("3")];
	const stops = () => rows.map(entry => entry.tabIndex);
	app.el = { sections: {
		querySelectorAll: () => rows,
		querySelector: () => rows.find(entry => entry.selected === "true")
	} };
	app.paintList();
	assert.deepEqual(stops(), [0, -1, -1], "Tab enters at the first row");
	app.selected = new Set(["2", "3"]);
	app.paintList();
	assert.deepEqual(stops(), [-1, 0, -1], "or at the selected paper");
	document.activeElement = rows[2];
	app.paintList();
	assert.deepEqual(stops(), [-1, -1, 0], "and stays with the row that has focus");
}
console.log("ok - the paper list is one tab stop that follows focus and selection");

// A suggested work offers its menu to the keyboard as well as to a right-click.
{
	const page = loadPage();
	const { app, elements } = page;
	const replies = { menu: null, addWork: 1 };
	const calls = answerHost(page, replies);
	const work = { id: "https://openalex.org/W1", doi: "10.1000/missing", title: "Missing <work>", authors: ["Ada Lovelace"], count: 2, citedBy: ["1", "2"] };
	const row = { dataset: { i: "0" }, getBoundingClientRect: () => ({ left: 12, bottom: 90 }) };
	const box = { querySelectorAll: () => app.suggestions.length ? [row] : [] };
	elements.set("#missing", box);
	app.data = { missing: 1 };
	app.suggestions = [work];
	app.renderMissing();
	assert.match(box.innerHTML, /<button class="r two missing"[^>]*>[^]*Missing &lt;work&gt;[^]*<\/button>/);
	const press = (key, modifiers = {}) => {
		let claimed = false;
		row.onkeydown({ key, ...modifiers, preventDefault() { claimed = true; } });
		return claimed;
	};
	assert.equal(press("ArrowDown"), false);
	assert.equal(press("F10"), false);
	assert.equal(calls.length, 0, "other keys stay with the page");
	assert.equal(press("ContextMenu"), true);
	assert.equal(press("F10", { shiftKey: true }), true);
	await settled();
	assert.deepEqual(calls.map(call => call.method), ["menu", "menu"]);
	assert.deepEqual([...calls[0].args].slice(1), [12, 90], "the menu opens at the row");
	calls.length = 0;
	replies.menu = "add";
	assert.equal(press("Enter"), true);
	await settled();
	assert.deepEqual(calls.map(call => call.method), ["menu", "addWork"]);
	assert.equal(calls[0].args[0][0].label, "Add to This Collection");
	assert.equal(calls[1].args[0], work.doi);
	assert.equal(app.suggestions.length, 0, "an added work leaves the list");
}
console.log("ok - suggested works open their menu with Enter or the Menu key");

// A paper chosen in Zotero while the tab shows its overview opens the graph on that paper.
{
	const page = loadPage();
	const { app } = page;
	const calls = answerHost(page, { getGraph: "null" });
	app.started = true;
	app.state = app.defaults();
	app.el = {};
	app.picker = { root: { hidden: false } };
	page.receiveMessage({ data: { cg: "select", ids: ["5"], centre: true } });
	await settled();
	assert.deepEqual(calls.map(call => [call.method, ...call.args]), [["getGraph", "detail", "5"]]);
	calls.length = 0;
	app.picker.root.hidden = true;
	page.receiveMessage({ data: { cg: "select", ids: ["6"], centre: true } });
	await settled();
	assert.equal(calls.length, 0);
	assert.equal(app.pendingFocus, "6", "without a view the next render shows the paper");
}
console.log("ok - a paper chosen in Zotero leaves the overview for the graph");

{
	const { app, document } = loadPage();
	const sources = { catalogue: true, pdf: true, readOnOpen: false };
	const calls = [];
	app.settings = { sources, embedded: true };
	app.state = app.defaults();
	app.nodes = [{ resolved: false }];
	app.data = { total: 1, nodes: app.nodes, collectionID: 8, sources };
	app.links = { citation: [{}] };
	app.linkSources = "PDFs";
	app.pdfOnlyCount = 1;
	app.setData = () => {};
	app.host = { readPDFs(ids, force) { calls.push([ids, force]); return "{}"; } };
	document.createElement = statusElement;
	const commands = () => Array.from(app.displayMenu(), entry => entry.id).filter(id => /read|lookup/.test(id));
	assert.deepEqual(commands(), ["read", "lookup", "read-all", "lookup-all"]);
	const panel = statusElement();
	app.renderLibraryStatus(panel);
	const commandsRow = panel.children.find(item => item.className === "reference-actions");
	const buttons = commandsRow.children.filter(item => item.id);
	assert.deepEqual(buttons.map(item => item.id), ["status-read", "status-lookup"]);
	assert.deepEqual(buttons.map(item => item.textContent), ["Extract References", "Look Up References Online"]);
	assert.match(panel.title, /1 link from PDFs/);
	assert.match(app.libraryRelationsMenu().find(item => item.id === "layer:citation").label, /1 dashed from PDFs/);
	buttons[0].onclick();
	await settled();
	await app.command("read-all");
	assert.deepEqual(calls, [[null, false], [null, true]]);
	sources.catalogue = false;
	assert.deepEqual(commands(), ["read", "read-all"]);
	assert.equal(app.pendingLookups(), 0);

	// When local matching is enabled, online enrichment is optional.
	sources.catalogue = true;
	const actions = app.citationStatusActions(app.pendingLookups());
	assert.match(actions, /id="status-read" title="Extract references from local PDFs/);
	assert.doesNotMatch(actions, /need.*lookup/);
	assert.match(actions, /Look Up References Online/);
	assert.match(actions, /sends paper titles and DOIs/);
	assert.ok(!commandsRow.children.some(item => item.className === "pending-count"));
	sources.pdf = false;
	assert.deepEqual(commands(), ["lookup", "lookup-all"]);
	console.log("ok - reading is separate from looking online, without counting local papers as missing");
}

// In one graph a paper can cite a catalogue reference and receive a PDF
// citation from a different work. Its counts must say which supplied each.
{
	const { app } = loadPage();
	app.state = app.defaults();
	const [first, second, third] = app.nodes = [
		{ title: "First" }, { title: "Second" }, { title: "Third", resolved: true, cited: 19 }
	];
	app.data = { sources: { pdf: true, catalogue: true } };
	app.links = { citation: [
		{ source: first, target: second, via: ["openalex"] },
		{ source: second, target: third, via: ["pdf"] },
		{ source: third, target: first, via: ["openalex", "pdf"] }
	] };
	app.updateCitationCounts();
	assert.equal(app.linkSources, "PDFs and catalogues");
	assert.equal(app.pdfOnlyCount, 1);
	assert.equal(first.builds, 1, "joint evidence counts just once");
	assert.equal(second.local, 1);
	assert.equal(second.builds, 1);
	assert.match(app.citationTip(second), /References .* from catalogues · Cited by .* from PDFs$/);
	assert.match(app.paperStatus(second), /Count here from PDFs/);
	assert.match(app.paperCount(second), /in this view from PDFs"/);
	assert.match(app.paperCount(third), /in this view from PDFs and catalogues"/);
	assert.equal(third.cited, 19);
	app.data.sources.catalogue = false;
	app.links.citation = [];
	app.updateCitationCounts();
	assert.equal(second.citedBySources, "");
	assert.equal(second.hasPDFLink, false);
	assert.equal(app.linkSources, "PDFs");
	assert.match(app.paperCount(second), /No PDF links/);
}
console.log("ok - each local count identifies its own sources after a refresh");
