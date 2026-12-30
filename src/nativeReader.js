/* Compatibility boundary for Zotero's native Reader and annotation APIs.
 * The embedding pane owns selection and destruction. Only this instance
 * adapts preview behavior and watches pending annotation writes.
 */
/* global Zotero, Components */
"use strict";

var CitationGraphPDFPolicy = {
	// A paper in the trash takes its attachments along without marking them.
	// An item that Zotero no longer returns is gone as well.
	trashed(item) {
		return !item || item.deleted || !!item.parentItem?.deleted;
	},

	needsDownload(attachment) {
		// A stored file can still be on disk while Zotero has a replacement
		// queued. Let Zotero download it before opening the document.
		const storage = Zotero.Sync.Storage.Local;
		return attachment.isStoredFileAttachment() && storage.getEnabledForLibrary(attachment.libraryID)
			&& [storage.SYNC_STATE_TO_DOWNLOAD, storage.SYNC_STATE_FORCE_DOWNLOAD].includes(attachment.attachmentSyncState);
	},

	async availability(attachment) {
		if (!attachment || attachment.deleted) return "missing";
		if (this.needsDownload(attachment)) return "download";
		if (!await attachment.fileExists() || attachment.deleted) return "missing";
		return this.needsDownload(attachment) ? "download" : "local";
	}
};

var CitationGraphNativeReader = class {
	// Where each PDF was left in an embedded reader, until Zotero quits.
	static pages = new Map();
	static MAX_PAGES = 500;

	static lastPage(attachmentID) {
		const pageIndex = this.pages.get(attachmentID);
		return Number.isSafeInteger(pageIndex) ? { pageIndex } : undefined;
	}

	static rememberPage(attachmentID, pageIndex) {
		if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return;
		// Re-insert so that the papers read longest ago are forgotten first.
		this.pages.delete(attachmentID);
		this.pages.set(attachmentID, pageIndex);
		if (this.pages.size > this.MAX_PAGES) this.pages.delete(this.pages.keys().next().value);
	}

	async mount(attachment, location) {
		// Finish the check before the reader loads its annotation list.
		await this.importOutsideAnnotations(attachment);
		if (this.closed) return;
		const browser = await this.createBrowser();
		if (this.closed) return;
		const reader = this.native = await Zotero.Reader.openPreview(attachment.id, browser);
		this.prepareInstance(reader);
		if (this.closed) return;

		// Let the reader show password prompts and file errors before page one.
		browser.addEventListener("contextmenu", reader._handleReaderTextboxContextMenuOpen);
		if (!await this.base._open.call(reader, { preview: false, location })) {
			throw Error("Zotero could not initialize the PDF reader");
		}
		const manager = reader._internalReader?._annotationManager;
		if (!manager?._triggerSaving || !manager._unsavedAnnotations) {
			throw Error("Unsupported Zotero annotation manager");
		}
		if (this.closed) return;
		this.fitToolbar(browser.contentDocument);
		this.connectControls(reader);
		this.watchOpening(reader);

		// Replay notifications that arrived during async document setup.
		this.ready = true;
		for (const change of this.duringOpen || []) await this.notify(...change);
		this.duringOpen = null;
	}

	// The page counts once the view has gone to its saved or requested place.
	// Before that the reader still reports the first page of every document.
	watchOpening(reader) {
		this.settled = false;
		const settle = () => {
			if (this.native === reader) this.settled = true;
		};
		Promise.resolve(reader._internalReader._primaryView?.initializedPromise).then(settle, () => {});
	}

	// Called while the document is still there. A PDF that was replaced before
	// anyone saw it keeps the page it was left at earlier.
	rememberPage() {
		if (!this.seen || !this.settled || !this.native) return;
		try {
			const pageIndex = this.native._internalReader?._state?.primaryViewStats?.pageIndex;
			CitationGraphNativeReader.rememberPage(this.native.itemID, pageIndex);
		}
		catch (error) {
			// A closed tab can leave only dead objects of its frame behind.
			Zotero.logError(error);
		}
	}

	// Unlike a reader tab, openPreview does not import annotations made
	// outside Zotero. A file that cannot be imported can still be read.
	async importOutsideAnnotations(attachment) {
		try {
			await Zotero.Reader.triggerAnnotationsImportCheck?.(attachment.id);
		}
		catch (error) {
			Zotero.logError(error);
		}
	}

	async createBrowser() {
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

		return browser;
	}

	prepareInstance(reader) {
		// openPreview supplies an unregistered reader for our own browser. Use
		// ReaderInstance's normal open path on this instance only. ReaderTab
		// would take ownership of the graph tab, and ReaderPreview._open hides
		// annotation tools. Keep the transient lifetime and Zotero's own access
		// checks, including read-only group libraries and trashed parents.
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
			// Don't overwrite the reading position of a separate Zotero tab. Its
			// saved state also holds the zoom, which suits a full tab and not this
			// pane. dispose() remembers the page for as long as Zotero runs.
			_setState() {}
		});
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
		if (CitationGraphPDFPolicy.trashed(item)) {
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
		// Zotero keeps a storage error for as long as the document is open, and
		// a stuck write fails the same way again. A failure that reportError
		// has shown once must not stop this pane a second time.
		const flushed = this.flushEdits(manager).then(() => { this.reportedFailure = null; }, error => {
			if (error.message !== this.reportedFailure) throw error;
		});
		this.saving = flushed.finally(() => { this.saving = null; });
		return this.saving;
	}

	async flushEdits(manager) {
		const previous = manager._skipAnnotationSavingDebounce;
		manager._skipAnnotationSavingDebounce = true;
		try {
			const deadline = Date.now() + 15000;
			let failure;
			// Once the pane closes, saveDetached() owns what is left. This frame can be gone by then.
			while (!this.closed && (manager._unsavedAnnotations.size || manager._savingInProgress || this.deletionsPending())) {
				if (Date.now() > deadline) {
					// A removal that Zotero could not complete leaves its record
					// in place. Don't hold up every later save for as long.
					this.deleting?.clear();
					throw Error("Timed out saving PDF annotations");
				}
				if (manager._unsavedAnnotations.size && !manager._savingInProgress) {
					manager._triggerSaving().catch(error => { failure = error; });
				}
				await Zotero.Promise.delay(20);
				if (failure) throw failure;
			}
			if (this.closed) return;
			// Zotero completes the callback even if it had to switch to
			// read-only mode after a storage error. Keep that error visible.
			const state = this.native._internalReader._state;
			if (state.readOnly && state.errorMessage) throw Error(state.errorMessage);
		}
		finally {
			if (!Components.utils.isDeadWrapper(manager)) manager._skipAnnotationSavingDebounce = previous;
		}
	}

	// A closing tab removes this frame within the same turn, and Zotero's save
	// callback cannot finish without it. Write what the editor still holds from
	// copies that outlive the frame. Missing page images are drawn again when
	// the PDF is next opened.
	async saveDetached() {
		if (!this.ready) return;
		const reader = this.native;
		const manager = reader._internalReader._annotationManager;
		const edits = JSON.parse(JSON.stringify([...manager._unsavedAnnotations]));
		manager._unsavedAnnotations.clear();
		// A write that Zotero has already begun continues for as long as the frame lives.
		const deadline = Date.now() + 15000;
		while (!Components.utils.isDeadWrapper(manager) && manager._savingInProgress) {
			if (Date.now() > deadline) throw Error("Timed out saving PDF annotations");
			await Zotero.Promise.delay(20);
		}
		const pdf = edits.length && Zotero.Items.get(reader.itemID);
		if (!pdf) return;
		for (const [key, annotation] of edits) {
			// Let a write of an earlier state finish, so that this one updates its record.
			await Zotero.DB.waitForTransaction();
			const item = Zotero.Items.getByLibraryAndKey(pdf.libraryID, key);
			if (!annotation) {
				if (item && item.isAnnotation() && item.parentID === pdf.id) await item.eraseTx();
			}
			else if (!item || item.isEditable()) {
				// As in Zotero's own callback: leave the author to the library.
				delete annotation.authorName;
				await Zotero.Annotations.saveFromJSON(pdf, { ...annotation, key }, { notifierData: { instanceID: reader._instanceID } });
			}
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

	// A storage error stops a voluntary close once, so that it is seen. Teardown
	// of the window must still release its observers and report any failure.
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

	reportError(error) {
		Zotero.logError(error);
		this.reportedFailure = error.message;
		if (!this.win.closed) Zotero.alert(this.win, "PDF reader", error.message);
	}

	dispose() {
		this.rememberPage();
		this.seen = this.settled = false;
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
		this.native = this.base = this.fileVersion = this.reportedFailure = null;
		this.browser?.remove();
		this.browser = null;
		this.popupset.replaceChildren();
	}
};
