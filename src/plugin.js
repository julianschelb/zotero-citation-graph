/* Citation Graph — the plugin object.
 *
 * Registers the menus, the toolbar button, the item-pane section and the settings pane, and opens
 * the view of a collection in a Zotero tab: the canvas is a page in a content <browser>, the pane
 * beside it is Zotero's own item pane showing the paper selected on the canvas. The page talks to
 * the plugin through a small "host" API (see makeHost).
 */

/* global Zotero, Services, IOUtils, PathUtils, ChromeUtils, Localization, CitationGraphResolver, CitationGraphModel, CitationGraphDesk */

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
	 * Developers only: runs a scenario of dev/ in a throwaway profile — the end-to-end self-test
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

	/** <data dir>/citation-graph/status.json — what the last start registered; for support and smoke tests. */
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
		}
		this._tabs.clear();
		clearTimeout(this._refreshTimer);
		if (this._notifierID) Zotero.Notifier.unregisterObserver(this._notifierID);
		this._notifierID = null;
		for (let menuID of this._menuIDs) Zotero.MenuManager.unregisterMenu(menuID);
		this._menuIDs = [];
		if (this._paneID) Zotero.ItemPaneManager.unregisterSection(this._paneID);
		this._paneID = null;
		this._sections.clear();
		if (this._prefPaneID) Zotero.PreferencePanes.unregister(this._prefPaneID);
		this._prefPaneID = null;
		for (let win of this._windows) this.onMainWindowUnload(win);
		delete Zotero.CitationGraph;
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
	},

	onLibraryViewUnload(win, libraryView) {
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

	registerSection() {
		this._paneID = Zotero.ItemPaneManager.registerSection({
			paneID: "citation-graph",
			pluginID: this.pluginID,
			header: { l10nID: "citation-graph-section-header", icon: this.rootURI + "content/icons/section16.svg", darkIcon: this.rootURI + "content/icons/section16-dark.svg" },
			sidenav: { l10nID: "citation-graph-section-sidenav", icon: this.rootURI + "content/icons/section20.svg", darkIcon: this.rootURI + "content/icons/section20-dark.svg" },
			sectionButtons: [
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
				body.replaceChildren();
				this._sections.delete(body);
			},
			onItemChange: ({ body, item, setEnabled }) => {
				if (body && body._cgItemID !== item?.id) {
					body._cgItemID = item?.id;
					body._cgToken = (body._cgToken || 0) + 1;
					body.replaceChildren();
				}
				setEnabled(!!item && item.isRegularItem());
			},
			onRender: ({ body }) => {
				body.classList.add("citation-graph-section");
			},
			onAsyncRender: async ({ body, item, setSectionSummary }) => {
				if (item && item.isRegularItem()) await this.renderSection(body, item, setSectionSummary);
			}
		});
		if (!this._paneID) this.log("item pane section was rejected");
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
			notify: (event, type, ids) => {
				if (this._shuttingDown) return;
				// Invalidate cached pages immediately, even during a long import.
				for (const entry of this._tabs.values()) entry.overviewIndex = null;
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

	statusOf(item) {
		return CitationGraphModel.statusOf(item);
	},

	async setStatus(itemIDs, status) {
		return CitationGraphModel.setStatus([].concat(itemIDs), status);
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
		await CitationGraphResolver.clear();
		await CitationGraphDesk.clearThumbs();
		this.refreshViews();
	},

	// ------------------------------------------------------------------ the tab
	async openGraphForSelection(win = null, libraryView = null) {
		return this.openGraph(this.scopeForSelection(win, libraryView), { win });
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

	/**
	 * Shows the view of a scope: the tab that exists for it, or a new one.
	 * @param {object} scope
	 * @param {Object} [options]
	 * @param {boolean} [options.select] - bring the tab to the front (default true)
	 * @param {string} [options.focus] - an item to select and centre in the view
	 * @param {boolean} [options.detail] - open a deliberate subset directly
	 */
	async openGraph(scope, { select = true, focus = null, win = null, detail = false } = {}) {
		if (!scope || this._shuttingDown) {
			return null;
		}
		const key = JSON.stringify(scope);
		// A second request waits for the first tab to finish opening, then reuses it.
		if (this._opening.has(key)) {
			await this._opening.get(key);
			return this.openGraph(scope, { select, focus, win, detail });
		}
		for (const [tabID, open] of this._tabs) {
			if (open.key !== key || (win && open.win !== win)) {
				continue;
			}
			if (select) {
				open.win.Zotero_Tabs.select(tabID);
				open.win.focus();
			}
			if (focus) {
				this.post(open.iframe, { cg: "select", ids: [focus], centre: true });
			}
			else if (detail && !open.detail) {
				open.detail = true;
				this.post(open.iframe, { cg: "refresh" });
			}
			return tabID;
		}
		let opening = this.createGraphTab(scope, key, { select, focus, win, detail });
		this._opening.set(key, opening);
		try {
			return await opening;
		}
		finally {
			this._opening.delete(key);
		}
	},

	async createGraphTab(scope, key, { select, focus, win = null, detail }) {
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
		if (detail || focus) entry.detail = true;
		this._tabs.set(tab.id, entry);
		this.attachHost(entry.iframe, this.makeHost(tab.id, entry));
		this.rememberTabs();
		return tab.id;
	},

	finishTab(entry) {
		entry.closed = true;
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

	/** The contents of a tab: the canvas, a splitter, and Zotero's item pane for the selected paper. */
	buildTab(win, tab, scope) {
		let doc = win.document;
		let box = doc.createXULElement("hbox");
		box.className = "citation-graph-tab";
		box.setAttribute("flex", "1");

		let iframe = this.createFrame(doc);
		iframe.setAttribute("flex", "1");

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
		box.append(iframe, splitter, pane, sidenav);            // the rail stays when the pane is closed, as in the library
		tab.container.appendChild(box);

		details.tabID = tab.id;
		// Not "library": the pane of a tab keeps its own pinned section instead of sharing the library's
		details.tabType = this.TAB_TYPE;
		details.sidenav = sidenav;
		// In a narrow window the canvas needs the room: the pane starts closed there
		let open = this.pref("paneOpen", true) !== false && win.innerWidth >= 1100;
		pane.collapsed = !open;
		splitter.setAttribute("state", open ? "" : "collapsed");
		// Remember the width the user dragged the pane to
		splitter.addEventListener("command", () => {
			let width = Math.round(pane.getBoundingClientRect().width);
			if (width > 0) this.setPref("paneWidth", width);
		});
		let entry = { tabID: tab.id, win, iframe, scope, pane, splitter, deck, details, message, text, sidenav, selected: [] };
		entry.autoClosed = !open && this.pref("paneOpen", true) !== false;
		entry.onResize = () => this.resizeTabPane(entry);
		win.addEventListener("resize", entry.onResize);
		// The rail's own first button shows and hides the pane (in the library Zotero's <item-pane> does that)
		sidenav.addEventListener("command", (event) => {
			if (event.target && event.target.dataset && event.target.dataset.action === "toggle-pane") this.togglePane(entry);
		});
		return entry;
	},

	/** Give the canvas more space in a narrow window; restore the pane when it widens. */
	resizeTabPane(entry) {
		let narrow = entry.win.innerWidth < 1100;
		if (narrow && !entry.pane.collapsed) {
			entry.autoClosed = true;
			this.togglePane(entry, false);
		}
		else if (!narrow && entry.autoClosed) {
			entry.autoClosed = false;
			this.togglePane(entry, true);
		}
	},

	/** Zotero's item pane shows the paper selected on the canvas; a line of text when it is none or several. */
	async showSelection(entry, ids) {
		let token = entry.selectionToken = (entry.selectionToken || 0) + 1;
		entry.selected = ids.map(String);
		let items = Zotero.Items.get(ids.map(id => parseInt(id))).filter(Boolean);
		try {
			if (items.length === 1) {
				let item = items[0];
				entry.details.editable = item.isEditable() && !item.deleted;
				entry.details.item = item;
				entry.deck.selectedPanel = entry.details;
				await entry.details.render();
				if (token !== entry.selectionToken) return;
				// In this tab the question is how the paper relates to the others: its "Citations" section
				// is pinned, so it is what the pane shows first for every paper (Info is one click away)
				if (!entry.pinned && this._paneID) {
					entry.pinned = true;
					try {
						entry.details.pinnedPane = this._paneID;
						await entry.details.scrollToPane(this._paneID, "instant");
					}
					catch (e) {
						Zotero.logError(e);
					}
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

	/** Gives a page the API it talks to and (re)starts it — at once if it has reported ready, otherwise when it does. */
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
		for (let item of items || []) {
			if (item.separator) {
				parent.appendChild(doc.createXULElement("menuseparator"));
				continue;
			}
			if (item.items) {
				let menu = doc.createXULElement("menu");
				menu.setAttribute("label", String(item.label));
				let submenu = doc.createXULElement("menupopup");
				this.buildMenuItems(doc, submenu, item.items, String(item.label), onChoose);
				menu.appendChild(submenu);
				parent.appendChild(menu);
				continue;
			}
			let entry = doc.createXULElement("menuitem");
			entry.setAttribute("label", String(item.label));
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
			return { id: String(item.id), title, label };
		};
		const notes = Zotero.Items.get(paper.getNotes());
		await Zotero.Items.loadDataTypes(notes, ["itemData"]);
		const collections = paper.getCollections().map(id => ({
			id: String(id), title: this.collectionPath(Zotero.Collections.get(id))
		}));
		return {
			cites: cites.map(describe),
			citedBy: citedBy.map(describe),
			notes: notes.map(note => ({ id: String(note.id), title: note.getNoteTitle() || "Untitled Note" })),
			collections: collections.sort((a, b) => a.title.localeCompare(b.title))
		};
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

	/** The item-type icons of Zotero as data URLs, so that a paper looks the same on the canvas as in the item list. */
	async itemIcons(types) {
		let out = {};
		let kebab = t => String(t).replace(/[^A-Za-z]/g, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
		for (let type of [...new Set(types)].slice(0, 60)) {
			try {
				let load = async theme => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await Zotero.File.getContentsFromURLAsync(`chrome://zotero/skin/item-type/16/${theme}/${kebab(type)}.svg`))}`;
				out[type] = { light: await load("light"), dark: await load("dark") };
			}
			catch (e) {
				// an item type without an icon of its own: the page draws a plain document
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
					for (const element of [entry.pane, entry.splitter, entry.sidenav]) element.hidden = entry.limited;
					const selected = entry.selected.filter(id => entry.itemIDs.has(id));
					if (!selected.length || selected.length !== entry.selected.length) await self.showSelection(entry, selected);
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
				let focus = entry.focus;
				entry.focus = null;
				return {
					version: self.version,
					fontSize: style.fontSize,
					fontFamily: style.fontFamily,
					density: root.getAttribute("zoteroUIDensity") || "comfortable",
					platform: Zotero.isMac ? "mac" : Zotero.isWin ? "win" : "linux",
					paneOpen: !entry.pane.collapsed,
					focus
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
			navigate(sourceID, kind, targetID, preferLocal) {
				return self.navigate(entry, sourceID, kind, targetID, preferLocal);
			},
			showInLibrary(itemID) {
				const paper = self.sourcePaper(entry, itemID);
				return self.showFromGraph(entry, paper.id, paper.id);
			},
			async setStatus(ids, status) {
				const list = await checkWrite(ids);
				const skipped = Zotero.Items.get(list).filter(item => !item.isEditable()).length;
				const changed = await self.setStatus(list, status ? String(status) : null);
				if (skipped) self.post(iframe, { cg: "notice", message: `Changed ${changed} of ${list.length} items. ${skipped} are read-only.` });
				return graph();
			},
			menu(items, x, y) {
				return self.showMenu(iframe, items, x, y);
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
	/** Create an item-pane element with optional class and text. */
	sectionElement(doc, tag, className, text) {
		let element = doc.createElement(tag);
		if (className) element.className = className;
		if (text !== undefined) element.textContent = text;
		return element;
	},

	/** Append a heading and one keyboard-accessible row for each library item. */
	appendSectionItems(body, labelID, items, onSelect) {
		let element = (tag, className, text) => this.sectionElement(body.ownerDocument, tag, className, text);
		body.appendChild(element("div", "cg-subhead", this.string(labelID, { count: items.length })));
		for (let item of items) {
			let row = element("div", "row");
			row.dataset.item = String(item.id);
			let button = element("div", "box keyboard-clickable");
			button.setAttribute("tabindex", "0");
			button.setAttribute("role", "button");
			let icon = element("span", "icon icon-css icon-item-type");
			icon.dataset.itemType = item.itemType;
			let label = element("span", "label");
			label.append(element("span", "cg-title", item.getField("title") || "—"));
			let creator = item.getField("firstCreator");
			let year = CitationGraphResolver.meta(item).year;
			label.append(element("span", "cg-meta", [creator, year].filter(Boolean).join(" ")));
			button.append(icon, label);
			button.addEventListener("click", () => onSelect(item));
			button.addEventListener("keydown", (event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onSelect(item);
				}
			});
			row.append(button);
			body.appendChild(row);
		}
	},

	/**
	 * "Citations" in the item pane: the library items the selected item builds on and those building
	 * on it, as rows like the ones of Zotero's own Related section. Drawn straight into the pane.
	 */
	async renderSection(body, item, setSectionSummary) {
		let doc = body.ownerDocument;
		body._cgItemID = item.id;
		let token = (body._cgToken = (body._cgToken || 0) + 1);
		let info = await CitationGraphModel.neighbours(item);
		if (token !== body._cgToken) return;                 // another item was selected meanwhile
		let h = (tag, className, text) => this.sectionElement(doc, tag, className, text);
		body.replaceChildren();
		// Zotero can retain detached item-pane rows. Keep only the tab ID in
		// their listeners so a closed tab's browser and Desk can be collected.
		const tabID = this.tabOf(body)?.tabID;
		const go = async target => {
			const tab = this._tabs.get(tabID);
			// A refresh can start while this row is still visible. Check both
			// the source paper and the relationship again before navigating.
			const active = () => body.isConnected && body._cgItemID === item.id && !item.deleted &&
				(!tabID || (tab && !tab.closed && tab.selected.length === 1 && tab.selected[0] === String(item.id)));
			if (!active() || target.deleted) return;
			const current = await CitationGraphModel.neighbours(item);
			if (!active() || target.deleted) return;
			const linked = other => other.id === target.id && other.libraryID === item.libraryID;
			if (!current.cites.some(linked) && !current.citedBy.some(linked)) {
				await this.renderSection(body, item, setSectionSummary);
				return;
			}
			const id = String(target.id);
			if (tab?.itemIDs?.has(id)) this.post(tab.iframe, { cg: "select", ids: [id], centre: true });
			else if (tab) this.showFromGraph(tab, item.id, target.id).catch(e => Zotero.logError(e));
			else this.selectItem(target.id, body.ownerDocument.defaultView).catch(e => Zotero.logError(e));
		};
		let list = (labelID, items) => this.appendSectionItems(body, labelID, items, target => go(target).catch(e => Zotero.logError(e)));
		if (!info.resolved) {
			body.appendChild(h("div", "cg-note", this.string(info.incomplete ? "citation-graph-section-incomplete" : "citation-graph-section-unknown")));
			if (info.citedBy.length) list("citation-graph-section-cited-by", info.citedBy);
			let button = h("button", "cg-lookup", this.string("citation-graph-section-lookup"));
			button.addEventListener("click", async () => {
				button.disabled = true;
				try {
					await this.fetchItems([item], { force: true });
					if (token === body._cgToken) await this.renderSection(body, item, setSectionSummary);
				}
				catch (e) {
					// fetchItems has already reported the error in the progress window.
					button.disabled = false;
				}
			});
			body.appendChild(button);
			setSectionSummary("");
			return;
		}
		list("citation-graph-section-cites", info.cites);
		list("citation-graph-section-cited-by", info.citedBy);
		if (info.outside.length) {
			// The references that are not items: their titles are looked up when asked for
			let more = h("div", "row");
			let box = h("div", "box keyboard-clickable cg-more");
			box.setAttribute("tabindex", "0");
			box.setAttribute("role", "button");
			box.append(h("span", "label", this.string("citation-graph-section-outside", { count: info.outside.length })));
			more.append(box);
			body.appendChild(more);
			let show = async () => {
				if (token !== body._cgToken || box.hasAttribute("aria-busy")) return;
				box.setAttribute("aria-busy", "true");
				box.replaceChildren(h("span", "label", this.string("citation-graph-section-outside-loading")));
				let works = [];
				try {
					works = (await CitationGraphResolver.lookupWorks(info.outside.slice(0, 150))).filter(w => w.title);
				}
				catch (e) {
					Zotero.logError(e);
				}
				if (token !== body._cgToken) return;
				let head = h("div", "cg-subhead", this.string("citation-graph-section-outside-head", { count: works.length }));
				more.replaceWith(head);
				let anchor = head;
				for (let w of works.sort((a, b) => (a.year || 0) - (b.year || 0))) {
					let row = h("div", "row");
					let item = h("div", "box keyboard-clickable");
					item.setAttribute("tabindex", "0");
					item.setAttribute("role", "link");
					let label = h("span", "label");
					label.append(h("span", "cg-title", w.title));
					label.append(h("span", "cg-meta", [(w.authors || []).map(a => a.split(" ").pop()).join(", ") + (w.more ? " et al." : ""), w.year].filter(Boolean).join(" ")));
					item.append(label);
					const open = () => this.openURL(w.doi ? `https://doi.org/${w.doi}` : w.id);
					item.addEventListener("click", open);
					item.addEventListener("keydown", event => {
						if (event.key === "Enter") open();
					});
					row.append(item);
					anchor.after(row);
					anchor = row;
				}
			};
			box.addEventListener("click", show);
			box.addEventListener("keydown", (event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					show();
				}
			});
		}
		let date = info.lookedUp ? new Date(info.lookedUp).toLocaleDateString() : "";
		body.appendChild(h("div", "cg-note", this.string("citation-graph-section-footer", {
			references: info.references, citations: info.citations, sources: info.sources.join(", ") || "—", date
		})));
		setSectionSummary(this.string("citation-graph-section-summary", { cites: info.cites.length, citedBy: info.citedBy.length }));
	},

	/** The graph tab an element of the main window sits in, if any. */
	tabOf(element) {
		let pane = element.closest && element.closest(".citation-graph-pane");
		if (!pane) return null;
		return [...this._tabs.values()].find(t => t.pane === pane) || null;
	}
};
