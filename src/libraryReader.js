/* Double-click handling belongs to one library tree. It never replaces a
 * Zotero method or changes how other windows and attachment links work. */
/* global CitationGraphReader, Zotero */
"use strict";

var CitationGraphLibraryReader = class {
	constructor(plugin, win, view, tree) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.host = tree.parentElement;
		this.version = 0;
		this.onDoubleClick = event => this.activate(event);
		tree.addEventListener("dblclick", this.onDoubleClick, true);
	}

	enabled() {
		return this.plugin.pref("libraryReader", true)
			&& Zotero.Prefs.get("viewOnDoubleClick") !== false
			&& !Zotero.Prefs.get("fileHandler.pdf")
			&& !Zotero.Prefs.get("openReaderInNewWindow");
	}

	activate(event) {
		if (event.defaultPrevented || event.button !== 0) return;
		if (event.target.closest("button, a, input, textarea, [role=button], [role=checkbox], .cell.clickable, .twisty, [contenteditable=true]")) return;

		// Zotero's virtualized table assigns the current row index to the DOM
		// id. Resolve it before awaiting anything, since rows can be recycled.
		const row = event.target.closest('[id*="-row-"]');
		const match = row?.id.match(/-row-(\d+)$/);
		const table = this.view.itemsView;
		if (!match || !table || !this.tree.contains(row)) return;
		const index = Number(match[1]);
		if (table.isSelectable?.(index) === false) return;
		// A later activation takes precedence even when Zotero handles it.
		const version = ++this.version;
		if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !this.enabled()) return;
		const item = table.getRow(index)?.ref;
		if (!item || item.deleted || item.parentItem?.deleted) return;
		if (!item.isPDFAttachment?.()) {
			// Duplicate Items selects a set for merging. Zotero only opens
			// individual attachments there, never the parent paper.
			if (table.viewMode === "duplicates" || table.collectionTreeRow?.isDuplicates?.()) return;
			if (!item.isRegularItem?.() || !item.getAttachments().length) return;
		}

		// The row's double-click handler runs before we can resolve the best
		// attachment. Delegate back to Zotero for non-PDFs and missing files.
		event.preventDefault();
		event.stopPropagation();
		this.open(item, event, version).catch(error => Zotero.logError(error));
	}

	static needsDownload(attachment) {
		// A stored file can still be on disk while Zotero has a replacement
		// queued. Let Zotero download it before opening the document.
		const storage = Zotero.Sync.Storage.Local;
		return attachment.isStoredFileAttachment() && storage.getEnabledForLibrary(attachment.libraryID)
			&& [storage.SYNC_STATE_TO_DOWNLOAD, storage.SYNC_STATE_FORCE_DOWNLOAD].includes(attachment.attachmentSyncState);
	}

	async localPDF(item) {
		const attachment = item.isRegularItem() ? await item.getBestAttachment() : item;
		if (!attachment || attachment.deleted || !attachment.isPDFAttachment()) return null;
		if (!await attachment.fileExists() || CitationGraphLibraryReader.needsDownload(attachment)) return null;
		return attachment;
	}

	async open(item, event, version) {
		const current = () => version === this.version && this.tree.isConnected && !this.win.closed
			&& !item.deleted && !item.parentItem?.deleted;
		let pdf = null;
		try {
			pdf = await this.localPDF(item);
			// Unlike a reader tab, openPreview does not import annotations made
			// outside Zotero. Finish the check before loading the annotation list.
			if (pdf && current() && !pdf.deleted && this.enabled()) {
				await Zotero.Reader.triggerAnnotationsImportCheck?.(pdf.id);
			}
		}
		catch (error) {
			Zotero.logError(error);
		}
		if (!current()) return;
		if (pdf && !pdf.deleted && this.enabled()) {
			try {
				if (!this.reader) this.mount();
				this.reader.select([item], pdf);
				return;
			}
			catch (error) {
				this.close();
				Zotero.logError(error);
			}
		}
		await this.win.ZoteroPane.viewItems([item], event);
	}

	mount() {
		// Leave Zotero's toolbar, virtualized tree and item pane in place.
		// The splitter can write a pixel width to its preceding sibling.
		this.originalWidth = this.tree.style.width;
		this.reader = new CitationGraphReader(this.win, this.tree, async () => {
			const reader = this.reader;
			if (reader && await reader.canClose() && this.reader === reader) this.close();
		}, true);
		this.host.classList.add("cg-library-reader");
	}

	close() {
		this.version++;
		if (!this.reader) return;
		this.reader.destroy();
		this.reader = null;
		this.host.classList.remove("cg-library-reader");
		this.tree.style.width = this.originalWidth;
	}

	destroy() {
		this.tree.removeEventListener("dblclick", this.onDoubleClick, true);
		this.close();
	}
};
