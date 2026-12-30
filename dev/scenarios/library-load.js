/* Large, offline library with no attachments. Exercise the virtualized tree
 * rather than adding thousands of test elements to the document. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seedSynthetic({ n: 3000, seed: 137 });
	Zotero.Prefs.set("recursiveCollections", true);
	await dev.resize(1450, 900);
	await dev.selectCollection(collection);
	const library = win.ZoteroPane.libraryView || win.ZoteroPane;
	const panel = plugin._libraryPanes.get(library);
	const table = library.itemsView;
	const start = win.performance.now();
	panel.open();
	const frame = dev.frame(panel.entry.iframe);
	const app = await dev.until(() => frame.page?.CitationGraphPage?.app?.view && frame.page.CitationGraphPage.app, 30000, "library graph");
	const settled = () => !app.view._layoutJob && app.view.density?.current?.points.length;
	await dev.until(settled, 30000, "settled landmarks");
	if (app.nodes.length !== items.length || !app.data.citationOnly) throw Error("Missing papers in large collection");
	dev.ok("large library", { count: items.length, loadMS: Math.round(win.performance.now() - start) });

	// Scroll to papers outside the first screen. Selection must be cheap.
	const revision = app.lastSequence;
	for (const index of [1, 1500, 2999]) {
		await table.selectItem(items[index].id);
		await dev.until(() => app.selected.has(String(items[index].id)), 6000, "selection in virtualized list");
	}
	if (app.lastSequence !== revision) throw Error("Selection rebuilt a large graph");
	await dev.shot("large-library", { scale: 1 });
	dev.ok("virtual selection");

	// Graph and Timeline share the page of the list. The canvas is the panel's other
	// tab, with a page that knows only the papers that Zotero's list hands to it.
	const board = await plugin.boards.create(collection.libraryID, "Large library");
	const far = [1, 1500, 2999].map(index => items[index]);
	const expectView = (name, position) => {
		if (panel.entry.activeView !== name || panel.layout.effectiveLayout !== position) throw Error(name + " " + position);
	};
	for (const position of ["beside", "below"]) {
		panel.layout.setLayout(position);
		await dev.click(frame, '.views [data-view="timeline"]');
		expectView("timeline", position);

		const canvas = await dev.paneCanvas(panel, board);
		if (panel.layout.tab !== "canvas" || panel.activeEntry !== panel.canvas || panel.canvas.activeView !== "desk"
			|| panel.layout.effectiveLayout !== position) throw Error("canvas " + position);
		const cards = canvas.app.view.canvas.cards;
		if (!cards.length) {
			// Add Paper takes the rows that are selected in the virtualized list, wherever they are.
			await table.selectItems(far.map(item => item.id));
			canvas.frame.doc.querySelector('[data-tool="paper"]').click();
			await dev.until(() => canvas.app.view.canvas.cards.length === far.length, 8000, "cards for rows outside the first screen");
		}
		const keys = canvas.app.view.canvas.cards.map(card => card.key).sort().join();
		if (keys !== far.map(item => item.key).sort().join() || canvas.app.nodes.length !== far.length) throw Error("Wrong papers on the canvas");

		// Coming back, the page of 3,000 papers is the same one and still on Timeline.
		panel.layout.tabs.buttons.graph.click();
		await dev.until(() => panel.layout.tab === "graph" && !panel.entry.suspended, 8000, "graph tab after the canvas");
		if (dev.frame(panel.entry.iframe).page.CitationGraphPage.app !== app || app.lastSequence !== revision) throw Error("The canvas rebuilt a large graph");
		expectView("timeline", position);
		await dev.click(frame, '.views [data-view="graph"]');
		expectView("graph", position);
	}
	await table.setFilter("search", "Bayesian");
	await table.setFilter("search", "Music");
	const count = plugin.topLevel(table.getSortedItems()).length;
	await dev.until(() => app.nodes.length === count && app.nodes.every(node => node.title.startsWith("Music ")), 15000, "latest search");
	if (!count || count >= items.length) throw Error("The native list did not narrow its results");
	await table.setFilter("search", "");
	await dev.until(() => app.nodes.length === items.length && settled(), 30000, "restored collection");
	panel.close();
	dev.ok("views and search", { matches: count });
}
