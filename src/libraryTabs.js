/* Link a library pane to full tabs in the same window. Two windows can
 * still be edited independently and retain the normal conflict protection. */
/* global CitationGraphDesk, Zotero */
"use strict";

var CitationGraphLibraryTabs = {
	active: new WeakMap(),

	selectedPage(plugin, win) {
		const tab = win.Zotero_Tabs.selectedID;
		for (const [view, pane] of plugin._libraryPanes) {
			// Of the pane's two pages only the one that is shown edits and saves.
			if (pane.win === win && tab === (view.tabID || "zotero-pane")) return pane.activeEntry || null;
		}
		const full = plugin._tabs.get(tab);
		return full?.win === win ? full : null;
	},

	// Start tracking only windows that have actually opened the experiment.
	// Keep watching after a pane closes since a full tab can still be open.
	watch(plugin, win) {
		if (!this.active.has(win)) this.active.set(win, null);
		this.changed(plugin, win);
	},

	changed(plugin, win) {
		if (!this.active.has(win) || plugin._shuttingDown) return;
		const next = this.selectedPage(plugin, win);
		const previous = this.active.get(win);
		if (previous === next) return;
		this.active.set(win, next);

		// The outgoing editor can have a focused note with no blur event.
		// Take its snapshot synchronously and ignore later pagehide snapshots
		// from the hidden copy while its peer is the active editor.
		if (previous && !previous.closed && !previous.suspended) {
			this.flush(previous);
			previous.suspended = true;
		}
		if (next?.suspended) this.resume(next).catch(error => Zotero.logError(error));
	},

	flush(entry, closing = false) {
		if (entry.closed) return;
		// The host checks this flag during the synchronous snapshot event.
		// A tab switch is an ordinary save. Only a closing editor gets a final save.
		if (closing) entry.closed = true;
		if (entry.suspended) return;
		try {
			const page = entry.iframe.contentWindow;
			if (page) page.dispatchEvent(new page.Event("citation-graph-flush"));
		}
		catch (error) {
			// A window can lose its content browser before its unload callback.
			Zotero.logError(error);
		}
	},

	async resume(entry) {
		await CitationGraphDesk.flush();
		if (entry.closed || this.active.get(entry.win) !== entry) return;
		const desk = entry.session?.desk;
		if (!desk || desk.revision === undefined || desk.revision === desk.currentRevision || desk.conflict) {
			entry.suspended = false;
			return;
		}

		// Discard the old viewport only when another editor saved this scope.
		// The PDF and the native selection remain mounted during the reload.
		if (entry.libraryPane) entry.libraryPane.reload(entry);
		else {
			entry.session.reloading = true;
			entry.iframe.contentWindow.location.reload();
		}
	}
};
