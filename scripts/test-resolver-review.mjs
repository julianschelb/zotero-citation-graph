#!/usr/bin/env node
// Regression tests for resolver failures and concurrent cache operations.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const io = { makeDirectory: async () => {}, writeJSON: async () => {} };
const items = new Map();
const zotero = {
	Prefs: { get: () => undefined }, DataDirectory: { dir: "/tmp" }, logError() {}, debug() {},
	Date: { strToDate: () => ({}) }, Items: {
		getByLibraryAndKey: (lib, key) => items.get(`${lib}/${key}`),
		async loadDataTypes() {}
	}
};
const context = vm.createContext({ Zotero: zotero, IOUtils: io, PathUtils: { join: (...parts) => parts.join("/") }, URL, setTimeout });
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
vm.runInContext(readFileSync(join(root, "src/resolver.js"), "utf8"), context);
const resolver = context.CitationGraphResolver;
const item = (id, key, relatedItems = []) => ({ id, key, libraryID: 1, deleted: false, relatedItems,
	isRegularItem: () => true, getField: () => "" });

assert.notEqual(resolver.normTitle("深度学习"), resolver.normTitle("自然语言"));
console.log("ok - resolver distinguishes non-Latin titles");
resolver.sleep = async () => {};
resolver.getJSON = async () => ({ data: [
	{ paperId: "wrong", title: "自然语言", year: 2020 },
	{ paperId: "correct", title: "深度学习", year: 2020 }
] });
resolver.s2Batch = async ids => ({ found: new Map(ids.map(id => [id, { id }])), failed: new Set() });
const chinese = item(3, "C");
const found = await resolver.resolveSemanticScholar([chinese], new Map([[3, { title: "深度学习", year: 2020, doi: "" }]]), () => {});
assert.equal(found.papers.get(3).id, "correct");
console.log("ok - Semantic Scholar title search matches the right non-Latin paper");
const prefix = "A sufficiently long and identical shared title prefix for two separate ";
const desired = `${prefix}studies of birds`;
const other = `${prefix}studies of fish`;
const longMeta = new Map([[3, { title: desired, year: 2020, doi: "" }]]);
resolver.getJSON = async () => ({ data: [
	{ paperId: "wrong", title: other, year: 2020 },
	{ paperId: "correct", title: desired, year: 2020 }
] });
const s2Long = await resolver.resolveSemanticScholar([chinese], longMeta, () => {});
assert.equal(s2Long.papers.get(3).id, "correct");
resolver.getJSON = async () => ({ results: [
	{ id: "wrong", title: other, publication_year: 2020 },
	{ id: "correct", title: desired, publication_year: 2020 }
] });
const oaLong = await resolver.resolveOpenAlex([chinese], longMeta, () => {});
assert.equal(oaLong.works.get(3).id, "correct");
assert.deepEqual([...oaLong.works.get(3).ids], ["correct"]);
console.log("ok - catalogues reject distinct titles with the same long prefix");

resolver._cache = { version: 1, items: {} };
let finish;
resolver.resolveOpenAlex = () => new Promise(resolve => { finish = resolve; });
const paper = item(1, "A");
const pending = resolver.resolveItems([paper]);
await Promise.resolve();
await resolver.clear();
finish({ works: new Map([[1, { id: "W" }]]), failed: new Set(), throttled: false });
await assert.rejects(pending, /cleared during lookup/);
assert.equal(resolver.entry(paper), null);
console.log("ok - clearing cache during lookup does not restore stale results");

io.writeJSON = async () => { throw new Error("disk full"); };
await assert.rejects(resolver.save(), /disk full/);
let writeOptions;
io.writeJSON = async (path, data, options) => { writeOptions = options; };
await resolver.save();
assert.equal(writeOptions.tmpPath, "/tmp/citation-graph/cache.json.tmp");
console.log("ok - cache write errors propagate and a later save recovers atomically");

const first = item(1, "A", ["B"]), second = item(2, "B");
items.set("1/A", first); items.set("1/B", second);
resolver._cache = { version: 1, items: { "1/A": {}, "1/B": {} } };
resolver._stamp++;
assert.equal(resolver.buildEdges([first, second], { related: true }).length, 1);
assert.equal((await resolver.libraryEdges(1)).cites.size, 0);
console.log("ok - library citations exclude Zotero Related links");

const previous = resolver._cache;
io.writeJSON = async () => { throw new Error("storage unavailable"); };
await assert.rejects(resolver.clear(), /storage unavailable/);
assert.equal(resolver._cache, previous);
resolver.resolveOpenAlex = async () => ({ works: new Map([[1, { id: "fresh" }]]), failed: new Set() });
resolver.resolveSemanticScholar = async () => ({ papers: new Map(), failed: new Set() });
await assert.rejects(resolver.resolveItems([first], { force: true }), /storage unavailable/);
assert.equal(resolver.entry(first).openalex, undefined);
assert.equal(resolver.needsFetch(first), true);
console.log("ok - failed clear or update restores the previous in-memory citation data");

let writes = 0;
io.writeJSON = async () => { writes++; };
io.exists = async () => true;
for (const read of [() => { throw new Error("truncated"); }, () => ({ version: 1, items: [] })]) {
	resolver._cache = null;
	io.readJSON = read;
	await resolver.load();
	await assert.rejects(resolver.resolveItems([first]), /Cannot read cache/);
	await assert.rejects(resolver.save(), /Cannot read cache/);
	assert.equal(writes, 0);
}
await resolver.clear();
assert.equal(writes, 1);
assert.ok(!resolver.cacheReadError);
console.log("ok - unreadable caches are preserved until an explicit reset");
