/* The library panel follows one native item tree without changing the active library. */
/* global CitationGraphModel, CitationGraphDesk, CitationGraphEditors, Zotero */
"use strict";

var CitationGraphLibraryPane = class {
	constructor(plugin, win, view, tree, layout) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.layout = layout;
		this.entry = null;                  // the graph of the current list
		this.onSelect = () => this.syncSelection();
		this.onRefresh = () => this.scheduleRefresh();
	}

	/** The page the user sees. It takes the turn to edit its file from any other page of that file. */
	get activeEntry() {
		return this.entry;
	}

	toggle() {
		if (this.table) this.close();
		else this.open();
	}

	open() {
		if (this.table || !this.tree.isConnected || !this.view.itemsView) return;
		const scope = this.scopeForTree(this.view.itemsView);
		if (!scope) return;
		if (this.plugin.companion?.show(this) === false) return;
		this.table = this.view.itemsView;
		this.button = this.tree.ownerDocument.getElementById(this.view.tabID
			? this.plugin.BUTTON_ID + "-" + this.view.tabID : this.plugin.BUTTON_ID);
		this.button?.setAttribute("checked", "true");
		this.button?.setAttribute("aria-pressed", "true");
		this.layout.mount({ onClose: () => this.close(), onOpenTab: () => this.openTab() });
		this.observeTree();
		this.refresh();
		this.migrationNotice(this.layout.root).catch(error => Zotero.logError(error));
	}

	// Newer trees expose event bindings. The older tree sends the same
	// events through addListener. Only subscribe while the pane is visible.
	observeTree() {
		this.removeListeners = [];
		for (const [name, callback] of [["select", this.onSelect], ["refresh", this.onRefresh]]) {
			const binding = name === "select" ? this.table.onSelect : this.table.onRefresh;
			if (binding?.addListener) {
				binding.addListener(callback);
				this.removeListeners.push(() => binding.removeListener(callback));
			}
			else if (this.table.addListener) {
				this.table.addListener(name, callback);
				this.removeListeners.push(() => this.table.removeListener(name, callback));
			}
		}
	}

	close() {
		this.button?.removeAttribute("checked");
		this.button?.setAttribute("aria-pressed", "false");
		for (const remove of this.removeListeners || []) remove();
		this.removeListeners = [];
		clearTimeout(this.timer);
		this.refreshMetadata = false;
		this.release(this.entry);
		this.entry = this.table = null;
		this.plugin.libraryColours.clear(this.view);
		this.layout.unmount();
		CitationGraphEditors.changed(this.plugin, this.win);
	}

	// Take the final snapshot of a page before its frame goes.
	release(entry) {
		if (entry) CitationGraphEditors.flush(entry, true);
	}

	// Another window can show the notice or this panel can close during the file read.
	async migrationNotice(root) {
		const { plugin, layout } = this;
		const shown = () => plugin.pref("migrationNoticeShown", false);
		if (!root || shown() || !await CitationGraphDesk.hasEarlierWork()) return;
		if (root !== layout.root || shown()) return;
		layout.showMigration(() => plugin.openURL("https://github.com/julianschelb/zotero-paper-canvas/releases/latest"));
		plugin.setPref("migrationNoticeShown", true);
	}

	// ------------------------------------------------------------------ the graph of the current list
	refreshLibrary(except, libraries) {
		const entry = this.entry;
		if (entry && entry.iframe !== except && (!libraries || libraries.has(entry.libraryID))) this.scheduleRefresh(true);
	}

	scheduleRefresh(metadata = false) {
		if (!this.table) return;
		// A sort, an item edit and several collection notifications can
		// arrive in one burst. Always read the final native result set.
		this.refreshMetadata ||= metadata;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.refresh(), 90);
	}

	// The scope is that of the list the panel shows. While Zotero changes the
	// collection, its tree can name the next one before the list holds its items.
	// A multi-collection result has no single parent. Use the library as
	// its grouping root, but never combine papers from different libraries.
	scopeForTree(table = this.table) {
		const rows = table.collectionTreeRows || [table.collectionTreeRow].filter(Boolean);
		if (table.viewMode === "duplicates" || rows.some(row => row.isTrash?.() || row.isDuplicates?.())) return null;
		if (!rows.length) return this.plugin.scopeForSelection(this.win, this.view);
		if (rows.length === 1) return this.plugin.scopeForRows(rows);
		const libraries = new Set(rows.map(row => row.ref?.libraryID));
		const [libraryID] = libraries;
		return libraryID && libraries.size === 1 ? { type: "library", libraryID } : null;
	}

	refresh() {
		if (!this.table || this.plugin._shuttingDown) return;
		const scope = this.scopeForTree();
		if (!scope) {
			this.close();
			return;
		}

		// The native result set includes off-screen rows. Expanding a PDF or
		// note must not create a new paper.
		const items = this.plugin.topLevel(this.table.getSortedItems());
		const ids = new Set(items.map(item => item.id));
		const key = CitationGraphModel.scopeKey(scope);
		const entry = this.entry;
		if (!entry || entry.key !== key) {
			// A page that was replaced before it was ready passes on the view it was to show.
			this.mountGraph(scope, key, ids, entry?.activeView || entry?.initialView);
			return;
		}
		const changed = ids.size !== entry.resultIDs.size || items.some(item => !entry.resultIDs.has(item.id));
		if (changed || this.refreshMetadata) {
			this.refreshMetadata = false;
			entry.resultIDs = ids;
			this.plugin.post(entry.iframe, { cg: "refresh" });
		}
		this.syncSelection();
	}

	mountGraph(scope, key, resultIDs, initialView) {
		const { plugin, win } = this;
		this.refreshMetadata = false;
		this.release(this.entry);
		plugin.libraryColours.clear(this.view);
		const iframe = plugin.createFrame(win.document);
		const selected = this.selectedPapers();
		const entry = this.entry = {
			iframe, win, scope, key, libraryPane: this, resultIDs, detail: true,
			initialView, initialSelection: selected, selected, selectionToken: 0,
			itemIDs: new Set(), libraryID: this.libraryOf(scope)
		};
		this.layout.setFrame(iframe);
		plugin.attachHost(iframe, plugin.makeHost(null, entry), entry.session);
		CitationGraphEditors.changed(plugin, win);
	}

	// Zotero removed the pane's single-library getter. It throws while several
	// collections are selected, which is a result set this pane does show.
	libraryOf(scope) {
		return scope.type === "collection" ? Zotero.Collections.get(scope.id)?.libraryID : scope.libraryID;
	}

	selectedPapers() {
		return this.plugin.topLevel(this.table.getSelectedItems()).map(item => String(item.id));
	}

	ready(entry, view) {
		if (this.entry !== entry || !["graph", "timeline"].includes(view)) return;
		entry.activeView = view;
		this.layout.setView(view);
		this.syncSelection(true);
	}

	colours(entry, json) {
		if (this.entry !== entry || typeof json !== "string") return;
		const groups = JSON.parse(json);
		if (!Array.isArray(groups) || groups.length > entry.itemIDs.size) return;
		this.plugin.libraryColours.update(this.view, this.tree,
			groups.filter(group => Array.isArray(group) && entry.itemIDs.has(group[0])));
	}

	// ------------------------------------------------------------------ selection
	syncSelection(force = false) {
		const entry = this.entry;
		if (!entry?.activeView || entry.closed) return;
		const ids = this.selectedPapers();
		const changed = ids.join() !== entry.selected.join();
		if (!force && !changed) return;
		entry.selected = ids;
		entry.selectionToken++;
		const missing = ids.find(id => !entry.itemIDs.has(id) && entry.resultIDs.has(Number(id)));
		if (missing && entry.ranked && changed) this.scheduleRefresh(true);
		this.plugin.post(entry.iframe, { cg: "librarySelection", ids, heard: entry.heard || 0 });
	}

	async selectRows(entry, ids) {
		if (this.entry !== entry || !entry.activeView) return;
		if (ids.some(id => !entry.resultIDs.has(id))) return;
		if (ids.join() === this.selectedPapers().join()) return;
		entry.selected = ids.map(String);
		entry.selectionToken++;
		// selectItems stays in this particular tree. Global navigation could
		// otherwise switch tabs or discard an active search.
		if (!ids.length) this.table.selection.clearSelection();
		// Do not let Zotero clear a quick search when results change mid-click.
		else await this.selectKeepingFocus(entry, ids);
		if (entry === this.entry) this.syncSelection();
	}

	// Some versions of Zotero give their list the focus with a selection. A
	// selection that was made in the panel leaves the keyboard in the panel.
	async selectKeepingFocus(entry, ids) {
		const doc = this.win.document;
		const inPanel = doc.activeElement === entry.iframe;
		await this.table.selectItems(ids, true);
		if (inPanel && doc.activeElement !== entry.iframe && entry.iframe.isConnected) entry.iframe.focus();
	}

	async openPDF(id, pageIndex) {
		const reader = this.plugin._libraryReaders.get(this.view);
		if (!reader) return this.plugin.openPDF(id, pageIndex, this.win);
		await reader.openPaper(Zotero.Items.get(id), pageIndex);
		return true;
	}

	async openTab() {
		const entry = this.activeEntry;
		if (!entry?.activeView || this.opening) return;
		this.opening = true;
		try {
			CitationGraphEditors.flush(entry);
			await CitationGraphDesk.flush();
			if (entry !== this.activeEntry) return;
			const handoff = {
				initialView: entry.activeView, initialSelection: entry.selected.slice(),
				groupOrder: new Set(entry.groupOrder),
				resultIDs: new Set(entry.resultIDs)
			};
			await this.plugin.openGraph(entry.scope, { win: this.win, detail: true, handoff });
		}
		finally {
			this.opening = false;
		}
	}

	/** Another editor saved this page's file. Load it again in place. */
	reload(entry) {
		// A page that is loaded again before it was ready passes on the view it was to show.
		if (entry === this.entry) this.mountGraph(entry.scope, entry.key, entry.resultIDs, entry.activeView || entry.initialView);
	}
};
