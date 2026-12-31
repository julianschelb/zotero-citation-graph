/* Structured graph layouts. Only visible papers participate. Each layout sets
 * their current x/y and returns the geometry for its guides in world units.
 * The manually arranged graph's saved positions are never used as scratch space.
 */

(function () {
	"use strict";

	const turn = Math.PI * 2;

	/** Match the order and colours in the sidebar, omitting empty groups. */
	function visibleGroups(nodes, groups) {
		const byKey = new Map(groups.map(group => [group.key, { group, members: [] }]));
		for (const node of nodes) byKey.get(node.g).members.push(node);
		return [...byKey.values()].filter(entry => entry.members.length);
	}

	/** Small groups sit on one ring. Add concentric rings as the group grows
	 * so the distance between adjacent papers stays roughly constant. */
	function placeRings(members) {
		let radius = 0;
		for (let start = 0, ring = 1; start < members.length; ring++) {
			const count = Math.min(10 * ring, members.length - start);
			radius = ring === 1 ? 23 + count * 3.5 : radius + 52;
			if (members.length === 1) radius = 0;
			for (let i = 0; i < count; i++) {
				const angle = turn * i / count;
				members[start + i].x = radius * Math.sin(angle);
				members[start + i].y = -radius * Math.cos(angle) * 0.95;
			}
			start += count;
		}
		return radius;
	}

	function neighborhoods(nodes, groups, aspect) {
		const clusters = visibleGroups(nodes, groups);
		const rows = Math.ceil(clusters.length / Math.ceil(Math.sqrt(clusters.length * aspect)));
		const columns = Math.ceil(clusters.length / rows);
		const circles = [];
		let top = 0;
		for (let row = 0; row < rows; row++) {
			const entries = clusters.slice(row * columns, (row + 1) * columns);
			const radii = entries.map(({ members }) => placeRings(members));
			const height = Math.max(315, 2 * Math.max(...radii) + 205);
			const widths = radii.map(radius => Math.max(290, 2 * radius + 180));
			let left = -widths.reduce((sum, width) => sum + width, 0) / 2;
			entries.forEach(({ group, members }, index) => {
				const x = left + widths[index] / 2;
				const y = top + height / 2;
				for (const node of members) {
					node.x += x;
					node.y += y;
				}
				circles.push({ group, x, y, radius: radii[index] });
				left += widths[index];
			});
			top += height;
		}
		return { circles };
	}

	/** Angles are clockwise from twelve o'clock. Links between two groups share
	 * control points, except for very wide sectors where we fan them out a bit. */
	function wheel(nodes, groups) {
		const clusters = visibleGroups(nodes, groups);
		const radius = Math.max(340, 5 * nodes.length);
		const gap = Math.min(0.09, Math.PI / (3 * clusters.length));
		const step = (turn - gap * clusters.length) / nodes.length;
		const arcs = [];
		const spokes = new Map();
		let start = 0;
		for (const { group, members } of clusters) {
			members.sort((a, b) => (a.year || 0) - (b.year || 0) || a.label.localeCompare(b.label));
			const end = start + step * members.length;
			const middle = (start + end) / 2;
			members.forEach((node, index) => {
				const angle = start + step * (index + 0.5);
				const control = end - start > Math.PI ? (angle + middle) / 2 : middle;
				node.x = radius * Math.sin(angle);
				node.y = -radius * Math.cos(angle);
				spokes.set(node, { angle, x: Math.sin(control), y: -Math.cos(control) });
			});
			arcs.push({ group, startAngle: start, endAngle: end });
			start = end + gap;
		}
		return { arcs, spokes, radius };
	}

	/** Trim both ends along the curve's tangents so arrowheads point at the dot. */
	function wheelPath({ spokes, radius }, link, zoom, dotScale) {
		const { source, target } = link;
		const controlRadius = radius * zoom * (source.g === target.g ? 0.62 : 0.32);
		function endpoint(node, gap) {
			const spoke = spokes.get(node);
			const cx = spoke.x * controlRadius, cy = spoke.y * controlRadius;
			const x = node.x * zoom, y = node.y * zoom;
			const dx = cx - x, dy = cy - y;
			const trim = Math.min(1, (node._r * dotScale + gap) / Math.hypot(dx, dy));
			return { point: `${x + trim * dx},${y + trim * dy}`, control: `${cx},${cy}` };
		}
		const from = endpoint(source, 1);
		const to = endpoint(target, link.kind === "citation" ? 4 : 1);
		return `M${from.point} C${from.control} ${to.control} ${to.point}`;
	}

	function focalPaper(nodes, links, anchor) {
		const chosen = nodes.find(node => node.key === anchor);
		if (chosen) return chosen;
		const degree = new Map(nodes.map(node => [node, 0]));
		for (const { source, target } of links) {
			degree.set(source, degree.get(source) + 1);
			degree.set(target, degree.get(target) + 1);
		}
		return nodes.reduce((best, node) => {
			const difference = degree.get(node) - degree.get(best);
			return difference > 0 || (difference === 0 && node.local > best.local) ? node : best;
		});
	}

	function pathways(nodes, links, anchor, aspect) {
		const focal = focalPaper(nodes, links, anchor);
		const direct = new Set();
		for (const { source, target } of links) {
			if (source === focal) direct.add(target);
			if (target === focal) direct.add(source);
		}
		const related = [], others = [];
		for (const node of nodes) {
			if (node !== focal) (direct.has(node) ? related : others).push(node);
		}
		focal.x = 0;
		focal.y = 0;
		const headings = [{ x: focal.x, title: "Focal paper" }];
		const maxRows = Math.max(12, Math.ceil(Math.sqrt(nodes.length * 4 / aspect)));
		// Record the tightest pair once per layout. At low zoom a fixed minimum
		// dot size can otherwise exceed the distance between successive rows.
		let maxDotScalePerZoom = Infinity;
		let left = 290;
		function columns(papers, title, spacing) {
			if (!papers.length) return;
			papers.sort((a, b) => b.local - a.local || String(a.id).localeCompare(String(b.id)));
			const count = Math.ceil(papers.length / maxRows);
			const rows = Math.ceil(papers.length / count);
			headings.push({ x: left + (count - 1) * 120, title });
			papers.forEach((node, index) => {
				const column = Math.floor(index / rows);
				const inColumn = Math.min(rows, papers.length - column * rows);
				node.x = left + column * 240;
				node.y = (index % rows - (inColumn - 1) / 2) * spacing;
				if (index % rows > 0) {
					// Leave room for both strokes and a gap after pixel rounding.
					const pairWithBorder = papers[index - 1]._r + node._r + 4;
					maxDotScalePerZoom = Math.min(maxDotScalePerZoom, spacing / pairWithBorder);
				}
			});
			left += count * 240 + 10;
		}
		columns(related, "Directly connected", 64);
		columns(others, "Other papers", 49);
		return { focal, headings, maxDotScalePerZoom };
	}

	function arrange(name, { nodes, links, groups, anchor, aspect = 1.4 }) {
		if (!nodes.length) return null;
		// During tab switches a hidden stage may report zero dimensions.
		aspect = Math.max(0.5, Math.min(3, aspect || 1.4));
		switch (name) {
			case "neighborhoods": return neighborhoods(nodes, groups, aspect);
			case "wheel": return wheel(nodes, groups);
			case "pathways": return pathways(nodes, links, anchor, aspect);
			default: return null;
		}
	}

	window.CGGraphLayouts = { arrange, wheelPath };
})();
