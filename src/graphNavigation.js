/* Route graph actions to the originating Zotero window. Validate item access
 * again whenever a request crosses the asynchronous host/page boundary.
 */
/* global Zotero, Components, CitationGraphResolver, CitationGraphModel */
"use strict";

var CitationGraphNavigation = {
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
			// A canvas is found by its board. Its papers are not a scope to open a graph for.
			if (entry.board) return this.runFetchCommand(() => this.openCanvas(entry.board, { win }));
			const focus = entry.itemIDs.has(sourceID) ? sourceID : null;
			this.runFetchCommand(() => this.openGraph(entry.scope, { win, focus }));
		});
		graphButton.before(button);
		this._graphReturns.set(destination, { button, entry });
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

	/** Reject stale navigation before it can switch the active library tab.
	 * The selection token also distinguishes returning to the same source.
	 */
	async navigate(entry, sourceID, kind, targetID, preferLocal = false) {
		const paper = this.sourcePaper(entry, sourceID);
		const destinationID = Number(targetID);
		const token = entry.selectionToken;
		const request = entry.navigationRequest = (entry.navigationRequest || 0) + 1;
		const isCurrent = () => {
			// A tab switch need not change the selected paper in the old tab.
			const activeID = entry.win?.Zotero_Tabs?.selectedID;
			if (activeID != null && entry.tabID != null && activeID !== entry.tabID) return false;
			if (this._shuttingDown || entry.closed || paper.deleted) return false;
			return request === entry.navigationRequest && token === entry.selectionToken && entry.itemIDs.has(String(sourceID));
		};
		if (!isCurrent()) return false;

		// Recheck ownership because items can move while a menu is open.
		if (kind === "note" && paper.getNotes().includes(destinationID)) {
			return this.showFromGraph(entry, paper.id, destinationID);
		}
		if (kind === "collection" && paper.getCollections().includes(destinationID)) {
			const collection = Zotero.Collections.get(destinationID);
			if (collection && !collection.deleted && collection.libraryID === paper.libraryID) {
				return this.showFromGraph(entry, paper.id, paper.id, collection);
			}
		}

		// Neighbours can take a full library scan. Only the latest request may select an item.
		if (kind === "paper") {
			const { cites, citedBy } = await CitationGraphModel.neighbours(paper);
			if (!isCurrent()) return false;
			const matches = item => item.id === destinationID && !item.deleted && item.libraryID === paper.libraryID;
			if (cites.some(matches) || citedBy.some(matches)) {
				if (preferLocal && entry.itemIDs.has(String(destinationID))) return "local";
				return this.showFromGraph(entry, paper.id, destinationID);
			}
		}
		throw new Error("This destination is no longer linked to the paper.");
	}
};
