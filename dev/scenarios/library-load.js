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

	const expectView = (name, position) => {
		if (panel.entry.activeView !== name || panel.layout.effectiveLayout !== position) throw Error(name + " " + position);
	};
	for (const position of ["beside", "below"]) {
		panel.layout.setLayout(position);
		await dev.click(frame, '.views [data-view="timeline"]');
		expectView("timeline", position);

		if (dev.frame(panel.entry.iframe).page.CitationGraphPage.app !== app || app.lastSequence !== revision) throw Error("Switching views rebuilt a large graph");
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
