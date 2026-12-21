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
const window = { addEventListener() {}, postMessage() {} };
const context = vm.createContext({ window, document, console, setTimeout, clearTimeout });
vm.runInContext(readFileSync(join(root, "content/app.js"), "utf8"), context);
const app = window.CitationGraphPage.app;
const renderToolbarState = app.renderToolbarState;
app.state = { selected: [], desk: { links: [] } };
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
console.log("ok - refresh updates search and detects changed relations");
