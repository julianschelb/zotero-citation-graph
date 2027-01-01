/* One page edits a saved view at a time. A graph or a canvas can be open in the
 * library pane, in a tab and in another window together. The page the user has
 * in front of them is the editor of its file. Every other page of that file
 * rests: the host drops what it saves, and it reads the file again before it
 * takes its turn. So two pages never write one file against each other. */
/* global CitationGraphDesk, IOUtils, Services, Zotero */
"use strict";

var CitationGraphEditors = {
	// The path of a saved view and the page entry that edits it.
	editors: new Map(),
	// The page each window showed last.
	shown: new WeakMap(),
	REFRESH_DELAY: 600,

	/** The file a page saves to, once the page has asked for it. A pane and a tab of one graph share it. */
	file(entry) {
		return entry.session?.desk?.file || null;
	},

	edits(entry) {
		const file = this.file(entry);
		return !!file && this.editors.get(file) === entry;
	},

	/** A page is about to read its file. It edits if nobody else has the file open
	 * or if it is the page in front. Otherwise it rests until it comes to the front. */
	opened(plugin, entry) {
		const file = this.file(entry);
		const editor = this.editors.get(file);
		const free = !editor || editor.closed || editor === entry;
		const takes = free || this.mayTake(plugin, entry, editor);
		if (takes && !free) this.rest(editor);
		if (takes) this.editors.set(file, entry);
		entry.suspended = !takes;
	},

	selectedPage(plugin, win) {
		const tab = win.Zotero_Tabs?.selectedID;
		for (const [view, pane] of plugin._libraryPanes) {
			// The pane shows one of its two pages at a time.
			if (pane.win === win && tab === (view.tabID || "zotero-pane")) return pane.activeEntry || null;
		}
		const full = plugin._tabs.get(tab);
		return full?.win === win ? full : null;
	},

	// The window the user works in. A dialog or the lookup notice can have the focus.
	inFront(win) {
		const active = Services.focus.activeWindow;
		return (active?.Zotero_Tabs ? active : Zotero.getMainWindow()) === win;
	},

	// A page takes the file when it is the one shown in its window. An editor
	// that another window shows keeps its turn until this window is the one in use.
	mayTake(plugin, entry, editor) {
		if (this.selectedPage(plugin, entry.win) !== entry) return false;
		const shownElsewhere = editor.win !== entry.win && this.selectedPage(plugin, editor.win) === editor;
		return !shownElsewhere || this.inFront(entry.win);
	},

	/** Another tab, another page of the pane or another window came to the front. */
	changed(plugin, win) {
		if (plugin._shuttingDown) return;
		const next = this.selectedPage(plugin, win);
		const previous = this.shown.get(win);
		this.shown.set(win, next);
		// Restored tabs and the graph behind Canvas first become eligible here.
		if (previous !== next) {
			if (plugin.extraction?.active.size) plugin.extraction.schedule();
			if (previous) plugin.pausePDFRead(previous);
			if (next) plugin.schedulePDFRead(next);
		}
		// A page that leaves the front saves once more and then rests, also when it has its file to itself.
		if (previous && previous !== next && !previous.closed) this.rest(previous);
		const file = next && !next.closed && this.file(next);
		// A page that has not asked for its file yet takes its turn when it does.
		if (!file) return;
		const editor = this.editors.get(file);
		if (editor === next) {
			if (next.suspended) this.resume(plugin, next).catch(error => Zotero.logError(error));
			return;
		}
		if (editor && !editor.closed && !this.mayTake(plugin, next, editor)) return;
		this.claim(plugin, next);
	},

	/** Makes a page the editor of its file. The page that edited saves first. */
	claim(plugin, entry) {
		const file = this.file(entry);
		const previous = this.editors.get(file);
		if (!file || previous === entry) return;
		if (previous && !previous.closed) this.rest(previous);
		this.editors.set(file, entry);
		// What this page shows may be older than the file. It saves again once that is settled.
		entry.suspended = true;
		this.resume(plugin, entry).catch(error => Zotero.logError(error));
	},

	// The page that stops editing can have a focused note with no blur event. Take
	// its snapshot synchronously, then ignore what the resting copy sends.
	rest(entry) {
		this.flush(entry);
		entry.suspended = true;
	},

	flush(entry, closing = false) {
		if (entry.closed) return;
		// The host checks this flag during the synchronous snapshot event.
		// A change of editor is an ordinary save. Only a closing page gets a final save.
		if (closing) entry.closed = true;
		if (!entry.suspended) {
			try {
				const page = entry.iframe.contentWindow;
				if (page) page.dispatchEvent(new page.Event("citation-graph-flush"));
			}
			catch (error) {
				// A window can lose its content browser before its unload callback.
				Zotero.logError(error);
			}
		}
		if (closing) this.left(entry);
	},

	/** A page has closed. Its file is free for the next page that asks, and nothing here keeps the page alive. */
	left(entry) {
		const file = this.file(entry);
		if (file && this.editors.get(file) === entry) this.editors.delete(file);
		if (this.shown.get(entry.win) === entry) this.shown.delete(entry.win);
	},

	// A tab keeps its own selection and cameras. The library Timeline only
	// scrolls, so it must carry the tab's zoom through the next panel save.
	async behind(entry) {
		const desk = entry.session.desk;
		if (!desk || desk.revision === undefined || desk.conflict || desk.revision === desk.currentRevision) return false;
		try {
			const keepTimelineCamera = !!entry.libraryPane && !entry.board;
			return !desk.isUpToDate(await IOUtils.readUTF8(desk.file), { keepTimelineCamera });
		}
		catch {
			return true;
		}
	},

	async resume(plugin, entry) {
		await CitationGraphDesk.flush();
		const current = () => !entry.closed && this.edits(entry);
		if (!current()) return;
		const behind = await this.behind(entry);
		if (!current()) return;
		if (behind) this.reload(entry);
		else this.wake(plugin, entry);
	},

	// The page edits from now on, and takes the papers Zotero gave it while it rested.
	wake(plugin, entry) {
		entry.suspended = false;
		if (entry.board) plugin.deliverDrops(entry);
	},

	// The PDF and the native selection stay where they are while the page loads again.
	reload(entry) {
		if (entry.libraryPane) entry.libraryPane.reload(entry);
		else {
			// Restore this tab’s paper, including an explicit empty selection.
			// The shared file can hold another window’s most recent selection.
			entry.initialSelection = entry.selected?.slice();
			// The new document says when it is ready. Until then a message would reach the old one.
			entry.iframe._cgReady = entry.canvasShown = false;
			entry.iframe.contentWindow.location.reload();
		}
	},

	/** The editor stored a change. A resting page that another window shows reads it soon. */
	saved(plugin, entry) {
		const file = this.file(entry);
		if (!this.edits(entry) || plugin._windows.size < 2) return;
		const timers = this.timers ||= new Map();
		clearTimeout(timers.get(file));
		timers.set(file, setTimeout(() => {
			timers.delete(file);
			this.refreshResting(plugin, file).catch(error => Zotero.logError(error));
		}, this.REFRESH_DELAY));
	},

	async refreshResting(plugin, file) {
		if (plugin._shuttingDown) return;
		for (const win of plugin._windows) {
			const page = this.selectedPage(plugin, win);
			if (!page || page.closed || this.file(page) !== file || this.edits(page)) continue;
			if (await this.behind(page) && !page.closed && !this.edits(page)) this.reload(page);
		}
	},

	reset() {
		for (const timer of this.timers?.values() || []) clearTimeout(timer);
		this.timers = null;
		this.editors.clear();
		this.shown = new WeakMap();
	}
};
