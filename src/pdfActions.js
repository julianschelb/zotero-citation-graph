/* Local citation commands share the catalogue's entry points and progress
 * reporting. Enabling both sources never turns a local read into a lookup. */
/* global CitationGraphModel, CitationGraphResolver, Zotero */
"use strict";

var CitationGraphPDFActions = {
	_pdfReads: new Set(),
	_sourceObservers: [],

	citationSources() {
		return CitationGraphModel.citationSources();
	},

	watchCitationSources() {
		if (!Zotero.Prefs.registerObserver) return;
		const changed = () => {
			const sources = this.citationSources();
			if (!sources.pdf) this.stopReading();
			if (!sources.catalogue) CitationGraphResolver.cancelLookups();
			this.refreshViews();
		};
		for (const name of ["sources", "readOnOpen"]) {
			this._sourceObservers.push(Zotero.Prefs.registerObserver("citationgraph." + name, changed));
		}
	},

	// Menu commands and page commands both join the reader's serial queue.
	// Stop includes work waiting in that queue, but never a subsequent request.
	stopReading() {
		for (const task of this._pdfReads) task.stopped = true;
	},

	async readPDFs(items, { force = false, except = null, win = null } = {}) {
		items = CitationGraphModel.topLevel(items);
		if (!items.length || this._shuttingDown) return;
		if (!this.citationSources().pdf) throw new Error("Enable PDFs in Citation Graph Settings first.");
		const report = this.lookupReport(items.length, except, win, true);
		const task = { stopped: false };
		this._pdfReads.add(task);
		// Thousands of cache hits can finish in a second. Avoid queuing a DOM
		// update for each one while still delivering the first and last steps.
		let nextUpdate = 0;
		const progress = (fraction, text) => {
			if (task.stopped || (fraction < 1 && Date.now() < nextUpdate)) return;
			nextUpdate = Date.now() + 100;
			report.progress(fraction, text);
		};
		try {
			const summary = await this.pdfs().read(items, { force, stopped: () => task.stopped, progress });
			if (!this._shuttingDown) report.done(summary);
			return summary;
		}
		catch (error) {
			// A rejected command returns no graph to the asking page.
			except = null;
			if (!this._shuttingDown) report.failed(error);
			throw error;
		}
		finally {
			this._pdfReads.delete(task);
			if (this._shuttingDown) report.close?.();
			// A stopped or interrupted run may still have stored findings.
			this.refreshViews(except);
		}
	},

	async readPDFScope(scope, { win, entry, force } = {}) {
		if (!scope) return;
		const task = { stopped: false };
		this._pdfReads.add(task);
		try {
			const { items } = await this.collectForLookup(scope, entry, { local: true });
			if (!task.stopped) return this.readPDFs(items, { win, force, except: entry?.iframe });
		}
		finally {
			this._pdfReads.delete(task);
		}
	},

	// Keep the same pair of source choices in Tools and both shortcut menus.
	citationMenu(target, icon) {
		const selection = target === "menu-items" || target === "item";
		const entry = (source, id) => ({
			menuType: "menuitem",
			l10nID: target.startsWith("menu-")
				? "citation-graph-menu-" + id + "-" + target.slice(5)
				: "citation-graph-" + target + "-" + id,
			...(icon ? { icon } : {}),
			onShowing: (event, context) => {
				const enabled = !selection || this.topLevel(context.items).length > 0;
				context.setEnabled(this.citationSources()[source] && enabled);
			},
			onCommand: (event, context) => this.runFetchCommand(() => {
				const win = event.target.ownerDocument.defaultView;
				if (selection) return source === "pdf"
					? this.readPDFs(context.items, { win }) : this.fetchItems(context.items, { win });
				const scope = target === "collection" ? this.scopeForRows(context.collectionTreeRows) : this.scopeForSelection(win);
				return source === "pdf" ? this.readPDFScope(scope, { win }) : this.fetchScope(scope, win);
			})
		});
		return [entry("pdf", "read"), entry("catalogue", "fetch")];
	},

	citationSectionButtons() {
		return [
			{
				type: "cg-open",
				icon: this.rootURI + "content/icons/open16.svg",
				l10nID: "citation-graph-section-button-open",
				onClick: ({ item, doc }) => this.runFetchCommand(() => this.openGraphForItem(item, doc?.defaultView?.top))
			},
			{
				type: "cg-read",
				icon: this.rootURI + "content/icons/pdf20.svg",
				l10nID: "citation-graph-section-button-read",
				onClick: ({ item, doc }) => this.runFetchCommand(() => this.readPDFs([item], { win: doc?.defaultView?.top }))
			},
			{
				type: "cg-fetch",
				icon: this.rootURI + "content/icons/fetch16.svg",
				l10nID: "citation-graph-section-button-fetch",
				onClick: ({ item, doc }) => this.runFetchCommand(() => this.fetchItems([item], { force: true, win: doc?.defaultView?.top }))
			}
		];
	},

	// Zotero sizes its progress window to the widest line. Keep two short
	// lines, including a way to stop a read started outside a graph.
	windowPDFReport(count) {
		const popup = new Zotero.ProgressWindow({ closeOnClick: false });
		popup.changeHeadline(this.string("citation-graph-progress-title"));
		const line = new popup.ItemProgress("journalArticle", this.string("citation-graph-reading", { count }));
		const detail = new popup.ItemProgress(null, this.string("citation-graph-reading-stop"), line);
		popup.show();
		line.setProgress(100);
		detail.setProgress(100);
		return {
			close: () => popup.close(),
			progress: fraction => line.setText(this.string("citation-graph-reading-progress", {
				done: Math.round(fraction * count), count
			})),
			done: summary => {
				line.setText(this.string(summary.stopped ? "citation-graph-reading-stopped" : "citation-graph-reading-done", {
					links: summary.links, possible: summary.possible
				}));
				detail.setText(this.string("citation-graph-reading-files", {
					read: summary.read, cached: summary.cached, skipped: summary.missing + summary.empty + summary.truncated + (summary.error || 0)
				}));
				popup.startCloseTimer(8000);
			},
			failed: error => {
				line.setText(this.string("citation-graph-reading-failed"));
				line.setError();
				// Zotero expands this window to fit even a single unbroken word.
				const message = this.shortError(error);
				detail.setText(message.length > 28 ? message.slice(0, 27) + "…" : message);
				popup.startCloseTimer(12000);
			}
		};
	}
};
