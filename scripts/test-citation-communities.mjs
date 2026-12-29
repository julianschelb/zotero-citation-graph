#!/usr/bin/env node
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { fixture } from "./model-fixture.mjs";

const page = vm.createContext({ window: {} });
loadScript(page, "content/analysis.js");
loadScript(page, "content/citationCommunities.js");
const { build } = page.window.CGCitationCommunities;

function checkGroups(groups, nodes) {
	const members = groups.flatMap(group => group.members);
	assert.equal(members.length, nodes.length);
	assert.deepEqual(new Set(members), new Set(nodes), "no omitted or duplicate papers");
	assert.equal(new Set(groups.map(group => group.id)).size, groups.length);
	assert.equal(new Set(groups.map(group => group.name)).size, groups.length);
	assert.ok(groups.every(group => group.members.length && group.name.length > 0 && group.name.length <= 28));
	if (nodes.length > 100) assert.ok(groups.length >= 12 && groups.length <= 22);
	assert.ok(groups.every(group => group.members.length <= groups[0].members.length));
	const owner = new Map(groups.flatMap(group => group.members.map(node => [node, group.id])));
	assert.ok(nodes.every(node => owner.has(node)), "use the original node objects");
	return owner;
}

const nodes = Array.from({ length: 1500 }, (_, i) => Object.freeze({
	id: String(i), title: "Unknown", group: "A collection with a very long name"
}));
assert.equal(build([]).length, 0);
checkGroups(build(nodes.slice(0, 1)), nodes.slice(0, 1));
checkGroups(build(nodes.slice(0, 300)), nodes.slice(0, 300));
checkGroups(build(nodes), nodes);
const star = nodes.slice(1).map(node => ({ s: "0", t: node.id }));
checkGroups(build(nodes, star), nodes);
const pairs = nodes.filter((_, i) => i % 2).map(node => ({ s: String(node.id - 1), t: node.id }));
const paired = checkGroups(build(nodes, pairs), nodes);
for (const { s, t } of pairs) assert.equal(paired.get(nodes[s]), paired.get(nodes[t]));

{
	// Citations connect two triangles despite all six papers sharing a folder.
	const papers = nodes.slice(0, 6);
	const links = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [0, 5], [1, 1], [3, 90]]
		.map(([s, t]) => Object.freeze({ s: String(s), t: String(t) }));
	const groups = build(papers, links);
	const owner = checkGroups(groups, papers);
	assert.equal(groups.length, 2);
	assert.equal(owner.get(papers[0]), owner.get(papers[2]));
	assert.notEqual(owner.get(papers[0]), owner.get(papers[5]));
}
console.log("ok - empty and unlinked scopes, extreme hubs, disconnected pairs and invalid links");

// Reuse the demo generator exactly, with an in-memory Zotero library.
async function demo(count) {
	const { zotero, resolver, model, Paper, collection } = fixture();
	const folders = new Map();
	let serial = 0;
	zotero.Libraries.userLibraryID = 1;
	zotero.DB = { executeTransaction: run => run() };
	zotero.Collection = class {
		async saveTx() {
			const folder = collection(this.name, folders.get(this.parentID));
			this.id = folder.id;
			folders.set(this.id, folder);
		}
	};
	zotero.Item = class extends Paper {
		constructor() { super(++serial); }
		setField(field, value) { this[field] = value; }
		setCreators(creators) { this.firstCreator = creators[0].lastName; }
		setCollections(ids) {
			this.owners = ids.map(id => folders.get(id));
			for (const owner of this.owners) owner.items.push(this.id);
		}
		async save() {}
	};
	const context = vm.createContext({ Zotero: zotero, CitationGraphResolver: resolver });
	loadScript(context, "dev/runner.js");
	const result = await context.CitationGraphDev.seedSynthetic({ n: count, seed: 137 });
	return model.build({ type: "collection", id: result.collection.id });
}

for (const size of [1500, 3000, 10000]) {
	const { nodes, relations } = await demo(size);
	const links = relations.citation;
	const started = Date.now();
	const groups = build(nodes, links);
	const elapsed = Date.now() - started;
	const owner = checkGroups(groups, nodes);
	const papers = new Map(nodes.map(node => [node.id, node]));
	const internal = links.filter(({ s, t }) => owner.get(papers.get(s)) === owner.get(papers.get(t))).length;
	const inFolder = links.filter(({ s, t }) => papers.get(s).group === papers.get(t).group).length;
	assert.ok(internal > inFolder, "more internal citations than grouping by collection");
	assert.ok(groups.every(group => group.members.some(node => group.name.startsWith(node.group))));
	assert.deepEqual(build([...nodes].reverse(), [...links].reverse()), groups, "stable across input order");
	const folders = build(nodes, []);
	assert.equal(folders.length, 12);
	assert.ok(folders.every(group => group.members.every(node => node.group === group.name)));
	console.log(size, "papers,", groups.length, "groups,", internal, "internal citations vs", inFolder, "by folder,", elapsed, "ms");
}
