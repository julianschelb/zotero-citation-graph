#!/usr/bin/env node
// Check the labels used when controls collapse to icons or titles are clipped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const controls = new Map();
function control(selector) {
	if (!controls.has(selector)) controls.set(selector, {
		querySelector: control, querySelectorAll: () => [],
		setAttribute(name, value) { this[name] = value; }
	});
	return controls.get(selector);
}
const document = { querySelector: control, getElementById: control };
const window = { addEventListener() {}, postMessage() {} };
const context = vm.createContext({ window, document });
loadScript(context, "content/app.js");
loadScript(context, "content/scopepicker.js");
const app = window.CitationGraphPage.app;

const name = 'Methods "one" <draft> & papers';
// Search results, limits and selections change without rebuilding the toolbar.
const picker = new window.CGScopePicker(app);
picker.search = () => {};
picker.results.querySelectorAll = () => [{ value: "1" }, { value: "2" }, { value: "3" }];
picker.show({ name, total: 3, subsetLimit: 2 });
picker.matchIDs = ["2"];
picker.update();
assert.equal(picker.title.title, name);
assert.equal(picker.detail.title, "Show All 3 Papers");
assert.equal(picker.page.title, "Select First 2");
assert.equal(picker.matches.title, "Open Matches (1)");
picker.chosen.add("1");
picker.update();
assert.equal(picker.page.title, "Select First 1");
assert.equal(picker.open.title, "Open Selection (1)");

// Metadata in a tooltip stays literal even when it contains markup.
app.data = { missing: 1 };
app.suggestions = [{ title: name, count: 2 }];
app.renderMissing();
assert.match(control("#missing").innerHTML, /title="[^"]*Methods &quot;one&quot; &lt;draft&gt; &amp; papers/);
app.el = { sidebar: {} };
app.buildSidebar();
assert.match(app.el.sidebar.innerHTML, /id="search-clear"[^>]+title="[^"]+"/);

const markup = readFileSync(new URL("../content/graph.html", import.meta.url), "utf8");
for (const [tag] of markup.matchAll(/<(?:button|input)\b[^>]*>/g)) {
	if (/id="scope-(?:detail|open|matches|page)"/.test(tag)) continue;
	assert.match(tag, / title="[^"]+"/);
}
console.log("ok - tooltips identify controls, filtered selections and long titles");
