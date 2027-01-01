/* The Citation Graph tab manages the toolbar, sidebar, status bar and their shared state.
 *
 * The canvas itself is drawn by a view (graphview.js: graph and timeline, deskview.js: the desk).
 * The plugin is reached through `host` (see pageBridge.js); menus
 * are native menus opened by the plugin, and the paper selected here is shown by Zotero's own item
 * pane beside the page.
 */

/* global CGAnalysis, CGGraphView, CGDeskView */

(function () {
	"use strict";

	const { findElement, escapeHTML, isMenuKey, PALETTE, NATIVE_COLOURS, nativeColours, icon, strings } = window.CGPageTools;
	const bridge = new window.CGPageBridge();
	const host = bridge.host;
	// Never looked up, or left unanswered by a catalogue that can be asked again.
	const needsLookup = paper => paper.incomplete || (!paper.resolved && !paper.notFound);
	// Merge provenance for one count, independently of other papers and of
	// the opposite direction. A joint link still adds just one to its count.
	const bothSources = "PDFs and catalogues";
	const mergeSources = (before, next) => before && before !== next ? bothSources : next;

	const App = {
		...window.CGViewState,
		...window.CGPaperList,
		...window.CGPageCommands,
		...window.CGShortcuts,
		...window.CGLibraryView,
		...window.CGBoardView,
		host,
		navigation: null,      // history and Go To: attached below, once App exists
		el: null,              // the elements of the shell, set by build()
		data: null,
		settings: {},
		state: null,
		nodes: [],
		byID: new Map(),
		byKey: new Map(),
		links: {},             // layer -> [{ s, t, source, target, kind, … }]
		selected: new Set(),   // item IDs
		groups: [],            // what the colours stand for: [{ key, name, colour, count }]
		hidden: new Set(),     // the keys in state.hidden that are present in the current results
		view: null,
		views: {},             // the graph and desk views, kept between switches
		picker: null,          // the overview of a large scope, created on first use
		icons: new Map(),      // item type -> { light, dark } image URLs, null while requested
		iconTheme: null,       // media query for a dark window
		nativeColours: null,   // { scheme, colours }: Zotero's colours as the host last read them
		topics: null,
		topicInputs: null,     // the data and manual links the topics were computed from
		suggestions: null,
		started: false,
		revision: 0,           // number of the latest refresh; an older answer is dropped
		lastSequence: 0,       // sequence of the newest graph the host has sent
		signature: null,       // layoutSignature() of the data on screen
		pendingFocus: null,    // paper to go to once a graph that holds it is shown
		pendingGraph: null,    // { focus }: the next data opens in Graph, whatever view was saved
		refreshPending: false, // a refresh arrived before the shell was built
		pendingLibraryView: null,      // view requested by the library pane
		pendingLibrarySelection: null, // native IDs to resolve against the next graph
		awaitingLibraryResults: false, // the full tab is reopening for a different list of papers
		edit: 0,               // counts changes to the saved state
		saved: 0,              // the last edit the host has stored
		failedSave: false,     // the save alert is offering Retry
		_save: null,           // timer of the delayed save

		// The paper list (paperList.js)
		paperList: [],         // the listed papers, filtered and sorted
		matchCount: 0,
		paperRowHeight: 0,     // height of a row in px
		rowHeight: 0,          // the same while only a window of rows is rendered, else 0
		rowStart: -1,          // index of the first rendered row

		// The sidebar steps aside in a narrow window (fitSidebar, toggleSidebar)
		_narrow: false,
		_forced: false,        // shown on request although the window is narrow
		_resize: null,         // timer that waits for a resize to settle

		// ---------------------------------------------------------------- start and data
		async start() {
			if (this.started) return this.refresh();
			this.started = true;
			try {
				const [settings, stored, graph] = await Promise.all([host.getSettings(), host.getState(), host.getGraph()]);
				this.preparePage(settings, stored);
				// A tab can be reused before its first graph has finished loading.
				// Skip that result if the library already supplied a different list.
				if (this.awaitingLibraryResults) {
					this.refreshPending = false;
					await this.refresh("detail");
				}
				else this.setData(JSON.parse(graph), { first: true });
				if (this.refreshPending) {
					this.refreshPending = false;
					await this.refresh();
				}
				const warning = await host.recoveryWarning();
				if (warning?.retry) this.edit++;
				if (warning?.message) this.saveAlert(warning.message, warning.retry);
			}
			catch (e) {
				host.log(`start failed: ${e} ${e && e.stack}`);
				this.showFailure(e);
			}
		},

		preparePage(settings, stored) {
			this.settings = settings || {};
			this.limitViews(this.settings.views);
			this.pendingLibraryView ??= this.settings.initialView;
			this.pendingLibrarySelection ??= this.settings.initialSelection;
			if (this.pendingLibraryView) this.settings.libraryResults = true;
			if (this.settings.embedded) {
				document.documentElement.classList.add("library-mode");
				this.pendingLibrarySelection ??= [];
			}
			this.state = this.restoreState(stored ? JSON.parse(stored) : {});
			document.documentElement.style.setProperty("--font-size", this.settings.fontSize || "13px");
			if (this.settings.fontFamily) document.body.style.fontFamily = this.settings.fontFamily;
			document.documentElement.dataset.density = this.settings.density || "comfortable";
			document.documentElement.dataset.platform = this.settings.platform || "";
			// A theme change during the first requests has already brought newer colours.
			if (!this.nativeColours) this.setNativeColours(this.settings.nativeColours);
			this.build();
			if (this.settings.embedded || this.pendingGraph || this.pendingFocus || this.pendingLibraryView) return;
			if (this.settings.graphOnly) this.expandGraph(this.settings.focus);
			else this.pendingFocus = this.settings.focus;
		},

		/** Use the colours of the Zotero window in place of the copies in the stylesheet. */
		setNativeColours(message) {
			const accepted = nativeColours(message);
			if (!accepted) return;
			this.nativeColours = accepted;
			this.paintNativeColours();
		},

		// The page hears of a new theme from its own media query and from the host, in either
		// order. Colours that were read in the other theme give way to the stylesheet until
		// theirs arrive. Views take every colour from these properties, so nothing is redrawn.
		paintNativeColours() {
			if (!this.nativeColours) return;
			const scheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
			const colours = this.nativeColours.scheme === scheme ? this.nativeColours.colours : {};
			const style = document.documentElement.style;
			for (const name of NATIVE_COLOURS) {
				if (colours[name]) style.setProperty(name, colours[name]);
				else style.removeProperty(name);
			}
		},

		/**
		 * setData reveals the page before its view is mounted, which would hide the reason for a failure.
		 * With no view or overview to keep, show the reason instead. Once the shell exists the tab keeps
		 * listening, and the host's next refresh builds the view from scratch.
		 */
		showFailure(error) {
			if (this.view || (this.picker && !this.picker.root.hidden)) return;
			this.started = !!this.el;
			this.signature = null;
			findElement("#app").hidden = true;
			const boot = findElement("#boot");
			boot.hidden = false;
			boot.textContent = `The view could not be built: ${error}`;
		},

		async refresh(mode) {
			if (!this.started) return;
			if (!this.state || !this.el) {
				this.refreshPending = true;
				return;
			}
			const revision = ++this.revision;
			try {
				const data = await host.getGraph(mode, this.pendingFocus);
				if (revision === this.revision) this.setData(JSON.parse(data), { first: !this.view });
			}
			catch (e) {
				host.log(`refresh failed: ${e}`);
				if (revision === this.revision) {
					this.pendingFocus = null;
					this.awaitingLibraryResults = false;
					this.pendingLibraryView = null;
					this.pendingLibrarySelection = null;
				}
				if (mode) host.showText("Could not switch views", e.message);
				this.showFailure(e);
			}
		},

		/** A preview expands into Graph even if this tab last showed Desk. */
		expandGraph(focus) {
			if (!this.view) {
				this.pendingGraph = { focus };
				this.pendingFocus = null;
				if (this.picker && !this.picker.root.hidden) {
					this.pendingFocus = focus;
					return this.refresh("detail");
				}
				return;
			}
			this.setView("graph");
			if (!this.state.layers.citation) this.command("layer", "citation");
			if (focus && this.hidden.size) this.setHidden([]);
			if (focus) this.revealPaper(focus);
		},

		/** A jump from Zotero may land on an existing overview tab. */
		async revealPaper(id) {
			// A ranked graph may omit the paper selected in the library.
			if (this.view && this.data?.total > this.nodes.length && !this.byID.has(String(id))) {
				this.pendingFocus = id;
				return this.refresh("detail");
			}
			if (this.view) return this.goToPaper(id);
			this.pendingGraph = null;
			// A notifier can supersede this request. Let the winning render
			// consume the destination, even if the original response is stale.
			this.pendingFocus = id;
			if (this.picker && !this.picker.root.hidden) return this.refresh("detail");
		},

		/** Fields whose changes require rebuilding links or the view layout. */
		layoutSignature(data) {
			const papers = data.nodes.map(node => [
				node.id, node.year, node.group, node.resolved, !!node.pdf, node.title, node.abstract, node.first_author
			]);
			return JSON.stringify([papers, data.relations, data.groups, !!data.citationOnly]);
		},

		/** Release the previous graph while the user filters the full scope. */
		showOverview(data) {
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
			this.topicInputs = null;
			this.el.stage.replaceChildren();
			this.el.sections?.replaceChildren();
			this.el.tip.hidden = true;
			this.data = null;
			this.suggestions = null;
			this.signature = null;
			findElement("#boot").hidden = findElement("#app").hidden = true;
			this.picker ||= new window.CGScopePicker(this);
			this.picker.show(data);
			if (this.pendingFocus) this.revealPaper(this.pendingFocus);
		},

		/** A cancelled refresh carries no graph. Keep the current view until its successor arrives. */
		setData(data, { first = false } = {}) {
			if (!data || (data.sequence && data.sequence < this.lastSequence)) return;
			if (data.sequence) this.lastSequence = data.sequence;
			if (data.limited) return this.showOverview(data);
			if (data.sources) this.settings.sources = data.sources;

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
			this.updatePapers(data.nodes, same);
			this.restorePaperSelection(first);
			this.derive();
			this.displayData(first, same);
			this.loadIcons(this.nodes.map(n => n.type));
			if (this.pendingFocus) {
				this.goToPaper(this.pendingFocus);
				this.pendingFocus = null;
			}
		},

		// Native IDs may refer to a paper that only exists in the newest result.
		// Resolve them after rebuilding the index, before mounting the target view.
		restorePaperSelection(first) {
			if (Array.isArray(this.pendingLibrarySelection)) {
				this.selected = new Set(this.pendingLibrarySelection.map(String).filter(id => this.byID.has(id)));
				this.state.selected = [...this.selected].map(id => this.byID.get(id).key);
				this.pendingLibrarySelection = null;
			}
			else if (first) this.selected = new Set(this.state.selected.map(k => this.byKey.get(k)).filter(Boolean).map(n => n.id));
			else this.selected = new Set([...this.selected].filter(id => this.byID.has(id)));
		},

		displayData(first, sameLayout) {
			const destination = Object.hasOwn(strings.views, this.pendingLibraryView) ? this.pendingLibraryView : this.state.view;
			const handoff = this.awaitingLibraryResults;
			this.pendingLibraryView = null;
			this.awaitingLibraryResults = false;
			findElement("#app").hidden = false;
			findElement("#boot").hidden = true;
			this.renderToolbarState();
			// Mounting a view already builds the list and the selection controls.
			if (first || !this.view || destination !== this.state.view) this.setView(destination, { first: true });
			else {
				this.renderSidebar();
				this.renderStatus();
				if (sameLayout) this.view.restyle();
				else this.view.setData();
				if (handoff) this.view.selection();
			}
			// A canvas tells the host that it can take papers now, in the pane and in a tab.
			if (this.settings.embedded || this.settings.board) host.libraryReady(this.state.view);
			if (!this.settings.embedded && (handoff || (first && this.selected.size))) this.announceSelection();
			if (handoff && this.selected.size === 1) this.view.centre(this.selected.values().next().value);
		},

		/** Keep object identity while the layout holds references to the displayed nodes. */
		updatePapers(incoming, sameLayout) {
			const mergePaper = paper => {
				const displayed = this.byID.get(paper.id);
				if (!displayed) return paper;
				// Searchable tags can change without altering positions or links.
				delete displayed._hay;
				// Compact graphs skip these fields. A previous detailed
				// render must not leave stale attachments or notes behind.
				if (this.data.citationOnly && "pdf" in displayed) {
					delete displayed.pdf;
					delete displayed.notes;
					delete displayed.abstract;
					delete displayed.venue;
				}
				return Object.assign(displayed, paper);
			};
			if (sameLayout) {
				incoming.forEach(mergePaper);
				// Topics come from fields of the layout signature. Keep them for the new data.
				if (this.topicInputs) this.topicInputs.data = this.data;
				return;
			}

			this.topics = this.topicInputs = null;
			this.nodes = incoming.map(mergePaper);
			this.byID = new Map(this.nodes.map(paper => [paper.id, paper]));
			this.byKey = new Map(this.nodes.map(paper => [paper.key, paper]));
			this.buildLinks();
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
				node.hasPDFLink = false;
				node.referenceSources = node.citedBySources = "";
				const author = node.first_author || (node.title || "").split(/\s+/).slice(0, 2).join(" ") || "Untitled";
				node.label = node.year ? `${author} ${node.year}` : author;
			}
			// Count a citation once even when both catalogues and the PDF agree.
			const citations = this.links.citation || [];
			this.pdfOnlyCount = 0;
			let sources = "";
			for (const { source, target, via } of citations) {
				source.local++;
				target.builds++;
				let origin = "catalogues";
				if (via?.includes("pdf")) {
					source.hasPDFLink = target.hasPDFLink = true;
					origin = via.length === 1 ? "PDFs" : bothSources;
					if (via.length === 1) this.pdfOnlyCount++;
				}
				source.citedBySources = mergeSources(source.citedBySources, origin);
				target.referenceSources = mergeSources(target.referenceSources, origin);
				sources = mergeSources(sources, origin);
			}
			const enabled = this.data?.sources;
			this.linkSources = sources || (enabled?.catalogue === false ? "PDFs" : enabled?.pdf ? bothSources : "catalogues");
		},

		/** Graph colouring and Desk grouping share a result until a source changes. */
		topicClusters() {
			const manual = this.links.manual;
			if (this.topicInputs?.data !== this.data || this.topicInputs?.manual !== manual) {
				this.topics = CGAnalysis.clusters(this.nodes, { ...this.data.relations, manual });
				this.topicInputs = { data: this.data, manual };
			}
			return this.topics;
		},

		/** Everything that follows from the data and the display options: counts, labels, groups, colours. */
		derive() {
			this.updateCitationCounts();
			if (this.state.colorBy === "topic") this.topicClusters();
			const groups = new Map();
			const addGroup = (key, name, colour) => {
				if (!groups.has(key)) groups.set(key, { key, name, colour, count: 0 });
				return groups.get(key);
			};
			if (this.state.colorBy === "topic") {
				this.topics.clusters.forEach((cluster, index) => {
					const colour = cluster.rest ? "--tag-gray" : PALETTE[index % PALETTE.length];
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
			this.updateHiddenGroups();
			if (this.settings?.embedded) this.publishLibraryColours(groups);
		},

		// A temporary library search can remove every paper in a group.
		// Keep its saved preference until the user clears that search.
		updateHiddenGroups() {
			const known = new Set(this.groups.map(group => group.key));
			this.hidden = new Set(this.state.hidden.filter(key => known.has(key)));
			if (!this.settings?.libraryResults && !this.settings?.embedded) this.state.hidden = [...this.hidden];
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
		// A native selection update must leave an unfinished note and its caret intact.
		releaseSelectedNote(notify) {
			if (!this.view?.selectedNoteID?.()) return;
			if (!notify && this.view.canvas?.notes?.current) return;
			this.view.pick(null, { keepPapers: true });
		},

		/**
		 * @param {string[]} ids - item IDs
		 * @param {Object} [options] - centre: bring the paper into view; add: toggle within the selection; record: keep the previous paper in history; notify: select the same rows in Zotero
		 */
		select(ids, { centre = false, add = false, record = true, notify = true } = {}) {
			ids = ids.map(String).filter(id => this.byID.has(id));
			if (record && !add && ids.length === 1) this.navigation.remember({ paper: ids[0] });
			if (ids.length) this.releaseSelectedNote(notify);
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
			if (notify) this.announceSelection();
			this.paintList();
			this.renderStatus();
			if (this.view) {
				this.view.selection();
				if (centre && ids.length) this.view.centre(ids[0]);
			}
			// Walking through Zotero's rows should not rewrite a saved Desk.
			if (notify) this.save();
		},

		/** Tells the host what is selected here. The count lets the page tell a selection
		 * of Zotero's list that the host sent before it heard this one. */
		announceSelection() {
			this.announced = (this.announced || 0) + 1;
			return host.select([...this.selected]);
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
			this.iconTheme.addEventListener("change", () => {
				this.paintNativeColours();
				this.refreshIcons();
			});
			this.el = { toolbar: findElement("#toolbar"), sidebar: findElement("#sidebar"), stage: findElement("#stage"), status: findElement("#statusbar") };
			this.buildToolbar();
			this.bindBoardControl();
			if (this.settings.embedded) this.bindLibraryControls();
			else this.buildSidebar();
			this.buildStatusBar();
			this.bindToolbar();
			if (!this.settings.embedded) this.bindSearch();
			this.bindWindow();
			this.fitSidebar();
		},

		buildToolbar() {
			this.el.toolbar.innerHTML = `
				<button class="tb" id="tb-sidebar" title="${strings.sidebar}" aria-label="${strings.sidebar}">${icon("sidebar")}</button>
				${this.boardControl()}
				<div class="views" role="group" aria-label="View" ${Object.keys(strings.views).length < 2 ? "hidden" : ""}>${Object.entries(strings.views).map(([k, v]) => `<button data-view="${k}" aria-pressed="false" aria-label="${v}" title="${v}">${icon(k)}<span>${v}</span></button>`).join("")}</div>
				<button class="tb text" id="tb-overview" aria-label="Overview and Filters" title="Filter by collection, publication year or item type" hidden>${icon("sort")}<span>Overview</span></button>
				<span class="grow"></span>
				<button class="tb text" id="tb-reader" title="Show or hide the selected paper’s PDF" aria-label="PDF reader" aria-pressed="${!!this.settings.readerOpen}" ${this.settings.readerAvailable ? "" : "hidden"}>${icon("pane")}<span>PDF</span></button>
				${this.settings.embedded ? this.libraryControls() : ""}
				<button class="tb text only-graph" id="tb-layout" aria-haspopup="menu" aria-label="${strings.layout}">${icon("layout")}<span>${strings.layout}</span>${icon("caret", "caret")}</button>
				<button class="tb" id="tb-display" title="${strings.display}" aria-label="${strings.display}" aria-haspopup="menu">${icon("sliders")}${icon("caret", "caret")}</button>
				<button class="tb text" id="tb-read" aria-label="${strings.read}" title="${strings.readHint}" hidden>${icon("read")}<span>${strings.read}</span></button>
				<button class="tb text" id="tb-lookup" aria-label="${strings.lookup}" hidden>${icon("lookup")}<span class="lookup-text">${strings.lookup}</span><span class="badge"></span></button>
				<button class="tb" id="tb-export" title="Save the visible view or export the items and links in this graph, including hidden groups" aria-label="${strings.export}" aria-haspopup="menu">${icon("share")}${icon("caret", "caret")}</button>`;
		},

		buildSidebar() {
			this.el.sidebar.innerHTML = `
				<div class="search">${icon("search")}<input id="search" type="text" title="${strings.filter}" placeholder="${strings.filter}" aria-label="${strings.filter}" spellcheck="false"><button class="tb clear" id="search-clear" title="Clear filter" hidden aria-label="Clear filter">${icon("close", "i16")}</button></div>
				<div class="sections" id="sections"></div>`;
			this.el.search = findElement("#search");
			this.el.sections = findElement("#sections");
		},

		buildStatusBar() {
			this.el.status.innerHTML = `<nav class="paper-navigation" aria-label="Paper navigation">
				<button class="tb" id="paper-back" title="Back" aria-label="Back" hidden>${icon("left")}</button>
				<button class="tb" id="paper-forward" title="Forward" aria-label="Forward" hidden>${icon("right")}</button>
				<button class="tb text" id="paper-go" title="Go to references, citing papers, notes or collections" aria-haspopup="menu" hidden>Go To${icon("caret", "caret")}</button>
				</nav><span class="msg" id="status-msg"></span><span class="grow"></span>
				<button class="tb" id="zoom-out" title="Zoom Out" aria-label="Zoom Out">${icon("minus")}</button><span class="zoom" id="zoom-level">100%</span>
				<button class="tb" id="zoom-in" title="Zoom In" aria-label="Zoom In">${icon("plus")}</button>
				<button class="tb" id="zoom-fit" title="Zoom to Fit" aria-label="Zoom to Fit">${icon("fit")}</button>`;
			this.navigation.bind();
			this.note = new window.CGNotice(this, this.el.status);
			this.el.tip = document.createElement("div");
			this.el.tip.className = "tip";
			this.el.tip.hidden = true;
			this.el.stage.after(this.el.tip);
			this.el.stage.parentNode.style.position = "relative";

		},

		bindToolbar() {
			for (const b of this.el.toolbar.querySelectorAll(".views button")) b.onclick = () => this.setView(b.dataset.view);
			findElement("#tb-sidebar").onclick = () => this.command("sidebar");
			findElement("#tb-reader").onclick = () => host.setReader(!this.settings.readerOpen);
			findElement("#tb-overview").onclick = () => this.command("overview");
			findElement("#tb-layout").onclick = e => this.menu(e.currentTarget, this.layoutMenu());
			findElement("#tb-display").onclick = e => this.menu(e.currentTarget, this.displayMenu());
			findElement("#tb-export").onclick = e => this.menu(e.currentTarget, this.exportMenu());
			findElement("#tb-read").onclick = () => this.command("read");
			findElement("#tb-lookup").onclick = () => this.command("lookup");
			findElement("#zoom-in").onclick = () => this.view && this.view.zoom(1.25);
			findElement("#zoom-out").onclick = () => this.view && this.view.zoom(0.8);
			findElement("#zoom-fit").onclick = () => this.view && this.view.fit(true);
		},

		bindSearch() {
			this.el.search.addEventListener("input", () => this.filterChanged());
			findElement("#search-clear").onclick = () => {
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
		},

		bindWindow() {
			document.addEventListener("keydown", e => this.key(e));
			document.addEventListener("contextmenu", e => e.preventDefault());
			window.addEventListener("resize", () => {
				clearTimeout(this._resize);
				this._resize = setTimeout(() => {
					this.fitSidebar();
					this.frameLibraryView();
					if (this.view) this.view.resized();
					if (this.settings.readerOpen && this.view && this.view === this.views.graph && this.selected.size === 1) {
						// Opening or widening the PDF can push a zoomed paper outside the stage.
						this.view.centre(this.selected.values().next().value);
					}
				}, 120);
			});
		},

		/** The sidebar needs room: on a narrow page it steps aside by itself and comes back when there is space. */
		fitSidebar() {
			if (this.settings.embedded) {
				this.el.sidebar.hidden = true;
				return;
			}
			const narrow = window.innerWidth < (this.settings.readerOpen ? 700 : 600);
			if (narrow !== this._narrow) {
				this._narrow = narrow;
				this._forced = false;
			}
			this.el.sidebar.hidden = !(this.state.sidebar.open && (!narrow || this._forced));
			if (this.data) this.renderToolbarState();
		},

		focusStage() {
			const target = this.view?.canvas?.root || this.el.stage.querySelector("[tabindex]");
			if (target) target.focus();
		},

		setView(name, { first = false } = {}) {
			// A view that this page does not have changes nothing once one is shown.
			if (!Object.hasOwn(strings.views, name)) {
				if (this.view && !first) return;
				name = Object.keys(strings.views)[0];
			}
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
			try {
				this.view.mount(this.el.stage, name);
				this.frameLibraryView();
			}
			catch (error) {
				// Never keep a half-mounted view. The next refresh or view switch mounts a new one.
				this.view = null;
				this.views = {};
				throw error;
			}
			if (!first) {
				this.save();
				if (this.settings.embedded) host.libraryReady(name);
			}
		},

		renderToolbarState() {
			const overview = findElement("#tb-overview");
			overview.hidden = !this.data.citationOnly && !(this.nodes.length > this.data.overviewThreshold);
			// The native reader resolves a single attachment on selection,
			// independently of the thumbnails loaded for smaller graphs.
			findElement("#tb-reader").hidden = !this.settings.readerAvailable;
			findElement("#tb-layout").title = `Graph layout: ${strings.layouts[this.state.graph.layout]}`;
			findElement("#tb-read").hidden = !this.settings.sources?.pdf || !this.nodes.length;
			// Only shown while there is something to look up.
			const n = this.pendingLookups();
			findElement("#tb-lookup").hidden = !n;
			const badge = findElement("#tb-lookup .badge");
			badge.hidden = !!this.settings.sources?.pdf;
			badge.textContent = badge.hidden ? "" : n;
			this.describeLookup(findElement("#tb-lookup"), n);
			findElement("#tb-sidebar").setAttribute("aria-pressed", this.el.sidebar.hidden ? "false" : "true");
		},

		// ---------------------------------------------------------------- sidebar
		/**
		 * Rebuilding the sections starts both lists at the top and drops the keyboard focus.
		 * Note where the reader was. The returned function puts both back.
		 */
		rememberSidebarPlace() {
			const sections = this.el.sections;
			const scrollers = () => [findElement("#papers")?.parentElement, sections.querySelector(".lower")];
			const tops = scrollers().map(scroller => scroller?.scrollTop || 0);
			const focused = sections.contains(document.activeElement) ? document.activeElement : null;
			// Each control in the sections is recognised by its id or its data attributes.
			const marks = focused ? Object.entries(focused.dataset) : [];
			const isSame = control => control.id === focused.id && marks.every(([name, value]) => control.dataset[name] === value);
			return () => {
				scrollers().forEach((scroller, index) => {
					if (scroller) scroller.scrollTop = tops[index];
				});
				// A long list holds only the rows around its scroll position.
				if (this.rowHeight) this.renderRows();
				if (focused?.id || marks.length) [...sections.querySelectorAll(focused.localName)].find(isSame)?.focus({ preventScroll: true });
			};
		},

		renderSidebar() {
			if (!this.data || this.settings.embedded) return;
			const restorePlace = this.rememberSidebarPlace();
			const open = this.state.sidebar.sections;
			const sectionHTML = (id, title, body, { count = "", extra = "", hint = "" } = {}) => `
				<section class="sec ${id}" data-open="${open[id] !== false}">
					<div class="head" title="${escapeHTML(hint)}"><span class="title">${escapeHTML(title)}</span><span class="count">${count}</span><span class="grow"></span>${extra || ""}
						<button class="tb" data-toggle="${id}" title="Expand or Collapse ${escapeHTML(title)}" aria-label="Expand or Collapse ${escapeHTML(title)}" aria-expanded="${open[id] !== false}">${icon("twisty", "i16 twisty")}</button></div>
					<div class="body">${body}</div>
				</section>`;
			const total = this.nodes.length;
			const sortLabel = strings.sorts[this.state.sort] || "Sort";
			const sortHint = [sortLabel, strings.sortHints[this.state.sort]].filter(Boolean).join("\n");
			const desk = this.state.view === "desk";
			const sizeHint = this.state.sizeBy === "local" ? "Larger dots have more citations here." : "Larger dots have more citations overall.";
			const colourHint = desk ? "The colour beside a title shows its group."
				: sizeHint + (this.nodes.some(n => !n.resolved && !n.hasPDFLink) ? " Hollow dots have no citation data." : "");
			const relationsHint = strings.layerHints.citation;
			const pdfHint = this.pdfOnlyCount
				? '<div class="hint">Dashed arrows are citations found only in PDFs. Open Citations in the item pane to see the text.</div>' : "";
			const details = this.data.citationOnly
				? '<div class="hint">Use Overview to open a smaller set with more relations and paper details.</div>' : "";
			const layers = Object.keys(strings.layers).filter(k => (this.links[k] || []).length || k === "citation");
			const lineSample = k => `<svg class="line" viewBox="0 0 22 10"><path class="link ${k}" d="M1 5h20"/></svg>`;
			this.el.sections.innerHTML =
				sectionHTML("papers", strings.papers,
					`<div class="rowlist" id="papers" role="listbox" aria-multiselectable="true" aria-label="${strings.papers}"></div>`, {
						count: `<span id="paper-count">${total}</span>`,
						extra: `<button class="tb text" id="sort" title="${escapeHTML(sortHint)}" aria-haspopup="menu"><span>${escapeHTML(sortLabel)}</span>${icon("caret", "caret")}</button>
					<button class="tb" id="item-display" title="Item List Display" aria-label="Item List Display" aria-haspopup="menu">${icon("list", "i16")}</button>`
					}) + `<div class="lower">` +
				sectionHTML("colour", "Colour",
					`<div class="rowlist">${this.groups.map(g => `<button class="r group${this.hidden.has(g.key) ? " off" : ""}" data-group="${escapeHTML(g.key)}" title="${this.hidden.has(g.key) ? "Show" : "Hide"} ${escapeHTML(g.name)}" aria-pressed="${!this.hidden.has(g.key)}">
						<span class="dot" style="--c:var(${g.colour})"></span><span class="main-text">${escapeHTML(g.name)}</span><span class="n">${g.count}</span></button>`).join("")}</div>`, { hint: colourHint, extra: `<button class="tb text" id="colour-by" aria-haspopup="menu" title="What the colours stand for">${strings.colourBy[this.state.colorBy]}${icon("caret", "caret")}</button>` }) +
				(desk ? "" : sectionHTML("relations", strings.relations,
					`<div class="rowlist">${layers.map(k => `<label class="r layer" title="${escapeHTML(strings.layerHints[k])}"><input type="checkbox" data-layer="${k}" ${this.state.layers[k] ? "checked" : ""}>${lineSample(k)}
						<span class="main-text">${strings.layers[k]}</span><span class="n">${(this.links[k] || []).length}</span></label>`).join("")}</div>
					${pdfHint}${details}`, { hint: relationsHint })) +
				sectionHTML("missing", strings.missing, `<div id="missing"></div>`, { count: this.data.missing || "" }) + `</div>`;
			this.renderPapers();
			this.renderMissing();
			this.bindSectionControls();
			restorePlace();
		},

		bindSectionControls() {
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
			findElement("#sort").onclick = e => this.menu(e.currentTarget, Object.entries(strings.sorts).map(([k, v]) => ({ id: `sort:${k}`, label: v, type: "radio", checked: this.state.sort === k })));
			findElement("#item-display").onclick = e => this.menu(e.currentTarget, this.itemDisplayMenu());
			findElement("#colour-by").onclick = e => this.menu(e.currentTarget, Object.entries(strings.colourBy).map(([k, v]) => ({ id: `colour:${k}`, label: v, type: "radio", checked: this.state.colorBy === k })));
			for (const b of this.el.sections.querySelectorAll(".group")) {
				b.onclick = () => this.command("group", b.dataset.group);
				b.oncontextmenu = e => this.groupMenu(e, b.dataset.group);
				b.onmouseenter = () => {
					if (!this.hidden.has(b.dataset.group)) this.view?.highlightGroup(b.dataset.group);
				};
				b.onmouseleave = () => this.view && this.view.highlightGroup(null);
			}
			for (const c of this.el.sections.querySelectorAll("[data-layer]")) c.onchange = () => this.command("layer", c.dataset.layer);
		},

		renderMissing() {
			const box = findElement("#missing");
			if (!box) return;
			if (this.data.citationOnly || this.data.sources?.catalogue === false) {
				box.closest(".sec").hidden = true;
				return;
			}
			if (!this.data.missing) {
				box.innerHTML = `<div class="hint">${!this.nodes.length ? "There are no papers here yet." : this.data.unresolved === this.nodes.length ? `Choose ${strings.lookup} to find papers outside this collection.` : "Nothing that several papers here cite is missing from this collection."}</div>`;
				return;
			}
			if (!this.suggestions) {
				box.innerHTML = `<div class="hint">${this.data.missing} works are cited by several items here, but are not in this collection. Showing them looks their titles up in OpenAlex.</div><button class="btn small" id="missing-load" title="Look up these titles in OpenAlex">Show Them</button>`;
				findElement("#missing-load").onclick = event => this.loadSuggestions(box, event.currentTarget);
				return;
			}
			box.innerHTML = `<div class="rowlist">${this.suggestions.map((work, i) => `<button class="r two missing" data-i="${i}" title="${escapeHTML(work.title || "Untitled")}&#10;Show the ${work.count} papers in this view that cite this work">
				${this.typeIcon({ type: work.itemType })}
				<span class="main-text"><span class="ttl">${escapeHTML(work.title)}</span><span class="sub">${escapeHTML([(work.authors || []).map(a => a.split(" ").pop()).join(", ") + (work.more ? " et al." : ""), work.year].filter(Boolean).join(" · "))}</span></span>
				<span class="n">${work.count}</span></button>`).join("")}</div><div class="hint">The number says how many items here cite the work. Right-click a work to add it.</div>`;
			for (const row of box.querySelectorAll(".missing")) {
				const work = this.suggestions[+row.dataset.i];
				row.onclick = () => this.select(work.citedBy);
				row.oncontextmenu = (event) => {
					event.preventDefault();
					this.suggestionMenu(work, event.clientX, event.clientY);
				};
				// Without a mouse, Enter and the Menu key open the same menu below the row.
				row.onkeydown = (event) => {
					if (event.key !== "Enter" && !isMenuKey(event)) return;
					event.preventDefault();
					const bounds = row.getBoundingClientRect();
					this.suggestionMenu(work, bounds.left, bounds.bottom);
				};
			}
		},

		async suggestionMenu(work, x, y) {
			const id = await host.menu([
				{ id: "add", label: "Add to This Collection", disabled: !work.doi },
				{ id: "open", label: work.doi ? "Open in Browser" : "Open in OpenAlex" },
				{ id: "citing", label: `Select the ${work.count} Items That Cite It` }
			], x, y);
			if (id === "add") {
				try {
					await host.addWork(work.doi);
					if (!this.suggestions) return;
					this.suggestions = this.suggestions.filter(x => x !== work);
					this.renderMissing();
				}
				catch (err) {
					host.showText("Could not add this work", err.message);
				}
			}
			else if (id === "open") host.openURL(work.doi ? `https://doi.org/${work.doi}` : work.id);
			else if (id === "citing") this.select(work.citedBy);
		},

		async loadSuggestions(box, button) {
			if (!this.data?.missing || this.data.citationOnly || this.data.sources?.catalogue === false) return;
			button.disabled = true;
			button.title = button.textContent = "Looking up…";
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
				button.disabled = false;
				button.title = "Retry looking up these titles in OpenAlex";
				button.textContent = "Retry";
				host.log(`suggestions failed: ${err}`);
				box.querySelector(".hint").textContent = "The titles could not be looked up right now. Try again later.";
				return;
			}
			this.renderMissing();
		},

		// ---------------------------------------------------------------- status bar
		paperStatus(paper) {
			const link = (group, title, label) =>
				`<button class="link" data-go="${group}" title="${title}" aria-haspopup="menu">${label}</button>`;
			let html = `<b>${this.typeIcon(paper)}${escapeHTML(paper.label)}</b>`;
			if (paper.resolved || paper.hasPDFLink) {
				const marker = direction => !this.state.layers.citation ? "" : `<span class="key" style="--k:var(--link-${direction})"></span>`;
				// A short status line leaves out what only adds to the two links.
				const here = text => text.replace(" here)", '<span class="wide"> here</span>)');
				const describe = (group, sources) => "Show all " + group + " in your library, including papers outside this view." +
					(sources ? " Count here from " + sources + "." : "");
				html += link("cites", describe("references", paper.referenceSources),
					marker("in") + here(strings.referencesHere(paper.builds)));
				html += link("citedBy", describe("citing papers", paper.citedBySources),
					marker("out") + here(strings.citedByHere(paper.local)));
				if (paper.cited) html += `<span class="wide"> · ${paper.cited.toLocaleString()} citations overall</span>`;
			}
			else if (this.data?.sources?.pdf) html += " · no citation links in this view";
			else html += paper.notFound ? " · not found in the catalogues. Citations may be missing." : " · not looked up yet";
			if (paper.notes) html += " · " + link("notes", "Show Zotero notes", `${paper.notes} <span class="wide">Zotero </span>${paper.notes === 1 ? "note" : "notes"}`);
			const count = this.navigation.linkedNotes(paper).length;
			if (count) html += " · " + link("sticky", "Show linked notes on this canvas", `${count} canvas ${count === 1 ? "note" : "notes"}`);
			if (paper.editable === false) html += " · Read-only";
			return html;
		},

		selectionStatus() {
			let html = `<b>${this.selected.size} items selected</b>`;
			const readOnly = [...this.selected].every(id => this.byID.get(id)?.editable === false);
			if (readOnly) html += " · Read-only";
			if (this.selected.size === 2 && this.state.view !== "desk") {
				// A manual connection changes the saved view, even in a read-only group.
				const linked = this.manualLink(...this.selected);
				const id = linked ? "unlink-pair" : "link-pair";
				const verb = linked ? "Unlink" : "Link";
				const label = readOnly ? verb + " in This View" : verb + " Papers";
				const title = "This link belongs to the view. Zotero items stay unchanged.";
				html += ' · <button class="link" id="' + id + '" title="' + title + '">' + label + '</button>';
			}
			return html;
		},

		/** Papers that no catalogue was asked about yet, or that a service did not answer for. */
		pendingLookups() {
			if (this.settings.sources?.catalogue === false) return 0;
			return this.nodes.filter(needsLookup).length;
		},

		onlineLookupTitle(count) {
			const items = count === 1 ? "1 item" : count + " items";
			const services = (this.lookupPreference ?? this.settings.useSemanticScholar) === false ? "OpenAlex" : "OpenAlex and Semantic Scholar";
			return `Look up references for ${items} in ${services}. This sends paper titles and DOIs.`;
		},

		citationStatusActions(pending) {
			const read = this.settings.sources?.pdf && this.nodes.length
				? ` · <button class="link" id="status-read" title="${strings.readHint}">${strings.read}</button>` : "";
			if (!pending) return read;
			const detail = read ? "" : this.lookupCount(pending) + " ";
			return read + ` · ${detail}<button class="link" id="status-lookup" title="${this.onlineLookupTitle(pending)}">${strings.lookup}</button>`;
		},

		collectionStatus() {
			const cites = (this.links.citation || []).length;
			const pending = this.pendingLookups();
			const unknown = this.settings.sources?.catalogue === false ? 0 : this.nodes.filter(x => x.notFound).length;
			const lists = this.nodes.filter(x => x.refs > 0).length;
			const count = this.data.total > this.nodes.length
				? `Showing ${this.nodes.length.toLocaleString()} of ${this.data.total.toLocaleString()} items · <button class="link" id="status-overview" title="Papers ranked by cached citation counts. Filter the entire collection.">Overview</button>`
				: this.nodes.length === 1 ? "1 item" : `${this.nodes.length} items`;
			return `${count} · ${cites === 1 ? "1 citation link" : cites + " citation links"} from ${this.linkSources}` +
				(lists && lists < this.nodes.length ? ` · <span title="If a reference list is missing, you can still see which papers cite that item.">reference lists known for ${lists}</span>` : "") +
				this.citationStatusActions(pending) +
				(unknown ? ` · <span title="Books, older works and works without a DOI are often not in the catalogues. They stay in the view; link them by hand.">${unknown} not found in the catalogues</span>` : "");
		},

		renderStatus() {
			this.navigation.update();
			const msg = findElement("#status-msg");
			if (!msg || !this.data) return;
			if (this.settings.embedded) return this.renderLibraryStatus(msg);
			const query = this.query;
			let html;
			if (this.selected.size === 1) {
				const n = this.byID.get([...this.selected][0]);
				html = this.paperStatus(n);
			}
			else if (this.selected.size > 1) html = this.selectionStatus();
			else if (query) {
				html = `<b>${this.matchCount}</b> of ${this.nodes.length} items match “${escapeHTML(query)}”`;
			}
			else html = this.collectionStatus();
			// The line of one paper is the longest. A narrow graph gives it a row of its own sooner.
			msg.classList.toggle("paper", this.selected.size === 1);
			// In a narrow window, a wrapped line ends with the separator instead of starting with it.
			msg.innerHTML = html.replaceAll(" · ", "\u00a0· ");
			msg.title = msg.textContent;
			for (const button of msg.querySelectorAll("[data-go]")) {
				button.onclick = () => this.navigation.menu(button, button.dataset.go);
			}
			const overview = findElement("#status-overview");
			if (overview) overview.onclick = () => this.command("overview");
			const read = findElement("#status-read");
			if (read) read.onclick = () => this.command("read");
			const b = findElement("#status-lookup");
			if (b) {
				this.describeLookup(b, this.pendingLookups());
				b.onclick = () => this.command("lookup");
			}
			const pair = findElement("#link-pair");
			if (pair) pair.onclick = () => this.addLink(...this.selected);
			const unlink = findElement("#unlink-pair");
			if (unlink) unlink.onclick = () => this.removeLink(...this.selected);
		},

		setZoom(k) {
			const el = findElement("#zoom-level");
			if (el) el.textContent = k < 0.01 ? "<1%" : `${Math.round(k * 100)}%`;
		},

		// ---------------------------------------------------------------- tooltip of a paper
		citationTip(paper) {
			if (!paper.resolved && !paper.hasPDFLink) {
				if (this.data?.sources?.pdf) return "No citation links in this view";
				return paper.notFound ? "Not found in the catalogues" : "Not looked up yet";
			}
			const count = (label, sources) => sources ? label + " from " + sources : label;
			const local = [
				count(strings.referencesHere(paper.builds), paper.referenceSources),
				count(strings.citedByHere(paper.local), paper.citedBySources)
			].join(" · ");
			const overall = paper.cited ? ` · ${paper.cited.toLocaleString()} citations overall` : "";
			return local + overall;
		},

		showTip(n, x, y) {
			const tip = this.el.tip;
			tip.innerHTML = `<div class="t">${this.typeIcon(n)}${escapeHTML(n.title)}</div><div class="a">${escapeHTML(n.authors.slice(0, 4).join("; "))}${n.authors.length > 4 ? " et al." : ""}</div>
				<div class="m">${escapeHTML([n.venue, n.year].filter(Boolean).join(" · "))}</div><div class="m">${this.citationTip(n)}</div>${n.abstract ? `<div class="ab">${escapeHTML(n.abstract.slice(0, 260))}${n.abstract.length > 260 ? "…" : ""}</div>` : ""}`;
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
			return Object.entries(strings.layouts).map(([key, label]) => ({
				id: `layout:${key}`, label, type: "radio", checked: this.state.graph.layout === key
			}));
		},

		setGraphLayout(layout) {
			if (this.state.view !== "graph" || !Object.hasOwn(strings.layouts, layout)) return;
			// A selection becomes the focal paper only when the user asks for Pathways.
			// Selecting a neighbour afterwards should leave the diagram in place.
			const selected = this.selected.size === 1 ? this.byID.get([...this.selected][0]) : null;
			const anchor = layout === "pathways" && selected && this.isVisible(selected) ? selected.key : null;
			this.view.setLayout(layout, anchor);
			this.frameLibraryView();
			this.renderToolbarState();
			this.save();
		},

		citationCommands(mode = "") {
			const commands = [];
			const sources = this.settings.sources;
			const suffix = mode && "-" + mode;
			if (sources?.pdf) commands.push({
				id: "read" + suffix, label: mode === "all" ? "Rebuild Links from PDFs" : strings.read
			});
			if (sources?.catalogue !== false) commands.push({
				id: "lookup" + suffix, label: mode === "all" ? "Look Up All References Online Again" : strings.lookup
			});
			return commands;
		},

		displayMenu() {
			const state = this.state;
			return [
				...(this.settings.embedded ? [
					...this.citationCommands(),
					{ label: strings.export, items: this.exportMenu() }
				] : [{ id: "overview", label: "Overview and Filters", disabled: this.nodes.length < 2 }]),
				{ separator: true },
				{ id: "size:local", label: "Size: Cited by Items Here", type: "radio", group: "size", checked: state.sizeBy === "local" },
				{ id: "size:global", label: "Size: Citations Overall", type: "radio", group: "size", checked: state.sizeBy === "global" },
				{ separator: true },
				{ id: "labels:author", label: "Label: Author and Year", type: "radio", group: "labels", checked: state.labels === "author" },
				{ id: "labels:title", label: "Label: Title", type: "radio", group: "labels", checked: state.labels === "title" },
				{ separator: true },
				{ id: "relayout", label: "Tidy Up the Graph Layout", disabled: state.view !== "graph" || state.graph.layout !== "force" },
				...this.citationCommands("all"),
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

		paperActions(paper, ids) {
			const one = ids.length === 1;
			const items = [
				{ id: "library", label: "Show in Library", disabled: !one },
				{ id: "go", label: "Go to References, Notes or Collections…", disabled: !one },
				...(one && paper.notes && this.navigation.hasCanvas ? [this.navigation.noteAction] : []),
				{ id: "open", label: "Open PDF", disabled: !one || !paper.pdf },
				{ id: "doi", label: "Open DOI in Browser", disabled: !one || !paper.doi },
				{ separator: true },
				{ id: "neighbours", label: "Select Connected Items", disabled: !one },
				...(this.state.view === "graph" && this.state.graph.layout === "pathways" && one
					? [{ id: "layout:pathways", label: "Use as Focal Paper" }] : []),
				...(this.state.view === "desk" ? [] : [ids.length === 2 && this.manualLink(...ids)
					? { id: "unlink", label: "Unlink These Two Items" }
					: { id: "link", label: "Link These Two Items", disabled: ids.length !== 2 }]),
				...this.citationCommands("these")
			];
			if (this.state.view === "desk" && this.view.paperMenu) items.push(...this.view.paperMenu(ids));
			return items;
		},

		async paperMenu(event, id) {
			event.preventDefault();
			if (!this.selected.has(id)) this.select([id]);
			const ids = [...this.selected];
			const paper = this.byID.get(id);
			const items = this.paperActions(paper, ids);
			const choice = await host.menu(items, event.clientX, event.clientY);
			if (!choice || !this.data || ids.length !== this.selected.size ||
				ids.some(id => !this.selected.has(id) || !this.byID.has(id))) return;
			const [cmd, arg] = choice.split(/:(.*)/s);
			if (cmd === "library") host.showInLibrary(id);
			else if (cmd === "go") await this.navigation.menu();
			else if (cmd === "choose-note") await this.navigation.menu(null, cmd, { left: event.clientX, top: event.clientY });
			else if (cmd === "open") this.command("open", id);
			else if (cmd === "doi") host.openURL(`https://doi.org/${paper.doi}`);
			else if (cmd === "neighbours") this.select([id, ...this.neighbours(id)]);
			else if (cmd === "link") this.addLink(ids[0], ids[1]);
			else if (cmd === "unlink") this.removeLink(ids[0], ids[1]);
			else if (cmd === "read-these") this.readPDFs(ids);
			else if (cmd === "lookup-these") this.lookup(ids);
			else this.command(cmd, arg);
		},

		async groupMenu(event, key) {
			event.preventDefault();
			const group = this.groups.find(x => x.key === key);
			const papers = this.nodes.filter(paper => paper.g === key);
			const ids = papers.map(paper => paper.id);
			// A topic can still be selected in a read-only group. The host checks
			// current library permissions again when creating the collection.
			const canCreate = this.state.colorBy === "topic" && this.data.collectionID && papers.some(paper => paper.editable);
			const choice = await host.menu([
				{ id: "select", label: `Select These ${ids.length} Items` },
				{ id: "solo", label: "Show Only This Group" },
				{ id: "all", label: "Show All Groups" },
				{ separator: true },
				{ id: "collection", label: "New Subcollection from These Items", disabled: !canCreate }
			], event.clientX, event.clientY);
			if (choice === "select") this.select(ids);
			else if (choice === "solo") this.setHidden(this.groups.filter(x => x.key !== key).map(x => x.key));
			else if (choice === "all") this.setHidden([]);
			else if (choice === "collection" && canCreate) {
				try {
					await host.makeCollection(group.name, ids);
				}
				catch (e) {
					host.showText("Could not create the collection", e.message);
				}
			}
		},

		/** Graph and Timeline share manual paper links, historically stored with the Desk. */
		manualLink(fromID, toID) {
			const from = this.byID.get(String(fromID)), to = this.byID.get(String(toID));
			if (!from || !to || from === to) return null;
			return this.state.desk.links.find(link => (link.a === from.key && link.b === to.key)
				|| (link.a === to.key && link.b === from.key));
		},

		removeLink(fromID, toID) {
			const link = this.manualLink(fromID, toID);
			if (!link || this.state.view === "desk") return;
			const links = this.state.desk.links;
			links.splice(links.indexOf(link), 1);
			this.manualLinksChanged();
		},

		addLink(fromID, toID, label = "") {
			// Canvas connections belong to individual cards, independently of graph links.
			if (this.view?.canvas?.active) return null;
			const a = this.byID.get(String(fromID)), b = this.byID.get(String(toID));
			if (!a || !b || a === b) return null;
			const links = this.state.desk.links;
			let link = this.manualLink(fromID, toID);
			if (!link) {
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
			this.topicInputs = null;
			const regroup = this.state.colorBy === "topic";
			if (regroup) this.derive();
			this.renderSidebar();
			this.renderStatus();
			if (this.view) this.view.setData({ keepLayout: !regroup });
			this.save();
		},

		neighbours(id) {
			const out = new Set();
			for (const link of this.visibleLinks()) {
				if (link.s === id) out.add(link.t);
				else if (link.t === id) out.add(link.s);
			}
			return [...out];
		},

		setHidden(keys) {
			const hidden = new Set(keys);
			for (const key of this.state.hidden) {
				if (!this.hidden.has(key)) hidden.add(key);
			}
			this.state.hidden = [...hidden];
			this.updateHiddenGroups();
			this.renderSidebar();
			this.renderStatus();
			if (this.view) this.view.setData();
			this.save();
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

	bridge.connect(App);
})();
