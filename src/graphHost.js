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
			getSettings: () => session.getSettings(),
			getState: () => session.loadState(),
			recoveryWarning: () => session.recoveryWarning(),
			saveState: (json, edit, closing) => session.saveState(json, edit, closing),

			// Publish one consistent graph and summary after the lookup.
			async fetch(force) {
				const { items, name } = await plugin.collectForLookup(entry.scope, entry);
				const summary = await plugin.fetchItems(items, { force: !!force, name, except });
				return JSON.stringify({ summary, graph: await session.buildGraph() });
			},
			async fetchItems(ids) {
				const items = Zotero.Items.get(session.paperIDs(ids));
				const summary = await plugin.fetchItems(items, { force: true, except });
				return JSON.stringify({ summary, graph: await session.buildGraph() });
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
				const selected = session.paperIDs(ids);
				if (entry.libraryPane) return entry.libraryPane.selectRows(entry, selected);
				return plugin.showSelection(entry, selected);
			},
			libraryReady: view => entry.libraryPane?.ready(entry, view),
			libraryColours: json => entry.libraryPane?.colours(entry, json),
			navigation: (itemID, section) => plugin.navigation(entry, itemID, section),
			navigate: (sourceID, kind, targetID, preferLocal) => plugin.navigate(entry, sourceID, kind, targetID, preferLocal),
			showInLibrary(itemID) {
				const paper = plugin.sourcePaper(entry, itemID);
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

	deskCommands(session) {
		const { entry, plugin } = session;
		return {
			deskNote: (itemID, noteKey) => plugin.deskNote(entry, itemID, noteKey),
			thumb: (itemID, page, version) => CitationGraphDesk.thumb(session.paperID(itemID), page, version),
			saveThumb: (itemID, page, bytes, version) => CitationGraphDesk.saveThumb(session.paperID(itemID), page, bytes, version),
			pdfVersion: itemID => CitationGraphDesk.pdfVersion(session.paperID(itemID)),
			pdf: itemID => CitationGraphDesk.pdf(session.paperID(itemID)),
			pdfLib: () => CitationGraphDesk.pdfLib()
		};
	},

	windowCommands(session) {
		const { entry, plugin } = session;
		const { iframe } = entry;
		const save = async (name, data) => !!await plugin.saveFile(iframe.ownerDocument.defaultView, name, data);
		return {
			menu: (items, x, y) => plugin.showMenu(iframe, items, x, y),
			exportImage: name => save(String(name || "citation-graph.png"), plugin.snapshot(iframe)),
			exportText: (name, text) => save(String(name || "citation-graph.csv"), String(text)),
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
