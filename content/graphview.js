/* Graph and Timeline draw papers as dots and relations as lines.
 *
 * The graph keeps a manual arrangement across sessions. Structured layouts
 * use temporary coordinates, as does the timeline with its year columns.
 */

/* global d3, CGViewport, CGGraphLayouts */

(function () {
	"use strict";

	const NS = "http://www.w3.org/2000/svg";
	const { ICON_SIZE, ICON_SPACE, short } = window.CGGraphLabels;
	// A corrupt position should not drag an otherwise valid layout off the screen.
	const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 1e7;
	// A held arrow key in Zotero's list must not drag the graph along. It follows once the selection rests.
	const REVEAL_REST = 160, REVEAL_DOT = 8;
	// Zoom to Fit shows the whole Timeline of a tab down to this scale, with this much room under it.
	const TIMELINE_LEGIBLE = 0.7, TIMELINE_MARGIN = 8;
	const el = (name, attrs = {}, parent = null) => {
		const element = document.createElementNS(NS, name);
		for (const [attribute, value] of Object.entries(attrs)) element.setAttribute(attribute, value);
		if (parent) parent.appendChild(element);
		return element;
	};

	class GraphView {
		constructor(app) {
			this.app = app;
			this.layouts = 0;          // how often a layout was computed (the tests check that a refresh computes none)
			this.hover = null;
			this.group = null;
		}

		// ---------------------------------------------------------------- life cycle
		mount(stage, mode) {
			this.mode = mode;
			this.hover = null;
			this.group = null;
			this.structure = null;
			this.focus = new Set();    // the selected papers in view, or else the hovered one
			this.stage = stage;
			this.svg = el("svg", { class: `graph ${mode}`, tabindex: "0", role: "application", "aria-label": mode === "timeline" ? "Timeline of the papers" : "Graph of the papers" }, stage);
			const defs = el("defs", {}, this.svg);
			this.iconDefs = el("g", {}, defs);
			this.icons = new Map();
			this.metrics = document.createElement("canvas").getContext("2d");
			this.labels = new window.CGGraphLabels.GraphLabels(this.metrics);
			const marker = el("marker", { id: "arrow", viewBox: "0 -4 8 8", refX: "7.2", refY: "0", markerWidth: "7", markerHeight: "7", orient: "auto", markerUnits: "userSpaceOnUse" }, defs);
			// In Graph, zoom changes spacing while dots, labels and lines keep their size.
			// Timeline scales the entire drawing.
			this.scaled = mode === "timeline";
			el("path", { d: "M0,-3.2L8,0L0,3.2Z", fill: "context-stroke" }, marker);
			// In the rows of the library pane an arrow ends on a straight piece. Its head is larger
			// there, and the line stops inside the head, so that the tip is a point.
			const rowMarker = el("marker", { id: "arrow-row", viewBox: "0 -4 8 8", refX: "5.6", refY: "0", markerWidth: "8", markerHeight: "8", orient: "auto", markerUnits: "userSpaceOnUse" }, defs);
			el("path", { d: "M0,-3.6L8,0L0,3.6Z", fill: "context-stroke" }, rowMarker);
			this.world = el("g", { class: "world" }, this.svg);
			this.gLanes = el("g", { class: "lanes" }, this.world);
			this.guides = el("g", { class: "guides" }, this.world);
			this.gAxis = el("g", { class: "axis" }, this.world);
			this.gLinks = el("g", {}, this.world);
			this.gNodes = el("g", {}, this.world);
			this.notice = document.createElement("div");
			this.notice.className = "notice";
			this.notice.hidden = true;
			stage.appendChild(this.notice);
			this.progress = document.createElement("div");
			this.progress.setAttribute("role", "status");
			this.progress.className = "layout-progress";
			this.progress.hidden = true;
			stage.appendChild(this.progress);
			// In the library the Timeline is a panel that scrolls through the years.
			this.panel = mode === "timeline" && this.app.settings?.embedded ? new window.CGTimelinePanel(this) : null;
			this.viewport = this.panel?.camera
				|| new CGViewport(this.svg, t => this.transformed(t), { isBackground: e => !e.target.closest(".node") });
			this.svg.addEventListener("click", (e) => {
				if (e.target.closest(".node") || this.viewport.panned) return;
				if (this.app.selected.size) this.app.select([]);
			});
			this.svg.addEventListener("pointerleave", () => this.setHover(null));
			this.setData({ first: true });
		}

		unmount() {
			if (!this.viewport) return;
			this.cancelLayout();
			this.remember();
			this.density?.destroy();
			this.density = null;
			this.panel?.destroy();
			this.panel = null;
			this.viewport.destroy();
			clearTimeout(this._remember);
			clearTimeout(this._reveal);
			this._deferredReveal = null;
			clearTimeout(this._thin);
			cancelAnimationFrame(this._labelFrame);
			this._labelFrame = null;
			clearTimeout(this._tip);
			this.cancelZoom();
			// Paper and link objects live as long as the tab. Do not retain a
			// detached SVG (including all its handlers) through a hidden group.
			for (const n of this.nodes) n._g = null;
			for (const l of this.links) l._p = null;
			this.world = this.gNodes = this.gLinks = this.gAxis = this.gLanes = this.guides = null;
			this.svg = this.viewport = this.structure = this.hover = this.pressed = null;
			this.labels = this.icons = this.iconDefs = this.metrics = null;
			this.nodes = this.links = null;
			this.incident = this.focusLinks = this.near = this.focus = null;
		}

		get layoutName() {
			return this.mode === "timeline" ? "timeline" : this.app.state.graph.layout || "force";
		}

		/** Force and timeline keep their original state keys for existing libraries. */
		camera() {
			// The library Timeline scrolls. The tab's saved camera is not its to read or change.
			if (this.panel) return [{}, "transform"];
			const state = this.app.state[this.mode];
			if (this.mode === "timeline" || this.layoutName === "force") return [state, "transform"];
			// Ignore a damaged optional camera map without losing an edited Desk.
			if (!state.transforms || typeof state.transforms !== "object" || Array.isArray(state.transforms)) state.transforms = {};
			return [state.transforms, this.layoutName];
		}

		remember() {
			if (!this.viewport) return false;
			const [store, key] = this.camera();
			const t = this.viewport.t;
			const next = this.viewport.moved ? [Math.round(t.x), Math.round(t.y), t.k] : null;
			const previous = store[key];
			if (!next && previous == null) return false;
			if (next?.every((value, index) => value === previous?.[index])) return false;
			store[key] = next;
			return true;
		}

		/** Save the camera once a pan or zoom has paused. */
		rememberSoon() {
			clearTimeout(this._remember);
			this._remember = setTimeout(() => {
				// Loading a second view also draws the saved camera. Queue a
				// write only when its position has changed.
				if (this.remember()) this.app.save();
			}, 400);
		}

		setLayout(layout, anchor = null) {
			if (this.mode !== "graph") return;
			const graph = this.app.state.graph;
			this.viewport.stop();
			this.remember();
			graph.layout = layout;
			if (layout === "pathways" && graph.anchor !== anchor) {
				graph.anchor = anchor;
				if (graph.transforms) delete graph.transforms.pathways;
			}
			if (this.density || this.needsDetail()) return this.setData({ first: true });
			this.style(); // restore any text shortened to fit around the wheel
			this.layout({ first: true });
			this.selection();
		}

		// The same Constellation canvas owns large scopes. Other layouts keep
		// their existing placement, camera and interaction code.
		needsDetail() {
			return this.layoutName === "force" && window.CGGraphDensity.large(this);
		}

		prepareDrawing() {
			this.cancelZoom();
			this.indexLinks();
			if (this.panel) return this.panel.reset();
			if (this.needsDetail()) {
				this.density ||= new window.CGGraphDensity(this);
				this.density.prepare();
			}
			else {
				if (this.density) {
					this.density.destroy();
					this.density = null;
					this.transformWorld(this.viewport.t, 1);
				}
				this.syncNodeElements();
				this.rebuildPaths();
			}
			if (this.layoutName === "force") this.resetZoomLimits();
		}

		resetZoomLimits() {
			this.viewport.min = this.density ? .001 : .08;
			this.viewport.max = this.density ? 12 : 4;
		}

		// ---------------------------------------------------------------- data
		/**
		 * @param {Object} [options] - first: just mounted; keepLayout: only the lines changed, no paper moves
		 */
		setData({ first = false, keepLayout = false } = {}) {
			const app = this.app;
			for (const l of this.links || []) l._p = null;
			for (const n of this.nodes || []) n._g = null;
			this.nodes = app.visibleNodes();
			this.links = app.visibleLinks();
			if (this.group && !this.nodes.some(node => node.g === this.group)) this.group = null;
			this.svg.classList.toggle("dense", this.nodes.length >= 300);
			this.prepareDrawing();

			if (this.pressed && !this.nodes.includes(this.pressed)) this.pressed = null;
			if (this.hover && !this.nodes.includes(this.hover)) this.setHover(null);
			if (!this.density) this.style();
			this.refreshNotice();
			if (keepLayout && !this._layoutJob && this.layoutName !== "pathways" && this.nodes.every(n => coordinate(n.x) && coordinate(n.y))) {
				this.draw();
			}
			else {
				this.layout({ first });
			}
			this.selection();
		}

		syncNodeElements() {
			// Keep the handlers and label artwork for papers that remain visible.
			const previous = new Map([...this.gNodes.children].map(element => [element.dataset.item, element]));
			for (const paper of this.nodes) {
				paper._g = previous.get(paper.id) || this.createNode(paper);
				previous.delete(paper.id);
			}
			for (const element of previous.values()) element.remove();
		}

		/** The links at each visible paper, for either renderer. A new
		 * drawing also ends the incremental highlight in selection(). */
		indexLinks() {
			this.incident = new Map(this.nodes.map(node => [node.id, []]));
			this.focusLinks = null;
			for (const link of this.links) {
				this.incident.get(link.s).push(link);
				this.incident.get(link.t).push(link);
			}
		}

		rebuildPaths() {
			this.gLinks.replaceChildren();
			for (const link of this.links) this.createPath(link);
		}

		createPath(link) {
			link._p = el("path", { class: `link ${link.kind}` }, this.gLinks);
			link._p._emphasis = "";
			if (link.kind === "citation") {
				link._p.setAttribute("marker-end", "url(#arrow)");
				if (link.via?.length === 1 && link.via[0] === "pdf") link._p.setAttribute("data-pdf-only", "");
			}
		}

		/** Create the SVG elements for one paper and attach its interaction handlers. */
		createNode(node) {
			const group = el("g", { class: "node", "data-item": node.id }, this.gNodes);
			group._body = el("circle", { class: "body" }, group);
			group._selection = el("circle", { class: "sel" }, group);
			group._label = el("g", { class: "lab" }, group);
			el("text", { class: "main" }, group._label);
			el("text", { class: "sub", y: "13" }, group._label);
			this.bind(group, node);
			return group;
		}

		bind(group, paper) {
			let press = null;
			group.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				if (this._zoom != null) this.draw();
				press = { x: e.clientX, y: e.clientY, nx: paper.x, ny: paper.y, dragged: false };
				this.pressed = paper;
				group.setPointerCapture(e.pointerId);
			});
			group.addEventListener("pointermove", (e) => {
				if (!press) return;
				const dx = e.clientX - press.x, dy = e.clientY - press.y;
				if (!press.dragged && Math.hypot(dx, dy) < 4) return;
				press.dragged = true;
				this.app.hideTip();
				if (!this.placeable) return;
				paper.x = press.nx + dx / this.viewport.t.k;
				paper.y = press.ny + dy / this.viewport.t.k;
				if (this.density) return this.density.camera.drag(paper);
				const k = this.viewport.t.k;
				group.setAttribute("transform", `translate(${paper.x * k},${paper.y * k}) scale(${this._z})`);
				for (const link of this.incident.get(paper.id)) this.drawLink(link, k, this._z);
			});
			group.addEventListener("pointerup", (event) => {
				if (!press) return;
				const { dragged } = press;
				press = null;
				this.pressed = null;
				if (dragged) {
					if (this.placeable) this.finishDrag();
					this.thinSoon();
				}
				else {
					this.app.select([paper.id], { add: event.shiftKey || event.metaKey || event.ctrlKey });
					this.svg.focus({ preventScroll: true });
				}
			});
			const cancelPress = () => {
				if (press?.dragged && this.nodes && this.placeable) this.finishDrag();
				press = null;
				if (this.pressed === paper) this.pressed = null;
			};
			group.addEventListener("lostpointercapture", cancelPress);
			group.addEventListener("pointercancel", cancelPress);
			group.addEventListener("dblclick", () => this.app.command("open", paper.id));
			group.addEventListener("contextmenu", e => this.app.paperMenu(e, paper.id));
			group.addEventListener("pointerenter", (e) => {
				this.setHover(paper);
				clearTimeout(this._tip);
				const x = e.clientX, y = e.clientY;
				this._tip = setTimeout(() => {
					if (this.hover !== paper || press || this.density?.camera.moving) return;
					const below = this.layoutName === "force" ? group.getBoundingClientRect().bottom : y;
					this.app.showTip(paper, x, Math.max(y, below));
				}, 450);
			});
			group.addEventListener("pointerleave", () => this.setHover(null));
		}

		/** Papers can be placed by hand in Constellation, but not while "Arranging papers…"
		 * shows: a drag would save the provisional positions in place of the result. */
		get placeable() {
			return this.layoutName === "force" && !this._layoutJob;
		}

		finishDrag() {
			this.storePositions();
			if (!this.density) return;
			this.density.home = null;
			this.density.draw(true);
		}

		setHover(n) {
			// Moving under a stationary pointer must not trigger a new layout.
			if (this.hover === n || (n && this.density?.camera.moving)) return;
			this.hover = n;
			clearTimeout(this._tip);
			this.app.hideTip();
			if (!this.density?.camera.moving) this.selection(true);
		}

		// Negative results can change the lookup prompt without changing geometry.
		refreshNotice() {
			if (!this.nodes.length) return this.showNotice("none");
			const sources = this.app.settings?.sources;
			const automatic = sources?.pdf && sources.readOnOpen && this.app.data?.collectionID;
			const canLookup = !automatic && !this.app.settings?.embedded && !this.app.state.lookupDismissed && !this.links.length
				&& this.app.nodes.every(paper => !paper.resolved && !paper.notFound);
			const { pdf, catalogue } = sources || {};
			const prompt = [this.app.nodes.length, pdf, catalogue].join("/");
			if (!this.notice.hidden && this.showingLookup && canLookup && this.prompt === prompt) return;
			this.prompt = prompt;
			this.showNotice(canLookup ? "nodata" : null);
		}

		showNotice(kind) {
			const app = this.app;
			this.notice.hidden = !kind;
			this.showingLookup = kind === "nodata";
			if (kind === "none") {
				const empty = app.settings?.embedded
					? "No papers match this view. Select a collection with papers, add an item, or clear the search."
					: "This collection has no items yet.";
				const hidden = app.settings?.embedded ? "Use Colour to show a group." : "Every group is hidden. Click a group in the sidebar to show it again.";
				this.notice.innerHTML = `<h2>No Items</h2><p>${app.hidden.size ? hidden : empty}</p>`;
			}
			else if (kind === "nodata") {
				const { pdf, catalogue } = app.settings?.sources || { catalogue: true };
				const { strings } = window.CGPageTools;
				this.notice.innerHTML = `<h2>Find citation links</h2>
					${pdf ? "<p>Extract references from local PDFs to find links between papers in this library. Nothing leaves your computer.</p>" : ""}
					${catalogue ? "<p>Looking online sends titles and DOIs to OpenAlex and, if enabled, Semantic Scholar.</p>" : ""}
					<div class="notice-actions">
						${pdf ? `<button class="btn primary" id="start-read" title="${strings.readHint}">${strings.read}</button>` : ""}
						${catalogue ? `<button class="btn ${pdf ? "" : "primary"}" id="start-lookup" title="Look up references for this view online">${strings.lookup}</button>` : ""}
						<button class="btn" id="skip-lookup" title="Continue without checking references">Browse Papers</button>
					</div>`;
				this.notice.querySelector("#skip-lookup").onclick = () => this.dismissLookup();
				if (pdf) this.notice.querySelector("#start-read").onclick = () => app.command("read");
				if (catalogue) this.notice.querySelector("#start-lookup").onclick = () => app.command("lookup");
			}
		}

		dismissLookup() {
			this.app.state.lookupDismissed = true;
			this.showNotice(null);
			this.svg.focus();
			this.app.save();
		}

		// ---------------------------------------------------------------- look
		radius(n) {
			const radius = this.app.state.sizeBy === "local" ? 5 + 2.6 * Math.sqrt(n.local) : 4.5 + 2.8 * Math.log10(1 + Math.max(0, n.cited || 0));
			return this.panel ? this.panel.dotRadius(radius) : Math.min(24, radius);
		}

		labelOf(n) {
			const title = n.title || "Untitled";
			if (this.mode === "timeline") return this.app.state.labels === "title" ? short(title, 26) : short(n.first_author, 22) || short(title, 16);
			return this.app.state.labels === "title" ? short(title, 30) : short(n.label || title, 36);
		}

		// Store the artwork once per type, even if a collection has thousands
		// of articles. Each label carries a small local reference to its image.
		labelIcon(label, type) {
			if (label._type === type) return;
			label._type = type;
			label._iconX = null;
			if (!type) {
				label._icon?.remove();
				label._icon = null;
				label.children[0].setAttribute("x", 0);
				label.children[0].style.removeProperty("text-anchor");
				return;
			}
			if (!this.icons.has(type)) {
				const id = "paper-icon-" + this.icons.size;
				const image = el("image", { id, width: ICON_SIZE, height: ICON_SIZE }, this.iconDefs);
				this.icons.set(type, image);
				const url = this.app.iconURL({ type });
				if (url) image.setAttribute("href", url);
			}
			label._icon ??= el("use", { class: "ti", y: -11, "aria-hidden": "true" }, label);
			label._icon.setAttribute("href", "#" + this.icons.get(type).getAttribute("id"));
			label.children[0].style.setProperty("text-anchor", "start");
		}

		refreshIcons() {
			for (const [type, image] of this.icons) {
				const url = this.app.iconURL({ type });
				if (url && image.getAttribute("href") !== url) image.setAttribute("href", url);
			}
		}

		style(papers = this.nodes) {
			// Measure offscreen to avoid forcing an SVG layout for each paper.
			const font = this.panel?.font || (this.scaled ? "500 12px" : this.layoutName === "wheel" ? "550 11px" : "550 12px");
			this.metrics.font = font + " " + getComputedStyle(this.svg).fontFamily;
			let sizesChanged = false;
			for (const paper of papers) {
				if (this.measurePaper(paper)) sizesChanged = true;
				// The library Timeline draws only the papers near its pane.
				if (paper._g) this.dress(paper);
			}
			return sizesChanged;
		}

		/** The size of the dot and of the label. Returns whether either changed. */
		measurePaper(paper) {
			const r = this.radius(paper), labelFont = this.metrics.font;
			const text = this.labelOf(paper);
			if (text !== paper._label || paper._labelFont !== labelFont) {
				paper._label = text;
				paper._labelFont = labelFont;
				paper._textWidth = Math.ceil(this.metrics.measureText(text).width);
			}
			const width = paper._textWidth + (paper.type ? ICON_SPACE : 0);
			const changed = paper._r !== r || paper._labelWidth !== width;
			paper._r = r;
			paper._labelWidth = width;
			paper._wheelWidth = undefined;
			paper._importance = window.CGGraphDetail.labelPriority(paper);
			paper._subtitle = this.mode === "graph" && this.app.state.labels !== "title" ? short(paper.title, 44) : "";
			return changed;
		}

		dress(paper) {
			const group = paper._g, lab = group._label;
			group.style.setProperty("--c", paper.c);
			group.classList.toggle("unresolved", !paper.resolved && !paper.hasPDFLink);
			group._body.setAttribute("r", paper._r);
			group._selection.setAttribute("r", paper._r + 4.2);
			this.labelIcon(lab, paper.type);
			if (this.scaled) this.labels.placeIcon(paper, "right");
			if (lab.children[0].textContent !== paper._label) lab.children[0].textContent = paper._label;
			// Only the label layout knows whether a second line fits. A refresh
			// may remove stale text, but must not restore a hidden title.
			const subtitle = lab.children[1];
			if (subtitle.textContent && subtitle.textContent !== paper._subtitle) subtitle.textContent = "";
		}

		restyle() {
			this.refreshNotice();
			if (this.density) return this.setData({ keepLayout: true });
			const sizesChanged = this.style();
			// A tag update or a completed lookup leaves Timeline rows intact.
			if (this.mode === "timeline" && sizesChanged) this.layout();
			else this.draw();
			this.selection();
		}

		// ---------------------------------------------------------------- layout
		layout({ first = false } = {}) {
			this.cancelLayout();
			this.cancelZoom();
			this.viewport.stop();
			this._k = null;
			this.labelsReady = false;
			this.svg.setAttribute("data-layout", this.layoutName);
			this.structure = null;
			this.guides.replaceChildren();
			if (this.mode === "timeline") this.layoutTimeline();
			else if (this.layoutName === "force") this.layoutGraph();
			else this.layoutStructured();
			this.resetZoomLimits();
			if (this.structure) {
				// A large wheel can span tens of thousands of world units. Allow a
				// complete overview while retaining the usual limit on small graphs.
				const box = this.bounds();
				const span = Math.max(1, box.x1 - box.x0, box.y1 - box.y0);
				this.viewport.min = Math.min(this.viewport.min, 80 / span);
			}
			const [store, key] = this.camera();
			const saved = store[key];
			if (first && Array.isArray(saved) && saved.length === 3 && saved.every(coordinate) && saved[2] > 0) {
				this.viewport.set({ x: saved[0], y: saved[1], k: saved[2] });
				this.viewport.moved = true;
			}
			else if (first || !this.viewport.moved) {
				this.fit(false);
			}
			// A fitted graph draws inside transformed(). Timeline positions and
			// preserved cameras need a draw even when the zoom did not change.
			if (this._k === null) this.draw();
			this.thinSoon();
		}

		/** Graph: saved positions are kept; papers that are new are put next to what they are linked to;
		 *  only a view without positions (or "Tidy Up") is laid out from scratch. */
		layoutGraph({ fresh = false } = {}) {
			const saved = this.app.state.graph.positions;
			const missing = [];
			for (const paper of this.nodes) {
				if (fresh) {
					missing.push(paper);
					continue;
				}
				const position = saved[paper.key];
				if (Array.isArray(position) && coordinate(position[0]) && coordinate(position[1])) [paper.x, paper.y] = position;
				else {
					// These coordinates might belong to the timeline or another layout.
					paper.x = paper.y = undefined;
					missing.push(paper);
				}
			}
			if (!missing.length) return;
			if (missing.length < this.nodes.length) {
				// A few new papers: next to their neighbours, the rest untouched
				this.placeNewPapers(missing);
				this.storePositions();
				return;
			}
			this.layouts++;
			const large = this.nodes.length > 100 || this.links.length > 600;
			if (large && !fresh) {
				// Give every paper a usable position immediately, including while
				// physics is running. On Tidy Up leave the current image intact.
				const { width, height } = this.stage.getBoundingClientRect();
				CGGraphLayouts.arrange("neighborhoods", {
					nodes: this.nodes, groups: this.app.groups, aspect: width / height
				});
			}
			// The simulation operates on its own coordinates. No half-settled
			// locations can leak into another layout, a drag or a saved desk.
			const points = this.nodes.map(n => ({ _r: n._r }));
			const byNode = new Map(this.nodes.map((node, i) => [node, points[i]]));
			const links = this.links.map(l => ({ source: byNode.get(l.source), target: byNode.get(l.target), kind: l.kind }));
			const strength = { citation: 0.35, manual: 0.4, coupling: 0.12, coauthor: 0.08, related: 0.2 };
			const sim = d3.forceSimulation(points)
				.force("link", d3.forceLink(links).distance(l => 70 + l.source._r + l.target._r).strength(l => strength[l.kind] || 0.2))
				.force("charge", d3.forceManyBody().strength(-420).distanceMax(520))
				.force("collide", d3.forceCollide().radius(n => n._r + 30).strength(0.9).iterations(large ? 1 : 2))
				.force("x", d3.forceX(0).strength(0.07))
				.force("y", d3.forceY(0).strength(0.09))
				.stop();
			if (large) this.settle(sim, points);
			else {
				sim.tick(120 + this.nodes.length);
				this.commitPositions(points);
			}
		}

		commitPositions(points) {
			if (this.density) this.density.home = null;
			for (const [i, node] of this.nodes.entries()) {
				node.x = points[i].x;
				node.y = points[i].y;
			}
			this.storePositions();
		}

		cancelLayout() {
			if (!this._layoutJob) return;
			clearTimeout(this._layoutJob.timer);
			this._layoutJob = null;
			this.progress.hidden = true;
		}

		/** A large synchronous simulation blocks the Zotero window. Yield
		 * between short batches, with a matching cooling schedule for each size. */
		settle(sim, points) {
			const job = { remaining: points.length > 800 ? 56 : 100 };
			this._layoutJob = job;
			this.progress.textContent = "Arranging papers…";
			this.progress.hidden = false;
			sim.alphaDecay(1 - Math.pow(sim.alphaMin(), 1 / job.remaining));
			const step = () => {
				if (this._layoutJob !== job) return;
				const deadline = performance.now() + 8;
				if (job.remaining) {
					do {
						sim.tick();
						job.remaining--;
					} while (job.remaining && performance.now() < deadline);
				}
				if (job.remaining || this.pressed) {
					job.timer = setTimeout(step, job.remaining ? 0 : 50);
					return;
				}
				this.cancelLayout();
				this.commitPositions(points);
				if (!this.viewport.moved) {
					this._k = null;
					this.fit(false);
				}
				else {
					this.draw();
					if (this.app.selected.size === 1) this.centre(this.app.selected.values().next().value);
				}
				this.thinSoon();
			};
			job.timer = setTimeout(step, 0);
		}

		/** Place new papers around their existing neighbours without moving the saved layout. */
		placeNewPapers(missing) {
			const adjacent = new Map(missing.map(node => [node, []]));
			for (const { source, target } of this.links) {
				if (!adjacent.has(source)) adjacent.get(target)?.push(source);
				if (!adjacent.has(target)) adjacent.get(source)?.push(target);
			}
			const unlinked = [];
			const arrivals = new Map();
			for (const [index, node] of missing.entries()) {
				const neighbours = adjacent.get(node);
				if (!neighbours.length) {
					unlinked.push(node);
					continue;
				}
				const count = (arrivals.get(neighbours[0]) || 0) + 1;
				arrivals.set(neighbours[0], count);
				const radius = 70 * Math.max(1, Math.sqrt(count / 6));
				const angle = (index + 1) * 2.4;
				node.x = d3.mean(neighbours, other => other.x) + Math.cos(angle) * radius;
				node.y = d3.mean(neighbours, other => other.y) + Math.sin(angle) * radius;
			}
			if (!unlinked.length) return;
			const placed = this.nodes.filter(node => Number.isFinite(node.x));
			const centre = d3.mean(placed, node => node.x) || 0;
			const top = (d3.max(placed, node => node.y) || 0) + 90;
			// A single addition stays near the network. A bulk import gets
			// its own block below it without disturbing hand-placed papers.
			if (unlinked.length === 1) {
				const angle = missing.length * 2.4;
				unlinked[0].x = centre + Math.cos(angle) * 70;
				unlinked[0].y = top + Math.sin(angle) * 70;
				return;
			}
			const columns = Math.ceil(Math.sqrt(unlinked.length));
			unlinked.forEach((node, index) => {
				node.x = centre + (index % columns - (columns - 1) / 2) * 125;
				node.y = top + Math.floor(index / columns) * 85;
			});
		}

		/** Compute the geometry once. On zoom only the SVG coordinates need updating. */
		layoutStructured() {
			const { width, height } = this.stage.getBoundingClientRect();
			this.structure = CGGraphLayouts.arrange(this.layoutName, {
				nodes: this.nodes, links: this.links, groups: this.app.groups,
				anchor: this.app.state.graph.anchor, aspect: width / height
			});
			if (!this.structure) return;
			this.layouts++;
			const { circles, arcs, headings } = this.structure;
			if (circles) {
				for (const circle of circles) {
					const { name, colour } = circle.group;
					const color = colour ? `var(${colour})` : "var(--fill-secondary)";
					circle.outline = el("ellipse", { fill: color, "fill-opacity": 0.07, stroke: color, "stroke-opacity": 0.18 }, this.guides);
					circle.title = el("text", { "text-anchor": "middle" }, this.guides);
					circle.title.textContent = short(name, 22).toUpperCase();
				}
			}
			else if (arcs) {
				for (const arc of arcs) {
					const color = arc.group.colour ? `var(${arc.group.colour})` : "var(--fill-secondary)";
					arc.path = el("path", { fill: color, "fill-opacity": 0.85 }, this.guides);
					el("title", {}, arc.path).textContent = arc.group.name;
				}
			}
			else if (headings) {
				for (const radius of [32, 44]) {
					el("circle", { r: radius, fill: "none", stroke: "var(--accent-blue)", "stroke-opacity": 0.22 }, this.guides);
				}
				for (const heading of headings) {
					heading.label = el("text", { y: 24 - this.viewport.t.y, "text-anchor": "middle" }, this.guides);
					heading.label.textContent = heading.title.toUpperCase();
				}
			}
		}

		drawGuides(zoom) {
			const { circles, arcs, radius, headings } = this.structure;
			if (circles) {
				const scale = Math.min(1, zoom / 0.75);
				for (const { outline, title, x, y, radius } of circles) {
					const ry = Math.max(54 * scale, radius * zoom * 0.95 + 39 * scale);
					outline.setAttribute("cx", x * zoom);
					outline.setAttribute("cy", y * zoom);
					outline.setAttribute("rx", Math.max(65 * scale, radius * zoom + 48 * scale));
					outline.setAttribute("ry", ry);
					title.setAttribute("x", x * zoom);
					title.setAttribute("y", y * zoom - ry - 8);
					title.setAttribute("opacity", zoom * 290 >= title.textContent.length * 8 ? 1 : 0);
				}
			}
			else if (arcs) {
				const sector = d3.arc().innerRadius(radius * zoom + 10).outerRadius(radius * zoom + 14);
				for (const arc of arcs) arc.path.setAttribute("d", sector(arc));
			}
			else if (headings) {
				for (const { label, x } of headings) {
					label.setAttribute("x", x * zoom);
					label.setAttribute("opacity", zoom >= 0.48 ? 1 : 0);
				}
			}
		}

		relayout() {
			if (this.layoutName !== "force") return;
			this.cancelLayout();
			this.layoutGraph({ fresh: true });
			this.draw();
			this.fit(true);
			this.thinSoon();
		}

		storePositions() {
			const saved = this.app.state.graph.positions;
			for (const n of this.nodes) if (Number.isFinite(n.x)) saved[n.key] = [Math.round(n.x), Math.round(n.y)];
			this.app.save();
		}

		layoutTimeline() {
			this.layouts++;
			if (this.panel) return this.panel.layout();
			const width = this.stage.getBoundingClientRect().width;
			const layout = window.CGTimelineLayout.arrange(this.nodes, this.app.groups, width);
			this.box = layout.box;
			this.drawTimelineLanes(layout.lanes, layout.box.x1);
			this.drawTimelineAxis(layout);
		}

		drawTimelineLanes(lanes, width) {
			this.gLanes.replaceChildren();
			const headings = lanes.map(({ group, top, height }) => {
				const lane = el("g", { class: "lane" }, this.gLanes);
				const colour = group.colour ? `var(${group.colour})` : "var(--tag-gray)";
				lane.style.setProperty("--lane-color", colour);
				el("rect", { x: 8, y: top, width: width - 16, height, rx: 9 }, lane);
				el("rect", { class: "stripe", x: 10, y: top + 8, width: 3, height: height - 16, rx: 1.5 }, lane);
				const heading = el("rect", { class: "heading", x: 15, y: top + 3, height: 22, rx: 11 }, lane);
				el("circle", { cx: 22, cy: top + 14, r: 5 }, lane);
				const text = el("text", { x: 34, y: top + 18 }, lane);
				text.textContent = short(group.name, Math.floor((width - 64) / 12));
				return { heading, text };
			});

			// Measure together to avoid a forced layout after each lane.
			const widths = headings.map(({ text }) => text.getComputedTextLength() + 30);
			headings.forEach(({ heading }, i) => heading.setAttribute("width", Math.min(width - 30, widths[i])));
		}

		drawTimelineAxis({ axisBottom, undatedTop, centers, gaps }) {
			this.gAxis.replaceChildren();
			for (const [year, x] of centers) {
				el("line", { x1: x, x2: x, y1: 30, y2: axisBottom }, this.gAxis);
				el("text", { x, y: 22, "text-anchor": "middle" }, this.gAxis).textContent = year;
			}
			for (const gap of gaps) {
				const label = el("text", { class: "gap", x: gap.x, y: 22, "text-anchor": "middle" }, this.gAxis);
				label.textContent = "⋯";
				const unit = gap.years === 1 ? "year" : "years";
				el("title", {}, label).textContent = `${gap.years} ${unit} without a paper are left out here`;
			}
			if (undatedTop != null) el("text", { x: 18, y: undatedTop + 24 }, this.gAxis).textContent = "No year";
		}

		// ---------------------------------------------------------------- drawing
		draw() {
			this.cancelZoom();
			if (this.density) return this.density.draw();
			if (this.panel) return this.panel.draw();
			const zoom = this.scaled ? 1 : this.viewport.t.k;
			// A split pane can fit a collection at only 13%. Keep neighbouring
			// dots distinct there without shrinking the text or the landmarks.
			const normalScale = this.scaled ? 1 : window.CGGraphDetail.dotScale(zoom, .32);
			const dotScale = Math.min(normalScale, zoom * (this.structure?.maxDotScalePerZoom ?? Infinity));
			const timeline = this.mode === "timeline";
			const wheel = this.structure?.spokes;
			if (this.structure) this.drawGuides(zoom);
			this._k = zoom;
			this._z = dotScale;
			for (const n of this.nodes) {
				n._g.setAttribute("transform", `translate(${n.x * zoom},${n.y * zoom}) scale(${dotScale})`);
				if (timeline) n._g._label.setAttribute("transform", `translate(${n._r + 7},4)`);
				else if (wheel) this.labels.placeWheelLabel(n, wheel.get(n).angle, dotScale);
				else this.labels.placeLabel(n, n._where || "below", dotScale, this.app.selected.has(n.id));
			}
			for (const l of this.links) {
				if (wheel) {
					l._p.style.setProperty("--bundle-colour", l.source.c);
					l._p.setAttribute("d", CGGraphLayouts.wheelPath(this.structure, l, zoom, dotScale));
					continue;
				}
				this.drawLink(l, zoom, dotScale);
			}
		}

		drawLink(link, k, z) {
			const s = link.source, t = link.target;
			const x0 = s.x * k, y0 = s.y * k, x1 = t.x * k, y1 = t.y * k;
			const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
			const start = s._r * z + 1, end = t._r * z + (link.kind === "citation" ? 4 : 1);
			// If two dots touch, trimming past both centres reverses the arrow.
			if (len <= start + end) {
				link._p.setAttribute("d", "");
				return;
			}
			const ux = dx / len, uy = dy / len;
			const bend = Math.min(22, len * 0.14) * (link.kind === "citation" ? 1 : -1);
			const sx = x0 + ux * start, sy = y0 + uy * start, tx = x1 - ux * end, ty = y1 - uy * end;
			link._p.setAttribute("d", `M${sx},${sy} Q${(sx + tx) / 2 - uy * bend},${(sy + ty) / 2 + ux * bend} ${tx},${ty}`);
		}

		transformWorld(t, scale) {
			this.world.setAttribute("transform", `translate(${t.x},${t.y}) scale(${scale})`);
			// Pathway column headings remain at the top while the papers move underneath.
			if (this.structure?.headings) {
				for (const { label } of this.structure.headings) label.setAttribute("y", (24 - t.y) / scale);
			}
		}

		cancelZoom() {
			if (this._zoom == null) return;
			clearTimeout(this._zoom);
			this._zoom = null;
			this.transformWorld(this.viewport.t, 1);
		}

		transformed(t) {
			if (this.density) return this.density.transform(t);
			const zoom = !this.scaled && this.nodes && t.k !== this._k;
			const ratio = this._k ? t.k / this._k : 1;
			// During a dense pinch, update a single SVG transform. Once the
			// gesture pauses, restore constant-sized dots, labels and strokes.
			const dense = this.nodes.length >= 300 || this.links.length > 1000;
			const defer = zoom && this._k != null && dense && ratio > 0.66 && ratio < 1.5;
			this.transformWorld(t, this.scaled ? t.k : defer ? ratio : 1);
			this.app.setZoom(t.k);
			if (defer) {
				clearTimeout(this._zoom);
				this._zoom = setTimeout(() => this.draw(), 65);
			}
			else if (zoom) this.draw();
			this.app.hideTip();
			// Reveal returning labels as the camera moves, at most once per
			// frame. Dense graphs keep the cheaper transform-only gesture.
			if (!dense && this.layoutName === "force" && this.labelsReady && this._labelFrame == null) {
				this._labelFrame = requestAnimationFrame(() => {
					this._labelFrame = null;
					if (this.labelsReady) this.thin(true);
				});
			}
			this.thinSoon();
			this.rememberSoon();
		}

		thinSoon() {
			clearTimeout(this._thin);
			this._thin = setTimeout(() => this.thin(), this.layoutName === "force" ? 115 : 90);
		}

		// Priority depends on the active selection and hover, but label geometry
		// needs only the screen bounds and the current set of visible dots.
		thin(moving = false) {
			if (this.mode !== "graph" || !this.nodes || this.density) return;
			// In a tab opened in the background every label would count as
			// clipped. resized() asks again once the graph has a size.
			const bounds = this.svg.getBoundingClientRect();
			if (bounds.width < 5 || bounds.height < 5) return;
			if (this._zoom != null) this.draw();
			const order = this.nodes.filter(paper => !paper._g._dim);
			for (const paper of order) paper._rank = this.rank(paper);
			order.sort((a, b) => b._rank - a._rank);

			const screen = { ...this.viewport.t, width: bounds.width, height: bounds.height, scale: this._z || 1 };
			if (this.structure?.headings) screen.overhang = 3;
			const focus = { selected: this.app.selected, hover: this.hover };
			if (this.structure?.spokes) this.labels.arrangeWheel(order, this.structure, screen, focus);
			else {
				focus.stableSides = this.layoutName === "force" && this.labelsReady;
				focus.moving = moving;
				focus.animateMoves = focus.stableSides && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
				this.labels.arrange(order, this.nodes, screen, focus);
				this.labelsReady = true;
			}
		}

		rank(paper) {
			const selected = this.app.selected.has(paper.id) ? 1e6 : 0;
			const hovered = paper === this.hover ? 5e5 : 0;
			const nearby = this.near.has(paper.id) ? 1e5 : 0;
			return selected + hovered + nearby + paper._importance;
		}

		// ---------------------------------------------------------------- selection, search, hover
		selection(animate = false) {
			if (!this.nodes) return;
			const focus = new Set([...this.app.selected].filter(id => this.incident.has(id)));
			if (!focus.size && this.hover) focus.add(this.hover.id);

			const near = new Set(focus);
			const focusLinks = new Set();
			for (const id of focus) {
				for (const link of this.incident.get(id)) {
					focusLinks.add(link);
					near.add(link.s);
					near.add(link.t);
				}
			}

			// Moving focus only changes the old and new neighbourhoods.
			// Entering or leaving a search still requires a full pass.
			let nodes = this.nodes, links = this.links;
			if (focus.size && this.focusLinks) {
				nodes = Array.from(new Set([...this.near, ...near]), id => this.app.byID.get(id));
				links = new Set([...this.focusLinks, ...focusLinks]);
			}
			this.focus = focus;
			this.near = near;
			this.focusLinks = focus.size ? focusLinks : null;
			if (this.density) return this.density.draw(animate);
			if (this.panel) return this.panel.highlight(nodes);
			this.highlightPapers(nodes, focus.size > 0);
			this.highlightLinks(links, focus);
			this.thinSoon();
		}

		highlightPapers(papers, hasFocus) {
			const { query, selected } = this.app;
			for (const paper of papers) {
				const group = paper._g;
				const chosen = selected.has(paper.id);
				let dim = false;
				if (hasFocus) dim = !this.near.has(paper.id);
				else if (query) dim = !this.app.matches(paper, query);
				else if (this.group) dim = paper.g !== this.group;

				const match = !!query && !hasFocus && !dim;
				if (group._dim === dim && group._selected === chosen && group._match === match) continue;
				if (chosen) group.classList.remove("nolabel");
				group.classList.toggle("dim", dim);
				group.classList.toggle("selected", chosen);
				group.classList.toggle("match", match);
				group._dim = dim;
				group._selected = chosen;
				group._match = match;
			}
		}

		highlightLinks(links, focus) {
			for (const link of links) {
				let emphasis = "";
				if (focus.size) {
					if (focus.has(link.t)) emphasis = link.kind === "citation" ? "in" : "lit";
					else if (focus.has(link.s)) emphasis = link.kind === "citation" ? "out" : "lit";
					else emphasis = "dim";
				}
				else if (link.source._g?._dim || link.target._g?._dim) emphasis = "dim";
				if (link._p._emphasis !== emphasis) {
					link._p.setAttribute("class", `link ${link.kind} ${emphasis}`.trim());
					link._p._emphasis = emphasis;
				}
			}
		}

		highlightGroup(key) {
			this.group = key;
			this.selection();
		}

		// ---------------------------------------------------------------- view
		bounds() {
			if (this.mode === "timeline" && this.box) return this.box;
			if (this.structure?.arcs) {
				const r = this.structure.radius;
				return { x0: -r, x1: r, y0: -r, y1: r };
			}
			const nodes = this.nodes;
			if (!nodes.length) return { x0: -200, y0: -150, x1: 200, y1: 150 };
			return { x0: d3.min(nodes, n => n.x), x1: d3.max(nodes, n => n.x), y0: d3.min(nodes, n => n.y), y1: d3.max(nodes, n => n.y) };
		}

		/** How Zoom to Fit frames the papers. Landmarks measures its level of detail against the same scale. */
		fitOptions() {
			const r = this.svg.getBoundingClientRect();
			const size = Math.min(r.width, r.height);
			const titles = this.app.state.labels === "title";
			let padding = this.app.settings?.embedded
				? Math.max(28, Math.min(74, size * 0.15))
				: Math.max(64, Math.min(100, size * 0.13));
			if (this.structure?.arcs) padding = Math.min(titles ? 180 : 145, size * 0.26);
			else if (this.structure && titles) padding = Math.min(128, size * 0.22);
			else if (this.structure) padding = Math.min(padding, size * 0.26);
			return { maxZoom: 1.6, padding };
		}

		fit(animate) {
			// The library Timeline keeps its rows and labels at Zotero's size.
			if (this.panel) return;
			if (this.scaled) {
				// Show every lane if the labels stay legible at that size. A longer
				// Timeline starts at the top at full size, so that its years can be read.
				const r = this.svg.getBoundingClientRect(), b = this.bounds();
				const whole = (r.height - TIMELINE_MARGIN) / (b.y1 - b.y0);
				const k = Math.min(1, whole >= TIMELINE_LEGIBLE ? whole : 1, r.width / (b.x1 - b.x0));
				const t = { x: (r.width - k * (b.x1 - b.x0)) / 2, y: 0, k };
				this.viewport.moved = false;
				if (animate) this.viewport.animate(t);
				else this.viewport.set(t);
				return;
			}
			this.viewport.fit(this.bounds(), { animate, ...this.fitOptions() });
		}

		zoom(factor) {
			if (!this.panel) this.viewport.zoomBy(factor);
		}

		/** A selection made in Zotero's list comes into view once it rests. The Timeline of the
		 * library scrolls to it. The graph moves to a paper it does not show, at the same zoom. */
		revealSoon(id) {
			if (this.panel) return this.panel.revealSoon(id);
			clearTimeout(this._reveal);
			this._deferredReveal = null;
			this._reveal = setTimeout(() => this.reveal(id), REVEAL_REST);
		}

		// A paper near the edge is in view. Only one outside the drawing moves it,
		// so that a fitted graph stays fitted while rows are selected.
		reveal(id) {
			if (!this.app.selected.has(id)) return;
			// A Canvas card can select a paper while the graph has no size.
			// Centring in that rectangle would move its dot to the top left.
			const { width, height } = this.svg.getBoundingClientRect();
			if (!width || !height) {
				this._deferredReveal = id;
				return;
			}
			const n = this.app.byID.get(id);
			if (!n || !Number.isFinite(n.x) || !this.nodes.includes(n)) return;
			const dot = { x0: n.x - REVEAL_DOT, x1: n.x + REVEAL_DOT, y0: n.y - REVEAL_DOT, y1: n.y + REVEAL_DOT };
			if (!this.viewport.shows(dot, 0)) this.viewport.centre(n.x, n.y, { minZoom: this.scaled ? 0.6 : 0 });
		}

		centre(id) {
			if (this.panel) return this.panel.reveal(id);
			const n = this.app.byID.get(id);
			if (!n || !Number.isFinite(n.x) || !this.nodes.includes(n)) return;
			if (!this.viewport.shows({ x0: n.x - 20, x1: n.x + 20, y0: n.y - 20, y1: n.y + 20 }, 60)) this.viewport.centre(n.x, n.y, { minZoom: this.scaled ? 0.6 : 0 });
		}

		resized() {
			if (this.panel) return this.panel.resized();
			const { width, height } = this.svg.getBoundingClientRect();
			if (!width || !height) return;
			if (["timeline", "neighborhoods", "pathways"].includes(this.layoutName) && !this.viewport.moved) this.layout();
			else if (!this.viewport.moved) this.fit(false);
			else if (this.density) this.density.transform(this.viewport.t);
			if (this._deferredReveal) {
				const id = this._deferredReveal;
				this._deferredReveal = null;
				this.reveal(id);
			}
			this.thinSoon();
		}

		/** Arrow keys walk from paper to paper: to the nearest one in that direction. */
		key(event) {
			if (this.panel) return this.panel.key(event);
			if (event.key === "Escape" && this.showingLookup) {
				this.dismissLookup();
				return true;
			}
			const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
			if (!dir || event.metaKey || event.ctrlKey || event.altKey || !this.nodes.length) return false;
			if (document.activeElement !== this.svg && document.activeElement !== document.body) return false;
			const cur = this.app.byID.get([...this.app.selected].pop());
			let next = null;
			if (!cur || !this.nodes.includes(cur)) {
				next = this.nodes.slice().sort((a, b) => b.local - a.local)[0];
			}
			else {
				let best = Infinity;
				for (const n of this.nodes) {
					if (n === cur) continue;
					const dx = n.x - cur.x, dy = n.y - cur.y;
					const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
					if (along <= 0 || across > along * 2.5) continue;
					const score = along + across * 2;
					if (score < best) {
						best = score;
						next = n;
					}
				}
			}
			if (next) this.app.select([next.id], { centre: true, add: event.shiftKey });
			return true;
		}

		/** Where an item is on the screen: for a menu opened from the keyboard. */
		anchor(id) {
			if (this.density) return this.density.anchor(id);
			const n = this.app.byID.get(id);
			if (!n || !n._g || !n._g.isConnected) return null;
			const r = n._g._body.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + Math.min(r.height, 20) };
		}
	}

	window.CGGraphView = GraphView;
})();
