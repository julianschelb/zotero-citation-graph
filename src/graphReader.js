/* Keep Zotero's reader and privileged attachment access outside the graph page. */
/* global CitationGraphDesk, CitationGraphNativeReader, CitationGraphPDFPolicy, Zotero */
"use strict";

var CitationGraphReader = class extends CitationGraphNativeReader {
	constructor(win, anchor, close, library = false) {
		super();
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

	select(items, attachment = null, location) {
		if (this.closed) return;
		// Clearing the selection must not take the PDF away mid-read. Keep the
		// last single paper until another one is selected or it leaves Zotero.
		const kept = this.paper;
		if (items.length === 1) this.paper = items[0];
		else if (kept && (CitationGraphPDFPolicy.trashed(kept) || !Zotero.Items.exists(kept.id))) this.paper = null;
		const item = this.paper || null;
		this.title.title = this.title.textContent = item?.getField("title") || "PDF reader";
		// Metadata notifications can repeat a selection, even as a comment saves.
		// Don't hide the reader, steal focus or reset the current page.
		if (!item || item.id !== this.displayed) {
			this.status(item ? "Loading PDF…" : "Select one paper to see its PDF.");
		}
		this.win.clearTimeout(this.timer);
		this.request = { item, attachment, location };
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
		const { item, location } = request;
		let local = null;
		try {
			const attachment = item && !item.deleted && (request.attachment || await CitationGraphDesk.attachment(item.id));
			const availability = await CitationGraphPDFPolicy.availability(attachment);
			if (request !== this.request) return;

			// Zotero can replace a linked file without changing the attachment ID.
			local = availability === "local" ? attachment : null;
			const version = local ? (await CitationGraphDesk.pdfInfo(local))?.version : null;
			if (request !== this.request) return;
			if (local && this.native?.itemID === local.id && this.fileVersion === version) {
				this.displayPDF(local);
				// A second Desk card can point to another page in this same PDF.
				if (location) await this.native.navigate(location);
				return;
			}

			await this.releasePreviousReader(request);
			if (request !== this.request || !item) return;
			if (!local) {
				this.explainUnavailablePDF(attachment, availability);
				return;
			}
			await this.mount(local, location);
			this.fileVersion = version;
			if (request !== this.request) return;
			this.displayPDF(local);
		}
		catch (error) {
			this.handleLoadFailure(error, request, local);
		}
	}

	displayPDF(attachment) {
		this.status("", attachment);
		// A repeated selection can be the first to display a newly mounted file.
		// Pair one library notification with the close sent by dispose().
		if (this.library && this.openedFile !== attachment.id) {
			this.openedFile = attachment.id;
			Zotero.Notifier.trigger("open", "file", attachment.id);
		}
	}

	dispose() {
		if (this.openedFile) {
			Zotero.Notifier.trigger("close", "file", this.openedFile);
			this.openedFile = null;
		}
		super.dispose();
	}

	async releasePreviousReader(request) {
		if (!this.browser) return;
		if (request.item) this.status("Loading PDF…");
		await this.save();
		if (request !== this.request) return;
		await this.updates;
		if (request === this.request) this.dispose();
	}

	explainUnavailablePDF(attachment, availability) {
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
		this.message.hidden = true;
		this.browser.style.visibility = "visible";
		this.reportError(error);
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
