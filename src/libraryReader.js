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

	activate(event) {
		if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
		if (!this.plugin.pref("libraryReader", true) || Zotero.Prefs.get("viewOnDoubleClick") === false) return;
		if (event.target.closest("button, a, input, textarea, [role=button], [role=checkbox], .twisty, [contenteditable=true]")) return;

		// Zotero's virtualized table assigns the current row index to the DOM
		// id. Resolve it before awaiting anything, since rows can be recycled.
		const row = event.target.closest('[id*="-row-"]');
		const match = row?.id.match(/-row-(\d+)$/);
		const table = this.view.itemsView;
		if (!match || !table || !this.tree.contains(row)) return;
		const index = Number(match[1]);
		if (table.isSelectable?.(index) === false) return;
		const item = table.getRow(index)?.ref;
		const version = ++this.version;
		if (!item || item.deleted || item.parentItem?.deleted) return;
		if (!item.isPDFAttachment?.() && !(item.isRegularItem?.() && item.getAttachments().length)) return;

		// The row's double-click handler runs before we can resolve the best
		// attachment. Delegate back to Zotero for non-PDFs and missing files.
		event.preventDefault();
		event.stopPropagation();
		this.open(item, event, version).catch(error => Zotero.logError(error));
	}

	async localPDF(item) {
		const attachment = item.isRegularItem() ? await item.getBestAttachment() : item;
		if (!attachment || attachment.deleted || !attachment.isPDFAttachment()) return null;
		if (!await attachment.fileExists()) return null;

		// A stored file can still be on disk while Zotero has a replacement
		// queued. Let Zotero download it before opening the document.
		const storage = Zotero.Sync.Storage.Local;
		if (attachment.isStoredFileAttachment() && storage.getEnabledForLibrary(attachment.libraryID)
			&& [storage.SYNC_STATE_TO_DOWNLOAD, storage.SYNC_STATE_FORCE_DOWNLOAD].includes(attachment.attachmentSyncState)) {
			return null;
		}
		return attachment;
	}

	async open(item, event, version) {
		let pdf = null;
		try {
			pdf = await this.localPDF(item);
			// Unlike a reader tab, openPreview does not import annotations made
			// outside Zotero. Finish the check before loading the annotation list.
			if (pdf && version === this.version) {
				await Zotero.Reader.triggerAnnotationsImportCheck?.(pdf.id);
			}
		}
		catch (error) {
			Zotero.logError(error);
		}
		if (version !== this.version || !this.tree.isConnected || item.deleted || item.parentItem?.deleted) return;
		if (pdf && !pdf.deleted) {
			try {
				if (!this.reader) this.mount();
				this.reader.select([item], pdf);
				Zotero.Notifier.trigger("open", "file", pdf.id);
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
		this.reader = new CitationGraphReader(this.win, this.tree, () => this.close());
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
