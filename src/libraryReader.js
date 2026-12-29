/* Double-click handling belongs to one library tree. It never replaces a
 * Zotero method or changes how other windows and attachment links work. */
/* global CitationGraphReader, CitationGraphPDFPolicy, Zotero */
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

	// Resolve the row before yielding. Zotero can reuse its DOM element for a
	// different paper as soon as the user scrolls.
	activatedRow(event) {
		const interactive = "button, a, input, textarea, [role=button], [role=checkbox], .cell.clickable, .twisty, [contenteditable=true]";
		if (event.target.closest(interactive)) return null;
		const row = event.target.closest('[id*="-row-"]');
		const match = row?.id.match(/-row-(\d+)$/);
		const table = this.view.itemsView;
		if (!match || !table || !this.tree.contains(row)) return null;
		const index = Number(match[1]);
		return table.isSelectable?.(index) === false ? null : { table, index };
	}

	acceptsItem(item, table) {
		if (!item || item.deleted || item.parentItem?.deleted) return false;
		if (item.isPDFAttachment?.()) return true;

		// In Duplicate Items the parent row selects a group for merging.
		if (table.viewMode === "duplicates" || table.collectionTreeRow?.isDuplicates?.()) return false;
		return item.isRegularItem?.() && item.getAttachments().length > 0;
	}

	activate(event) {
		if (event.defaultPrevented || event.button !== 0) return;
		const row = this.activatedRow(event);
		if (!row) return;

		// A later activation takes precedence even when Zotero handles it.
		const version = ++this.version;
		if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !this.enabled()) return;
		const item = row.table.getRow(row.index)?.ref;
		if (!this.acceptsItem(item, row.table)) return;

		// Stop the normal handler now. If the attachment is unavailable,
		// open() delegates the activation to Zotero's own handler.
		event.preventDefault();
		event.stopPropagation();
		this.open(item, event, version).catch(error => Zotero.logError(error));
	}

	async localPDF(item) {
		const attachment = item.isRegularItem() ? await item.getBestAttachment() : item;
		if (!attachment || attachment.deleted || !attachment.isPDFAttachment()) return null;
		if (await CitationGraphPDFPolicy.availability(attachment) !== "local") return null;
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
