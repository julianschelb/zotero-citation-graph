/* Keep Zotero's reader and privileged attachment access outside the graph page. */
/* global CitationGraphDesk, CitationGraphLibraryReader, Components, Zotero */
"use strict";

var CitationGraphReader = class {
	constructor(win, anchor, close, library = false) {
		const doc = win.document;
		const html = (tag, className, text = "") => {
			const element = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
			element.className = className;
			element.textContent = text;
			return element;
		};
		this.win = win;
		this.library = library;
		this.onUnload = () => this.destroy();
		win.addEventListener("unload", this.onUnload, { once: true });
		this.splitter = doc.createXULElement("splitter");
		this.splitter.setAttribute("orient", "horizontal");
		this.splitter.setAttribute("resizebefore", "closest");
		this.splitter.setAttribute("resizeafter", "closest");
		this.root = doc.createXULElement("vbox");
		this.root.className = "cg-reader";
		this.root.setAttribute("role", "region");
		this.root.setAttribute("aria-label", "PDF reader");

		const bar = html("div", "cg-reader-bar");
		const closeButton = this.closeButton = html("button", "cg-reader-close", "×");
		closeButton.title = "Close PDF reader";
		closeButton.setAttribute("aria-label", closeButton.title);
		closeButton.addEventListener("click", close);
		this.title = html("span", "cg-reader-title");
		this.open = html("button", "cg-reader-open", "Open in Tab");
		this.open.title = "Open this PDF at the current page in a Zotero tab";
		this.open.disabled = true;
		this.open.addEventListener("click", () => this.openTab().catch(error => this.reportError(error)));
		bar.append(this.title, this.open, closeButton);

		this.message = html("div", "cg-reader-message");
		this.message.setAttribute("role", "status");
		this.popupset = doc.createXULElement("popupset");
		this.root.append(bar, this.message, this.popupset);
		anchor.after(this.splitter, this.root);
		this.sidebarWidth = 230;
		this.sidebarOpen = false;
	}

	status(text, attachment = null) {
		this.message.textContent = text;
		this.message.hidden = !text;
		if (this.browser) this.browser.style.visibility = text ? "hidden" : "visible";
		this.attachment = attachment;
		this.open.disabled = !attachment;
		this.displayed = text ? null : this.request.item.id;
		if (!text) this.currentTitle = this.title.textContent;
	}

	reportError(error) {
		Zotero.logError(error);
		if (!this.win.closed) Zotero.alert(this.win, "PDF reader", error.message);
	}

	select(items, attachment = null) {
		if (this.closed) return;
		const item = items.length === 1 ? items[0] : null;
		this.title.title = this.title.textContent = item?.getField("title") || "PDF reader";
		// Metadata notifications can repeat a selection, even as a comment saves.
		// Don't hide the reader, steal focus or reset the current page.
		if (!item || item.id !== this.displayed) {
			this.status(item ? "Loading PDF…" : "Select one paper to see its PDF.");
		}
		this.win.clearTimeout(this.timer);
		this.request = { item, attachment };
		this.timer = this.win.setTimeout(() => this.load(), 90);
	}

	load() {
		if (this.loading || !this.request) return;
		const request = this.request;
		this.loading = this.loadSelection(request).finally(() => {
			this.loading = null;
			if (request === this.request) this.request = null;
			else if (this.request) this.load();
		});
		return this.loading;
	}

	async loadSelection(request) {
		const { item } = request;
		let local = null;
		try {
			const attachment = item && !item.deleted && (request.attachment || await CitationGraphDesk.attachment(item.id));
			const queued = attachment && !attachment.deleted && CitationGraphLibraryReader.needsDownload(attachment);
			if (attachment && !attachment.deleted && !queued && await attachment.fileExists()) local = attachment;
			if (request !== this.request) return;
			if (local && this.native?.itemID === local.id) {
				this.status("", local);
				return;
			}
			if (this.browser) {
				if (item) this.status("Loading PDF…");
				await this.save();
				if (request !== this.request) return;
				await this.updates;
				this.dispose();
			}
			if (request !== this.request || !item) return;
			if (!local) {
				if (queued) {
					this.status("Open this PDF in Zotero to download the latest copy.");
					return;
				}
				this.status(attachment ? "The PDF is missing on this computer." : "This paper has no PDF attachment.");
				return;
			}
			await this.mount(local);
			if (request === this.request) {
				this.status("", local);
				if (this.library) {
					this.openedFile = local.id;
					Zotero.Notifier.trigger("open", "file", local.id);
				}
			}
		}
		catch (error) {
			if (this.ready) {
				// Keep the previous editor available to recover an unsaved comment.
				if (request === this.request) {
					this.title.title = this.title.textContent = this.currentTitle;
					this.message.hidden = true;
					this.browser.style.visibility = "visible";
					this.reportError(error);
				}
			}
			else {
				Zotero.logError(error);
				this.dispose();
				if (request === this.request) this.status("Could not load the PDF here. Try opening it in a tab.", local);
			}
		}
	}

	async mount(attachment) {
		const browser = this.browser = this.win.document.createXULElement("browser");
		browser.setAttribute("class", "reader");
		browser.setAttribute("flex", "1");
		browser.setAttribute("type", "content");
		browser.setAttribute("transparent", "true");
		browser.setAttribute("tooltip", "html-tooltip");
		browser.setAttribute("aria-label", "PDF reader");
		browser.setAttribute("src", "resource://zotero/reader/reader.html");
		browser.style.visibility = "hidden";
		this.root.append(browser);
		const deadline = Date.now() + 10000;
		while (!browser.contentWindow?.wrappedJSObject?.createReader) {
			if (this.closed) return;
			if (Date.now() > deadline) throw Error("Zotero reader frame did not load");
			await Zotero.Promise.delay(25);
		}

		// openPreview supplies an unregistered reader for our own browser. Use
		// ReaderInstance's normal open path on this instance only. ReaderTab
		// would take ownership of the graph tab, and ReaderPreview._open hides
		// annotation tools. Keep the transient lifetime and Zotero's own access
		// checks, including read-only group libraries and trashed parents.
		const reader = this.native = await Zotero.Reader.openPreview(attachment.id, browser);
		const base = Object.getPrototypeOf(Object.getPrototypeOf(reader));
		if (!base?._open || !base._isReadOnly || !base._getState || !base.uninit) {
			throw Error("Unsupported Zotero reader interface");
		}
		this.base = base;
		Object.assign(reader, {
			_window: this.win,
			_popupset: this.popupset,
			_sidebarOpen: this.sidebarOpen,
			_sidebarWidth: this.sidebarWidth,
			_onToggleSidebarCallback: open => { this.sidebarOpen = open; },
			_onChangeSidebarWidthCallback: width => { this.sidebarWidth = width; },
			_bottomPlaceholderHeight: 0,
			_contextPaneOpen: false,
			_showContextPaneToggle: false,
			_isReadOnly: base._isReadOnly,
			_getState: base._getState,
			// Don't overwrite the reading position of a separate Zotero tab.
			_setState() {}
		});
		if (this.closed) return;
		browser.addEventListener("contextmenu", reader._handleReaderTextboxContextMenuOpen);
		// Let the reader show password prompts or file errors itself. Waiting
		// for the first page here would hide the prompt until after decryption.
		if (!await base._open.call(reader, { preview: false })) {
			throw Error("Zotero could not initialize the PDF reader");
		}
		const manager = reader._internalReader?._annotationManager;
		if (!manager?._triggerSaving || !manager._unsavedAnnotations) {
			throw Error("Unsupported Zotero annotation manager");
		}
		if (this.closed) return;
		this.fitToolbar(browser.contentDocument);
		this.connectControls(reader);
		this.ready = true;
		for (const change of this.duringOpen || []) {
			await this.notify(...change);
		}
		this.duringOpen = null;
	}

	connectControls(reader) {
		const internal = reader._internalReader;
		// Native tab navigation assumes a full reader tab. Return keyboard
		// users to the two buttons immediately outside this embedded document.
		const expose = callback => Components.utils.exportFunction(callback, reader._iframeWindow);
		internal._onToolbarShiftTab = expose(() => this.closeButton.focus());
		internal._onIframeTab = expose(() => this.open.focus());

		// Zotero's editor sends removals separately from its save callback.
		// Remember their keys until Zotero has really removed the records.
		const remove = internal._onDeleteAnnotations;
		if (typeof remove !== "function") return;
		const deleting = this.deleting = new Set();
		internal._onDeleteAnnotations = expose(ids => {
			for (const key of ids) deleting.add(key);
			remove(ids);
		});
	}

	// Scope this to the embedded document. Normal Zotero tabs retain their
	// native layout. Keep every annotation tool available at narrow widths.
	fitToolbar(doc) {
		const style = doc.createElement("style");
		style.textContent = `
			@media (max-width: 755px) {
				.toolbar {
					display: grid;
					grid-template-columns: 1fr auto;
					grid-template-rows: 1fr 1fr;
					height: 76px !important;
					overflow-x: auto;
					scrollbar-width: thin;
				}
				.toolbar .start { grid-column: 1 / -1; }
				#sidebarContainer, .sidebar-resizer, #split-view { top: 76px; }
			}
			@media (max-width: 435px) {
				.toolbar .start, .toolbar .center, .toolbar .end { gap: 0; }
				.toolbar .divider { margin: 0 1px; }
				.toolbar #pageNumber { width: 38px; }
			}
		`;
		doc.head.append(style);
	}

	async openTab() {
		const attachment = this.attachment;
		if (!attachment || attachment.deleted) return;
		const pageIndex = this.native?._internalReader?._state.primaryViewStats?.pageIndex;
		const location = Number.isInteger(pageIndex) ? { pageIndex } : undefined;
		await this.save();
		if (attachment === this.attachment && !this.closed) {
			// A PDF can also be open in a standalone window. Request a tab
			// explicitly so this button never redirects into that window.
			await Zotero.Reader.open(attachment.id, location, { allowDuplicate: true, window: this.win });
		}
	}

	// Embedded readers aren't in Zotero.Reader's list of tabs. Forward edits
	// from other readers without feeding our own notifications back to them.
	async notify(event, ids, extraData) {
		const reader = this.native;
		if (!reader || this.closed) return;
		if (!this.ready) {
			(this.duringOpen ||= []).push([event, ids, extraData]);
			return;
		}
		if (event === "delete") {
			// Cancel buffered comments immediately. An older asynchronous
			// update can still be rendering when the user closes the pane.
			const manager = reader._internalReader._annotationManager;
			const known = new Set(reader.annotationItemIDs);
			for (const id of ids) {
				const key = extraData?.[id]?.key;
				if (known.has(id)) manager._unsavedAnnotations.delete(key);
				this.deleting?.delete(key);
			}
		}
		// Native setAnnotations converts records asynchronously. Keep a later
		// delete behind an earlier update, and never apply either to a new PDF.
		const previous = this.updates;
		const apply = () => {
			if (this.native === reader && !this.closed) return this.updateAnnotations(reader, event, ids, extraData);
		};
		const pending = previous ? previous.then(apply, apply) : apply();
		this.updates = pending;
		try {
			await pending;
		}
		finally {
			if (pending === this.updates) this.updates = null;
		}
	}

	async updateAnnotations(reader, event, ids, extraData) {
		const item = Zotero.Items.get(reader.itemID);
		if (!item || item.deleted || item.parentItem?.deleted) {
			this.select([]);
			return;
		}
		const changed = new Set(ids);
		const pending = reader._internalReader._annotationManager._unsavedAnnotations;
		if (event === "delete") {
			const keys = reader.annotationItemIDs
				.filter(id => changed.has(id))
				.map(id => extraData?.[id]?.key)
				.filter(Boolean);
			reader.annotationItemIDs = reader.annotationItemIDs.filter(id => !changed.has(id));
			if (keys.length) await reader.unsetAnnotations(keys);
		}
		else if (event === "add" || event === "modify") {
			const annotations = item.getAnnotations();
			// A batch can report modifications before deletions. Keep IDs
			// missing from the database until their delete notification arrives.
			const known = new Set(reader.annotationItemIDs);
			for (const annotation of annotations) known.add(annotation.id);
			reader.annotationItemIDs = [...known];
			const updates = annotations.filter(({ id, key }) => changed.has(id)
				&& !pending.has(key) && !this.deleting?.has(key) && extraData?.[id]?.instanceID !== reader._instanceID);
			if (updates.length) await reader.setAnnotations(updates);
		}
	}

	// The native editor batches keystrokes. Start saving before detaching its
	// frame and wait for both the in-flight batch and any subsequent edits.
	save() {
		if (this.saving) return this.saving;
		if (!this.ready) return Promise.resolve();
		const manager = this.native._internalReader._annotationManager;
		this.saving = this.flushEdits(manager).finally(() => { this.saving = null; });
		return this.saving;
	}

	async flushEdits(manager) {
		const previous = manager._skipAnnotationSavingDebounce;
		manager._skipAnnotationSavingDebounce = true;
		try {
			const deadline = Date.now() + 15000;
			let failure;
			while (manager._unsavedAnnotations.size || manager._savingInProgress || this.deletionsPending()) {
				if (Date.now() > deadline) throw Error("Timed out saving PDF annotations");
				if (manager._unsavedAnnotations.size && !manager._savingInProgress) {
					manager._triggerSaving().catch(error => { failure = error; });
				}
				await Zotero.Promise.delay(20);
				if (failure) throw failure;
			}
			// Zotero completes the callback even if it had to switch to
			// read-only mode after a storage error. Keep that error visible.
			const state = this.native._internalReader._state;
			if (state.readOnly && state.errorMessage) throw Error(state.errorMessage);
		}
		finally {
			manager._skipAnnotationSavingDebounce = previous;
		}
	}

	deletionsPending() {
		if (!this.deleting?.size) return false;
		const pdf = Zotero.Items.get(this.native.itemID);
		for (const key of this.deleting) {
			if (pdf && Zotero.Items.getByLibraryAndKey(pdf.libraryID, key)?.parentID === pdf.id) return true;
			this.deleting.delete(key);
		}
		return false;
	}

	// A voluntary close can be stopped on a storage error. Window teardown
	// must still release its observers and report any failure to Zotero.
	async canClose() {
		try {
			await this.save();
			return !this.closed;
		}
		catch (error) {
			this.reportError(error);
			return false;
		}
	}

	dispose() {
		if (this.openedFile) {
			Zotero.Notifier.trigger("close", "file", this.openedFile);
			this.openedFile = null;
		}
		this.duringOpen = this.deleting = null;
		try {
			// A tab can already have been removed while the last edit saved.
			// Newer Zotero versions can release the observer without its browser.
			if (this.native?._blockingObserver?.dispose) {
				this.native._blockingObserver.dispose();
				this.native._blockingObserver = null;
			}
			this.base?.uninit.call(this.native);
		}
		catch (error) {
			Zotero.logError(error);
		}
		this.ready = false;
		this.native = this.base = null;
		this.browser?.remove();
		this.browser = null;
		this.popupset.replaceChildren();
	}

	static closing = new Set();

	static async flush() {
		await Promise.all(this.closing);
	}

	destroy() {
		if (this.closed) return;
		this.closed = true;
		this.win.removeEventListener("unload", this.onUnload);
		this.win.clearTimeout(this.timer);
		this.request = null;
		this.status("Closing PDF…");
		this.splitter.remove();
		this.root.hidden = true;
		// Wait for late native observers and in-flight writes before removing
		// the document, even if the host tab has already closed.
		const pending = Promise.allSettled([this.save(), this.loading, this.updates]).then(results => {
			for (const result of results) {
				if (result.status === "rejected") this.reportError(result.reason);
			}
		}).finally(() => {
			this.dispose();
			this.root.remove();
			CitationGraphReader.closing.delete(pending);
		});
		CitationGraphReader.closing.add(pending);
	}
};
