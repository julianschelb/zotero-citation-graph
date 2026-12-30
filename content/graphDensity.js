/* Progressive detail within GraphView. The graph still owns the simulation,
 * zoom, selection, paper labels, Zotero actions and sidebar. Only allocate
 * SVG controls for marks the current camera can resolve. */
(function () {
	"use strict";

	// Up to SMALL papers always use the ordinary renderer, also when the
	// sidebar narrows the graph. More than CROWDED never do.
	const SMALL = 100, CROWDED = 300;

	// Denser networks need more room per paper.
	function threshold(width, height, density) {
		const perPaper = 3000 + Math.min(6, density) * 750;
		return Math.round(Math.max(SMALL, Math.min(CROWDED, width * height / perPaper)));
	}

	class GraphDensity {
		static large(view) {
			const count = view.nodes.length;
			if (count <= SMALL) return false;
			const { width, height } = view.svg.getBoundingClientRect();
			// A tab opened in the background has no size yet. A graph that may
			// fit keeps the renderer it has instead of the one for no space at all.
			if (width < 5 || height < 5) return count > CROWDED || !!view.density;
			return count > threshold(width, height, view.links.length / count);
		}

		constructor(view) {
			this.view = view;
			this.camera = new window.CGLandmarkMotion(this);
			this.elements = new Map();
			this.readout = document.createElement("div");
			this.readout.className = "detail-readout";
			view.stage.append(this.readout);
			view.svg.setAttribute("data-detail", "landmarks");
			view.gNodes.replaceChildren();
			view.gLinks.replaceChildren();
		}

		resetLayers() {
			this.camera.reset();
			this.view.gLinks.replaceChildren();
			this.view.gLanes.replaceChildren();
			this.view.guides.replaceChildren();
			this.current = this.home = null;
			this.clearPoints();
		}

		destroy() {
			this.resetLayers();
			this.readout.remove();
			this.view.svg.removeAttribute("data-detail");
		}

		prepare() {
			const view = this.view;
			view.incident = new Map(view.nodes.map(node => [node.id, []]));
			for (const link of view.links) {
				view.incident.get(link.s).push(link);
				view.incident.get(link.t).push(link);
			}
			for (const node of view.nodes) {
				node._r = view.radius(node);
				node._importance = window.CGGraphDetail.labelPriority(node);
			}
			this.model = {
				ranked: view.nodes.slice().sort((a, b) => b._importance - a._importance),
				links: view.links, incident: view.incident
			};
			this.resetLayers();
			view.focusLinks = null;
		}

		clearPoints() {
			for (const { element, point } of this.elements.values()) {
				point.paper._g = null;
				element.remove();
			}
			this.elements.clear();
		}

		transform(camera) {
			const view = this.view;
			view.app.setZoom(camera.k);
			view.app.hideTip();
			clearTimeout(view._remember);
			view._remember = setTimeout(() => {
				view.remember();
				view.app.save();
			}, 400);
			this.camera.move(camera);
		}

		geometry() {
			const view = this.view;
			const { width, height } = view.svg.getBoundingClientRect();
			const { x, y, k } = view.viewport.t;
			const box = this.home ||= view.bounds();
			const inset = 2 * view.fitPadding(Math.min(width, height));
			const fit = Math.max(view.viewport.min, Math.min(1.6, (width - inset) / Math.max(1, box.x1 - box.x0),
				(height - inset) / Math.max(1, box.y1 - box.y0)));
			return { width, height, box, fit, x, y, k, ratio: k / fit };
		}

		draw(settle = false) {
			const view = this.view;
			if (!this.model || !Number.isFinite(view.nodes[0]?.x)) return;
			if (!this.home) this.drawBackdrop();
			const frame = this.geometry();
			if (frame.width < 5 || frame.height < 5) return;
			view._k = frame.k;
			view._z = 1;
			view.world.setAttribute("transform", "translate(0 0)");
			this.pinPapers();
			this.current = window.CGGraphDetail.landmarks(this.model, frame);
			this.camera.render(this.current, frame, settle);
			this.describe(this.current);
		}

		// Give explicit selections precedence over hover and search results.
		// A dragged paper must stay attached to its original SVG element.
		pinPapers() {
			const view = this.view;
			const { selected, query } = view.app;
			const pinned = [...selected].map(id => view.app.byID.get(id)).filter(n => n && view.incident.has(n.id));
			if (!pinned.length && view.hover) pinned.push(view.hover);
			// A selected paper in a hidden group is no focus, as in GraphView.selection().
			this.model.focused = pinned.length > 0;
			if (!pinned.length && query) {
				for (const n of this.model.ranked) {
					if (view.app.matches(n, query)) pinned.push(n);
					if (pinned.length === 8) break;
				}
			}
			if (view.pressed && !pinned.includes(view.pressed)) pinned.push(view.pressed);
			this.model.pinned = pinned;
		}

		describe({ points }) {
			const parts = [];
			const count = points.length;
			if (count) parts.push(count + (count === 1 ? " landmark" : " landmarks"));
			const links = this.camera.visibleLinks;
			parts.push(links + (links === 1 ? " link" : " links") + " in view");
			const text = parts.join("  ·  ");
			if (this.readout.textContent !== text) this.readout.textContent = text;
		}

		// Batch distant dots by the same collection, topic or tag colour as their
		// paper nodes. Each path travels with the camera throughout the zoom.
		drawBackdrop() {
			const { gLanes, nodes } = this.view;
			const byColour = new Map();
			for (const { c, x, y } of nodes) {
				if (!byColour.has(c)) byColour.set(c, []);
				byColour.get(c).push("M" + x + "," + y + "h0");
			}
			gLanes.replaceChildren();
			for (const [colour, dots] of byColour) {
				const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
				path.setAttribute("class", "detail-dots");
				path.setAttribute("stroke", colour);
				path.setAttribute("d", dots.join(""));
				path.setAttribute("vector-effect", "non-scaling-stroke");
				gLanes.appendChild(path);
			}
		}

		// Reuse existing controls so focus, pointer capture and hover survive
		// a change in detail. Style only papers that have just appeared.
		drawPoints({ points }, frame, animateMoves) {
			const view = this.view;
			const next = new Map(), marks = [], fresh = [];
			for (const point of points) {
				let record = this.elements.get(point.id);
				if (!record) {
					point.paper._g = view.createNode(point.paper);
					fresh.push(point.paper);
					record = { element: point.paper._g };
				}
				record.point = point;
				next.set(point.id, record);
			}
			for (const [id, record] of this.elements) {
				if (next.has(id)) continue;
				record.element.remove();
				record.point.paper._g = null;
			}
			this.elements = next;
			if (fresh.length) view.style(fresh);
			for (const record of next.values()) {
				record.mark = this.mark(record.point, record.element);
				marks.push(record.mark);
			}
			const order = marks.filter(mark => !mark._g._dim).sort((a, b) => b.priority - a.priority);
			this.limitLabels(order, frame);
			const hover = marks.find(mark => mark.id === view.hover?.id);
			view.labels.arrange(order, marks, { x: 0, y: 0, k: 1, width: frame.width, height: frame.height, scale: 1 },
				{ selected: view.app.selected, hover, stableSides: true, animateMoves });
		}

		// Reserve breathing room between text, especially when Fit puts
		// most of the graph in a small central part of a wide window.
		limitLabels(order, { width, height, box, k }) {
			const area = Math.min(width, (box.x1 - box.x0) * k) * Math.min(height, (box.y1 - box.y0) * k);
			const limit = Math.max(12, Math.ceil(area / 8400));
			for (const mark of order.splice(Math.max(limit, this.view.app.selected.size))) {
				mark._g.classList.add("nolabel");
			}
		}

		mark({ paper, id, x, y, r }, element) {
			const { app, group, hover, near, focus } = this.view;
			const selected = app.selected.has(id);
			let dim = group && paper.g !== group;
			if (focus.size) dim = !near.has(id);
			else if (app.query) dim = !app.matches(paper, app.query);
			element.setAttribute("transform", "translate(" + x + " " + y + ")");
			element._body.setAttribute("r", r);
			element._selection.setAttribute("r", r + 4);
			element.classList.toggle("selected", selected);
			element.classList.toggle("dim", !!dim);
			element._dim = dim;
			const priority = selected ? 1e9 : hover === paper ? 1e8 : paper._importance;
			return { id, x, y, _r: r, _g: element, priority,
				_labelWidth: paper._labelWidth, _subtitle: paper._subtitle || "" };
		}

		anchor(id) {
			const rect = this.elements.get(id)?.element.getBoundingClientRect();
			return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
		}
	}

	window.CGGraphDensity = GraphDensity;
})();
