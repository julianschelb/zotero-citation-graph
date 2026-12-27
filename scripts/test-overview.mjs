import assert from "node:assert/strict";
import { fixture, library } from "./model-fixture.mjs";

const counts = rows => Object.fromEntries(rows.map(row => [row.value, row.count]));
const labels = rows => Object.fromEntries(rows.map(row => [row.value, row.label]));

// Each paper has one owning branch, even in a deeply nested collection with
// duplicate names and multiple memberships. Filters must use IDs, never labels.
{
	const { model, collection, Paper, zotero, counters } = fixture();
	const root = collection("Methods");
	const scope = { type: "collection", id: root.id };
	const first = collection("Letters", root), second = collection("Letters", root);
	const leaf = collection("Data", collection("Sources", first));
	const a = String(first.id), b = String(second.id);
	zotero.ItemTypes = { getLocalizedString: id => id === 4 ? "Zeitschriftenartikel" : "Buch" };
	const search = (filters = {}, query = "") => model.searchScope(scope, query, { filters });
	const paper = (id, owners, date, itemTypeID, fields) => new Paper(id, owners, {
		date, itemTypeID, itemType: itemTypeID === 4 ? "journalArticle" : "book", title: "Test " + id, ...fields
	});
	paper(1, [second, leaf], "1990", 4);
	paper(2, [second], "1999", 4, { title: "Unique", extra: "Volume: 5\nDOI: 10.1234/EXTRA" });
	paper(3, [leaf], "2000", 4);
	paper(4, [first], "1999", 2);
	paper(5, [first, root], "", 4);
	paper(6, [root], "in press", 2);
	paper(7, [], "1998", 4);
	paper(8, [root], "1998", 4, { deleted: true });
	paper(9, [], "1999", 4, { libraryID: 2 });
	const all = await search();
	assert.equal(all.total, 6);
	assert.equal(all.matches, 6);
	assert.equal(new Set(all.matchIDs).size, 6);
	assert.deepEqual(counts(all.facets.groups), { [a]: 4, [b]: 1, direct: 1 });
	assert.deepEqual(labels(all.facets.groups), { [a]: "Letters", [b]: "Letters (2)", direct: "Direct items" });
	assert.deepEqual(labels(all.facets.types), { 2: "Buch", 4: "Zeitschriftenartikel" });
	assert.equal(all.facets.types.find(row => row.value === "2").type, "book");
	assert.equal(all.items.find(item => item.id === "4").type, "book");
	assert.equal(all.items.find(item => item.id === "1").type, "journalArticle");
	assert.deepEqual(counts(all.facets.years), { 1990: 1, 1999: 2, 2000: 1, unknown: 2 });
	assert.deepEqual(Array.from(all.facets.years, row => row.label), ["2000", "1999", "1990", "Undated"]);
	assert.deepEqual([...(await search({ year: "unknown" })).matchIDs].sort(), ["5", "6"]);
	assert.deepEqual([...(await search({ year: "1990..1999" })).matchIDs].sort(), ["1", "2", "4"]);
	assert.deepEqual([...(await search({ group: "direct" })).matchIDs], ["6"]);
	assert.equal((await search({ year: "2000..1990" })).matches, 0);
	assert.equal((await search({ year: "0..1990" })).matches, 1, "undated is not year zero");

	const combined = await search({ group: a, year: "1990..1999", type: "4" });
	assert.deepEqual([...combined.matchIDs], ["1"]);
	// Each count ignores its own filter and respects the other two.
	assert.deepEqual(counts(combined.facets.groups), { [a]: 1, [b]: 1 });
	assert.deepEqual(counts(combined.facets.years), { 1990: 1, 2000: 1, unknown: 1 });
	assert.deepEqual(counts(combined.facets.types), { 2: 1, 4: 1 });
	const narrow = await search({ type: "4", year: "1999", group: b }, "UNIQUE 10.1234/extra");
	assert.deepEqual([...narrow.matchIDs], ["2"]);
	assert.deepEqual(labels(narrow.facets.groups), { [b]: "Letters (2)" });
	assert.deepEqual(counts(narrow.facets.years), { 1999: 1 });
	assert.deepEqual(counts(narrow.facets.types), { 4: 1 });
	const empty = await search({ group: a }, "no match");
	assert.deepEqual(structuredClone(empty.facets), { groups: [], years: [], types: [] });
	assert.deepEqual([...empty.matchIDs], []);
	second.name = "Renamed";
	assert.deepEqual([...(await search({ group: b })).matchIDs], ["2"]);
	const unfiled = await model.searchScope(library, "", { filters: { group: "direct" } });
	assert.deepEqual([...unfiled.matchIDs], ["7"]);
	assert.equal(labels(unfiled.facets.groups).direct, "Unfiled");
	assert.equal(counters.attachments, 0);
}
console.log("ok - combined overview counts, date ranges, missing dates and stable collection IDs");

// A real collection named Unfiled must be independently selectable, even if an
// unrelated custom item type has lost its label.
{
	const { model, collection, Paper, zotero } = fixture();
	zotero.ItemTypes = { getLocalizedString() { throw Error("Missing custom label"); } };
	new Paper(1, [collection("Unfiled")], { itemTypeID: 990 });
	new Paper(2, [], { itemTypeID: 990 });
	const result = await model.searchScope(library, "", { filters: { group: "direct", type: "990" } });
	assert.deepEqual([...result.matchIDs], ["2"]);
	assert.deepEqual(labels(result.facets.types), { 990: "Item type 990" });
	assert.deepEqual(labels(result.facets.groups), { 1: "Unfiled", direct: "Unfiled (no collection)" });
}

// Large scans keep at most a page plus a bounded list of matching IDs.
{
	const { model, Paper, zotero, counters, resolver } = fixture();
	let cancelled = false;
	const loads = [];
	zotero.Items.loadDataTypes = async (chunk, types) => {
		assert.ok(chunk.length <= 512);
		loads.push([...types]);
	};
	zotero.ItemTypes = { getLocalizedString: () => "Book" };
	resolver.meta = () => assert.fail("normalized years should not need catalogue metadata");
	for (let id = 1; id <= 100000; id++) {
		const year = id <= 500 ? "2023" : id <= 1001 ? "2024" : "2025";
		new Paper(id, [], { year, itemTypeID: 2 });
	}
	const page = await model.searchScope(library, "", { filters: { year: "2023" }, offset: 487 });
	assert.equal(page.total, 100000);
	assert.equal(page.matches, 500);
	assert.equal(page.matchIDs.length, 500);
	assert.equal(page.matchIDs[0], "1");
	assert.equal(page.matchIDs.at(-1), "500");
	assert.equal(page.items.length, 13);
	assert.equal(page.items[0].id, "488");
	assert.deepEqual(counts(page.facets.years), { 2023: 500, 2024: 501, 2025: 98999 });
	assert.deepEqual(counts(page.facets.groups), { direct: 500 });
	assert.equal(loads.length, Math.ceil(100000 / 512));
	for (const types of loads) assert.deepEqual(types, ["itemData", "collections"]);
	const larger = await model.searchScope(library, "", { filters: { year: "2024" }, limit: 500 });
	assert.equal(larger.matches, 501);
	assert.equal(larger.items.length, 250);
	assert.deepEqual([...larger.matchIDs], [], "no truncated selection");
	assert.equal(counters.attachments, 0);
	let batches = 0;
	zotero.Items.loadDataTypes = async () => { if (++batches === 2) cancelled = true; };
	assert.equal(await model.searchScope(library, "", { filters: {}, shouldCancel: () => cancelled }), null);
	assert.equal(batches, 2);
}
console.log("ok - 100,000-paper overview, paged IDs, selection limit and cancellation");
