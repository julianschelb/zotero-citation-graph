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
			this.extraction?.settingsChanged();
			if (!sources.pdf) this.stopReading();
			else if (!sources.readOnOpen) this.stopOpeningReads();
			if (!sources.catalogue) {
				// Remember why this batch ended even if the user re-enables it immediately.
				this._offlineLookupGeneration = CitationGraphResolver._lookupEpoch;
				CitationGraphResolver.cancelLookups();
			}
			this.refreshViews();
		};
		for (const name of ["sources", "readOnOpen"]) {
			this._sourceObservers.push(Zotero.Prefs.registerObserver("citationgraph." + name, changed));
		}
	},

	// Decide once for each collection page. A graph may load in the background,
	// and a completed read causes a refresh of that same graph.
	schedulePDFRead(entry) {
		if (entry.scope?.type !== "collection" || entry.board || entry.limited || !entry.itemIDs?.size) return;
		if (entry.readOnOpenHandled || entry.closed || this._shuttingDown) return;
		if (!entry.win?.Zotero_Tabs || !entry.iframe?._cgReady || this.pageInFront(entry.win) !== entry.iframe) return;
		entry.readOnOpenHandled = true;
		const sources = this.citationSources();
		if (!sources.pdf || !sources.readOnOpen) return;

		// Do not queue collections the user passes while navigating the tree.
		const task = { entry, stopped: false };
		this._pdfReads.add(task);
		task.timer = setTimeout(() => this.readOpenedCollection(task), 600);
	},

	// Leaving a page pauses only its automatic work. Explicit Stop, manual
	// reads and clearing the cache keep it paused until a new opening.
	pausePDFRead(entry) {
		for (const task of this._pdfReads) {
			if (task.entry !== entry || task.stopped) continue;
			entry.readOnOpenHandled = false;
			this.cancelPDFRead(task);
		}
	},

	stopOpeningReads(frame = null) {
		for (const task of this._pdfReads) {
			if (task.entry && (!frame || task.entry.iframe === frame)) this.cancelPDFRead(task);
		}
	},

	cancelPDFRead(task) {
		task.stopped = true;
		if (task.timer !== undefined) {
			clearTimeout(task.timer);
			this._pdfReads.delete(task);
		}
	},

	// A tab can lose visibility before Zotero delivers its selection event.
	// Only a navigation pause should resume. Stop and opt-out are final.
	openingReadStopped(task) {
		if (task.stopped) return true;
		const { entry } = task;
		if (!this._shuttingDown && !entry.closed && !entry.limited && this.pageInFront(entry.win) === entry.iframe) return false;
		entry.readOnOpenHandled = false;
		task.stopped = true;
		return true;
	},

	async readOpenedCollection(task) {
		delete task.timer;
		const { entry } = task;
		const frame = entry.iframe;
		const stopped = () => this.openingReadStopped(task);
		// Never move an automatic report to a different collection or a popup.
		const post = message => {
			if (!entry.closed && !this._shuttingDown && frame.isConnected !== false) {
				this.post(frame, { cg: "lookup", pdf: true, automatic: true, ...message });
			}
		};
		let summary, showProgress, operation, failure;
		try {
			if (stopped()) return;
			const { items } = await this.collectForLookup(entry.scope, entry, { local: true });
			if (!items.length || stopped()) return;
			operation = this.extraction?.begin(items, "pdf", { frame, automatic: true });
			// A quick check of saved results should leave the status line alone.
			// A single long book can take seconds before the first page update.
			showProgress = setTimeout(() => {
				if (!stopped()) post({ phase: "start" });
			}, 250);
			let nextUpdate = Date.now() + 250;
			const progress = (fraction, text) => {
				operation?.progress(fraction);
				if (Date.now() < nextUpdate || stopped()) return;
				clearTimeout(showProgress);
				nextUpdate = Date.now() + 100;
				post({ phase: "progress", fraction, text });
			};
			summary = await this.pdfs().read(items, { stopped, progress, onSource: operation?.onSource });
			if (!stopped() && (summary.scanned || summary.error)) post({ phase: "done", summary });
			else post({ phase: "idle" });
		}
		catch (error) {
			failure = this.shortError(error);
			if (stopped()) post({ phase: "idle" });
			else post({ phase: "failed", message: this.shortError(error) });
		}
		finally {
			clearTimeout(showProgress);
			operation?.finish({ cancelled: task.stopped || summary?.stopped, error: failure });
			this._pdfReads.delete(task);
			if (summary?.changed && !this._shuttingDown) this.refreshAfterReading(entry.libraryID, summary);
		}
	},

	// Recording a missing file must not rebuild a Timeline during a scroll.
	refreshAfterReading(libraryID, summary) {
		const libraries = new Set([libraryID]);
		if (summary.linksChanged) this.refreshViews(null, libraries);
		else this.refreshCitationSections(libraries);
	},

	// Menu commands and page commands both join the reader's serial queue.
	// Stop includes work waiting in that queue, but never a subsequent request.
	stopReading() {
		for (const task of this._pdfReads) this.cancelPDFRead(task);
	},

	async readPDFs(items, { force = false, except = null, win = null, show = false, previous } = {}) {
		items = CitationGraphModel.topLevel(items);
		if (!items.length || this._shuttingDown) return;
		if (!this.citationSources().pdf) throw new Error("Enable PDFs in Citation Graph Settings first.");
		if (except) this.stopOpeningReads(except);
		const report = this.lookupReport(items.length, { except, win, pdf: true, detailed: show || !!previous });
		const operation = this.extraction?.begin(items, "pdf", { win, frame: report.frame, show, previous });
		const task = { stopped: false };
		this._pdfReads.add(task);
		// Thousands of cache hits can finish in a second. Avoid queuing a DOM
		// update for each one while still delivering the first and last steps.
		let nextUpdate = 0;
		const progress = (fraction, text) => {
			operation?.progress(fraction);
			if (task.stopped || (fraction < 1 && Date.now() < nextUpdate)) return;
			nextUpdate = Date.now() + 100;
			report.progress(fraction, text);
		};
		try {
			const summary = await this.pdfs().read(items, {
				force, stopped: () => task.stopped, progress, onSource: operation?.onSource
			});
			operation?.finish({ cancelled: summary.stopped });
			if (!this._shuttingDown) report.done(summary);
			return summary;
		}
		catch (error) {
			operation?.finish({ error: this.shortError(error) });
			// A rejected command returns no graph to the asking page.
			except = null;
			if (!this._shuttingDown) report.failed(error);
			throw error;
		}
		finally {
			this._pdfReads.delete(task);
			// A stopped or interrupted run may still have stored findings.
			this.refreshViews(except);
		}
	},

	async readPDFScope(scope, { win, entry, force, show } = {}) {
		if (!scope) return;
		const task = { stopped: false };
		this._pdfReads.add(task);
		try {
			const { items } = await this.collectForLookup(scope, entry, { local: true });
			if (!task.stopped) return this.readPDFs(items, { win, force, show, except: entry?.iframe });
		}
		finally {
			this._pdfReads.delete(task);
		}
	},

	extractionMenu() {
		return {
			menuType: "menuitem", l10nID: "citation-graph-menu-extraction",
			onShowing: (event, context) => context.setEnabled(!!this.extraction?.current),
			onCommand: event => this.extraction.open(event.target.ownerDocument.defaultView)
		};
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
				const win = event?.target?.ownerDocument?.defaultView || null;
				const options = { win, show: true };
				if (selection) return source === "pdf"
					? this.readPDFs(context.items, options) : this.fetchItems(context.items, options);
				const scope = target === "collection" ? this.collectionMenuScope(context) : this.scopeForSelection(win);
				return source === "pdf" ? this.readPDFScope(scope, options) : this.fetchScope(scope, win, options);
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
		const popup = this.createProgressWindow();
		popup.changeHeadline(this.string("citation-graph-progress-title"));
		const line = new popup.ItemProgress("journalArticle", this.string("citation-graph-reading", { count }));
		const detail = new popup.ItemProgress(null, this.string("citation-graph-reading-stop"), line);
		popup.show();
		line.setProgress(100);
		detail.setProgress(100);
		return {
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
				line.setText("✕ " + this.string("citation-graph-reading-failed"));
				// Zotero expands this window to fit even a single unbroken word.
				const message = this.shortError(error);
				detail.setText(message.length > 28 ? message.slice(0, 27) + "…" : message);
				popup.startCloseTimer(12000);
			}
		};
	}
};
