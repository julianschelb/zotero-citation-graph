/* Test Zotero 11's separate library tabs in a throwaway data directory. */
/* global Zotero, CitationGraph */
/* exported scenario */

async function scenario(dev) {
	const win = dev.win;
	const { collection, items } = await dev.seed();
	Zotero.Prefs.set("recursiveCollections", true);
	const first = win.ZoteroPane.libraryView;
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
		// Zotero 11 lists the rows of its collection tree that the item list shows.
		const shown = () => (view.itemsView?.collectionTreeRows || [view.itemsView?.collectionTreeRow]).map(row => row?.ref?.id);
		await dev.until(() => win.Zotero_Tabs.selectedID === view.tabID && shown().length === 1 && shown()[0] === id,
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
	if (CitationGraph.pref("devQuit", false)) dev.quit();
}
