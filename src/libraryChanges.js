/* One observer per plugin instance. Invalidate affected search pages at
 * notification time, then rebuild the visible graphs once the burst settles.
 */
/* global CitationGraphResolver, CitationGraphLibraryTabs, Zotero */
"use strict";

var CitationGraphLibraryChanges = class {
	constructor(plugin) {
		this.plugin = plugin;
		this.affected = new Set();
		// Zotero and tests may invoke the callback without a receiver.
		this.notify = this.notify.bind(this);
	}

	// Collection membership and tag IDs are pairs. Their first component
	// identifies the collection or item that owns the changed relationship.
	affectedLibraries(event, type, ids) {
		if (!["add", "modify", "remove"].includes(event) || !ids?.length) return null;
		const byCollection = type === "collection" || type === "collection-item";
		const store = byCollection ? Zotero.Collections : Zotero.Items;
		const libraries = new Set();
		try {
			for (const value of ids) {
				const id = Number(String(value).split("-", 1)[0]);
				if (!Number.isSafeInteger(id) || id < 1) return null;
				const record = store.get(id);
				if (!record?.libraryID || record.deleted) return null;
				libraries.add(record.libraryID);
			}
		}
		catch {
			// A group library can still be loading. Refresh all views on uncertainty.
			return null;
		}
		return libraries;
	}

	/** Whether a notification can change a paper, its counts, its PDF or its place
	 * in a collection. The Reader saves an annotation with every edit, and Zotero
	 * announces each PDF it has indexed: neither can. A redraw does count, because
	 * it is all Zotero sends once a download has put a PDF on disk. A deleted item
	 * is no longer there to ask, so deletions always count. */
	changesViews(event, type, ids) {
		if (event === "index" || event === "refresh") return false;
		if (type !== "item" || !["add", "modify"].includes(event) || !ids?.length) return true;
		try {
			return !ids.every(id => {
				const item = Zotero.Items.get(id);
				return !!item && item.isAnnotation();
			});
		}
		catch {
			// A group library can still be loading, and its item may be a paper.
			return true;
		}
	}

	/** Zotero closes a reader when its attachment is deleted. A graph whose own
	 * collection is deleted or in the trash has nothing left to show either.
	 * Zotero names only the topmost collection, so look at each tab's own. */
	closeTabsWithoutCollection() {
		for (const [tabID, entry] of [...this.plugin._tabs]) {
			if (entry.scope.type !== "collection") continue;
			try {
				const collection = Zotero.Collections.get(entry.scope.id);
				if (!collection || collection.deleted) entry.win.Zotero_Tabs.close(tabID);
			}
			catch (error) {
				Zotero.logError(error);
			}
		}
	}

	notify(event, type, ids, extraData) {
		const plugin = this.plugin;
		if (plugin._shuttingDown) return;
		if (type === "tab") {
			if (event === "select") {
				for (const win of plugin._windows) CitationGraphLibraryTabs.changed(plugin, win);
			}
			return;
		}
		if (type === "collection") this.closeTabsWithoutCollection();
		const libraries = this.affectedLibraries(event, type, ids);

		// Reader edits must arrive in order, even while the graph waits for the
		// next refresh. Some readers are still opening and have no library ID.
		if (type === "item") {
			for (const entry of [...plugin._tabs.values(), ...plugin._libraryReaders.values()]) {
				if (!this.includes(libraries, entry.libraryID)) continue;
				entry.reader?.notify(event, ids, extraData).catch(error => Zotero.logError(error));
			}
		}
		if (type === "item" && ids?.length) CitationGraphResolver.itemsChanged(event, ids);
		else if (!["item-tag", "collection-item", "collection"].includes(type)) CitationGraphResolver._libraryIndex.clear();

		// Dropping a search index cancels its pending page, so only do it when
		// the refresh below makes the overview ask again.
		if (!this.changesViews(event, type, ids)) return;
		for (const entry of plugin._tabs.values()) {
			if (this.includes(libraries, entry.libraryID)) entry.overviewIndex = null;
		}

		// A single ambiguous notification in a burst requires a full refresh.
		if (!libraries) this.affected = null;
		else if (this.affected) for (const id of libraries) this.affected.add(id);
		clearTimeout(plugin._refreshTimer);
		plugin._refreshTimer = setTimeout(() => {
			const affected = this.affected;
			this.affected = new Set();
			plugin.refreshViews(null, affected);
		}, 700);
	}

	includes(libraries, libraryID) {
		return !libraries || !libraryID || libraries.has(libraryID);
	}
};
