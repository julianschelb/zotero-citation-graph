/* Citation Graph — the graph and the timeline: every paper a dot, every relation a line.
 *
 * Graph: a force layout computed once and then left alone — a paper stays where it is (or where
 * it was dragged to) across sessions. Timeline: one column per year, one lane per group, laid out
 * so that no two labels overlap; the years between two columns that are not adjacent are marked.
 */

/* global d3, CGViewport */

(function () {
	"use strict";

	const NS = "http://www.w3.org/2000/svg";
	const short = (text, limit) => (text.length <= limit ? text : text.slice(0, limit).replace(/\s+\S*$/, "") + "…");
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
			this.stage = stage;
			this.svg = el("svg", { class: `graph ${mode}`, tabindex: "0", role: "application", "aria-label": mode === "timeline" ? "Timeline of the papers" : "Graph of the papers" }, stage);
			const defs = el("defs", {}, this.svg);
			const marker = el("marker", { id: "arrow", viewBox: "0 -4 8 8", refX: "7.2", refY: "0", markerWidth: "7", markerHeight: "7", orient: "auto", markerUnits: "userSpaceOnUse" }, defs);
			// Graph: zooming moves the papers apart, it does not enlarge them — dots, labels and lines keep
			// their size on screen. Timeline: a drawing with fixed proportions that is scaled as a whole.
			this.scaled = mode === "timeline";
			el("path", { d: "M0,-3.2L8,0L0,3.2Z", fill: "context-stroke" }, marker);
			this.world = el("g", { class: "world" }, this.svg);
			this.gLanes = el("g", { class: "lanes" }, this.world);
			this.gAxis = el("g", { class: "axis" }, this.world);
			this.gLinks = el("g", {}, this.world);
			this.gNodes = el("g", {}, this.world);
			this.notice = document.createElement("div");
			this.notice.className = "notice";
			this.notice.hidden = true;
			stage.appendChild(this.notice);
			this.viewport = new CGViewport(this.svg, t => this.transformed(t), { isBackground: e => !e.target.closest(".node") });
			this.svg.addEventListener("click", (e) => {
				if (e.target.closest(".node") || this.viewport.panned) return;
				if (this.app.selected.size) this.app.select([]);
			});
			this.svg.addEventListener("pointerleave", () => this.setHover(null));
			this.setData({ first: true });
		}

		unmount() {
			this.remember();
			if (this.viewport) this.viewport.destroy();
			clearTimeout(this._remember);
			clearTimeout(this._thin);
			clearTimeout(this._tip);
		}

		remember() {
			const s = this.app.state;
			if (!this.viewport) return;
			const t = this.viewport.t;
			s[this.mode].transform = this.viewport.moved ? [Math.round(t.x), Math.round(t.y), Math.round(t.k * 1000) / 1000] : null;
		}

		// ---------------------------------------------------------------- data
		/**
		 * @param {Object} [options] - first: just mounted; keepLayout: only the lines changed, no paper moves
		 */
		setData({ first = false, keepLayout = false } = {}) {
			const app = this.app;
			this.nodes = app.visibleNodes();
			this.links = app.visibleLinks();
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
			for (const l of this.links) {
				l._p = el("path", { class: `link ${l.kind}` }, this.gLinks);
				if (l.kind === "citation") l._p.setAttribute("marker-end", "url(#arrow)");
			}
			this.style();
			const empty = !this.nodes.length;
			const noData = !empty && !this.links.length && app.nodes.every(n => !n.resolved && !n.notFound);
			this.showNotice(empty ? "none" : noData ? "nodata" : null);
			if (keepLayout && this.nodes.every(n => Number.isFinite(n.x))) {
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
			el("circle", { class: "ring" }, group);
			el("circle", { class: "body" }, group);
			el("circle", { class: "sel" }, group);
			const label = el("g", { class: "lab" }, group);
			el("text", { class: "main" }, label);
			el("text", { class: "sub", y: "13" }, label);
			this.bind(group, node);
			return group;
		}

		bind(g, n) {
			let press = null;
			g.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				press = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y, dragged: false };
				g.setPointerCapture(e.pointerId);
			});
			g.addEventListener("pointermove", (e) => {
				if (!press) return;
				const dx = e.clientX - press.x, dy = e.clientY - press.y;
				if (!press.dragged && Math.hypot(dx, dy) < 4) return;
				press.dragged = true;
				this.app.hideTip();
				if (this.mode !== "graph") return;                 // the timeline has a place for everything
				n.x = press.nx + dx / this.viewport.t.k;
				n.y = press.ny + dy / this.viewport.t.k;
				n.moved = true;
				this.draw();
			});
			g.addEventListener("pointerup", (e) => {
				if (!press) return;
				const { dragged } = press;
				press = null;
				if (dragged) {
					if (this.mode === "graph") this.storePositions();
					this.thinSoon();
				}
				else {
					this.app.select([n.id], { add: e.shiftKey || e.metaKey || e.ctrlKey });
					this.svg.focus({ preventScroll: true });
				}
			});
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
			if (kind === "none") {
				this.notice.innerHTML = `<h2>No Items</h2><p>${app.hidden.size ? "Every group is hidden. Click a group in the sidebar to show it again." : "This collection has no items yet."}</p>`;
			}
			else if (kind === "nodata") {
				this.notice.innerHTML = `<h2>Which of These Build on Which?</h2><p>To draw that, the reference lists of these ${app.nodes.length} items have to be looked up once. Their titles are sent to two open catalogues of scholarly works (OpenAlex and Semantic Scholar); nothing in your library is changed.</p><p>Books and older works are often not in these catalogues. They stay in the view, and you can link them by hand.</p><button class="btn primary">Look Up Citations</button>`;
				this.notice.querySelector("button").onclick = () => app.command("lookup");
			}
		}

		// ---------------------------------------------------------------- look
		radius(n) {
			return this.app.state.sizeBy === "local" ? 5 + 2.6 * Math.sqrt(n.local) : 4.5 + 2.8 * Math.log10(1 + (n.cited || 0));
		}

		labelOf(n) {
			if (this.mode === "timeline") return this.app.state.labels === "title" ? short(n.title, 26) : n.first_author || short(n.title, 16);   // the year is the column
			return this.app.state.labels === "title" ? short(n.title, 30) : n.label;
		}

		style() {
			// Status is shown where there is room for a word (the list, the cards of the desk) and by
			// "Colour: Status"; a second colour code around every dot would only blur the first one
			const rings = false;
			for (const n of this.nodes) {
				const g = n._g, r = this.radius(n);
				n._r = r;
				g.style.setProperty("--c", n.c);
				if (rings && n.s) g.style.setProperty("--s", n.s);
				else g.style.removeProperty("--s");
				g.classList.toggle("unresolved", !n.resolved);
				g.children[0].setAttribute("r", r + 3.6);
				g.children[1].setAttribute("r", r);
				g.children[2].setAttribute("r", r + (rings && n.s ? 7.2 : 4.2));
				const text = this.labelOf(n);
				n._label = text;
				const lab = g.children[3];
				lab.children[0].textContent = text;
				lab.children[1].textContent = this.mode === "graph" && this.app.state.labels !== "title" ? short(n.title, 44) : "";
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
			if (this.mode === "timeline") this.layoutTimeline();
			else this.layoutGraph();
			this.draw();
			const saved = this.app.state[this.mode].transform;
			if (first && saved) {
				this.viewport.set({ x: saved[0], y: saved[1], k: saved[2] });
				this.viewport.moved = true;
			}
			else if (first || !this.viewport.moved) {
				this.fit(false);
			}
			this.thinSoon();
		}

		/** Graph: saved positions are kept; papers that are new are put next to what they are linked to;
		 *  only a view without positions (or "Tidy Up") is laid out from scratch. */
		layoutGraph({ fresh = false } = {}) {
			const saved = this.app.state.graph.positions;
			this.gLanes.replaceChildren();
			this.gAxis.replaceChildren();
			let missing = [];
			for (const n of this.nodes) {
				const p = saved[n.key];
				if (!fresh && p) [n.x, n.y] = p;
				else if (fresh || !Number.isFinite(n.x)) missing.push(n);
			}
			if (!missing.length) return;
			if (!fresh && missing.length <= this.nodes.length * 0.3) {
				// A few new papers: next to their neighbours, the rest untouched
				this.placeNewPapers(missing);
				this.storePositions();
				return;
			}
			this.layouts++;
			const strength = { citation: 0.35, manual: 0.4, coupling: 0.12, coauthor: 0.08, related: 0.2 };
			for (const n of this.nodes) {
				n.fx = null;
				n.fy = null;
				if (fresh) {
					n.x = undefined;
					n.y = undefined;
				}
			}
			const sim = d3.forceSimulation(this.nodes)
				.force("link", d3.forceLink(this.links.map(l => ({ source: l.source, target: l.target, kind: l.kind }))).distance(l => 70 + l.source._r + l.target._r).strength(l => strength[l.kind] || 0.2))
				.force("charge", d3.forceManyBody().strength(-420).distanceMax(520))
				.force("collide", d3.forceCollide().radius(n => n._r + 30).strength(0.9).iterations(2))
				.force("x", d3.forceX(0).strength(0.07))
				.force("y", d3.forceY(0).strength(0.09))
				.stop();
			sim.tick(Math.min(320, 120 + this.nodes.length));
			this.storePositions();
		}

		/** Place new papers around their existing neighbours without moving the saved layout. */
		placeNewPapers(missing) {
			for (const [index, node] of missing.entries()) {
				const neighbours = this.links
					.filter(link => link.source === node || link.target === node)
					.map(link => (link.source === node ? link.target : link.source))
					.filter(other => Number.isFinite(other.x) && !missing.includes(other));
				const centreX = neighbours.length
					? d3.mean(neighbours, other => other.x)
					: d3.mean(this.nodes.filter(other => Number.isFinite(other.x)), other => other.x) || 0;
				const centreY = neighbours.length
					? d3.mean(neighbours, other => other.y)
					: (d3.max(this.nodes.filter(other => Number.isFinite(other.y)), other => other.y) || 0) + 90;
				const angle = (index + 1) * 2.4;
				node.x = centreX + Math.cos(angle) * 70;
				node.y = centreY + Math.sin(angle) * 70;
			}
		}

		relayout() {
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
			const groups = app.groups.filter(g => !app.hidden.has(g.key) && nodes.some(n => n.g === g.key));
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
			const total = Math.max(W, x - colW / 2 + right);
			const width = n => 6.6 * n._label.length + 2 * n._r + 16;
			const lanes = [];
			let top = 38;
			for (const g of groups) {
				const ps = nodes.filter(n => n.g === g.key && n.year).sort((a, b) => a.year - b.year || b.local - a.local || a.label.localeCompare(b.label));
				const rowEnd = [];
				for (const n of ps) {
					const x0 = xOf.get(n.year) - n._r - 2, x1 = x0 + width(n);
					let row = rowEnd.findIndex(end => end <= x0);
					if (row < 0) {
						row = rowEnd.length;
						rowEnd.push(-Infinity);
					}
					rowEnd[row] = x1;
					n._row = row;
				}
				const rh = 26, h = 30 + Math.max(1, rowEnd.length) * rh + 8;
				for (const n of ps) {
					n.x = xOf.get(n.year);
					n.y = top + 30 + rh * n._row + rh / 2;
				}
				lanes.push({ g, top, h });
				top += h + 4;
			}
			const undated = nodes.filter(n => !n.year);
			if (undated.length) {
				const perRow = Math.max(1, Math.floor((total - left - right) / 150));
				undated.forEach((n, i) => {
					n.x = left + 10 + (i % perRow) * 150;
					n.y = top + 44 + Math.floor(i / perRow) * 26;
				});
			}
			const undatedTop = top;
			if (undated.length) top += 44 + Math.ceil(undated.length / Math.max(1, Math.floor((total - left - right) / 150))) * 26;
			this.box = { x0: 0, y0: 0, x1: total, y1: top + 6 };
			this.gLanes.replaceChildren();
			lanes.forEach(({ g, top: t, h }) => {
				const lane = el("g", { class: "lane" }, this.gLanes);
				el("rect", { x: 8, y: t, width: total - 16, height: h, rx: 6 }, lane);
				const dot = el("circle", { cx: 22, cy: t + 14, r: 5 }, lane);
				if (g.colour) dot.style.setProperty("--c", `var(${g.colour})`);
				const text = el("text", { x: 34, y: t + 18 }, lane);
				text.textContent = g.name;
			});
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
			const k = this.scaled ? 1 : this.viewport.t.k;
			// Zoomed far out there is not enough room for full-size dots: they shrink to half, the labels do not
			const z = this.scaled ? 1 : Math.min(1, Math.max(0.5, k / 0.55));
			const tl = this.mode === "timeline";
			this._z = z;
			for (const n of this.nodes) {
				n._g.setAttribute("transform", `translate(${n.x * k},${n.y * k}) scale(${z})`);
				if (tl) n._g.children[3].setAttribute("transform", `translate(${n._r + 7},4)`);
				else this.placeLabel(n, n._where || "below");
			}
			for (const l of this.links) {
				const s = l.source, t = l.target;
				const x0 = s.x * k, y0 = s.y * k, x1 = t.x * k, y1 = t.y * k;
				const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
				const ux = dx / len, uy = dy / len;
				const bend = Math.min(22, len * 0.14) * (l.kind === "citation" ? 1 : -1);
				const end = t._r * z + (l.kind === "citation" ? 4 : 1);
				const sx = x0 + ux * (s._r * z + 1), sy = y0 + uy * (s._r * z + 1), tx = x1 - ux * end, ty = y1 - uy * end;
				l._p.setAttribute("d", `M${sx},${sy} Q${(sx + tx) / 2 - uy * bend},${(sy + ty) / 2 + ux * bend} ${tx},${ty}`);
			}
		}

		transformed(t) {
			this.world.setAttribute("transform", this.scaled ? `translate(${t.x},${t.y}) scale(${t.k})` : `translate(${t.x},${t.y})`);
			this.app.setZoom(t.k);
			if (!this.scaled && this.nodes && t.k !== this._k) this.draw();
			this._k = t.k;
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
			const { x, y, k } = this.viewport.t, z = this._z || 1;
			const app = this.app;
			const near = new Set();
			for (const id of app.selected) for (const m of app.neighbours(id)) near.add(m);
			const order = this.nodes.slice().sort((a, b) => this.rank(b, near) - this.rank(a, near));
			const taken = this.nodes.map((n) => {
				const cx = n.x * k + x, cy = n.y * k + y, r = n._r * z + 1;
				return { x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r, n };
			});
			const hits = (box, self) => taken.some(b => b.n !== self && box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0);
			for (const n of order) {
				const w = 6.7 * n._label.length + 4, h = app.selected.has(n.id) ? 29 : 15;
				const cx = n.x * k + x, cy = n.y * k + y, r = n._r * z;
				const places = [
					["below", { x0: cx - w / 2, x1: cx + w / 2, y0: cy + r + 2, y1: cy + r + 2 + h }],
					["above", { x0: cx - w / 2, x1: cx + w / 2, y0: cy - r - 3 - h, y1: cy - r - 3 }],
					["right", { x0: cx + r + 4, x1: cx + r + 4 + w, y0: cy - h / 2, y1: cy + h / 2 }],
					["left", { x0: cx - r - 4 - w, x1: cx - r - 4, y0: cy - h / 2, y1: cy + h / 2 }]
				];
				const forced = app.selected.has(n.id) || n === this.hover;
				let place = places.find(([, box]) => !hits(box, n));
				if (!place && forced) place = places[0];
				n._g.classList.toggle("nolabel", !place);
				if (!place) continue;
				taken.push(Object.assign({ n: null }, place[1]));
				this.placeLabel(n, place[0]);
			}
		}

		/** Puts the label of a paper under, above, right or left of its dot. */
		placeLabel(n, where) {
			const lab = n._g.children[3], z = this._z || 1, r = n._r;
			n._where = where;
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

		rank(n, near) {
			return (this.app.selected.has(n.id) ? 1e6 : 0) + (n === this.hover ? 5e5 : 0) + (near.has(n.id) ? 1e5 : 0) + n.local * 100 + Math.log10(1 + (n.cited || 0));
		}

		// ---------------------------------------------------------------- selection, search, hover
		selection() {
			if (!this.nodes) return;
			const app = this.app, sel = app.selected, q = app.query;
			const focus = new Set(sel);
			if (!sel.size && this.hover) focus.add(this.hover.id);
			const near = new Set(focus);
			for (const l of this.links) {
				if (focus.has(l.s)) near.add(l.t);
				if (focus.has(l.t)) near.add(l.s);
			}
			for (const n of this.nodes) {
				const dim = focus.size ? !near.has(n.id) : q ? !app.matches(n, q) : this.group ? n.g !== this.group : false;
				n._g.classList.toggle("dim", dim);
				n._g.classList.toggle("selected", sel.has(n.id));
				n._g.classList.toggle("match", !!q && !focus.size && app.matches(n, q));
			}
			for (const l of this.links) {
				const cl = l._p.classList;
				const touches = focus.has(l.s) || focus.has(l.t);
				cl.toggle("in", l.kind === "citation" && focus.has(l.t));
				cl.toggle("out", l.kind === "citation" && focus.has(l.s) && !focus.has(l.t));
				cl.toggle("lit", l.kind !== "citation" && touches);
				cl.toggle("dim", focus.size ? !touches : q ? !(app.matches(l.source, q) && app.matches(l.target, q)) : this.group ? !(l.source.g === this.group && l.target.g === this.group) : false);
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
			this.viewport.fit(this.bounds(), { animate, maxZoom: 1.6, padding: Math.max(64, Math.min(100, Math.min(r.width, r.height) * 0.13)) });   // room for the labels at the rim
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
			if (this.mode === "timeline" && !this.viewport.moved) this.layout();   // the columns are as wide as the window allows
			else if (!this.viewport.moved) this.fit(false);
			this.thinSoon();
		}

		/** Arrow keys walk from paper to paper: to the nearest one in that direction. */
		key(e) {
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
