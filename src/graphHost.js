/* The page may call only these own properties. Keep the privileged plugin,
 * the tab session and all state validators off the message surface.
 */
/* global CitationGraphTabSession, CitationGraphDesk, Services, Zotero */
"use strict";

var CitationGraphHost = {
	create(plugin, entry) {
		const session = new CitationGraphTabSession(plugin, entry);
		entry.session = session;
		return {
			...this.dataCommands(session),
			...this.navigationCommands(session),
			...this.deskCommands(session),
			...this.boardCommands(session),
			...this.windowCommands(session)
		};
	},

	dataCommands(session) {
		const { entry, plugin } = session;
		const except = entry.iframe;
		return {
			async getGraph(mode, focus) {
				return JSON.stringify(await session.buildGraph(mode, focus));
			},
			searchScope: (...args) => session.searchScope(...args),
			openSubset: (ids, focus) => session.openSubset(ids, focus),
			getSettings: () => ({ ...session.getSettings(), useSemanticScholar: plugin.pref("useSemanticScholar", true) }),
			getState: () => session.loadState(),
			recoveryWarning: () => session.recoveryWarning(),
			// Whether a save is the last one of a closing tab is for the host to say (graphBridge.js).
			saveState: (json, edit) => session.saveState(json, edit),

			// Publish one consistent graph and summary after the lookup.
			async fetch(force) {
				const { items } = await plugin.collectForLookup(entry.scope, entry);
				const summary = await plugin.fetchItems(items, { force: !!force, except });
				return JSON.stringify({ summary, graph: await session.buildGraph() });
			},
			async fetchItems(ids) {
				const items = Zotero.Items.get(session.paperIDs(ids));
				const summary = await plugin.fetchItems(items, { force: true, except });
				return JSON.stringify({ summary, graph: await session.buildGraph() });
			},
			cancelLookup: () => plugin.cancelLookup(except),
			openExtraction: () => plugin.extraction.open(entry.win, except),
			async readPDFs(ids = null, force = false) {
				const summary = ids === null ? await plugin.readPDFScope(entry.scope, { entry, force: !!force })
					: await plugin.readPDFs(Zotero.Items.get(session.paperIDs(ids)), { force: !!force, except });
				return JSON.stringify({ summary, graph: await session.buildGraph() });
			},
			stopReading(automatic = false) {
				if (session.closed) return;
				if (automatic) plugin.stopOpeningReads(except);
				else plugin.stopReading();
			},
			suggestions: () => session.suggestions(),
			addWork: doi => session.addWork(doi),
			makeCollection: (name, ids) => session.makeCollection(name, ids)
		};
	},

	navigationCommands(session) {
		const { entry, plugin } = session;
		return {
			select(ids) {
				// A tab can close between painting its saved cards and delivering
				// the initial selection. There is no longer a pane to update.
				if (session.closed) return;
				// The page counts what it announces. Zotero's list answers with the number it has heard.
				entry.heard = (entry.heard || 0) + 1;
				const selected = session.paperIDs(ids);
				if (entry.libraryPane) return entry.libraryPane.selectRows(entry, selected);
				return plugin.showSelection(entry, selected);
			},
			libraryReady: view => entry.libraryPane ? entry.libraryPane.ready(entry, view) : plugin.canvasReady(entry),
			libraryColours: json => entry.libraryPane?.colours(entry, json),
			navigation: (itemID, section) => plugin.navigation(entry, itemID, section),
			navigate: (sourceID, kind, targetID, preferLocal) => plugin.navigate(entry, sourceID, kind, targetID, preferLocal),
			showInLibrary(itemID) {
				const paper = plugin.sourcePaper(entry, itemID);
				// A card can show a paper that the current list does not hold. Going
				// to it is an explicit request, which may change the collection.
				if (entry.libraryPane && entry.board) return entry.libraryPane.showInLibrary(paper.id);
				if (entry.libraryPane) return entry.libraryPane.selectRows(entry, [paper.id]);
				return plugin.showFromGraph(entry, paper.id, paper.id);
			},
			setReader(open) {
				if (!entry.libraryPane && typeof Zotero.Reader?.openPreview === "function") return plugin.setReader(entry, !!open);
			},
			togglePane: (open = null) => !entry.libraryPane && plugin.togglePane(entry, open),
			openURL(url) {
				plugin.openURL(url);
			},
			openPDF(itemID, pageIndex) {
				const id = session.paperID(itemID);
				if (entry.libraryPane) return entry.libraryPane.openPDF(id, pageIndex);
				return plugin.openPDF(id, pageIndex, entry.iframe.ownerDocument.defaultView);
			},
			itemIcons: types => plugin.itemIcons([].concat(types || []))
		};
	},

	// Only the page of a canvas has a board to list, rename or delete.
	boardCommands(session) {
		const { entry, plugin } = session;
		const board = action => (...args) => {
			if (!entry.board || session.closed) throw new Error("This view is not a canvas.");
			return action(...args);
		};
		return {
			boards: board(() => plugin.boardList(entry)),
			chooseBoard: board(id => plugin.chooseBoard(entry, id)),
			newBoard: board(() => plugin.newBoardFor(entry)),
			renameBoard: board(() => plugin.renameBoard(entry)),
			deleteBoard: board(() => plugin.deleteBoard(entry)),
			// Papers selected in Zotero's own list, for the canvas in the library pane.
			addSelection: board(() => entry.libraryPane?.addSelection(entry) || [])
		};
	},

	deskCommands(session) {
		const { entry, plugin } = session;
		return {
			deskNote: (itemID, noteKey) => plugin.deskNote(entry, itemID, noteKey),
			thumb: (itemID, page, version) => CitationGraphDesk.thumb(session.paperID(itemID), page, version),
			saveThumb: (itemID, page, bytes, version) => CitationGraphDesk.saveThumb(session.paperID(itemID), page, bytes, version),
			pdfVersion: itemID => CitationGraphDesk.pdfVersion(session.paperID(itemID)),
			pdf: itemID => CitationGraphDesk.pdf(session.paperID(itemID)),
			pdfLib: () => CitationGraphDesk.pdfLib(),
			pdfFile: (kind, name) => CitationGraphDesk.pdfFile(kind, name)
		};
	},

	windowCommands(session) {
		const { entry, plugin } = session;
		const { iframe } = entry;
		const save = async (name, data) => !!await plugin.saveFile(iframe.ownerDocument.defaultView, name, data);
		// The page fills the file, so it does not also choose what kind of file it is.
		const named = (name, extensions) => {
			name = String(name || "citation-graph");
			const extension = name.split(".").pop().toLowerCase();
			return extensions.includes(extension) ? name : `${name}.${extensions[0]}`;
		};
		return {
			menu: (items, x, y) => plugin.showMenu(iframe, items, x, y),
			exportImage: name => save(named(name, ["png"]), plugin.snapshot(iframe)),
			exportText: (name, text) => save(named(name, ["csv", "json"]), String(text)),
			openSettings() {
				plugin.openPreferences();
			},
			showText(title, text) {
				Services.prompt.alert(iframe.ownerDocument.defaultView, String(title), String(text));
			},
			log(message) {
				plugin.log("page: " + message);
			}
		};
	}
};
