/* One session owns the tab's active graph request, overview query, item
 * permissions and saved view. The graph page can only call graphHost's API.
 */
/* global CitationGraphModel, CitationGraphDesk, CitationGraphResolver, Zotero */
"use strict";

var CitationGraphTabSession = class {
	constructor(plugin, entry) {
		this.plugin = plugin;
		this.entry = entry;
		this.sequence = 0;
		this.searchRequest = 0;
		this.suggested = new Set();
		this.lastEdit = 0;
	}

	get closed() {
		return this.entry.closed || this.plugin._shuttingDown;
	}

	async buildGraph(mode) {
		if (this.closed) return null;
		const { entry } = this;
		const sequence = ++this.sequence;
		this.suggested.clear();

		// When an import crosses the overview threshold, keep the current
		// reading mode. Only a deliberate change can interrupt a Desk edit.
		if (mode === "detail" || mode === "overview") entry.detail = mode === "detail";
		const display = entry.detail === undefined ? "auto" : entry.detail ? "detail" : "overview";
		const shouldCancel = () => this.closed || sequence !== this.sequence;
		const data = await CitationGraphModel.build(entry.scope, { mode: display, shouldCancel });
		if (!data || shouldCancel()) return null;

		// A stale response must never grant the page access to the prior graph.
		data.sequence = sequence;
		entry.overviewIndex = null;
		if (!data.limited) entry.detail = true;
		else if (data.reason !== "overview") delete entry.detail;
		entry.itemIDs = new Set(data.nodes.map(node => node.id));
		entry.count = data.total ?? data.nodes.length;
		entry.limited = !!data.limited;
		entry.libraryID = data.libraryID;
		if (entry.deck) await this.syncItemPane();
		return shouldCancel() ? null : data;
	}

	async syncItemPane() {
		const { entry, plugin } = this;
		// Hide the pane in the overview without changing the saved width or visibility.
		if (entry.limited && entry.reader) await plugin.setReader(entry, false);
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
			offset, limit, filters, index, summaryRevision, shouldCancel
		});
	}

	async openSubset(ids, focus = false) {
		const { entry, plugin } = this;
		if (!entry.limited || !Array.isArray(ids) || ids.length > CitationGraphModel.MAX_SUBSET ||
			!await CitationGraphModel.checkIDsInScope(entry.scope, ids)) {
			throw new Error("The selection changed. Clear it and select papers again.");
		}
		const subset = plugin.scopeForItems(Zotero.Items.get(ids.map(Number)));
		if (this.closed || !entry.limited || !subset || subset.libraryID !== entry.libraryID || subset.itemIDs.length >= entry.count) {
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
		entry.focus = null;
		entry.graphOnly = false;
		return {
			version: this.plugin.version,
			fontSize: style.fontSize,
			fontFamily: style.fontFamily,
			density: root.getAttribute("zoteroUIDensity") || "comfortable",
			platform: Zotero.isMac ? "mac" : Zotero.isWin ? "win" : "linux",
			paneOpen: !entry.pane.collapsed,
			readerAvailable: typeof Zotero.Reader?.openPreview === "function",
			readerOpen: !!entry.reader,
			focus, graphOnly
		};
	}

	loadState() {
		this.desk ||= CitationGraphDesk.session(CitationGraphModel.scopeKey(this.entry.scope));
		this.lastEdit = 0;
		return this.desk.load();
	}

	recoveryWarning() {
		const retry = !!this.desk?.recovery;
		const recovery = retry && (this.desk.otherDrafts
			? "Several windows could not save. Retry before quitting Zotero to save this draft and keep the others as conflict copies in citation-graph/desks."
			: "The last save failed. Your edits are in memory. Retry or save a copy before quitting Zotero.");
		return { retry, message: [recovery, this.desk?.warning, CitationGraphResolver.cacheReadError].filter(Boolean).join(" ") };
	}

	// When closing, the page sends a final synchronous snapshot after the tab
	// is marked closed. A delayed autosave must never replace that snapshot.
	async saveState(json, edit, closing = false) {
		if (edit < this.lastEdit) return;
		if (Number.isSafeInteger(edit)) this.lastEdit = edit;
		await this.desk.save(json, closing);
	}

	async suggestions() {
		const request = this.sequence;
		const { items } = await this.plugin.collectForLookup(this.entry.scope, this.entry);
		const missing = CitationGraphModel.missingWorks(items);
		const results = await this.plugin.findMissingReferences(items, missing);
		if (request !== this.sequence || this.closed) return "[]";
		this.suggested = new Set(results.map(work => work.doi).filter(Boolean));
		return JSON.stringify(results);
	}

	async addWork(doi) {
		if (this.closed || !this.suggested.has(doi)) throw new Error("Choose a paper from the current suggestions.");
		const { libraryID, collectionID } = await CitationGraphModel.collect(this.entry.scope);
		if (this.closed || !this.suggested.has(doi)) throw new Error("Choose a paper from the current suggestions.");
		this.plugin.referenceDestination(libraryID, collectionID);
		return this.plugin.addByDOI(doi, libraryID, collectionID);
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
