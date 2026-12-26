#!/usr/bin/env node
// Regression tests for refreshing the page without a browser or Zotero.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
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
vm.runInContext(readFileSync(join(root, "content/app.js"), "utf8"), context);
const app = window.CitationGraphPage.app;
const renderToolbarState = app.renderToolbarState;
app.state = app.defaults();
app.derive = app.renderSidebar = app.renderStatus = app.renderToolbarState = () => {};
let updates = 0, restyles = 0;
app.view = { setData() { updates++; }, restyle() { restyles++; } };
const node = (status) => ({ id: "1", key: "KEY", title: "A paper", authors: ["Alice"], status, tags: [], group: "G" });
const graph = (status, target) => ({ nodes: [node(status)], relations: { coauthor: [{ s: "1", t: target }] } });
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
app.state.colorBy = "status";
app.setData(graph("reading", "3"));
app.setData(graph("finished", "3"));
assert.equal(updates, 4, "moving between status groups must update visible nodes");
console.log("ok - refresh updates search and detects changed relations");

const oldPositions = { KEY: [100, 50] };
app.state = app.merge(app.defaults(), { graph: { positions: oldPositions } });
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
app.data.statuses = [];
window.postMessage = message => {
	assert.equal(message.method, "menu");
	const choice = message.args[0].find(item => item.label === "Use as Focal Paper");
	assert.equal(choice.id, "layout:pathways");
	receiveMessage({ data: { cgReply: message.id, ok: true, result: choice.id } });
};
await app.paperMenu({ preventDefault() {} }, "1");
assert.deepEqual(layoutRequest, { layout: "pathways", anchor: "KEY" });
console.log("ok - layout menu, focal paper, and previous saved graphs");
