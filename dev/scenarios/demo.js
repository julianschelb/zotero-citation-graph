/* A disposable library to explore interactively. The runner checks the profile
 * and data paths before invoking this scenario. Only the demo process changes. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	plugin.resolver().getJSON = async () => { throw Error("Catalogue lookups are disabled in this demo."); };
	const size = plugin.pref("demoSize", 0);
	const name = "2 · Graph Reader";
	const { collection, items, pdfs } = size
		? await dev.seedSynthetic({ n: size, name })
		: await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32, name });
	if (items.length !== (size || 32) || (!size && pdfs !== 12)) throw Error("Incomplete demo library");
	if (!size) {
		const note = new Zotero.Item("note");
		note.libraryID = collection.libraryID;
		note.parentID = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize")).id;
		note.setNote("<p>Compare the editing tags in Malmi (2019) and GECToR (2020).</p>");
		await note.saveTx();
		await dev.resize(1400, 880);
	}
	dev.ok("sample library", { items: items.length, pdfs: pdfs || 0 });

	await dev.selectCollection(collection);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	await dev.until(() => {
		const tab = dev.tab();
		const app = tab?.page.CitationGraphPage?.app;
		return tab?.id === id && (app?.view || (app?.picker && !app.picker.busy));
	}, 60000, "demo collection");
	if (!size) {
		const tab = dev.tab();
		const entry = plugin._tabs.get(id);
		const paper = items.find(item => item.getField("title").startsWith("GECToR"));
		tab.doc.getElementById("tb-reader").click();
		await dev.until(() => entry.reader, 10000, "PDF pane");
		dev.call(tab, "select", [String(paper.id)]);
		await dev.until(() => {
			const { preview, open } = entry.reader;
			return preview.hasPreview && preview.item?.parentID === paper.id
				&& preview.style.visibility === "visible" && !open.disabled;
		}, 30000, "Omelianchuk 2020 PDF");
		// Give the neighbouring papers room, as in the example screenshot.
		if (!tab.doc.getElementById("sidebar").hidden) tab.doc.getElementById("tb-sidebar").click();
		tab.doc.getElementById("zoom-fit").click();
		await dev.wait(600);
		await dev.shot("graph-reader", { scale: 1.5 });
	}
	dev.ok("open collection");
}
