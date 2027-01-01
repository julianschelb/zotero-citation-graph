/* Keep Zotero's reader and privileged attachment access outside the graph page. */
/* global CitationGraphDesk, CitationGraphNativeReader, CitationGraphPDFPolicy, Zotero */
"use strict";

var CitationGraphReader = class extends CitationGraphNativeReader {
	// A held arrow key must never start a load between two of its repeats.
	static FOLLOW_DELAY = 200;
	static OPEN_DELAY = 90;
	// A PDF that the selection only passed over has not been read.
	static READ_DELAY = 3000;

	constructor(win, anchor, close, library = false) {
		super();
		const doc = win.document;
		const html = (tag, className, text = "") => {
			const element = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
			element.className = className;
			element.textContent = text;
			return element;
		};
		const button = (name, label, action) => {
			const element = html("button", "cg-icon cg-reader-" + name);
			element.title = label;
			element.setAttribute("aria-label", label);
			element.addEventListener("click", action);
			return element;
		};
		this.win = win;
		this.library = library;
		this.onUnload = () => this.destroy();
		win.addEventListener("unload", this.onUnload, { once: true });
		this.splitter = doc.createXULElement("splitter");
		this.splitter.setAttribute("aria-label", "Resize PDF reader");
		this.splitter.setAttribute("tooltiptext", "Resize PDF reader");
		this.splitter.setAttribute("orient", "horizontal");
		this.splitter.setAttribute("resizebefore", "closest");
		this.splitter.setAttribute("resizeafter", "closest");
		this.root = doc.createXULElement("vbox");
		this.root.className = "cg-reader";
		this.root.setAttribute("role", "region");
		this.root.setAttribute("aria-label", "PDF reader");

		const bar = html("div", "cg-reader-bar");
		this.title = html("span", "cg-reader-title");
		this.keep = button("keep", "Keep This PDF", () => this.setKept(!this.kept));
		this.open = button("open", "Open PDF in a new tab", () => this.openTab().catch(error => this.reportError(error)));
		this.closeButton = button("close", "Close PDF reader", close);
		this.keep.disabled = this.open.disabled = true;
		bar.append(this.title, this.keep, this.open, this.closeButton);
		this.setKept(false);

		// The message takes the place of a PDF: while one loads, and for a paper without one.
		this.message = html("div", "cg-reader-message");
		this.popupset = doc.createXULElement("popupset");
		this.root.append(bar, this.message, this.popupset);
		anchor.after(this.splitter, this.root);
		this.sidebarWidth = 230;
		this.sidebarOpen = false;
	}

	// Selection no longer replaces the document. An explicit open still does.
	setKept(kept) {
		const resume = !kept && this.selectionWhileKept;
		this.selectionWhileKept = null;
		this.kept = kept;
		this.keep.setAttribute("aria-pressed", String(kept));
		this.keep.title = kept ? "Follow the selection again" : "Keep this PDF while you select other papers";
		// The row was already selected. Zotero will not emit a second event.
		if (resume && !this.gone(resume.item)) {
			this.select([resume.item], this.gone(resume.attachment) ? null : resume.attachment);
		}
	}

	setTitle(item) {
		this.title.title = this.title.textContent = item?.getField("title") || "PDF reader";
	}

	/** The paper this pane is about: the one whose PDF it shows, or whose missing PDF it explains.
	 * The item pane beside it shows the same paper. */
	get subject() {
		return this.paper && !this.gone(this.paper) ? this.paper : null;
	}

	status(text, attachment = null, paper = null) {
		this.message.textContent = text;
		this.message.hidden = !text;
		if (this.browser) this.browser.style.visibility = text ? "hidden" : "visible";
		this.attachment = attachment;
		this.open.disabled = this.keep.disabled = !attachment;
		this.displayed = text ? null : paper.id;
		this.shown = text ? null : paper;
		if (!text) this.currentTitle = this.title.textContent;
	}

	gone(item) {
		return !!item && (CitationGraphPDFPolicy.trashed(item) || !Zotero.Items.exists(item.id));
	}

	// Settle which paper the reader is about. False while Keep This PDF holds.
	accepts(items, explicit) {
		// Clearing the selection must not take the PDF away mid-read. Keep the
		// last single paper until another one is selected or it leaves Zotero.
		if (this.gone(this.paper)) this.paper = null;
		// Keep This PDF holds a document against selection only. It gives way
		// to an explicit open and to a file that has left Zotero.
		if (explicit || !this.paper || this.gone(this.attachment)) {
			// A direct open or a removal takes precedence over a held selection.
			this.selectionWhileKept = null;
			this.setKept(false);
		}
		else if (this.kept) return false;
		if (items.length === 1) this.paper = items[0];
		// Anything but one paper keeps the document and cancels a pending switch.
		else if (this.shown && !this.gone(this.shown)) this.paper = this.shown;
		return true;
	}

	// A file opened from its own row or a pinned page stays the file of its
	// paper. Without one, each refresh asks Zotero for the best attachment.
	chooseFile(item, attachment) {
		const chosen = attachment || this.chosen;
		const same = !!chosen && !!item && (item.id === chosen.id || item.id === chosen.parentItemID);
		this.chosen = attachment || (same && !this.gone(chosen) ? chosen : null);
		return this.chosen;
	}

	announce(item, explicit) {
		this.explained = null;
		this.setTitle(item);
		// Passing rows with the arrow keys must not read "Loading" for each.
		this.message.setAttribute("aria-live", explicit ? "polite" : "off");
		this.status(item ? "Loading PDF…" : "Select one paper to see its PDF.");
	}

	/** Follows a selection, or opens what the user asked for explicitly.
	 * @param {boolean} [explicit] - a double-click or a pinned page, not a selection */
	select(items, attachment = null, location, explicit = false) {
		if (this.closed) return;
		if (!this.accepts(items, explicit)) {
			this.selectionWhileKept = items.length === 1 ? { item: items[0], attachment } : null;
			return;
		}
		const item = this.paper || null;
		// The selection notice that follows a double-click or a pinned page
		// names the same paper. It must not undo the page or the attachment.
		const pending = this.request;
		if (!explicit && pending?.explicit && pending.item === item) return;
		attachment = this.chooseFile(item, attachment);

		// The PDF on screen stays until its successor is ready, so that moving
		// down a list never blanks the reader or steals focus. What the pane
		// says about a paper without a PDF stays too, while it is asked again.
		if (!item || (this.displayed == null && this.explained !== item.id)) this.announce(item, explicit);
		this.win.clearTimeout(this.timer);
		this.request = { item, attachment, location, explicit };
		const delay = explicit ? CitationGraphReader.OPEN_DELAY : CitationGraphReader.FOLLOW_DELAY;
		this.timer = this.win.setTimeout(() => this.load(), delay);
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

	// Null when a later request has taken over.
	async findFile(request) {
		const { item } = request;
		const attachment = item && !item.deleted && (request.attachment || await CitationGraphDesk.attachment(item.id));
		const availability = await CitationGraphPDFPolicy.availability(attachment);
		if (request !== this.request) return null;

		// Zotero can replace a linked file without changing the attachment ID.
		const local = availability === "local" ? attachment : null;
		const version = local ? (await CitationGraphDesk.pdfInfo(local))?.version : null;
		return request === this.request ? { attachment, availability, local, version } : null;
	}

	async loadSelection(request) {
		const { item, location } = request;
		let local = null;
		try {
			const file = await this.findFile(request);
			if (!file) return;
			local = file.local;
			if (local && this.native?.itemID === local.id && this.fileVersion === file.version) {
				this.displayPDF(local, request);
				// An explicit request may point to another page in this same PDF.
				if (location) await this.native.navigate(location);
				return;
			}
			// A paper without a PDF here takes the place of the last one, so that this
			// pane and the item pane beside it are always about the same paper.
			await this.releasePreviousReader(request);
			if (request !== this.request || !item) return;
			if (!local) {
				this.explainUnavailablePDF(item, file.attachment, file.availability);
				return;
			}
			await this.mount(local, location ?? CitationGraphNativeReader.lastPage(local.id));
			this.fileVersion = file.version;
			if (request !== this.request) return;
			this.displayPDF(local, request);
		}
		catch (error) {
			this.handleLoadFailure(error, request, local);
		}
	}

	displayPDF(attachment, request) {
		this.explained = null;
		this.status("", attachment, request.item);
		this.seen = true;
		this.markRead(attachment, request.explicit);
	}

	// Tell Zotero that this file was opened, once, and pair it with the close
	// sent by dispose(). Zotero stores a last-read time for each such notice.
	// A paper that the selection only passed over must not count as read.
	markRead(attachment, explicit) {
		if (!this.library || this.openedFile === attachment.id || this.reading === attachment.id) return;
		this.stopReadTimer();
		const browser = this.browser;
		const events = ["wheel", "pointerdown", "keydown"];
		const mark = () => {
			this.stopReadTimer();
			if (this.closed || this.native?.itemID !== attachment.id) return;
			this.openedFile = attachment.id;
			Zotero.CitationGraph?.attachmentRead(attachment);
			Zotero.Notifier.trigger("open", "file", attachment.id);
		};
		if (explicit) return mark();
		this.reading = attachment.id;
		this.readTimer = this.win.setTimeout(mark, CitationGraphReader.READ_DELAY);
		for (const type of events) browser.addEventListener(type, mark, true);
		this.stopReading = () => {
			for (const type of events) browser.removeEventListener(type, mark, true);
		};
	}

	stopReadTimer() {
		this.win.clearTimeout(this.readTimer);
		this.stopReading?.();
		this.readTimer = this.stopReading = this.reading = null;
	}

	dispose() {
		this.stopReadTimer();
		if (this.openedFile) {
			Zotero.Notifier.trigger("close", "file", this.openedFile);
			this.openedFile = null;
		}
		super.dispose();
	}

	async releasePreviousReader(request) {
		if (!this.browser) return;
		this.replaced = { attachment: this.attachment, paper: this.shown };
		if (request.item) {
			this.message.setAttribute("aria-live", request.explicit ? "polite" : "off");
			this.setTitle(request.item);
			this.status("Loading PDF…");
		}
		await this.save();
		if (request !== this.request) return;
		await this.updates;
		if (request === this.request) this.dispose();
	}

	explainUnavailablePDF(item, attachment, availability) {
		this.explained = item.id;
		this.setTitle(item);
		this.message.setAttribute("aria-live", "polite");
		if (availability === "download") this.status("Open this PDF in Zotero to download the latest copy.");
		else if (attachment) this.status("The PDF is missing on this computer.");
		else this.status("This paper has no PDF attachment.");
	}

	handleLoadFailure(error, request, local) {
		if (!this.ready) {
			Zotero.logError(error);
			this.dispose();
			if (request === this.request) this.status("Could not load the PDF here. Try opening it in a tab.", local);
			return;
		}

		// Keep the previous editor available to recover an unsaved comment.
		if (request !== this.request) return;
		this.title.title = this.title.textContent = this.currentTitle;
		const { attachment, paper } = this.replaced || {};
		if (attachment && paper) {
			this.status("", attachment, paper);
			this.paper = paper;
		}
		else {
			this.message.hidden = true;
			this.browser.style.visibility = "visible";
		}
		this.reportError(error);
	}

	static closing = new Set();

	static async flush() {
		await Promise.all(this.closing);
	}

	destroy() {
		if (this.closed) return;
		this.closed = true;
		this.selectionWhileKept = null;
		this.win.removeEventListener("unload", this.onUnload);
		this.win.clearTimeout(this.timer);
		this.request = null;
		this.status("Closing PDF…");
		this.splitter.remove();
		this.root.hidden = true;
		// Wait for late native observers and in-flight writes before removing
		// the document, even if the host tab has already closed.
		const pending = Promise.allSettled([this.saveDetached(), this.loading, this.updates]).then(results => {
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
