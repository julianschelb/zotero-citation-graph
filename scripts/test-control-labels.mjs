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

// A rename must also update the tooltip on an already open board.
const name = 'Methods "one" <draft> & papers';
app.settings = { board: { name } };
app.bindBoardControl();
const board = control("#tb-board");
assert.ok(board.title?.includes(name), "the menu tooltip must identify the active canvas");
app.setBoardName("Revised");
assert.ok(board.title.includes("Revised") && !board.title.includes(name));
assert.equal(board["aria-label"], "Canvas: Revised");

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
console.log("ok - tooltips identify controls, renamed boards, filtered selections and long titles");

// A connection is selectable with the keyboard even without a visible caption.
loadScript(context, "content/deskcanvas.js");
document.createElementNS = () => ({
	dataset: {}, classList: { toggle() {} }, children: [],
	setAttribute(name, value) { this[name] = String(value); },
	append(child) { this.children.push(child); }
});
const cards = [{ id: 1, title: "Illustration" }, { id: 2, key: "PAPER", kind: "page", page: 4 }];
app.byKey = new Map([["PAPER", { label: "Lee 2024" }]]);
const lines = [];
const canvas = Object.assign(Object.create(window.CGDeskCanvas.prototype), {
	cards, links: [{ id: 3, from: 1, to: 2 }], app,
	pieces: { children: cards.map(card => ({ dataset: { piece: card.id } })) },
	lines: { replaceChildren() {}, append(line) { lines.push(line); } },
	placeArrow() {}, pick(id) { this.selection = id; }
});
canvas.drawLinks();
const [line] = lines;
assert.equal(lines.length, 1, "an unlabelled connection has no visible caption");
assert.equal(line.tabindex, "0");
assert.equal(line.role, "button");
assert.equal(line["aria-label"], "Select connection from Illustration to Lee 2024, page 4");
assert.ok(line.children[0].textContent);
line.onkeydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
assert.equal(canvas.selection, 3);
console.log("ok - an unlabelled connection can be selected by keyboard");

for (const embedded of [false, true]) {
	app.settings.embedded = embedded;
	const buttons = [["paper", "Add Paper"], ["note", "Note"]].map(([tool, textContent]) => ({
		dataset: { tool }, textContent, setAttribute(name, value) { this[name] = value; }
	}));
	canvas.labelTools({ querySelector: control, querySelectorAll: () => buttons });
	for (const button of buttons) assert.equal(button.title, button.textContent);
	if (embedded) assert.equal(buttons[1]["aria-label"], "Note");
}
