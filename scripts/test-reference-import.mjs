#!/usr/bin/env node
// Test importing missing references offline, including the link back to the source paper.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fixture } from "./model-fixture.mjs";

const { model, resolver, items, zotero, cache, Paper, collection } = fixture();
const context = vm.createContext({ Zotero: zotero, CitationGraphResolver: resolver, CitationGraphModel: model });
loadScript(context, "src/plugin.js");
const plugin = context.CitationGraph;
const reading = collection("Reading");
const group = collection("Reading", null, 2);
const library = { editable: true };
zotero.Libraries.get = id => id === 1 ? library : { editable: false };
for (const target of [reading, group]) {
	target.isEditable = () => true;
	target.addItem = async id => { items.get(id).owners.push(target); };
}
let transaction = Promise.resolve();
zotero.DB = {
	executeTransaction(fn) {
		const result = transaction.then(fn);
		transaction = result.catch(() => {});
		return result;
	}
};
zotero.Items.getAsync = async ids => ids.map(id => items.get(id));
zotero.Search = class {
	conditions = [];
	addCondition(field, op, value) {
		if (field !== "joinMode") this.conditions.push({ field, op, value: value.toLowerCase() });
	}
	async search() {
		assert.ok(this.libraryID);
		return [...items.values()].filter(item => item.libraryID === this.libraryID &&
			this.conditions.some(({ field, op, value }) => {
				const actual = item.getField(field).toLowerCase();
				return op === "is" ? actual === value : actual.includes(value);
			})).map(item => item.id);
	}
};
zotero.ItemFields = { getID: name => name, isValidForType: () => true };
zotero.Utilities.cleanAuthor = (name, creatorType) => ({ lastName: name, creatorType });
Paper.prototype.inCollection = function (id) { return this.getCollections().includes(id); };
let saved = 0;
zotero.Item = class extends Paper {
	constructor(itemType) { super(items.size + 1, [], { itemType, date: "" }); }
	setField(name, value) { this[name] = value; }
	setCreators(creators) { this.creators = creators; }
	getCreators() { return this.creators; }
	setCollections(ids) { this.owners = ids.map(id => zotero.Collections.get(id)); }
	async save(options) { assert.ok(options.skipSelect); saved++; }
};

const id = "https://openalex.org/W123";
const source = new Paper(1), other = new Paper(2);
cache(source, [id]);
cache(other, [id]);
resolver.getJSON = async () => ({ results: [{
	id, title: "Winter archive", type: "article", publication_year: 2017, publication_date: "2017-01-30",
	primary_location: { source: { type: "conference", display_name: "Ice studies" } },
	authorships: ["A. Jones", "B. Khan", "C. Chen", "D. Kim"].map(display_name => ({ author: { display_name } })),
	biblio: { first_page: "12", last_page: "19" }
}] });
assert.deepEqual([...(await model.neighbours(source)).outside], [id]);
const [work] = await resolver.lookupWorks([id]);
assert.equal(work.authors.length, 3);
assert.equal(work.more, 1);
assert.equal(work.itemType, "conferencePaper");
const [paper, copy] = await Promise.all([
	plugin.addReference(work, 1),
	plugin.addReference(work, 1, reading.id)
]);
assert.equal(saved, 1);
assert.equal(copy, paper);
assert.equal(paper.url, id);
assert.equal(paper.proceedingsTitle, "Ice studies");
assert.equal(paper.pages, "12-19");
assert.equal(paper.creators.length, 4);
assert.deepEqual([...paper.getCollections()], [reading.id]);
assert.equal(resolver.needsFetch(paper), true);
assert.equal(resolver.isResolved(paper), false);
assert.equal((await model.neighbours(source)).outside.length, 0);
assert.equal((await model.neighbours(source)).cites[0], paper);
assert.equal((await model.neighbours(paper)).citedBy.length, 2);
assert.equal(model.missingWorks([source, other, paper]).length, 0);
resolver.resolveOpenAlex = async () => ({ works: new Map([[paper.id, { id: "W999" }]]), failed: new Set() });
resolver.resolveSemanticScholar = async () => ({ papers: new Map(), failed: new Set() });
await resolver.resolveItems([paper]);
assert.equal((await model.neighbours(source)).cites[0], paper);
console.log("ok - concurrent DOI-less imports, all authors, same-library filing and immediate citation links");

const existing = new Paper(items.size + 1, [], { extra: "DOI: 10.1234/Article", title: "Corrected title" });
const doiWork = { ...work, id: "https://openalex.org/W456", doi: "10.1234/article" };
assert.equal(await plugin.addReference(doiWork, 1, reading.id), existing);
assert.equal(existing.title, "Corrected title");
assert.deepEqual(existing.getCollections(), [reading.id]);
await assert.rejects(plugin.addReference(work, 1, group.id), /collection/);
await assert.rejects(plugin.addReference(work, 2), /read-only/);
reading.deleted = true;
await assert.rejects(plugin.addReference(work, 1, reading.id), /collection/);
reading.deleted = false;
new Paper(items.size + 1, [], { DOI: doiWork.doi });
await assert.rejects(plugin.addReference(doiWork, 1), /duplicates/);
assert.equal(saved, 1);
console.log("ok - duplicate DOI checks, ambiguous matches and unavailable destinations");

const different = await plugin.addReference({
	...work, title: paper.title, id: "https://openalex.org/W789", authors: ["L. Smith"], otherAuthors: [], more: 0
}, 1, reading.id);
assert.notEqual(different.id, paper.id);
assert.deepEqual([...different.getCollections()], [reading.id]);
assert.equal(saved, 2);
console.log("ok - unrelated works with the same title and year stay separate");

const legacy = { title: "Winter archive", id, authors: ["A. Jones", "B. Khan", "C. Chen"], more: 1 };
const oldBook = { id: "https://openalex.org/W816", title: "Snow maps", authors: ["L. Smith"] };
resolver._cache.works[oldBook.id] = oldBook;
resolver.getJSON = async () => ({ results: [{ ...oldBook, type: "book" }] });
assert.equal((await plugin.addReference(oldBook, 1)).itemType, "book");
resolver._cache.works[id] = legacy;
resolver.getJSON = async () => ({ results: [] });
await assert.rejects(plugin.addReference(legacy, 1), /authors/);
resolver.getJSON = async () => {
	library.editable = false;
	return { results: [{ id, title: legacy.title }] };
};
await assert.rejects(plugin.addReference(legacy, 1), /read-only/);
assert.equal(saved, 3);
console.log("ok - old previews with incomplete author lists and permission changes during lookup");

// An anonymous editorial is not an alias for every editorial in that year.
const anonymous = new Paper(items.size + 1, [], { title: "Editorial", date: "2019", getCreators: () => [] });
const incoming = { title: "Editorial", year: 2019, id: "https://openalex.org/W818", authors: ["F. Day"] };
assert.equal(await plugin.matchingReference(incoming, 1), undefined);
anonymous.getCreators = () => [{ firstName: "Fran", lastName: "Day", creatorTypeID: 1 }];
assert.equal(await plugin.matchingReference(incoming, 1), anonymous);
assert.equal(await plugin.matchingReference({ ...incoming, authors: [] }, 1), undefined);
console.log("ok - title and year alone are insufficient to file an unrelated reference");

// An existing, uncached item may be part of a library lookup at the moment
// the user imports its matching OpenAlex reference from another tab.
{
	const { resolver, Paper } = fixture();
	const paper = new Paper(1);
	let finish;
	resolver.resolveOpenAlex = () => new Promise(resolve => { finish = resolve; });
	resolver.resolveSemanticScholar = async () => ({ papers: new Map(), failed: new Set() });
	const pending = resolver.resolveItems([paper]);
	await new Promise(resolve => setImmediate(resolve));
	await resolver.rememberReference(paper, id);
	finish({ works: new Map([[paper.id, { id: "W999", referenced_works: ["W42"] }]]), failed: new Set() });
	assert.equal((await pending).resolved, 1);
	assert.deepEqual([...resolver.entry(paper).referenceIDs], [id]);
	assert.deepEqual([...resolver.entry(paper).openalex.referenced_works], ["W42"]);
}
console.log("ok - linking an imported reference preserves the pending bibliography lookup");

{
	const { resolver } = fixture();
	resolver.getJSON = async () => ({ results: [{ id, title: "Winter archive" }] });
	resolver.storage.write = async () => resolver.cancelLookups();
	await assert.rejects(resolver.lookupWorks([id]), /cleared during lookup/);
}
console.log("ok - a cancelled reference lookup cannot return stale results after saving");

// A work that several papers of a collection cite can already be in the
// library, outside that collection. Adding the suggestion files that item.
// Zotero's lookup runs only for a work the library does not hold.
{
	library.editable = true;
	const shelf = collection("Shelf");
	shelf.isEditable = () => true;
	shelf.addItem = async id => {
		shelf.items.push(id);
		items.get(id).owners.push(shelf);
	};
	const citing = [new Paper(items.size + 1, [shelf]), new Paper(items.size + 1, [shelf])];
	const held = new Paper(items.size + 1, [], { DOI: "10.5555/Held", title: "Held elsewhere", date: "2015" });
	const heldID = "https://openalex.org/W900", absentID = "https://openalex.org/W901";
	for (const paper of citing) cache(paper, [heldID, absentID]);
	resolver.getJSON = async () => ({ results: [
		{ id: heldID, title: "Held elsewhere", doi: "https://doi.org/10.5555/held", publication_year: 2015 },
		{ id: absentID, title: "Not in the library", doi: "https://doi.org/10.5555/absent", publication_year: 2016 }
	] });
	const lookups = [];
	let translators = [{}];
	zotero.Translate = {
		Search: class {
			setIdentifier(identifier) { this.identifier = identifier; }
			async getTranslators() { return translators; }
			setTranslator(found) { assert.equal(found, translators); }
			async translate(options) {
				lookups.push({ ...this.identifier, ...options });
				return [{}];
			}
		}
	};
	const host = plugin.makeHost("shelf", { scope: { type: "collection", id: shelf.id }, iframe: {} });
	await host.getGraph();
	const suggested = JSON.parse(await host.suggestions());
	assert.deepEqual(suggested.map(work => work.doi).sort(), ["10.5555/absent", "10.5555/held"]);
	const before = items.size;
	const collect = model.collect;
	model.collect = () => assert.fail("the tab already knows its library and collection");
	assert.equal(await host.addWork("10.5555/held"), 1);
	assert.deepEqual(lookups, [], "the library's own copy needs no lookup");
	assert.equal(items.size, before);
	assert.deepEqual(held.getCollections(), [shelf.id]);

	assert.equal(await host.addWork("10.5555/absent"), 1);
	assert.deepEqual(lookups.map(lookup => [lookup.DOI, lookup.libraryID, ...lookup.collections]), [["10.5555/absent", 1, shelf.id]]);
	translators = [];
	await assert.rejects(host.addWork("10.5555/absent"), /no metadata/);
	await assert.rejects(host.addWork("10.5555/other"), /current suggestions/);
	shelf.deleted = true;
	await assert.rejects(host.addWork("10.5555/absent"), /collection is no longer available/);
	shelf.deleted = false;
	model.collect = collect;
	assert.equal(await plugin.addByDOI("10.5555/absent", 1, null).catch(error => error.message), "no metadata found for this DOI");
	translators = [{}];
	assert.equal(await plugin.addByDOI("10.5555/absent", 1, null), 1);
	assert.equal(lookups.at(-1).collections, false, "without a collection the item goes to the library root");

	const sources = plugin.citationSources;
	const pending = plugin.addByDOI("10.5555/absent", 1, null);
	plugin.citationSources = () => ({ pdf: true, catalogue: false });
	await assert.rejects(pending, /Enable catalogues/);
	await assert.rejects(plugin.addSuggestedWork({ id: absentID, doi: "10.5555/absent", title: "Unknown" }, 1), /Enable catalogues/);
	assert.equal(lookups.length, 2, "switching to offline mode prevents a late translator lookup");
	plugin.citationSources = sources;
}
console.log("ok - a suggested work the library already holds is filed, others use Zotero's lookup");
