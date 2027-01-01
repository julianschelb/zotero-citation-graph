/* One session owns the tab's active graph request, overview query, item
 * permissions and saved view. The graph page can only call graphHost's API.
 */
/* global CitationGraphModel, CitationGraphDesk, CitationGraphBoards, CitationGraphEditors, CitationGraphResolver, CitationGraphNativeColours, Zotero */
"use strict";

var CitationGraphTabSession = class {
	constructor(plugin, entry) {
		this.plugin = plugin;
		this.entry = entry;
		this.sequence = 0;
		this.searchRequest = 0;
		this.suggested = new Map();
		this.focus = entry.focus;
		this.lastEdit = 0;
	}

	get closed() {
		return this.entry.closed || this.plugin._shuttingDown;
	}

	async buildGraph(mode, focus) {
		if (this.closed) return null;
		const { entry } = this;
		const sequence = ++this.sequence;
		this.suggested.clear();

		// Refresh the current view until the user explicitly switches. Keep
		// navigation targets even when an import supersedes a pending render.
		if (mode === "detail" || mode === "overview") entry.detail = mode === "detail";
		if (Number.isSafeInteger(Number(focus)) && Number(focus) > 0) this.focus = Number(focus);
		const preferred = this.focus ? new Set([Number(this.focus)]) : new Set(this.selection || entry.selected?.map(Number));
		const display = entry.detail === false ? "overview" : "detail";
		const shouldCancel = () => this.closed || sequence !== this.sequence;
		// A canvas shows the papers on its board, whichever collections they are in.
		if (entry.board) await this.plugin.boardPapers(entry);
		if (shouldCancel()) return null;
		const data = await CitationGraphModel.build(entry.scope, { mode: display, shouldCancel, preferred, resultIDs: entry.resultIDs });
		if (!data || shouldCancel()) return null;

		// A PDF can veto closing while its annotations are being saved.
		// Keep the active graph, its permissions and its controls in that case.
		if (data.limited && entry.reader) {
			await this.plugin.setReader(entry, false);
			if (shouldCancel()) return null;
			if (entry.reader) {
				entry.detail = true;
				return null;
			}
		}

		// Only the winning response may change the tab's paper permissions.
		data.sequence = sequence;
		this.updateScope(data);
		if (entry.deck) await this.syncItemPane();
		if (shouldCancel()) return null;
		this.plugin.schedulePDFRead(entry);
		return data;
	}

	updateScope(data) {
		const { entry } = this;
		entry.overviewIndex = null;
		// Native filtering must not reassign the colours of remaining groups.
		if (entry.resultIDs && data.groups) {
			entry.groupOrder ||= new Set();
			for (const name of data.groups) entry.groupOrder.add(name);
			data.groups = [...entry.groupOrder];
		}
		if (data.limited) {
			this.selection ||= entry.selected?.map(Number);
			data.ranked = entry.ranked || data.total > data.limit;
		}
		else {
			this.selection = this.focus = null;
			entry.detail = true;
			entry.ranked = data.total > data.nodes.length;
		}
		entry.itemIDs = new Set(data.nodes.map(node => node.id));
		entry.count = data.limited ? data.total : data.nodes.length;
		entry.citationOnly = !!data.citationOnly;
		entry.limited = !!data.limited;
		entry.libraryID = data.libraryID;
		// The tab outlives a new name for its collection, library or single paper.
		// A canvas is named by its board, not by the papers on it.
		if (!entry.libraryPane && !entry.board && data.name && data.name !== entry.title) {
			entry.title = data.name;
			entry.win?.Zotero_Tabs?.rename?.(entry.tabID, data.name);
		}
	}

	async syncItemPane() {
		const { entry, plugin } = this;
		// Hide the pane in the overview without changing the saved width or visibility.
		if (this.closed) return;
		for (const element of [entry.pane, entry.splitter, entry.sidenav]) element.hidden = entry.limited;

		const selected = entry.selected.filter(id => entry.itemIDs.has(id));
		if (!selected.length || selected.length !== entry.selected.length) await plugin.showSelection(entry, selected);
		else plugin.refreshReader(entry);
	}

	searchScope(query, offset, limit, filters = {}, summaryRevision = null) {
		const { entry } = this;
		if (!entry.limited) throw new Error("This view no longer needs a smaller selection.");
		const request = ++this.searchRequest;
		const index = entry.overviewIndex ||= {};
		const shouldCancel = () => this.closed || request !== this.searchRequest || index !== entry.overviewIndex || !entry.limited;
		return CitationGraphModel.searchScope(entry.scope, String(query), {
			offset, limit, filters, index, summaryRevision, shouldCancel, resultIDs: entry.resultIDs
		});
	}

	async openSubset(ids, focus = false) {
		const { entry, plugin } = this;
		const results = entry.resultIDs;
		if (!entry.limited || !Array.isArray(ids) || ids.length > CitationGraphModel.MAX_SUBSET ||
			(results && ids.some(id => !results.has(Number(id)))) ||
			!await CitationGraphModel.checkIDsInScope(entry.scope, ids)) {
			throw new Error("The selection changed. Clear it and select papers again.");
		}
		const subset = plugin.scopeForItems(Zotero.Items.get(ids.map(Number)));
		if (this.closed || results !== entry.resultIDs || !entry.limited || !subset || subset.libraryID !== entry.libraryID || subset.itemIDs.length >= entry.count) {
			throw new Error("Please select fewer papers to draw this graph.");
		}
		return plugin.openGraph(subset, {
			win: entry.win, detail: true,
			focus: focus && ids.length === 1 ? String(subset.itemIDs[0]) : null
		});
	}

	// Recheck permissions even for a paper ID supplied by this plugin earlier.
	paperIDs(ids) {
		const list = [...new Set([].concat(ids || []).map(Number))];
		if (this.closed || list.some(id => !Number.isSafeInteger(id) || !this.entry.itemIDs?.has(String(id)))) {
			throw new Error("A selected paper is no longer in this view.");
		}
		return list;
	}

	paperID(value) {
		if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) {
			throw new Error("Invalid paper ID.");
		}
		return this.paperIDs(value)[0];
	}

	getSettings() {
		const { entry } = this;
		const doc = entry.iframe.ownerDocument;
		const root = doc.documentElement;
		const style = doc.defaultView.getComputedStyle(root);

		// A jump to a paper or a request to expand a preview is a one-time action.
		const { focus, graphOnly } = entry;
		if (focus) this.focus = focus;
		entry.focus = null;
		entry.graphOnly = false;
		return {
			version: this.plugin.version,
			sources: this.plugin.citationSources(),
			fontSize: style.fontSize,
			fontFamily: style.fontFamily,
			density: root.getAttribute("zoteroUIDensity") || "comfortable",
			// The page keeps its own copies until these arrive, and where one is missing.
			nativeColours: CitationGraphNativeColours.read(doc.defaultView),
			platform: Zotero.isMac ? "mac" : Zotero.isWin ? "win" : "linux",
			embedded: !!entry.libraryPane,
			// A graph and a canvas are separate pages. Each offers only its own views.
			views: entry.board ? ["desk"] : ["graph", "timeline"],
			board: entry.board ? { id: entry.board.id, name: entry.board.name } : null,
			libraryResults: !!entry.resultIDs,
			initialView: entry.initialView,
			initialSelection: entry.initialSelection,
			paneOpen: !entry.pane?.collapsed,
			readerAvailable: typeof Zotero.Reader?.openPreview === "function",
			readerOpen: !!entry.reader,
			focus, graphOnly
		};
	}

	loadState() {
		const { board, scope } = this.entry;
		this.desk ||= board ? CitationGraphBoards.session(board) : CitationGraphDesk.session(CitationGraphModel.scopeKey(scope));
		this.lastEdit = 0;
		// A page whose file is open elsewhere rests until it comes to the front.
		CitationGraphEditors.opened(this.plugin, this.entry);
		return this.desk.load();
	}

	recoveryWarning() {
		const retry = !!this.desk?.recovery;
		const recovery = retry && (this.desk.otherDrafts
			? "Several windows could not save. Retry before quitting Zotero to save this draft and keep the others as conflict copies in citation-graph/" + this.desk.store.folder + "."
			: "The last save failed. Your edits are in memory. Retry or save a copy before quitting Zotero.");
		return { retry, message: [recovery, this.desk?.warning, CitationGraphResolver.cacheReadError].filter(Boolean).join(" ") };
	}

	// When closing, the page sends a final synchronous snapshot after the tab
	// is marked closed. A delayed autosave must never replace that snapshot.
	async saveState(json, edit, closing = false) {
		if (this.entry.suspended || edit < this.lastEdit) return;
		if (Number.isSafeInteger(edit)) this.lastEdit = edit;
		await this.desk.save(json, closing);
		if (!closing) CitationGraphEditors.saved(this.plugin, this.entry);
	}

	async suggestions() {
		if (this.closed || this.entry.limited || this.entry.citationOnly || !this.plugin.citationSources().catalogue) return "[]";
		const request = this.sequence;
		const { items } = await this.plugin.collectForLookup(this.entry.scope, this.entry);
		if (request !== this.sequence || this.closed || !this.plugin.citationSources().catalogue) return "[]";
		const missing = CitationGraphModel.missingWorks(items);
		const results = await this.plugin.findMissingReferences(items, missing);
		if (request !== this.sequence || this.closed || !this.plugin.citationSources().catalogue) return "[]";
		this.suggested = new Map(results.filter(work => work.doi).map(work => [work.doi, work]));
		return JSON.stringify(results);
	}

	async addWork(doi) {
		if (this.closed || !this.plugin.citationSources().catalogue || !this.suggested.has(doi)) throw new Error("Choose a paper from the current suggestions.");
		const { scope, libraryID } = this.entry;
		const collectionID = scope.type === "collection" ? scope.id : null;
		this.plugin.referenceDestination(libraryID, collectionID);
		return this.plugin.addSuggestedWork(this.suggested.get(doi), libraryID, collectionID);
	}

	async makeCollection(name, ids) {
		const { scope, libraryID } = this.entry;
		const collectionID = scope.type === "collection" ? scope.id : null;
		const selected = this.paperIDs(ids);
		const checkWrite = async () => {
			if (!await CitationGraphModel.checkIDsInScope(scope, selected)) {
				throw new Error("The collection changed. Select the papers again.");
			}
			this.paperIDs(selected);
			this.plugin.referenceDestination(libraryID, collectionID);
		};

		// Reject stale selections before queuing a write. The graph already
		// knows its library, so there is no need to reload every paper's metadata.
		await checkWrite();
		const collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = String(name).slice(0, 200);
		if (collectionID) collection.parentID = collectionID;

		// Scope membership may change while Zotero waits for another writer.
		await Zotero.DB.executeTransaction(async () => {
			await checkWrite();
			await collection.save();
			await collection.addItems(selected);
		});
		return collection.id;
	}
};
