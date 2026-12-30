// The same item can belong to two differently coloured views in one window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

let column;
const context = vm.createContext({ Zotero: { ItemTreeManager: {
	registerColumn(options) {
		assert.ok(!column);
		column = options;
		return "plugin-" + options.dataKey;
	},
	unregisterColumn(key) {
		assert.equal(key, "plugin-" + column.dataKey);
		column = null;
	}
} } });
loadScript(context, "src/libraryColours.js");
const colours = context.CitationGraphLibraryColours;
await colours.register("graph");
await colours.register("graph");
assert.equal(column.label, "Graph colour");
assert.equal(column.dataProvider({ isRegularItem: () => false, id: 8 }), "");
const paper = column.dataProvider({ isRegularItem: () => true, id: 42 });
assert.equal(paper, "42");

// Keep native dots in sync with the light and dark palettes of the content page.
const css = readFileSync(new URL("../content/app.css", import.meta.url), "utf8");
const tokens = new Map();
for (const [, token, value] of css.matchAll(/(--tag-[a-z]+):\s*([^;]+);/g)) {
	if (!tokens.has(token)) tokens.set(token, []);
	tokens.get(token).push(value);
}
assert.ok(tokens.size);
for (const [token, values] of tokens) {
	for (const value of values) assert.ok(colours.palette.get(token)?.includes(value), token + " must match " + value);
}

const doc = {
	defaultView: { queueMicrotask },
	createElementNS() {
		return {
			style: {}, dataset: {},
			append(child) { this.dot = child; },
			querySelector() { return this.dot; },
			setAttribute(key, value) { this[key] = value; },
			removeAttribute(key) { delete this[key]; }
		};
	}
};
function table() {
	const cells = [];
	return {
		contains: cell => cells.includes(cell),
		querySelectorAll: () => cells,
		insert() {
			const cell = column.renderCell(0, paper, column, false, doc);
			cells.push(cell);
			return cell;
		}
	};
}

const first = {}, second = {}, left = table(), right = table();
const visible = left.insert();
colours.update(first, left, [[paper, "Collection", "--tag-blue"]]);
colours.update(second, right, [[paper, "Topic", "--tag-green"]]);
const later = right.insert();
await Promise.resolve();
assert.equal(visible.title, "Collection");
assert.equal(later["aria-label"], "Topic");
assert.notEqual(later.dot.style.backgroundColor, visible.dot.style.backgroundColor);

// A queued paint must use the newest grouping and cannot revive a closed pane.
const pending = left.insert();
colours.update(first, left, [[paper, "Wrong token", "url(example)"]]);
await Promise.resolve();
assert.equal(pending.dot.style.backgroundColor, "");
assert.equal(visible.title, "");
colours.update(first, left, [[paper, "New group", "--tag-yellow"]]);
assert.equal(visible.title, "New group");
const closing = left.insert();
colours.clear(first);
await Promise.resolve();
assert.equal(closing.dot.style.backgroundColor, "");
assert.equal(visible["aria-label"], undefined);
assert.equal(later.title, "Topic");
colours.unregister();
assert.equal(later.title, "");
assert.equal(column, null);
console.log("ok - native graph colours match both themes and stay local to each library view");
