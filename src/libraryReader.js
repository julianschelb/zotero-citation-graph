/* Double-click handling belongs to one library tree. It never replaces a
 * Zotero method or changes how other windows and attachment links work. */
/* global CitationGraphReader, CitationGraphPDFPolicy, Zotero */
"use strict";

var CitationGraphLibraryReader = class {
	constructor(plugin, win, view, tree, layout = null) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.layout = layout;
		this.host = tree.parentElement;
		this.version = 0;
		this.onDoubleClick = event => this.activate(event);
		this.onClick = event => this.reselect(event);
		this.onSelect = () => this.followSelection();
		tree.addEventListener("dblclick", this.onDoubleClick, true);
		tree.addEventListener("click", this.onClick, true);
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
		if (CitationGraphPDFPolicy.trashed(item)) return false;
		if (item.isPDFAttachment?.()) return true;

		// In Duplicate Items the parent row selects a group for merging.
		if (!table || table.viewMode === "duplicates" || table.collectionTreeRow?.isDuplicates?.()) return false;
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

	// A paper activated inside the graph uses the very same attachment
	// policy as a library double-click, including Zotero's own fallback.
	async openPaper(item, pageIndex = null) {
		const version = ++this.version;
		if (CitationGraphPDFPolicy.trashed(item) || !this.tree.isConnected || this.win.closed) return;

		// The reader accepts a zero-based PDF page index. Ordinary activations
		// should resume at the reader's saved position.
		const location = Number.isSafeInteger(pageIndex) && pageIndex >= 0 ? { pageIndex } : undefined;
		if (!this.enabled() || !Zotero.Reader?.openPreview || !this.acceptsItem(item, this.view.itemsView)) {
			return this.win.ZoteroPane.viewItems([item], null, { location });
		}
		await this.open(item, null, version, location);
	}

	// Follow the list for as long as the reader is open. The graph pane has a
	// listener of its own, which skips events to avoid selection loops.
	follow() {
		const table = this.view.itemsView;
		if (this.unfollow || !table) return;
		this.followed = table.getSelectedItems?.().map(entry => entry.id).join() ?? "";
		// Newer trees expose event bindings. The older tree sends the same
		// events through addListener.
		const binding = table.onSelect;
		if (binding?.addListener) {
			binding.addListener(this.onSelect);
			this.unfollow = () => binding.removeListener(this.onSelect);
		}
		else if (table.addListener) {
			table.addListener("select", this.onSelect);
			this.unfollow = () => table.removeListener("select", this.onSelect);
		}
	}

	// Only one paper or one PDF moves the reader, and only to a file that is
	// already on this computer. This path never reaches Zotero's own viewer,
	// which may download, open a tab or start another program.
	followSelection() {
		const reader = this.reader, table = this.view.itemsView;
		if (!reader || !table) return;
		const items = table.getSelectedItems();
		// Zotero announces the same selection again after it has drawn its list
		// anew. Only a selection that changed may take a PDF away, such as one
		// that was opened from a card or a dot while another row was selected.
		const selection = items.map(entry => entry.id).join();
		if (selection === this.followed) return;
		this.followed = selection;
		this.elsewhere = null;
		const item = items.length === 1 ? items[0] : null;
		if (!this.follows(item, table)) reader.select([]);
		else reader.select([item], item.isPDFAttachment?.() ? item : null);
	}

	// A click on the row that is selected already changes no selection. It still
	// says which paper is meant while the PDF pane shows one that was chosen elsewhere.
	reselect(event) {
		if (!this.reader || !this.elsewhere || event.button !== 0) return;
		if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
		const row = this.activatedRow(event);
		const item = row?.table.getRow(row.index)?.ref;
		const selected = row?.table.getSelectedItems() || [];
		if (!item || selected.length !== 1 || selected[0].id !== item.id) return;
		this.followed = null;
		this.followSelection();
		this.drawItemPane();
	}

	// A paper without any attachment takes the place of the PDF and says why.
	follows(item, table) {
		if (!item || CitationGraphPDFPolicy.trashed(item)) return false;
		if (item.isPDFAttachment?.()) return true;
		const duplicates = table.viewMode === "duplicates" || table.collectionTreeRow?.isDuplicates?.();
		return !duplicates && !!item.isRegularItem?.();
	}

	async localPDF(item) {
		const attachment = item.isRegularItem() ? await item.getBestAttachment() : item;
		if (!attachment || attachment.deleted || !attachment.isPDFAttachment()) return null;
		if (await CitationGraphPDFPolicy.availability(attachment) !== "local") return null;
		return attachment;
	}

	async open(item, event, version, location) {
		const current = () => version === this.version && this.tree.isConnected && !this.win.closed
			&& !CitationGraphPDFPolicy.trashed(item);
		let pdf = null;
		try {
			pdf = await this.localPDF(item);
		}
		catch (error) {
			Zotero.logError(error);
		}
		if (!current()) return;
		if (pdf && !pdf.deleted && this.enabled()) {
			try {
				if (!this.reader) this.mount();
				this.reader.select([item], pdf, location, true);
				this.chosen(item);
				return;
			}
			catch (error) {
				this.close();
				Zotero.logError(error);
			}
		}
		await this.win.ZoteroPane.viewItems([item], event, { location });
	}

	// ------------------------------------------------------------------ the item pane
	// Zotero's item pane shows the row that is selected. Beside an open PDF it
	// shows the paper of that PDF wherever the list names no row for it: with
	// nothing selected, and for a paper that was chosen in the
	// graph while the list kept its rows. Zotero still draws the pane itself.
	watchItemPane() {
		const pane = this.view.getElement?.("zotero-item-pane") || this.win.document.getElementById("zotero-item-pane");
		if (typeof pane?.render !== "function" || Object.hasOwn(pane, "render")) return;
		const draw = pane.render, library = this;
		pane.render = function () {
			const paper = library.paperBesidePDF(this.data);
			if (!paper) return draw.call(this);
			const selected = this.data;
			this.data = [paper];
			try {
				return draw.call(this);
			}
			finally {
				this.data = selected;
			}
		};
		this.itemPane = pane;
	}

	releaseItemPane() {
		const pane = this.itemPane;
		this.itemPane = this.elsewhere = null;
		if (!pane) return;
		delete pane.render;
		this.drawItemPane(pane);
	}

	drawItemPane(pane = this.itemPane) {
		try {
			pane?.render();
		}
		catch (error) {
			Zotero.logError(error);
		}
	}

	rowsKey(items) {
		return items.map(item => item.id).sort((a, b) => a - b).join();
	}

	/** The paper the item pane shows in place of the selection, or null for Zotero's own choice. */
	paperBesidePDF(selected) {
		const paper = this.reader?.subject;
		if (!paper || !Array.isArray(selected)) return null;
		if (!selected.length) return paper;
		if (selected.length === 1 && selected[0].id === paper.id) return null;
		// A paper chosen elsewhere counts until the selection of the list changes.
		const chosen = this.elsewhere;
		return chosen?.id === paper.id && chosen.rows === this.rowsKey(selected) ? paper : null;
	}

	// The PDF pane was given a paper by something other than the selection of the list.
	chosen(item) {
		const rows = this.view.itemsView?.getSelectedItems?.() || [];
		const row = rows.length === 1 ? rows[0] : null;
		const same = !!row && (row.id === item.id || row.parentItemID === item.id || item.parentItemID === row.id);
		this.elsewhere = same ? null : { id: item.id, rows: this.rowsKey(rows) };
		this.drawItemPane();
	}

	/** Shows a paper that the list has no row for, for example in a different collection. */
	showElsewhere(paper) {
		if (!this.reader) return;
		this.reader.select([paper]);
		this.chosen(paper);
	}

	/** The button in the toolbar: opens the pane for what is selected, or closes it. */
	async toggle() {
		const reader = this.reader;
		if (reader) {
			// A comment that could not be saved keeps the pane open.
			if (await reader.canClose() && this.reader === reader) this.close();
			return;
		}
		if (!this.tree.isConnected || this.win.closed || !this.view.itemsView) return;
		try {
			this.mount();
			// One selected paper shows its PDF, or says that it has none. Anything else asks for one paper.
			this.followed = null;
			this.followSelection();
		}
		catch (error) {
			this.close();
			Zotero.logError(error);
		}
	}

	get button() {
		const { plugin, view } = this;
		return this.tree.ownerDocument?.getElementById(view.tabID ? plugin.PDF_BUTTON_ID + "-" + view.tabID : plugin.PDF_BUTTON_ID);
	}

	mount() {
		// Leave Zotero's toolbar, virtualized tree and item pane in place.
		// The splitter can write a pixel width to its preceding sibling.
		this.originalWidth = this.tree.style.width;
		const anchor = this.layout?.pdfDivider || this.tree;
		this.reader = new CitationGraphReader(this.win, anchor, async () => {
			const reader = this.reader;
			if (reader && await reader.canClose() && this.reader === reader) this.close();
		}, true);
		this.host.classList.add("cg-library-reader");
		this.host.setAttribute("data-paper-pdf", "1");
		this.reader.root.setAttribute("data-paper-reader", "1");
		this.layout?.setReader(this.reader);
		this.follow();
		this.watchItemPane();
		this.button?.setAttribute("checked", "true");
		this.button?.setAttribute("aria-pressed", "true");
	}

	close() {
		this.version++;
		this.unfollow?.();
		this.unfollow = null;
		if (!this.reader) return;
		this.reader.destroy();
		this.reader = null;
		this.button?.removeAttribute("checked");
		this.button?.setAttribute("aria-pressed", "false");
		this.releaseItemPane();
		this.host.classList.remove("cg-library-reader");
		this.host.removeAttribute("data-paper-pdf");
		this.tree.style.width = this.originalWidth;
		this.layout?.setReader(null);
	}

	destroy() {
		this.tree.removeEventListener("dblclick", this.onDoubleClick, true);
		this.tree.removeEventListener("click", this.onClick, true);
		this.close();
	}
};
