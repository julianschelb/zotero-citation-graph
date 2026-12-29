/* exported scenario */
// Run in a disposable profile with the external XPI driver.
async function scenario(dev) {
	const { collection } = await dev.seed();
	const scope = { type: "collection", id: collection.id };
	const plugin = dev.plugin;
	await plugin.openGraph(scope);
	const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage.app.view && dev.tab());
	await dev.call(tab, "command", "view", "desk");
	await dev.call(tab, "command", "desk", "note");
	const field = tab.doc.querySelector('[contenteditable="true"]');
	field.textContent = "Survives disable and re-enable";
	field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	const restarted = await dev.restartPlugin();
	await dev.step("disable clears live resources", () => {
		if (plugin._tabs.size || plugin._sections.size || plugin._graphReturns.size || plugin._windows.size ||
			plugin._collectionPreviews.size || plugin._libraryReaders.size || plugin._previewPaneID) throw Error("Leaked plugin resources");
	});
	await dev.step("re-enable restores final edit", async () => {
		const entry = await dev.until(() => [...restarted._tabs.values()].find(tab => tab.scope.id === collection.id), 15000, "restored tab");
		const page = dev.frame(entry.iframe);
		const app = await dev.until(() => page.page.CitationGraphPage.app.view && page.page.CitationGraphPage.app);
		if (app.state.desk.notes.at(-1)?.text !== "Survives disable and re-enable") throw Error("Note missing after restart");
		if (restarted._tabs.size !== 1) throw Error("Duplicate restored tab");
	});
}
