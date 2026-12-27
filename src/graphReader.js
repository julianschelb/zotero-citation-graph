/* Zotero's own paginated PDF preview, kept outside the graph's content window. */
/* global CitationGraphDesk, Zotero */
"use strict";

var CitationGraphReader = class {
	constructor(entry, close) {
		const doc = entry.win.document;
		const html = (tag, className, text = "") => {
			const element = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
			element.className = className;
			element.textContent = text;
			return element;
		};
		this.win = entry.win;
		this.splitter = doc.createXULElement("splitter");
		this.splitter.setAttribute("orient", "horizontal");
		this.splitter.setAttribute("resizebefore", "closest");
		this.splitter.setAttribute("resizeafter", "closest");
		this.root = doc.createXULElement("vbox");
		this.root.className = "cg-reader";
		this.root.setAttribute("role", "region");
		this.root.setAttribute("aria-label", "PDF preview");

		const bar = html("div", "cg-reader-bar");
		const closeButton = html("button", "cg-reader-close", "×");
		closeButton.title = "Close PDF preview";
		closeButton.setAttribute("aria-label", closeButton.title);
		closeButton.addEventListener("click", close);
		this.title = html("span", "cg-reader-title");
		bar.append(this.title, closeButton);

		const body = html("div", "cg-reader-body");
		this.message = html("div", "cg-reader-message");
		this.message.setAttribute("role", "status");
		this.preview = doc.createXULElement("attachment-preview");
		this.preview.setAttribute("aria-label", "PDF pages");
		this.preview.setAttribute("tabindex", "0");
		this.open = html("button", "cg-reader-open", "Open PDF");
		this.open.title = "Open at the current page in Zotero";
		this.open.tabIndex = 0;
		this.open.addEventListener("click", event => {
			// The native component hands its current page to ZoteroPane.
			this.preview.openAttachment(event).catch(error => Zotero.logError(error));
		});
		// Native Tab navigation looks for a focusable sibling after the preview.
		body.append(this.message, this.preview, this.open);
		this.root.append(bar, body);
		entry.splitter.before(this.splitter, this.root);
		this.preview.disableResize = false;
	}

	status(text) {
		this.message.textContent = text;
		this.message.hidden = !text;
		// Keep the preview measurable while Zotero fits the page to the pane.
		this.preview.style.visibility = text ? "hidden" : "visible";
		this.open.disabled = !!text;
	}

	select(items) {
		const item = items.length === 1 ? items[0] : null;
		this.title.title = this.title.textContent = item?.getField("title") || "PDF preview";
		// Metadata refreshes can select the same paper while reading page two.
		// Keep its page visible until we know the attachment actually changed.
		if (!item || item.id !== this.displayed) {
			this.displayed = null;
			this.status(item ? "Loading PDF…" : "Select one paper to see its PDF.");
		}
		// Coalesce arrow-key repeats. Only a single native render may run at a
		// time, and only the newest selection may reveal the resulting page.
		this.win.clearTimeout(this.timer);
		this.request = { item };
		this.timer = this.win.setTimeout(() => this.load(), 90);
	}

	async load() {
		if (this.busy || !this.request) return;
		this.busy = true;
		const request = this.request;
		try {
			const { item } = request;
			const attachment = item && await CitationGraphDesk.attachment(item.id);
			const local = attachment && !attachment.deleted && await attachment.fileExists();
			if (request !== this.request) return;
			if (!local) {
				this.displayed = null;
				if (item) this.status(attachment ? "The PDF is missing on this computer." : "This paper has no PDF attachment.");
				if (this.preview.item) {
					this.preview.item = null;
					await this.preview.discard();
				}
				return;
			}
			if (attachment.id !== this.preview.item?.id || !this.preview.hasPreview) {
				this.displayed = null;
				this.status("Loading PDF…");
				this.preview.item = attachment;
				await this.preview.render();
			}
			if (request !== this.request) return;
			this.displayed = this.preview.hasPreview ? item.id : null;
			this.status(this.preview.hasPreview ? "" : "Zotero could not preview this PDF.");
		}
		catch (error) {
			if (request !== this.request) return;
			this.displayed = null;
			this.status("Zotero could not preview this PDF.");
			Zotero.logError(error);
		}
		finally {
			this.busy = false;
			if (request === this.request) this.request = null;
			else if (this.request) this.load();
		}
	}

	destroy() {
		this.win.clearTimeout(this.timer);
		this.request = null;
		// Disconnecting the native element releases its reader and observers.
		this.preview.item = null;
		this.root.remove();
		this.splitter.remove();
	}
};
