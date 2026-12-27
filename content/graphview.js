/* Graph and Timeline draw papers as dots and relations as lines.
 *
 * The graph keeps a manual arrangement across sessions. Structured layouts
 * use temporary coordinates, as does the timeline with its year columns.
 */

/* global d3, CGViewport, CGGraphLayouts */

(function () {
	"use strict";

	const NS = "http://www.w3.org/2000/svg";
	const ICON_SIZE = 13;
	// Leave room for the label's outline even at fractional Timeline zoom.
	const ICON_SPACE = ICON_SIZE + 5;
	const short = (text, limit) => {
		if (!text || text.length <= limit) return text || "";
		return text.slice(0, limit).replace(/\s+\S*$|[\uD800-\uDBFF]$/, "") + "…";
	};
	// Reserve a full em for CJK glyphs without measuring thousands of nodes.
	const textWidth = text => text.length * (/[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff01-\uff60]/.test(text) ? 12 : 6.7);
	// A corrupt position should not drag an otherwise valid layout off the screen.
	const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 1e7;
	const el = (name, attrs = {}, parent = null) => {
		const element = document.createElementNS(NS, name);
		for (const [attribute, value] of Object.entries(attrs)) element.setAttribute(attribute, value);
		if (parent) parent.appendChild(element);
		return element;
	};

	/** Track occupied screen space in small cells, so placing each label only
	 * needs to test the dots and labels in its immediate vicinity. */
	class LabelGrid {
		cells = new Map();

		visit(box, callback) {
			// A damaged saved coordinate must never start an unbounded grid scan.
			if (Math.max(Math.abs(box.x0), Math.abs(box.y0), Math.abs(box.x1), Math.abs(box.y1)) > Number.MAX_SAFE_INTEGER) return false;
			const size = 72;
			for (let x = Math.floor(box.x0 / size); x <= Math.floor(box.x1 / size); x++) {
				for (let y = Math.floor(box.y0 / size); y <= Math.floor(box.y1 / size); y++) {
					const key = `${x},${y}`;
					if (callback(this.cells.get(key), key)) return true;
				}
			}
			return false;
		}

		add(box) {
			this.visit(box, (cell, key) => {
				if (cell) cell.push(box);
				else this.cells.set(key, [box]);
			});
		}

		overlaps(box) {
			return this.visit(box, cell => cell?.some(other =>
				box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0
			));
		}
	}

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
			this.stage = stage;
			this.svg = el("svg", { class: `graph ${mode}`, tabindex: "0", role: "application", "aria-label": mode === "timeline" ? "Timeline of the papers" : "Graph of the papers" }, stage);
			const defs = el("defs", {}, this.svg);
			this.iconDefs = el("g", {}, defs);
			this.icons = new Map();
			this.metrics = document.createElement("canvas").getContext("2d");
			const marker = el("marker", { id: "arrow", viewBox: "0 -4 8 8", refX: "7.2", refY: "0", markerWidth: "7", markerHeight: "7", orient: "auto", markerUnits: "userSpaceOnUse" }, defs);
			// In Graph, zoom changes spacing while dots, labels and lines keep their size.
			// Timeline scales the entire drawing.
			this.scaled = mode === "timeline";
			el("path", { d: "M0,-3.2L8,0L0,3.2Z", fill: "context-stroke" }, marker);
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
			this.viewport = new CGViewport(this.svg, t => this.transformed(t), { isBackground: e => !e.target.closest(".node") });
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
			this.viewport.destroy();
			clearTimeout(this._remember);
			clearTimeout(this._thin);
			clearTimeout(this._tip);
			this.cancelZoom();
			// Paper and link objects live as long as the tab. Do not retain a
			// detached SVG (including all its handlers) through a hidden group.
			for (const n of this.nodes) n._g = null;
			for (const l of this.links) l._p = null;
			this.world = this.gNodes = this.gLinks = this.gAxis = this.gLanes = this.guides = null;
			this.svg = this.viewport = this.structure = this.hover = this.pressed = null;
			this.icons = this.iconDefs = this.metrics = null;
			this.nodes = this.links = null;
			this.incident = this.focusLinks = this.near = null;
		}

		get layoutName() {
			return this.mode === "timeline" ? "timeline" : this.app.state.graph.layout || "force";
		}

		/** Force and timeline keep their original state keys for existing libraries. */
		camera() {
			const state = this.app.state[this.mode];
			if (this.mode === "timeline" || this.layoutName === "force") return [state, "transform"];
			return [state.transforms ??= {}, this.layoutName];
		}

		remember() {
			if (!this.viewport) return;
			const [store, key] = this.camera();
			const t = this.viewport.t;
			store[key] = this.viewport.moved ? [Math.round(t.x), Math.round(t.y), t.k] : null;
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
			this.style(); // restore any text shortened to fit around the wheel
			this.layout({ first: true });
			this.selection();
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
			// one <g> per paper
			const have = new Map([...this.gNodes.children].map(g => [g.dataset.item, g]));
			for (const n of this.nodes) {
				let g = have.get(n.id);
				if (g) {
					have.delete(n.id);
				}
				else {
					g = this.createNode(n);
				}
				n._g = g;
			}
			for (const g of have.values()) g.remove();
			// one <path> per relation
			this.gLinks.replaceChildren();
			this.incident = new Map(this.nodes.map(node => [node.id, []]));
			this.focusLinks = null;
			for (const l of this.links) {
				this.incident.get(l.s).push(l);
				this.incident.get(l.t).push(l);
				l._p = el("path", { class: `link ${l.kind}` }, this.gLinks);
				l._p._emphasis = "";
				if (l.kind === "citation") l._p.setAttribute("marker-end", "url(#arrow)");
			}
			if (this.pressed && !this.nodes.includes(this.pressed)) this.pressed = null;
			if (this.hover && !this.nodes.includes(this.hover)) this.setHover(null);
			this.style();
			const empty = !this.nodes.length;
			const noData = !empty && !app.state.lookupDismissed && !this.links.length
				&& app.nodes.every(n => !n.resolved && !n.notFound);
			this.showNotice(empty ? "none" : noData ? "nodata" : null);
			if (keepLayout && !this._layoutJob && this.layoutName !== "pathways" && this.nodes.every(n => coordinate(n.x) && coordinate(n.y))) {
				this.draw();
			}
			else {
				this.layout({ first });
			}
			this.selection();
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

		bind(g, n) {
			let press = null;
			g.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				if (this._zoom != null) this.draw();
				press = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y, dragged: false };
				this.pressed = n;
				g.setPointerCapture(e.pointerId);
			});
			g.addEventListener("pointermove", (e) => {
				if (!press) return;
				const dx = e.clientX - press.x, dy = e.clientY - press.y;
				if (!press.dragged && Math.hypot(dx, dy) < 4) return;
				press.dragged = true;
				this.app.hideTip();
				if (this.layoutName !== "force") return;
				this.cancelLayout();
				n.x = press.nx + dx / this.viewport.t.k;
				n.y = press.ny + dy / this.viewport.t.k;
				n.moved = true;
				const k = this.viewport.t.k;
				g.setAttribute("transform", `translate(${n.x * k},${n.y * k}) scale(${this._z})`);
				for (const link of this.incident.get(n.id)) this.drawLink(link, k, this._z);
			});
			g.addEventListener("pointerup", (e) => {
				if (!press) return;
				const { dragged } = press;
				press = null;
				this.pressed = null;
				if (dragged) {
					if (this.layoutName === "force") this.storePositions();
					this.thinSoon();
				}
				else {
					this.app.select([n.id], { add: e.shiftKey || e.metaKey || e.ctrlKey });
					this.svg.focus({ preventScroll: true });
				}
			});
			const cancelPress = () => {
				if (press?.dragged && this.layoutName === "force" && this.nodes) this.storePositions();
				press = null;
				if (this.pressed === n) this.pressed = null;
			};
			g.addEventListener("lostpointercapture", cancelPress);
			g.addEventListener("pointercancel", cancelPress);
			g.addEventListener("dblclick", () => this.app.command("open", n.id));
			g.addEventListener("contextmenu", e => this.app.paperMenu(e, n.id));
			g.addEventListener("pointerenter", (e) => {
				this.setHover(n);
				clearTimeout(this._tip);
				const x = e.clientX, y = e.clientY;
				this._tip = setTimeout(() => { if (this.hover === n && !press) this.app.showTip(n, x, y); }, 450);
			});
			g.addEventListener("pointerleave", () => this.setHover(null));
		}

		setHover(n) {
			if (this.hover === n) return;
			this.hover = n;
			clearTimeout(this._tip);
			this.app.hideTip();
			this.selection();
		}

		showNotice(kind) {
			const app = this.app;
			this.notice.hidden = !kind;
			this.showingLookup = kind === "nodata";
			if (kind === "none") {
				this.notice.innerHTML = `<h2>No Items</h2><p>${app.hidden.size ? "Every group is hidden. Click a group in the sidebar to show it again." : "This collection has no items yet."}</p>`;
			}
			else if (kind === "nodata") {
				const count = app.nodes.length === 1 ? "this item" : `all ${app.nodes.length} items`;
				this.notice.innerHTML = `<h2>Look up citation links?</h2>
					<p>To find links for ${count}, Citation Graph sends titles and DOIs to OpenAlex and, if enabled, Semantic Scholar.</p>
					<p>You can browse your papers now and look up citations later from the toolbar.</p>
					<div class="notice-actions">
						<button class="btn" id="skip-lookup">Continue Without Lookup</button>
						<button class="btn primary" id="start-lookup">Look Up Citations</button>
					</div>`;
				this.notice.querySelector("#skip-lookup").onclick = () => this.dismissLookup();
				this.notice.querySelector("#start-lookup").onclick = () => app.command("lookup");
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
			return Math.min(24, radius);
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

		// Position the icon and the first line together. The optional second
		// line keeps its own text anchor and can be wider than the first.
		placeIcon(node, where, width = node._labelWidth) {
			const label = node._g._label;
			if (!label._icon) return;
			const x = where === "left" ? -width : where === "right" ? 0 : -width / 2;
			if (label._iconX === x) return;
			label._iconX = x;
			label._icon.setAttribute("x", x);
			label.children[0].setAttribute("x", x + ICON_SPACE);
		}

		style() {
			// Measure offscreen to avoid forcing an SVG layout for each paper.
			const font = this.scaled ? "500 12px" : this.layoutName === "wheel" ? "550 11px" : "550 12px";
			this.metrics.font = font + " " + getComputedStyle(this.svg).fontFamily;
			const labelFont = this.metrics.font;
			for (const n of this.nodes) {
				const g = n._g, r = this.radius(n);
				n._r = r;
				n._importance = n.local * 100 + Math.log10(1 + Math.max(0, n.cited || 0));
				g.style.setProperty("--c", n.c);
				g.classList.toggle("unresolved", !n.resolved);
				g._body.setAttribute("r", r);
				g._selection.setAttribute("r", r + 4.2);
				const text = this.labelOf(n);
				if (text !== n._label || n._labelFont !== labelFont) {
					n._label = text;
					n._labelFont = labelFont;
					n._textWidth = Math.ceil(this.metrics.measureText(text).width);
				}
				n._wheelWidth = undefined;
				n._labelWidth = n._textWidth + (n.type ? ICON_SPACE : 0);
				const lab = g._label;
				this.labelIcon(lab, n.type);
				if (this.scaled) this.placeIcon(n, "right");
				if (lab.children[0].textContent !== text) lab.children[0].textContent = text;
				n._subtitle = this.mode === "graph" && this.app.state.labels !== "title" ? short(n.title, 44) : "";
				if (lab.children[1].textContent !== n._subtitle) lab.children[1].textContent = n._subtitle;
			}
		}

		restyle() {
			this.style();
			if (this.mode === "timeline") this.layout();           // sizes and labels decide the rows
			else this.draw();
			this.selection();
		}

		// ---------------------------------------------------------------- layout
		layout({ first = false } = {}) {
			this.cancelLayout();
			this.cancelZoom();
			this.viewport.stop();
			this._k = null;
			this.svg.setAttribute("data-layout", this.layoutName);
			this.structure = null;
			this.guides.replaceChildren();
			if (this.mode === "timeline") this.layoutTimeline();
			else if (this.layoutName === "force") this.layoutGraph();
			else this.layoutStructured();
			this.viewport.min = 0.08;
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
			this.gLanes.replaceChildren();
			this.gAxis.replaceChildren();
			const missing = [];
			for (const n of this.nodes) {
				if (fresh) {
					missing.push(n);
					continue;
				}
				const p = saved[n.key];
				if (Array.isArray(p) && coordinate(p[0]) && coordinate(p[1])) [n.x, n.y] = p;
				else {
					// These coordinates might belong to the timeline or another layout.
					n.x = n.y = undefined;
					missing.push(n);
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

		drawGuides(k) {
			const { circles, arcs, radius, headings } = this.structure;
			if (circles) {
				const scale = Math.min(1, k / 0.75);
				for (const { outline, title, x, y, radius } of circles) {
					const ry = Math.max(54 * scale, radius * k * 0.95 + 39 * scale);
					outline.setAttribute("cx", x * k);
					outline.setAttribute("cy", y * k);
					outline.setAttribute("rx", Math.max(65 * scale, radius * k + 48 * scale));
					outline.setAttribute("ry", ry);
					title.setAttribute("x", x * k);
					title.setAttribute("y", y * k - ry - 8);
					title.setAttribute("opacity", k * 290 >= title.textContent.length * 8 ? 1 : 0);
				}
			}
			else if (arcs) {
				const sector = d3.arc().innerRadius(radius * k + 10).outerRadius(radius * k + 14);
				for (const arc of arcs) arc.path.setAttribute("d", sector(arc));
			}
			else if (headings) {
				for (const { label, x } of headings) {
					label.setAttribute("x", x * k);
					label.setAttribute("opacity", k >= 0.48 ? 1 : 0);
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

		/**
		 * Timeline: one column per year that has a paper, as wide as the window allows; a run of years
		 * without a paper is left out and marked. One lane per group, its name above its first row;
		 * within a lane the papers are packed into rows so that no label covers another.
		 */
		layoutTimeline() {
			this.layouts++;
			const app = this.app, nodes = this.nodes;
			const dated = new Map(), undated = [];
			for (const node of nodes) {
				if (node.year) {
					if (!dated.has(node.g)) dated.set(node.g, []);
					dated.get(node.g).push(node);
				}
				else undated.push(node);
			}
			const years = [...new Set(nodes.map(n => n.year).filter(Boolean))].sort((a, b) => a - b);
			const W = Math.max(480, this.stage.getBoundingClientRect().width || 900);
			const left = 34, right = 100, gapW = 18;
			const gapCount = years.filter((y, i) => i > 0 && y - years[i - 1] > 1).length;
			const colW = Math.max(38, (W - left - right - gapCount * gapW) / Math.max(1, years.length));
			const xOf = new Map(), gaps = [];
			let x = left + colW / 2;
			years.forEach((y, i) => {
				if (i > 0 && y - years[i - 1] > 1) {
					gaps.push({ x: x - colW / 2 + gapW / 2, years: y - years[i - 1] - 1 });
					x += gapW;
				}
				xOf.set(y, x);
				x += colW;
			});
			let total = Math.max(W, x - colW / 2 + right);
			const width = n => n._labelWidth + 2 * n._r + 16;
			const lanes = [];
			let top = 38;
			for (const g of app.groups) {
				const ps = dated.get(g.key);
				if (!ps) continue;
				ps.sort((a, b) => a.year - b.year || b.local - a.local || a.label.localeCompare(b.label));
				const rowEnd = [];
				let year = null, row = 0, rh = 26;
				for (const n of ps) {
					const x0 = xOf.get(n.year) - n._r - 2, x1 = x0 + width(n);
					// Same-year papers must use different rows. Continue the
					// search instead of scanning the occupied rows from the top.
					if (n.year !== year) row = 0;
					year = n.year;
					while (row < rowEnd.length && rowEnd[row] > x0) row++;
					rowEnd[row] = x1;
					n._row = row++;
					rh = Math.max(rh, 2 * n._r + 4);
					total = Math.max(total, x1 + 16);
				}
				const h = 30 + rowEnd.length * rh + 8;
				for (const n of ps) {
					n.x = xOf.get(n.year);
					n.y = top + 30 + rh * n._row + rh / 2;
				}
				lanes.push({ g, top, h });
				top += h + 4;
			}
			const undatedTop = top;
			if (undated.length) {
				const cell = undated.reduce((w, n) => Math.max(w, width(n)), 150);
				const rh = undated.reduce((h, n) => Math.max(h, n._r * 2 + 4), 26);
				const perRow = Math.max(1, Math.floor((total - left) / cell));
				undated.forEach((n, i) => {
					n.x = left + n._r + (i % perRow) * cell;
					n.y = top + 32 + rh / 2 + Math.floor(i / perRow) * rh;
				});
				top += 32 + Math.ceil(undated.length / perRow) * rh;
			}
			this.box = { x0: 0, y0: 0, x1: total, y1: top + 6 };
			this.gLanes.replaceChildren();
			const headings = lanes.map(({ g, top: t, h }) => {
				const lane = el("g", { class: "lane" }, this.gLanes);
				lane.style.setProperty("--lane-color", g.colour ? `var(${g.colour})` : "var(--tag-gray)");
				el("rect", { x: 8, y: t, width: total - 16, height: h, rx: 9 }, lane);
				el("rect", { class: "stripe", x: 10, y: t + 8, width: 3, height: h - 16, rx: 1.5 }, lane);
				const heading = el("rect", { class: "heading", x: 15, y: t + 3, height: 22, rx: 11 }, lane);
				const dot = el("circle", { cx: 22, cy: t + 14, r: 5 }, lane);
				if (g.colour) dot.style.setProperty("--c", `var(${g.colour})`);
				const text = el("text", { x: 34, y: t + 18 }, lane);
				text.textContent = short(g.name, Math.floor((total - 64) / 12));
				return { heading, text };
			});
			// Measure together to avoid a forced layout after each lane.
			const widths = headings.map(({ text }) => text.getComputedTextLength() + 30);
			headings.forEach(({ heading }, i) => heading.setAttribute("width", Math.min(total - 30, widths[i])));
			this.gAxis.replaceChildren();
			for (const y of years) {
				const cx = xOf.get(y);
				el("line", { x1: cx, x2: cx, y1: 30, y2: lanes.length ? lanes[lanes.length - 1].top + lanes[lanes.length - 1].h : 60 }, this.gAxis);
				const t = el("text", { x: cx, y: 22, "text-anchor": "middle" }, this.gAxis);
				t.textContent = colW < 34 ? `’${String(y).slice(2)}` : y;
			}
			for (const gap of gaps) {
				const t = el("text", { class: "gap", x: gap.x, y: 22, "text-anchor": "middle" }, this.gAxis);
				t.textContent = "⋯";
				el("title", {}, t).textContent = `${gap.years} ${gap.years === 1 ? "year" : "years"} without a paper are left out here`;
			}
			if (undated.length) {
				const t = el("text", { x: 18, y: undatedTop + 24 }, this.gAxis);
				t.textContent = "No year";
			}
		}

		// ---------------------------------------------------------------- drawing
		draw() {
			this.cancelZoom();
			const k = this.scaled ? 1 : this.viewport.t.k;
			// Zoomed far out there is not enough room for full-size dots: they shrink to half, the labels do not
			const z = this.scaled ? 1 : Math.min(1, Math.max(0.5, k / 0.55));
			const tl = this.mode === "timeline";
			const wheel = this.structure?.spokes;
			if (this.structure) this.drawGuides(k);
			this._k = k;
			this._z = z;
			for (const n of this.nodes) {
				n._g.setAttribute("transform", `translate(${n.x * k},${n.y * k}) scale(${z})`);
				if (tl) n._g._label.setAttribute("transform", `translate(${n._r + 7},4)`);
				else if (wheel) this.placeWheelLabel(n, wheel.get(n).angle, z);
				else this.placeLabel(n, n._where || "below");
			}
			for (const l of this.links) {
				if (wheel) {
					l._p.style.setProperty("--bundle-colour", l.source.c);
					l._p.setAttribute("d", CGGraphLayouts.wheelPath(this.structure, l, k, z));
					continue;
				}
				this.drawLink(l, k, z);
			}
		}

		drawLink(l, k, z) {
			const s = l.source, t = l.target;
			const x0 = s.x * k, y0 = s.y * k, x1 = t.x * k, y1 = t.y * k;
			const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
			const start = s._r * z + 1, end = t._r * z + (l.kind === "citation" ? 4 : 1);
			// If two dots touch, trimming past both centres reverses the arrow.
			if (len <= start + end) {
				l._p.setAttribute("d", "");
				return;
			}
			const ux = dx / len, uy = dy / len;
			const bend = Math.min(22, len * 0.14) * (l.kind === "citation" ? 1 : -1);
			const sx = x0 + ux * start, sy = y0 + uy * start, tx = x1 - ux * end, ty = y1 - uy * end;
			l._p.setAttribute("d", `M${sx},${sy} Q${(sx + tx) / 2 - uy * bend},${(sy + ty) / 2 + ux * bend} ${tx},${ty}`);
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
			const zoom = !this.scaled && this.nodes && t.k !== this._k;
			const ratio = this._k ? t.k / this._k : 1;
			// During a dense pinch, update a single SVG transform. Once the
			// gesture pauses, restore constant-sized dots, labels and strokes.
			const defer = zoom && this._k != null && (this.nodes.length >= 300 || this.links.length > 1000)
				&& ratio > 0.66 && ratio < 1.5;
			this.transformWorld(t, this.scaled ? t.k : defer ? ratio : 1);
			this.app.setZoom(t.k);
			if (defer) {
				clearTimeout(this._zoom);
				this._zoom = setTimeout(() => this.draw(), 65);
			}
			else if (zoom) this.draw();
			this.app.hideTip();
			this.thinSoon();
			clearTimeout(this._remember);
			this._remember = setTimeout(() => {
				this.remember();
				this.app.save();
			}, 400);
		}

		thinSoon() {
			clearTimeout(this._thin);
			this._thin = setTimeout(() => this.thin(), 90);
		}

		/**
		 * Graph: labels have a fixed size on screen, so when zoomed out not all of them fit. A label goes
		 * under its dot, or above, right or left of it if that place is taken; it never covers another
		 * label or a dot. The selection, its neighbours and the most cited papers choose first.
		 */
		thin() {
			if (this.mode !== "graph" || !this.nodes) return;
			if (this._zoom != null) this.draw();
			const { x, y, k } = this.viewport.t, z = this._z || 1;
			const app = this.app;
			const order = this.nodes.filter(n => !n._g._dim);
			for (const n of order) n._rank = this.rank(n);
			order.sort((a, b) => b._rank - a._rank);
			const { width, height } = this.svg.getBoundingClientRect();
			if (this.structure?.spokes) {
				this.thinWheel(order, width, height);
				return;
			}
			const taken = new LabelGrid();
			for (const n of this.nodes) {
				const cx = n.x * k + x, cy = n.y * k + y, r = n._r * z + 1;
				if (cx + r < 0 || cx - r > width || cy + r < 0 || cy - r > height) continue;
				taken.add({ x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r });
			}
			const fits = box => box.x0 >= 3 && box.x1 <= width - 3 && box.y0 >= 3 && box.y1 <= height - 3;
			const free = ([, box]) => fits(box) && !taken.overlaps(box);
			const positions = (cx, cy, r, w, h) => [
				["below", { x0: cx - w / 2, x1: cx + w / 2, y0: cy + r + 2, y1: cy + r + 2 + h }],
				["above", { x0: cx - w / 2, x1: cx + w / 2, y0: cy - r - 3 - h, y1: cy - r - 3 }],
				["right", { x0: cx + r + 4, x1: cx + r + 4 + w, y0: cy - 8, y1: cy - 8 + h }],
				["left", { x0: cx - r - 4 - w, x1: cx - r - 4, y0: cy - 8, y1: cy - 8 + h }]
			];
			for (const n of order) {
				const selected = app.selected.has(n.id);
				const cx = n.x * k + x, cy = n.y * k + y, r = n._r * z;
				let place;
				if (selected && n._subtitle) {
					const width = Math.max(n._labelWidth, textWidth(n._subtitle) * 0.9) + 4;
					place = positions(cx, cy, r, width, 29).find(free);
					// Prefer a readable author and year over a title obscured by dots.
					const line = n._g._label.children[1];
					const title = place ? n._subtitle : "";
					if (line.textContent !== title) line.textContent = title;
				}
				if (!place) {
					const places = positions(cx, cy, r, n._labelWidth + 4, 15);
					place = places.find(free);
					if (!place && (selected || n === this.hover)) place = places.find(([, box]) => fits(box)) || places[0];
				}
				n._g.classList.toggle("nolabel", !place);
				if (!place) continue;
				taken.add(place[1]);
				this.placeLabel(n, place[0]);
			}
		}

		/** Radial labels point away from the wheel, but always read left to right. */
		placeWheelLabel(node, angle, z) {
			const label = node._g._label;
			const reverse = angle > Math.PI;
			const degrees = angle * 180 / Math.PI - 90 + (reverse ? 180 : 0);
			const distance = (node._r + 20 / z) * (reverse ? -1 : 1);
			this.placeIcon(node, reverse ? "left" : "right", node._wheelWidth);
			label.setAttribute("class", reverse ? "lab left" : "lab right");
			label.setAttribute("transform", `rotate(${degrees}) translate(${distance},${4 / z}) scale(${1 / z})`);
		}

		// A fixed character budget clips wide glyphs. Only measure shortened
		// candidates for spokes whose full label would cross the window edge.
		wheelText(text, room, width) {
			if (width <= room) return text;
			let low = 0, high = text.length - 1;
			while (low < high) {
				const mid = Math.ceil((low + high) / 2);
				if (this.metrics.measureText(short(text, mid)).width <= room) low = mid;
				else high = mid - 1;
			}
			return short(text, low);
		}

		/** Check only adjacent angular slots. The available arc grows outwards,
		 * so labels that fit at their inner ends also fit at the outer ends. */
		thinWheel(order, width, height) {
			const { x, y, k } = this.viewport.t;
			const { spokes, radius } = this.structure;
			const turn = Math.PI * 2;
			const minAngle = 15 / (radius * k + 20);
			const count = Math.max(1, Math.floor(turn / minAngle));
			const taken = new Map();
			for (const node of order) {
				const angle = spokes.get(node).angle;
				const slot = Math.floor(angle / turn * count);
				let show = true;
				if (node !== this.hover && !this.app.selected.has(node.id)) {
					for (let i = slot - 1; i <= slot + 1; i++) {
						const other = taken.get((i + count) % count);
						if (other === undefined) continue;
						const gap = Math.abs(angle - other);
						if (Math.min(gap, turn - gap) < minAngle) show = false;
					}
				}
				// Find the distance along this spoke from the dot to the screen edge.
				const dx = Math.sin(angle), dy = -Math.cos(angle);
				const edgeX = dx ? (dx > 0 ? width - x : -x) / dx : Infinity;
				const edgeY = dy ? (dy > 0 ? height - y : -y) / dy : Infinity;
				const room = Math.min(edgeX, edgeY) - radius * k - node._r * this._z - 28;
				const space = node.type ? ICON_SPACE : 0;
				show = show && room >= space + 12;
				node._g.classList.toggle("nolabel", !show);
				if (!show) continue;
				taken.set(slot, angle);
				const [main, sub] = node._g._label.children;
				const title = this.wheelText(node._label, room - space, node._textWidth);
				if (main.textContent !== title) main.textContent = title;
				if (node._subtitle && this.app.selected.has(node.id)) {
					const subtitle = this.wheelText(node._subtitle, room, this.metrics.measureText(node._subtitle).width);
					if (sub.textContent !== subtitle) sub.textContent = subtitle;
				}
				node._wheelWidth = title === node._label ? node._labelWidth
					: Math.ceil(this.metrics.measureText(title).width) + space;
				this.placeIcon(node, angle > Math.PI ? "left" : "right", node._wheelWidth);
			}
		}

		/** Puts the label of a paper under, above, right or left of its dot. */
		placeLabel(n, where) {
			const lab = n._g._label, z = this._z || 1, r = n._r;
			n._where = where;
			this.placeIcon(n, where);
			lab.setAttribute("class", `lab ${where}`);
			const lines = lab.children[1].textContent && this.app.selected.has(n.id) ? 2 : 1;
			const at = {
				below: [0, r + 4 + 11 / z],
				above: [0, -r - (lines === 2 ? 20 : 7) / z],
				right: [r + 5 / z, 4 / z],
				left: [-r - 5 / z, 4 / z]
			}[where];
			lab.setAttribute("transform", `translate(${at[0]},${at[1]}) scale(${1 / z})`);
		}

		rank(n) {
			return (this.app.selected.has(n.id) ? 1e6 : 0) + (n === this.hover ? 5e5 : 0) + (this.near.has(n.id) ? 1e5 : 0) + n._importance;
		}

		// ---------------------------------------------------------------- selection, search, hover
		selection() {
			if (!this.nodes) return;
			const app = this.app, sel = app.selected, q = app.query;
			const focus = new Set([...sel].filter(id => this.incident.has(id)));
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
			// While moving between papers, only their two neighbourhoods can
			// change. Switching to or from a search needs a complete pass.
			let nodes = this.nodes, links = this.links;
			if (focus.size && this.focusLinks) {
				nodes = Array.from(new Set([...this.near, ...near]), id => app.byID.get(id));
				links = new Set([...this.focusLinks, ...focusLinks]);
			}
			this.near = near;
			this.focusLinks = focus.size ? focusLinks : null;
			for (const n of nodes) {
				const dim = focus.size ? !near.has(n.id) : q ? !app.matches(n, q) : this.group ? n.g !== this.group : false;
				const g = n._g, selected = sel.has(n.id), match = !!q && !focus.size && !dim;
				if (g._dim === dim && g._selected === selected && g._match === match) continue;
				if (selected) g.classList.remove("nolabel");
				g.classList.toggle("dim", dim);
				g.classList.toggle("selected", selected);
				g.classList.toggle("match", match);
				g._dim = dim;
				g._selected = selected;
				g._match = match;
			}
			for (const l of links) {
				let emphasis = "";
				if (focus.size) {
					if (focus.has(l.t)) emphasis = l.kind === "citation" ? "in" : "lit";
					else if (focus.has(l.s)) emphasis = l.kind === "citation" ? "out" : "lit";
					else emphasis = "dim";
				}
				else if (l.source._g._dim || l.target._g._dim) emphasis = "dim";
				if (l._p._emphasis !== emphasis) {
					l._p.setAttribute("class", `link ${l.kind} ${emphasis}`.trim());
					l._p._emphasis = emphasis;
				}
			}
			this.thinSoon();
		}

		highlightGroup(key) {
			this.group = key;
			this.selection();
		}

		// ---------------------------------------------------------------- view
		bounds(nodes = this.nodes) {
			if (this.mode === "timeline" && this.box && nodes === this.nodes) return this.box;
			if (this.structure?.arcs && nodes === this.nodes) {
				const r = this.structure.radius;
				return { x0: -r, x1: r, y0: -r, y1: r };
			}
			if (!nodes.length) return { x0: -200, y0: -150, x1: 200, y1: 150 };
			return { x0: d3.min(nodes, n => n.x), x1: d3.max(nodes, n => n.x), y0: d3.min(nodes, n => n.y), y1: d3.max(nodes, n => n.y) };
		}

		fit(animate) {
			if (this.scaled) {
				// The timeline is laid out for the width of the window: shown at full size from its top
				const r = this.svg.getBoundingClientRect(), b = this.bounds();
				const k = Math.min(1, r.width / (b.x1 - b.x0));
				const t = { x: (r.width - k * (b.x1 - b.x0)) / 2, y: 0, k };
				this.viewport.moved = false;
				if (animate) this.viewport.animate(t);
				else this.viewport.set(t);
				return;
			}
			const r = this.svg.getBoundingClientRect();
			const size = Math.min(r.width, r.height);
			const titles = this.app.state.labels === "title";
			let padding = Math.max(64, Math.min(100, size * 0.13));
			if (this.structure?.arcs) padding = Math.min(titles ? 180 : 145, size * 0.26);
			else if (this.structure && titles) padding = Math.min(128, size * 0.22);
			else if (this.structure) padding = Math.min(padding, size * 0.26);
			this.viewport.fit(this.bounds(), { animate, maxZoom: 1.6, padding });
		}

		zoom(factor) {
			this.viewport.zoomBy(factor);
		}

		centre(id) {
			const n = this.app.byID.get(id);
			if (!n || !Number.isFinite(n.x) || !this.nodes.includes(n)) return;
			if (!this.viewport.shows({ x0: n.x - 20, x1: n.x + 20, y0: n.y - 20, y1: n.y + 20 }, 60)) this.viewport.centre(n.x, n.y, { minZoom: this.scaled ? 0.6 : 0 });
		}

		resized() {
			if (["timeline", "neighborhoods", "pathways"].includes(this.layoutName) && !this.viewport.moved) this.layout();
			else if (!this.viewport.moved) this.fit(false);
			this.thinSoon();
		}

		/** Arrow keys walk from paper to paper: to the nearest one in that direction. */
		key(e) {
			if (e.key === "Escape" && this.showingLookup) {
				this.dismissLookup();
				return true;
			}
			const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
			if (!dir || e.metaKey || e.ctrlKey || e.altKey || !this.nodes.length) return false;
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
			if (next) this.app.select([next.id], { centre: true, add: e.shiftKey });
			return true;
		}

		/** Where an item is on the screen: for a menu opened from the keyboard. */
		anchor(id) {
			const n = this.app.byID.get(id);
			if (!n || !n._g || !n._g.isConnected) return null;
			const r = n._g.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + Math.min(r.height, 20) };
		}
	}

	window.CGGraphView = GraphView;
})();
