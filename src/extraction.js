/* Observe the existing PDF queue and catalogue jobs. Closing a progress
 * window releases its UI, never the job or its cancellation handle. */
/* global CitationGraphExtractionTask, CitationGraphExtractionWindow, Zotero */
"use strict";

var CitationGraphExtraction = class {
	constructor(plugin) {
		this.plugin = plugin;
		this.active = new Set();
		this.current = null;
		this.nextID = 0;
		this.views = new Map();
		this.footers = new Map();
	}

	enabledSources() {
		const sources = this.plugin.citationSources();
		const names = [];
		if (sources.pdf) names.push("pdf");
		if (sources.catalogue) {
			names.push("openalex");
			if (this.plugin.pref("useSemanticScholar", true)) names.push("s2");
		}
		return names;
	}

	begin(items, mode, { win, frame, show = false, automatic = false, previous } = {}) {
		const task = new CitationGraphExtractionTask(++this.nextID, items, mode, this.enabledSources(), previous);
		task.frame = frame;
		task.automatic = automatic;
		this.active.add(task);
		if (!automatic || !this.current?.running) this.current = task;
		if (show) this.open(win);
		this.refresh();

		// Native callbacks can arrive thousands of times during a cache hit.
		// Store every row but redraw both surfaces at most ten times per second.
		return {
			onSource: (item, source, status) => {
				task.update(item, source, status);
				this.schedule();
			},
			progress: fraction => {
				task.progress = Math.max(task.progress, Math.min(1, fraction || 0));
				this.schedule();
			},
			finish: outcome => {
				if (!this.active.delete(task)) return;
				task.finish(outcome);
				task.sources = this.enabledSources();
				task.frame = null;
				if (this.current === task && this.active.size) this.current = this.active.values().next().value;
				this.refresh();
			}
		};
	}

	settingsChanged() {
		if (!this.current || this.current.running) return;
		this.current.sources = this.enabledSources();
		this.refresh();
	}

	select(task) {
		if (!this.active.has(task)) return;
		this.current = task;
		this.refresh();
	}

	open(win, frame) {
		if (!this.current || this.closed) return;
		if (!win?.Zotero_Tabs || win.closed) win = Zotero.getMainWindow();
		if (!win?.openDialog) return;
		if (frame) this.select([...this.active].find(task => task.frame === frame));
		if (!this.views.has(win)) this.views.set(win, new CitationGraphExtractionWindow(this.plugin, win));
		try {
			this.views.get(win).open();
		}
		catch (error) {
			Zotero.logError(error);
		}
	}

	// Repeat exactly the original set, even if the user has since changed the
	// selection. A removed record must never be replaced by an unrelated item.
	async run(mode, win) {
		const previous = this.current;
		if (!previous || previous.running || this.closed || !["pdf", "verify"].includes(mode)) return;
		try {
			const items = Zotero.Items.get([...previous.byID.keys()]).filter(item => {
				const row = previous.byID.get(item?.id);
				return row && !item.deleted && row.libraryID === item.libraryID && row.key === item.key;
			});
			if (!items.length) throw Error("These papers are no longer in the library.");
			const options = { win, force: true, previous };
			if (mode === "pdf") await this.plugin.readPDFs(items, options);
			else await this.plugin.fetchItems(items, { ...options, replaceLocal: true });
		}
		catch (error) {
			if (this.current === previous) previous.message = this.plugin.shortError(error);
			this.refresh();
		}
	}

	schedule() {
		if (this.closed || this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = null;
			this.refresh();
		}, 100);
	}

	// Keep the regular graph footer when it can show this run. Other Zotero
	// tabs get the same clickable progress under the main content area.
	footer(win, task) {
		let button = this.footers.get(win);
		const usesPage = task?.frame && this.plugin.pageInFront(win) === task.frame;
		if (!task?.running || usesPage) {
			button?.remove();
			this.footers.delete(win);
			return;
		}
		if (!button) {
			const container = win.document.getElementById("appcontent");
			if (!container) return;
			const create = tag => win.document.createElementNS("http://www.w3.org/1999/xhtml", tag);
			button = create("button");
			button.id = "cg-extraction-progress";
			button.title = "Show reference extraction";
			button.append(create("span"), create("progress"));
			button.addEventListener("click", () => this.open(win));
			this.footers.set(win, button);
			container.appendChild(button);
		}
		const caption = task.message + " · " + task.completed + " of " + task.rows.length;
		button.firstElementChild.textContent = caption;
		button.lastElementChild.value = task.progress;
		button.lastElementChild.setAttribute("aria-label", caption);
	}

	refresh() {
		if (this.closed) return;
		for (const win of this.plugin._windows) {
			if (win.closed) continue;
			try {
				this.footer(win, this.current);
				this.views.get(win)?.render(this.current);
			}
			catch (error) {
				// Closing a browser or its progress dialog cannot interrupt a batch.
				Zotero.logError(error);
			}
		}
	}

	detach(win) {
		this.footers.get(win)?.remove();
		this.footers.delete(win);
		this.views.get(win)?.close();
		this.views.delete(win);
	}

	shutdown() {
		this.closed = true;
		clearTimeout(this.timer);
		for (const win of this.plugin._windows) this.detach(win);
		this.current = null;
		this.active.clear();
	}
};
