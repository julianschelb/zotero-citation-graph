/* Each library tab owns its item tree, optional graph and Reader. The graph
 * never changes the active library or replaces Zotero's own selection model. */
/* global CitationGraphModel, CitationGraphDesk, CitationGraphLibraryTabs, Zotero */
"use strict";

var CitationGraphLibraryPane = class {
	constructor(plugin, win, view, tree, layout) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.layout = layout;
		this.onSelect = () => this.syncSelection();
		this.onRefresh = () => this.scheduleRefresh();
		this.onDrag = event => this.handleDrag(event);
	}

	toggle() {
		if (this.entry) this.close();
		else this.open();
	}

	open() {
		if (this.entry || !this.tree.isConnected || !this.view.itemsView) return;
		this.table = this.view.itemsView;
		this.button = this.tree.ownerDocument.getElementById(this.view.tabID
			? this.plugin.BUTTON_ID + "-" + this.view.tabID : this.plugin.BUTTON_ID);
		this.button?.setAttribute("checked", "true");
		this.observeTree();
		this.refresh();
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
		for (const remove of this.removeListeners || []) remove();
		this.removeListeners = [];
		this.detach();
		this.table = null;
	}

	detach() {
		clearTimeout(this.timer);
		this.refreshMetadata = false;
		const entry = this.entry;
		if (!entry) return;
		CitationGraphLibraryTabs.flush(entry, true);
		this.entry = null;
		this.plugin.libraryColours.clear(this.view);
		this.layout.unmount();
		CitationGraphLibraryTabs.changed(this.plugin, this.win);
	}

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

	// A multi-collection result has no single parent. Use the library as
	// its grouping root, but never combine papers from different libraries.
	scopeForTree() {
		const rows = this.table.collectionTreeRows || [this.table.collectionTreeRow].filter(Boolean);
		if (this.table.viewMode === "duplicates" || rows.some(row => row.isTrash?.() || row.isDuplicates?.())) return null;
		if (rows.length <= 1) return this.plugin.scopeForSelection(this.win, this.view);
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
		// note must neither create a new paper nor change the saved Desk.
		const items = this.plugin.topLevel(this.table.getSortedItems());
		const ids = new Set(items.map(item => item.id));
		const key = CitationGraphModel.scopeKey(scope);
		const entry = this.entry;
		if (!entry || entry.key !== key) {
			const previous = entry?.activeView;
			this.detach();
			this.mount(scope, key, ids, previous);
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

	mount(scope, key, resultIDs, initialView) {
		const { plugin, win } = this;
		const iframe = plugin.createFrame(win.document);
		const selected = this.selectedPapers();
		const entry = this.entry = {
			iframe, win, scope, key, libraryPane: this, resultIDs, detail: true,
			initialView, initialSelection: selected, selected, selectionToken: 0,
			itemIDs: new Set(), libraryID: this.libraryOf(scope)
		};
		this.layout.mount(iframe, { onClose: () => this.close(), onOpenTab: () => this.openTab() });
		for (const type of ["dragover", "drop"]) iframe.addEventListener(type, this.onDrag, true);
		const host = plugin.makeHost(null, entry);
		plugin.attachHost(iframe, host, entry.session);
		CitationGraphLibraryTabs.watch(plugin, win);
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
		if (this.entry !== entry || !["graph", "timeline", "desk"].includes(view)) return;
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
		this.plugin.post(entry.iframe, { cg: "librarySelection", ids });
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
		else await this.table.selectItems(ids, true);
		if (entry === this.entry) this.syncSelection();
	}

	async openPDF(id, pageIndex) {
		const reader = this.plugin._libraryReaders.get(this.view);
		if (!reader) return this.plugin.openPDF(id, pageIndex, this.win);
		await reader.openPaper(Zotero.Items.get(id), pageIndex);
		return true;
	}

	handleDrag(event) {
		const entry = this.entry;
		const transfer = event.dataTransfer;
		if (entry?.activeView !== "desk" || !transfer?.types.includes("zotero/item")) return;
		event.preventDefault();
		event.stopPropagation();
		transfer.dropEffect = "copy";
		if (event.type !== "drop") return;

		// Resolve child rows to parents, and keep only current, authorized
		// papers. A drop cannot silently import or move a library item.
		const keys = transfer.getData("zotero/item").split(",").map(Number).filter(Number.isSafeInteger);
		const items = this.plugin.topLevel(Zotero.Items.get(keys));
		const ids = items.map(item => String(item.id)).filter(id => entry.itemIDs.has(id));
		if (!ids.length) return;
		const bounds = entry.iframe.getBoundingClientRect();
		const local = event.view === entry.iframe.contentWindow;
		const x = event.clientX - (local ? 0 : bounds.left);
		const y = event.clientY - (local ? 0 : bounds.top);
		this.plugin.post(entry.iframe, { cg: "libraryDrop", ids, x, y });
	}

	async openTab() {
		const entry = this.entry;
		if (!entry?.activeView || this.opening) return;
		this.opening = true;
		try {
			CitationGraphLibraryTabs.flush(entry);
			await CitationGraphDesk.flush();
			if (entry !== this.entry) return;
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

	reload(entry) {
		if (this.entry !== entry) return;
		const { scope, key, resultIDs, activeView } = entry;
		this.detach();
		this.mount(scope, key, resultIDs, activeView);
	}
};
