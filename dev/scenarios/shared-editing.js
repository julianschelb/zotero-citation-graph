/* One saved view open in several places at once: the graph of a collection in the
 * library pane and in a tab, with Graph and with Timeline, and one canvas in the
 * pane and in its tab. Whichever page is used edits. No page may lose an edit,
 * show a stale view or report that another window saved. */
/* global IOUtils, PathUtils, Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ limit: 32 });
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 10000, label);
	const tabs = win.Zotero_Tabs;
	const folder = name => PathUtils.join(Zotero.DataDirectory.dir, "citation-graph", name);
	const copies = async name => (await IOUtils.getChildren(folder(name))).map(path => PathUtils.filename(path))
		.filter(file => file.includes(".conflict-"));
	const appOf = iframe => dev.frame(iframe).page?.CitationGraphPage?.app;
	const alertOf = iframe => {
		const alert = dev.frame(iframe).doc?.getElementById("save-alert");
		return alert && !alert.hidden ? alert.textContent.trim().replace(/\s+/g, " ") : "";
	};
	// Every page of the plugin that is open in this window.
	const frames = () => [
		...[...plugin._libraryPanes.values()].flatMap(pane => [pane.entry, pane.canvas]),
		...plugin._tabs.values()
	].filter(Boolean).map(entry => entry.iframe);
	const quiet = async (where, kind = "desks") => {
		const alerts = frames().map(alertOf).filter(Boolean);
		check(!alerts.length, where + ": a page reports " + alerts[0]);
		const found = await copies(kind);
		check(!found.length, where + ": conflict copy " + found.join());
	};
	// An edit counts once the host has stored it.
	const stored = (app, label) => wait(() => app().edit === app().saved && !app().failedSave, label + " stored");

	try {
		await dev.resize(1800, 960);
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.selectCollection(collection);
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const panel = plugin._libraryPanes.get(view);
		const libraryTab = tabs.selectedID;
		await view.itemsView.selectItem(paper.id);
		panel.open();
		const paneApp = () => panel.entry && appOf(panel.entry.iframe);
		const tabApp = id => appOf(plugin._tabs.get(id).iframe);
		const ready = app => app()?.view && app().state && app().nodes?.length === items.length && app();
		await wait(() => ready(paneApp) && panel.entry.activeView, "graph in the library pane");
		const scope = panel.entry.scope;
		const layer = (app, name) => app().state.layers[name];
		const toggle = async (app, name, label) => {
			const before = layer(app, name);
			app().command("layer", name);
			check(layer(app, name) === !before, label + ": the page did not take the edit");
			await stored(app, label);
			return !before;
		};

		// ------------------------------------------------------------ a tab that opened behind the library
		// Zotero restores graph tabs in the background. Such a tab has never been in front.
		const tabID = await plugin.openGraph(scope, { win, select: false });
		const full = () => tabApp(tabID);
		await wait(() => ready(full), "graph tab in the background");
		check(tabs.selectedID === libraryTab, "The background tab came to the front");
		await dev.wait(1200);
		await quiet("after a tab opened in the background");
		const inPane = await toggle(paneApp, "coauthor", "edit in the pane beside a background tab");
		await dev.wait(700);
		await quiet("after an edit in the pane beside a background tab");
		tabs.select(tabID);
		await wait(() => ready(full) && layer(full, "coauthor") === inPane, "the tab shows the edit of the pane");
		const inTab = await toggle(full, "coupling", "first edit in the tab");
		await dev.wait(700);
		await quiet("after the first edit in a tab that opened in the background");
		tabs.select(libraryTab);
		await wait(() => ready(paneApp) && layer(paneApp, "coupling") === inTab, "the pane shows the edit of the tab");
		check(layer(paneApp, "coauthor") === inPane, "The pane lost its own edit");
		dev.ok("a tab that opened behind the library");

		// ------------------------------------------------------------ Graph in the pane and in its tab, in turn
		for (let round = 1; round <= 4; round++) {
			const a = await toggle(paneApp, "related", "pane, round " + round);
			tabs.select(tabID);
			await wait(() => ready(full) && layer(full, "related") === a, "round " + round + ": the tab shows the pane's edit");
			const b = await toggle(full, "manual", "tab, round " + round);
			tabs.select(libraryTab);
			await wait(() => ready(paneApp) && layer(paneApp, "manual") === b, "round " + round + ": the pane shows the tab's edit");
			check(layer(paneApp, "related") === a, "Round " + round + ": the pane lost its own edit");
		}
		await quiet("after four turns between the pane and its tab");
		// A change of page right after an edit, before the page has stored it.
		for (let round = 1; round <= 4; round++) {
			const before = layer(paneApp, "coauthor");
			paneApp().command("layer", "coauthor");
			tabs.select(tabID);
			await wait(() => ready(full) && layer(full, "coauthor") === !before, "quick turn " + round + " to the tab");
			full().command("layer", "coupling");
			const expected = layer(full, "coupling");
			tabs.select(libraryTab);
			await wait(() => ready(paneApp) && layer(paneApp, "coupling") === expected, "quick turn " + round + " to the pane");
		}
		await dev.wait(700);
		await quiet("after four quick turns");
		dev.ok("Graph in the pane and in its tab, in turn");

		// ------------------------------------------------------------ Timeline in both
		paneApp().command("view", "timeline");
		await wait(() => panel.entry.activeView === "timeline" && paneApp().view?.panel, "Timeline in the pane");
		tabs.select(tabID);
		await wait(() => ready(full), "tab again");
		full().command("view", "timeline");
		await wait(() => full().state.view === "timeline" && full().view?.scaled, "Timeline in the tab");
		for (let round = 1; round <= 3; round++) {
			const b = await toggle(full, "coauthor", "Timeline tab, round " + round);
			tabs.select(libraryTab);
			await wait(() => ready(paneApp) && layer(paneApp, "coauthor") === b, "Timeline round " + round + ": the pane shows the tab's edit");
			// A page that was loaded again tells the host its view a moment after it has drawn it.
			check(paneApp().state.view === "timeline", "The pane left Timeline for " + paneApp().state.view);
			await wait(() => panel.entry.activeView === "timeline", "Timeline round " + round + ": the pane reports Timeline");
			const a = await toggle(paneApp, "coupling", "Timeline pane, round " + round);
			tabs.select(tabID);
			await wait(() => ready(full) && layer(full, "coupling") === a, "Timeline round " + round + ": the tab shows the pane's edit");
			check(full().state.view === "timeline", "The tab left Timeline");
		}
		await dev.wait(700);
		await quiet("after Timeline in both");
		tabs.select(libraryTab);
		await wait(() => ready(paneApp), "pane again");
		dev.ok("Timeline in both");

		// ------------------------------------------------------------ a canvas, and papers that Zotero hands to it
		tabs.close(tabID);
		const board = await plugin.boards.create(paper.libraryID, "Shared canvas");
		await dev.paneCanvas(panel, board);
		const cardsOf = iframe => appOf(iframe)?.view?.canvas?.cards || [];
		const paneCards = () => panel.canvas ? cardsOf(panel.canvas.iframe) : [];
		const [first, second, third] = items.filter(item => item !== paper);
		await plugin.addToBoard(board, [first], win);
		await wait(() => paneCards().length === 1, "a paper from the item menu on the canvas of the pane");
		const canvasTab = await plugin.openCanvas(board, { win });
		const tabCards = () => cardsOf(plugin._tabs.get(canvasTab).iframe);
		await wait(() => tabs.selectedID === canvasTab && tabCards().length === 1, "the card in the canvas tab");
		const note = text => {
			const frame = dev.frame(plugin._tabs.get(canvasTab).iframe, canvasTab);
			appOf(frame.iframe).view.canvas.add("note", dev.into(frame, { text, w: 200 }), dev.into(frame, { x: 60, y: 520 }));
		};
		note("Written in the tab");
		// The pane has to read the file again. A paper that arrives at that moment waits for the new page.
		tabs.select(libraryTab);
		await plugin.addToBoard(board, [second], win);
		await wait(() => paneCards().length === 3 && paneCards().some(card => card.text === "Written in the tab"),
			"the note of the tab and the paper from Zotero in the pane").catch(error => {
			const state = entry => ({ rests: !!entry.suspended, edits: plugin.editors.edits(entry), waiting: entry.pendingDrops?.length || 0 });
			throw Error(error.message + " " + JSON.stringify({ selected: tabs.selectedID, pane: paneCards().length, tab: tabCards().length,
				paneEntry: state(panel.canvas), tabEntry: state(plugin._tabs.get(canvasTab)) }));
		});
		// The pane shows its graph. The command shows the canvas again, with the paper on it.
		panel.layout.tabs.buttons.graph.click();
		await wait(() => panel.layout.tab === "graph", "Graph tab of the pane");
		await plugin.addToBoard(board, [third], win);
		await wait(() => panel.layout.tab === "canvas" && paneCards().length === 4, "a third paper on the canvas, which the pane shows again");
		tabs.select(canvasTab);
		await wait(() => tabCards().length === 4, "all four cards in the tab");
		tabs.select(libraryTab);
		await wait(() => paneCards().length === 4, "all four cards in the pane");
		await dev.wait(700);
		await quiet("after a canvas in the pane and in its tab", "boards");
		await quiet("after a canvas in the pane and in its tab");
		dev.ok("a canvas, and papers that Zotero hands to it", { cards: paneCards().length });
	}
	finally {
		Zotero.Prefs.clear("recursiveCollections");
	}
}
