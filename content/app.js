/* The Citation Graph tab manages the toolbar, sidebar, status bar and their shared state.
 *
 * The canvas itself is drawn by a view (graphview.js: graph and timeline, deskview.js: the desk).
 * The plugin is reached through `host` (postMessage round trips, see the end of this file); menus
 * are native menus opened by the plugin, and the paper selected here is shown by Zotero's own item
 * pane beside the page.
 */

/* global CGAnalysis, CGGraphView, CGDeskView */

(function () {
	"use strict";

	const $ = (sel, root = document) => root.querySelector(sel);
	const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	// Quotes protect delimiters. A leading apostrophe also keeps imported
	// titles and notes that start like formulas as literal spreadsheet text.
	function csvCell(value) {
		let text = String(value ?? "");
		if (typeof value === "string" && /^\s*[=+@-]/u.test(text)) text = "'" + text;
		return '"' + text.replaceAll('"', '""') + '"';
	}

	const PALETTE = ["--tag-blue", "--tag-orange", "--tag-green", "--tag-red", "--tag-purple", "--tag-yellow", "--tag-teal", "--tag-magenta", "--tag-gray", "--tag-plum", "--tag-indigo"];

	// Icons: 20 × 20, drawn with the line weight of Zotero's toolbar icons
	const ICONS = {
		graph: "<circle cx='10' cy='4.5' r='2.6'/><circle cx='4.5' cy='15' r='2.6'/><circle cx='15.5' cy='15' r='2.6'/><path d='M8.8 7 5.7 12.5M11.2 7l3.1 5.5M7.2 15h5.6'/>",
		timeline: "<path d='M2 5h9M6 10h12M2 15h6'/><circle cx='14' cy='5' r='2'/><circle cx='4' cy='10' r='2'/><circle cx='10' cy='15' r='2'/>",
		desk: "<rect x='2.5' y='3' width='6.2' height='9.5' rx='1'/><rect x='11.4' y='7.5' width='6.1' height='9.5' rx='1'/><path d='M3 16h5m4-12h5'/>",
		sidebar: "<rect x='2.5' y='3.5' width='15' height='13' rx='2'/><path d='M7.5 3.5v13'/>",
		pane: "<rect x='2.5' y='3.5' width='15' height='13' rx='2'/><path d='M12.5 3.5v13'/>",
		search: "<circle cx='8.5' cy='8.5' r='5'/><path d='m12.5 12.5 4.5 4.5'/>",
		sliders: "<path d='M3 6h6m4 0h4M3 14h3m4 0h7'/><circle cx='11' cy='6' r='2'/><circle cx='8' cy='14' r='2'/>",
		lookup: "<path d='M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13'/>",
		share: "<path d='M10 12.5V3m0 0L6.5 6.5M10 3l3.5 3.5M3.5 11v4.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V11'/>",
		note: "<path d='M4 3.5h12v9l-4 4H4z'/><path d='M16 12.5h-4v4'/>",
		frame: "<rect x='3' y='4' width='14' height='12' rx='2' stroke-dasharray='2.5 2'/>",
		caret: "<path d='m1.5 3 2.5 2.5L6.5 3' />",
		twisty: "<path d='m6 8 4 4 4-4'/>",
		minus: "<path d='M5 10h10'/>",
		plus: "<path d='M5 10h10M10 5v10'/>",
		fit: "<path d='M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4'/>",
		close: "<path d='m6 6 8 8M14 6l-8 8'/>",
		sort: "<path d='M4 6h12M6 10h8M8 14h4'/>",
		list: "<rect x='2.5' y='3.5' width='3' height='4.5' rx='.6'/><rect x='2.5' y='12' width='3' height='4.5' rx='.6'/><path d='M8.5 4h9m-9 3.5H15m-6.5 5h9m-9 3.5H15'/>",
		left: "<path d='m12 5-5 5 5 5'/>",
		right: "<path d='m8 5 5 5-5 5'/>",
		arrange: "<rect x='3' y='3.5' width='5.5' height='5.5' rx='1'/><rect x='11.5' y='3.5' width='5.5' height='5.5' rx='1'/><rect x='3' y='11.5' width='5.5' height='5.5' rx='1'/><rect x='11.5' y='11.5' width='5.5' height='5.5' rx='1'/>",
		undo: "<path d='M7 4 3.5 7.5 7 11'/><path d='M3.5 7.5H12a4.5 4.5 0 0 1 0 9H8'/>"
	};
	const icon = (name, cls = "") => `<svg class="i ${cls}" viewBox="${name === "caret" ? "0 0 8 8" : "0 0 20 20"}" aria-hidden="true">${ICONS[name]}</svg>`;

	const SHORTCUTS = [
		"Cmd/Ctrl+F    Filter items",
		"1, 2, 3    Switch to Graph, Timeline or Desk",
		"Alt+Left / Right    Go back or forward in Graph and Timeline",
		"Arrow keys    Select the next item. Hold Shift to extend the selection.",
		"Enter    Open the PDF or show the item in the library",
		"M or Menu    Open the selection’s menu",
		"L    Link two selected items",
		"Escape    Clear the selection",
		"+  −  0    Zoom in, zoom out or fit the view",
		"",
		"On the Desk",
		"Alt+Arrow keys    Move selected cards. Hold Shift for larger steps.",
		"Page Down / Page Up    Turn pages on the selected card",
		"N    Add a note",
		"G    Group selected cards",
		"Delete    Remove the selected note, group or manual link",
		"Cmd/Ctrl+Z    Undo"
	].join("\n");

	const T = {            // every string of the page in one place
		views: { graph: "Graph", timeline: "Timeline", desk: "Desk" },
		layout: "Layout",
		layouts: {
			force: "Constellation",
			neighborhoods: "Research Neighborhoods",
			wheel: "Bundled Citation Wheel",
			pathways: "Citation Pathways"
		},
		sidebar: "Show or Hide the Sidebar", pane: "Show or Hide the Item Pane",
		display: "Display", lookup: "Look Up Citations", export: "Export", arrange: "Arrange", cardDetails: "Card Details",
		addNote: "Add Desk Note", addGroup: "Add Group", undo: "Undo",
		filter: "Filter Items", papers: "Items", relations: "Relations",
		colourBy: { group: "Collections", topic: "Topics" },
		layers: { citation: "Citations", coauthor: "Shared Authors", coupling: "Shared References", related: "Related in Zotero", manual: "My Links" },
		layerHints: {
			citation: "An arrow points to the paper that cites the other one.",
			coauthor: "Works with an author in common.",
			coupling: "Works that cite many of the same works, even if they do not cite each other.",
			related: "Items you linked with Zotero's Related.",
			manual: "Select two papers and press L to link them. Manual links do not count as citations."
		},
		missing: "Often Cited, Not Here",
		itemDisplays: { titleFirst: "Title First", authorFirst: "Author First", titleOnly: "Title Only", authorOnly: "Author Only" },
		cardFields: {
			showYear: "Show Year", showVenue: "Show Publication", showCitations: "Show Citations",
			showReferences: "Show References", showNotes: "Show Note Count"
		},
		sorts: { cited: "Most Cited Here", total: "Most Cited Overall", newest: "Newest First", oldest: "Oldest First", author: "Author", title: "Title" },
		sortHints: { cited: "How many papers in this view cite each item.", total: "Total citations reported by the catalogues.", newest: "", oldest: "", author: "", title: "" },
		referencesHere: count => `References (${count} here)`,
		citedByHere: count => `Cited by (${count} here)`,
		unconnected: "Unconnected"
	};

	// ================================================================== host (the plugin)
	const pending = new Map();
	let seq = 0;
	const call = (method, ...args) => new Promise((resolve, reject) => {
		const id = ++seq;
		pending.set(id, { resolve, reject });
		window.postMessage({ cg: "call", id, method, args }, "*");
	});
	const host = new Proxy({}, { get: (_, method) => (...args) => call(method, ...args) });

	// ================================================================== the app
	const App = {
		host,
		data: null,
		settings: {},
		state: null,
		nodes: [],
		byID: new Map(),
		byKey: new Map(),
		links: {},             // layer -> [{ s, t, source, target, kind, … }]
		selected: new Set(),   // item IDs
		view: null,
		views: {},
		icons: new Map(),
		topics: null,
		suggestions: null,
		started: false,
		revision: 0,
		edit: 0,
		saved: 0,

		defaults() {
			return {
				version: 1,
				view: "graph",
				colorBy: "group",
				sizeBy: "local",
				labels: "author",
				deskAll: false,
				cardDetails: {
					order: "authorFirst", showYear: true, showVenue: false,
					showCitations: false, showReferences: false, showNotes: false
				},
				lookupDismissed: false,
				layers: { citation: true, coauthor: false, coupling: false, related: true, manual: true },
				hidden: [],
				sort: "cited",
				sidebar: {
					open: window.innerWidth >= 760,
					sections: { papers: true, colour: true, relations: true, missing: false },
					itemDisplay: "titleFirst", showYear: true, showCounts: true
				},
				selected: [],
				graph: { layout: "force", anchor: null, positions: {}, transform: null },
				timeline: { transform: null },
				desk: { cards: {}, notes: [], frames: [], links: [], labels: [], transform: null, arranged: null }
			};
		},

		// ---------------------------------------------------------------- start and data
		async start() {
			if (this.started) return this.refresh();
			this.started = true;
			try {
				const [settings, stored, graph] = await Promise.all([host.getSettings(), host.getState(), host.getGraph()]);
				this.settings = settings || {};
				this.state = this.restoreState(stored ? JSON.parse(stored) : {});
				document.documentElement.style.setProperty("--font-size", this.settings.fontSize || "13px");
				if (this.settings.fontFamily) document.body.style.fontFamily = this.settings.fontFamily;
				document.documentElement.dataset.density = this.settings.density || "comfortable";
				this.build();
				if (!this.pendingGraph && !this.pendingFocus) {
					if (this.settings.graphOnly) this.expandGraph(this.settings.focus);
					else this.pendingFocus = this.settings.focus;
				}
				this.setData(JSON.parse(graph), { first: true });
				if (this.refreshPending) {
					this.refreshPending = false;
					await this.refresh();
				}
				const warning = await host.recoveryWarning();
				if (warning?.retry) this.edit++;
				if (warning?.message) this.saveAlert(warning.message, warning.retry);
			}
			catch (e) {
				this.started = false;
				host.log(`start failed: ${e} ${e && e.stack}`);
				$("#boot").textContent = `The view could not be built: ${e}`;
			}
		},

		/** Older tabs can use colour modes and filters that no longer exist. */
		restoreState(saved) {
			const state = this.merge(this.defaults(), saved);
			delete state.rings;
			if (!Object.hasOwn(T.itemDisplays, state.sidebar.itemDisplay)) state.sidebar.itemDisplay = "titleFirst";
			if (!state.cardDetails || typeof state.cardDetails !== "object" || Array.isArray(state.cardDetails)) {
				state.cardDetails = this.defaults().cardDetails;
			}
			if (!Object.hasOwn(T.itemDisplays, state.cardDetails.order)) state.cardDetails.order = "authorFirst";
			if (!Object.hasOwn(T.colourBy, state.colorBy)) {
				state.colorBy = "group";
				state.hidden = [];
			}
			if (!Object.hasOwn(T.layouts, state.graph.layout)) state.graph.layout = "force";
			return state;
		},

		/** Apply saved preferences over the defaults, retaining defaults for missing nested keys. */
		merge(base, saved) {
			for (const [key, value] of Object.entries(saved || {})) {
				if (["__proto__", "prototype", "constructor"].includes(key)) continue;
				const nested = value && typeof value === "object" && !Array.isArray(value);
				const hasNestedDefault = Object.hasOwn(base, key) && base[key] && typeof base[key] === "object" && !Array.isArray(base[key]);
				if (nested && hasNestedDefault) this.merge(base[key], value);
				else base[key] = value;
			}
			return base;
		},

		async refresh(mode) {
			if (!this.started) return;
			if (!this.state || !this.el) {
				this.refreshPending = true;
				return;
			}
			const revision = ++this.revision;
			try {
				const data = await host.getGraph(mode);
				if (revision === this.revision) this.setData(JSON.parse(data));
			}
			catch (e) {
				host.log(`refresh failed: ${e}`);
				if (revision === this.revision) this.pendingFocus = null;
				if (mode) host.showText("Could not switch views", e.message);
			}
		},

		/** A preview expands into Graph even if this tab last showed Desk.
		 * Leave large scopes in the overview until the user chooses Show All. */
		expandGraph(focus) {
			if (!this.view) {
				this.pendingGraph = { focus };
				this.pendingFocus = null;
				return;
			}
			this.setView("graph");
			if (!this.state.layers.citation) this.command("layer", "citation");
			if (focus && this.hidden.size) this.setHidden([]);
			if (focus) this.goToPaper(focus);
		},

		/** A jump from Zotero may land on an existing overview tab. */
		async revealPaper(id) {
			if (this.view) return this.goToPaper(id);
			this.pendingGraph = null;
			// A notifier can supersede this request. Let the winning render
			// consume the destination, even if the original response is stale.
			this.pendingFocus = id;
			if (!this.picker || this.picker.root.hidden) return;
			if (this.picker.canShowAll) return this.refresh("detail");
			this.pendingFocus = null;
			return this.picker.openSubset([id], true);
		},

		/** Fields whose changes require rebuilding links or the view layout. */
		layoutSignature(data) {
			const papers = data.nodes.map(node => [
				node.id, node.year, node.group, node.resolved, !!node.pdf, node.title, node.abstract, node.first_author
			]);
			return JSON.stringify([papers, data.relations, data.groups]);
		},

		/** New data from the plugin. If the structure is unchanged, restyle without relaying out. */
		setData(data, { first = false } = {}) {
			if (data.sequence && data.sequence < this.lastSequence) return;
			if (data.sequence) this.lastSequence = data.sequence;
			if (data.limited) {
				if (this.view) {
					this.view.unmount();
					this.save(); // unmount records the camera and cancels its delayed save
				}
				this.view = null;
				this.navigation.menuRequest = null;
				this.nodes = [];
				this.paperList = [];
				this.links = {};
				this.byID.clear();
				this.byKey.clear();
				this.selected.clear();
				this.topics = null;
				this.el.stage.replaceChildren();
				this.el.sections.replaceChildren();
				this.el.tip.hidden = true;
				this.data = null;
				this.suggestions = null;
				this.signature = null;
				$("#boot").hidden = $("#app").hidden = true;
				this.picker ||= new window.CGScopePicker(this);
				this.picker.show(data);
				if (this.pendingFocus) this.revealPaper(this.pendingFocus);
				return;
			}
			if (this.picker && !this.picker.root.hidden) {
				this.picker.hide();
				first = true;
			}
			if (this.pendingGraph) {
				this.state.view = "graph";
				this.state.layers.citation = true;
				this.pendingFocus = this.pendingGraph.focus;
				if (this.pendingFocus) this.state.hidden = [];
				this.pendingGraph = null;
			}
			this.suggestions = null;
			const signature = this.layoutSignature(data);
			const same = !first && signature === this.signature;
			this.signature = signature;
			this.data = data;
			// Search text is cached on the displayed node, which is reused across refreshes.
			// Tags and other metadata can change without changing the graph structure.
			for (const n of data.nodes) {
				const existing = this.byID.get(n.id);
				if (existing) delete existing._hay;
			}
			if (same) {
				for (const n of data.nodes) Object.assign(this.byID.get(n.id), n);
			}
			else {
				const old = this.byID;
				this.nodes = data.nodes.map(n => Object.assign(old.get(n.id) || {}, n));
				this.byID = new Map(this.nodes.map(n => [n.id, n]));
				this.byKey = new Map(this.nodes.map(n => [n.key, n]));
				this.topics = null;
				this.buildLinks();
			}
			if (first) this.selected = new Set(this.state.selected.map(k => this.byKey.get(k)).filter(Boolean).map(n => n.id));
			else this.selected = new Set([...this.selected].filter(id => this.byID.has(id)));
			this.derive();
			$("#app").hidden = false;
			$("#boot").hidden = true;
			this.renderToolbarState();
			// Mounting a view already builds the list and the selection controls.
			if (first || !this.view) this.setView(this.state.view, { first: true });
			else {
				this.renderSidebar();
				this.renderStatus();
				if (same) this.view.restyle();
				else this.view.setData();
			}
			if (first && this.selected.size) host.select([...this.selected]);
			this.loadIcons(this.nodes.map(n => n.type));
			if (this.pendingFocus) {
				this.goToPaper(this.pendingFocus);
				this.pendingFocus = null;
			}
		},

		buildLinks() {
			this.links = {};
			for (const [layer, list] of Object.entries(this.data.relations)) {
				this.links[layer] = list
					.filter(edge => this.byID.has(edge.s) && this.byID.has(edge.t))
					.map(edge => Object.assign({}, edge, {
						kind: layer,
						source: this.byID.get(edge.s),
						target: this.byID.get(edge.t)
					}));
			}
			this.buildManualLinks();
		},

		/** The links drawn by hand on the desk are a relation like the others. */
		buildManualLinks() {
			this.links.manual = (this.state.desk.links || [])
				.filter(link => this.byKey.has(link.a) && this.byKey.has(link.b))
				.map((link) => {
					const source = this.byKey.get(link.a);
					const target = this.byKey.get(link.b);
					return { kind: "manual", id: link.id, label: link.label || "", s: source.id, t: target.id, source, target, ref: link };
				});
		},

		/** Update each paper's short label and citation counts within this collection. */
		updateCitationCounts() {
			for (const node of this.nodes) {
				node.local = 0;
				node.builds = 0;
				const author = node.first_author || (node.title || "").split(/\s+/).slice(0, 2).join(" ") || "Untitled";
				node.label = node.year ? `${author} ${node.year}` : author;
			}
			for (const citation of this.links.citation || []) {
				citation.source.local++;
				citation.target.builds++;
			}
		},

		/** Everything that follows from the data and the display options: counts, labels, groups, colours. */
		derive() {
			this.updateCitationCounts();
			if (this.state.colorBy === "topic" && !this.topics) this.topics = CGAnalysis.clusters(this.nodes, Object.assign({}, this.data.relations, { manual: this.links.manual }));
			const groups = new Map();
			const addGroup = (key, name, colour) => {
				if (!groups.has(key)) groups.set(key, { key, name, colour, count: 0 });
				return groups.get(key);
			};
			if (this.state.colorBy === "topic") {
				this.topics.clusters.forEach((cluster, index) => {
					const colour = cluster.label === T.unconnected ? "--tag-gray" : PALETTE[index % PALETTE.length];
					addGroup(`t${cluster.index}`, cluster.label, colour);
				});
				for (const node of this.nodes) node.g = `t${this.topics.of.get(node.id)}`;
			}
			else {
				this.data.groups.forEach((group, index) => addGroup(`g:${group}`, group, PALETTE[index % PALETTE.length]));
				for (const node of this.nodes) node.g = `g:${node.group}`;
			}
			for (const node of this.nodes) {
				const group = groups.get(node.g);
				group.count++;
				node.c = `var(${group.colour})`;
			}
			this.groups = [...groups.values()].filter(g => g.count > 0);
			const known = new Set(this.groups.map(g => g.key));
			this.state.hidden = this.state.hidden.filter(k => known.has(k));
			this.hidden = new Set(this.state.hidden);
		},

		isVisible(n) {
			return !this.hidden.has(n.g);
		},

		visibleNodes() {
			return this.nodes.filter(n => !this.hidden.has(n.g));
		},

		/** The links of the layers that are switched on, between visible papers. */
		visibleLinks() {
			const out = [];
			for (const [layer, on] of Object.entries(this.state.layers)) {
				if (!on) continue;
				for (const l of this.links[layer] || []) if (this.isVisible(l.source) && this.isVisible(l.target)) out.push(l);
			}
			return out;
		},

		matches(n, q) {
			if (!q) return true;
			const hay = n._hay || (n._hay = [n.title, n.authors.join(" "), n.year, n.venue, n.doi, (n.tags || []).join(" ")].join(" ").normalize("NFKC").toLowerCase());
			return q.split(/\s+/).every(w => hay.includes(w));
		},

		get query() {
			return (this.el.search ? this.el.search.value : "").trim().normalize("NFKC").toLowerCase();
		},

		// ---------------------------------------------------------------- selection
		/**
		 * @param {string[]} ids - item IDs
		 * @param {Object} [options] - centre: bring the paper into view; add: toggle within the selection; record: keep the previous paper in history
		 */
		select(ids, { centre = false, add = false, record = true } = {}) {
			ids = ids.map(String).filter(id => this.byID.has(id));
			if (record && !add && ids.length === 1) this.navigation.remember({ paper: ids[0] });
			if (ids.length && this.view?.selectedNoteID?.()) this.view.pick(null, { keepPapers: true });
			if (add) {
				for (const id of ids) {
					if (this.selected.has(id)) this.selected.delete(id);
					else this.selected.add(id);
				}
			}
			else {
				this.selected = new Set(ids);
			}
			this.state.selected = [...this.selected].map(id => this.byID.get(id).key);
			host.select([...this.selected]);
			this.paintList();
			this.renderStatus();
			if (this.view) {
				this.view.selection();
				if (centre && ids.length) this.view.centre(ids[0]);
			}
			this.save();
		},

		goToPaper(id) {
			return this.navigation.goToPaper(id);
		},

		goToNote(id) {
			return this.navigation.goToNote(id);
		},

		async navigatePaper(source, kind, target) {
			if (kind === "sticky") return this.goToNote(target);
			const result = await host.navigate(source, kind, target, true);
			if (result !== "local") return result;
			if (!this.view || this.selected.size !== 1 || !this.selected.has(source)) return false;
			return this.goToPaper(target);
		},

		// ---------------------------------------------------------------- shell
		build() {
			this.iconTheme = matchMedia("(prefers-color-scheme: dark)");
			this.iconTheme.addEventListener("change", () => this.refreshIcons());
			this.el = { toolbar: $("#toolbar"), sidebar: $("#sidebar"), stage: $("#stage"), status: $("#statusbar") };
			this.el.toolbar.innerHTML = `
				<button class="tb" id="tb-sidebar" title="${T.sidebar}" aria-label="${T.sidebar}">${icon("sidebar")}</button>
				<div class="views" role="group" aria-label="View">${Object.entries(T.views).map(([k, v]) => `<button data-view="${k}" aria-pressed="false" aria-label="${v}" title="${v}">${icon(k)}<span>${v}</span></button>`).join("")}</div>
				<button class="tb text" id="tb-overview" title="Filter by collection, publication year or item type" hidden>Overview</button>
				<span class="grow"></span>
				<button class="tb text" id="tb-reader" title="Show or hide the selected paper’s PDF" aria-label="PDF reader" aria-pressed="${!!this.settings.readerOpen}" ${this.settings.readerAvailable ? "" : "hidden"}>${icon("pane")}<span>PDF</span></button>
				<button class="tb text only-graph" id="tb-layout" aria-haspopup="menu" aria-label="${T.layout}">${icon("arrange")}<span>${T.layout}</span>${icon("caret", "caret")}</button>
				<button class="tb text only-desk" id="tb-arrange" aria-haspopup="menu" aria-label="${T.arrange}" title="${T.arrange}">${icon("arrange")}<span>${T.arrange}</span>${icon("caret", "caret")}</button>
				<button class="tb text only-desk" id="tb-card-details" aria-haspopup="menu" aria-label="${T.cardDetails}" title="${T.cardDetails}">${icon("list")}<span>${T.cardDetails}</span>${icon("caret", "caret")}</button>
				<button class="tb only-desk" id="tb-note" title="${T.addNote}" aria-label="${T.addNote}">${icon("note")}</button>
				<button class="tb only-desk" id="tb-choose-note" title="${this.navigation.noteAction.label}" aria-label="${this.navigation.noteAction.label}" aria-haspopup="menu" hidden>${icon("caret", "caret")}</button>
				<button class="tb only-desk" id="tb-frame" title="${T.addGroup}" aria-label="${T.addGroup}">${icon("frame")}</button>
				<span class="sep only-desk"></span>
				<button class="tb" id="tb-display" title="${T.display}" aria-label="${T.display}" aria-haspopup="menu">${icon("sliders")}${icon("caret", "caret")}</button>
				<button class="tb text" id="tb-lookup" hidden>${T.lookup}<span class="badge"></span></button>
				<button class="tb" id="tb-export" title="Save the visible view or export all items and links, including hidden groups" aria-label="${T.export}" aria-haspopup="menu">${icon("share")}${icon("caret", "caret")}</button>`;
			this.el.sidebar.innerHTML = `
				<div class="search">${icon("search")}<input id="search" type="text" placeholder="${T.filter}" aria-label="${T.filter}" spellcheck="false"><button class="tb clear" id="search-clear" hidden aria-label="Clear">${icon("close", "i16")}</button></div>
				<div class="sections" id="sections"></div>`;
			this.el.search = $("#search");
			this.el.sections = $("#sections");
			this.el.status.innerHTML = `<nav class="paper-navigation" aria-label="Paper navigation">
				<button class="tb" id="paper-back" title="Back" aria-label="Back" hidden>${icon("left")}</button>
				<button class="tb" id="paper-forward" title="Forward" aria-label="Forward" hidden>${icon("right")}</button>
				<button class="tb text" id="paper-go" title="Go to references, citing papers, Zotero notes, Desk notes or collections" aria-haspopup="menu" hidden>Go To${icon("caret", "caret")}</button>
				</nav><span class="msg" id="status-msg"></span><span class="grow"></span>
				<button class="tb" id="zoom-out" title="Zoom Out" aria-label="Zoom Out">${icon("minus")}</button><span class="zoom" id="zoom-level">100%</span>
				<button class="tb" id="zoom-in" title="Zoom In" aria-label="Zoom In">${icon("plus")}</button>
				<button class="tb" id="zoom-fit" title="Zoom to Fit" aria-label="Zoom to Fit">${icon("fit")}</button>`;
			this.navigation.bind();
			this.el.tip = document.createElement("div");
			this.el.tip.className = "tip";
			this.el.tip.hidden = true;
			this.el.stage.after(this.el.tip);
			this.el.stage.parentNode.style.position = "relative";

			for (const b of this.el.toolbar.querySelectorAll(".views button")) b.onclick = () => this.setView(b.dataset.view);
			$("#tb-sidebar").onclick = () => this.command("sidebar");
			$("#tb-reader").onclick = () => host.setReader(!this.settings.readerOpen);
			$("#tb-overview").onclick = () => this.command("overview");
			$("#tb-layout").onclick = e => this.menu(e.currentTarget, this.layoutMenu());
			$("#tb-display").onclick = e => this.menu(e.currentTarget, this.displayMenu());
			$("#tb-export").onclick = e => this.menu(e.currentTarget, this.exportMenu());
			$("#tb-arrange").onclick = e => this.menu(e.currentTarget, this.arrangeMenu());
			$("#tb-card-details").onclick = e => this.menu(e.currentTarget, this.cardDetailsMenu());
			$("#tb-lookup").onclick = () => this.command("lookup");
			$("#tb-note").onclick = () => this.command("desk", "note");
			$("#tb-frame").onclick = () => this.command("desk", "frame");
			$("#zoom-in").onclick = () => this.view && this.view.zoom(1.25);
			$("#zoom-out").onclick = () => this.view && this.view.zoom(0.8);
			$("#zoom-fit").onclick = () => this.view && this.view.fit(true);
			this.el.search.addEventListener("input", () => this.filterChanged());
			$("#search-clear").onclick = () => {
				this.el.search.value = "";
				this.filterChanged();
				this.el.search.focus();
			};
			this.el.search.addEventListener("keydown", (e) => {
				if (e.key === "Escape") {
					this.el.search.value = "";
					this.filterChanged();
					this.focusStage();
				}
				else if (e.key === "ArrowDown" || e.key === "Enter") {
					e.preventDefault();
					const first = this.el.sections.querySelector(".paper");
					if (first) {
						first.focus();
						this.select([first.dataset.item], { centre: true });
					}
				}
			});
			document.addEventListener("keydown", e => this.key(e));
			document.addEventListener("contextmenu", e => e.preventDefault());
			window.addEventListener("resize", () => {
				clearTimeout(this._resize);
				this._resize = setTimeout(() => {
					this.fitSidebar();
					if (this.view) this.view.resized();
					if (this.settings.readerOpen && this.view && this.view === this.views.graph && this.selected.size === 1) {
						// Opening or widening the PDF can push a zoomed paper outside the stage.
						this.view.centre(this.selected.values().next().value);
					}
				}, 120);
			});
			this.fitSidebar();
		},

		/** The sidebar needs room: on a narrow page it steps aside by itself and comes back when there is space. */
		fitSidebar() {
			const narrow = window.innerWidth < (this.settings.readerOpen ? 700 : 600);
			if (narrow !== this._narrow) {
				this._narrow = narrow;
				this._forced = false;
			}
			this.el.sidebar.hidden = !(this.state.sidebar.open && (!narrow || this._forced));
			if (this.data) this.renderToolbarState();
		},

		focusStage() {
			const target = this.el.stage.querySelector("[tabindex]");
			if (target) target.focus();
		},

		setView(name, { first = false } = {}) {
			if (!T.views[name]) name = "graph";
			if (!first && name === this.state.view && this.view) return;
			if (this.view) this.view.unmount();
			this.state.view = name;
			document.documentElement.dataset.view = name;
			for (const b of this.el.toolbar.querySelectorAll(".views button")) b.setAttribute("aria-pressed", b.dataset.view === name ? "true" : "false");
			this.hideTip();
			this.el.stage.replaceChildren();
			if (name === "desk") this.view = this.views.desk || (this.views.desk = new CGDeskView(this));
			else this.view = this.views.graph || (this.views.graph = new CGGraphView(this));
			this.renderSidebar();
			this.renderStatus();
			// A restored selection can be well beyond the first page of virtual rows.
			if (this.selected.size) this.paintList();
			this.view.mount(this.el.stage, name);
			if (!first) this.save();
		},

		renderToolbarState() {
			$("#tb-overview").hidden = this.nodes.length <= this.data.overviewThreshold;
			$("#tb-layout").title = `Graph layout: ${T.layouts[this.state.graph.layout]}`;
			// Only shown while there is something to look up: items never looked up, or left unanswered
			const n = this.nodes.filter(x => x.incomplete || (!x.resolved && !x.notFound)).length;
			$("#tb-lookup").hidden = !n;
			$("#tb-lookup .badge").textContent = n;
			$("#tb-lookup").title = `${n} of the ${this.nodes.length} items need a lookup or retry`;
			$("#tb-sidebar").setAttribute("aria-pressed", this.el.sidebar.hidden ? "false" : "true");
		},

		// ---------------------------------------------------------------- sidebar
		renderSidebar() {
			if (!this.data) return;
			const open = this.state.sidebar.sections;
			const sec = (id, title, count, extra, body, hint = "") => `
				<section class="sec ${id}" data-sec="${id}" data-open="${open[id] !== false}">
					<div class="head" title="${esc(hint)}"><span class="title">${esc(title)}</span><span class="count">${count}</span><span class="grow"></span>${extra || ""}
						<button class="tb" data-toggle="${id}" aria-label="Expand or Collapse ${esc(title)}" aria-expanded="${open[id] !== false}">${icon("twisty", "i16 twisty")}</button></div>
					<div class="body">${body}</div>
				</section>`;
			const total = this.nodes.length;
			const sortLabel = T.sorts[this.state.sort] || "Sort";
			const sortHint = [sortLabel, T.sortHints[this.state.sort]].filter(Boolean).join("\n");
			const desk = this.state.view === "desk";
			const sizeHint = this.state.sizeBy === "local" ? "Larger dots have more citations here." : "Larger dots have more citations overall.";
			const colourHint = desk ? "The dot beside a paper’s name shows its group."
				: sizeHint + (this.nodes.some(n => !n.resolved) ? " Hollow dots have no citation data." : "");
			const relationsHint = T.layerHints.citation + (desk && !this.state.deskAll ? " The desk shows links for selected papers." : "");
			const layers = Object.keys(T.layers).filter(k => (this.links[k] || []).length || k === "citation" || (k === "manual" && this.state.view === "desk"));
			const lineSample = k => `<svg class="line" viewBox="0 0 22 10"><path class="link ${k}" d="M1 5h20"/></svg>`;
			this.el.sections.innerHTML =
				sec("papers", T.papers, `<span id="paper-count">${total}</span>`,
					`<button class="tb text" id="sort" title="${esc(sortHint)}" aria-haspopup="menu"><span>${esc(sortLabel)}</span>${icon("caret", "caret")}</button>
					<button class="tb" id="item-display" title="Item List Display" aria-label="Item List Display" aria-haspopup="menu">${icon("list", "i16")}</button>`,
					`<div class="rowlist" id="papers" role="listbox" aria-label="${T.papers}"></div>`) + `<div class="lower">` +
				sec("colour", "Colour", "",
					`<button class="tb text" id="colour-by" aria-haspopup="menu" title="What the colours stand for">${T.colourBy[this.state.colorBy]}${icon("caret", "caret")}</button>`,
					`<div class="rowlist">${this.groups.map(g => `<button class="r group${this.hidden.has(g.key) ? " off" : ""}" data-group="${esc(g.key)}" title="${this.hidden.has(g.key) ? "Show" : "Hide"} ${esc(g.name)}" aria-pressed="${!this.hidden.has(g.key)}">
						<span class="dot" style="--c:var(${g.colour})"></span><span class="main-text">${esc(g.name)}</span><span class="n">${g.count}</span></button>`).join("")}</div>`, colourHint) +
				sec("relations", T.relations, "", "",
					`<div class="rowlist">${layers.map(k => `<label class="r layer" title="${esc(T.layerHints[k])}"><input type="checkbox" data-layer="${k}" ${this.state.layers[k] ? "checked" : ""}>${lineSample(k)}
						<span class="main-text">${T.layers[k]}</span><span class="n">${(this.links[k] || []).length}</span></label>`).join("")}</div>
					${desk ? `<label class="r layer" title="Otherwise the lines of the selected items only, so that the pages stay readable"><input type="checkbox" id="desk-all" ${this.state.deskAll ? "checked" : ""}><span class="main-text">Draw them for all items</span></label>` : ""}`, relationsHint) +
				sec("missing", T.missing, this.data.missing || "", "", `<div id="missing"></div>`) + `</div>`;
			this.renderPapers();
			this.renderMissing();
			for (const b of this.el.sections.querySelectorAll("[data-toggle]")) {
				b.onclick = () => {
					const id = b.dataset.toggle, section = b.closest(".sec");
					const now = section.dataset.open !== "true";
					section.dataset.open = now;
					b.setAttribute("aria-expanded", now);
					this.state.sidebar.sections[id] = now;
					this.save();
				};
			}
			$("#sort").onclick = e => this.menu(e.currentTarget, Object.entries(T.sorts).map(([k, v]) => ({ id: `sort:${k}`, label: v, type: "radio", checked: this.state.sort === k })));
			$("#item-display").onclick = e => this.menu(e.currentTarget, this.itemDisplayMenu());
			$("#colour-by").onclick = e => this.menu(e.currentTarget, Object.entries(T.colourBy).map(([k, v]) => ({ id: `colour:${k}`, label: v, type: "radio", checked: this.state.colorBy === k })));
			for (const b of this.el.sections.querySelectorAll(".group")) {
				b.onclick = () => this.command("group", b.dataset.group);
				b.oncontextmenu = e => this.groupMenu(e, b.dataset.group);
				b.onmouseenter = () => {
					if (!this.hidden.has(b.dataset.group)) this.view?.highlightGroup(b.dataset.group);
				};
				b.onmouseleave = () => this.view && this.view.highlightGroup(null);
			}
			for (const c of this.el.sections.querySelectorAll("[data-layer]")) c.onchange = () => this.command("layer", c.dataset.layer);
			if ($("#desk-all")) $("#desk-all").onchange = () => this.command("deskall");
		},

		sorted(list) {
			const by = {
				cited: (a, b) => b.local - a.local || b.cited - a.cited,
				total: (a, b) => b.cited - a.cited,
				newest: (a, b) => (b.year || 0) - (a.year || 0),
				oldest: (a, b) => (a.year || 9999) - (b.year || 9999),
				author: (a, b) => a.label.localeCompare(b.label),
				title: (a, b) => a.title.localeCompare(b.title)
			}[this.state.sort] || (() => 0);
			return list.slice().sort((a, b) => by(a, b) || a.label.localeCompare(b.label));
		},

		detailMenu(command, order, settings, fields) {
			const modes = Object.entries(T.itemDisplays).map(([key, label]) => ({
				id: command + ":" + key, label, type: "radio", checked: key === order
			}));
			const toggles = Object.entries(fields).map(([key, label]) => {
				const disabled = key === "showYear" && order === "titleOnly";
				return { id: command + ":" + key, label, type: "checkbox", checked: !disabled && settings[key], disabled };
			});
			return [...modes, { separator: true }, ...toggles];
		},

		itemDisplayMenu() {
			const sidebar = this.state.sidebar;
			return this.detailMenu("item-display", sidebar.itemDisplay, sidebar, {
				showYear: "Show Year", showCounts: "Show Citation Counts"
			});
		},

		cardDetailsMenu() {
			const details = this.state.cardDetails;
			const menu = this.detailMenu("card-detail", details.order, details, T.cardFields);
			if (this.view?.root?.classList.contains("small")) {
				menu.push({ separator: true }, { label: "Zoom in to see all fields", disabled: true });
			}
			return menu;
		},

		setCardDetail(choice) {
			if (this.state.view !== "desk" || !this.view) return;
			const details = this.state.cardDetails;
			if (Object.hasOwn(T.itemDisplays, choice)) details.order = choice;
			else if (Object.hasOwn(T.cardFields, choice)) details[choice] = !details[choice];
			else return;
			this.view.refreshCaptions();
			this.save();
		},

		setItemDisplay(choice) {
			const sidebar = this.state.sidebar;
			if (Object.hasOwn(T.itemDisplays, choice)) sidebar.itemDisplay = choice;
			else if (choice === "showYear" || choice === "showCounts") sidebar[choice] = !sidebar[choice];
			else return;
			if (this.data) this.drawPaperList();
			this.save();
		},

		itemLines(paper, cardDetails = null) {
			const { showYear } = cardDetails || this.state.sidebar;
			const itemDisplay = cardDetails ? cardDetails.order : this.state.sidebar.itemDisplay;
			const author = cardDetails ? paper.first_author : paper.creator || paper.first_author;
			const year = showYear && paper.year ? String(paper.year) : "";
			const byline = [author, year].filter(Boolean).join(" ");
			const title = paper.title || "Untitled";
			if (itemDisplay === "titleOnly") return [title];
			if (itemDisplay === "authorOnly") return [author ? byline : title];
			if (itemDisplay === "authorFirst" && author) return [byline, title];
			return [title, byline];
		},

		renderPapers() {
			const q = this.query;
			const list = this.sorted(this.visibleNodes().filter(n => this.matches(n, q)));
			$("#paper-count").textContent = q || this.hidden.size ? `${list.length} of ${this.nodes.length}` : this.nodes.length;
			this.matchCount = list.length;
			this.paperList = list;
			this.drawPaperList();
		},

		// Share the exact row height with the virtual scroller. Changing the
		// number of lines should keep the same paper at the top of the list.
		drawPaperList() {
			const rows = $("#papers");
			const scroller = rows.parentElement;
			const style = getComputedStyle(rows);
			const single = ["titleOnly", "authorOnly"].includes(this.state.sidebar.itemDisplay);
			const base = parseFloat(style.getPropertyValue("--row"));
			const line = parseFloat(style.lineHeight);
			const height = Math.ceil(Math.max(base + (single ? 4 : 18), line * (single ? 1 : 2) + 4));
			const top = scroller.scrollTop / (this.paperRowHeight || height);
			this.paperRowHeight = height;
			rows.style.setProperty("--paper-height", height + "px");
			this.rowStart = -1;
			this.rowHeight = this.paperList.length > 250 ? height : 0;
			scroller.onscroll = this.rowHeight ? () => this.renderRows() : null;
			this.renderRows(Math.floor(top));
			scroller.scrollTop = top * height;
		},

		paperRow(paper, position, total) {
			const [primary, secondary] = this.itemLines(paper);
			const subtitle = secondary ? `<span class="sub">${esc(secondary)}</span>` : "";
			const authors = paper.authors.join("; ");
			const tooltip = [paper.title, [authors, paper.year].filter(Boolean).join(" ")].filter(Boolean).join("\n");
			return `<button class="r paper" role="option" aria-setsize="${total}" aria-posinset="${position}"
				data-item="${paper.id}" aria-selected="${this.selected.has(paper.id)}" title="${esc(tooltip)}">
				<span class="dot${paper.resolved ? "" : " hollow"}" style="--c:${paper.c}"></span>${this.typeIcon(paper)}
				<span class="main-text"><span class="primary">${esc(primary)}</span>${subtitle}</span>
				${this.paperCount(paper)}
			</button>`;
		},

		paperCount(paper) {
			if (!this.state.sidebar.showCounts) return "";
			if (!paper.resolved) {
				const reason = paper.notFound ? "Not found in the catalogues" : "Not looked up yet";
				return `<span class="n" title="${reason}">–</span>`;
			}
			const overall = this.state.sort === "total";
			const count = overall ? paper.cited : paper.local;
			if (!overall && !count) return "";
			const label = overall ? "citations overall" : "citations in this view";
			return `<span class="n" title="${count} ${label}">${count.toLocaleString()}</span>`;
		},

		// Only materialize the visible rows and a margin on each side. Keep the
		// native scrollbar and expose the position in the full list to readers.
		renderRows(index = null) {
			const rows = $("#papers");
			const scroller = rows.parentElement;
			const height = this.rowHeight;
			const total = this.paperList.length;
			const at = index ?? (height ? Math.floor(scroller.scrollTop / height) : 0);
			const size = height ? Math.max(64, Math.ceil(scroller.clientHeight / height) + 40) : total;
			const start = Math.max(0, Math.min(total - size, Math.floor(at / 16) * 16 - 16));
			if (this.rowStart === start) return;
			this.rowStart = start;
			const list = this.paperList.slice(start, start + size);
			const focused = rows.contains(document.activeElement) && document.activeElement.dataset.item;
			rows.style.paddingTop = start * height + "px";
			rows.style.paddingBottom = (total - start - list.length) * height + "px";
			rows.innerHTML = list.length
				? list.map((paper, i) => this.paperRow(paper, start + i + 1, total)).join("")
				: `<div class="hint">${this.query ? "No item matches “" + esc(this.query) + "”." : "No visible items."}</div>`;
			for (const b of rows.querySelectorAll(".paper")) {
				if (b.dataset.item === focused) b.focus({ preventScroll: true });
				b.onclick = e => this.select([b.dataset.item], { centre: true, add: e.metaKey || e.ctrlKey || e.shiftKey });
				b.ondblclick = () => this.command("open", b.dataset.item);
				b.oncontextmenu = e => this.paperMenu(e, b.dataset.item);
				b.onkeydown = (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						this.command("open", b.dataset.item);
						return;
					}
					if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
					e.preventDefault();
					const current = Number(b.getAttribute("aria-posinset")) - 1;
					const target = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: total - 1 }[e.key];
					if (target < 0) return this.el.search.focus();
					if (target < total) {
						this.select([this.paperList[target].id], { centre: true });
						rows.children[target - this.rowStart]?.focus();
					}
				};
			}
		},

		/** Reuse the same native artwork in HTML rows, paper cards and SVG labels. */
		iconURL({ type }) {
			const set = this.icons.get(type);
			return (this.iconTheme?.matches ? set?.dark : set?.light) || "";
		},

		typeIcon(paper) {
			if (!paper.type) return "";
			const url = this.iconURL(paper);
			return `<img class="ti" data-type="${esc(paper.type)}" alt="" draggable="false" ${url ? `src="${esc(url)}"` : "hidden"}>`;
		},

		// A tab can pick up new item types after an edit or a change of scope.
		// Reserve each type before awaiting the host so overlapping requests share it.
		async loadIcons(types) {
			const missing = [...new Set(types)].filter(type => type && !this.icons.has(type));
			if (!missing.length) return;
			for (const type of missing) this.icons.set(type, null);
			try {
				const sets = await this.host.itemIcons(missing);
				for (const type of missing) this.icons.set(type, sets[type] || null);
			}
			catch {
				for (const type of missing) this.icons.delete(type);
				return;
			}
			this.refreshIcons();
		},

		// Update only the images. Keep list focus, text editing and the camera intact.
		refreshIcons() {
			for (const image of document.querySelectorAll("img.ti[data-type]")) {
				const url = this.iconURL(image.dataset);
				if (url && image.src !== url) image.src = url;
				image.hidden = !url;
			}
			this.view?.refreshIcons?.();
		},

		paintList() {
			if (this.rowHeight && this.selected.size) {
				const index = this.paperList.findIndex(n => this.selected.has(n.id));
				if (index >= 0 && (index < this.rowStart || index >= this.rowStart + $("#papers").childElementCount)) this.renderRows(index);
			}
			for (const b of this.el.sections.querySelectorAll(".paper")) {
				const selected = String(this.selected.has(b.dataset.item));
				if (b.getAttribute("aria-selected") !== selected) b.setAttribute("aria-selected", selected);
			}
			const first = this.el.sections.querySelector(".paper[aria-selected='true']");
			if (first && document.activeElement !== first) first.scrollIntoView({ block: "nearest" });
		},

		filterChanged() {
			$("#search-clear").hidden = !this.el.search.value;
			$("#papers").parentElement.scrollTop = 0;
			this.renderPapers();
			this.renderStatus();
			if (this.view) this.view.selection();
		},

		renderMissing() {
			const box = $("#missing");
			if (!box) return;
			if (!this.data.missing) {
				box.innerHTML = `<div class="hint">${!this.nodes.length ? "There are no papers here yet." : this.data.unresolved === this.nodes.length ? "Look up the citations first." : "Nothing that several papers here cite is missing from this collection."}</div>`;
				return;
			}
			if (!this.suggestions) {
				box.innerHTML = `<div class="hint">${this.data.missing} works are cited by several items here, but are not in this collection. Showing them looks their titles up in OpenAlex.</div><button class="btn small" id="missing-load">Show Them</button>`;
				$("#missing-load").onclick = async (e) => {
					e.target.disabled = true;
					e.target.textContent = "Looking up…";
					try {
						const data = this.data;
						const suggestions = await host.suggestions();
						if (data !== this.data) return;
						this.suggestions = JSON.parse(suggestions);
						this.loadIcons(this.suggestions.map(work => work.itemType));
					}
					catch (err) {
						if (!box.isConnected) return;
						this.suggestions = null;
						e.target.disabled = false;
						e.target.textContent = "Retry";
						host.log(`suggestions failed: ${err}`);
						box.querySelector(".hint").textContent = "The titles could not be looked up right now. Try again later.";
						return;
					}
					this.renderMissing();
				};
				return;
			}
			box.innerHTML = `<div class="rowlist">${this.suggestions.map((w, i) => `<div class="r two missing" data-i="${i}" title="Show the ${w.count} papers in this view that cite this work">
				${this.typeIcon({ type: w.itemType })}
				<span class="main-text"><span class="ttl">${esc(w.title)}</span><span class="sub">${esc([(w.authors || []).map(a => a.split(" ").pop()).join(", ") + (w.more ? " et al." : ""), w.year].filter(Boolean).join(" · "))}</span></span>
				<span class="n">${w.count}</span></div>`).join("")}</div><div class="hint">The number says how many items here cite the work. Right-click a work to add it.</div>`;
			for (const row of box.querySelectorAll(".missing")) {
				const w = this.suggestions[+row.dataset.i];
				row.onclick = () => this.select(w.citedBy);
				row.oncontextmenu = async (e) => {
					e.preventDefault();
					const id = await host.menu([
						{ id: "add", label: "Add to This Collection", disabled: !w.doi },
						{ id: "open", label: w.doi ? "Open in Browser" : "Open in OpenAlex" },
						{ id: "citing", label: `Select the ${w.count} Items That Cite It` }
					], e.clientX, e.clientY);
					if (id === "add") {
						try {
							await host.addWork(w.doi);
							if (!this.suggestions) return;
							this.suggestions = this.suggestions.filter(x => x !== w);
							this.renderMissing();
						}
						catch (err) {
							host.showText("Could not add this work", err.message);
						}
					}
					else if (id === "open") host.openURL(w.doi ? `https://doi.org/${w.doi}` : w.id);
					else if (id === "citing") this.select(w.citedBy);
				};
			}
		},

		// ---------------------------------------------------------------- status bar
		paperStatus(paper) {
			const link = (group, title, label) =>
				`<button class="link" data-go="${group}" title="${title}" aria-haspopup="menu">${label}</button>`;
			let html = `<b>${this.typeIcon(paper)}${esc(paper.label)}</b>`;
			if (paper.resolved) {
				const marker = colour => `<span class="key" style="--k:var(--accent-${colour})"></span>`;
				html += link("cites", "Show all references in your library, including papers outside this view",
					marker("orange") + T.referencesHere(paper.builds));
				html += link("citedBy", "Show all citing papers in your library, including papers outside this view",
					marker("blue") + T.citedByHere(paper.local));
				if (paper.cited) html += ` · ${paper.cited.toLocaleString()} citations overall`;
			}
			else html += paper.notFound ? " · not found in the catalogues. Citations may be missing." : " · not looked up yet";
			if (paper.notes) html += " · " + link("notes", "Show Zotero notes", `${paper.notes} Zotero ${paper.notes === 1 ? "note" : "notes"}`);
			const count = this.navigation.linkedNotes(paper).length;
			if (count) html += " · " + link("sticky", "Show linked Desk notes", `${count} Desk ${count === 1 ? "note" : "notes"}`);
			if (paper.editable === false) html += " · Read-only";
			return html;
		},

		renderStatus() {
			this.navigation.update();
			const msg = $("#status-msg");
			if (!msg || !this.data) return;
			const cites = (this.links.citation || []).length;
			const q = this.query;
			let html;
			if (this.selected.size === 1) {
				const n = this.byID.get([...this.selected][0]);
				html = this.paperStatus(n);
			}
			else if (this.selected.size > 1) {
				html = `<b>${this.selected.size} items selected</b>`;
				if ([...this.selected].every(id => this.byID.get(id)?.editable === false)) html += " · Read-only";
				if (this.selected.size === 2) html += ' · <button class="link" id="link-pair">Link Papers</button>';
			}
			else if (q) {
				html = `<b>${this.matchCount}</b> of ${this.nodes.length} items match “${esc(q)}”`;
			}
			else {
				const pending = this.nodes.filter(x => x.incomplete || (!x.resolved && !x.notFound)).length, unknown = this.nodes.filter(x => x.notFound).length;
				const lists = this.nodes.filter(x => x.refs > 0).length;
				html = `${this.nodes.length} items · ${cites} citation links` +
					(lists && lists < this.nodes.length ? ` · <span title="If a reference list is missing, you can still see which papers cite that item.">reference lists known for ${lists}</span>` : "") +
					(pending ? ` · ${pending} need a lookup or retry <button class="link" id="status-lookup">Look Up</button>` : "") +
					(unknown ? ` · <span title="Books, older works and works without a DOI are often not in the catalogues. They stay in the view; link them by hand.">${unknown} not found in the catalogues</span>` : "");
			}
			msg.innerHTML = html;
			for (const button of msg.querySelectorAll("[data-go]")) {
				button.onclick = () => this.navigation.menu(button, button.dataset.go);
			}
			const b = $("#status-lookup");
			if (b) b.onclick = () => this.command("lookup");
			const pair = $("#link-pair");
			if (pair) pair.onclick = () => this.addLink(...this.selected);
		},

		setZoom(k) {
			const el = $("#zoom-level");
			if (el) el.textContent = k < 0.01 ? "<1%" : `${Math.round(k * 100)}%`;
		},

		// ---------------------------------------------------------------- tooltip of a paper
		showTip(n, x, y) {
			const tip = this.el.tip;
			tip.innerHTML = `<div class="t">${this.typeIcon(n)}${esc(n.title)}</div><div class="a">${esc(n.authors.slice(0, 4).join("; "))}${n.authors.length > 4 ? " et al." : ""}</div>
				<div class="m">${esc([n.venue, n.year].filter(Boolean).join(" · "))}</div><div class="m">${n.resolved ? `${T.referencesHere(n.builds)} · ${T.citedByHere(n.local)}${n.cited ? ` · ${n.cited.toLocaleString()} citations overall` : ""}` : n.notFound ? "Not found in the catalogues" : "Not looked up yet"}</div>${n.abstract ? `<div class="ab">${esc(n.abstract.slice(0, 260))}${n.abstract.length > 260 ? "…" : ""}</div>` : ""}`;
			tip.hidden = false;
			const stage = this.el.stage.getBoundingClientRect(), main = this.el.stage.parentNode.getBoundingClientRect();
			const w = tip.offsetWidth, h = tip.offsetHeight;
			let left = x + 14, top = y + 16;
			if (left + w > stage.right - 8) left = x - w - 12;
			if (top + h > stage.bottom - 8) top = y - h - 12;
			tip.style.left = `${Math.max(stage.left + 4, left) - main.left}px`;
			tip.style.top = `${Math.max(stage.top + 4, top) - main.top}px`;
		},

		hideTip() {
			if (this.el && this.el.tip) this.el.tip.hidden = true;
		},

		// ---------------------------------------------------------------- menus and commands
		/** Opens a native menu under a button; the chosen entry is run as a command. */
		async menu(button, items) {
			const r = button.getBoundingClientRect();
			button.classList.add("open");
			let id;
			try {
				id = await host.menu(items, r.left, r.bottom + 2);
			}
			finally {
				button.classList.remove("open");
			}
			if (id) this.command(...id.split(/:(.*)/s).slice(0, 2));
		},

		layoutMenu() {
			return Object.entries(T.layouts).map(([key, label]) => ({
				id: `layout:${key}`, label, type: "radio", checked: this.state.graph.layout === key
			}));
		},

		setGraphLayout(layout) {
			if (this.state.view !== "graph" || !Object.hasOwn(T.layouts, layout)) return;
			// A selection becomes the focal paper only when the user asks for Pathways.
			// Selecting a neighbour afterwards should leave the diagram in place.
			const selected = this.selected.size === 1 ? this.byID.get([...this.selected][0]) : null;
			const anchor = layout === "pathways" && selected && this.isVisible(selected) ? selected.key : null;
			this.view.setLayout(layout, anchor);
			this.renderToolbarState();
			this.save();
		},

		displayMenu() {
			const s = this.state;
			return [
				{ id: "overview", label: "Overview and Filters", disabled: this.nodes.length < 2 },
				{ separator: true },
				{ id: "size:local", label: "Size: Cited by Items Here", type: "radio", group: "size", checked: s.sizeBy === "local" },
				{ id: "size:global", label: "Size: Citations Overall", type: "radio", group: "size", checked: s.sizeBy === "global" },
				{ separator: true },
				{ id: "labels:author", label: "Label: Author and Year", type: "radio", group: "labels", checked: s.labels === "author" },
				{ id: "labels:title", label: "Label: Title", type: "radio", group: "labels", checked: s.labels === "title" },
				{ separator: true },
				{ id: "deskall", label: "On the Desk, Draw the Lines of All Items", type: "checkbox", checked: s.deskAll },
				{ separator: true },
				{ id: "relayout", label: "Tidy Up the Graph Layout", disabled: s.view !== "graph" || s.graph.layout !== "force" },
				{ id: "lookup-all", label: "Look Up All Citations Again" },
				{ id: "keys", label: "Keyboard Shortcuts" },
				{ id: "settings", label: "Citation Graph Settings…" }
			];
		},

		exportMenu() {
			return [
				{ id: "export:image", label: "Save the View as an Image…" },
				{ id: "export:papers", label: "All Items, Including Hidden Groups (CSV)…" },
				{ id: "export:links", label: "All Links, Including Hidden Layers and Groups (CSV)…" }
			];
		},

		arrangeMenu() {
			return [
				{ id: "arrange:group", label: "By Subcollection" },
				{ id: "arrange:topic", label: "By Topic" },
				{ id: "arrange:year", label: "By Year" },
				{ id: "arrange:depth", label: "By Line of Descent" },
				{ separator: true },
				{ id: "arrange:own", label: "Back to My Own Arrangement", disabled: !this.state.desk.own },
				{ id: "desk:undo", label: "Undo", disabled: !(this.views.desk && this.views.desk.canUndo()) }
			];
		},

		async paperMenu(event, id) {
			event.preventDefault();
			if (!this.selected.has(id)) this.select([id]);
			const ids = [...this.selected];
			const n = this.byID.get(id);
			const one = ids.length === 1;
			const items = [
				{ id: "library", label: "Show in Library", disabled: !one },
				{ id: "go", label: "Go to References, Notes or Collections…", disabled: !one },
				...(one && n.notes ? [this.navigation.noteAction] : []),
				{ id: "open", label: "Open PDF", disabled: !one || !n.pdf },
				{ id: "doi", label: "Open DOI in Browser", disabled: !one || !n.doi },
				{ separator: true },
				{ id: "neighbours", label: "Select Connected Items", disabled: !one },
				...(this.state.view === "graph" && this.state.graph.layout === "pathways" && one
					? [{ id: "layout:pathways", label: "Use as Focal Paper" }] : []),
				{ id: "link", label: "Link These Two Items", disabled: ids.length !== 2 },
				{ id: "lookup-these", label: one ? "Look Up Its Citations" : `Look Up the Citations of ${ids.length} Items` }
			];
			if (this.state.view === "desk" && this.view.paperMenu) items.push(...this.view.paperMenu(ids));
			const choice = await host.menu(items, event.clientX, event.clientY);
			if (!choice || !this.data || ids.length !== this.selected.size ||
				ids.some(id => !this.selected.has(id) || !this.byID.has(id))) return;
			const [cmd, arg] = choice.split(/:(.*)/s);
			if (cmd === "library") host.showInLibrary(id);
			else if (cmd === "go") await this.navigation.menu();
			else if (cmd === "choose-note") await this.navigation.menu(null, cmd, { left: event.clientX, top: event.clientY });
			else if (cmd === "open") this.command("open", id);
			else if (cmd === "doi") host.openURL(`https://doi.org/${n.doi}`);
			else if (cmd === "neighbours") this.select([id, ...this.neighbours(id)]);
			else if (cmd === "link") this.addLink(ids[0], ids[1]);
			else if (cmd === "lookup-these") this.lookup(ids);
			else this.command(cmd, arg);
		},

		async groupMenu(event, key) {
			event.preventDefault();
			const g = this.groups.find(x => x.key === key);
			const ids = this.nodes.filter(n => n.g === key).map(n => n.id);
			const choice = await host.menu([
				{ id: "select", label: `Select These ${ids.length} Items` },
				{ id: "solo", label: "Show Only This Group" },
				{ id: "all", label: "Show All Groups" },
				{ separator: true },
				{ id: "collection", label: "New Subcollection from These Items", disabled: this.state.colorBy !== "topic" || !this.data.collectionID }
			], event.clientX, event.clientY);
			if (choice === "select") this.select(ids);
			else if (choice === "solo") this.setHidden(this.groups.filter(x => x.key !== key).map(x => x.key));
			else if (choice === "all") this.setHidden([]);
			else if (choice === "collection") {
				try {
					await host.makeCollection(g.name, ids);
				}
				catch (e) {
					host.showText("Could not create the collection", e.message);
				}
			}
		},

		/** A link drawn by hand between two items: made in any view, kept with the desk, shown as "My Links". */
		addLink(fromID, toID, label = "") {
			const a = this.byID.get(String(fromID)), b = this.byID.get(String(toID));
			if (!a || !b || a === b) return null;
			const links = this.state.desk.links;
			let link = links.find(l => (l.a === a.key && l.b === b.key) || (l.a === b.key && l.b === a.key));
			if (!link) {
				if (this.views.desk) this.views.desk.pushUndo("links");
				link = { id: Math.random().toString(36).slice(2, 10), a: a.key, b: b.key, label };
				links.push(link);
				this.state.layers.manual = true;
				this.manualLinksChanged();
			}
			return link.id;
		},

		/** A link can change topic membership, including which papers are hidden. */
		manualLinksChanged() {
			this.buildManualLinks();
			this.topics = null;
			const regroup = this.state.colorBy === "topic";
			if (regroup) this.derive();
			this.renderSidebar();
			if (this.view) this.view.setData({ keepLayout: !regroup });
			this.save();
		},

		neighbours(id) {
			const out = new Set();
			for (const l of this.visibleLinks()) {
				if (l.s === id) out.add(l.t);
				else if (l.t === id) out.add(l.s);
			}
			return [...out];
		},

		setHidden(keys) {
			this.state.hidden = keys;
			this.hidden = new Set(keys);
			this.renderSidebar();
			this.renderStatus();
			if (this.view) this.view.setData();
			this.save();
		},

		/** Everything a button, a menu entry or a key can do. Also the entry point of the tests. */
		async command(cmd, arg) {
			const s = this.state;
			switch (cmd) {
				case "overview": await this.refresh("overview"); break;
				case "view": this.setView(arg); break;
				case "layout": this.setGraphLayout(arg); break;
				case "sidebar":
					if (this._narrow && s.sidebar.open && this.el.sidebar.hidden) this._forced = true;   // hidden for lack of room: show it anyway
					else s.sidebar.open = !s.sidebar.open;
					if (!s.sidebar.open) this._forced = false;
					this.fitSidebar();
					if (this.view) this.view.resized();
					this.save();
					break;
				case "pane":
					this.settings.paneOpen = await host.togglePane();
					this.renderToolbarState();
					break;
				case "sort":
					// Show the new ranking from the top. renderRows retains the
					// selection even when the selected paper is further down.
					s.sort = arg;
					this.renderSidebar();
					this.save();
					break;
				case "item-display": this.setItemDisplay(arg); break;
				case "card-detail": this.setCardDetail(arg); break;
				case "colour":
					if (!Object.hasOwn(T.colourBy, arg)) break;
					s.colorBy = arg;
					s.hidden = [];
					this.derive();
					this.renderSidebar();
					if (this.view) this.view.setData();
					this.save();
					break;
				case "group": this.setHidden(this.hidden.has(arg) ? s.hidden.filter(k => k !== arg) : [...s.hidden, arg]); break;
				case "layer":
					s.layers[arg] = !s.layers[arg];
					this.renderSidebar();
					if (this.view) this.view.setData({ keepLayout: true });
					this.save();
					break;
				case "size": s.sizeBy = arg; if (this.view) this.view.restyle(); this.save(); break;
				case "labels": s.labels = arg; if (this.view) this.view.restyle(); this.save(); break;
				case "deskall": s.deskAll = !s.deskAll; this.renderSidebar(); if (this.view) this.view.setData({ keepLayout: true }); this.save(); break;
				case "relayout": if (s.view === "graph" && s.graph.layout === "force") this.view.relayout(); break;
				case "settings": host.openSettings(); break;
				case "keys": host.showText("Keyboard Shortcuts", SHORTCUTS); break;
				case "lookup": await this.lookup(null); break;
				case "lookup-all": await this.lookup(null, true); break;
				case "open": {
					const n = this.byID.get(String(arg));
					if (!n) break;
					if (n.pdf) host.openPDF(n.id, this.view && this.view.pageOf ? this.view.pageOf(n.id) : null);
					else host.showInLibrary(n.id);
					break;
				}
				case "export": await this.exportAs(arg); break;
				case "arrange": if (this.views.desk && s.view === "desk") this.views.desk.arrange(arg); break;
				case "desk": if (this.views.desk && s.view === "desk") this.views.desk.command(arg); break;
				default: host.log(`unknown command ${cmd}`);
			}
		},

		async lookup(ids, again = false) {
			const button = $("#tb-lookup");
			button.disabled = true;
			try {
				const answer = JSON.parse(ids ? await host.fetchItems(ids) : await host.fetch(again));
				this.suggestions = null;
				this.setData(answer.graph);
			}
			catch (e) {
				host.showText("Could not look up citations", e.message);
			}
			button.disabled = false;
		},

		async exportAs(what) {
			const base = this.data.name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 180) || "citation-graph";
			const csv = rows => rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
			if (what === "image") {
				await host.exportImage(`${base}-${this.state.view}.png`);
			}
			else if (what === "papers") {
				await host.exportText(`${base}-papers.csv`, csv([["Key", "Title", "Authors", "Year", "Venue", "DOI", "Group", "Cited in collection", "Builds on (in collection)", "Citations overall", "References known", "Citation data"],
					...this.sorted(this.nodes).map(n => [n.key, n.title, n.authors.join("; "), n.year, n.venue, n.doi, n.group, n.local, n.builds, n.cited, n.refs, n.resolved ? "yes" : "no"])]));
			}
			else if (what === "links") {
				const rows = [["Relation", "From (key)", "From", "To (key)", "To", "Detail"]];
				for (const [layer, list] of Object.entries(this.links)) {
					for (const l of list) rows.push([T.layers[layer], l.source.key, l.source.label, l.target.key, l.target.label, layer === "citation" ? `${l.target.label} cites ${l.source.label} (${(l.via || []).join("+")})` : layer === "coauthor" ? (l.names || []).join("; ") : layer === "coupling" ? `${l.n} shared references` : l.label || ""]);
				}
				await host.exportText(`${base}-links.csv`, csv(rows));
			}
		},

		key(e) {
			if (!this.view && this.picker && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
				e.preventDefault();
				this.picker.input.focus();
				this.picker.input.select();
			}
			if (!this.view || e.defaultPrevented) return;
			const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable;
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
				e.preventDefault();
				if (this.el.sidebar.hidden) this.command("sidebar");
				this.el.search.focus();
				this.el.search.select();
				return;
			}
			if (typing) return;
			if (e.key === "Enter" && e.target.closest?.("button")) return;
			if (this.state.view !== "desk" && e.altKey && !e.metaKey && !e.ctrlKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
				this.navigation.move(e.key === "ArrowLeft" ? "back" : "forward");
				e.preventDefault();
				return;
			}
			if (this.view && this.view.key && this.view.key(e)) {
				e.preventDefault();
				return;
			}
			const menuKey = e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") || (e.key.toLowerCase() === "m" && !e.metaKey && !e.ctrlKey);
			if (menuKey && this.selected.size) {
				// The menu of the selected items, for those who do not right-click
				const id = [...this.selected].pop(), at = (this.view.anchor && this.view.anchor(id)) || { x: 300, y: 200 };
				this.paperMenu({ preventDefault() {}, clientX: at.x, clientY: at.y }, id);
				e.preventDefault();
				return;
			}
			if (e.target.closest && e.target.closest(".sidebar")) return;
			if (!e.metaKey && !e.ctrlKey && !e.altKey && ["1", "2", "3"].includes(e.key)) this.setView(["graph", "timeline", "desk"][+e.key - 1]);
			else if (e.key.toLowerCase() === "l" && !e.metaKey && !e.ctrlKey && this.selected.size === 2) {
				const [a, b] = [...this.selected];
				if (this.state.view === "desk") this.views.desk.addLink(a, b, { edit: true });
				else this.addLink(a, b);
			}
			else if (e.key === "+" || e.key === "=") this.view.zoom(1.25);
			else if (e.key === "-") this.view.zoom(0.8);
			else if (e.key === "0") this.view.fit(true);
			else if (e.key === "Escape") this.select([]);
			else if (e.key === "Enter" && this.selected.size === 1) this.command("open", [...this.selected][0]);
			else return;
			e.preventDefault();
		},

		// ---------------------------------------------------------------- what is kept between sessions
		save() {
			this.edit++;
			clearTimeout(this._save);
			this._save = setTimeout(() => this.saveNow(), 500);
		},

		async saveNow() {
			clearTimeout(this._save);
			const edit = this.edit;
			try {
				await host.saveState(JSON.stringify(this.state), edit);
				this.saved = Math.max(this.saved, edit);
				if (this.saved === this.edit && this.failedSave) {
					$("#save-alert").hidden = true;
					this.failedSave = false;
				}
			}
			catch (error) {
				if (edit > this.saved) this.saveAlert("Could not save this view. " + error.message, true);
			}
		},

		saveAlert(message, retry) {
			this.failedSave = retry;
			$("#save-alert span").textContent = message;
			$("#save-alert").hidden = false;
			$("#save-retry").hidden = !retry;
			$("#save-retry").onclick = () => this.saveNow();
			$("#save-dismiss").onclick = () => { $("#save-alert").hidden = true; };
			$("#save-copy").onclick = () => host.exportText("citation-graph-recovery.json", JSON.stringify(this.state));
		},

		// A posted message may never run once the browser is detached. Hand the
		// final snapshot to the host synchronously, before Zotero closes the tab.
		flush() {
			if (!this.state) return;
			this.view?.cancelDrag?.();
			this.view?.finishNote?.();
			const [store, key] = this.view?.camera?.() || [this.state[this.state.view], "transform"];
			const before = JSON.stringify(store?.[key]);
			this.view?.remember?.();
			if (before !== JSON.stringify(store?.[key])) this.edit++;
			if (this.edit <= this.saved) return;
			clearTimeout(this._save);
			window.dispatchEvent(new CustomEvent("citation-graph-snapshot", {
				detail: JSON.stringify({ edit: this.edit, state: this.state })
			}));
		}
	};

	App.navigation = new window.CGNavigation(App);
	window.addEventListener("pagehide", () => App.flush());
	window.addEventListener("citation-graph-flush", () => App.flush());
	window.CitationGraphPage = {
		app: App,
		command: (cmd, arg) => App.command(cmd, arg),
		select: (ids, options) => App.select(ids, options),
		state: () => App.state,
		stats: () => ({ papers: App.nodes.length, view: App.state && App.state.view, layouts: (App.views.graph && App.views.graph.layouts) || 0, selected: [...App.selected] })
	};

	window.addEventListener("message", (e) => {
		const m = e.data;
		if (!m || typeof m !== "object") return;
		if (m.cgReply !== undefined) {
			const p = pending.get(m.cgReply);
			if (!p) return;
			pending.delete(m.cgReply);
			if (m.ok) p.resolve(m.result);
			else p.reject(new Error(m.error || "host call failed"));
		}
		else if (m.cg === "start") App.start();
		else if (m.cg === "reader" && App.settings) {
			App.settings.readerOpen = !!m.open;
			App.fitSidebar();
			$("#tb-reader")?.setAttribute("aria-pressed", String(!!m.open));
		}
		else if (m.cg === "refresh") App.refresh();
		else if (m.cg === "expandGraph") App.expandGraph(m.focus);
		else if (m.cg === "notice") host.showText("Citation Graph", m.message);
		else if (m.cg === "select") {
			if (m.centre && m.ids?.length === 1) {
				App.revealPaper(m.ids[0]);
			}
			else if (App.view) App.select(m.ids || [], { centre: !!m.centre });
		}
	});
	window.postMessage({ cg: "ready" }, "*");
})();
