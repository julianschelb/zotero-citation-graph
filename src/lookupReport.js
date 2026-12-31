/* How a citation lookup tells what it does. A lookup that a graph asked for, or
 * that was started from Zotero's menus while a graph or a canvas is in front,
 * reports in the status bar of that page. Without such a page it uses Zotero's
 * own small progress window, with one short line for each thing there is to say. */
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
	async fetchItems(items, { force = false, except = null, win = null } = {}) {
		items = CitationGraphModel.topLevel(items);
		let summary = { attempted: 0, resolved: 0, incomplete: 0, throttled: [] };
		if (!items.length) return summary;
		if (!this.citationSources().catalogue) throw new Error("Enable catalogues in Citation Graph Settings first.");
		const report = this.lookupReport(items.length, except, win);
		let failure = null;
		try {
			summary = await CitationGraphResolver.resolveItems(items, { force, progress: report.progress });
			report.done(summary);
		}
		catch (e) {
			Zotero.logError(e);
			failure = e;
			report.failed(e);
		}
		this.refreshViews(except);
		if (failure) throw failure;
		return summary;
	},

	lookupReport(count, asking, win, pdf = false) {
		const page = asking || this.pageInFront(win);
		const popup = () => pdf ? this.windowPDFReport(count) : this.windowLookupReport(count);
		if (!page) return popup();
		const owner = win || page.ownerDocument?.defaultView;
		const fallback = () => {
			// A collection switch can replace the asking page before the read ends.
			const current = this.pageInFront(owner);
			return current && current !== page ? this.pageLookupReport(current, count, false, pdf, popup) : popup();
		};
		return this.pageLookupReport(page, count, !!asking, pdf, fallback);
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
			progress: (fraction, text) => post({ phase: "progress", fraction, text }),
			done: summary => post({ phase: "done", summary }) || fallback().done(summary),
			// The page that asked gets the failure as the answer to its call.
			failed: error => asked || post({ phase: "failed", message: this.shortError(error) })
				|| fallback().failed(error)
		};
	},

	windowLookupReport(count) {
		const progressWindow = new Zotero.ProgressWindow({ closeOnClick: false });
		progressWindow.changeHeadline(this.string("citation-graph-progress-title"));
		const line = new progressWindow.ItemProgress("journalArticle", this.string("citation-graph-progress-start", { count }));
		progressWindow.show();
		// Zotero dims a line until it is done, and its circle for a part of the way is a
		// picture that current versions no longer have. So the line is shown as done, and only its text moves.
		line.setProgress(100);
		// A further line wraps inside the window. A description would stretch the window to its full length.
		const add = text => new progressWindow.ItemProgress(null, text, line).setProgress(100);
		return {
			progress: (fraction, text) => line.setText(text),
			done: summary => {
				const { text, details } = this.lookupSummary(summary);
				line.setText(text);
				details.forEach(add);
				progressWindow.startCloseTimer(details.length ? 10000 : 5000);
			},
			failed: error => {
				line.setText(this.string("citation-graph-progress-failed"));
				line.setError();
				add(this.shortError(error));
				progressWindow.startCloseTimer(12000);
			}
		};
	},

	/** What a finished lookup found: one line, and a short sentence for each thing that is left. */
	lookupSummary({ attempted, resolved, incomplete, throttled }) {
		if (!attempted) return { text: this.string("citation-graph-progress-nothing"), details: [] };
		const details = [];
		if (incomplete) {
			details.push(throttled.length
				? this.string("citation-graph-progress-throttled", { services: throttled.join(", "), count: incomplete })
				: this.string("citation-graph-progress-incomplete", { count: incomplete }));
		}
		// A paper that a service did not answer for may still be found. Only the rest is in neither catalogue.
		const unknown = Math.max(0, attempted - resolved - incomplete);
		if (unknown) details.push(this.string("citation-graph-progress-not-found", { count: unknown }));
		return { text: this.string("citation-graph-progress-done", { found: resolved, count: attempted }), details };
	},

	// The first line of an error, without the folders it names.
	shortError(error) {
		const text = String(error?.message || error).split("\n")[0].replace(/(?:[A-Za-z]:)?[\\/](?:[^\\/\s:]+[\\/])+/g, "…/");
		return text.length > 140 ? text.slice(0, 139) + "…" : text;
	}
};
