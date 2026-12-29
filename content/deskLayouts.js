/* Arrange cards without touching the DOM. Computed layouts use item IDs.
 * Stored layouts use Zotero keys, which survive closing and reopening a tab. */
(function () {
	"use strict";

	const cardSize = { w: 160, h: 268 };
	const noteWidth = 180;
	const colours = [
		"--tag-blue", "--tag-orange", "--tag-green", "--tag-red", "--tag-purple", "--tag-yellow",
		"--tag-teal", "--tag-magenta", "--tag-gray", "--tag-plum", "--tag-indigo"
	];

	// Index once so even a chain with one paper per column takes a single pass.
	function groupIDs(papers, keyOf) {
		const groups = new Map();
		for (const paper of papers) {
			const key = keyOf(paper);
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(paper.id);
		}
		return groups;
	}

	function columnGroups(order, papers, citations) {
		if (order === "year") {
			const years = groupIDs(papers, item => item.year || 0);
			return [...years.keys()].sort((a, b) => a - b)
				.map(year => ({ title: year ? String(year) : "No Year", ids: years.get(year) }));
		}

		// Isolated papers have no meaningful depth. Give them a final column.
		const linked = papers.filter(item => item.local || item.builds);
		const unlinked = papers.filter(item => !item.local && !item.builds);
		const depths = window.CGAnalysis.depths(linked, citations);
		linked.sort((a, b) => b.local - a.local);
		const levels = groupIDs(linked, item => depths.get(item.id));
		const columns = [...levels.keys()].sort((a, b) => a - b).map(depth => ({
			title: depth === 0 ? "Starting Points" : `Step ${depth + 1}`,
			ids: levels.get(depth)
		}));
		if (unlinked.length) columns.push({ title: "No Links Here", ids: unlinked.map(item => item.id) });
		return columns;
	}

	function frameGroups(papers, collections, topics) {
		const ids = groupIDs(papers, paper => topics ? topics.of.get(paper.id) : paper.group);
		if (topics) {
			return topics.clusters.map((cluster, index) => ({
				title: cluster.label,
				colour: cluster.label === "Unconnected" ? "--tag-gray" : colours[index % colours.length],
				ids: ids.get(cluster.index) || []
			}));
		}
		return collections.map((title, index) => ({
			title, colour: colours[index % colours.length], ids: ids.get(title) || []
		}));
	}

	function create(order, { papers, data, topics, bounds, newID }) {
		const sorted = papers.slice().sort((a, b) => (a.year || 0) - (b.year || 0) || a.label.localeCompare(b.label));
		if (order === "year" || order === "depth") {
			const columns = columnGroups(order, sorted, data.relations.citation);
			const { positions, labels } = window.CGAnalysis.columns(columns, cardSize);
			return { positions, frames: [], labels: labels.map(label => ({ id: newID(), ...label })) };
		}

		const groups = frameGroups(sorted, data.groups, topics).filter(group => group.ids.length);
		const { width, height } = bounds || { width: 1200, height: 800 };
		const aspect = width > 50 && height > 50 ? Math.max(0.7, Math.min(2.6, width / height)) : 1.4;
		const { positions, frames } = window.CGAnalysis.blocks(groups, { ...cardSize, gap: 16, pad: 16, between: 28, aspect });
		return {
			positions, labels: [],
			frames: frames.map((frame, index) => ({ id: newID(), colour: groups[index].colour, auto: true, ...frame }))
		};
	}

	// Move personal notes and groups aside only where the new layout covers them.
	function moveOverlaps(desk, positions, noteHeight) {
		if (!positions.size) return;
		const cards = [...positions.values()];
		const left = Math.min(...cards.map(card => card.x)) - 30;
		const top = Math.min(...cards.map(card => card.y)) - 80;
		const right = Math.max(...cards.map(card => card.x)) + cardSize.w + 30;
		const bottom = Math.max(...cards.map(card => card.y)) + cardSize.h + 30;
		let nextTop = top + 80;
		for (const item of [...desk.notes, ...desk.frames]) {
			const height = item.h || noteHeight(item);
			if (item.x >= right || item.x + (item.w || noteWidth) <= left) continue;
			if (item.y >= bottom || item.y + height <= top) continue;
			item.x = Math.round(right + 40);
			item.y = Math.round(nextTop);
			nextTop += height + 24;
		}
	}

	function apply(desk, papers, { positions, frames, labels }, noteHeight) {
		for (const paper of papers) {
			const position = positions.get(paper.id);
			if (position) {
				const card = desk.cards[paper.key] ??= {};
				card.x = Math.round(position.x);
				card.y = Math.round(position.y);
			}
			if (desk.cards[paper.key]) delete desk.cards[paper.key].fresh;
		}
		desk.frames = desk.frames.filter(frame => !frame.auto);
		moveOverlaps(desk, positions, noteHeight);
		desk.frames.push(...frames);
		desk.labels = labels;
	}

	function remember(desk) {
		return {
			cards: Object.fromEntries(Object.entries(desk.cards).map(([key, { x, y }]) => [key, { x, y }])),
			notes: desk.notes.map(({ id, x, y }) => ({ id, x, y })),
			frames: desk.frames.map(frame => ({ ...frame })),
			labels: desk.labels || []
		};
	}

	function restore(desk) {
		// Restore positions only. Keep page turns, edits and deletions made since sorting.
		const saved = desk.own;
		for (const [key, card] of Object.entries(saved.cards || {})) {
			if (desk.cards[key]) Object.assign(desk.cards[key], { x: card.x, y: card.y });
		}
		for (const field of ["notes", "frames"]) {
			const places = new Map((saved[field] || []).map(item => [item.id, item]));
			for (const item of desk[field]) {
				const position = places.get(item.id);
				if (position) Object.assign(item, { x: position.x, y: position.y });
			}
		}
		const automatic = (saved.frames || []).filter(frame => frame.auto);
		desk.frames = desk.frames.filter(frame => !frame.auto).concat(automatic.map(frame => ({ ...frame })));
		desk.labels = saved.labels || [];
		desk.arranged = null;
	}

	window.CGDeskLayouts = { cardSize, noteWidth, columnGroups, create, apply, remember, restore };
})();
