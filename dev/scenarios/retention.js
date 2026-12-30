/* exported scenario */
// A closed tab can disappear from the registry but still be reachable via
// a detached citation row. Run this separately from unforced memory timings.
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed();
	await dev.resize(1440, 900);
	const { classes, interfaces, utils } = win.Components;
	const memory = classes["@mozilla.org/memory-reporter-manager;1"].getService(interfaces.nsIMemoryReporterManager);
	const weak = object => utils.getWeakReference(object);
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));

	// Keep strong references inside one call, outside the collection check.
	async function openAndClose() {
		const id = await plugin.openGraph({ type: "collection", id: collection.id });
		const tab = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.view && dev.tab());
		await dev.call(tab, "command", "view", "desk");
		const app = tab.page.CitationGraphPage.app;
		const board = app.view.canvas;
		if (!board.cards.length) board.addPaper(app.byID.get(String(paper.id)));
		if (board.cards.length !== 1) throw Error("Unexpected Desk contents on reopen");
		const entry = plugin._tabs.get(id);
		dev.call(tab, "select", [String(paper.id)]);
		const rows = () => entry.details.querySelectorAll(".citation-graph-section .row[data-item]");
		await dev.until(() => rows().length === 9, 8000, "populated Citations pane");
		const refs = {
			entry: weak(entry),
			browser: weak(tab.iframe),
			host: weak(tab.iframe._cgHost),
			document: weak(tab.doc),
			canvas: weak(board.root),
			card: weak(board.root.querySelector(".scratch-paper"))
		};
		win.Zotero_Tabs.close(id);
		await dev.until(() => !tab.iframe.isConnected, 3000, "detached tab");
		return refs;
	}

	const samples = [];
	for (let i = 0; i < 5; i++) samples.push(await openAndClose());
	dev.ok("close five populated tabs", samples.length);
	await dev.step("release closed graph objects", async () => {
		const retained = () => samples.flatMap(sample =>
			Object.keys(sample).filter(key => sample[key].get()));
		// Native selection and scrolling can finish after the tab is detached.
		// Collect until nothing is left: a released object never comes back.
		const released = async () => {
			await new Promise(resolve => memory.minimizeMemoryUsage(resolve));
			return !retained().length;
		};
		await dev.until(released, 15000, "released graph objects").catch(() => {
			throw Error("Retained objects: " + retained().join(", "));
		});
	});
}
