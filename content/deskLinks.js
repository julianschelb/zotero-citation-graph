/* The Desk owns one set of SVG paths and editable link labels per render.
 * A drag changes geometry in place, keeping event handlers and editors alive. */
(function () {
	"use strict";

	const NS = "http://www.w3.org/2000/svg";

	function curve(view, link) {
		const source = view.centreOf(link.source);
		const target = view.centreOf(link.target);
		const citation = link.kind === "citation";
		const start = view.edgePoint(link.source, target.x, target.y);
		const end = view.edgePoint(link.target, source.x, source.y, citation ? 8 : 5);

		// Bend alternate types in opposite directions between the same two papers.
		const dx = end.x - start.x, dy = end.y - start.y;
		const length = Math.hypot(dx, dy) || 1;
		const bend = Math.min(28, length * 0.1) * (citation ? 1 : -1);
		const mx = (start.x + end.x) / 2 - dy / length * bend;
		const my = (start.y + end.y) / 2 + dx / length * bend;
		return {
			path: `M${start.x},${start.y} Q${mx},${my} ${end.x},${end.y}`,
			x: (start.x + 2 * mx + end.x) / 4,
			y: (start.y + 2 * my + end.y) / 4
		};
	}

	function positionLabel({ label, link, x, y }, rows) {
		if (rows && link.label) {
			// Only the neighbouring rows can overlap this label.
			const half = Math.min(220, (7.2 * link.label.length + 20) / 2);
			const overlaps = box => Math.abs(box.x - x) < box.half + half && Math.abs(box.y - y) < 22;
			let row = Math.floor(y / 24);
			while (rows.get(row - 1)?.some(overlaps) || rows.get(row)?.some(overlaps) || rows.get(row + 1)?.some(overlaps)) {
					// At extreme saved coordinates, advancing a row can round back to itself.
					if (!Number.isSafeInteger(row)) break;
				y += 24;
				row++;
			}
			if (!rows.has(row)) rows.set(row, []);
			rows.get(row).push({ x, y, half });
		}
		label.style.left = `${x}px`;
		label.style.top = `${y}px`;
	}

	function updateGeometry(view, drawing) {
		const { path, x, y } = curve(view, drawing.link);
		drawing.path.setAttribute("d", path);
		if (drawing.hit) {
			drawing.hit.setAttribute("d", path);
			drawing.x = x;
			drawing.y = y;
		}
	}

	function createManualLabel(view, { id, label }) {
		const hit = document.createElementNS(NS, "path");
		hit.setAttribute("class", "hit");
		view.gTop.appendChild(hit);

		const element = document.createElement("div");
		element.className = "linklabel";
		element.dataset.link = id;
		element.hidden = !label;
		element.textContent = label;
		element.title = label || "";
		view.elLabels.appendChild(element);

		// The larger hit target and the text share the same selection behavior.
		for (const target of [hit, element]) {
			target.addEventListener("pointerdown", event => {
				event.stopPropagation();
				if (!event.target.isContentEditable) view.pick({ type: "link", id });
			});
			target.addEventListener("dblclick", () => view.editLinkLabel(id));
		}
		return { hit, label: element };
	}

	class DeskLinks {
		incident = new Map();
		drawings = [];
		manual = [];
		pending = new Set();
		frame = null;

		constructor(view) {
			this.view = view;
		}

		clear() {
			if (this.frame != null) cancelAnimationFrame(this.frame);
			this.frame = null;
			this.pending.clear();
			this.incident.clear();
			this.drawings = [];
			this.manual = [];
		}

		render(links) {
			this.clear();
			const view = this.view;
			view.gLines.replaceChildren();
			view.gTop.replaceChildren();
			view.elLabels.replaceChildren();

			for (const link of links) {
				const path = document.createElementNS(NS, "path");
				path.setAttribute("class", `link ${link.kind}`);
				if (link.kind === "citation") path.setAttribute("marker-end", "url(#desk-arrow)");
				const drawing = { path, link };
				if (link.kind === "manual") {
					view.gTop.appendChild(path);
					Object.assign(drawing, createManualLabel(view, link));
					this.manual.push(drawing);
				}
				else view.gLines.appendChild(path);

				// Index both ends so moving a group touches each affected path once.
				for (const id of [link.s, link.t]) {
					if (!this.incident.has(id)) this.incident.set(id, []);
					this.incident.get(id).push(drawing);
				}
				this.drawings.push(drawing);
				updateGeometry(view, drawing);
			}
			this.placeLabels();
			this.paint();
		}

		paint() {
			const { app: { selected }, picked } = this.view;
			for (const { path, link, label } of this.drawings) {
				const incoming = selected.has(link.t);
				const outgoing = selected.has(link.s);
				const touches = incoming || outgoing;
				path.classList.toggle("in", link.kind === "citation" && incoming);
				path.classList.toggle("out", link.kind === "citation" && outgoing && !incoming);
				path.classList.toggle("lit", link.kind !== "citation" && !label && touches);
				path.classList.toggle("dim", !label && selected.size > 0 && !touches);
				if (label) {
					const active = picked?.type === "link" && picked.id === link.id;
					path.classList.toggle("sel", active);
					label.classList.toggle("sel", active);
				}
			}
		}

		move(paperID) {
			const drawings = this.incident.get(paperID);
			if (!drawings) return;
			for (const drawing of drawings) this.pending.add(drawing);
			if (this.frame == null) this.frame = requestAnimationFrame(() => this.redraw());
		}

		redraw() {
			this.frame = null;
			for (const drawing of this.pending) {
				updateGeometry(this.view, drawing);
				if (drawing.label) positionLabel(drawing);
			}
			this.pending.clear();
		}

		finishMove() {
			// A release or cancellation can beat the next animation frame.
			if (this.frame != null) {
				cancelAnimationFrame(this.frame);
				this.redraw();
			}
			this.placeLabels();
		}

		placeLabels() {
			const rows = new Map();
			for (const drawing of this.manual) positionLabel(drawing, rows);
		}
	}

	window.CGDeskLinks = DeskLinks;
})();
