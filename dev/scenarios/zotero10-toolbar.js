/* Test the library toolbar in a throwaway profile. */
/* global CitationGraph */
/* exported scenario */

async function scenario(dev) {
	const { collection } = await dev.seed();
	await dev.step("library toolbar opens the selected collection", async () => {
		await dev.selectCollection(collection);
		const view = dev.win.ZoteroPane.libraryView;
		const button = view ? view.getElement("zotero-items-toolbar")?.querySelector(".citation-graph-tb")
			: dev.win.document.getElementById("citation-graph-tb");
		if (!button) throw new Error("library toolbar has no plugin button");
		button.dispatchEvent(new dev.win.Event("command"));
		const pane = dev.plugin._libraryPanes.get(view || dev.win.ZoteroPane);
		await dev.until(() => pane?.entry?.activeView && pane.entry.scope.id === collection.id, 10000, "selected collection graph");
		if (dev.plugin._tabs.size) throw Error("The library toolbar should stay in the current tab");
		pane.layout.root.querySelector(".cg-library-open").click();
		await dev.until(() => [...dev.plugin._tabs.values()].find(tab =>
			tab.scope.type === "collection" && tab.scope.id === collection.id), 10000, "expanded collection graph");
	});
	if (CitationGraph.pref("devQuit", false)) dev.quit();
}
