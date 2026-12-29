/* Citation Graph plugin.
 *
 * Registers the menus, the toolbar button, the item-pane section and the settings pane, and opens
 * the view of a collection in a Zotero tab: the canvas is a page in a content <browser>, the pane
 * beside it is Zotero's own item pane showing the paper selected on the canvas. The page talks to
 * the plugin through a small "host" API (see makeHost).
 */

/* global Zotero, Services, Components, IOUtils, PathUtils, ChromeUtils, Localization, CitationGraphResolver, CitationGraphModel, CitationGraphDesk, CitationGraphSection, CitationGraphPreview, CitationGraphCollectionPreview, CitationGraphReader, CitationGraphLibraryReader */

"use strict";

var CitationGraph = {
	pluginID: "citation-graph@julianschelb.github.io",
	TAB_TYPE: "citationgraph",          // no "-" allowed: Zotero splits tab types on it
	PAGE: "resource://citationgraph/graph.html",
	STYLE_ID: "citation-graph-style",
	BUTTON_ID: "citation-graph-tb",

	id: null,
	version: null,
	rootURI: null,
	_menuIDs: [],
	_sections: new Map(),                 // live item-pane bodies and their native refresh callbacks
	_paneID: null,
	_previewPaneID: null,
	_collectionPreviews: new Map(),
	_libraryReaders: new Map(),
	_neighbourRequests: new WeakMap(),
	_prefPaneID: null,
	_notifierID: null,
	_tabs: new Map(),                   // tab ID -> { win, iframe, scope, key, pane, deck, details, message, sidenav, … }
	_opening: new Map(),                // scope key -> in-flight tab creation
	_windows: new Set(),
	_toolbarButtons: new Set(),
	_graphReturns: new Map(),            // destination library view -> button and original graph tab
	_shuttingDown: false,

	log(msg) {
		Zotero.debug(`Citation Graph: ${msg}`);
	},

	pref(name, fallback) {
		let value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	setPref(name, value) {
		Zotero.Prefs.set(`citationgraph.${name}`, value);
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
	async startup({ id, version, rootURI }) {
		this.id = id;
		this.version = version;
		this.rootURI = rootURI;
		this._shuttingDown = false;
		Zotero.CitationGraph = this;                       // reachable from the settings pane
		// Zotero has no restore hook for a plugin's tab type and would stop restoring the remaining
		// tabs when it meets one, so our tabs are taken out of the saved session; restoreTabs() below
		// brings them back from our own list.
		Zotero.initializationPromise.then(() => this.scrubSessionState()).catch(e => Zotero.logError(e));
		let errors = [];
		let step = async (name, fn) => {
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
		await step("notifier", () => this.registerNotifier());
		for (let win of Zotero.getMainWindows()) {
			this.onMainWindowLoad(win);
		}
		this.log(`started ${version}, ${CitationGraphResolver.size} cached items${errors.length ? `, errors: ${errors.join("; ")}` : ""}`);
		await this.writeStatus(errors);
		let scenario = String(this.pref("devScenario", ""));
		if (scenario || this.pref("selfTest", false)) {
			Zotero.uiReadyPromise.then(() => this.runDev(scenario)).catch(e => Zotero.logError(e));
		}
		else {
			Zotero.uiReadyPromise.then(() => this.restoreTabs()).catch(e => Zotero.logError(e));
		}
	},

	/**
	 * Developers only: runs a scenario of dev/ in a throwaway profile, either the end-to-end self-test
	 * (pref citationgraph.selfTest) or the file named by the pref citationgraph.devScenario.
	 * The released .xpi has no dev/ folder, so there this does nothing.
	 */
	async runDev(scenario) {
		let scope = { Zotero, Services, IOUtils, PathUtils, CitationGraph: this, CitationGraphResolver, CitationGraphModel, CitationGraphDesk };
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
			let dir = CitationGraphResolver.dir;
			await IOUtils.makeDirectory(dir, { ignoreExisting: true });
			await IOUtils.writeJSON(PathUtils.join(dir, "status.json"), {
				version: this.version,
				zotero: Zotero.version,
				started: new Date().toISOString(),
				menus: this._menuIDs.length,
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
		CitationGraphResolver.cancelLookups?.();
		this._shuttingDown = true;                         // closing the tabs below must not forget them
		for (let [tabID, tab] of this._tabs) {
			try {
				tab.win.Zotero_Tabs.close(tabID);
			}
			catch (e) {
				// window already gone
			}
			if (!tab.closed) this.finishTab(tab);
		}
		this._tabs.clear();
		clearTimeout(this._refreshTimer);
		if (this._notifierID) Zotero.Notifier.unregisterObserver(this._notifierID);
		this._notifierID = null;
		for (let menuID of this._menuIDs) Zotero.MenuManager.unregisterMenu(menuID);
		this._menuIDs = [];
		if (this._paneID) Zotero.ItemPaneManager.unregisterSection(this._paneID);
		if (this._previewPaneID) Zotero.ItemPaneManager.unregisterSection(this._previewPaneID);
		this._previewPaneID = null;
		this._paneID = null;
		this._sections.clear();
		if (this._prefPaneID) Zotero.PreferencePanes.unregister(this._prefPaneID);
		this._prefPaneID = null;
		for (let win of this._windows) this.onMainWindowUnload(win);
		delete Zotero.CitationGraph;
		await CitationGraphReader.flush();
		await CitationGraphDesk.flush();
	},

	onMainWindowLoad(win) {
		if (this._windows.has(win)) return;
		this._windows.add(win);
		let doc = win.document;
		try {
			win.MozXULElement.insertFTLIfNeeded("citation-graph.ftl");
			// The look of everything we add to Zotero's own window: the tab's item pane, the section, the icons
			let link = doc.createElement("link");
			link.id = this.STYLE_ID;
			link.rel = "stylesheet";
			link.href = this.rootURI + "content/zotero.css";
			doc.documentElement.appendChild(link);
			if (win.ZoteroPane && Array.isArray(win.ZoteroPane.libraryViews)) {
				for (let view of win.ZoteroPane.libraryViews) this.onLibraryViewLoad(win, view);
			}
			else {
				this.addToolbarButton(win);
				this.watchCollection(win, win.ZoteroPane);
				this.watchLibrary(win, win.ZoteroPane);
			}
			// Belt and braces for the session-restore problem described in startup()
			let hooks = win.Zotero_Tabs && win.Zotero_Tabs.tabHooks;
			if (hooks && hooks.restoreState) {
				hooks.restoreState[this.TAB_TYPE] = async () => ({ itemID: null });
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	onMainWindowUnload(win) {
		for (const [view, library] of this._libraryReaders) {
			if (library.win === win) this.stopWatchingLibrary(view);
		}
		for (const [view, preview] of this._collectionPreviews) {
			if (preview.win === win) this.stopWatchingCollection(view);
		}
		for (let [view, { entry }] of this._graphReturns) {
			if (entry.win === win) this.clearGraphReturn(view);
		}
		for (let [tabID, tab] of [...this._tabs]) {
			if (tab.win === win) {
				this.finishTab(tab);
				this._tabs.delete(tabID);
			}
		}
		this._windows.delete(win);
		// Also runs when the plugin is disabled while the window stays open: take back what was added to it
		try {
			let doc = win.document;
			let hooks = win.Zotero_Tabs && win.Zotero_Tabs.tabHooks;
			if (hooks && hooks.restoreState) delete hooks.restoreState[this.TAB_TYPE];
			for (let button of this._toolbarButtons) {
				if (button.ownerDocument === doc) {
					button.remove();
					this._toolbarButtons.delete(button);
				}
			}
			for (let selector of [`#${this.STYLE_ID}`, `#${this.BUTTON_ID}`, "link[href=\"citation-graph.ftl\"]"]) {
				let element = doc.querySelector(selector);
				if (element) element.remove();
			}
		}
		catch (e) {
			// window already gone
		}
	},

	/** A button in the toolbar above the item list: the view of the collection that is selected. */
	onLibraryViewLoad(win, libraryView) {
		if (!libraryView || libraryView.loaded === false) return;
		this.addToolbarButton(win, libraryView);
		this.watchCollection(win, libraryView);
		this.watchLibrary(win, libraryView);
	},

	onLibraryViewUnload(win, libraryView) {
		this.stopWatchingLibrary(libraryView);
		this.stopWatchingCollection(libraryView);
		this.clearGraphReturn(libraryView);
		let toolbar = libraryView && libraryView.getElement("zotero-items-toolbar");
		let button = toolbar && toolbar.querySelector(`.${this.BUTTON_ID}`);
		if (button) {
			button.remove();
			this._toolbarButtons.delete(button);
		}
	},

	addToolbarButton(win, libraryView = null) {
		let doc = win.document;
		let toolbar = libraryView ? libraryView.getElement("zotero-items-toolbar") : doc.getElementById("zotero-items-toolbar");
		if (!toolbar || toolbar.querySelector(`.${this.BUTTON_ID}`)) return;
		let button = doc.createXULElement("toolbarbutton");
		button.id = libraryView ? `${this.BUTTON_ID}-${libraryView.tabID}` : this.BUTTON_ID;
		button.className = `zotero-tb-button ${this.BUTTON_ID}`;
		button.setAttribute("tabindex", "-1");
		button.setAttribute("data-l10n-id", "citation-graph-toolbar-open");
		button.addEventListener("command", () => this.openGraphForSelection(win, libraryView));
		let after = libraryView ? libraryView.getElement("zotero-tb-note-add") : doc.getElementById("zotero-tb-note-add");
		if (after && after.parentNode === toolbar) after.after(button);
		else toolbar.appendChild(button);
		this._toolbarButtons.add(button);
	},

	clearGraphReturn(view) {
		this._graphReturns.get(view)?.button.remove();
		this._graphReturns.delete(view);
	},

	/** The collection button keeps its usual meaning. An adjacent arrow takes
	 * the user back to the exact tab they left, even across collection boundaries. */
	offerGraphReturn(entry, sourceID) {
		if (this._tabs.get(entry.tabID) !== entry) return;
		const { win } = entry;
		const view = win.ZoteroPane.libraryView;
		const toolbar = view ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
		const graphButton = toolbar?.querySelector(`.${this.BUTTON_ID}`);
		if (!graphButton) return;
		const destination = view || win;
		this.clearGraphReturn(destination);
		const button = win.document.createXULElement("toolbarbutton");
		button.className = "zotero-tb-button citation-graph-back";
		button.setAttribute("tabindex", "0");
		button.setAttribute("data-l10n-id", "citation-graph-toolbar-back");
		button.addEventListener("command", () => {
			this.clearGraphReturn(destination);
			const focus = entry.itemIDs.has(sourceID) ? sourceID : null;
			this.openGraph(entry.scope, { win, focus });
		});
		graphButton.before(button);
		this._graphReturns.set(destination, { button, entry });
	},

	scrubSessionState() {
		try {
			let state = Zotero.Session && Zotero.Session.state;
			for (let w of (state && state.windows) || []) {
				if (Array.isArray(w.tabs)) {
					w.tabs = w.tabs.filter(t => !(t.type || "").startsWith(this.TAB_TYPE));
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
		const scopes = [...this._tabs.values()].map(tab => tab.scope);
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
		for (const scope of Array.isArray(scopes) ? scopes : []) {
			try {
				CitationGraphModel.restoreSelection(scope, selectionDesks.get(JSON.stringify(scope)));
				await this.openGraph(scope, { select: false });
			}
			catch (e) {
				this.log(`a tab of the last session could not be restored: ${e.message || e}`);   // e.g. the collection is gone
			}
		}
		this.rememberTabs();
	},

	// ------------------------------------------------------------------ registration
	registerMenus() {
		let icon = this.rootURI + "content/icons/glyph16.svg";
		let add = (options) => {
			let id = Zotero.MenuManager.registerMenu(options);
			if (id) this._menuIDs.push(id);
			else this.log(`menu ${options.menuID} was rejected`);
		};
		// "… Selected Items" needs a selection that leads to a regular item. Outside the library tab
		// Zotero passes the tab's item instead: an attachment in the reader, nothing in a graph tab.
		let needsItems = (ev, ctx) => ctx.setEnabled(CitationGraphModel.topLevel(ctx.items).length > 0);
		let needsPaper = (ev, ctx) => ctx.setEnabled(ctx.items?.length === 1 && CitationGraphModel.topLevel(ctx.items).length === 1);
		add({
			menuID: "citation-graph-tools",
			pluginID: this.pluginID,
			target: "main/menubar/tools",
			menus: [{
				menuType: "submenu",
				l10nID: "citation-graph-tools-submenu",
				icon,
				menus: [
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-selection", onCommand: (ev) => this.openGraphForSelection(ev.target.ownerDocument.defaultView) },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-open-items", onShowing: needsItems, onCommand: (ev, ctx) => this.openGraph(this.scopeForItems(ctx.items), { win: ev.target.ownerDocument.defaultView }) },
					{ menuType: "separator" },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-fetch-selection", onCommand: (ev) => this.runFetchCommand(() => this.fetchForSelection(ev.target.ownerDocument.defaultView)) },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-fetch-items", onShowing: needsItems, onCommand: (ev, ctx) => this.runFetchCommand(() => this.fetchItems(ctx.items)) },
					{ menuType: "separator" },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-clear-cache", onCommand: () => this.clearCache() },
					{ menuType: "menuitem", l10nID: "citation-graph-menu-preferences", onCommand: () => this.openPreferences() }
				]
			}]
		});
		add({
			menuID: "citation-graph-collection",
			pluginID: this.pluginID,
			target: "main/library/collection",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-collection-open", icon, onCommand: (ev, ctx) => this.openGraph(this.scopeForRows(ctx.collectionTreeRows), { win: ev.target.ownerDocument.defaultView }) },
				{ menuType: "menuitem", l10nID: "citation-graph-collection-fetch", icon, onCommand: (ev, ctx) => this.runFetchCommand(() => this.fetchScope(this.scopeForRows(ctx.collectionTreeRows))) }
			]
		});
		add({
			menuID: "citation-graph-item",
			pluginID: this.pluginID,
			target: "main/library/item",
			menus: [
				{ menuType: "menuitem", l10nID: "citation-graph-item-focus", icon, onShowing: needsPaper, onCommand: (ev, ctx) => this.openGraphForItem(ctx.items[0], ev.target.ownerDocument.defaultView) },
				{ menuType: "menuitem", l10nID: "citation-graph-item-open", icon, onShowing: needsItems, onCommand: (ev, ctx) => this.openGraph(this.scopeForItems(ctx.items), { win: ev.target.ownerDocument.defaultView }) },
				{ menuType: "menuitem", l10nID: "citation-graph-item-fetch", icon, onShowing: needsItems, onCommand: (ev, ctx) => this.runFetchCommand(() => this.fetchItems(ctx.items)) }
			]
		});
	},

	watchLibrary(win, view) {
		if (!view || this._libraryReaders.has(view) || !Zotero.Reader?.openPreview) return;
		const tree = view === win.ZoteroPane
			? win.document.getElementById("zotero-items-tree")
			: view.getElement("zotero-items-tree");
		if (tree) this._libraryReaders.set(view, new CitationGraphLibraryReader(this, win, view, tree));
	},

	stopWatchingLibrary(view) {
		this._libraryReaders.get(view)?.destroy();
		this._libraryReaders.delete(view);
	},

	watchCollection(win, view) {
		if (!view || this._collectionPreviews.has(view) || !win.MutationObserver) return;
		const preview = new CitationGraphCollectionPreview(this, win, view);
		if (preview.mount()) this._collectionPreviews.set(view, preview);
	},

	stopWatchingCollection(view) {
		this._collectionPreviews.get(view)?.destroy();
		this._collectionPreviews.delete(view);
	},

	registerSection(preview = false) {
		const name = preview ? "citation-graph-preview" : "citation-graph-section";
		const icon = (size, dark = "") => this.rootURI + "content/icons/" + (preview ? "preview" : "section" + size + dark) + ".svg";
		const id = Zotero.ItemPaneManager.registerSection({
			paneID: preview ? "citation-graph-preview" : "citation-graph",
			pluginID: this.pluginID,
			header: { l10nID: name + "-header", icon: icon(16), darkIcon: icon(16, "-dark") },
			sidenav: { l10nID: name + "-sidenav", icon: icon(20), darkIcon: icon(20, "-dark") },
			sectionButtons: preview ? [] : [
				{
					type: "cg-open",
					icon: this.rootURI + "content/icons/open16.svg",
					l10nID: "citation-graph-section-button-open",
					onClick: ({ item, doc }) => this.openGraphForItem(item, doc?.defaultView?.top)
				},
				{
					type: "cg-fetch",
					icon: this.rootURI + "content/icons/fetch16.svg",
					l10nID: "citation-graph-section-button-fetch",
					onClick: ({ item }) => this.runFetchCommand(() => this.fetchItems([item], { force: true }))
				}
			],
			onInit: ({ body, refresh }) => {
				this._sections.set(body, refresh);
			},
			onDestroy: ({ body }) => {
				body._cgToken = (body._cgToken || 0) + 1;
				body._cgItemID = null;
				body._cgSection = null;
				body.replaceChildren();
				this._sections.delete(body);
			},
			onItemChange: ({ body, item, setEnabled }) => {
				if (body && body._cgItemID !== item?.id) {
					body._cgItemID = item?.id;
					body._cgSection = null;
					body._cgToken = (body._cgToken || 0) + 1;
					body.replaceChildren();
				}
				setEnabled(!!item && item.isRegularItem());
			},
			onRender: ({ body }) => {
				body.classList.add(name);
			},
			onAsyncRender: async ({ body, item, setSectionSummary }) => {
				if (item && item.isRegularItem()) await this.renderSection(body, item, setSectionSummary, preview);
			}
		});
		if (preview) this._previewPaneID = id;
		else this._paneID = id;
		if (!id) throw new Error(name + " was rejected");
	},

	async registerPrefPane() {
		try {
			this._prefPaneID = await Zotero.PreferencePanes.register({
				pluginID: this.pluginID,
				src: this.rootURI + "content/preferences.xhtml",
				scripts: [this.rootURI + "content/preferences.js"],
				image: this.rootURI + "content/icons/section20.svg",
				label: "Citation Graph"
			});
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** The library changed: tell the open views, once things have settled. */
	registerNotifier() {
		this._notifierID = Zotero.Notifier.registerObserver({
			notify: (event, type, ids, extraData) => {
				if (this._shuttingDown) return;
				// Invalidate cached pages immediately, even during a long import.
				for (const entry of this._tabs.values()) {
					entry.overviewIndex = null;
				}
				if (type === "item") {
					for (const entry of [...this._tabs.values(), ...this._libraryReaders.values()]) {
						entry.reader?.notify(event, ids, extraData).catch(error => Zotero.logError(error));
					}
				}
				// Tags and collection membership affect views, but never citation identities.
				if (type === "item" && ids?.length) CitationGraphResolver.itemsChanged(event, ids);
				else if (!["item-tag", "collection-item", "collection"].includes(type)) CitationGraphResolver._libraryIndex.clear();
				clearTimeout(this._refreshTimer);
				this._refreshTimer = setTimeout(() => this.refreshViews(), 700);
			}
		}, ["item", "collection-item", "item-tag", "collection"], "citationgraph");
	},

	openPreferences() {
		Zotero.Utilities.Internal.openPreferences(this._prefPaneID, {});
	},

	// ------------------------------------------------------------------ scopes
	scopeForRows(rows) {
		let row = rows && rows[0];
		if (row && row.isCollection && row.isCollection()) {
			return { type: "collection", id: row.ref.id };
		}
		let libraryID = row && row.ref ? row.ref.libraryID : Zotero.Libraries.userLibraryID;
		return { type: "library", libraryID };
	},

	scopeForItems(items) {
		items = CitationGraphModel.topLevel(items);
		if (!items.length) return null;
		return { type: "items", libraryID: items[0].libraryID, itemIDs: items.map(it => it.id).sort((a, b) => a - b) };
	},

	scopeForSelection(win = null, libraryView = null) {
		if (libraryView && typeof libraryView.getCollectionTreeRows === "function") {
			let rows = libraryView.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		let zp = (win && win.ZoteroPane) || Zotero.getActiveZoteroPane();
		if (!zp) return null;
		if (typeof zp.getCollectionTreeRows === "function") {
			let rows = zp.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		let coll = zp.getSelectedCollection();
		if (coll) return { type: "collection", id: coll.id };
		return { type: "library", libraryID: zp.getSelectedLibraryID() };
	},

	topLevel(items) {
		return CitationGraphModel.topLevel(items);
	},

	buildGraph(scope) {
		return CitationGraphModel.build(scope);
	},

	// ------------------------------------------------------------------ fetching
	// Zotero menu callbacks do not consume rejected promises. The progress window already
	// reports lookup failures; also log errors that happen before it opens (e.g. a missing scope).
	async runFetchCommand(action) {
		try {
			return await action();
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	async collectForLookup(scope, entry = null) {
		const resolver = CitationGraphResolver;
		const epoch = resolver._lookupEpoch;
		const data = await CitationGraphModel.collect(scope);
		resolver.checkLookup(epoch);
		if (this._shuttingDown || entry?.closed) throw new Error("The view has closed.");
		return data;
	},

	async fetchScope(scope, options = {}) {
		if (!scope) return undefined;
		const { items, name } = await this.collectForLookup(scope);
		return this.fetchItems(items, Object.assign({ name }, options));
	},

	async fetchForSelection(win = null, libraryView = null) {
		return this.fetchScope(this.scopeForSelection(win, libraryView));
	},

	/**
	 * Look items up with a progress window; returns the resolver's summary.
	 * @param {Zotero.Item[]} items - attachments and notes stand for their parent item
	 * @param {Object} [options]
	 * @param {boolean} [options.force] - look up again what is already in the cache
	 * @param {string} [options.name] - what is being looked up, for the progress window
	 * @param {XULElement} [options.except] - a page that gets the new data as the answer to its own call
	 */
	async fetchItems(items, { force = false, name = null, except = null } = {}) {
		items = CitationGraphModel.topLevel(items);
		let summary = { attempted: 0, resolved: 0, incomplete: 0, throttled: [] };
		if (!items.length) return summary;
		let pw = new Zotero.ProgressWindow({ closeOnClick: false });
		pw.changeHeadline(this.string("citation-graph-progress-title"));
		let line = new pw.ItemProgress("journalArticle", this.string("citation-graph-progress-start", { count: items.length }));
		pw.show();
		let closeAfter = 5000;
		let failure = null;
		try {
			summary = await CitationGraphResolver.resolveItems(items, {
				force,
				progress: (fraction, text) => {
					line.setProgress(Math.round(fraction * 100));
					line.setText(text);
				}
			});
			line.setProgress(100);
			line.setText(summary.attempted
				? this.string("citation-graph-progress-done", { found: summary.resolved, count: summary.attempted })
				: this.string("citation-graph-progress-nothing"));
			if (summary.attempted > summary.resolved) {
				pw.addDescription(this.string("citation-graph-progress-not-found", { count: summary.attempted - summary.resolved }));
				closeAfter = 9000;
			}
			if (summary.incomplete) {
				pw.addDescription(summary.throttled.length
					? this.string("citation-graph-progress-throttled", { services: summary.throttled.join(", "), count: summary.incomplete })
					: this.string("citation-graph-progress-incomplete", { count: summary.incomplete }));
				closeAfter = 12000;
			}
		}
		catch (e) {
			Zotero.logError(e);
			failure = e;
			line.setText(this.string("citation-graph-progress-failed", { error: String(e.message || e) }));
		}
		pw.startCloseTimer(closeAfter);
		this.refreshViews(except);
		if (failure) throw failure;
		return summary;
	},

	async clearCache() {
		let win = Zotero.getMainWindow();
		let ok = Services.prompt.confirm(win, "Citation Graph", this.string("citation-graph-clear-confirm", { count: CitationGraphResolver.size }));
		if (!ok) return;
		try {
			await CitationGraphResolver.clear();
			await CitationGraphDesk.clearThumbs();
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

	/** Open a citation without changing the selection in the originating tab. */
	async openPaperInNewTab(paper, win = null) {
		if (!paper?.isRegularItem() || paper.deleted) return;
		win = win?.Zotero_Tabs ? win : Zotero.getMainWindow();
		if (!win || win.closed || this._shuttingDown) return;

		// Prefer a local file the reader supports. A missing PDF can have a
		// second, readable attachment, so check the candidates in Zotero's order.
		await Zotero.Items.loadDataTypes([paper], ["childItems", "itemData"]);
		for (const file of await paper.getBestAttachments()) {
			if (!file.attachmentReaderType || !(await file.fileExists()) || file.deleted) continue;
			if (paper.deleted || win.closed || this._shuttingDown) return;
			return Zotero.Reader.open(file.id, null, { window: win, allowDuplicate: true });
		}

		if (paper.deleted || win.closed || this._shuttingDown) return;
		if (win.Zotero_Tabs.addLibraryTab) {
			// Zotero 11 restores the selection as part of the new library tab.
			// Calling selectItem separately could redirect a slow load to another tab.
			return win.Zotero_Tabs.addLibraryTab({
				select: true,
				state: { collections: ["L" + paper.libraryID], items: [paper.id] }
			});
		}

		// Earlier versions have one library tab. Show the paper and its details
		// in a separate graph without changing the pane preference for other tabs.
		const id = await this.openGraph(this.scopeForItems([paper]), { win, focus: String(paper.id) });
		const tab = this._tabs.get(id);
		if (tab?.pane.collapsed) {
			tab.pane.collapsed = false;
			tab.splitter.setAttribute("state", "");
		}
		return id;
	},

	async openGraphForItem(item, win = null) {
		const [paper] = CitationGraphModel.topLevel([item]);
		if (!paper) return null;
		win = win?.Zotero_Tabs ? win : null;
		const focus = String(paper.id);
		const destination = win?.ZoteroPane?.libraryView || win;
		const origin = this._graphReturns.get(destination)?.entry;
		// Stay in the active graph if this came from its own item pane.
		// In the library, prefer the graph the user just left.
		const active = this._tabs.get(win?.Zotero_Tabs.selectedID);
		const existing = [active, origin, ...this._tabs.values()].find(entry =>
			entry?.itemIDs?.has(focus) && (!win || entry.win === win)
		);
		if (existing) {
			if (existing === origin) this.clearGraphReturn(destination);
			return this.openGraph(existing.scope, { focus, win: existing.win });
		}
		const collections = paper.getCollections();
		const row = win?.ZoteroPane?.getCollectionTreeRows?.()?.[0];
		const current = row?.isCollection?.() ? row.ref.id : null;
		const id = collections.includes(current) ? current : collections[0];
		const scope = id ? { type: "collection", id } : { type: "library", libraryID: paper.libraryID };
		return this.openGraph(scope, { focus, win });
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
	 * @param {boolean} [options.graphOnly] - expand a sidebar preview in Graph
	 */
	async openGraph(scope, { select = true, focus = null, win = null, detail = false, graphOnly = false } = {}) {
		if (!scope || this._shuttingDown) {
			return null;
		}
		const key = JSON.stringify(scope);
		// A second request waits for the first tab to finish opening, then reuses it.
		if (this._opening.has(key)) {
			await this._opening.get(key);
			return this.openGraph(scope, { select, focus, win, detail, graphOnly });
		}
		for (const [tabID, open] of this._tabs) {
			if (open.key !== key || (win && open.win !== win)) {
				continue;
			}
			if (select) {
				open.win.Zotero_Tabs.select(tabID);
				open.win.focus();
			}
			if (graphOnly) {
				if (open.iframe._cgReady) this.post(open.iframe, { cg: "expandGraph", focus });
				else {
					open.graphOnly = true;
					open.focus = focus;
				}
			}
			else if (focus) {
				this.post(open.iframe, { cg: "select", ids: [focus], centre: true });
			}
			else if (detail && !open.detail) {
				open.detail = true;
				this.post(open.iframe, { cg: "refresh" });
			}
			return tabID;
		}
		let opening = this.createGraphTab(scope, key, { select, focus, win, detail, graphOnly });
		this._opening.set(key, opening);
		try {
			return await opening;
		}
		finally {
			this._opening.delete(key);
		}
	},

	async createGraphTab(scope, key, { select, focus, win = null, detail, graphOnly }) {
		win = win || Zotero.getMainWindow();
		const name = await CitationGraphModel.scopeName(scope);
		if (this._shuttingDown || win.closed) return null;
		let tab = win.Zotero_Tabs.add({
			type: this.TAB_TYPE,
			title: name,
			data: { icon: "citation-graph" },                 // content/zotero.css gives this "item type" our icon
			select,
			onClose: () => {
				let closed = this._tabs.get(tab.id);
				for (let [view, { entry }] of this._graphReturns) {
					if (entry === closed) this.clearGraphReturn(view);
				}
				if (closed) this.finishTab(closed);
				this._tabs.delete(tab.id);
				this.rememberTabs();
			}
		});
		let entry = this.buildTab(win, tab, scope);
		entry.key = key;
		entry.focus = focus;
		entry.graphOnly = graphOnly;
		// Expanding a preview must still show the overview for oversized graphs.
		if (detail || (focus && !graphOnly)) entry.detail = true;
		this._tabs.set(tab.id, entry);
		this.attachHost(entry.iframe, this.makeHost(tab.id, entry));
		this.rememberTabs();
		return tab.id;
	},

	finishTab(entry) {
		entry.closed = true;
		entry.reader?.destroy();
		entry.reader = null;
		entry.selectionToken++;
		entry.win.removeEventListener("resize", entry.onResize);
		try {
			const page = entry.iframe.contentWindow;
			if (page) page.dispatchEvent(new page.Event("citation-graph-flush"));
		}
		catch (error) {
			Zotero.logError(error);
		}
		this.releaseItemPane(entry.details);
	},

	/** A detached native section can keep its siblings alive. First let
	 * Zotero disconnect the whole pane, then separate its discarded sections. */
	releaseItemPane(details) {
		if (!details?.isConnected || !details.getPanes) return;
		try {
			const sections = Array.from(details.getPanes());
			details.parentNode?.removeChild(details);
			for (const section of sections) {
				// Some Zotero elements override remove() to edit the item.
				if (!section.isConnected) section.parentNode?.removeChild(section);
			}
		}
		catch (error) {
			Zotero.logError(error);
		}
	},

	/** Keep the graph and optional PDF inside one resizable area. Zotero's
	 * item pane and section buttons stay at the far end of the tab. */
	buildTab(win, tab, scope) {
		let doc = win.document;
		let box = doc.createXULElement("hbox");
		box.className = "citation-graph-tab";
		box.setAttribute("flex", "1");

		const workspace = doc.createXULElement("hbox");
		workspace.className = "citation-graph-workspace";
		workspace.setAttribute("flex", "1");
		let iframe = this.createFrame(doc);
		iframe.setAttribute("flex", "1");
		workspace.append(iframe);

		let splitter = doc.createXULElement("splitter");
		splitter.className = "citation-graph-splitter";
		splitter.setAttribute("resizebefore", "closest");
		splitter.setAttribute("resizeafter", "closest");
		splitter.setAttribute("collapse", "after");
		splitter.setAttribute("orient", "horizontal");

		let pane = doc.createXULElement("hbox");
		pane.className = "citation-graph-pane";
		pane.style.width = `${Math.max(320, Math.min(900, parseInt(this.pref("paneWidth", 360)) || 360))}px`;

		let deck = doc.createXULElement("deck");
		deck.className = "zotero-item-pane-content citation-graph-pane-deck";
		deck.setAttribute("flex", "1");
		let message = doc.createXULElement("vbox");
		message.className = "citation-graph-pane-message";
		message.setAttribute("pack", "center");
		message.setAttribute("align", "center");
		let text = doc.createXULElement("description");
		message.appendChild(text);
		let details = doc.createXULElement("item-details");
		deck.append(message, details);

		let sidenav = doc.createXULElement("item-pane-sidenav");
		sidenav.className = "zotero-view-item-sidenav";
		sidenav.setAttribute("no-context-notes", "true");
		pane.append(deck);
		box.append(workspace, splitter, pane, sidenav);
		tab.container.appendChild(box);

		details.tabID = tab.id;
		// Not "library": the pane of a tab keeps its own pinned section instead of sharing the library's
		details.tabType = this.TAB_TYPE;
		details.sidenav = sidenav;
		// In a narrow window the canvas needs the room: the pane starts closed there
		const narrow = win.innerWidth < 1100;
		const open = this.pref("paneOpen", true) !== false && !narrow;
		pane.collapsed = !open;
		splitter.setAttribute("state", open ? "" : "collapsed");
		// Remember the width the user dragged the pane to
		splitter.addEventListener("command", () => {
			let width = Math.round(pane.getBoundingClientRect().width);
			if (width > 0) this.setPref("paneWidth", width);
		});
		let entry = { tabID: tab.id, win, iframe, scope, pane, splitter, deck, details, message, text, sidenav, narrow, selected: [] };
		entry.autoClosed = !open && this.pref("paneOpen", true) !== false;
		entry.onResize = () => this.resizeTabPane(entry);
		win.addEventListener("resize", entry.onResize);
		// The rail's own first button shows and hides the pane (in the library Zotero's <item-pane> does that)
		sidenav.addEventListener("command", (event) => {
			if (event.target && event.target.dataset && event.target.dataset.action === "toggle-pane") this.togglePane(entry);
		});
		// Zotero only expands <item-pane> and <context-pane> itself. Open our
		// wrapper before its click handler measures and scrolls to the section.
		sidenav.addEventListener("click", event => {
			if (event.button !== 0 || event.detail !== 1 || deck.selectedPanel !== details) return;
			if (!event.target.matches(".btn[data-pane]:not([disabled])")) return;
			// A section chosen by the user takes precedence over the initial Citations pin.
			entry.initialPinHandled = true;
			if (!pane.collapsed) return;
			this.togglePane(entry);
			// Reflowing both documents can interrupt Zotero's scroll to the
			// clicked section. Align it once the expanded pane has a size.
			if (entry.reader) {
				const section = event.target.dataset.pane;
				const selection = entry.selectionToken;
				win.requestAnimationFrame(() => {
					if (entry.closed || pane.collapsed || selection !== entry.selectionToken) return;
					details.scrollToPane(section, "instant").catch(error => Zotero.logError(error));
				});
			}
		}, true);
		return entry;
	},

	/** Give the canvas more space in a narrow window; restore the pane when it widens. */
	resizeTabPane(entry) {
		if (entry.reader && entry.win.innerWidth < 700) this.setReader(entry, false);
		const narrow = entry.win.innerWidth < 1100;
		// Expanding a section also resizes the graph and PDF. Only collapse
		// automatically when the window crosses into the narrow layout.
		if (narrow === entry.narrow) return;
		entry.narrow = narrow;
		if (narrow && !entry.pane.collapsed) {
			entry.autoClosed = true;
			this.togglePane(entry, false);
		}
		else if (!narrow && entry.autoClosed) {
			entry.autoClosed = false;
			this.togglePane(entry, true);
		}
	},

	/** Toggling the PDF leaves the current item, pinned section and pane width alone. */
	async setReader(entry, open) {
		if (entry.closed || open === !!entry.reader || (open && entry.limited)) return;
		if (open && entry.win.innerWidth < 700) {
			this.post(entry.iframe, { cg: "notice", message: "Widen the Zotero window to read a PDF." });
			return;
		}
		if (open) {
			entry.reader = new CitationGraphReader(entry.win, entry.iframe, () => this.setReader(entry, false));
			this.refreshReader(entry);
		}
		else {
			const reader = entry.reader;
			if (!await reader.canClose() || entry.reader !== reader) return;
			reader.destroy();
			entry.reader = null;
		}
		this.post(entry.iframe, { cg: "reader", open });
	},

	/** Recheck the PDF after an attachment change without scrolling Zotero's
	 * item pane back to the pinned section on every saved annotation. */
	refreshReader(entry) {
		entry.reader?.select(Zotero.Items.get(entry.selected.map(Number)).filter(Boolean));
	},

	/** Zotero's item pane shows the paper selected on the canvas; a line of text when it is none or several. */
	async showSelection(entry, ids) {
		let token = entry.selectionToken = (entry.selectionToken || 0) + 1;
		entry.selected = ids.map(String);
		let items = Zotero.Items.get(ids.map(id => parseInt(id))).filter(Boolean);
		try {
			entry.reader?.select(items);
			if (items.length === 1) {
				let item = items[0];
				entry.details.editable = item.isEditable() && !item.deleted;
				entry.details.item = item;
				if (entry.deck.selectedPanel !== entry.details) {
					entry.deck.selectedPanel = entry.details;
					// Zotero starts the section buttons in its no-selection state.
					entry.sidenav.toggleDefaultStatus(false);
				}
				await entry.details.render();
				if (token !== entry.selectionToken) return;
				// Zotero can defer the pin until the custom section is ready.
				// Once accepted, leave any subsequent pin changes to the user.
				if (!entry.initialPinHandled && this._paneID && !entry.pane?.collapsed) {
					entry.details.pinnedPane = this._paneID;
					if (entry.details.pinnedPane !== this._paneID) return;
					entry.initialPinHandled = true;
					// Background tabs scroll to the pin when Zotero activates them.
					if (!entry.details.skipRender) await entry.details.scrollToPane(this._paneID, "instant");
				}
				return;
			}
			let count = items.length;
			if (!count) {
				const total = entry.count ?? (await CitationGraphModel.collect(entry.scope)).items.length;
				if (token !== entry.selectionToken) return;
				entry.text.textContent = this.string("citation-graph-pane-none", { count: total });
			}
			else {
				entry.text.textContent = this.string("citation-graph-pane-several", { count });
			}
			entry.deck.selectedPanel = entry.message;
			entry.sidenav.toggleDefaultStatus(true);
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	togglePane(entry, open = null) {
		let show = open === null ? entry.pane.collapsed : !!open;
		if (open === null) entry.autoClosed = false;         // the user decided
		entry.pane.collapsed = !show;
		entry.splitter.setAttribute("state", show ? "" : "collapsed");
		if (entry.win.innerWidth >= 1100) this.setPref("paneOpen", show);   // what a narrow window forces is not a preference
		// The first paper may have been selected while the window was narrow.
		if (show && !entry.initialPinHandled && entry.selected.length === 1) {
			this.showSelection(entry, entry.selected);
		}
		return show;
	},

	/** A content <browser> showing our page, like Zotero's reader: in-process content without privileges. */
	createFrame(doc) {
		let browser = doc.createXULElement("browser");
		browser.setAttribute("type", "content");
		browser.setAttribute("transparent", "true");
		browser.setAttribute("tooltip", "html-tooltip");     // native tooltips for title attributes of the page
		browser.setAttribute("src", this.PAGE);
		// What the page posts to its own window passes through its <browser> on the way down (capture
		// phase). Listening here instead of on the content window survives every reload of the page.
		browser.addEventListener("message", event => this.handleMessage(event, browser), true);
		return browser;
	},

	/** Gives a page the API it talks to and (re)starts it when it is ready. */
	attachHost(frame, host) {
		frame._cgHost = host;
		if (frame._cgReady) this.post(frame, { cg: "start" });
	},

	frames() {
		return [...this._tabs.values()].map(t => t.iframe).filter(f => f && f.contentWindow);
	},

	/** Tell the open pages that the data behind them changed. */
	refreshViews(except = null) {
		if (this._shuttingDown) return;
		this._neighbourRequests = new WeakMap();
		for (const preview of this._collectionPreviews.values()) preview.schedule();
		for (const [body, refresh] of this._sections) {
			if (!body.isConnected) continue;
			body._cgToken = (body._cgToken || 0) + 1;
			try {
				refresh();
			}
			catch (error) {
				Zotero.logError(error);
			}
		}
		for (let frame of this.frames()) {
			if (frame !== except && frame._cgHost) this.post(frame, { cg: "refresh" });
		}
	},

	/**
	 * RPC endpoint for the pages. A page posts {cg:"ready"} once its script has run and
	 * {cg:"call", id, method, args} for every host call; the answer is {cgReply:id, ok, result|error}.
	 */
	async handleMessage(event, frame) {
		const message = event.data;
		if (!message || typeof message !== "object" || (message.cg !== "call" && message.cg !== "ready")) {
			return;
		}
		const document = frame.contentDocument;
		if (!document || document.documentURI !== this.PAGE || event.source !== frame.contentWindow) {
			return;
		}
		if (message.cg === "ready") {
			const page = frame.contentWindow;
			page.addEventListener("citation-graph-snapshot", event => {
				if (event.target !== page || typeof event.detail !== "string") return;
				try {
					const { state, edit } = JSON.parse(event.detail);
					const json = JSON.stringify(state);
					frame._cgHost.saveState(json, edit, true).catch(error => {
						this.offerRecovery(json, error).catch(e => Zotero.logError(e));
					});
				}
				catch (error) {
					Zotero.logError(error);
				}
			}, true, true);
			frame._cgReady = true;
			if (frame._cgHost) {
				this.post(frame, { cg: "start" });
			}
			return;
		}
		const host = frame._cgHost;
		let reply = { cgReply: message.id, ok: false };
		try {
			const method = String(message.method);
			if (!host || !Object.hasOwn(host, method) || typeof host[method] !== "function") {
				throw new Error(`unknown host method ${method}`);
			}
			if (!Array.isArray(message.args)) throw new Error("Invalid host call");
			const result = await host[method](...message.args);
			reply = { cgReply: message.id, ok: true, result: result === undefined ? null : result };
		}
		catch (e) {
			reply.error = String((e && e.message) || e);
			Zotero.logError(e);
		}
		if (frame.contentDocument === document) this.post(frame, reply);
	},

	post(iframe, message) {
		try {
			iframe.contentWindow.postMessage(message, "*");
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** Add menu entries and their nested submenus to a native popup. */
	buildMenuItems(doc, parent, items, group, onChoose) {
		let theme;
		for (let item of items || []) {
			if (item.separator) {
				parent.appendChild(doc.createXULElement("menuseparator"));
				continue;
			}
			if (item.items) {
				let menu = doc.createXULElement("menu");
				menu.setAttribute("label", String(item.label));
				let submenu = doc.createXULElement("menupopup");
				if (typeof item.items === "function") {
					// Build only the branches the user opens, even in a deeply nested library.
					// An empty native submenu may be disabled before popupshowing fires.
					const placeholder = doc.createXULElement("menuitem");
					placeholder.setAttribute("disabled", "true");
					submenu.appendChild(placeholder);
					submenu.addEventListener("popupshowing", () => {
						placeholder.remove();
						this.buildMenuItems(doc, submenu, item.items(), String(item.label), onChoose);
					}, { once: true });
				}
				else this.buildMenuItems(doc, submenu, item.items, String(item.label), onChoose);
				menu.appendChild(submenu);
				parent.appendChild(menu);
				continue;
			}
			let entry = doc.createXULElement("menuitem");
			entry.setAttribute("label", String(item.label));
			if (item.itemType) {
				theme ??= doc.defaultView.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
				const icon = this.itemIconURI(item.itemType, theme);
				if (icon) {
					entry.setAttribute("class", "menuitem-iconic");
					entry.setAttribute("image", icon);
				}
			}
			if (item.type === "checkbox" || item.type === "radio") {
				entry.setAttribute("type", item.type);
				if (item.type === "radio") entry.setAttribute("name", String(item.group || group || "g"));
				if (item.checked) entry.setAttribute("checked", "true");
			}
			if (item.disabled) entry.setAttribute("disabled", "true");
			entry.addEventListener("command", () => onChoose(String(item.id)));
			parent.appendChild(entry);
		}
	},

	/**
	 * Opens a native menu over a page and resolves with the id of the chosen entry, or null.
	 * items: [{ id, label, type: "checkbox"|"radio", checked, disabled } | { separator: true } | { label, items: […] }]
	 */
	showMenu(frame, items, x, y) {
		let win = frame.ownerDocument.defaultView;
		let doc = win.document;
		return new Promise((resolve) => {
			let popup = doc.createXULElement("menupopup");
			let chosen = null;
			this.buildMenuItems(doc, popup, items, "top", id => { chosen = id; });
			popup.addEventListener("popuphidden", (event) => {
				if (event.target !== popup) return;
				// On some platforms the command arrives after the popup has gone
				win.setTimeout(() => {
					popup.remove();
					resolve(chosen);
				}, 60);
			});
			(doc.getElementById("mainPopupSet") || doc.documentElement).appendChild(popup);
			popup.openPopup(frame, "overlap", Math.round(Number(x) || 0), Math.round(Number(y) || 0), false, false);
		});
	},

	async selectItem(itemID, win = null, collection = null) {
		win = win || Zotero.getMainWindow();
		const pane = win.ZoteroPane;
		let libraryView;
		// Zotero 11 selects or creates an appropriate library view in selectItem().
		if (typeof pane.openLibraryViewForLibrary !== "function") {
			win.Zotero_Tabs.select("zotero-pane");
		}
		else if (collection) {
			libraryView = await pane.openLibraryViewForLibrary(collection.libraryID);
			if (!libraryView) throw new Error("The library tab could not be opened.");
		}
		if (collection) {
			await (libraryView || pane).collectionsView.selectCollection(collection.id);
		}
		else if (win.Zotero_Tabs.selectedIsLibrary) {
			libraryView = pane.libraryView;
		}
		const selected = await pane.selectItem(Number(itemID), { libraryView });
		if (selected === false) throw new Error("The item is no longer available.");
	},

	async showFromGraph(entry, sourceID, itemID, collection = null) {
		await this.selectItem(itemID, entry.win, collection);
		this.offerGraphReturn(entry, String(sourceID));
		return true;
	},

	/** Only expose destinations for a paper in the current graph. */
	sourcePaper(entry, itemID) {
		const paper = entry.itemIDs?.has(String(itemID)) && Zotero.Items.get(Number(itemID));
		if (!paper || paper.deleted || !paper.isRegularItem()) throw new Error("This paper is no longer in the graph.");
		return paper;
	},

	collectionPath(collection) {
		const names = [];
		const seen = new Set();
		while (collection && !seen.has(collection.id)) {
			seen.add(collection.id);
			names.unshift(collection.name);
			collection = collection.parentID && Zotero.Collections.get(collection.parentID);
		}
		return names.join(" › ");
	},

	/** Resolve the library-wide links only when the user asks for them. */
	async navigation(entry, itemID, section = null) {
		const paper = this.sourcePaper(entry, itemID);
		const { cites, citedBy } = section === "notes" ? { cites: [], citedBy: [] }
			: await CitationGraphModel.neighbours(paper);
		const describe = item => {
			const { title, year } = CitationGraphResolver.meta(item);
			const label = [item.getField("firstCreator"), year].filter(Boolean).join(" ");
			return { id: String(item.id), title, label, itemType: item.itemType };
		};
		const notes = Zotero.Items.get(paper.getNotes());
		await Zotero.Items.loadDataTypes(notes, ["itemData"]);
		const collections = paper.getCollections().map(id => ({
			id: String(id), title: this.collectionPath(Zotero.Collections.get(id))
		}));
		return {
			cites: cites.map(describe),
			citedBy: citedBy.map(describe),
			notes: notes.map(note => ({ id: String(note.id), key: note.key, title: note.getNoteTitle() || "Untitled Note" })),
			collections: collections.sort((a, b) => a.title.localeCompare(b.title))
		};
	},

	/** Read just the pinned child. A saved Desk may outlive the note or its link to the paper. */
	async deskNote(entry, itemID, noteKey) {
		if (typeof noteKey !== "string" || !/^[A-Z0-9]{8}$/.test(noteKey)) return null;
		const attachedNote = () => {
			if (entry.closed) return null;
			const paper = this.sourcePaper(entry, itemID);
			const note = Zotero.Items.getByLibraryAndKey(paper.libraryID, noteKey);
			if (!note || note.deleted || !note.isNote() || note.libraryID !== paper.libraryID ||
				note.parentID !== paper.id || !paper.getNotes().includes(note.id)) return null;
			return note;
		};
		const note = attachedNote();
		if (!note) return null;
		await Zotero.Items.loadDataTypes([note], ["itemData", "note"]);
		if (attachedNote() !== note) return null;

		// Gecko's text encoder handles entities and paragraphs without inserting
		// Zotero's HTML or loading its embedded images into the Desk.
		const { classes, interfaces } = Components;
		const parser = classes["@mozilla.org/parserutils;1"].getService(interfaces.nsIParserUtils);
		const text = parser.convertToPlainText(note.getNote(), 0, 0).trim();
		return { id: String(note.id), key: note.key, title: note.getNoteTitle() || "Untitled Note", text };
	},

	/** Recheck the relationship at click time. A note or a collection can
	 * move or disappear while the menu is open. */
	async navigate(entry, sourceID, kind, targetID, preferLocal = false) {
		const paper = this.sourcePaper(entry, sourceID);
		const id = Number(targetID);
		if (kind === "note" && paper.getNotes().includes(id)) {
			return this.showFromGraph(entry, paper.id, id);
		}
		if (kind === "collection" && paper.getCollections().includes(id)) {
			return this.showFromGraph(entry, paper.id, paper.id, Zotero.Collections.get(id));
		}
		if (kind === "paper") {
			const { cites, citedBy } = await CitationGraphModel.neighbours(paper);
			const matches = item => item.id === id && !item.deleted && item.libraryID === paper.libraryID;
			if (cites.some(matches) || citedBy.some(matches)) {
				if (entry.closed || paper.deleted) return false;
				if (preferLocal && entry.itemIDs.has(String(id))) return "local";
				return this.showFromGraph(entry, paper.id, id);
			}
		}
		throw new Error("This destination is no longer linked to the paper.");
	},

	/** Opens a link of an item in the system browser. The URL is library data, so only web links are let through. */
	openURL(url) {
		if (!/^https?:\/\//i.test(String(url))) throw new Error("not a web link");
		Zotero.launchURL(String(url));
	},

	async openPDF(itemID, pageIndex = null, win = null) {
		let attachment = await CitationGraphDesk.attachment(itemID);
		if (!attachment) return false;
		let location = Number.isInteger(pageIndex) && pageIndex >= 0 ? { pageIndex } : null;
		await Zotero.Reader.open(attachment.id, location, { window: win });
		return true;
	},

	/** Menus and the tab both use local artwork. Only accept Zotero type names from the page. */
	itemIconURI(type, theme) {
		if (typeof type !== "string" || !/^[a-zA-Z]+$/.test(type)) return "";
		const name = type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
		return `chrome://zotero/skin/item-type/16/${theme}/${name}.svg`;
	},

	/** The tab can't access chrome resources directly. Send both themes in one request. */
	async itemIcons(types) {
		const out = {};
		for (const type of [...new Set(types)].slice(0, 60)) {
			const light = this.itemIconURI(type, "light");
			if (!light) continue;
			try {
				const load = async uri => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await Zotero.File.getContentsFromURLAsync(uri))}`;
				const [day, night] = await Promise.all([load(light), load(this.itemIconURI(type, "dark"))]);
				out[type] = { light: day, dark: night };
			}
			catch {
				// Older releases may lack an icon. Keep the text label usable.
			}
		}
		return out;
	},

	/** A close-time write can fail after the page with the retry button is gone. */
	async offerRecovery(json, error) {
		Zotero.logError(error);
		const win = Zotero.getMainWindow();
		if (!win || win.closed) return;
		const message = error.message + "\n\nSave a separate copy of the changes now?";
		if (Services.prompt.confirm(win, "Citation Graph", message)) {
			await this.saveFile(win, "citation-graph-recovery.json", json);
		}
	},

	/** Saves bytes or text to a file the user picks; resolves with its path, or null if cancelled. */
	async saveFile(win, name, bytesOrText) {
		let { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		let fp = new FilePicker();
		fp.init(win, this.string("citation-graph-export-title"), fp.modeSave);
		fp.defaultString = name;
		let ext = name.split(".").pop();
		fp.appendFilter(ext.toUpperCase(), `*.${ext}`);
		fp.defaultExtension = ext;
		if ((await fp.show()) === fp.returnCancel) return null;
		let path = fp.file;
		if (typeof bytesOrText === "string") await IOUtils.writeUTF8(path, bytesOrText);
		else await IOUtils.write(path, bytesOrText);
		return path;
	},

	/** A PNG of what a page shows right now. */
	snapshot(frame, scale = 2) {
		let win = frame.contentWindow;
		let canvas = frame.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		let w = win.innerWidth, h = win.innerHeight;
		canvas.width = Math.round(w * scale);
		canvas.height = Math.round(h * scale);
		let ctx = canvas.getContext("2d");
		ctx.scale(scale, scale);
		ctx.drawWindow(win, 0, 0, w, h, "rgb(255,255,255)");
		let bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
		let arr = new Uint8Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
		return arr;
	},

	/** Adds a work by DOI to the library (and the collection of the view), with Zotero's own lookup. */
	async addByDOI(doi, libraryID, collectionID) {
		let translate = new Zotero.Translate.Search();
		translate.setIdentifier({ DOI: String(doi) });
		let translators = await translate.getTranslators();
		if (!translators.length) throw new Error("no metadata found for this DOI");
		translate.setTranslator(translators);
		let items = await translate.translate({ libraryID, collections: collectionID ? [collectionID] : false });
		return items.length;
	},

	referenceDestination(libraryID, collectionID) {
		if (!Zotero.Libraries.get(libraryID)?.editable) throw new Error("This library is read-only.");
		if (collectionID == null) return null;
		const collection = Zotero.Collections.get(collectionID);
		if (!collection || collection.deleted || collection.libraryID !== libraryID || !collection.isEditable()) {
			throw new Error("The selected collection is no longer available.");
		}
		return collection;
	},

	/** Include papers whose citations have never been looked up. A DOI
	 * takes precedence over a title match. Never choose between duplicates. */
	async matchingReference(work, libraryID) {
		const resolver = CitationGraphResolver;
		const doi = resolver.normDOI(work.doi);
		const title = resolver.normTitle(work.title);
		const search = new Zotero.Search();
		search.libraryID = libraryID;
		search.addCondition("joinMode", "any");
		search.addCondition("url", "is", work.id);
		search.addCondition("title", "is", work.title);
		if (doi) {
			search.addCondition("DOI", "contains", doi);
			search.addCondition("extra", "contains", doi);
		}
		const ids = await search.search();
		const candidates = (await Zotero.Items.getAsync(ids)).filter(item =>
			item.libraryID === libraryID && !item.deleted && item.isRegularItem());
		await Zotero.Items.loadDataTypes(candidates, ["itemData", "creators", "collections"]);
		const exact = [], similar = [];
		for (const item of candidates) {
			const meta = resolver.meta(item);
			if (doi && meta.doi && doi !== meta.doi) continue;
			if ((doi && doi === meta.doi) || item.getField("url") === work.id) exact.push(item);
			else if (title && meta.year && meta.year === work.year && resolver.normTitle(meta.title) === title) {
				// Never attach a citation to another year's "Editorial" or a
				// different author's paper on the strength of the title alone.
				const author = CitationGraphModel.authorsOf(item)[0], name = work.authors?.[0];
				if (!author || !name) continue;
				const imported = Zotero.Utilities.cleanAuthor(name, "author", name.includes(","));
				const [family, initial] = CitationGraphModel.authorKey(author).split("|");
				const [otherFamily, otherInitial] = CitationGraphModel.authorKey(imported).split("|");
				if (!family || family !== otherFamily || (initial && otherInitial && initial !== otherInitial)) continue;
				similar.push(item);
			}
		}
		const matches = exact.length ? exact : similar;
		if (matches.length > 1) throw new Error("Several items match this reference. Check for duplicates in Zotero.");
		return matches[0];
	},

	/** A reference without a DOI can still become a regular Zotero item. */
	referenceItem(work, libraryID) {
		const item = new Zotero.Item(work.itemType || "journalArticle");
		item.libraryID = libraryID;
		const set = (field, value) => {
			if (!value || !Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID(field), item.itemTypeID)) return false;
			item.setField(field, String(value));
			return true;
		};
		item.setField("title", work.title);
		set("date", work.date || work.year);
		set("url", work.id);
		set("libraryCatalog", "OpenAlex");
		if (work.doi && !set("DOI", work.doi)) set("extra", "DOI: " + work.doi);
		const venues = { conferencePaper: "proceedingsTitle", bookSection: "bookTitle", preprint: "repository" };
		set(venues[work.itemType] || "publicationTitle", work.venue);
		for (const field of ["volume", "issue", "pages"]) set(field, work[field]);
		const names = [...(work.authors || []), ...(work.otherAuthors || [])];
		item.setCreators(names.map(name => Zotero.Utilities.cleanAuthor(name, "author", name.includes(","))));
		return item;
	},

	async addReference(work, libraryID, collectionID = null) {
		this.referenceDestination(libraryID, collectionID);
		if (!work.title || !/^https:\/\/openalex\.org\/W\d+$/i.test(work.id)) throw new Error("Missing OpenAlex reference details.");
		const resolver = CitationGraphResolver;
		const epoch = resolver._lookupEpoch;
		await resolver.load();
		if (resolver.cacheReadError) throw new Error(resolver.cacheReadError);
		// Older previews omitted the item type and all but the first three authors.
		if (!work.itemType || (work.more && !work.otherAuthors)) {
			[work] = await resolver.lookupWorks([work.id], { refresh: true });
			if (!work.title || !work.itemType || (work.more && !work.otherAuthors)) {
				throw new Error("Could not retrieve the item type and authors. Please try again.");
			}
		}
		let item;
		// Serialize the duplicate check and write across windows. No network
		// requests should be made while holding Zotero's database transaction.
		await Zotero.DB.executeTransaction(async () => {
			item = await this.matchingReference(work, libraryID);
			resolver.checkLookup(epoch);
			const collection = this.referenceDestination(libraryID, collectionID);
			if (item) {
				if (collection && !item.inCollection(collection.id)) await collection.addItem(item.id, { skipSelect: true });
			}
			else {
				item = this.referenceItem(work, libraryID);
				if (collection) item.setCollections([collection.id]);
				await item.save({ skipSelect: true });
			}
		});
		if (resolver._lookupEpoch === epoch && !item.deleted) {
			try {
				await resolver.rememberReference(item, work.id);
			}
			catch (error) {
				Zotero.logError(error);
				throw new Error("The item is in Zotero, but its citation link could not be saved. Try adding it again.");
			}
		}
		return item;
	},

	/** The API the page of a tab talks to. Graph data crosses as a JSON string, files as bytes. */
	makeHost(tabID, entry) {
		let self = this;
		let { scope, iframe } = entry;
		let sequence = 0;
		let searchRequest = 0;
		let suggested = new Set();
		let session, lastEdit = 0;
		const graph = async mode => {
			const request = ++sequence;
			suggested.clear();
			// A tab keeps its current mode through notifier refreshes. An import
			// across the readability threshold must not interrupt a Desk edit.
			if (mode === "detail" || mode === "overview") entry.detail = mode === "detail";
			const display = entry.detail === undefined ? "auto" : entry.detail ? "detail" : "overview";
			const data = await CitationGraphModel.build(scope, { mode: display });
			data.sequence = request;
			if (request === sequence && !entry.closed) {
				entry.overviewIndex = null;
				if (!data.limited) entry.detail = true;
				else if (data.reason !== "overview") delete entry.detail;
				entry.itemIDs = new Set(data.nodes.map(node => node.id));
				entry.count = data.total ?? data.nodes.length;
				entry.limited = !!data.limited;
				entry.libraryID = data.libraryID;
				if (entry.deck) {
					// The overview has no selected item. Give it the full width
					// without changing the saved visibility or width of the pane.
					if (entry.limited && entry.reader) self.setReader(entry, false);
					for (const element of [entry.pane, entry.splitter, entry.sidenav]) element.hidden = entry.limited;
					const selected = entry.selected.filter(id => entry.itemIDs.has(id));
					if (!selected.length || selected.length !== entry.selected.length) await self.showSelection(entry, selected);
					else self.refreshReader(entry);
				}
			}
			return JSON.stringify(data);
		};
		const ints = ids => {
			const list = [...new Set([].concat(ids || []).map(Number))];
			if (list.some(id => !Number.isSafeInteger(id) || !entry.itemIDs?.has(String(id)))) {
				throw new Error("A selected paper is no longer in this view.");
			}
			return list;
		};
		const paperID = value => {
			if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) {
				throw new Error("Invalid paper ID.");
			}
			return ints(value)[0];
		};
		const checkWrite = async ids => {
			const list = ints(ids);
			if (!(await CitationGraphModel.checkIDsInScope(scope, list))) throw new Error("The collection changed. Select the papers again.");
			return list;
		};
		return {
			getGraph: graph,
			searchScope(query, offset, limit, filters = {}) {
				if (!entry.limited) throw new Error("This view no longer needs a smaller selection.");
				const request = ++searchRequest;
				entry.overviewIndex ||= {};
				return CitationGraphModel.searchScope(scope, String(query), {
					offset, limit, filters, index: entry.overviewIndex,
					shouldCancel: () => request !== searchRequest || entry.closed || !entry.limited
				});
			},
			async openSubset(ids, focus = false) {
				if (!entry.limited || !Array.isArray(ids) || ids.length > CitationGraphModel.MAX_SUBSET ||
					!(await CitationGraphModel.checkIDsInScope(scope, ids))) {
					throw new Error("The selection changed. Clear it and select papers again.");
				}
				const subset = self.scopeForItems(Zotero.Items.get(ids.map(Number)));
				if (entry.closed || !entry.limited || !subset || subset.libraryID !== entry.libraryID || subset.itemIDs.length >= entry.count) {
					throw new Error("Please select fewer papers to draw this graph.");
				}
				return self.openGraph(subset, { win: entry.win, detail: true,
					focus: focus && ids.length === 1 ? String(subset.itemIDs[0]) : null });
			},
			getSettings() {
				let root = iframe.ownerDocument.documentElement;
				let style = iframe.ownerDocument.defaultView.getComputedStyle(root);
				const { focus, graphOnly } = entry;
				entry.focus = null;
				entry.graphOnly = false;
				return {
					version: self.version,
					fontSize: style.fontSize,
					fontFamily: style.fontFamily,
					density: root.getAttribute("zoteroUIDensity") || "comfortable",
					platform: Zotero.isMac ? "mac" : Zotero.isWin ? "win" : "linux",
					paneOpen: !entry.pane.collapsed,
					readerAvailable: typeof Zotero.Reader?.openPreview === "function",
					readerOpen: !!entry.reader,
					focus, graphOnly
				};
			},
			getState() {
				session ||= CitationGraphDesk.session(CitationGraphModel.scopeKey(scope));
				lastEdit = 0;
				return session.load();
			},
			recoveryWarning() {
				const retry = !!session?.recovery;
				const recovery = retry && (session.otherDrafts
					? "Several windows could not save. Retry before quitting Zotero to save this draft and keep the others as conflict copies in citation-graph/desks."
					: "The last save failed. Your edits are in memory. Retry or save a copy before quitting Zotero.");
				return { retry, message: [recovery, session?.warning, CitationGraphResolver.cacheReadError].filter(Boolean).join(" ") };
			},
			async saveState(json, edit, closing = false) {
				if (edit < lastEdit) return;
				if (Number.isSafeInteger(edit)) lastEdit = edit;
				await session.save(json, closing);
			},
			async fetch(force) {
				let { items, name } = await self.collectForLookup(scope, entry);
				let summary = await self.fetchItems(items, { force: !!force, name, except: iframe });
				return JSON.stringify({ summary, graph: JSON.parse(await graph()) });
			},
			async fetchItems(ids) {
				let summary = await self.fetchItems(Zotero.Items.get(ints(ids)), { force: true, except: iframe });
				return JSON.stringify({ summary, graph: JSON.parse(await graph()) });
			},
			select(ids) {
				return self.showSelection(entry, ints(ids));
			},
			navigation(itemID, section) {
				return self.navigation(entry, itemID, section);
			},
			deskNote(itemID, noteKey) {
				return self.deskNote(entry, itemID, noteKey);
			},
			navigate(sourceID, kind, targetID, preferLocal) {
				return self.navigate(entry, sourceID, kind, targetID, preferLocal);
			},
			showInLibrary(itemID) {
				const paper = self.sourcePaper(entry, itemID);
				return self.showFromGraph(entry, paper.id, paper.id);
			},
			menu(items, x, y) {
				return self.showMenu(iframe, items, x, y);
			},
			setReader(open) {
				if (typeof Zotero.Reader?.openPreview === "function") self.setReader(entry, !!open);
			},
			togglePane(open) {
				return self.togglePane(entry, open === undefined ? null : open);
			},
			openURL(url) {
				self.openURL(url);
			},
			openPDF(itemID, pageIndex) {
				return self.openPDF(paperID(itemID), pageIndex, iframe.ownerDocument.defaultView);
			},
			itemIcons(types) {
				return self.itemIcons([].concat(types || []));
			},
			// ---- the desk: page thumbnails and the PDFs behind them
			thumb(itemID, page, version) {
				return CitationGraphDesk.thumb(paperID(itemID), page, version);
			},
			saveThumb(itemID, page, bytes, version) {
				return CitationGraphDesk.saveThumb(paperID(itemID), page, bytes, version);
			},
			pdfVersion(itemID) {
				return CitationGraphDesk.pdfVersion(paperID(itemID));
			},
			pdf(itemID) {
				return CitationGraphDesk.pdf(paperID(itemID));
			},
			pdfLib() {
				return CitationGraphDesk.pdfLib();
			},
			// ---- works the collection cites often and the library does not have
			async suggestions() {
				const request = sequence;
				let { items } = await self.collectForLookup(scope, entry);
				let missing = CitationGraphModel.missingWorks(items);
				let works = await CitationGraphResolver.lookupWorks(missing.map(m => m.id));
				// An item the catalogue knows under another record (or not at all) is not missing:
				// compare titles and DOIs with what is in the view
				let R = CitationGraphResolver;
				let titles = new Set(), dois = new Set();
				for (let it of items) {
					let meta = R.meta(it);
					titles.add(R.normTitle(meta.title));
					if (meta.doi) dois.add(meta.doi);
				}
				const results = missing.map((m, i) => Object.assign({}, works[i], m))
					.filter(w => w.title && !titles.has(R.normTitle(w.title)) && !(w.doi && dois.has(w.doi)));
				if (request !== sequence || entry.closed) return "[]";
				suggested = new Set(results.map(w => w.doi).filter(Boolean));
				return JSON.stringify(results);
			},
			async addWork(doi) {
				if (entry.closed || !suggested.has(doi)) throw new Error("Choose a paper from the current suggestions.");
				let { libraryID, collectionID } = await CitationGraphModel.collect(scope);
				if (!Zotero.Libraries.get(libraryID).editable) throw new Error("This library is read-only.");
				return self.addByDOI(doi, libraryID, collectionID);
			},
			async makeCollection(name, ids) {
				const selected = await checkWrite(ids);
				let { libraryID, collectionID } = await CitationGraphModel.collect(scope);
				if (!Zotero.Libraries.get(libraryID).editable) throw new Error("This library is read-only.");
				let collection = new Zotero.Collection();
				collection.libraryID = libraryID;
				collection.name = String(name).slice(0, 200);
				if (collectionID) collection.parentID = collectionID;
				await Zotero.DB.executeTransaction(async () => {
					await collection.save();
					await collection.addItems(selected);
				});
				return collection.id;
			},
			// ---- export
			async exportImage(name) {
				return !!(await self.saveFile(iframe.ownerDocument.defaultView, String(name || "citation-graph.png"), self.snapshot(iframe)));
			},
			async exportText(name, text) {
				return !!(await self.saveFile(iframe.ownerDocument.defaultView, String(name || "citation-graph.csv"), String(text)));
			},
			openSettings() {
				self.openPreferences();
			},
			showText(title, text) {
				Services.prompt.alert(iframe.ownerDocument.defaultView, String(title), String(text));
			},
			log(msg) {
				self.log(`page: ${msg}`);
			}
		};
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
		setSectionSummary(info.resolved ? this.string("citation-graph-section-summary", {
			cites: info.cites.length, citedBy: info.citedBy.length
		}) : "");
	},

	/** The graph tab an element of the main window sits in, if any. */
	tabOf(element) {
		let pane = element.closest && element.closest(".citation-graph-pane");
		if (!pane) return null;
		return [...this._tabs.values()].find(t => t.pane === pane) || null;
	}
};
