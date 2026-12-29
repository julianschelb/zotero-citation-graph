/* Progressive detail within GraphView. The graph still owns the simulation,
 * zoom, selection, paper labels, Zotero actions and sidebar. Only allocate
 * SVG controls for marks the current camera can resolve. */
(function () {
	"use strict";

	const svg = (tag, parent, attributes) => {
		const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
		for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
		parent.appendChild(element);
		return element;
	};

	function threshold(width, height, density) {
		const perPaper = 3000 + Math.min(6, density) * 750;
		return Math.round(Math.max(100, Math.min(300, width * height / perPaper)));
	}

	class GraphDensity {
		static large(view) {
			if (view.nodes.length <= 100) return false;
			const { width, height } = view.svg.getBoundingClientRect();
			return view.nodes.length > threshold(width, height, view.links.length / view.nodes.length);
		}

		constructor(view) {
			this.view = view;
			this.elements = new Map();
			this.choice = document.getElementById("graph-density");
			this.choice.hidden = false;
			this.choice.onchange = () => this.change(this.choice.value);
			this.mode = this.choice.value;
			this.readout = document.createElement("div");
			this.readout.className = "detail-readout";
			view.stage.append(this.readout);
			view.svg.setAttribute("data-detail", this.mode);
			view.gNodes.replaceChildren();
			view.gLinks.replaceChildren();
		}

		change(mode) {
			this.mode = this.choice.value = mode;
			this.view.svg.setAttribute("data-detail", mode);
			this.view.hover = null;
			this.view.viewport.stop();
			this.view.fit(false);
			const [id] = this.view.app.selected;
			if (id) this.centre(id);
		}

		destroy() {
			if (this.frame != null) cancelAnimationFrame(this.frame);
			if (this.motion != null) cancelAnimationFrame(this.motion);
			this.choice.hidden = true;
			this.choice.onchange = null;
			this.readout.remove();
			const { svg, gNodes, gLinks, gLanes, guides } = this.view;
			svg.removeAttribute("data-detail");
			for (const layer of [gNodes, gLinks, gLanes, guides]) layer.replaceChildren();
			this.elements.clear();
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
				node._importance = window.CGGraphDetail.importance(node);
			}
			this.model = {
				ranked: view.nodes.slice().sort((a, b) => b._importance - a._importance),
				links: view.links, incident: view.incident
			};
			this.current = this.home = null;
			view.focusLinks = null;
			this.clearPoints();
		}

		clearPoints() {
			for (const { element } of this.elements.values()) element.remove();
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
			if (this.frame == null) {
				this.frame = requestAnimationFrame(() => {
					this.frame = null;
					this.draw();
				});
			}
		}

		geometry() {
			const view = this.view;
			const { width, height } = view.svg.getBoundingClientRect();
			const { x, y, k } = view.viewport.t;
			const box = this.home ||= view.bounds();
			const fit = Math.max(.001, Math.min(1.6, (width - 112) / Math.max(1, box.x1 - box.x0),
				(height - 112) / Math.max(1, box.y1 - box.y0)));
			return { width, height, box, fit, x, y, k, ratio: k / fit };
		}

		draw() {
			const view = this.view;
			if (!this.model || !Number.isFinite(view.nodes[0]?.x)) return;
			const frame = this.geometry();
			if (frame.width < 5 || frame.height < 5) return;
			view._k = frame.k;
			view._z = 1;
			view.world.setAttribute("transform", "translate(0 0)");
			const { selected, query } = view.app;
			const pinned = [...selected].slice(0, 8).map(id => view.app.byID.get(id)).filter(n => n && view.incident.has(n.id));
			if (!pinned.length && query) {
				for (const n of this.model.ranked) {
					if (view.app.matches(n, query)) pinned.push(n);
					if (pinned.length === 8) break;
				}
			}
			if (view.pressed && !pinned.includes(view.pressed)) pinned.push(view.pressed);
			this.model.pinned = pinned;
			const detail = window.CGGraphDetail[this.mode](this.model, frame);
			const previous = this.current;
			this.current = detail;
			this.background(detail);
			this.describe(detail);
			this.present(detail, frame, previous);
		}

		// Follow the focal paper to the centre. Re-project the incident
		// lines each frame so they never detach from a moving endpoint.
		present(detail, frame, previous) {
			if (this.motion != null) cancelAnimationFrame(this.motion);
			const paint = () => {
				this.drawLinks(detail, this.view.app.selected);
				this.drawPoints(detail, frame);
			};
			if (!detail.focal || !previous?.focal || previous.focal.id === detail.focal.id ||
				window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return paint();
			const prior = new Map(previous.points.map(p => [p.id, p]));
			const moving = detail.points.filter(p => !p.context).map(point => ({
				point, to: { x: point.x, y: point.y }, from: prior.get(point.id) || previous.focal
			}));
			const start = performance.now();
			const step = now => {
				const t = Math.max(0, Math.min(1, (now - start) / 360));
				const blend = t * t * (3 - 2 * t);
				for (const { point, to, from } of moving) {
					point.x = from.x + (to.x - from.x) * blend;
					point.y = from.y + (to.y - from.y) * blend;
				}
				paint();
				this.motion = t < 1 ? requestAnimationFrame(step) : null;
			};
			step(start);
		}

		describe({ points, links, exits = [], focal }) {
			const groups = points.filter(point => point.region).length;
			const papers = points.filter(point => point.paper && !point.context).length;
			const parts = [];
			if (groups) parts.push(groups + (groups === 1 ? " group" : " groups"));
			if (papers) parts.push(papers + (papers === 1 ? " paper" : " papers"));
			if (focal) parts.unshift(focal.paper.label);
			const focus = [...this.view.app.selected][0] || (!focal && this.view.hover?.id);
			const drawn = focus && !focal ? links.filter(link => link.a.id === focus || link.b.id === focus) : links;
			const visibleLinks = drawn.length + exits.length;
			parts.push(visibleLinks + (visibleLinks === 1 ? " link" : " links") + " in view");
			const text = parts.join("  ·  ");
			if (this.readout.textContent !== text) this.readout.textContent = text;
		}

		// One batched SVG path per colour gives low-priority papers a visible
		// location without a label, hit target or separate DOM tree per item.
		background({ dust = [], bounds = [], guides = [] }) {
			const { gLanes, guides: labels } = this.view;
			gLanes.replaceChildren();
			labels.replaceChildren();
			const colors = new Map();
			for (const p of dust) {
				if (!colors.has(p.color)) colors.set(p.color, []);
				colors.get(p.color).push("M" + Math.round(p.x) + "," + Math.round(p.y) + "h.1");
			}
			for (const [stroke, path] of colors) svg("path", gLanes, { class: "detail-dots", stroke, d: path.join("") });
			for (const { x, y, radius, color, name } of bounds) {
				if (name) {
					svg("circle", gLanes, { class: "region", cx: x, cy: y, r: radius, color });
					svg("text", labels, { x, y: y - radius - 7, "text-anchor": "middle" }).textContent = name;
				}
			}
			for (const { x, y, text } of guides) {
				svg("text", labels, { x, y, "text-anchor": "middle" }).textContent = text;
			}
		}

		drawLinks({ links, exits = [], focal }, selected) {
			const { gLinks, hover } = this.view;
			gLinks.replaceChildren();
			const focus = focal?.id || [...selected][0] || hover?.id;
			for (const { a, b, count, kind } of links.concat(exits)) {
				const outgoing = a.id === focus, incoming = b.id === focus;
				const state = incoming ? "in" : outgoing ? "out" : focus ? "dim" : "";
				const path = svg("path", gLinks, { class: "link " + kind + " " + state });
				if (kind === "citation") path.setAttribute("marker-end", "url(#arrow)");
				if (count > 1) {
					path.style.strokeWidth = Math.min(3.4, .9 + .32 * Math.sqrt(count)) + "px";
					path.style.stroke = "color-mix(in srgb, " + a.color + " 55%, var(--fill-tertiary))";
					svg("title", path, {}).textContent = count + (kind === "citation" ? " citations" : " connections");
				}
				this.view.drawLink({
					source: { x: a.x, y: a.y, _r: a.r }, target: { x: b.x, y: b.y, _r: b.r }, kind, _p: path
				}, 1, 1);
			}
		}

		drawPoints({ points, focal }, frame) {
			const view = this.view;
			const next = new Map(), marks = [], fresh = [];
			for (const point of points) {
				let record = this.elements.get(point.id);
				if (!record) {
					if (point.paper) {
						point.paper._g = view.createNode(point.paper);
						fresh.push(point.paper);
					}
					const element = point.paper ? point.paper._g : this.group(point);
					record = { element };
				}
				record.point = point;
				next.set(point.id, record);
			}
			for (const [id, record] of this.elements) {
				if (next.has(id)) continue;
				record.element.remove();
				if (record.point.paper) record.point.paper._g = null;
			}
			this.elements = next;
			if (fresh.length) view.style(fresh);
			for (const { point, element } of next.values()) marks.push(this.mark(point, element, focal));
			const order = marks.filter(mark => !mark.context && !mark._g._dim).sort((a, b) => b.priority - a.priority);
			const hover = marks.find(mark => mark.id === view.hover?.id);
			view.labels.arrange(order, marks, { x: 0, y: 0, k: 1, width: frame.width, height: frame.height, scale: 1 },
				{ selected: view.app.selected, hover });
		}

		mark(point, element, focal) {
			const { paper, id, x, y, r, context } = point;
			const { app, group, hover, near } = this.view;
			const selected = app.selected.has(id);
			const active = !focal && (app.selected.size || hover);
			let dim = group && paper?.g !== group;
			if (active) dim = paper ? !near?.has(id) : !point.region.members.some(n => near?.has(n.id));
			else if (paper && app.query) dim = !app.matches(paper, app.query);
			element.setAttribute("transform", "translate(" + x + " " + y + ")");
			element._body.setAttribute("r", r);
			element._selection.setAttribute("r", r + 4);
			element.classList.toggle("selected", selected);
			element.classList.toggle("dim", !!dim);
			element.classList.toggle("context", !!context);
			element.classList.toggle("focal", point === focal);
			element._dim = dim;
			if (element._count) element._count.setAttribute("font-size", Math.min(19, r * .8));
			const priority = selected || point === focal ? 1e9 : hover === paper ? 1e8 : paper?._importance ?? point.count;
			return { id, x, y, context, _r: r, _g: element, priority,
				_labelWidth: paper?._labelWidth ?? element._width, _subtitle: paper?._subtitle || "" };
		}

		group(point) {
			const { gNodes, metrics } = this.view;
			const group = svg("g", gNodes, { class: "node community", role: "button", tabindex: "0" });
			group.style.setProperty("--c", point.color);
			group._body = svg("circle", group, { class: "body" });
			group._selection = svg("circle", group, { class: "sel" });
			group._count = svg("text", group, { class: "detail-count", y: ".34em" });
			group._count.textContent = point.count.toLocaleString();
			group._label = svg("g", group, { class: "lab" });
			const title = point.name || "";
			svg("text", group._label, { class: "main" }).textContent = title;
			svg("text", group._label, { class: "sub" });
			group._width = metrics.measureText(title).width;
			const description = [title, point.count + " papers", "Zoom in"].filter(Boolean).join(" · ");
			group.setAttribute("aria-label", description);
			svg("title", group, {}).textContent = description;
			group.onclick = () => {
				const item = this.elements.get(point.id)?.point;
				if (!item) return;
				const { x, y, k } = this.view.viewport.t;
				this.view.viewport.centre((item.x - x) / k, (item.y - y) / k,
					{ minZoom: Math.max(k * 1.65, 153 / item.region.r) });
			};
			group.onkeydown = event => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					group.onclick();
				}
			};
			return group;
		}

		centre(id) {
			if (this.mode === "lens") return;
			const view = this.view;
			const position = this.mode === "communities" ? this.model.groups?.positions.get(id) : view.app.byID.get(id);
			if (!position || !Number.isFinite(position.x)) return;
			const { x, y } = position;
			const minZoom = Math.min(2, this.geometry().fit * 2.8);
			if (!view.viewport.shows({ x0: x - 20, x1: x + 20, y0: y - 20, y1: y + 20 }, 60)) {
				view.viewport.centre(x, y, { minZoom });
			}
		}

		anchor(id) {
			const rect = this.elements.get(id)?.element.getBoundingClientRect();
			return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
		}
	}

	window.CGGraphDensity = GraphDensity;
})();
