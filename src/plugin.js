/* Citation Graph plugin.
 *
 * Registers the menus, the toolbar button, the item-pane section and the settings pane, and opens
 * the view of a collection in a Zotero tab: the canvas is a page in a content <browser>, the pane
 * beside it is Zotero's own item pane showing the paper selected on the canvas. The page talks to
 * the plugin through a small "host" API (see makeHost).
 */

/* global Zotero, Services, IOUtils, PathUtils, Localization, CitationGraphResolver, CitationGraphModel, CitationGraphDesk */
/* global CitationGraphExtraction, CitationGraphPDFs, CitationGraphSection, CitationGraphPreview, CitationGraphReader, CitationGraphLibraryReader */
/* global CitationGraphLibraryLayout, CitationGraphLibraryPane, CitationGraphLibraryColours, CitationGraphEditors */
/* global CitationGraphBridge, CitationGraphPane, CitationGraphNavigation, CitationGraphReferenceImport, CitationGraphLibraryChanges */
/* global CitationGraphNativeColours, CitationGraphBoards, CitationGraphCanvases, CitationGraphCanvasList, CitationGraphLookupReport, CitationGraphPDFActions */

"use strict";

var CitationGraph = {
	// Preserve the entry points used by Zotero and other plugin components.
	...CitationGraphBridge,
	...CitationGraphPane,
	...CitationGraphNavigation,
	...CitationGraphReferenceImport,
	...CitationGraphCanvases,
	...CitationGraphLookupReport,
	...CitationGraphPDFActions,

	pluginID: "citation-graph@julianschelb.github.io",
	TAB_TYPE: "citationgraph",          // no "-" allowed: Zotero splits tab types on it
	PAGE: "resource://citationgraph/graph.html",
	STYLE_ID: "citation-graph-style",
	BUTTON_ID: "citation-graph-tb",
	PDF_BUTTON_ID: "citation-graph-tb-pdf",

	version: null,
	rootURI: null,
	_menuIDs: [],
	_menuKeys: [],
	_sections: new Map(),                 // live item-pane bodies and their native refresh callbacks
	_paneID: null,
	_previewPaneID: null,
	_libraryReaders: new Map(),
	_libraryPanes: new Map(),
	_canvasLists: new Map(),              // library view -> the list of canvases below its collection tree
	libraryColours: CitationGraphLibraryColours,
	nativeColours: CitationGraphNativeColours,
	boards: CitationGraphBoards,
	editors: CitationGraphEditors,
	_neighbourRequests: new WeakMap(),
	_prefPaneID: null,
	_lookupPreference: null,
	_notifierID: null,
	_tabs: new Map(),                   // tab ID -> { win, iframe, scope, key, pane, deck, details, message, sidenav, … }
	_opening: new Map(),                // scope key -> in-flight tab creation
	_windows: new Set(),
	_closingWindows: new WeakSet(),      // Zotero is closing their tabs, not the user
	_toolbarButtons: new Set(),
	_graphReturns: new Map(),            // destination library view -> button and original graph tab
	_shuttingDown: false,

	log(msg) {
		Zotero.debug(`Citation Graph: ${msg}`);
	},

	pref(name, fallback) {
		const value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	setPref(name, value) {
		Zotero.Prefs.set(`citationgraph.${name}`, value);
	},

	pdfs() {
		return CitationGraphPDFs;
	},

	resolver() {
		return CitationGraphResolver;
	},

	/** A string of locale/…/citation-graph.ftl, for text that is set from code. */
	string(id, args) {
		try {
			if (!this._l10n) this._l10n = new Localization(["citation-graph.ftl"], true);
			return this._l10n.formatValueSync(id, args) || id;
		}
		catch (e) {
			return id;
		}
	},

	// ------------------------------------------------------------------ lifecycle
	async startup({ version, rootURI }) {
		this.version = version;
		this.rootURI = rootURI;
		this._shuttingDown = false;
		this.extraction = new CitationGraphExtraction(this);
		Zotero.CitationGraph = this;                       // reachable from the settings pane
		// Zotero has no restore hook for a plugin's tab type and would stop restoring the remaining
		// tabs when it meets one, so our tabs are taken out of the saved session; restoreTabs() below
		// brings them back from our own list.
		Zotero.initializationPromise.then(() => !this._shuttingDown && this.scrubSessionState()).catch(e => Zotero.logError(e));
		const errors = [];
		const step = async (name, fn) => {
			try {
				await fn();
			}
			catch (e) {
				errors.push(`${name}: ${e && e.message ? e.message : e}`);
				Zotero.logError(e);
			}
		};
		await step("cache", () => CitationGraphResolver.load());
		await step("menus", () => this.registerMenus());
		await step("preview", () => this.registerSection(true));
		await step("section", () => this.registerSection());
		await step("preferences", () => this.registerPrefPane());
		await step("citation sources", () => this.watchCitationSources());
		await step("notifier", () => this.registerNotifier());
		await step("graph colour column", () => this.libraryColours.register(this.pluginID));
		// Rename the tabs of a renamed board and close those of a deleted one.
		CitationGraphBoards.onChange = () => this.boardsChanged().catch(e => Zotero.logError(e));
		// The Desks of earlier versions are found in the background, never during startup.
		Zotero.uiReadyPromise.then(() => !this._shuttingDown && CitationGraphBoards.scanLegacy()).catch(e => Zotero.logError(e));
		for (const win of Zotero.getMainWindows()) {
			this.onMainWindowLoad(win);
		}
		this.log(`started ${version}, ${CitationGraphResolver.size} cached items${errors.length ? `, errors: ${errors.join("; ")}` : ""}`);
		await this.writeStatus(errors);
		const scenario = String(this.pref("devScenario", ""));
		if (scenario || this.pref("selfTest", false)) {
			Zotero.uiReadyPromise.then(() => !this._shuttingDown && this.runDev(scenario)).catch(e => Zotero.logError(e));
		}
		else {
			Zotero.uiReadyPromise.then(() => !this._shuttingDown && this.restoreTabs()).catch(e => Zotero.logError(e));
		}
	},

	/**
	 * Developers only: runs a scenario of dev/ in a throwaway profile, either the end-to-end self-test
	 * (pref citationgraph.selfTest) or the file named by the pref citationgraph.devScenario.
	 * The released .xpi has no dev/ folder, so there this does nothing.
	 */
	async runDev(scenario) {
		const scope = { Zotero, Services, IOUtils, PathUtils, CitationGraph: this, CitationGraphResolver, CitationGraphModel, CitationGraphDesk };
		try {
			Services.scriptloader.loadSubScriptWithOptions(this.rootURI + "dev/runner.js", { target: scope, allowUnsafeURL: true });
		}
		catch (e) {
			this.log("the developer tools are not part of the released plugin: link a checkout (see README)");
			return;
		}
		await scope.CitationGraphDev.run(this, scenario || null);
	},

	/** <data dir>/citation-graph/status.json records startup registrations for support and smoke tests. */
	async writeStatus(errors) {
		try {
			const dir = CitationGraphResolver.dir;
			await IOUtils.makeDirectory(dir, { ignoreExisting: true });
			await IOUtils.writeJSON(PathUtils.join(dir, "status.json"), {
				version: this.version,
				zotero: Zotero.version,
				started: new Date().toISOString(),
				menus: this._menuIDs.length,
				menuIDs: [...this._menuIDs],
				menuKeys: [...this._menuKeys],
				section: this._paneID || null,
				preview: this._previewPaneID || null,
				preferencePane: this._prefPaneID || null,
				cachedItems: CitationGraphResolver.size,
				errors
			});
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	async shutdown() {
		this._shuttingDown = true;
		// Release each registration independently. Calls start synchronously
		// so final tab snapshots are captured before their browsers disappear.
		const pending = [];
		const release = operation => {
			try {
				pending.push(operation());
			}
			catch (error) {
				Zotero.logError(error);
			}
		};

		// Prevent new lookups and refreshes before closing any tabs.
		release(() => CitationGraphResolver.cancelLookups?.());
		release(() => this.extraction?.shutdown());
		release(() => this.closeLookupWindows?.());
		release(() => this.closeMenus());
		release(() => this.stopReading());
		for (const id of this._sourceObservers.splice(0)) release(() => Zotero.Prefs.unregisterObserver(id));
		release(() => this.pdfs().shutdown());
		clearTimeout(this._refreshTimer);
		if (this._notifierID) release(() => Zotero.Notifier.unregisterObserver(this._notifierID));
		this._notifierID = null;
		for (const [tabID, tab] of this._tabs) {
			release(() => tab.win.Zotero_Tabs.close(tabID));
			if (!tab.closed) release(() => this.finishTab(tab));
		}
		this._tabs.clear();

		this.unregisterControls(release);
		for (const win of this._windows) release(() => this.onMainWindowUnload(win));
		release(() => CitationGraphEditors.reset());
		release(() => this.libraryColours.unregister());
		CitationGraphBoards.onChange = null;
		delete Zotero.CitationGraph;

		// A disabled plugin can immediately start again in the same scope.
		// Drain all accepted writes, including cache updates still being prepared.
		release(() => CitationGraphReader.flush());
		release(() => CitationGraphDesk.flush());
		// The next start reads the list of boards from disk again.
		release(() => CitationGraphBoards.reset());
		release(() => CitationGraphResolver.flush?.());
		for (const result of await Promise.allSettled(pending)) {
			if (result.status === "rejected") Zotero.logError(result.reason);
		}
	},

	unregisterControls(release) {
		for (const menuID of this._menuIDs) release(() => Zotero.MenuManager.unregisterMenu(menuID));
		this._menuIDs = [];
		this._menuKeys = [];
		for (const id of [this._paneID, this._previewPaneID]) {
			if (id) release(() => Zotero.ItemPaneManager.unregisterSection(id));
		}
		this._previewPaneID = null;
		this._paneID = null;
		this._sections.clear();
		if (this._lookupPreference) release(() => Zotero.Prefs.unregisterObserver(this._lookupPreference));
		this._lookupPreference = null;
		if (this._prefPaneID) release(() => Zotero.PreferencePanes.unregister(this._prefPaneID));
		this._prefPaneID = null;
	},

	onMainWindowLoad(win) {
		if (this._shuttingDown || this._windows.has(win)) return;
		this._windows.add(win);
		const doc = win.document;
		try {
			win.addEventListener("pagehide", this);
			win.addEventListener("activate", this);
			this.nativeColours.watch(this, win);
			win.MozXULElement.insertFTLIfNeeded("citation-graph.ftl");
			// The look of everything we add to Zotero's own window: the tab's item pane, the section, the icons
			const link = doc.createElement("link");
			link.id = this.STYLE_ID;
			link.rel = "stylesheet";
			link.href = this.rootURI + "content/zotero.css";
			doc.documentElement.appendChild(link);
			if (this.extraction?.active.size) this.extraction.refresh();
			if (win.ZoteroPane && Array.isArray(win.ZoteroPane.libraryViews)) {
				for (const view of win.ZoteroPane.libraryViews) this.onLibraryViewLoad(win, view);
			}
			else {
				this.addToolbarButton(win);
				this.watchLibrary(win, win.ZoteroPane);
			}
			// Let Zotero continue restoring other tabs if a plugin tab survived session cleanup.
			const hooks = win.Zotero_Tabs?.tabHooks;
			if (hooks?.restoreState) {
				hooks.restoreState[this.TAB_TYPE] = async () => ({ itemID: null });
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** Zotero closes every tab of a window that unloads, on quit too. The list of open
	 * graphs keeps them, so the next session can bring them back. On quit this hook runs
	 * before the tabs close; when only the window closes, its pagehide comes first. */
	handleEvent(event) {
		const win = event.currentTarget;
		if (event.type === "pagehide" && event.target === win.document) this._closingWindows.add(win);
		// The page in front of the window that is used now takes the turn to edit its file.
		if (event.type === "activate" && event.target === win) CitationGraphEditors.changed(this, win);
	},

	onMainWindowUnload(win) {
		this._closingWindows.add(win);
		this.closeMenus(win);
		for (const [view, library] of this._libraryPanes) {
			if (library.win === win) this.stopWatchingLibrary(view);
		}
		for (const [view, { entry }] of this._graphReturns) {
			if (entry.win === win) this.clearGraphReturn(view);
		}
		for (const [tabID, tab] of [...this._tabs]) {
			if (tab.win === win) {
				this.finishTab(tab);
				this._tabs.delete(tabID);
			}
		}
		this.extraction?.detach(win);
		this._windows.delete(win);
		// Also runs when the plugin is disabled while the window stays open: take back what was added to it
		try {
			const doc = win.document;
			win.removeEventListener("pagehide", this);
			win.removeEventListener("activate", this);
			this.nativeColours.unwatch(win);
			const hooks = win.Zotero_Tabs?.tabHooks;
			if (hooks?.restoreState) delete hooks.restoreState[this.TAB_TYPE];
			for (const button of this._toolbarButtons) {
				if (button.ownerDocument === doc) {
					button.remove();
					this._toolbarButtons.delete(button);
				}
			}
			for (const selector of [`#${this.STYLE_ID}`, `#${this.BUTTON_ID}`, "link[href=\"citation-graph.ftl\"]"]) {
				const element = doc.querySelector(selector);
				if (element) element.remove();
			}
		}
		catch (e) {
			// window already gone
		}
	},

	/** A button in the toolbar above the item list: the view of the collection that is selected. */
	onLibraryViewLoad(win, libraryView) {
		if (this._shuttingDown || !libraryView || libraryView.loaded === false) return;
		this.addToolbarButton(win, libraryView);
		this.watchLibrary(win, libraryView);
	},

	onLibraryViewUnload(win, libraryView) {
		this.stopWatchingLibrary(libraryView);
		this.clearGraphReturn(libraryView);
		const toolbar = libraryView && libraryView.getElement("zotero-items-toolbar");
		for (const button of toolbar?.querySelectorAll(`.${this.BUTTON_ID}, .${this.PDF_BUTTON_ID}`) || []) {
			button.remove();
			this._toolbarButtons.delete(button);
		}
	},

	/** Two buttons above the item list: the panel with the graph and the canvas, and the PDF of the selected paper. */
	addToolbarButton(win, libraryView = null) {
		const doc = win.document;
		const toolbar = libraryView ? libraryView.getElement("zotero-items-toolbar") : doc.getElementById("zotero-items-toolbar");
		if (!toolbar || toolbar.querySelector(`.${this.BUTTON_ID}`)) return;
		const view = libraryView || win.ZoteroPane;
		const make = (name, l10n, action) => {
			const button = doc.createXULElement("toolbarbutton");
			button.id = libraryView ? `${name}-${libraryView.tabID}` : name;
			button.className = `zotero-tb-button ${name}`;
			button.setAttribute("tabindex", "0");
			button.setAttribute("aria-pressed", "false");
			button.setAttribute("data-l10n-id", l10n);
			button.addEventListener("command", () => this.runFetchCommand(action));
			this._toolbarButtons.add(button);
			return button;
		};
		const graph = make(this.BUTTON_ID, "citation-graph-toolbar-open", () => {
			const pane = this._libraryPanes.get(view);
			if (pane) return pane.toggle();
			return this.openGraphForSelection(win, libraryView);
		});
		const after = libraryView ? libraryView.getElement("zotero-tb-note-add") : doc.getElementById("zotero-tb-note-add");
		if (after && after.parentNode === toolbar) after.after(graph);
		else toolbar.appendChild(graph);
		// Without Zotero's reader for a side pane there is nothing to toggle.
		if (typeof Zotero.Reader?.openPreview !== "function") return;
		graph.after(make(this.PDF_BUTTON_ID, "citation-graph-toolbar-pdf", () => this._libraryReaders.get(view)?.toggle()));
	},

	scrubSessionState() {
		try {
			const state = Zotero.Session?.state;
			for (const win of state?.windows || []) {
				if (Array.isArray(win.tabs)) {
					win.tabs = win.tabs.filter(tab => !(tab.type || "").startsWith(this.TAB_TYPE));
				}
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** The scopes of the tabs that are open, so that the next session can bring them back. */
	rememberTabs() {
		if (this._shuttingDown) return;
		// A canvas tab is listed on its own, so that a previous version restores only the graphs.
		this.rememberCanvases();
		const scopes = [...this._tabs.values()].filter(tab => !tab.board).map(tab => tab.scope);
		const selectionDesks = scopes.filter(scope => scope.type === "items")
			.map(scope => [JSON.stringify(scope), CitationGraphModel.scopeKey(scope)]);
		// Keep openTabs readable by the previous version, which compares entire
		// scopes when deciding whether to reuse an existing tab.
		this.setPref("selectionDesks", JSON.stringify(selectionDesks));
		this.setPref("openTabs", JSON.stringify(scopes));
	},

	async restoreTabs() {
		let scopes = [], selectionDesks = new Map();
		try {
			scopes = JSON.parse(String(this.pref("openTabs", "[]")));
			selectionDesks = new Map(JSON.parse(String(this.pref("selectionDesks", "[]"))));
		}
		catch (error) {
			this.log("Ignored invalid tab preferences");
		}
		// The first session after an earlier version finds that version's Desks.
		const first = this.firstCanvasSession();
		const canvases = this.savedCanvases();
		if (first) await CitationGraphBoards.scanLegacy();
		for (const scope of Array.isArray(scopes) ? scopes.filter(Boolean) : []) {
			try {
				CitationGraphModel.restoreSelection(scope, selectionDesks.get(JSON.stringify(scope)));
				// A tab that was left on its Desk comes back as the canvas of that board.
				const board = first ? await CitationGraphBoards.leftOnDesk(CitationGraphModel.scopeKey(scope)) : null;
				// Nothing opens without a window, which Zotero can lack on macOS, or
				// during shutdown. Keep the list for a session that can show the graphs.
				const opened = board ? await this.openCanvas(board, { select: false }) : await this.openGraph(scope, { select: false });
				if (!opened) return;
			}
			catch (e) {
				this.log(`a tab of the last session could not be restored: ${e.message || e}`);   // e.g. the collection is gone
			}
		}
		await this.restoreCanvases(canvases);
		this.rememberTabs();
	},

	// ------------------------------------------------------------------ registration
	registerMenus() {
		const icon = this.rootURI + "content/icons/glyph16.svg";
		const add = (options) => {
			const id = Zotero.MenuManager.registerMenu(options);
			if (id) {
				this._menuIDs.push(id);
				this._menuKeys.push(options.menuID);
			}
			else this.log(`menu ${options.menuID} was rejected`);
		};
		// "… Selected Items" needs a selection that leads to a regular item. Outside the library tab
		// Zotero passes the tab's item instead: an attachment in the reader, nothing in a graph tab.
		const needsItems = (ev, ctx) => ctx.setEnabled(CitationGraphModel.topLevel(ctx.items).length > 0);
		const needsPaper = (ev, ctx) => ctx.setEnabled(ctx.items?.length === 1 && CitationGraphModel.topLevel(ctx.items).length === 1);
		add({
			menuID: "citation-graph-tools",
			pluginID: this.pluginID,
			target: "main/menubar/tools",
			menus: [{
				menuType: "submenu",
				l10nID: "citation-graph-tools-submenu",
				icon,
				menus: [
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-selection", onCommand: (ev) => this.runFetchCommand(() => this.openGraphForSelection(ev.target.ownerDocument.defaultView)) },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-items", onShowing: needsItems, onCommand: (ev, ctx) => this.runFetchCommand(() => this.openGraph(this.scopeForItems(ctx.items), { win: ev.target.ownerDocument.defaultView })) },
					{ menuType: "separator" },
					...this.citationMenu("menu-selection"),
					...this.citationMenu("menu-items"),
					this.extractionMenu(),
					{
						menuType: "menuitem", l10nID: "citation-graph-menu-stop-reading",
						onShowing: (ev, ctx) => ctx.setEnabled(this._pdfReads.size > 0),
						onCommand: () => this.stopReading()
					},
					{ menuType: "separator" },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-clear-cache", onCommand: () => this.runFetchCommand(() => this.clearCache()) },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-preferences", onCommand: () => this.openPreferences() }
				]
			}]
		});
		add({
			menuID: "citation-graph-collection",
			pluginID: this.pluginID,
			target: "main/library/collection",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-collection-open", icon, onCommand: (ev, ctx) => this.runFetchCommand(() => this.openGraph(this.collectionMenuScope(ctx), { win: ev.target.ownerDocument.defaultView })) },
				...this.citationMenu("collection", icon)
			]
		});
		add({
			menuID: "citation-graph-item",
			pluginID: this.pluginID,
			target: "main/library/item",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-item-focus", icon, onShowing: needsPaper, onCommand: (ev, ctx) => this.runFetchCommand(() => this.openGraphForItem(ctx.items[0], ev.target.ownerDocument.defaultView)) },
				{ menuType: "menuitem", l10nID: "citation-graph-item-open", icon, onShowing: needsItems, onCommand: (ev, ctx) => this.runFetchCommand(() => this.openGraph(this.scopeForItems(ctx.items), { win: ev.target.ownerDocument.defaultView })) },
				...this.citationMenu("item", icon),
				{ menuType: "menuitem", l10nID: "citation-graph-item-canvas", icon: this.rootURI + "content/icons/canvas16.svg", onShowing: needsItems, onCommand: (ev, ctx) => this.runFetchCommand(() => this.chooseBoardFor(ctx.items, ev.target.ownerDocument.defaultView)) }
			]
		});
	},

	watchLibrary(win, view) {
		if (!view || this._libraryPanes.has(view)) return;
		const tree = view === win.ZoteroPane
			? win.document.getElementById("zotero-items-tree")
			: view.getElement("zotero-items-tree");
		if (!tree) return;

		this._canvasLists.set(view, new CitationGraphCanvasList(this, win, view));
		// The native list and both optional neighbours belong to one library tab.
		const layout = new CitationGraphLibraryLayout(win, tree);
		const pane = new CitationGraphLibraryPane(this, win, view, tree, layout);
		this._libraryPanes.set(view, pane);
		if (Zotero.Reader?.openPreview) {
			this._libraryReaders.set(view, new CitationGraphLibraryReader(this, win, view, tree, layout));
		}
	},

	stopWatchingLibrary(view) {
		this._canvasLists.get(view)?.destroy();
		this._canvasLists.delete(view);
		this._libraryPanes.get(view)?.close();
		this._libraryPanes.delete(view);
		this._libraryReaders.get(view)?.destroy();
		this._libraryReaders.delete(view);
	},

	registerSection(preview = false) {
		const name = preview ? "citation-graph-preview" : "citation-graph-section";
		const icon = (size, dark = "") => this.rootURI + "content/icons/" + (preview ? "preview" : "section" + size + dark) + ".svg";
		const id = Zotero.ItemPaneManager.registerSection({
			paneID: preview ? "citation-graph-preview" : "citation-graph",
			pluginID: this.pluginID,
			header: { l10nID: name + "-header", icon: icon(16), darkIcon: icon(16, "-dark") },
			sidenav: { l10nID: name + "-sidenav", icon: icon(20), darkIcon: icon(20, "-dark") },
			sectionButtons: preview ? [] : this.citationSectionButtons(),
			onInit: ({ body, refresh }) => {
				this._sections.set(body, refresh);
			},
			onDestroy: ({ body }) => {
				body._cgToken = (body._cgToken || 0) + 1;
				body._cgItemID = body._cgAskedID = null;
				body._cgSection = null;
				body.replaceChildren();
				this._sections.delete(body);
			},
			onItemChange: ({ body, item, setEnabled, setSectionSummary }) => {
				const regular = !!item && item.isRegularItem();
				if (body && body._cgItemID !== item?.id) {
					body._cgItemID = item?.id;
					body._cgSection = null;
					body._cgToken = (body._cgToken || 0) + 1;
					body.replaceChildren();
					// Zotero asks for a paper once, and only while the section is in view. After
					// another paper passed out of view, it does not ask again for the one before.
					if (regular && body._cgAskedID === item.id) {
						this.renderSection(body, item, setSectionSummary, preview).catch(error => Zotero.logError(error));
					}
				}
				setEnabled(regular);
			},
			onRender: ({ body, setSectionButtonStatus }) => {
				body.classList.add(name);
				if (!preview && setSectionButtonStatus) {
					const { pdf, catalogue } = this.citationSources();
					setSectionButtonStatus("cg-read", { hidden: !pdf });
					setSectionButtonStatus("cg-fetch", { hidden: !catalogue });
				}
			},
			onAsyncRender: async ({ body, item, setSectionSummary }) => {
				body._cgAskedID = item?.id;
				if (item && item.isRegularItem()) await this.renderSection(body, item, setSectionSummary, preview);
			}
		});
		if (preview) this._previewPaneID = id;
		else this._paneID = id;
		if (!id) throw new Error(name + " was rejected");
	},

	async registerPrefPane() {
		// A user can change Settings without closing any of their graph tabs.
		this._lookupPreference = Zotero.Prefs?.registerObserver?.("citationgraph.useSemanticScholar", () => {
			const enabled = this.pref("useSemanticScholar", true);
			this.extraction?.settingsChanged();
			const panels = [...this._libraryPanes.values()].flatMap(pane => [pane.entry, pane.canvas]);
			for (const entry of [...this._tabs.values(), ...panels]) {
				if (entry?.iframe?._cgReady && !entry.closed) this.post(entry.iframe, { cg: "lookupServices", enabled });
			}
		});
		this._prefPaneID = await Zotero.PreferencePanes.register({
			pluginID: this.pluginID,
			src: this.rootURI + "content/preferences.xhtml",
			scripts: [this.rootURI + "content/preferences.js"],
			image: this.rootURI + "content/icons/section20.svg",
			label: "Citation Graph"
		});
	},

	/** The pane's reader is about to tell Zotero that this PDF was read. Zotero then
	 * saves the attachment, and no graph changes for that. */
	attachmentRead(attachment) {
		this._changes?.rememberAttachment(attachment);
	},

	registerNotifier() {
		const observer = this._changes = new CitationGraphLibraryChanges(this);
		const changes = ["item", "collection-item", "item-tag", "collection", "tab"];
		this._notifierID = Zotero.Notifier.registerObserver(observer, changes, "citationgraph");
	},

	openPreferences() {
		Zotero.Utilities.Internal.openPreferences(this._prefPaneID, {});
	},

	// ------------------------------------------------------------------ scopes
	collectionMenuScope(context) {
		// Zotero 8 and 9 pass a single row. On newer hosts reading that
		// property for a multi-selection throws. A missing row must never
		// broaden a lookup to the whole personal library.
		const rows = context.collectionTreeRows ?? [context.collectionTreeRow];
		return rows[0]?.ref ? this.scopeForRows(rows) : null;
	},

	scopeForRows(rows) {
		const row = rows && rows[0];
		if (row && row.isCollection && row.isCollection()) {
			return { type: "collection", id: row.ref.id };
		}
		const libraryID = row && row.ref ? row.ref.libraryID : Zotero.Libraries.userLibraryID;
		return { type: "library", libraryID };
	},

	scopeForItems(items) {
		items = CitationGraphModel.topLevel(items);
		if (!items.length) return null;
		return { type: "items", libraryID: items[0].libraryID, itemIDs: items.map(it => it.id).sort((a, b) => a - b) };
	},

	scopeForSelection(win = null, libraryView = null) {
		if (libraryView && typeof libraryView.getCollectionTreeRows === "function") {
			const rows = libraryView.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		const pane = (win && win.ZoteroPane) || Zotero.getActiveZoteroPane();
		if (!pane) return null;
		if (typeof pane.getCollectionTreeRows === "function") {
			const rows = pane.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		const collection = pane.getSelectedCollection();
		if (collection) return { type: "collection", id: collection.id };
		return { type: "library", libraryID: pane.getSelectedLibraryID() };
	},

	topLevel(items) {
		return CitationGraphModel.topLevel(items);
	},

	// ------------------------------------------------------------------ fetching
	// Zotero's menus and buttons do not consume rejected promises. A lookup reports its failures
	// in the progress window. Log what a command throws without one: a missing scope before a
	// lookup starts, a graph tab that could not be built.
	async runFetchCommand(action) {
		try {
			return await action();
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	async collectForLookup(scope, entry = null, { local = false } = {}) {
		const resolver = CitationGraphResolver;
		const epoch = resolver._lookupEpoch;
		// An import may have enlarged the scope before the tab has refreshed.
		// Only the explicit Zotero menu command can look up the whole scope.
		const visible = entry?.itemIDs;
		if (entry && (entry.limited || !visible)) throw new Error("Open a graph before looking up citations.");
		// PDF reading loads the required fields in batches. Collecting every
		// attachment and grouping the scope here would delay its first progress update.
		const requested = visible ? new Set(Array.from(visible, Number)) : null;
		const items = local || visible ? await CitationGraphModel.scopeItems(scope, requested) : null;
		const data = local ? { items } : await CitationGraphModel.collect(scope, items);
		// Switching to PDFs only cancels catalogue requests, not local work.
		if (!local) resolver.checkLookup(epoch);
		if (this._shuttingDown || entry?.closed) throw new Error("The view has closed.");
		if (entry && (entry.limited || data.items.some(item => !entry.itemIDs.has(String(item.id))))) {
			throw new Error("The graph changed. Start the lookup again.");
		}
		return data;
	},

	async fetchScope(scope, win = null, options = {}) {
		if (!scope) return undefined;
		const { items } = await this.collectForLookup(scope);
		return this.fetchItems(items, { win, ...options });
	},

	async clearCache() {
		const win = Zotero.getMainWindow();
		const ok = Services.prompt.confirm(win, "Citation Graph", this.string("citation-graph-clear-confirm", { count: CitationGraphResolver.size }));
		if (ok) await this.deleteCitationData();
	},

	// The Tools command confirms in Zotero. Settings confirms in its own pane.
	async deleteCitationData() {
		try {
			this.stopReading();
			// A failure of one store must not prevent clearing the others.
			const stores = [() => CitationGraphResolver.clear(), () => this.pdfs().clear(), () => CitationGraphDesk.clearThumbs()];
			const results = await Promise.allSettled(stores.map(async clear => clear()));
			const failed = results.find(result => result.status === "rejected");
			if (failed) throw failed.reason;
		}
		finally {
			// Even a failed clear cancels in-flight lookups and invalidates their menus.
			this.refreshViews();
		}
	},

	// ------------------------------------------------------------------ the tab
	async openGraphForSelection(win = null, libraryView = null) {
		return this.openGraph(this.scopeForSelection(win, libraryView), { win });
	},

	/** Open a citation without changing the source tab's selection. */
	async openPaperInNewTab(paper, win = null) {
		if (!paper?.isRegularItem() || paper.deleted) return;
		win = win?.Zotero_Tabs ? win : Zotero.getMainWindow();
		if (!win || win.closed || this._shuttingDown) return;

		// Loading attachments can yield to tab closure or deletion of the item.
		const attachment = await this.findReadableAttachment(paper);
		if (paper.deleted || win.closed || this._shuttingDown) return;
		if (attachment && !attachment.deleted) {
			return Zotero.Reader.open(attachment.id, null, { window: win, allowDuplicate: true });
		}
		return this.openPaperDetails(paper, win);
	},

	async findReadableAttachment(paper) {
		// A missing primary PDF can have a readable alternative. Keep Zotero's
		// ordering, which also includes EPUBs and saved web snapshots.
		await Zotero.Items.loadDataTypes([paper], ["childItems", "itemData"]);
		for (const file of await paper.getBestAttachments()) {
			if (file.attachmentReaderType && await file.fileExists() && !file.deleted) return file;
		}
		return null;
	},

	async openPaperDetails(paper, win) {
		if (win.Zotero_Tabs.addLibraryTab) {
			// Zotero 11 can restore the item in the requested library tab in one step.
			return win.Zotero_Tabs.addLibraryTab({
				select: true,
				state: { collections: ["L" + paper.libraryID], items: [paper.id] }
			});
		}

		// Earlier versions have one library tab. Show the paper in a separate
		// graph without changing the pane preference for other tabs.
		const tabID = await this.openGraph(this.scopeForItems([paper]), { win, focus: String(paper.id) });
		const tab = this._tabs.get(tabID);
		if (tab?.pane.collapsed) {
			tab.pane.collapsed = false;
			tab.splitter.setAttribute("state", "");
		}
		return tabID;
	},

	async openGraphForItem(item, win = null) {
		const [paper] = CitationGraphModel.topLevel([item]);
		if (!paper) return null;
		win = win?.Zotero_Tabs ? win : null;
		const focus = String(paper.id);

		// Prefer a graph already showing this paper in the originating window.
		const existing = this.findPaperTab(focus, win);
		if (existing) return this.openGraph(existing.scope, { focus, win: existing.win });
		return this.openGraph(this.scopeForPaper(paper, win), { focus, win });
	},

	findPaperTab(paperID, win) {
		// In an item pane, stay in the active graph. In a library view, try
		// the graph the user just left before searching other tabs.
		const destination = win?.ZoteroPane?.libraryView || win;
		const origin = this._graphReturns.get(destination)?.entry;
		const active = this._tabs.get(win?.Zotero_Tabs.selectedID);
		// Only a graph counts. A canvas that shows the paper is no graph of it.
		const existing = [active, origin, ...this._tabs.values()].find(entry =>
			entry?.itemIDs?.has(paperID) && !entry.board && !entry.closed && (!win || entry.win === win)
		);
		if (existing && existing === origin) this.clearGraphReturn(destination);
		return existing;
	},

	scopeForPaper(paper, win) {
		const collections = paper.getCollections();
		const row = win?.ZoteroPane?.getCollectionTreeRows?.()?.[0];
		const current = row?.isCollection?.() ? row.ref.id : null;
		const id = collections.includes(current) ? current : collections[0];
		return id ? { type: "collection", id } : { type: "library", libraryID: paper.libraryID };
	},

	/** Expand every direct link in the library, including papers outside the
	 * selected collection and neighbours omitted from the small preview. */
	async openLocalGraph(item, win = null) {
		const [paper] = CitationGraphModel.topLevel([item]);
		if (!paper || this._shuttingDown) return null;
		const { cites, citedBy } = await CitationGraphModel.neighbours(paper);
		if (paper.deleted || win?.closed) return null;
		const local = [...cites, ...citedBy].filter(other => other.libraryID === paper.libraryID);
		const scope = this.scopeForItems([paper, ...local]);
		return this.openGraph(scope, { win: win?.Zotero_Tabs ? win : null, graphOnly: true, focus: String(paper.id) });
	},

	/**
	 * Shows the view of a scope: the tab that exists for it, or a new one.
	 * @param {object} scope
	 * @param {Object} [options]
	 * @param {boolean} [options.select] - bring the tab to the front (default true)
	 * @param {string} [options.focus] - an item to select and centre in the view
	 * @param {boolean} [options.detail] - open a deliberate subset directly
	 * @param {object} [options.handoff] - native results, active view and selection from the library
	 * @param {boolean} [options.graphOnly] - expand a sidebar preview in Graph
	 */
	async openGraph(scope, { select = true, focus = null, win = null, detail = false, graphOnly = false, handoff = null } = {}) {
		if (!scope || this._shuttingDown) {
			return null;
		}
		const key = JSON.stringify(scope);
		// A second request waits for the first tab to finish opening, then reuses it.
		if (this._opening.has(key)) {
			await this._opening.get(key);
			return this.openGraph(scope, { select, focus, win, detail, graphOnly, handoff });
		}
		for (const [tabID, open] of this._tabs) {
			if (open.key !== key || (win && open.win !== win)) {
				continue;
			}
			this.revisitTab(tabID, open, { select, focus, detail, graphOnly, handoff });
			return tabID;
		}
		const opening = this.createGraphTab(scope, key, { select, focus, win, detail, graphOnly, handoff });
		this._opening.set(key, opening);
		try {
			return await opening;
		}
		finally {
			this._opening.delete(key);
		}
	},

	// Expanding a library pane carries the native search results into a full tab.
	// Opening that collection directly again removes the restriction.
	applyLibraryResults(entry, handoff) {
		const previous = entry.resultIDs;
		const next = handoff?.resultIDs;
		const changed = previous?.size !== next?.size || (next && [...next].some(id => !previous.has(id)));
		if (changed) entry.overviewIndex = null;
		entry.resultIDs = next;
		entry.groupOrder = handoff?.groupOrder;
		entry.initialView = handoff?.initialView;
		entry.initialSelection = handoff?.initialSelection;
		if (handoff) {
			entry.selected = handoff.initialSelection.slice();
			entry.detail = true;
			entry.graphOnly = false;
			entry.focus = null;
		}
		return !!changed;
	},

	/** Sends an open tab where a new one would start. A page that is still loading
	 * would miss a message, so its first request for settings carries the destination. */
	revisitTab(tabID, open, { select, focus, detail, graphOnly, handoff }) {
		const listening = open.iframe._cgReady;
		if (select) {
			open.win.Zotero_Tabs.select(tabID);
			open.win.focus();
		}
		const changed = this.applyLibraryResults(open, handoff);
		if (handoff) {
			if (listening) this.post(open.iframe, {
				cg: "libraryView", view: handoff.initialView, ids: handoff.initialSelection, refresh: changed
			});
			return;
		}
		if (listening && changed) this.post(open.iframe, { cg: "refresh" });
		if (graphOnly) {
			if (listening) this.post(open.iframe, { cg: "expandGraph", focus });
			else {
				open.graphOnly = true;
				open.focus = focus;
			}
		}
		else if (focus) {
			if (listening) this.post(open.iframe, { cg: "select", ids: [focus], centre: true });
			else {
				open.focus = focus;
				open.detail = true;
			}
		}
		else if (detail && !open.detail) {
			open.detail = true;
			this.post(open.iframe, { cg: "refresh" });
		}
	},

	async createGraphTab(scope, key, { select, focus, win = null, detail, graphOnly, handoff, board = null }) {
		win = win || Zotero.getMainWindow();
		const name = board ? board.name : await CitationGraphModel.scopeName(scope);
		if (this._shuttingDown || !win || win.closed) return null;
		const tab = win.Zotero_Tabs.add({
			type: this.TAB_TYPE,
			title: name,
			// content/zotero.css gives these "item types" our icons. A canvas has its own.
			data: { icon: board ? "citation-graph-canvas" : "citation-graph" },
			select,
			onClose: () => {
				const closed = this._tabs.get(tab.id);
				for (const [view, { entry }] of this._graphReturns) {
					if (entry === closed) this.clearGraphReturn(view);
				}
				if (closed) this.finishTab(closed);
				this._tabs.delete(tab.id);
				if (!this._closingWindows.has(win)) this.rememberTabs();
			}
		});
		const entry = this.buildTab(win, tab, scope);
		entry.key = key;
		if (board) Object.assign(entry, this.canvasFields({ ...board }));
		entry.title = name;
		entry.focus = focus;
		entry.graphOnly = graphOnly;
		if (handoff) this.applyLibraryResults(entry, handoff);
		// Explicit destinations should open directly even when reusing an existing tab.
		if (detail || (focus && !graphOnly)) entry.detail = true;
		this._tabs.set(tab.id, entry);
		const host = this.makeHost(tab.id, entry);
		this.attachHost(entry.iframe, host, entry.session);
		// Zotero can announce a selected tab before it has returned its ID.
		if (select) CitationGraphEditors.changed(this, win);
		this.rememberTabs();
		return tab.id;
	},

	finishTab(entry) {
		if (entry.closed) return;
		entry.closed = true;
		entry.selectionToken++;
		entry.overviewIndex = null;

		// A reader or window may already be detached. Capture edits before
		// touching any host resource whose cleanup could throw.
		try {
			const page = entry.iframe.contentWindow;
			if (page) page.dispatchEvent(new page.Event("citation-graph-flush"));
		}
		catch (error) {
			Zotero.logError(error);
		}
		CitationGraphEditors.left(entry);
		try {
			entry.reader?.destroy();
		}
		catch (error) {
			Zotero.logError(error);
		}
		entry.reader = null;
		entry.stopPreviewWatch?.();
		entry.win.removeEventListener("resize", entry.onResize);
		this.releaseItemPane(entry.details);
	},

	frames(libraries = null) {
		const frames = [];
		for (const entry of this._tabs.values()) {
			if (libraries && entry.libraryID && !libraries.has(entry.libraryID)) continue;
			if (!entry.closed && entry.iframe?.contentWindow) frames.push(entry.iframe);
		}
		return frames;
	},

	/** User actions refresh all views. Library notifications can narrow the work. */
	refreshViews(except = null, libraries = null) {
		if (this._shuttingDown) return;
		this.refreshCitationSections(libraries);
		for (const pane of this._libraryPanes.values()) pane.refreshLibrary(except, libraries);
		for (const frame of this.frames(libraries)) {
			if (frame !== except && frame._cgHost) this.post(frame, { cg: "refresh" });
		}
	},

	refreshCitationSections(libraries) {
		this._neighbourRequests = new WeakMap();
		this.refreshItemSections(libraries);
	},

	refreshItemSections(libraries) {
		for (const [body, refresh] of this._sections) {
			if (!body.isConnected) continue;
			const libraryID = body._cgSection?.item?.libraryID;
			if (libraries && libraryID && !libraries.has(libraryID)) continue;
			body._cgToken = (body._cgToken || 0) + 1;
			try {
				refresh();
			}
			catch (error) {
				Zotero.logError(error);
			}
		}
	},

	/** Opens a link of an item in the system browser. The URL is library data, so only web links are let through. */
	openURL(url) {
		if (!/^https?:\/\//i.test(String(url))) throw new Error("not a web link");
		Zotero.launchURL(String(url));
	},

	async openPDF(itemID, pageIndex = null, win = null) {
		const attachment = await CitationGraphDesk.attachment(itemID);
		if (!attachment) return false;
		const location = Number.isInteger(pageIndex) && pageIndex >= 0 ? { pageIndex } : null;
		await Zotero.Reader.open(attachment.id, location, { window: win });
		return true;
	},

	// ------------------------------------------------------------------ the item-pane section
	/** Reuse the expanded reference list when Zotero refreshes the same item. */
	async renderSection(body, item, setSectionSummary, preview = false) {
		body._cgItemID = item.id;
		const token = (body._cgToken = (body._cgToken || 0) + 1);
		// Both sections can enter the viewport in the same render pass.
		const requests = this._neighbourRequests;
		if (!requests.has(item)) {
			requests.set(item, CitationGraphModel.neighbours(item).finally(() => requests.delete(item)));
		}
		const info = await requests.get(item);
		if (token !== body._cgToken || this._shuttingDown || item.deleted) return;
		if (body._cgSection?.item !== item || body._cgSection.epoch !== CitationGraphResolver._lookupEpoch) {
			const Renderer = preview ? CitationGraphPreview : CitationGraphSection;
			body._cgSection = new Renderer(this, body, item);
		}
		body._cgSection.render(info);
		if (preview) return;
		setSectionSummary(info.resolved || info.cites.length || info.citedBy.length ? this.string("citation-graph-section-summary", {
			cites: info.cites.length, citedBy: info.citedBy.length
		}) : "");
	},

	/** The graph tab an element of the main window sits in, if any. */
	tabOf(element) {
		const pane = element.closest && element.closest(".citation-graph-pane");
		if (!pane) return null;
		return [...this._tabs.values()].find(t => t.pane === pane) || null;
	}
};
