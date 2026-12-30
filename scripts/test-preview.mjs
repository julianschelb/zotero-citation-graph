import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const papers = Array.from({ length: 10 }, (_, index) => ({ id: index + 1, year: 2000 + index }));
const edges = [
	{ source: 2, target: 4 }, { source: 4, target: 10 },
	{ source: 1, target: 4 }, { source: 4, target: 8 },
	{ source: 5, target: 6 }
];
let items = papers;
let reads = 0;
const model = { scopeItems: async () => items, MAX_ITEMS: 2500, MAX_EDGES: 30000 };
let superseded = null;
const resolver = {
	meta: paper => paper,
	async scopeEdges(batch, scope, limit, { shouldCancel }) {
		assert.equal(scope.type, "collection");
		assert.equal(limit, model.MAX_EDGES);
		assert.equal(batch, items);
		superseded = shouldCancel;
		return edges;
	}
};
const context = vm.createContext({
	CitationGraphResolver: resolver, CitationGraphModel: model,
	Zotero: { Items: { async loadDataTypes() { reads++; } } }
});
for (const name of ["citations", "preview"]) {
	loadScript(context, "src/" + name + ".js");
}
const Preview = context.CitationGraphPreview;
const scope = { type: "collection", id: 1 };
const render = (active = () => true) => Preview.collection(scope, active);
const preview = await render();
assert.equal(preview.item, papers[3]);
assert.deepEqual(Array.from(preview.cites, item => item.id), [1, 2]);
assert.deepEqual(Array.from(preview.citedBy, item => item.id), [8, 10]);
assert.deepEqual(Array.from(Preview.sample(papers), item => item.id), [1, 3, 6, 8, 10]);
assert.equal(Preview.sample(papers.slice(0, 5)).length, 5);
assert.equal(Preview.sample([]).length, 0);
assert.equal(await render(() => false), null);
items = [];
assert.equal((await render()).item, undefined);
items = new Array(100000);
assert.equal((await render()).limited, true);
assert.equal(reads, 1, "skip metadata for cancelled, empty or oversized collections");
items = papers;

// A preview that was replaced must stop the resolver before it builds edges,
// and an abandoned calculation is no reason to call the collection too large.
{
	let current = true;
	assert.equal(superseded(), false);
	resolver.scopeEdges = async (batch, scope, limit, { shouldCancel }) => {
		current = false;
		return shouldCancel() ? null : edges;
	};
	assert.equal(await render(() => current), null);
}
resolver.scopeEdges = async () => null;
assert.equal((await render()).limited, true, "never present a partial set of edges as complete");
console.log("ok - preview direction, bounded year sampling, cancellation and collection budgets");

const body = {
	ownerDocument: {
		createElement() {
			return {
				dataset: {}, style: {}, children: [], addEventListener() {},
				setAttribute(name, value) { this[name] = value; },
				append(...children) { this.children.push(...children); }
			};
		}
	}
};
const section = new Preview({ tabOf: () => null }, body, preview.item);
for (const [side, itemType, year] of [["focus", "conferencePaper", 2007], ["citing", "book"], ["references"]]) {
	const node = section.node({ id: 5, getField: () => "Lee", itemType, year, title: "Test" }, side, 36);
	const [name, meta] = node.children[0].children;
	const [icon, date] = meta.children;
	assert.equal(name.textContent, "Lee");
	assert.equal(icon.dataset.itemType, itemType || "journalArticle");
	assert.equal(icon["aria-hidden"], "true");
	assert.equal(date?.textContent, year);
	assert.equal(node["aria-label"], "Test\nLee" + (year ? " " + year : ""));
}
console.log("ok - item icons in preview labels retain names, years and accessible titles");

// Keep the old preview interactive during a refresh of the same collection.
// Neither a superseded calculation nor a detached button may act on a new one.
{
	let scheduled, selected = { id: 1 };
	context.setTimeout = callback => { scheduled = callback; };
	context.clearTimeout = () => {};
	const plugin = { tabOf: () => null };
	const pane = new context.CitationGraphCollectionPreview(plugin);
	pane.root = { open: true };
	pane.body = { replaceChildren() {} };
	pane.current = () => selected;
	Preview.prototype.render = () => {};
	pane.schedule();
	await scheduled();
	const first = pane.body._cgSection;
	assert.ok(first.active());
	pane.schedule();
	const stale = scheduled;
	assert.ok(first.active(), "a pending refresh must not disable the displayed controls");
	pane.schedule();
	await stale();
	assert.equal(pane.body._cgSection, first);
	await scheduled();
	assert.ok(!first.active(), "the replaced section is inactive");
	const replacement = pane.body._cgSection;
	assert.ok(replacement.active());
	selected = { id: 2 };
	assert.ok(!replacement.active(), "a click must not follow the previously selected collection");
}
