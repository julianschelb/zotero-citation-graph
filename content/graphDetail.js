/* Choose which papers and edges to show in a crowded Constellation.
 * Every landmark keeps its original Zotero id and force coordinates.
 * Measuring spacing in screen pixels allows more detail as the user zooms. */
(function () {
	"use strict";

	const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
	const labelPriority = node => node.local * 100 + Math.log10(1 + Math.max(0, node.cited || 0));
	const dotScale = (zoom, minimum = .5) => clamp(zoom / .55, minimum, 1);
	const visible = (p, frame, margin = 30) => p.x >= -margin && p.y >= -margin
		&& p.x <= frame.width + margin && p.y <= frame.height + margin;

	function project(paper, { x, y, k }) {
		return { id: paper.id, paper, x: paper.x * k + x, y: paper.y * k + y, r: paper._r * dotScale(k) };
	}

	// Choose the most cited paper in each crowded area before promoting
	// smaller neighbours. The grid bounds work even for a very dense patch.
	class Spacing {
		constructor(gap) {
			this.gap = gap;
			this.grid = new Map();
		}
		add(point, force = false) {
			const x = Math.floor(point.x / this.gap), y = Math.floor(point.y / this.gap);
			if (!force) {
				for (let dx = -1; dx <= 1; dx++) {
					for (let dy = -1; dy <= 1; dy++) {
						const cell = this.grid.get((x + dx) + "," + (y + dy));
						if (cell?.some(other => distance(other, point) < this.gap)) return false;
					}
				}
			}
			const key = x + "," + y;
			if (!this.grid.has(key)) this.grid.set(key, []);
			this.grid.get(key).push(point);
			return true;
		}
	}

	// Prepare coarser spacing levels once, in the same priority order.
	// During a long zoom out we can fade a crowded mark without searching
	// the whole network or making the edge of the old viewport visible.
	function reserveSpace(points, gap, pinned) {
		const levels = [1.5, 2.25, 3.375, 5].map(factor => new Spacing(gap * factor));
		const selected = new Set(pinned.map(paper => paper.id));
		for (const point of points) {
			const fixed = selected.has(point.id);
			point.minScale = 1;
			for (const level of levels) {
				if (!level.add(point, fixed)) break;
				point.minScale = gap / level.gap;
			}
			if (fixed) point.minScale = 0;
		}
	}

	// Keep only actual paper-to-paper citations between landmarks. A nearby
	// paper never inherits another paper's authorship or citation links.
	function landmarks(model, frame) {
		const { k, ratio } = frame;
		const gap = clamp(30 + model.ranked.length / 50, 34, 53);
		const spacing = new Spacing(clamp(gap / Math.pow(ratio, .28), 24, 64));
		const points = [], dust = [], byID = new Map(), seen = new Set();
		const place = (node, force) => {
			if (seen.has(node.id)) return;
			seen.add(node.id);
			const p = project(node, frame);
			if (!visible(p, frame)) return;
			if (spacing.add(p, force)) {
				points.push(p);
				byID.set(p.id, p);
			}
			else dust.push(p);
		};
		for (const node of model.pinned) place(node, true);
		// Prefer the actual neighbourhood, but respect the spacing budget
		// even for a paper cited by thousands of others.
		const incident = new Set();
		for (const anchor of model.pinned) {
			for (const link of model.incident.get(anchor.id)) {
				incident.add(link);
				place(link.source === anchor ? link.target : link.source, false);
			}
		}
		// Prefer a connected pair over two unrelated landmarks with similar
		// scores. Put the nearest direct neighbour in the next free space.
		for (const node of model.ranked) {
			place(node, false);
			if (!byID.has(node.id)) continue;
			const links = model.incident.get(node.id);
			let nearest, best = Infinity;
			for (const link of links) {
				const other = link.source === node ? link.target : link.source;
				const gap = distance(node, other) * k;
				if (gap < spacing.gap || gap >= best) continue;
				nearest = other;
				best = gap;
			}
			if (nearest) place(nearest, false);
		}
		reserveSpace(points, spacing.gap, model.pinned);
		// When inspecting one paper, sort neither the full graph nor the
		// links among its neighbours. Every line has its true endpoint.
		if (incident.size && model.focused !== false) {
			const { links, exits } = focalEdges(incident, byID, frame);
			return { points, links, dust, exits };
		}
		const links = connections(model, byID);
		return { points, links, dust, exits: [] };
	}

	function focalEdges(incident, byID, frame) {
		const links = [], exits = [];
		for (const { s, t, source, target, kind, via } of incident) {
			if (!byID.has(s) && !byID.has(t)) continue;
			const a = byID.get(s) || project(source, frame);
			const b = byID.get(t) || project(target, frame);
			const layer = byID.has(s) && byID.has(t) ? links : exits;
			layer.push({ a, b, count: 1, kind, via });
		}
		return { links, exits };
	}

	// Collapse parallel links only if both endpoints and the direction agree.
	// Keep the full set in the model for exact neighbour inspection.
	function connections(model, byID) {
		const size = byID.size;
		const pairs = new Map();
		for (const link of model.links) {
			const a = byID.get(link.s), b = byID.get(link.t);
			if (!a || !b || a === b) continue;
			const key = a.id + ":" + b.id + ":" + link.kind;
			if (!pairs.has(key)) pairs.set(key, { a, b, count: 0, kind: link.kind, via: link.via });
			pairs.get(key).count++;
		}
		const rows = [...pairs.values()];
		rows.sort((a, b) => b.count - a.count || distance(a.a, a.b) - distance(b.a, b.b));
		const active = new Set(model.pinned.map(n => n.id));
		const keep = new Set(), result = [];
		// Prefer short connections. Once there is one line per landmark,
		// spend the remaining space on papers with no line yet.
		for (const link of rows) {
			const { a, b } = link;
			if (!active.has(a.id) && !active.has(b.id) &&
				((keep.has(a.id) && keep.has(b.id) && result.length >= size) || result.length > size * 1.4)) continue;
			result.push(link);
			keep.add(a.id);
			keep.add(b.id);
		}
		return result;
	}

	window.CGGraphDetail = { landmarks, dotScale, labelPriority };
})();
