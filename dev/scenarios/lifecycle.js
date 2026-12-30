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
	// A graph tab and a canvas tab are open when the plugin is disabled. The graph
	// was left on Timeline, and the note on the canvas is still being typed.
	await plugin.openGraph(scope);
	const tab = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.view && dev.tab());
	await dev.call(tab, "command", "view", "timeline");
	const canvas = await dev.openCanvas([paper], "Lifecycle");
	const boardID = canvas.board.id;
	await dev.call(canvas, "command", "desk", "note");
	const field = canvas.doc.querySelector('[contenteditable="true"]');
	field.textContent = "Survives disable and re-enable";
	field.dispatchEvent(new canvas.win.Event("input", { bubbles: true }));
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
		// Each kind of tab comes back from its own list, with the app of its page.
		const restored = async (match, label) => {
			const entry = await dev.until(() => [...restarted._tabs.values()].find(match), 15000, label);
			const page = dev.frame(entry.iframe);
			return dev.until(() => page.page?.CitationGraphPage?.app?.view && page.page.CitationGraphPage.app, 15000, "page of the " + label);
		};
		const board = await restored(entry => entry.board?.id === boardID, "restored canvas tab");
		if (board.state.view !== "desk" || board.state.desk.canvas.cards.at(-1)?.text !== "Survives disable and re-enable") throw Error("Note missing after restart");
		const graph = await restored(entry => !entry.board && entry.scope.id === collection.id, "restored graph tab");
		if (graph.state.view !== "timeline") throw Error("Graph view missing after restart");
		if (restarted._tabs.size !== 2) throw Error("Duplicate restored tab");
		const mark = Zotero.Items.getByLibraryAndKey(paper.libraryID, id);
		if (mark?.parentID !== attachmentID || mark.annotationComment !== "Last PDF edit") throw Error("Missing PDF edit after restart");
		if (!restarted._libraryReaders.has(pane.libraryView || pane)) throw Error("Library double-click not restored");
	});
}
