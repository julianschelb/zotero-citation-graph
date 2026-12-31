/* Toolbar and menu commands. Their string IDs are part of the public page API. */
(function () {
	"use strict";

	const { findElement, strings, SHORTCUTS } = window.CGPageTools;
	// Quotes protect delimiters. A leading apostrophe also keeps imported
	// titles and notes that start like formulas as literal spreadsheet text.
	function csvCell(value) {
		let text = String(value ?? "");
		if (typeof value === "string" && /^\s*[=+@-]/u.test(text)) text = "'" + text;
		return '"' + text.replaceAll('"', '""') + '"';
	}

	// Both keyboard shortcuts and native menus dispatch the same commands.
	const actions = new Map(Object.entries({
		overview: app => app.refresh("overview"),
		view: (app, view) => app.setView(view),
		layout: (app, layout) => app.setGraphLayout(layout),
		sidebar: app => app.toggleSidebar(),
		pane: app => app.host.togglePane(),
		sort(app, order) {
			// Rebuild the ranking without discarding the current selection.
			app.state.sort = order;
			// A new order starts at its first item.
			const list = findElement("#papers");
			if (list) list.parentElement.scrollTop = 0;
			app.renderSidebar();
			app.save();
		},
		"item-display": (app, choice) => app.setItemDisplay(choice),
		colour: (app, mode) => app.changeColourMode(mode),
		"show-groups": app => app.setHidden([]),
		group(app, group) {
			const hidden = app.state.hidden;
			app.setHidden(app.hidden.has(group) ? hidden.filter(key => key !== group) : [...hidden, group]);
		},
		layer(app, layer) {
			app.state.layers[layer] = !app.state.layers[layer];
			app.refreshLayers();
		},
		size: (app, size) => app.applyDisplayOption("sizeBy", size),
		labels: (app, labels) => app.applyDisplayOption("labels", labels),
		relayout(app) {
			if (app.state.view === "graph" && app.state.graph.layout === "force") app.view.relayout();
		},

		// Explicit user actions that may leave the current view.
		settings(app) { app.host.openSettings(); },
		keys(app) { app.host.showText("Keyboard Shortcuts", SHORTCUTS); },
		read: app => app.readPDFs(),
		"read-all": app => app.readPDFs(null, true),
		lookup: app => app.lookup(null),
		"lookup-all": app => app.lookup(null, true),
		open: (app, paperID) => app.openPaper(paperID),
		export: (app, format) => app.exportAs(format),
		board: (app, action) => app.boardCommand(action),
		desk(app, command) {
			if (app.state.view === "desk") app.views.desk?.command(command);
		}
	}));

	function linkDetail(layer, link) {
		switch (layer) {
			case "citation": return `${link.target.label} cites ${link.source.label} (${(link.via || []).join("+")})`;
			case "coauthor": return (link.names || []).join("; ");
			case "coupling": return `${link.n} shared references`;
			default: return link.label || "";
		}
	}


	window.CGPageCommands = {
		/** Commands are grouped by their destination. Keep the public IDs stable. */
		async command(commandName, value) {
			const action = actions.get(commandName);
			if (!action) {
				this.host.log(`unknown command ${commandName}`);
				return;
			}
			await action(this, value);
		},

		toggleSidebar() {
			const sidebar = this.state.sidebar;
			// A narrow window temporarily hides a sidebar that is still enabled.
			const steppedAside = this._narrow && sidebar.open && this.el.sidebar.hidden;
			if (!steppedAside) sidebar.open = !sidebar.open;
			// Asking for the sidebar shows it even where it would step aside.
			this._forced = sidebar.open;
			this.fitSidebar();
			this.view?.resized();
			this.save();
		},

		changeColourMode(mode) {
			if (!Object.hasOwn(strings.colourBy, mode)) return;
			// Group keys belong to a particular colour mode.
			this.state.colorBy = mode;
			this.state.hidden = [];
			this.derive();
			if (this.settings?.embedded) this.renderStatus();
			this.renderSidebar();
			this.view?.setData();
			this.save();
		},

		refreshLayers() {
			this.renderSidebar();
			this.view?.setData({ keepLayout: true });
			this.save();
		},

		applyDisplayOption(property, value) {
			this.state[property] = value;
			this.view?.restyle();
			this.save();
		},

		openPaper(paperID) {
			const paper = this.byID.get(String(paperID));
			if (!paper) return;
			if (!paper.pdf && !this.settings?.embedded) return this.host.showInLibrary(paper.id);
			// A canvas may show several independent pages of the same PDF.
			const board = this.view?.canvas;
			const page = board?.active ? board.pageOf(paper) : null;
			this.host.openPDF(paper.id, page ?? this.view?.pageOf?.(paper.id) ?? null);
		},


		// Once per collection opening. A refresh after Stop, a tag change or an
		// overview round trip must not start another read.
		readOnOpen(data) {
			if (!data.collectionID || this.openedCollection === data.collectionID || !data.nodes.length) return;
			this.openedCollection = data.collectionID;
			if (data.sources?.pdf && data.sources.readOnOpen) this.readPDFs();
		},

		readPDFs(ids = null, force = false) {
			if (this.view?.showingLookup) this.view.dismissLookup();
			return this.requestCitations("#tb-read", "Could not read PDFs", () => this.host.readPDFs(ids, force));
		},

		lookup(ids, again = false) {
			return this.requestCitations("#tb-lookup", "Could not look up citations",
				() => ids ? this.host.fetchItems(ids) : this.host.fetch(again));
		},

		/** A failed command retries only the source and papers originally requested. */
		async requestCitations(selector, title, request) {
			const button = findElement(selector);
			if (button.disabled) return;
			button.disabled = true;
			try {
				const answer = JSON.parse(await request());
				this.setData(answer?.graph);
			}
			catch (error) {
				this.note.failure(title, error.message, () => this.requestCitations(selector, title, request));
			}
			finally {
				button.disabled = false;
			}
		},

		/** The host rejects when the chosen file cannot be written. Cancelling the dialog is not an error. */
		async exportAs(what) {
			try {
				await this.writeExport(what);
			}
			catch (error) {
				this.host.showText("Could not save the file", error.message);
			}
		},

		async writeExport(what) {
			const base = this.data.name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 180) || "citation-graph";
			const csv = rows => rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
			if (what === "image") {
				await this.host.exportImage(`${base}-${this.state.view}.png`);
			}
			else if (what === "papers") {
				await this.host.exportText(`${base}-papers.csv`, csv([["Key", "Title", "Authors", "Year", "Venue", "DOI", "Group", "Cited in collection", "Builds on (in collection)", "Citations overall", "References known", "Citation data"],
					...this.sorted(this.nodes).map(n => [n.key, n.title, n.authors.join("; "), n.year, n.venue, n.doi, n.group, n.local, n.builds, n.cited, n.refs, n.resolved ? "yes" : "no"])]));
			}
			else if (what === "links") {
				const rows = [["Relation", "From (key)", "From", "To (key)", "To", "Detail"]];
				for (const [layer, list] of Object.entries(this.links)) {
					for (const link of list) {
						const { source, target } = link;
						rows.push([strings.layers[layer], source.key, source.label, target.key, target.label, linkDetail(layer, link)]);
					}
				}
				await this.host.exportText(`${base}-links.csv`, csv(rows));
			}
		}
	};
})();
