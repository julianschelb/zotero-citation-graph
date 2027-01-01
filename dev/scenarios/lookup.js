/* Lookup test. The installer uses a recorded catalogue replay. With a development checkout, three real papers are created and looked up in OpenAlex and
 * Semantic Scholar; two of them are cited by the third. Run with
 * extensions.zotero.citationgraph.devScenario = <checkout>/dev/scenarios/lookup.js */

/* global Zotero, CitationGraph, CitationGraphResolver, IOUtils, PathUtils, Services */
/* exported scenario */

async function scenario(dev) {
	const replay = PathUtils.join(CitationGraph.pref("devPDFs", "") || dev.out, "lookup.json");
	if (await IOUtils.exists(replay)) {
		Services.io.offline = true;
		dev.replayCatalogues(await IOUtils.readJSON(replay));
	}
	let libraryID = Zotero.Libraries.userLibraryID;
	let coll = new Zotero.Collection();
	coll.libraryID = libraryID;
	coll.name = "Citation Graph lookup test";
	await coll.saveTx();
	let specs = [
		{ title: "GECToR – Grammatical Error Correction: Tag, Not Rewrite", DOI: "10.18653/v1/2020.bea-1.16", date: "2020", creator: ["Kostiantyn", "Omelianchuk"] },
		{ title: "Parallel Iterative Edit Models for Local Sequence Transduction", DOI: "10.18653/v1/D19-1435", date: "2019", creator: ["Abhijeet", "Awasthi"] },
		{ title: "Encode, Tag, Realize: High-Precision Text Editing", DOI: "10.18653/v1/D19-1510", date: "2019", creator: ["Eric", "Malmi"] }
	];
	let items = [];
	for (let spec of specs) {
		let item = new Zotero.Item("conferencePaper");
		item.libraryID = libraryID;
		item.setField("title", spec.title);
		item.setField("DOI", spec.DOI);
		item.setField("date", spec.date);
		item.setCreators([{ firstName: spec.creator[0], lastName: spec.creator[1], creatorType: "author" }]);
		item.setCollections([coll.id]);
		await item.saveTx();
		items.push(item);
	}
	await dev.step("lookup", () => CitationGraphResolver.resolveItems(items, { progress: () => {} }));
	await dev.step("graph", async () => {
		await CitationGraph.openGraph({ type: "collection", id: coll.id });
		const graph = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.data, 15000, "graph after lookup");
		let name = id => graph.nodes.find(n => n.id === id).first_author;
		let edges = graph.relations.citation.map(e => `${name(e.s)}->${name(e.t)}:${e.via.join("+")}`);
		if (edges.length < 2) throw new Error(`only ${edges.length} citation links were found`);
		return edges;
	});
	if (CitationGraph.pref("devQuit", false)) dev.quit();
}
