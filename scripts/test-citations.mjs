import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const resolver = { _lookupEpoch: 0 };
const model = {};
const context = vm.createContext({ CitationGraphResolver: resolver, CitationGraphModel: model, Zotero: { logError() {} } });
vm.runInContext(readFileSync(new URL("../src/citations.js", import.meta.url), "utf8"), context);
const plugin = { string: key => key, _tabs: new Map(), tabOf: () => null };
const body = { isConnected: true };
const pane = new context.CitationGraphSection(plugin, body, { id: 1, libraryID: 1 });
body._cgSection = pane;

body.ownerDocument = {
	createElement(tag) {
		return { tag, children: [], append(...nodes) { this.children.push(...nodes); } };
	}
};
const empty = pane.metadata({ references: 0, citations: 0, sources: [], lookedUp: "invalid" });
assert.deepEqual(empty.children.map(node => node.tag), ["dt", "dd", "dt", "dd"]);
assert.deepEqual(empty.children.filter(node => node.tag === "dd").map(node => node.textContent), ["0", "0"]);
const lookup = new Date(2026, 11, 27);
const full = pane.metadata({
	references: 46, citations: 12345, sources: ["OpenAlex", "Semantic Scholar"], lookedUp: lookup.getTime()
});
assert.deepEqual(full.children.filter(node => node.tag === "dd").map(node => node.textContent),
	["46", (12345).toLocaleString(), "OpenAlex, Semantic Scholar", lookup.toLocaleDateString()]);
console.log("ok - citation fields preserve zero, format large totals and omit unavailable lookup details");

const papers = [
	{ title: "Work 10", year: 2005, author: "B" }, { title: "Work 2", year: 2011, author: "A" },
	{ title: "Archive", year: null, author: "" }
];
for (const [order, indices] of Object.entries({
	oldest: [0, 1, 2], newest: [1, 0, 2], title: [2, 1, 0], author: [1, 0, 2]
})) {
	pane.order = order;
	assert.deepEqual(pane.sorted([...papers]), indices.map(i => papers[i]));
}

{
	const nodes = [];
	const container = { ownerDocument: body.ownerDocument, append: node => nodes.push(node) };
	const section = new context.CitationGraphSection(plugin, container, pane.item);
	resolver.meta = paper => paper;
	section.order = "oldest";
	let focus;
	section.localRow = row => ({ id: row.item.id, querySelector: () => ({ focus() { focus = row.item.id; } }) });
	section.button = (className, label, action) => ({
		isConnected: true, click() { action(this); },
		before(row) { nodes.splice(nodes.indexOf(this), 0, row); },
		remove() { nodes.splice(nodes.indexOf(this), 1); this.isConnected = false; }
	});
	const items = Array.from({ length: 307 }, (_, i) => ({
		id: i + 1, title: "Work " + i, year: 2000 - i, getField: () => ""
	}));
	section.list("cites", items);
	const next = nodes.at(-1);
	section.list("cited-by", items.slice(0, 1));
	assert.equal(nodes.length, 154, "two headings, two batches of rows and one button");
	assert.equal(nodes[1].id, 307, "sort the entire list before displaying the first page");
	next.click();
	assert.equal(focus, 157);
	assert.equal(nodes[300].id, 8);
	next.click();
	assert.ok(!next.isConnected);
	assert.deepEqual(nodes.slice(1, 308).map(row => row.id), items.map(item => item.id).reverse());
	assert.equal(nodes.at(-1).id, 1, "new rows stay under the correct heading");
	nodes.length = 0;
	section.list("cites", items);
	section.list("cited-by", items);
	assert.equal(nodes.length, 307 + 150 + 3, "the two lists retain independent expanded sizes");
}
console.log("ok - large local lists keep their order, focus and independent page sizes");

const ids = Array.from({ length: 164 }, (_, i) => String(i));
pane.info = { outside: ids };
pane.renderOutside = () => {};
const calls = [];
resolver.lookupWorks = async batch => {
	calls.push(batch.length);
	if (calls.length === 1) throw Error("offline");
	return batch.map(id => ({ id, title: "Publication " + id }));
};
await pane.loadOutside();
assert.ok(pane.failed && !pane.loading);
await Promise.all([pane.loadOutside(), pane.loadOutside()]);
assert.equal(pane.works.size, 150);
await pane.loadOutside();
assert.deepEqual(calls, [150, 150, 14]);
assert.equal(pane.works.size, 164);
console.log("ok - citation sorting, undated papers, failed lookups, pagination and double clicks");

let resolve;
model.neighbours = () => new Promise(done => { resolve = done; });
plugin.addReference = () => assert.fail("stale import");
plugin.openPaperInNewTab = () => assert.fail("stale tab");
plugin.showMenu = async () => "library";
context.Zotero.Libraries = { get: () => ({ editable: true }) };
context.Zotero.Collections = { getByLibrary: () => [] };
const target = { id: 2, libraryID: 1 };
const opening = pane.go(target, true);
body._cgSection = null;
resolve({ cites: [target], citedBy: [] });
await opening;
body._cgSection = pane;
const adding = pane.workMenu(pane.works.get("1"), { isConnected: true }, 0, 0);
await new Promise(done => setImmediate(done));
assert.equal(pane.adding.size, 1);
resolver._lookupEpoch++;
resolve({ outside: ["1"] });
await adding;
assert.equal(pane.adding.size, 0);
plugin._shuttingDown = true;
context.CitationGraphResolver = undefined;
assert.equal(pane.active(), false);
console.log("ok - stale navigation and imports cancelled after selection changes, cache reset and shutdown");
