/* A disposable library to explore interactively. The runner checks the profile
 * and data paths before invoking this scenario. Only the demo process changes. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	plugin.resolver().getJSON = async () => { throw Error("Catalogue lookups are disabled in this demo."); };
	const size = plugin.pref("demoSize", 0);
	const { collection, items, pdfs } = size
		? await dev.seedSynthetic({ n: size, name: "Sample research library" })
		: await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32, name: "Sample reading list" });
	if (items.length !== (size || 32) || (!size && pdfs !== 12)) throw Error("Incomplete demo library");
	if (!size) {
		const note = new Zotero.Item("note");
		note.libraryID = collection.libraryID;
		note.parentID = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize")).id;
		note.setNote("<p>Compare the editing tags in Malmi (2019) and GECToR (2020).</p>");
		await note.saveTx();
	}
	dev.ok("sample library", { items: items.length, pdfs: pdfs || 0 });

	await dev.selectCollection(collection);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	await dev.until(() => {
		const tab = dev.tab();
		const app = tab?.page.CitationGraphPage?.app;
		return tab?.id === id && (app?.view || (app?.picker && !app.picker.busy));
	}, 60000, "demo collection");
	dev.ok("open collection");
}
