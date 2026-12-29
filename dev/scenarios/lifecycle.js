/* exported scenario */
/* global Zotero */
// Run in a disposable profile with the external XPI driver.
async function scenario(dev) {
	const plugin = dev.plugin;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", "") });
	const scope = { type: "collection", id: collection.id };
	const pane = dev.win.ZoteroPane;
	const library = plugin._libraryReaders.get(pane.libraryView || pane);
	const paper = items.find(item => item.getAttachments().length);
	await library.open(paper, null, library.version);
	await dev.until(() => library.reader?.ready, 12000, "PDF before disabling");
	const { native, browser } = library.reader;
	const attachmentID = native.itemID;
	await plugin.openGraph(scope);
	const tab = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.view && dev.tab());
	await dev.call(tab, "command", "view", "desk");
	await dev.call(tab, "command", "desk", "note");
	const field = tab.doc.querySelector('[contenteditable="true"]');
	field.textContent = "Survives disable and re-enable";
	field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	const manager = native._internalReader._annotationManager;
	const into = value => dev.into({ win: native._iframeWindow }, value);
	const { id } = manager.addAnnotation(into({
		type: "note", color: "#ffd400", pageLabel: "1", sortIndex: "00000|000010|00100",
		position: { pageIndex: 0, rects: [[48, 480, 70, 502]] }
	}));
	manager.updateAnnotations(into([{ id, comment: "Last PDF edit" }]));
	const restarted = await dev.restartPlugin();
	await dev.step("disable clears live resources", () => {
		if (browser.isConnected || library.reader) throw Error("Reader remained attached after disable");
		if (plugin._tabs.size || plugin._sections.size || plugin._graphReturns.size || plugin._windows.size ||
			plugin._collectionPreviews.size || plugin._libraryReaders.size || plugin._previewPaneID) throw Error("Leaked plugin resources");
	});
	await dev.step("re-enable restores final edit", async () => {
		const entry = await dev.until(() => [...restarted._tabs.values()].find(tab => tab.scope.id === collection.id), 15000, "restored tab");
		const page = dev.frame(entry.iframe);
		const app = await dev.until(() => page.page?.CitationGraphPage?.app?.view && page.page.CitationGraphPage.app);
		if (app.state.desk.canvas.cards.at(-1)?.text !== "Survives disable and re-enable") throw Error("Note missing after restart");
		if (restarted._tabs.size !== 1) throw Error("Duplicate restored tab");
		const mark = Zotero.Items.getByLibraryAndKey(paper.libraryID, id);
		if (mark?.parentID !== attachmentID || mark.annotationComment !== "Last PDF edit") throw Error("Missing PDF edit after restart");
		if (!restarted._libraryReaders.has(pane.libraryView || pane)) throw Error("Library double-click not restored");
	});
}
