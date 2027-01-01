/* Test Zotero 11's separate library tabs in a throwaway data directory. */
/* global Zotero, CitationGraph, IOUtils, PathUtils */
/* exported scenario */

async function scenario(dev) {
	const win = dev.win;
	const { collection, items } = await dev.seed();
	Zotero.Prefs.set("recursiveCollections", true);
	const first = win.ZoteroPane.libraryView;
	if (!first) {
		await libraryWindows(dev, collection, items[0]);
		if (CitationGraph.pref("devQuit", false)) dev.quit();
		return;
	}
	const openPane = async (view, id) => {
		const pane = dev.plugin._libraryPanes.get(view);
		await dev.until(() => pane?.entry?.activeView && pane.entry.scope.id === id, 10000, "graph in originating library").catch(() => {
			const state = { pane: !!pane, open: !!pane?.table, scope: pane?.entry?.scope ?? null, view: pane?.entry?.activeView ?? null, connected: !!pane?.tree.isConnected };
			throw Error("No graph of collection " + id + " in its library tab: " + JSON.stringify(state));
		});
		return pane;
	};
	// A click on the button counts once its library tab shows the collection, as for a user.
	const press = async (view, id) => {
		// Zotero 11 lists the rows of its collection tree that the item list shows. A library
		// and a collection can have the same number, so the row has to be a collection.
		const rows = () => view.itemsView?.collectionTreeRows || [view.itemsView?.collectionTreeRow];
		const shown = () => rows().map(row => (row?.isCollection?.() ? "C" : "L") + row?.ref?.id);
		await dev.until(() => win.Zotero_Tabs.selectedID === view.tabID && shown().length === 1 && shown()[0] === "C" + id,
			10000, "collection " + id + " in its library tab").catch(error => { throw Error(error.message + ": " + JSON.stringify(shown())); });
		buttonFor(view).dispatchEvent(new win.Event("command"));
		return openPane(view, id);
	};
	const child = collection.getChildCollections()[0];
	const buttonFor = view => view.getElement("zotero-items-toolbar").querySelector(".citation-graph-tb");

	await dev.step("toolbar in each library tab", async () => {
		if (!first || !buttonFor(first)) throw new Error("first library toolbar has no plugin button");
		await first.collectionsView.selectCollection(collection.id);
		const secondID = win.Zotero_Tabs.addLibraryTab({ select: true });
		const second = await dev.until(() => {
			const view = win.ZoteroPane.getLibraryView(secondID);
			return view && view.loaded && buttonFor(view) ? view : null;
		}, 15000, "second library view and toolbar");
		if (second === first || buttonFor(first) === buttonFor(second)) throw new Error("library views share a toolbar button");
		await second.collectionsView.selectCollection(child.id);
		const childPane = await press(second, child.id);
		if (childPane.win !== win || win.Zotero_Tabs.selectedID !== secondID) throw new Error("graph opened outside the second tab");
		// Each library tab has its own button for the PDF of the selected paper, and its own pane.
		const pdfButton = view => view.getElement("zotero-items-toolbar").querySelector(".citation-graph-tb-pdf");
		const pdfPane = view => dev.plugin._libraryReaders.get(view)?.reader;
		if (!pdfButton(first) || !pdfButton(second) || pdfButton(first) === pdfButton(second)) throw Error("library views share a PDF button");
		pdfButton(second).dispatchEvent(new win.Event("command"));
		await dev.until(() => pdfPane(second), 10000, "PDF pane of the second library tab");
		if (pdfPane(first) || pdfButton(first).hasAttribute("checked") || pdfButton(second).getAttribute("checked") !== "true") {
			throw Error("The PDF button of one library tab reached another");
		}
		pdfButton(second).dispatchEvent(new win.Event("command"));
		await dev.until(() => !pdfPane(second) && !pdfButton(second).hasAttribute("checked"), 10000, "PDF pane closed again");
		win.Zotero_Tabs.select(first.tabID);
		const parentPane = await press(first, collection.id);
		if (parentPane === childPane || childPane.entry.scope.id !== child.id) throw Error("Library panes share a scope");
		win.Zotero_Tabs.select(secondID);
		await dev.plugin.selectItem(items[0].id, win);
		if (!win.Zotero_Tabs.selectedIsLibrary) throw new Error("show item did not select a library tab");
		win.Zotero_Tabs.close(secondID);
		return { first: first.tabID, second: secondID, collection: child.id };
	});
	await dev.step("graph and item selection in another window", async () => {
		const secondWindow = Zotero.openMainWindow();
		try {
			const view = await dev.until(() => {
				const libraryView = secondWindow.ZoteroPane?.libraryView;
				return libraryView?.loaded && buttonFor(libraryView) ? libraryView : null;
			}, 20000, "second window library view and toolbar");
			await secondWindow.ZoteroPane.waitForLibraryView(view.tabID);
			await view.collectionsView.selectCollection(collection.id);
			const scope = dev.plugin.scopeForSelection(secondWindow, view);
			if (!scope) throw new Error("second window has no selected scope");
			buttonFor(view).dispatchEvent(new secondWindow.Event("command"));
			const pane = await openPane(view, collection.id);
			pane.layout.root.querySelector(".cg-library-open").click();
			const graph = await dev.until(() => [...dev.plugin._tabs.values()].find(tab =>
				tab.win === secondWindow && JSON.stringify(tab.scope) === JSON.stringify(scope)
				&& tab.itemIDs?.has(String(items[0].id))),
			15000, "loaded graph in second window");
			// Returning from the graph must also work without a remaining library tab.
			secondWindow.Zotero_Tabs.close(view.tabID);
			await dev.until(() => !secondWindow.ZoteroPane.getLibraryView(view.tabID), 10000, "last library tab closed");
			try {
				await graph.iframe._cgHost.showInLibrary(items[0].id);
			}
			catch (error) {
				throw new Error(`show in library failed: ${error.message || error}`);
			}
			if (!secondWindow.Zotero_Tabs.selectedIsLibrary) throw new Error("item was not shown in the originating window");
		}
		finally {
			secondWindow.close();
		}
	});
	await dev.step("one graph edited in two library tabs and two windows", async () => {
		const plugin = dev.plugin;
		const appOf = entry => dev.frame(entry.iframe).page?.CitationGraphPage?.app;
		const ready = pane => pane.entry && appOf(pane.entry)?.view && appOf(pane.entry).state && appOf(pane.entry);
		const layer = (pane, name) => appOf(pane.entry).state.layers[name];
		const wait = (condition, label) => dev.until(condition, 10000, label);
		const toggle = async (pane, name, label) => {
			const app = await wait(() => ready(pane), label + ": page");
			const next = !app.state.layers[name];
			app.command("layer", name);
			await wait(() => appOf(pane.entry).edit === appOf(pane.entry).saved, label + " stored");
			return next;
		};
		const quiet = async where => {
			const pages = [...plugin._libraryPanes.values()].map(pane => pane.entry).filter(Boolean);
			for (const page of pages) {
				const alert = dev.frame(page.iframe).doc?.getElementById("save-alert");
				if (alert && !alert.hidden) throw Error(where + ": " + alert.textContent.trim().replace(/\s+/g, " "));
			}
			const folder = PathUtils.join(Zotero.DataDirectory.dir, "citation-graph", "desks");
			const copies = (await IOUtils.getChildren(folder)).filter(path => path.includes(".conflict-"));
			if (copies.length) throw Error(where + ": conflict copy " + copies.map(path => PathUtils.filename(path)).join());
		};

		// Two library tabs of one window show the same collection.
		win.Zotero_Tabs.select(first.tabID);
		const paneA = plugin._libraryPanes.get(first);
		await wait(() => ready(paneA), "graph in the first library tab");
		// The tab opens on the collection. A collection that is selected right after the tab
		// has loaded can be undone by the tab itself, which still settles on its library.
		const secondID = win.Zotero_Tabs.addLibraryTab({ select: true, state: { collections: ["C" + collection.id] } });
		const second = await dev.until(() => {
			const view = win.ZoteroPane.getLibraryView(secondID);
			return view && view.loaded && buttonFor(view) ? view : null;
		}, 15000, "another library tab");
		await win.ZoteroPane.waitForLibraryView(secondID);
		const paneB = await press(second, collection.id);
		const inB = await toggle(paneB, "coauthor", "edit in the second library tab");
		win.Zotero_Tabs.select(first.tabID);
		await wait(() => ready(paneA) && layer(paneA, "coauthor") === inB, "the first library tab shows the edit of the second");
		const inA = await toggle(paneA, "coupling", "edit in the first library tab");
		win.Zotero_Tabs.select(secondID);
		await wait(() => ready(paneB) && layer(paneB, "coupling") === inA, "the second library tab shows the edit of the first");
		await quiet("two library tabs");

		// A second window shows it too. The window in use edits, and the other one follows.
		const other = Zotero.openMainWindow();
		// The plugin exposes its registry of editors. An installed build has no other way in.
		const editors = plugin.editors;
		const inFront = editors.inFront;
		let front = other;
		editors.inFront = shown => shown === front;
		try {
			const view = await dev.until(() => {
				const libraryView = other.ZoteroPane?.libraryView;
				return libraryView?.loaded && buttonFor(libraryView) ? libraryView : null;
			}, 20000, "library view of the second window");
			await other.ZoteroPane.waitForLibraryView(view.tabID);
			await view.collectionsView.selectCollection(collection.id);
			buttonFor(view).dispatchEvent(new other.Event("command"));
			const paneC = await openPane(view, collection.id);
			other.dispatchEvent(new other.Event("activate"));
			await wait(() => ready(paneC) && editors.edits(paneC.entry) && !paneC.entry.suspended, "the second window takes the turn");
			if (!paneB.entry.suspended) throw Error("Two windows edit one file");
			const inC = await toggle(paneC, "related", "edit in the second window");
			await wait(() => ready(paneB) && layer(paneB, "related") === inC, "the first window shows the edit of the second without coming to the front");
			if (editors.edits(paneB.entry)) throw Error("The window that follows took the turn");
			front = win;
			win.dispatchEvent(new win.Event("activate"));
			await wait(() => ready(paneB) && editors.edits(paneB.entry) && !paneB.entry.suspended, "the first window takes the turn back");
			const back = await toggle(paneB, "manual", "edit in the first window");
			await wait(() => ready(paneC) && layer(paneC, "manual") === back, "the second window shows the edit of the first");
			if (layer(paneC, "related") !== inC || layer(paneB, "related") !== inC) throw Error("An edit was lost between the windows");
			await dev.wait(900);
			await quiet("two windows");
		}
		finally {
			editors.inFront = inFront;
			other.close();
		}
		win.Zotero_Tabs.close(secondID);
	});
	if (CitationGraph.pref("devQuit", false)) dev.quit();
}

// Zotero 8 to 10 only has one library per window. Use a second window
// to check the scope, selection and PDF button of each library independently.
async function libraryWindows(dev, collection, paper) {
	const { plugin, win } = dev;
	const first = win.ZoteroPane;
	const graph = target => plugin._libraryPanes.get(target.ZoteroPane);
	const reader = target => plugin._libraryReaders.get(target.ZoteroPane)?.reader;
	const button = (target, id) => target.document.getElementById("citation-graph-tb" + id);
	const toggle = (target, id = "") => button(target, id).dispatchEvent(new target.Event("command"));
	const open = async (target, id) => {
		await target.ZoteroPane.collectionsView.selectCollection(id);
		await dev.until(() => plugin.scopeForSelection(target)?.id === id, 10000, "selected collection");
		toggle(target);
		await dev.until(() => graph(target)?.entry?.scope?.id === id && graph(target).entry.activeView, 10000, "library graph");
	};
	const before = new Set(plugin._windows);
	Zotero.openMainWindow();
	const other = await dev.until(() => [...plugin._windows].find(target => !before.has(target)
		&& target.ZoteroPane?.itemsView && button(target, "")), 20000, "other library window");
	try {
		await dev.step("toolbar in each library window", async () => {
			await open(win, collection.getChildCollections()[0].id);
			await open(other, collection.id);
			if (graph(win).entry.scope.id === collection.id) throw Error("Both windows show the same collection");
			if (!button(win, "-pdf") || !button(other, "-pdf")) throw Error("Missing PDF button");
			toggle(other, "-pdf");
			await dev.until(() => reader(other), 10000, "second PDF pane");
			if (reader(win) || button(win, "-pdf").hasAttribute("checked")) throw Error("Shared PDF button");
			toggle(other, "-pdf");
			await dev.until(() => !reader(other), 10000, "second PDF pane closed");
		});
		await dev.step("graph and item selection in another window", async () => {
			await other.ZoteroPane.itemsView.selectItem(paper.id);
			graph(other).layout.openButton.click();
			const tab = await dev.until(() => [...plugin._tabs.values()].find(entry =>
				entry.win === other && entry.itemIDs?.has(String(paper.id))), 15000, "second graph tab");
			await tab.iframe._cgHost.showInLibrary(paper.id);
			await dev.until(() => other.Zotero_Tabs.selectedID === "zotero-pane"
				&& other.ZoteroPane.itemsView.getSelectedItems()[0]?.id === paper.id, 10000, "paper in second library");
			if (plugin.scopeForSelection(win, first)?.id === collection.id) throw Error("First library changed");
		});
	}
	finally {
		other.close();
	}
}
