/* Moving the camera and deciding what to show have different deadlines.
 * Each input moves the whole drawing immediately. At most once per frame,
 * correct the size of the existing marks. Rank papers and place labels
 * only when the gesture pauses. No second force layout is involved. */
(function () {
	"use strict";

	const REST_MS = 115;
	const FADE = { duration: 280, easing: "ease-in-out" };
	const svg = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
	const translate = (x, y) => "translate(" + x + " " + y + ")";

	function relativeTo(base, camera) {
		const scale = camera.k / base.k;
		return translate(camera.x - base.x * scale, camera.y - base.y * scale) + " scale(" + scale + ")";
	}

	class LandmarkMotion {
		constructor(density) {
			this.density = density;
			this.view = density.view;
			this.paths = new Map();
			this.fading = new Map();
		}

		get moving() {
			return this.timer != null;
		}

		reset() {
			this.stop();
			this.base = null;
			this.restZoom = null;
			this.view.gNodes.style.removeProperty("--label-visibility");
			this.paths.clear();
			for (const layer of this.fading.keys()) layer.remove();
			this.fading.clear();
			this.view.gLanes.removeAttribute("transform");
			this.view.gLanes.style.removeProperty("stroke-width");
			this.view.gLinks.removeAttribute("transform");
		}

		stop() {
			clearTimeout(this.timer);
			this.timer = null;
			if (this.frame != null) cancelAnimationFrame(this.frame);
			this.frame = null;
		}

		move(camera) {
			if (!this.base || !this.view._k) return this.density.draw();
			this.view.world.setAttribute("transform", relativeTo(this.base, camera));
			if (this.frame == null && camera.k !== this.base.k) {
				this.frame = requestAnimationFrame(() => this.reproject(this.view.viewport.t));
			}
			clearTimeout(this.timer);
			this.timer = setTimeout(() => {
				this.timer = null;
				this.density.draw(true);
			}, REST_MS);
		}

		// Preserve the captured SVG element even outside the viewport.
		// Reconsider the backdrop and label collisions on pointer release.
		drag(paper) {
			const camera = this.view.viewport.t;
			if (this.moving) {
				this.stop();
				this.reproject(camera);
				return;
			}
			paper._g.setAttribute("transform", translate(camera.x + paper.x * camera.k, camera.y + paper.y * camera.k));
			const scale = window.CGGraphDetail.dotScale(camera.k);
			for (const link of this.paths.values()) {
				if (link.source === paper || link.target === paper) this.view.drawLink(link, camera.k, scale);
			}
		}

		// Both ends of an arrow must remain readable. A background dot
		// still records the paper position after its full mark recedes.
		compress(ratio) {
			const { elements } = this.density;
			for (const { element, point } of elements.values()) {
				const relative = point.minScale ? ratio / point.minScale : 1;
				const opacity = Math.max(0, Math.min(1, (relative - .53) / .44));
				this.attenuate(element, opacity);
			}
			for (const link of this.paths.values()) {
				const source = elements.get(link.s)?.element;
				const target = elements.get(link.t)?.element;
				this.attenuate(link._p, Math.min(source?._opacity ?? 1, target?._opacity ?? 1));
			}
		}

		attenuate(element, opacity) {
			if ((element._opacity ?? 1) === opacity) return;
			element._opacity = opacity;
			if (opacity < 1) element.style.setProperty("--presence", opacity);
			else element.style.removeProperty("--presence");
		}

		restore(element, animate) {
			if (element._opacity == null || element._opacity === 1) return;
			if (animate && !element._dim) this.reveal(element, element._opacity);
			this.attenuate(element, 1);
		}

		// Move retained marks only. Reusing the chosen label side keeps the
		// text anchored until there is room to reconsider collisions.
		reproject(camera) {
			this.frame = null;
			const { view, density } = this;
			const scale = window.CGGraphDetail.dotScale(camera.k);
			const resize = scale !== window.CGGraphDetail.dotScale(this.base.k);
			for (const { element, point, mark } of density.elements.values()) {
				const paper = point.paper;
				element.setAttribute("transform", translate(camera.x + paper.x * camera.k, camera.y + paper.y * camera.k));
				if (!resize) continue;
				mark._r = paper._r * scale;
				element._body.setAttribute("r", mark._r);
				element._selection.setAttribute("r", mark._r + 4);
				if (mark._where) view.labels.placeLabel(mark, mark._where, 1, view.app.selected.has(paper.id));
			}
			// Give crowded text less ink as the available space contracts.
			const ratio = camera.k / this.restZoom;
			this.compress(ratio);
			this.legibility = Math.min(1, Math.max(.03, (ratio - .57) / .4));
			view.gNodes.style.setProperty("--label-visibility", this.legibility);
			this.positionLayers(camera);
			for (const link of this.paths.values()) view.drawLink(link, camera.k, scale);
		}

		positionLayers(camera) {
			const { world, gLanes, gLinks } = this.view;
			world.removeAttribute("transform");
			gLinks.setAttribute("transform", translate(camera.x, camera.y));
			gLanes.setAttribute("transform", translate(camera.x, camera.y) + " scale(" + camera.k + ")");
			gLanes.style.setProperty("stroke-width", Math.min(4.2, 1.4 + 5.5 * camera.k) + "px");
			for (const [layer, start] of this.fading) layer.setAttribute("transform", relativeTo(start, camera));
			this.base = camera;
		}

		// Shared marks keep their current opacity through a detail change.
		// Only new or previously crowded marks need to brighten.
		render(detail, frame, settle) {
			const { view, density } = this;
			this.stop();
			const animate = settle && view.world.animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
			if (animate && this.base) this.reproject(frame);
			else this.positionLayers(frame);
			const prior = animate && this.snapshot();
			density.drawPoints(detail, frame, animate);
			for (const { element } of density.elements.values()) this.restore(element, animate);
			this.updateEdges(detail, frame, prior);
			this.restZoom = frame.k;
			view.gNodes.style.removeProperty("--label-visibility");
			if (prior) this.transition(prior, frame);
			this.legibility = 1;
		}

		snapshot() {
			const layer = svg("g");
			layer.setAttribute("class", "retiring");
			layer.style.setProperty("--label-visibility", this.legibility);
			layer.setAttribute("aria-hidden", "true");
			const labels = new Set();
			for (const [id, { mark }] of this.density.elements) {
				if (mark._where) labels.add(id);
			}
			return { layer, labels, elements: this.density.elements };
		}

		transition({ layer, labels, elements }, frame) {
			const current = this.density.elements;
			for (const [id, { element }] of elements) {
				if (current.has(id)) continue;
				element.removeAttribute("data-item");
				layer.appendChild(element);
			}
			for (const [id, { element, mark }] of current) {
				if (!elements.has(id)) {
					if (!element._dim) this.reveal(element);
					continue;
				}
				// GraphLabels moves retained titles in place. Only a disappearing
				// title needs a separate copy to finish fading out.
				if (mark._where) {
					const opacity = labels.has(id) ? this.legibility : 0;
					if (opacity < 1) this.reveal(element._label, opacity);
					continue;
				}
				if (!labels.has(id)) continue;
				const group = svg("g");
				group.setAttribute("class", "node");
				group.setAttribute("transform", element.getAttribute("transform"));
				group.appendChild(element._label.cloneNode(true));
				layer.appendChild(group);
			}
			if (!layer.firstChild) return;
			this.view.world.insertBefore(layer, this.view.gNodes);
			this.fading.set(layer, frame);
			const finish = () => {
				this.fading.delete(layer);
				layer.remove();
			};
			const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], FADE);
			fade.onfinish = fade.oncancel = finish;
		}

		reveal(element, opacity = 0) {
			element.animate([{ opacity }, { opacity: 1 }], FADE);
		}

		updateEdges({ links, exits }, frame, prior) {
			const next = new Map();
			this.visibleLinks = 0;
			const scale = window.CGGraphDetail.dotScale(frame.k);
			for (const { a, b, kind } of links.concat(exits)) {
				const key = a.id + ":" + b.id + ":" + kind;
				const retained = this.paths.get(key);
				const edge = retained || this.createEdge(a.paper, b.paper, kind);
				next.set(key, edge);
				this.view.drawLink(edge, frame.k, scale);
				if (edge._p.getAttribute("d")) this.visibleLinks++;
				if (retained) this.restore(edge._p, prior);
				else if (prior) this.reveal(edge._p);
			}
			const outgoing = prior && svg("g");
			for (const [id, edge] of this.paths) {
				if (next.has(id)) continue;
				if (outgoing) outgoing.appendChild(edge._p);
				else edge._p.remove();
			}
			if (outgoing?.firstChild) {
				outgoing.setAttribute("transform", translate(frame.x, frame.y));
				prior.layer.appendChild(outgoing);
			}
			this.paths = next;
			const focus = new Set(this.view.app.selected);
			if (!focus.size && this.view.hover) focus.add(this.view.hover.id);
			this.view.highlightLinks(next.values(), focus);
		}

		createEdge(source, target, kind) {
			const path = svg("path");
			if (kind === "citation") path.setAttribute("marker-end", "url(#arrow)");
			this.view.gLinks.appendChild(path);
			return { source, target, kind, s: source.id, t: target.id, _p: path };
		}
	}

	window.CGLandmarkMotion = LandmarkMotion;
})();
