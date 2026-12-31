/* Each library tab owns its item tree, optional panel and Reader. The panel has
 * two pages: the graph of the current list and one canvas of the library. Neither
 * changes the active library or replaces Zotero's own selection model. */
/* global CitationGraphModel, CitationGraphDesk, CitationGraphBoards, CitationGraphEditors, Zotero */
"use strict";

var CitationGraphLibraryPane = class {
	constructor(plugin, win, view, tree, layout) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.layout = layout;
		this.entry = null;                  // the graph of the current list
		this.canvas = null;                 // the board that is open in the Canvas tab
		this.onSelect = () => this.syncSelection();
		this.onRefresh = () => this.scheduleRefresh();
		this.onDrag = event => this.handleDrag(event);
	}

	get tab() {
		return this.layout.tab === "canvas" ? "canvas" : "graph";
	}

	/** The page the user sees. It takes the turn to edit its file from any other page of that file. */
	get activeEntry() {
		return this.tab === "canvas" ? this.canvas : this.entry;
	}

	toggle() {
		if (this.table) this.close();
		else this.open();
	}

	open() {
		if (this.table || !this.tree.isConnected || !this.view.itemsView) return;
		const scope = this.scopeForTree(this.view.itemsView);
		if (!scope) return;
		this.table = this.view.itemsView;
		this.button = this.tree.ownerDocument.getElementById(this.view.tabID
			? this.plugin.BUTTON_ID + "-" + this.view.tabID : this.plugin.BUTTON_ID);
		this.button?.setAttribute("checked", "true");
		this.button?.setAttribute("aria-pressed", "true");
		this.layout.mount({
			onClose: () => this.close(), onOpenTab: () => this.openTab(),
			onTab: name => this.showTab(name), onNewCanvas: () => this.newCanvas()
		});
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
		this.button?.setAttribute("aria-pressed", "false");
		for (const remove of this.removeListeners || []) remove();
		this.removeListeners = [];
		clearTimeout(this.timer);
		this.refreshMetadata = false;
		this.release(this.entry);
		this.release(this.canvas);
		this.entry = this.canvas = this.table = null;
		this.plugin.libraryColours.clear(this.view);
		this.layout.unmount();
		this.tabChanged();
	}

	// Take the final snapshot of a page before its frame goes.
	release(entry) {
		if (entry) CitationGraphEditors.flush(entry, true);
	}

	// ------------------------------------------------------------------ the two tabs
	async showTab(name) {
		if (!this.table || name === this.tab) return;
		this.layout.showTab(name);
		// The page that comes to the front takes its turn to edit.
		this.tabChanged();
		if (name === "canvas") await this.openCanvasTab();
		else this.refresh();
	}

	/** The canvas that was open last in this library, once the tab is shown. */
	openCanvasTab() {
		// A change of collection and a click on the tab can ask at the same time.
		this.findingCanvas ||= this.findCanvas().finally(() => { this.findingCanvas = null; });
		return this.findingCanvas;
	}

	async findCanvas() {
		const libraryID = this.libraryID;
		if (this.canvas?.board.libraryID === libraryID || !libraryID) return;
		const remembered = this.layout.sizes.boards?.[libraryID];
		const boards = await CitationGraphBoards.list(libraryID);
		const board = boards.find(entry => entry.id === remembered) || boards[0] || null;
		if (!this.table || libraryID !== this.libraryID || this.canvas?.board.libraryID === libraryID) return;
		this.mountCanvas(board);
	}

	get libraryID() {
		return this.entry?.libraryID ?? null;
	}

	/** Shows a board in the Canvas tab and returns its page entry. */
	async showBoard(board) {
		if (!this.table) return null;
		const current = this.canvas?.board;
		if (current?.libraryID !== board.libraryID || current.id !== board.id) this.mountCanvas(board);
		if (this.tab !== "canvas") {
			this.layout.showTab("canvas");
			this.tabChanged();
		}
		return this.canvas;
	}

	async newCanvas() {
		const libraryID = this.libraryID;
		const board = libraryID && await this.plugin.newBoard(this.win, libraryID);
		if (board) await this.showBoard(board);
	}

	mountCanvas(board, reloaded = null) {
		const previous = this.canvas;
		if (previous) {
			this.release(previous);
			for (const type of ["dragover", "drop"]) previous.iframe.removeEventListener(type, this.onDrag, true);
		}
		this.canvas = null;
		if (board) {
			const { plugin, win } = this;
			const iframe = plugin.createFrame(win.document);
			const entry = this.canvas = {
				iframe, win, libraryPane: this, ...plugin.canvasFields({ ...board }),
				selected: [], selectionToken: 0, itemIDs: new Set(), libraryID: board.libraryID
			};
			// A page that is loaded again keeps the papers Zotero has given it.
			for (const id of reloaded?.added || []) entry.added.add(id);
			entry.pendingDrops = reloaded?.pendingDrops;
			for (const type of ["dragover", "drop"]) iframe.addEventListener(type, this.onDrag, true);
			plugin.attachHost(iframe, plugin.makeHost(null, entry), entry.session);
			this.layout.sizes.boards = { ...this.layout.sizes.boards, [board.libraryID]: board.id };
			this.layout.save();
		}
		this.layout.setFrame("canvas", this.canvas?.iframe || null);
		this.layout.setBoard(board?.name || "");
		this.tabChanged();
	}

	// Another page is in front now, and the list beside the tree marks another board.
	tabChanged() {
		CitationGraphEditors.changed(this.plugin, this.win);
		this.plugin._canvasLists?.get(this.view)?.render();
	}

	canvasRenamed(entry) {
		if (entry === this.canvas) this.layout.setBoard(entry.board.name);
	}

	/** The board was deleted. Show the next one of the library, or the offer for a first. */
	closeCanvas(entry) {
		if (entry !== this.canvas) return;
		this.mountCanvas(null);
		this.canvas = null;
		if (this.tab === "canvas") this.openCanvasTab().catch(error => Zotero.logError(error));
	}

	boardsChanged() {
		// A first board, or one found from an earlier version, fills the empty tab.
		if (this.table && this.tab === "canvas" && !this.canvas) this.openCanvasTab().catch(error => Zotero.logError(error));
	}

	// ------------------------------------------------------------------ the graph of the current list
	refreshLibrary(except, libraries) {
		const entry = this.entry;
		if (entry && entry.iframe !== except && (!libraries || libraries.has(entry.libraryID))) this.scheduleRefresh(true);
		const canvas = this.canvas;
		if (canvas?.iframe._cgReady && canvas.iframe !== except && (!libraries || libraries.has(canvas.libraryID))) {
			this.plugin.post(canvas.iframe, { cg: "refresh" });
		}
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

	/** Only the graph follows the collection. A canvas stays while the list changes. */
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
		this.layout.setFrame("graph", iframe);
		plugin.attachHost(iframe, plugin.makeHost(null, entry), entry.session);
		CitationGraphEditors.changed(plugin, win);
		// Another library has canvases of its own.
		if (this.canvas && this.canvas.board.libraryID !== entry.libraryID) this.mountCanvas(null);
		if (this.tab === "canvas") this.openCanvasTab().catch(error => Zotero.logError(error));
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
		if (entry === this.canvas) {
			entry.activeView = "desk";
			this.plugin.canvasReady(entry);
			return;
		}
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
		if (entry === this.canvas) return this.selectCards(entry, ids);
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

	/** A card can show a paper from any collection. The list follows where it
	 * holds that paper and keeps its own selection where it does not. The PDF
	 * and the item pane follow the card either way. */
	async selectCards(entry, ids) {
		entry.selected = ids.map(String);
		const listed = this.entry?.resultIDs;
		const rows = ids.filter(id => listed?.has(id));
		if (rows.length && rows.length === ids.length && rows.join() !== this.selectedPapers().join()) {
			await this.selectKeepingFocus(entry, rows);
		}
		if (entry !== this.canvas || ids.length !== 1 || rows.length) return;
		const paper = Zotero.Items.get(ids[0]);
		if (paper) this.plugin._libraryReaders.get(this.view)?.showElsewhere(paper);
	}

	/** Explicit navigation from a card to its paper in the library. */
	showInLibrary(id) {
		return this.win.ZoteroPane.selectItem(id);
	}

	async openPDF(id, pageIndex) {
		const reader = this.plugin._libraryReaders.get(this.view);
		if (!reader) return this.plugin.openPDF(id, pageIndex, this.win);
		await reader.openPaper(Zotero.Items.get(id), pageIndex);
		return true;
	}

	// ------------------------------------------------------------------ papers onto the canvas
	handleDrag(event) {
		const entry = this.canvas;
		const transfer = event.dataTransfer;
		if (!entry?.activeView || !transfer?.types.includes("zotero/item")) return;
		event.preventDefault();
		event.stopPropagation();
		transfer.dropEffect = "copy";
		if (event.type !== "drop") return;

		// Resolve child rows to parents. A drop shows a paper of this library
		// on the board. It never imports or moves a library item.
		const keys = transfer.getData("zotero/item").split(",").map(Number).filter(Number.isSafeInteger);
		const ids = this.plugin.allowPapers(entry, Zotero.Items.get(keys));
		if (!ids.length) return;
		const bounds = entry.iframe.getBoundingClientRect();
		const local = event.view === entry.iframe.contentWindow;
		const x = event.clientX - (local ? 0 : bounds.left);
		const y = event.clientY - (local ? 0 : bounds.top);
		this.plugin.dropOnBoard(entry, ids, x, y);
	}

	/** Add Paper on the canvas takes the papers that are selected in Zotero's list. */
	addSelection(entry) {
		if (entry !== this.canvas || !this.table) return [];
		return this.plugin.allowPapers(entry, this.table.getSelectedItems());
	}

	async openTab() {
		const entry = this.activeEntry;
		if (!entry?.activeView || this.opening) return;
		this.opening = true;
		try {
			CitationGraphEditors.flush(entry);
			await CitationGraphDesk.flush();
			if (entry !== this.activeEntry) return;
			if (entry.board) {
				await this.plugin.openCanvas(entry.board, { win: this.win });
				return;
			}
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
		if (entry === this.canvas) this.mountCanvas({ ...entry.board }, entry);
		// A page that is loaded again before it was ready passes on the view it was to show.
		else if (entry === this.entry) this.mountGraph(entry.scope, entry.key, entry.resultIDs, entry.activeView || entry.initialView);
	}
};
