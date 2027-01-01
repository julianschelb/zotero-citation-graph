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
	await dev.call(tab, "command", "view", "timeline");
	tab.page.CitationGraphPage.app.addLink(items[0].id, items[1].id, "Survives disable and re-enable");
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
			plugin._libraryPanes.size || plugin._libraryReaders.size || plugin._previewPaneID) throw Error("Leaked plugin resources");
	});
	await dev.step("re-enable restores final edit", async () => {
		const restored = async (match, label) => {
			const entry = await dev.until(() => [...restarted._tabs.values()].find(match), 15000, label);
			const page = dev.frame(entry.iframe);
			return dev.until(() => page.page?.CitationGraphPage?.app?.view && page.page.CitationGraphPage.app, 15000, "page of the " + label);
		};
		const graph = await restored(entry => entry.scope.id === collection.id, "restored graph tab");
		if (graph.state.view !== "timeline" || graph.links.manual[0]?.label !== "Survives disable and re-enable") throw Error("Graph view or link missing after restart");
		if (restarted._tabs.size !== 1) throw Error("Duplicate restored tab");
		const mark = Zotero.Items.getByLibraryAndKey(paper.libraryID, id);
		if (mark?.parentID !== attachmentID || mark.annotationComment !== "Last PDF edit") throw Error("Missing PDF edit after restart");
		if (!restarted._libraryReaders.has(pane.libraryView || pane)) throw Error("Library double-click not restored");
	});
}
