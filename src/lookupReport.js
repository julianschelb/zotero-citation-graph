/* Menu jobs and reruns open the native extraction dialog. A graph reuses its
 * own status bar. Item-pane lookups without a graph can still use Zotero's
 * small progress window. All three observe the same resolver. */
/* global CitationGraphEditors, CitationGraphModel, CitationGraphResolver, Zotero */
"use strict";

var CitationGraphLookupReport = {
	/**
	 * Look items up and report on it; returns the resolver's summary.
	 * @param {Zotero.Item[]} items - attachments and notes stand for their parent item
	 * @param {Object} [options]
	 * @param {boolean} [options.force] - look up again what is already in the cache
	 * @param {XULElement} [options.except] - the page that asked. The new data, and a failure, are the answer to its own call
	 * @param {Window} [options.win] - the window in which a command of Zotero was given
	 */
	async fetchItems(items, options = {}) {
		const { except = null, win = null, show = false, previous } = options;
		items = CitationGraphModel.topLevel(items);
		let summary = { attempted: 0, resolved: 0, incomplete: 0, throttled: [] };
		if (!items.length || this._shuttingDown) return summary;
		this.requireCatalogue();
		const report = this.lookupReport(items.length, { except, win, detailed: show || !!previous });
		const { frame } = report;
		const operation = this.extraction?.begin(items, "verify", { win, frame, show, previous });
		const progress = (fraction, text) => {
			operation?.progress(fraction);
			report.progress(fraction, text);
		};
		const job = CitationGraphResolver.newLookup();
		if (frame) {
			this._pageLookups ||= new WeakMap();
			this._pageLookups.set(frame, job);
		}
		try {
			summary = await this.lookupReferences(items, job, progress, operation, options);
			if (!this._shuttingDown) report.done(summary);
		}
		catch (error) {
			// A deliberate stop must not raise an alert, open a fallback
			// progress window or refresh a page that is being torn down.
			if (this._shuttingDown) return summary;
			const cancelled = job.cancelled || job.generation === this._offlineLookupGeneration;
			operation?.finish({ cancelled, error: this.shortError(error) });
			if (cancelled) report.cancelled();
			else {
				Zotero.logError(error);
				report.failed(error);
				throw error;
			}
		}
		finally {
			if (this._pageLookups?.get(frame) === job) this._pageLookups.delete(frame);
			if (!this._shuttingDown) this.refreshViews(except);
		}
		return summary;
	},

	// Only a deliberate API rerun supersedes local evidence. The resolver
	// supplies the set of references saved successfully by this job.
	async lookupReferences(items, job, progress, operation, { force = false, replaceLocal = false }) {
		const summary = await CitationGraphResolver.resolveItems(items, {
			force, progress, job, onSource: operation?.onSource
		});
		if (replaceLocal) await this.pdfs().replaceWithCatalogue(items, job);
		operation?.finish({ replaced: replaceLocal ? job.replaced : null });
		if (job.openAlexOnly) summary.openAlexOnly = true;
		return summary;
	},

	cancelLookup(frame) {
		const job = this._pageLookups?.get(frame);
		if (job) CitationGraphResolver.cancelLookup(job);
	},

	closeLookupWindows() {
		for (const popup of this._lookupWindows || []) popup.close();
	},

	lookupReport(count, { except, win, pdf = false, detailed = false }) {
		// Native extraction owns the result and footer for menu and rerun jobs.
		// Avoid opening a second popup or covering an unrelated graph.
		if (detailed && this.extraction) return { progress() {}, done() {}, failed() {}, cancelled() {} };
		const page = except || this.pageInFront(win);
		const popup = () => pdf ? this.windowPDFReport(count) : this.windowLookupReport(count);
		if (!page) return popup();
		const owner = win || page.ownerDocument?.defaultView;
		const fallback = () => {
			// A collection switch can replace the asking page before the read ends.
			const current = this.pageInFront(owner);
			return current && current !== page ? this.pageLookupReport(current, count, false, pdf, popup) : popup();
		};
		return this.pageLookupReport(page, count, !!except, pdf, fallback);
	},

	// The page of a graph or a canvas that the user looks at, once it listens.
	pageInFront(win) {
		win = win?.Zotero_Tabs ? win : Zotero.getMainWindow();
		const entry = win && !win.closed ? CitationGraphEditors.selectedPage(this, win) : null;
		return entry && !entry.closed && entry.iframe?._cgReady ? entry.iframe : null;
	},

	pageLookupReport(frame, count, asked, pdf, fallback) {
		// Send each step only while the original browser can receive it.
		const post = message => {
			const listening = frame.isConnected !== false && !!frame._cgReady;
			if (listening) this.post(frame, { cg: "lookup", ...(pdf ? { pdf } : {}), ...message });
			return listening;
		};
		post({ phase: "start", count });
		return {
			frame,
			progress: (fraction, text) => post({ phase: "progress", fraction, text }),
			cancelled: () => post({ phase: "cancelled" }),
			done: summary => post({ phase: "done", summary }) || fallback().done(summary),
			// The page that asked gets the failure as the answer to its call.
			failed: error => asked || post({ phase: "failed", message: this.shortError(error) })
				|| fallback().failed(error)
		};
	},

	createProgressWindow() {
		const progressWindow = new Zotero.ProgressWindow({ closeOnClick: false });
		// Zotero calls this same close method on timeout. Track only our
		// own windows so disabling the plugin leaves other progress alone.
		if (progressWindow.close) {
			const windows = this._lookupWindows ||= new Set();
			const close = progressWindow.close;
			windows.add(progressWindow);
			progressWindow.close = () => {
				windows.delete(progressWindow);
				progressWindow.close = close;
				close.call(progressWindow);
			};
		}
		return progressWindow;
	},

	windowLookupReport(count) {
		const progressWindow = this.createProgressWindow();
		progressWindow.changeHeadline(this.string("citation-graph-progress-title"));
		const line = new progressWindow.ItemProgress("journalArticle", this.string("citation-graph-progress-start", { count }));
		progressWindow.show();
		// Zotero dims a line until it is done, and its circle for a part of the way is a
		// picture that current versions no longer have. So the line is shown as done, and only its text moves.
		line.setProgress(100);
		// A further line wraps inside the window. A description would stretch the window to its full length.
		const add = text => new progressWindow.ItemProgress(null, text, line).setProgress(100);
		return {
			cancelled: () => progressWindow.close?.(),
			progress: (fraction, text) => line.setText(text),
			done: summary => {
				const { text, details } = this.lookupSummary(summary);
				line.setText(text);
				if (details.length > 1) add(this.mixedLookupResult(summary));
				else details.forEach(add);
				progressWindow.startCloseTimer(details.length ? 10000 : 5000);
			},
			failed: error => {
				// Zotero’s setError requests a removed PNG and hardcodes red even
				// in dark mode. Keep the error mark and message in the native font.
				line.setText("✕ " + this.string("citation-graph-progress-failed"));
				add(this.windowError(error));
				progressWindow.startCloseTimer(12000);
			}
		};
	},

	// Zotero sizes one native row per detail. Two wrapped rows can push the
	// window past 120 px. Keep both counts together and the cause explicit.
	mixedLookupResult({ attempted, resolved, incomplete, throttled }) {
		const message = throttled.length ? "citation-graph-progress-mixed-limit" : "citation-graph-progress-mixed";
		return this.string(message, { retry: incomplete, unknown: attempted - resolved - incomplete });
	},

	// The full error is logged by fetchItems. A long system message or file
	// name can take up the entire popup, especially with double-width glyphs.
	windowError(error) {
		const text = this.shortError(error).replace(/ \(NS_ERROR_[A-Z_]+\)$/, "");
		const width = text.replace(/[^\x20-\x7e]/gu, "xx").length;
		if (width <= 70) return text;
		const writeFailed = /^(cannot|could not|failed to) write\b/i.test(text);
		return this.string(writeFailed ? "citation-graph-progress-write-failed" : "citation-graph-progress-see-log");
	},

	/** What a finished lookup found: one line, and a short sentence for each thing that is left. */
	lookupSummary({ attempted, resolved, incomplete, throttled, openAlexOnly }) {
		if (!attempted) return { text: this.string("citation-graph-progress-nothing"), details: [] };
		const details = [];
		if (incomplete) {
			details.push(throttled.length
				? this.string("citation-graph-progress-throttled", { services: throttled.join(", "), count: incomplete })
				: this.string("citation-graph-progress-incomplete", { count: incomplete }));
		}
		// A paper that a service did not answer for may still be found. Only the rest is in neither catalogue.
		const unknown = Math.max(0, attempted - resolved - incomplete);
		if (unknown) {
			const message = openAlexOnly ? "citation-graph-progress-no-openalex" : "citation-graph-progress-not-found";
			details.push(this.string(message, { count: unknown }));
		}
		return { text: this.string("citation-graph-progress-done", { found: resolved, count: attempted }), details };
	},

	// The first line of an error, without the folders it names.
	shortError(error) {
		const text = String(error?.message || error).split("\n")[0].replace(/(?:[A-Za-z]:)?[\\/](?:[^\\/\s:]+[\\/])+/g, "…/");
		return text.length > 140 ? text.slice(0, 139) + "…" : text;
	}
};
