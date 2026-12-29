/* Group papers for a distant view. The layout receives references to the
 * original nodes so zooming, selection and the Zotero pane share identities. */
(function () {
	"use strict";

	const groupLimit = 20;
	const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
	const byID = (a, b) => Number(a.id) - Number(b.id) || compare(a.id, b.id);

	// Louvain considers citations in either direction evidence of proximity.
	// Stable indexing and edge order keep ties independent of the input order.
	function citationEdges(papers, links) {
		const index = new Map(papers.map((node, i) => [node.id, i]));
		const edges = [];
		for (const { s, t } of links) {
			const source = index.get(s), target = index.get(t);
			if (source == null || target == null || source === target) continue;
			edges.push({ s: Math.min(source, target), t: Math.max(source, target), w: 1 });
		}
		return edges.sort((a, b) => a.s - b.s || a.t - b.t);
	}

	function dominantFolder(members) {
		const counts = new Map();
		let largest = 0, name = "";
		for (const paper of members) {
			if (!paper.group) continue;
			const count = (counts.get(paper.group) || 0) + 1;
			counts.set(paper.group, count);
			if (count > largest) {
				largest = count;
				name = paper.group;
			}
		}
		return name;
	}

	// A star, a single large collection or a library without links can give
	// us one enormous cluster. Subdivide only such outliers, keeping nearby
	// titles in the same folder together when citations cannot separate them.
	function splitLarge(members, size) {
		if (size <= 100 || members.length <= size / 8) return [members];
		const pieces = Math.ceil(members.length * 14 / size);
		members.sort((a, b) => compare(a.group, b.group) || compare(a.title, b.title) || byID(a, b));
		return Array.from({ length: pieces }, (_, i) =>
			members.slice(Math.round(i * members.length / pieces), Math.round((i + 1) * members.length / pieces)));
	}

	function communities(papers, edges) {
		const labels = edges.length ? window.CGAnalysis.louvain(papers.length, edges) : [];
		const connected = new Set();
		for (const { s, t } of edges) {
			connected.add(s);
			connected.add(t);
		}
		// Isolated papers have no community evidence. If many are unlinked,
		// give their collections space. Otherwise fold them in individually.
		const byFolder = connected.size < papers.length * .75;
		const buckets = new Map();
		for (const [i, paper] of papers.entries()) {
			const key = connected.has(i) ? labels[i] : byFolder ? "folder:" + paper.group : "paper:" + i;
			if (!buckets.has(key)) buckets.set(key, []);
			buckets.get(key).push(paper);
		}
		const parts = [...buckets.values()].flatMap(members => splitLarge(members, papers.length));
		return parts.sort((a, b) => b.length - a.length || byID(a[0], b[0]));
	}

	// Only the smaller communities need votes. As each one joins an anchor,
	// later neighbours can follow it even without a direct edge to the anchor.
	function attach(parts, papers, edges, count) {
		const anchors = parts.slice(0, count).map(members => ({ members, folder: dominantFolder(members) }));
		const owner = new Map();
		const neighbours = new Map();
		for (const [index, members] of parts.entries()) {
			const part = { anchor: anchors[index] };
			if (!part.anchor) neighbours.set(part, members);
			for (const paper of members) owner.set(paper, part);
		}
		for (const { s, t } of edges) {
			const left = owner.get(papers[s]), right = owner.get(papers[t]);
			if (left === right) continue;
			if (!left.anchor) (left.links ||= []).push(right);
			if (!right.anchor) (right.links ||= []).push(left);
		}
		for (const [part, members] of neighbours) {
			const votes = new Map();
			for (const { anchor } of part.links || []) {
				if (anchor) votes.set(anchor, (votes.get(anchor) || 0) + 1);
			}
			const folder = dominantFolder(members);
			const capacity = Math.ceil(2 * papers.length / count);
			part.anchor = closest(anchors, votes, folder, capacity - members.length);
			for (const member of members) part.anchor.members.push(member);
		}
		return anchors.map(anchor => anchor.members);
	}

	function closest(anchors, votes, folder, capacity) {
		const available = anchors.filter(anchor => anchor.members.length <= capacity);
		const choices = available.length ? available : anchors;
		return choices.reduce((best, next) => {
			const difference = (votes.get(next) || 0) - (votes.get(best) || 0);
			if (difference) return difference > 0 ? next : best;
			if (next.folder !== best.folder) {
				if (folder === next.folder) return next;
				if (folder === best.folder) return best;
			}
			return next.members.length < best.members.length ? next : best;
		});
	}

	function describe(groups) {
		const names = new Set();
		return groups.map(members => {
			members.sort(byID);
			const folder = dominantFolder(members) || "Unfiled";
			const label = folder.length > 24 ? folder.slice(0, 23).trimEnd() + "…" : folder;
			let name = label, suffix = 2;
			while (names.has(name)) name = label + " " + suffix++;
			names.add(name);
			return { id: "community-" + members[0].id, members, name };
		});
	}

	function build(nodes, links = []) {
		if (!nodes.length) return [];
		const papers = [...nodes].sort(byID);
		const edges = citationEdges(papers, links);
		const parts = communities(papers, edges);
		const substantial = parts.filter(members => members.length >= papers.length / 50);
		const count = Math.min(groupLimit, parts.length, Math.max(12, substantial.length));
		const groups = parts.length > count ? attach(parts, papers, edges, count) : parts;
		// The renderer scales the other circles against the largest one.
		return describe(groups.sort((a, b) => b.length - a.length));
	}

	window.CGCitationCommunities = { build };
})();
