/* Zotero's Find Available PDF window owns the native progress bar, item table,
 * keyboard selection and double-click navigation. This instance only observes
 * extraction. Closing it leaves the work and other Zotero queues alone. */
/* global Zotero */
"use strict";

// Keep only the index on each native row. Zotero activates its id on a
// double click and uses the status number for its checkmark or error icon.
var CitationGraphExtractionRow = class {
	constructor(table, index) {
		this.table = table;
		this.index = index;
	}

	get item() { return this.table.items[this.index]; }
	get id() { return this.item.id; }
	get fileName() { return this.item.title || "Untitled"; }

	get status() {
		const { status } = this.item;
		if (this.table.succeeded(status)) return Zotero.ProgressQueue.ROW_SUCCEEDED;
		if (status === "running") return Zotero.ProgressQueue.ROW_PROCESSING;
		if (status === "failed") return Zotero.ProgressQueue.ROW_FAILED;
		return Zotero.ProgressQueue.ROW_QUEUED;
	}

	// Plain text fallback if a future version of Zotero changes its cells.
	get message() {
		const { table, item } = this;
		return [table.label(item.status), ...table.sources.map(key =>
			table.labels[key] + " " + table.label(item[key], key))].join(" · ");
	}
};

// Adapt the current job to Zotero's progressQueueTable. Zotero asks for a
// row by index when it comes into view. Avoid copying titles or scanning
// the whole collection on every change to a single paper.
var CitationGraphExtractionTable = class {
	constructor() {
		this.labels = { pdf: "PDF", openalex: "OpenAlex", s2: "Semantic Scholar" };
		this.states = {
			idle: "Not run", pending: "Waiting", running: "Working", done: "Done", cached: "Cached",
			missing: "Missing", empty: "Empty", unmatched: "No matches", partial: "Partial",
			failed: "Failed", skipped: "Skipped", cancelled: "Stopped", replaced: "Replaced"
		};
		this.listeners = new Set();
		this.rows = [];
		this.sources = [];
		this.items = [];
	}

	getTitle() { return "general.processing"; }
	getColumns() { return ["general.item", "itemFields.status"]; }
	getRows() { return this.rows; }
	getTotal() { return this.items.length; }

	addListener(name, callback) {
		if (name === "rowupdated") this.listeners.add(callback);
	}

	removeListener(name, callback) {
		if (name === "rowupdated") this.listeners.delete(callback);
	}

	update(task) {
		this.mode = task?.mode;
		this.items = task?.rows || [];
		this.sources = Object.keys(this.labels).filter(name => task?.sources.includes(name));
		if (this.rows.length !== this.items.length) {
			this.rows = Array.from({ length: this.items.length }, (_, index) => new CitationGraphExtractionRow(this, index));
		}
		for (const refresh of this.listeners) refresh();
	}

	label(status, key) {
		if (key === "status" && status === "missing") return this.mode === "pdf" ? "No PDF" : "No match";
		if (key && key !== "status") {
			if (status === "empty") return key === "pdf" ? "No text" : "No references";
			if (status === "missing") return key === "pdf" ? "No PDF" : "No match";
		}
		return this.states[status] || this.states.idle;
	}

	succeeded(status) {
		return ["done", "cached", "unmatched"].includes(status);
	}

	// The native table has one message column. Align source results within it
	// and decorate only the mounted rows, including those recycled on scroll.
	paint(tree) {
		const heading = tree.querySelector(".virtualized-table-header .label.message");
		if (heading) this.statusCell(heading);
		for (const row of tree.querySelectorAll(".row")) {
			const index = row.id.match(/-row-(\d+)$/)?.[1];
			const item = this.items[index];
			const cell = row.querySelector(".cell.message");
			if (!item || !cell) continue;
			row.dataset.itemId = item.id;
			row.dataset.status = item.status;
			const title = row.querySelector(".cell.fileName");
			if (title) title.title = this.rows[index].fileName;
			this.statusCell(cell, item);
		}
	}

	statusCell(cell, item) {
		const columns = ["status", ...this.sources];
		const signature = columns.map(key => key + "/" + (item?.[key] || "")).join(",");
		if (cell.firstElementChild?.dataset.cgColumns === signature) return;
		const span = () => cell.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", "span");
		const grid = span();
		grid.dataset.cgColumns = signature;
		grid.style.cssText = "display:grid;width:100%;min-width:0;align-items:center;text-align:center";
		grid.style.gridTemplateColumns = columns.map(key => key === "s2" ? "1.5fr" : "1fr").join(" ");
		for (const key of columns) {
			const label = this.labels[key] || "Status";
			const part = span();
			part.style.cssText = "overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-width:0";
			part.textContent = part.title = label;
			if (key !== "status") part.dataset.source = key;
			if (item) {
				const status = item[key] || "idle";
				part.dataset.status = status;
				part.textContent = key !== "status" && this.succeeded(status) ? "✓" : this.label(status, key);
				part.title = label + ": " + this.label(status, key);
				part.setAttribute("aria-label", part.title);
			}
			grid.append(part);
		}
		if (!item) cell.style.width = "100%";
		cell.replaceChildren(grid);
	}
};

var CitationGraphExtractionWindow = class {
	constructor(plugin, win) {
		this.plugin = plugin;
		this.win = win;
	}

	open() {
		if (this.dialog && !this.dialog.closed) {
			this.dialog.focus();
			this.render(this.plugin.extraction.current);
			return this.dialog;
		}
		// The first native render can precede both pageshow and subscription
		// to row updates. A finished job will have no later progress event.
		this.table = new CitationGraphExtractionTable();
		this.table.update(this.plugin.extraction.current);
		const dialog = this.win.openDialog("chrome://zotero/content/progressQueueDialog.xhtml", "",
			"chrome,close=yes,resizable=yes,dependent,dialog,centerscreen,width=820,height=420", { progressQueue: this.table });
		this.dialog = dialog;
		dialog.addEventListener("pageshow", () => {
			if (this.dialog !== dialog || dialog.closed) return;
			dialog.addEventListener("unload", () => {
				if (this.dialog === dialog) this.detach();
			}, { once: true });
			this.mount(dialog);
			this.render(this.plugin.extraction.current);
		}, { once: true });
		return dialog;
	}

	mount(dialog) {
		const doc = dialog.document;
		doc.title = "Reference Extraction";
		const root = doc.getElementById("progress-queue-root");
		Zotero.UIProperties.registerRoot(root);
		this.root = root;
		// Zotero normally assigns one third of the width to a short message.
		// Leave room for complete provider names while titles still elide.
		const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
		style.textContent = `
			#progress-queue-root { background-color: var(--material-toolbar, Canvas); }
			#tree .cell.fileName { flex: 1 1 0; min-width: 0; }
			#tree .cell.message { flex: 0 0 min(68%, 31em); min-width: 0; }
			#tree .virtualized-table-header .cell.message { margin-inline-end: 1.15em; }
			#tree .cell.message [data-cg-columns] > span { text-align: center; }
		`;
		root.append(style);
		this.label = doc.getElementById("label");
		this.label.setAttribute("role", "status");
		this.label.setAttribute("crop", "end");
		this.progress = doc.getElementById("progress-indicator");
		this.progress.setAttribute("aria-label", "Reference extraction progress");
		doc.getElementById("cancel-button").hidden = true;
		doc.getElementById("minimize-button").hidden = true;
		const close = doc.getElementById("close-button");
		close.hidden = false;
		close.addEventListener("command", () => dialog.close());
		dialog.addEventListener("keydown", event => {
			if (event.key === "Escape" && !event.defaultPrevented && !this.menu.open) dialog.close();
		});
		this.addCommands(doc);
		this.tree = doc.getElementById("tree");
		this.observer = new dialog.MutationObserver(() => this.table?.paint(this.tree));
		this.observer.observe(this.tree, { childList: true, subtree: true });
		root.dataset.cgExtraction = "true";
	}

	addCommands(doc) {
		const menu = this.menu = doc.createXULElement("menulist");
		menu.id = "cg-extraction-task";
		menu.setAttribute("aria-label", "Active extraction");
		menu.append(doc.createXULElement("menupopup"));
		menu.addEventListener("command", () => {
			const task = [...this.plugin.extraction.active].find(entry => String(entry.id) === menu.value);
			if (task) this.plugin.extraction.select(task);
		});
		this.root.prepend(menu);
		const bar = doc.createXULElement("hbox");
		bar.style.cssText = "margin-top:8px;gap:6px;flex-wrap:wrap;justify-content:end";
		const addButton = (mode, label, tooltip) => {
			const button = doc.createXULElement("button");
			button.id = "cg-run-" + mode;
			button.setAttribute("label", label);
			button.setAttribute("tooltiptext", tooltip);
			button.addEventListener("command", () => {
				if (!button.disabled) this.plugin.extraction.run(mode, this.win);
			});
			bar.append(button);
			return button;
		};
		this.local = addButton("pdf", "Run Local Reference Extraction", "Extract references from local PDFs without sending anything online.");
		this.online = addButton("verify", "Run Reference Extraction with APIs",
			"Send titles and DOIs to the enabled catalogues. Only successful lookups replace local results.");
		this.root.append(bar);
	}

	updateMenu(task) {
		const active = [...(this.plugin.extraction.active || [])];
		this.menu.hidden = active.length < 2;
		if (this.menu.hidden) return;
		const keys = active.map(job => job.id).join(",");
		if (keys !== this.menu.dataset.tasks) {
			this.menu.dataset.tasks = keys;
			const entries = active.map(job => {
				const entry = this.menu.ownerDocument.createXULElement("menuitem");
				const first = job.rows[0]?.title || "Untitled";
				const mode = job.mode === "pdf" ? "PDF" : "API";
				entry.setAttribute("label", mode + " · " + first.slice(0, 60) + " (" + job.rows.length + ")");
				entry.setAttribute("value", job.id);
				return entry;
			});
			this.menu.firstElementChild.replaceChildren(...entries);
		}
		this.menu.value = String(task?.id);
	}

	render(task) {
		if (!this.root || this.dialog.closed) return;
		this.updateMenu(task);
		const count = Number.isInteger(task?.completed) ? " · " + task.completed + " of " + task.rows.length : "";
		this.label.value = (task?.message || "No extraction in progress") + count;
		this.label.setAttribute("tooltiptext", this.label.value);
		this.progress.value = Math.max(0, Math.min(1, task?.progress || 0)) * 100;
		const disabled = !task?.rows.length || task.running;
		this.local.disabled = disabled || !task.sources.includes("pdf");
		this.online.disabled = disabled || !task.sources.some(source => source === "openalex" || source === "s2");
		this.table.update(task);
		this.table.paint(this.tree);
	}

	detach() {
		this.observer?.disconnect();
		this.observer = this.root = this.local = this.online = this.label = this.progress = null;
		this.menu = this.tree = this.table = this.dialog = null;
	}

	close() {
		const dialog = this.dialog;
		this.detach();
		if (dialog && !dialog.closed) dialog.close();
	}
};
