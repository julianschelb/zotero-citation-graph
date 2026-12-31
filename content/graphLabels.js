/* Screen-space graph labels. GraphView supplies measured widths, pan and zoom,
 * and focus order. This layer owns collision checks and SVG label placement. */
(function () {
	"use strict";

	const ICON_SIZE = 13;
	// Leave room for the label's outline even at fractional Timeline zoom.
	const ICON_SPACE = ICON_SIZE + 5;
	const short = (text, limit) => {
		if (!text || text.length <= limit) return text || "";
		return text.slice(0, limit).replace(/\s+\S*$|[\uD800-\uDBFF]$/, "") + "…";
	};
	// Reserve a full em for CJK glyphs without measuring thousands of nodes.
	const textWidth = text => text.length * (/[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff01-\uff60]/.test(text) ? 12 : 6.7);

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

	// Reserve the full SVG line including its outline. The subtitle shares
	// the outline and sits 13px below the first baseline.
	function positions(x, y, radius, width, { withTitle = false, overhang = 0 } = {}) {
		width += 2 * overhang;
		const height = (withTitle ? 32 : 20) + overhang;
		return [
			["below", { x0: x - width / 2, x1: x + width / 2, y0: y + radius + 1.5, y1: y + radius + 1.5 + height }],
			["above", { x0: x - width / 2, x1: x + width / 2, y0: y - radius - 1.5 - height, y1: y - radius - 1.5 }],
			["right", { x0: x + radius + 4, x1: x + radius + 4 + width, y0: y - 12, y1: y - 12 + height }],
			["left", { x0: x - radius - 4 - width, x1: x - radius - 4, y0: y - 12, y1: y - 12 + height }]
		];
	}

	// Keep the same side as long as it fits. Fade crowded labels during a
	// gesture and look for another side once the camera settles.
	function choosePosition(candidates, preferred, moving, free) {
		if (preferred) {
			const previous = candidates.find(([side]) => side === preferred);
			if (previous && free(previous)) return previous;
			if (moving) return;
		}
		return candidates.find(free);
	}

	// Reserve the selected paper's whole caption during a gesture. Toggling
	// its second line at a crowded spot would also shift the first line.
	function positionWithTitle(paper, dot, preferred, moving, free) {
		const line = paper._g._label.children[1];
		const width = Math.max(paper._labelWidth, textWidth(paper._subtitle) * 0.9) + 4;
		const candidates = positions(...dot, width, { withTitle: true });
		if (moving && preferred) {
			return line.textContent ? candidates.find(([side]) => side === preferred) : undefined;
		}
		const place = choosePosition(candidates, preferred, false, free);
		const title = place ? paper._subtitle : "";
		if (line.textContent !== title) line.textContent = title;
		return place;
	}

	// A selected dot can be surrounded on every side in a narrow pane.
	// Keep its caption as close as possible, moving out one half-line at a time.
	function nearbyCaption([x, y, radius], width, preferred, free) {
		for (let gap = 10; gap <= 100; gap += 10) {
			const choices = positions(x, y, radius + gap, width);
			const place = choosePosition(choices, preferred, false, free);
			if (place) return { gap, place };
		}
		return null;
	}

	function reserveDots(papers, { x, y, k, scale, width, height }) {
		const occupied = new LabelGrid();
		for (const paper of papers) {
			const cx = paper.x * k + x, cy = paper.y * k + y, radius = paper._r * scale + 1;
			if (cx + radius < 0 || cx - radius > width || cy + radius < 0 || cy - radius > height) continue;
			occupied.add({ x0: cx - radius, x1: cx + radius, y0: cy - radius, y1: cy + radius });
		}
		return occupied;
	}

	class GraphLabels {
		constructor(metrics) {
			this.metrics = metrics;
		}

		arrange(order, papers, screen, { selected, hover, stableSides, animateMoves, moving }) {
			const { x, y, k, scale, width, height } = screen;
			const occupied = reserveDots(papers, screen);
			const fits = (box, margin) => box.x0 >= margin && box.x1 <= width - margin && box.y0 >= margin && box.y1 <= height - margin;
			const free = ([, box]) => fits(box, 3) && !occupied.overlaps(box);
			const freeToEdge = ([, box]) => fits(box, 0) && !occupied.overlaps(box);

			for (const paper of order) {
				const chosen = selected.has(paper.id);
				// Landmark records are temporary. Their SVG groups survive zooms.
				const preferred = stableSides && paper._g._labelSide;
				const cx = paper.x * k + x, cy = paper.y * k + y, radius = paper._r * scale;
				let place, gap = 0;
				if (chosen && paper._subtitle) {
					place = positionWithTitle(paper, [cx, cy, radius], preferred, moving, free);
				}

				// Keep the selected author and year visible even in a crowded graph.
				if (!place) {
					// Tight Pathways columns expose the SVG outline and glyph overhang,
					// up to 3 px beyond the measured advance of a 12 px caption.
					const candidates = positions(cx, cy, radius, paper._labelWidth + 4, { overhang: screen.overhang });
					place = choosePosition(candidates, preferred, moving, free);
					if (!place && (chosen || paper === hover)) {
						const nearby = nearbyCaption([cx, cy, radius], paper._labelWidth + 4, preferred, freeToEdge);
						if (nearby) ({ place, gap } = nearby);
						else place = choosePosition(candidates, preferred, false, ([, box]) => fits(box, 3)) || candidates[0];
					}
				}
				paper._g.classList.toggle("nolabel", !place);
				if (!place) continue;
				occupied.add(place[1]);
				// draw() already follows the dot at the current scale while zooming.
				if (moving && preferred === place[0] && paper._where === preferred && paper._labelGap === gap) continue;
				paper._labelGap = gap;
				paper._g._labelSide = place[0];
				this.placeLabel(paper, place[0], scale, chosen, animateMoves && !!preferred);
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
		arrangeWheel(order, { spokes, radius }, { x, y, k, scale, width, height }, { hover, selected }) {
			const turn = Math.PI * 2;
			const minAngle = 15 / (radius * k + 20);
			const count = Math.max(1, Math.floor(turn / minAngle));
			const taken = new Map();
			for (const node of order) {
				const angle = spokes.get(node).angle;
				const slot = Math.floor(angle / turn * count);
				let show = true;
				if (node !== hover && !selected.has(node.id)) {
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
				const room = Math.min(edgeX, edgeY) - radius * k - node._r * scale - 28;
				const space = node.type ? ICON_SPACE : 0;
				show = show && room >= space + 12;
				node._g.classList.toggle("nolabel", !show);
				if (!show) continue;
				taken.set(slot, angle);
				const [main, sub] = node._g._label.children;
				const title = this.wheelText(node._label, room - space, node._textWidth);
				if (main.textContent !== title) main.textContent = title;
				if (node._subtitle && selected.has(node.id)) {
					const subtitle = this.wheelText(node._subtitle, room, this.metrics.measureText(node._subtitle).width);
					if (sub.textContent !== subtitle) sub.textContent = subtitle;
				}
				node._wheelWidth = title === node._label ? node._labelWidth
					: Math.ceil(this.metrics.measureText(title).width) + space;
				this.placeIcon(node, angle > Math.PI ? "left" : "right", node._wheelWidth);
			}
		}

		/** Puts the label of a paper under, above, right or left of its dot. */
		placeLabel(paper, where, dotScale, selected, animate = false) {
			const lab = paper._g._label, r = paper._r + (paper._labelGap || 0) / dotScale;
			paper._where = where;
			this.placeIcon(paper, where);
			lab.setAttribute("class", `lab ${where}`);
			const lines = lab.children[1].textContent && selected ? 2 : 1;
			const at = {
				below: [0, r + 16 / dotScale],
				above: [0, -r - (lines === 2 ? 20 : 7) / dotScale],
				right: [r + 5 / dotScale, 4 / dotScale],
				left: [-r - 5 / dotScale, 4 / dotScale]
			}[where];
			lab.setAttribute("transform", `translate(${at[0]},${at[1]}) scale(${1 / dotScale})`);

			// Compare visual centres, since changing sides also changes the
			// text anchor. Translate the icon and text together in dot space.
			const halfWidth = paper._labelWidth / (2 * dotScale);
			const x = at[0] + (where === "left" ? -halfWidth : where === "right" ? halfWidth : 0);
			const y = at[1];
			if (animate && lab._centerX != null && (lab._centerX !== x || lab._baseline !== y)) {
				// Add offsets so a reversal starts at the current rendered position.
				lab.animate?.([
					{ translate: `${lab._centerX - x}px ${lab._baseline - y}px` },
					{ translate: "0px 0px" }
				], { duration: 280, easing: "ease-in-out", composite: "add" });
			}
			lab._centerX = x;
			lab._baseline = y;
		}

	}

	window.CGGraphLabels = { GraphLabels, short, ICON_SIZE, ICON_SPACE };
})();
