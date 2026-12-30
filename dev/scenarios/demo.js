/* A disposable library to explore interactively. The runner checks the profile
 * and data paths before invoking this scenario. Only the demo process changes. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	plugin.resolver().getJSON = async () => { throw Error("Catalogue lookups are disabled in this demo."); };
	const size = plugin.pref("demoSize", 0);
	const name = "Edit Plan Generation";
	const { collection, items, pdfs } = size
		? await dev.seedSynthetic({ n: size, name: "Large collection", seed: 137 })
		: await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32, name });
	if (items.length !== (size || 32) || (!size && pdfs !== 12)) throw Error("Incomplete demo library");
	const paper = !size && items.find(item => item.getField("title").startsWith("GECToR"));
	const sampleComment = "Compare these edits with Malmi et al. (2019).";
	if (!size) {
		const note = new Zotero.Item("note");
		note.libraryID = collection.libraryID;
		note.parentID = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize")).id;
		note.setNote("<p>Compare the editing tags in Malmi (2019) and GECToR (2020).</p>");
		await note.saveTx();
		// Give the generated reading sheet one real, editable Zotero highlight.
		const mark = new Zotero.Item("annotation");
		mark.libraryID = paper.libraryID;
		mark.parentID = (await paper.getBestAttachment()).id;
		mark.annotationType = "highlight";
		mark.annotationText = "Tag, Not Rewrite";
		mark.annotationComment = sampleComment;
		mark.annotationColor = "#ffd400";
		mark.annotationPageLabel = "1";
		mark.annotationSortIndex = "00000|000079|00120";
		mark.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[48, 651, 206, 671]] });
		await mark.saveTx();
		await dev.resize(1400, 880);
	}
	dev.ok("sample library", { items: items.length, pdfs: pdfs || 0 });

	if (!size && plugin.pref("demoLibraryPane", false)) {
		await showLibrary(dev, collection, items, paper, sampleComment);
		dev.ok("open collection");
		return;
	}
	if (size) await dev.resize(1400, 900);
	await dev.selectCollection(collection);
	const libraryTab = dev.win.Zotero_Tabs.selectedID;
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	await dev.until(() => {
		const tab = dev.tab();
		const app = tab?.page.CitationGraphPage?.app;
		return tab?.id === id && (app?.view || (app?.picker && !app.picker.busy));
	}, 60000, "demo collection");
	if (size) {
		const tab = dev.tab();
		const view = await dev.until(() => {
			const graph = tab.page.CitationGraphPage.app.view;
			return graph && !graph._layoutJob && graph;
		}, 60000, "settled graph");
		if (size >= 500 && !view.density?.current?.points.length) throw Error("No projected papers");
		await dev.wait(450);
		await dev.shot("demo-ready", { scale: 1 });
	}
	if (!size) {
		const tab = dev.tab();
		const entry = plugin._tabs.get(id);
		tab.doc.getElementById("tb-reader").click();
		await dev.until(() => entry.reader, 10000, "PDF pane");
		entry.reader.sidebarOpen = true;
		dev.call(tab, "select", [String(paper.id)]);
		await dev.until(() => {
			const { browser, displayed, open, native } = entry.reader;
			return displayed === paper.id && entry.details.item?.id === paper.id
				&& entry.sidenav.clientWidth > 0 && entry.pane.clientWidth > 0
				&& Number.isInteger(native?._internalReader?._state.primaryViewStats?.pageIndex)
				&& browser?.style.visibility === "visible" && !open.disabled;
		}, 30000, "Omelianchuk 2020 PDF");
		const doc = entry.reader.browser.contentDocument;
		const annotations = await dev.until(() => doc.getElementById("viewAnnotations"), 5000, "annotation sidebar");
		annotations.click();
		await dev.until(() => doc.querySelector("[data-sidebar-annotation-id]"), 5000, "sample highlight");
		// Give the neighbouring papers room, as in the example screenshot.
		if (!tab.doc.getElementById("sidebar").hidden) tab.doc.getElementById("tb-sidebar").click();
		tab.doc.getElementById("zoom-fit").click();
		await dev.wait(600);
		await dev.shot("graph-reader", { scale: 1.5 });

		// Leave the graph available in its tab, with the same PDF open in the
		// library so users can try either reader and compare annotations.
		const { win } = dev;
		win.Zotero_Tabs.select(libraryTab);
		await dev.selectCollection(Zotero.Collections.get(paper.getCollections()[0]));
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const library = plugin._libraryReaders.get(view);
		await view.itemsView.selectItem(paper.id);
		const row = await dev.until(() => {
			const selected = library.tree.querySelector('[aria-selected="true"]');
			const index = Number(selected?.id.split("-").pop());
			return selected && view.itemsView.getRow(index)?.ref.id === paper.id && selected;
		}, 8000, "library row");
		row.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
		await dev.until(() => {
			const state = library.reader?.native?._internalReader?._state;
			return library.reader?.displayed === paper.id && Number.isInteger(state?.primaryViewStats?.pageIndex)
				&& state.annotations.some(annotation => annotation.comment === sampleComment);
		}, 15000, "library PDF with sample highlight");
		await dev.wait(600);
		await dev.shot("library-reader", { scale: 1.5 });
	}
	dev.ok("open collection");
}

// Keep both PDFs and an editable question on a canvas for a first visit. It is in the
// panel's Canvas tab. The demo ends on the Citation Graph tab beside it.
async function showLibrary(dev, collection, items, paper, comment) {
	const { app, frame, library, panel } = await dev.openLibraryPane(collection, paper);
	const other = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize"));
	const annotation = () => library.reader.native?._internalReader?._state.annotations.some(a => a.comment === comment);
	await dev.until(annotation, 10000, "sample highlight");
	const board = await dev.plugin.boards.create(collection.libraryID, "Method comparison");
	const page = await dev.paneCanvas(panel, board);
	// As after Add to Canvas in Zotero's item menu: the board may show these two papers.
	dev.plugin.allowPapers(page.entry, [other, paper]);
	await page.app.refresh("detail");
	await dev.until(() => page.app.nodes.length === 2, 15000, "papers of the demo canvas");
	const canvas = page.app.view.canvas;
	const point = (x, y) => dev.into(page.frame, { x, y });
	const left = page.app.byID.get(String(other.id));
	const right = page.app.byID.get(String(paper.id));
	canvas.addPaper(left, false, point(0, 0));
	canvas.addPaper(right, false, point(350, 0));
	canvas.add("note", dev.into(page.frame, {
		text: "Which edits can both models make in one pass?", w: 340, paperKeys: [left.key, right.key]
	}), point(175, 340));
	const [first, second, note] = canvas.cards;
	canvas.connect(first.id, note.id);
	canvas.connect(second.id, note.id);
	canvas.pick(null);
	canvas.fit(false);
	await dev.until(() => page.frame.doc.querySelectorAll(".scratch-paper canvas").length === 2, 12000, "canvas previews");
	await dev.wait(450);
	await dev.shot("demo-desk", { scale: 1.5 });
	panel.layout.root.querySelector(".cg-below").click();
	panel.layout.tabs.buttons.graph.click();
	await dev.until(() => panel.layout.tab === "graph" && !panel.entry.suspended, 8000, "Citation Graph tab of the demo");
	await dev.click(frame, '.views [data-view="timeline"]');
	await dev.wait(550);
	await dev.shot("demo-timeline", { scale: 1.5 });
	panel.layout.root.querySelector(".cg-beside").click();
	await dev.click(frame, '.views [data-view="graph"]');
	await dev.until(() => !app.view._layoutJob && app.nodes.length === 32, 8000, "demo graph");
	await panel.view.itemsView.selectItem(paper.id);
	await dev.click(frame, "#zoom-fit");
	await dev.wait(450);
	await dev.shot("demo-ready", { scale: 1.5 });
}
