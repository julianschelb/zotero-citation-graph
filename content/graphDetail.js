/* Display decisions for the three Constellation experiments. A paper always
 * keeps its original Zotero id and force coordinates. Shared positions are
 * projected into screen pixels so thresholds stay useful on small screens. */
/* global d3 */
(function () {
	"use strict";

	const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
	const importance = node => node.local * 3 + node.builds;
	const labelPriority = node => node.local * 100 + Math.log10(1 + Math.max(0, node.cited || 0));
	const dotScale = zoom => clamp(zoom / .55, .5, 1);
	const visible = (p, frame, margin = 30) => p.x >= -margin && p.y >= -margin
		&& p.x <= frame.width + margin && p.y <= frame.height + margin;

	function project(paper, { x, y, k }) {
		return { id: paper.id, paper, x: paper.x * k + x, y: paper.y * k + y,
			color: paper.c, r: paper._r * dotScale(k), count: 1 };
	}

	function paperPoint(paper, x, y) {
		return { id: paper.id, paper, x, y, color: paper.c, r: Math.min(13, paper._r), count: 1 };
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
		const links = connections(model, byID, points.length);
		return { points, links, dust, exits: [] };
	}

	function focalEdges(incident, byID, frame) {
		const links = [], exits = [];
		for (const { s, t, source, target, kind } of incident) {
			if (!byID.has(s) && !byID.has(t)) continue;
			const a = byID.get(s) || project(source, frame);
			const b = byID.get(t) || project(target, frame);
			const layer = byID.has(s) && byID.has(t) ? links : exits;
			layer.push({ a, b, count: 1, kind });
		}
		return { links, exits };
	}

	// Communities are laid out once. Rearranging the camera, opening the
	// inspector and expanding groups never run a second force simulation.
	function arrangeCommunities(model, frame) {
		const regions = window.CGCitationCommunities.build(model.connected || model.ranked, model.links.filter(link => link.kind === "citation"));
		const owner = new Map();
		for (const region of regions) {
			for (const paper of region.members) owner.set(paper.id, region);
			const totals = new Map();
			for (const node of region.members) totals.set(node.c, (totals.get(node.c) || 0) + 1);
			region.color = [...totals].sort((a, b) => b[1] - a[1])[0][0];
			region.r = 43 + 22 * Math.sqrt(region.members.length / regions[0].members.length);
		}
		const ties = new Map();
		for (const { s, t } of model.links) {
			const source = owner.get(s), target = owner.get(t);
			if (source === target) continue;
			const key = source.id + ":" + target.id;
			if (!ties.has(key)) ties.set(key, { source, target, weight: 0 });
			ties.get(key).weight++;
		}
		const aspect = frame.width / frame.height;
		d3.forceSimulation(regions)
			.force("links", d3.forceLink([...ties.values()]).distance(170).strength(edge => .01 * Math.sqrt(edge.weight)))
			.force("charge", d3.forceManyBody().strength(-1200))
			.force("collide", d3.forceCollide(d => d.r + 28).iterations(3))
			.force("x", d3.forceX(0).strength(.07))
			.force("y", d3.forceY(0).strength(.1 * aspect))
			.stop().tick(140);
		return mapRegions(regions, frame);
	}

	function mapRegions(regions, frame) {
		const minX = Math.min(...regions.map(r => r.x - r.r)), maxX = Math.max(...regions.map(r => r.x + r.r));
		const minY = Math.min(...regions.map(r => r.y - r.r)), maxY = Math.max(...regions.map(r => r.y + r.r));
		const box = frame.box;
		const width = (frame.width - 100) / frame.fit, height = (frame.height - 105) / frame.fit;
		const scale = Math.min(width / (maxX - minX), height / (maxY - minY));
		const positions = new Map();
		for (const region of regions) {
			region.x = (box.x0 + box.x1) / 2 + scale * (region.x - (minX + maxX) / 2);
			region.y = (box.y0 + box.y1) / 2 + scale * (region.y - (minY + maxY) / 2);
			region.r *= scale;
			// A golden-angle spiral keeps the most connected work at the centre.
			region.members.sort((a, b) => importance(b) - importance(a));
			region.members.forEach((paper, i) => {
				const radius = region.r * Math.sqrt(i / region.members.length);
				positions.set(paper.id, { x: region.x + radius * Math.cos(i * 2.39996), y: region.y + radius * Math.sin(i * 2.39996) });
			});
		}
		return { regions, positions, cache: new Map() };
	}

	// Grow smaller clusters out of the parent centre. Nested cells always
	// own the same papers regardless of where the user starts a zoom.
	function split(region, frame, positions, state, depth = 0) {
		const { members, id } = region;
		const x = frame.x + region.x * frame.k, y = frame.y + region.y * frame.k;
		const radius = region.r * frame.k;
		const chosen = members.some(paper => state.pinned.has(paper.id));
		const threshold = !depth ? 96 : members.length <= 9 ? 55 : 82;
		if (members.length === 1 || (radius < threshold && !chosen) || depth >= 9) {
			const point = members.length === 1 ? paperPoint(members[0], x, y) : {
				id: "cluster:" + id, x, y, r: clamp(radius * (depth ? .34 : .43), 10, 31),
				color: region.color, count: members.length, name: region.name, region
			};
			if (visible(point, frame, 80)) state.points.push(point);
			for (const node of members) state.owners.set(node.id, point);
			return;
		}
		if (!visible({ x, y }, frame, radius * 1.5 + 80)) return;
		state.bounds.push({ x, y, radius, color: region.color, name: region.name });
		const growth = chosen ? 1 : clamp(.75 + (radius - threshold) / 74, .75, 1);
		if (!state.cache.has(id)) state.cache.set(id, divide(region, positions));
		for (const child of state.cache.get(id)) {
			const part = { ...child };
			part.x = region.x + (part.x - region.x) * growth;
			part.y = region.y + (part.y - region.y) * growth;
			split(part, frame, positions, state, depth + 1);
		}
	}

	// Median cuts are independent of zoom, even if a community is skewed.
	function divide(region, positions) {
		const pieces = [region.members];
		const target = region.members.length <= 9 ? region.members.length : 6;
		while (pieces.length < target) {
			pieces.sort((a, b) => b.length - a.length);
			const part = pieces.shift().slice();
			const spread = key => {
				let low = Infinity, high = -Infinity;
				for (const paper of part) {
					const value = positions.get(paper.id)[key];
					low = Math.min(low, value);
					high = Math.max(high, value);
				}
				return high - low;
			};
			const key = spread("x") > spread("y") ? "x" : "y";
			part.sort((a, b) => positions.get(a.id)[key] - positions.get(b.id)[key]);
			const half = Math.floor(part.length / 2);
			pieces.push(part.slice(0, half), part.slice(half));
		}
		return pieces.map((members, index) => {
			const average = key => members.reduce((sum, n) => sum + positions.get(n.id)[key], 0) / members.length;
			return {
				id: region.id + "/" + index, name: "", color: region.color, members,
				x: average("x"), y: average("y"), r: region.r * Math.sqrt(members.length / region.members.length) * .93
			};
		});
	}

	// A split can expose several close centroids. Resolve short collisions
	// locally, protecting the selected paper and the saved force positions.
	function separate(points, pinned) {
		for (let pass = 0; pass < 8; pass++) {
			let overlap = false;
			const active = [];
			for (const a of points.slice().sort((a, b) => a.x - b.x)) {
				while (active.length && a.x - active[0].x > 69) active.shift();
				for (const b of active) {
					const gap = distance(a, b);
					const push = a.r + b.r + 6 - gap;
					if (push <= 0) continue;
					const x = gap ? (a.x - b.x) / gap : 1, y = gap ? (a.y - b.y) / gap : 0;
					const amount = pinned.has(a.id) ? 0 : pinned.has(b.id) ? push : push / 2;
					a.x += x * amount;
					a.y += y * amount;
					b.x -= x * (push - amount);
					b.y -= y * (push - amount);
					overlap = true;
				}
				active.push(a);
			}
			if (!overlap) break;
		}
	}

	function communities(model, frame) {
		model.groups ||= arrangeCommunities(model, frame);
		const { regions, positions } = model.groups;
		const state = { cache: model.groups.cache, points: [], bounds: [], owners: new Map(), pinned: new Set(model.pinned.map(n => n.id)) };
		for (const region of regions) split(region, frame, positions, state);
		separate(state.points, state.pinned);
		state.links = connections(model, state.owners, state.points.length, frame);
		state.exits = externalLinks(model, frame, state.owners);
		return state;
	}

	// An offscreen branch still has a precise paper location in the
	// community layout. Extend focal edges towards those papers only.
	function externalLinks(model, frame, owners) {
		const [focus] = model.pinned;
		if (!focus) return [];
		const origin = owners.get(focus.id);
		if (!origin || !visible(origin, frame)) return [];
		const result = [];
		for (const link of model.incident.get(focus.id).slice(0, 80)) {
			const paper = link.source === focus ? link.target : link.source;
			const owner = owners.get(paper.id);
			if (owner && visible(owner, frame)) continue;
			const pos = model.groups.positions.get(paper.id);
			const target = paperPoint(paper, frame.x + pos.x * frame.k, frame.y + pos.y * frame.k);
			const [a, b] = link.source === focus ? [origin, target] : [target, origin];
			result.push({ a, b, count: 1, kind: link.kind });
		}
		return result;
	}

	// Collapse parallel links only if both endpoints and the direction agree.
	// Keep the full set in the model for exact neighbour inspection.
	function connections(model, owners, size, frame) {
		const pairs = new Map();
		for (const link of model.links) {
			const a = owners.get(link.s), b = owners.get(link.t);
			if (!a || !b || a === b) continue;
			if (frame && (!visible(a, frame) || !visible(b, frame))) continue;
			const key = a.id + ":" + b.id + ":" + link.kind;
			if (!pairs.has(key)) pairs.set(key, { key, a, b, count: 0, kind: link.kind });
			pairs.get(key).count++;
		}
		const rows = [...pairs.values()];
		rows.sort((a, b) => b.count - a.count || distance(a.a, a.b) - distance(b.a, b.b));
		const active = new Set(model.pinned.map(n => n.id));
		const keep = new Set(), result = [];
		// Compare relative strength to avoid making the largest group a
		// spurious hub simply because it has the most papers.
		if (frame) {
			const score = ({ count, a, b }) => count / Math.sqrt(a.count * b.count) / (180 + distance(a, b));
			rows.sort((a, b) => score(b) - score(a));
		}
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

	// A reading lens uses one actual work as its focus. Direct references
	// and citing papers stay on opposite sides, with the wider network behind.
	function lens(model, frame) {
		const centre = model.pinned[0] || (model.connected || model.ranked)[0];
		const papers = new Map([[centre.id, paperPoint(centre, frame.width / 2, frame.height / 2)]]);
		const focal = papers.get(centre.id);
		focal.r = 17;
		focal.focus = true;
		const guides = [];
		const links = model.incident.get(centre.id).filter(link => link.kind === "citation");
		const placed = new Set([centre.id]);
		for (const sign of [-1, 1]) {
			const side = links.filter(link => sign < 0 ? link.t === centre.id : link.s === centre.id);
			const neighbours = side.map(link => sign < 0 ? link.source : link.target)
				.sort((a, b) => importance(b) - importance(a));
			const limit = Math.max(4, Math.floor(frame.height / 64));
			const count = Math.min(neighbours.length, limit);
			for (const [i, node] of neighbours.slice(0, count).entries()) {
				if (placed.has(node.id)) continue;
				const angle = count <= 1 ? 0 : (i / (count - 1) - .5) * 2.14;
				const x = focal.x + sign * Math.cos(angle) * frame.width * .32;
				const y = focal.y + Math.sin(angle) * frame.height * .39;
				papers.set(node.id, paperPoint(node, x, y));
				placed.add(node.id);
			}
			const title = sign < 0 ? "References" : "Cited by";
			const shown = side.length > count ? count + " of " + side.length : String(side.length);
			guides.push({ text: title + "   " + shown, x: focal.x + sign * frame.width * .28, y: 29 });
		}
		const background = landmarks(model, frame);
		const points = [...papers.values()];
		for (const p of background.points) {
			if (!placed.has(p.id) && !points.some(other => distance(other, p) < 48)) {
				p.context = true;
				points.push(p);
			}
		}
		const direct = connections({ links, pinned: [centre] }, papers, points.length);
		return { points, links: direct, dust: background.dust.filter(p => !placed.has(p.id)), guides, focal };
	}

	window.CGGraphDetail = { landmarks, communities, lens, connections, importance, clamp, dotScale, labelPriority };
})();
