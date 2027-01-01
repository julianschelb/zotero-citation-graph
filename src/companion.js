/* Companion protocol v1. The first plugin owns the reader, even when the
 * other panel is on screen. Changing panels must never move a live browser. */
/* global Zotero, CitationGraphLibraryReader */
"use strict";

var CitationGraphCompanion = class {
	constructor(plugin) {
		this.plugin = plugin;
		this.version = 1;
		this.ownsPDF = !this.peer?.ownsPDF;
		this.resume = new Map();
		const changed = ({ id }) => {
			if (id === "paper-canvas@julianschelb.github.io") this.changed();
		};
		this.observer = { startup: changed, shutdown: changed };
		Zotero.Plugins?.addObserver(this.observer);
	}

	get peer() {
		const other = Zotero.PaperCanvas?.companion;
		return other?.version === this.version ? other : null;
	}

	get available() {
		return !!this.peer;
	}

	send(ids, win) {
		return this.peer?.receive(ids, win) ?? false;
	}

	receive(ids, win) {
		if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isSafeInteger) || win.closed) return false;
		const items = Zotero.Items.get(ids);
		if (items.length !== ids.length || items.some(item => !item?.isRegularItem() || item.deleted)) return false;
		return this.plugin.openGraphForItem(items[0], win);
	}

	// Only the owner listens for double clicks and selection changes. The
	// client forwards the two actions that can originate inside its panel.
	watch(view, pane) {
		if (!this.ownsPDF) {
			this.plugin._libraryReaders.set(view, {
				openPaper: (item, page) => this.peer?.openPaper(view, item, page),
				showElsewhere: item => this.peer?.showElsewhere(view, item)
			});
			return;
		}
		const reader = new CitationGraphLibraryReader(this.plugin, pane.win, view, pane.tree, pane.layout);
		this.plugin._libraryReaders.set(view, reader);
		const active = this.peer?.activeLayout(view);
		if (active) this.useLayout(view, active);
	}

	openPaper(view, item, page) {
		if (this.ownsPDF) return this.plugin._libraryReaders.get(view)?.openPaper(item, page);
	}

	showElsewhere(view, item) {
		if (this.ownsPDF) this.plugin._libraryReaders.get(view)?.showElsewhere(item);
	}

	activeLayout(view) {
		const layout = this.plugin._libraryPanes.get(view)?.layout;
		return layout?.root ? layout : null;
	}

	// Transfer only the five divider positions and the user's orientation.
	// Each plugin retains its private panel state.
	yieldPanel(view) {
		const layout = this.activeLayout(view);
		if (!layout) return null;
		const { top, wide, left, list, rows } = layout.sizes;
		this.plugin._libraryPanes.get(view).close();
		return { top, wide, left, list, rows, layout: layout.layout };
	}

	show({ view, layout }) {
		const sizes = this.peer?.yieldPanel(view);
		if (sizes) {
			Object.assign(layout.sizes, sizes);
			layout.layout = sizes.layout;
			layout.save();
		}
		const owner = this.ownsPDF ? this : this.peer;
		owner?.useLayout(view, layout);
		return true;
	}

	// Reuse the current splitter and notify the visible grid when the
	// reader opens or closes. Never reparent the PDF browser.
	useLayout(view, layout) {
		if (!this.ownsPDF) return;
		const reader = this.plugin._libraryReaders.get(view);
		if (!reader) return;
		reader.layout = layout || this.plugin._libraryPanes.get(view)?.layout;
		reader.layout?.setReader(reader.reader || null);
	}

	unwatch(view) {
		const reader = this.plugin._libraryReaders.get(view);
		if (this.ownsPDF) {
			const pdf = reader?.reader;
			if (pdf && this.plugin._shuttingDown && this.peer) {
				// The old PDF can still be visible while the next paper loads.
				const pending = pdf.request;
				this.resume.set(view, {
					paper: pdf.subject,
					attachment: pending ? pending.attachment : pdf.attachment,
					location: pending?.location,
					explicit: !!pending?.explicit,
					kept: pdf.kept,
					selectionWhileKept: pdf.selectionWhileKept
				});
			}
			reader?.destroy();
		}
		else this.peer?.useLayout(view, null);
		this.plugin._libraryReaders.delete(view);
	}

	changed(resume = new Map()) {
		if (this.plugin._shuttingDown) return;
		const data = { cg: "companion", available: this.available };
		const panels = [...this.plugin._libraryPanes.values()].map(pane => pane.entry);
		for (const entry of [...this.plugin._tabs.values(), ...panels]) {
			if (entry?.iframe) this.plugin.post(entry.iframe, data);
		}
		if (this.ownsPDF || this.peer?.ownsPDF || !Zotero.Reader?.openPreview) return;
		this.ownsPDF = true;
		for (const [view, pane] of this.plugin._libraryPanes) {
			this.watch(view, pane);
			this.plugin.createPDFButton(pane.win, view);
			if (resume.has(view)) this.restore(view, resume.get(view));
		}
	}

	restore(view, state) {
		const { paper, attachment, location, explicit, kept, selectionWhileKept } = state;
		const controller = this.plugin._libraryReaders.get(view);
		if (!paper || paper.deleted) return controller.toggle();
		controller.mount();
		controller.reader.select([paper], attachment, location, explicit);
		// A kept PDF can differ from the selected row. In that case the
		// native details already belong to the paper we will follow next.
		if (kept && selectionWhileKept) controller.drawItemPane();
		else controller.chosen(paper);
		if (kept) {
			controller.reader.setKept(true);
			controller.reader.selectionWhileKept = selectionWhileKept;
		}
	}

	stop() {
		Zotero.Plugins?.removeObserver(this.observer);
		this.peer?.changed(this.resume);
		this.resume.clear();
	}
};
