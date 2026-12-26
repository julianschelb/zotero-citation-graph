/* Citation Graph — analysis: what can be computed from the papers and their relations alone.
 *
 * Topic clusters (Louvain community detection on the weighted relations), their names (the terms
 * that set a cluster apart from the rest), citation depth, and the arrangements of the desk.
 * Pure functions without DOM or Zotero: the page loads this file with a <script>, and the tests
 * evaluate it in a separate JavaScript context.
 */

(function (root) {
	"use strict";

	const A = {};

	// ------------------------------------------------------------------ text
	const STOP = new Set(("a about above after again against all also am an and any are as at be because been before being below between both but by can could " +
		"did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no " +
		"nor not now of off on once only or other our ours out over own same she should so some such than that the their theirs them then there these they this those " +
		"through to too under until up very was we were what when where which while who whom why will with would you your yours " +
		// words every paper uses
		"paper papers approach approaches method methods methodology result results using use used uses based propose proposed proposes present presents presented show " +
		"shows shown study studies new novel towards toward via work works task tasks problem problems system systems model models modeling modelling data dataset datasets " +
		"analysis evaluation experiments experimental performance state art large small high low two three one first second however thus therefore also may can well " +
		"introduce introduces introduced provide provides different various several many much across within without given make makes made achieve achieves achieved " +
		"et al we our it its their").split(/\s+/));

	// Keep non-Latin scripts and combining marks intact when naming topics.
	function tokenize(text) {
		return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
			.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
	}

	function informative(word) {
		return (word.length > 2 || /\p{Script=Han}/u.test(word)) && !STOP.has(word) && /\p{L}/u.test(word);
	}

	A.words = function (text) {
		return tokenize(String(text || "")).filter(informative);
	};

	/** Unigrams and bigrams of a text; bigrams only from words that were adjacent in the text. */
	A.terms = function (text) {
		const out = new Set();
		for (const chunk of String(text || "").split(/[.,;:!?()[\]"–—。！？、]+/)) {
			const raw = tokenize(chunk);
			for (let i = 0; i < raw.length; i++) {
				const a = raw[i];
				const okA = informative(a);
				if (okA) out.add(a);
				const b = raw[i + 1];
				if (okA && b && informative(b)) out.add(`${a} ${b}`);
			}
		}
		return out;
	};

	// ------------------------------------------------------------------ communities
	/**
	 * Louvain community detection.
	 * @param {number} n - number of nodes (0 … n-1)
	 * @param {{s:number,t:number,w:number}[]} edges - undirected, weighted
	 * @returns {number[]} community of each node, numbered from 0 by size (largest first)
	 */
	A.louvain = function (n, edges) {
		let adj = Array.from({ length: n }, () => new Map());
		for (const e of edges) {
			if (e.s === e.t || !(e.w > 0)) continue;
			adj[e.s].set(e.t, (adj[e.s].get(e.t) || 0) + e.w);
			adj[e.t].set(e.s, (adj[e.t].get(e.s) || 0) + e.w);
		}
		let member = Array.from({ length: n }, (_, i) => i);      // original node -> node of the current level
		for (let level = 0; level < 12; level++) {
			const { part, moved, count } = localMove(adj);
			member = member.map(c => part[c]);
			if (!moved || count === adj.length) break;
			adj = aggregate(adj, part, count);
		}
		// Number the communities by size, ties by their smallest member, so the result is stable
		const sizes = new Map();
		member.forEach((c, i) => {
			if (!sizes.has(c)) sizes.set(c, { size: 0, first: i });
			sizes.get(c).size++;
		});
		const order = [...sizes.entries()].sort((a, b) => b[1].size - a[1].size || a[1].first - b[1].first).map(([c]) => c);
		const rank = new Map(order.map((c, i) => [c, i]));
		return member.map(c => rank.get(c));
	};

	function localMove(adj) {
		const n = adj.length;
		// Weighted degree of each node, and twice the total graph weight.
		const degree = adj.map((neighbours) => {
			let total = 0;
			for (const weight of neighbours.values()) total += weight;
			return total;
		});
		const totalWeight = degree.reduce((sum, weight) => sum + weight, 0);
		const community = Array.from({ length: n }, (_, i) => i);
		const communityDegree = degree.slice();
		let moved = false;
		if (totalWeight > 0) {
			for (let pass = 0; pass < 50; pass++) {
				let changed = false;
				for (let i = 0; i < n; i++) {
					const own = community[i];
					const weightTo = new Map();
					for (const [j, w] of adj[i]) {
						if (j === i) continue;
						weightTo.set(community[j], (weightTo.get(community[j]) || 0) + w);
					}
					communityDegree[own] -= degree[i];
					let best = own;
					let bestGain = (weightTo.get(own) || 0) - communityDegree[own] * degree[i] / totalWeight;
					for (const [c, w] of weightTo) {
						const gain = w - communityDegree[c] * degree[i] / totalWeight;
						if (gain > bestGain + 1e-12 || (Math.abs(gain - bestGain) <= 1e-12 && c < best)) {
							best = c;
							bestGain = gain;
						}
					}
					communityDegree[best] += degree[i];
					if (best !== own) {
						community[i] = best;
						changed = true;
						moved = true;
					}
				}
				if (!changed) break;
			}
		}
		const ids = new Map();
		const part = community.map((c) => {
			if (!ids.has(c)) ids.set(c, ids.size);
			return ids.get(c);
		});
		return { part, moved, count: ids.size };
	}

	function aggregate(adj, part, count) {
		const out = Array.from({ length: count }, () => new Map());
		adj.forEach((m, i) => {
			for (const [j, w] of m) out[part[i]].set(part[j], (out[part[i]].get(part[j]) || 0) + w);
		});
		return out;
	}

	/**
	 * Topic clusters of a set of papers.
	 * @param {object[]} nodes - { id, title, abstract }
	 * @param {object} relations - { citation: [{s,t}], coupling: [{s,t,w}], coauthor: [{s,t,n}] }
	 * @returns {{ of: Map<string, number>, clusters: { index, ids, label }[] }}
	 *     papers without any relation form no cluster of their own: they share the last one ("Unconnected")
	 */
	A.clusters = function (nodes, relations, { minSize = 2, maxClusters = 10 } = {}) {
		const index = new Map(nodes.map((n, i) => [n.id, i]));
		const edges = [];
		const add = (list, weight) => {
			for (const e of list || []) {
				if (index.has(e.s) && index.has(e.t)) edges.push({ s: index.get(e.s), t: index.get(e.t), w: weight(e) });
			}
		};
		add(relations.citation, () => 1);
		add(relations.coupling, e => 0.5 + 4 * (e.w || 0));       // shared references say "same topic" at least as loudly as a citation
		add(relations.coauthor, () => 0.25);
		add(relations.manual, () => 1.5);
		let comm = A.louvain(nodes.length, edges);
		// Small communities and papers without relations are gathered in one "unconnected" cluster
		const size = new Map();
		comm.forEach(c => size.set(c, (size.get(c) || 0) + 1));
		const keep = [...size.entries()].filter(([, s]) => s >= minSize).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, maxClusters).map(([c]) => c);
		const rank = new Map(keep.map((c, i) => [c, i]));
		const rest = keep.length;
		comm = comm.map(c => (rank.has(c) ? rank.get(c) : rest));
		const clusters = [];
		for (let c = 0; c <= rest; c++) {
			const ids = nodes.filter((n, i) => comm[i] === c).map(n => n.id);
			if (ids.length) clusters.push({ index: c, ids, label: "" });
		}
		const labels = A.labels(nodes, comm, clusters.length);
		clusters.forEach((cl) => {
			cl.label = cl.index === rest && keep.length ? "Unconnected" : labels[cl.index] || `Topic ${cl.index + 1}`;
		});
		return { of: new Map(nodes.map((n, i) => [n.id, comm[i]])), clusters };
	};

	/**
	 * A name for each cluster: the terms its papers share and the other clusters lack
	 * (document frequency inside the cluster against the whole set, titles counting three times).
	 */
	A.labels = function (nodes, comm, count) {
		const docs = nodes.map(n => ({ title: A.terms(n.title), body: A.terms(n.abstract) }));
		const df = new Map();
		docs.forEach((d) => {
			for (const t of new Set([...d.title, ...d.body])) df.set(t, (df.get(t) || 0) + 1);
		});
		const N = nodes.length;
		const out = [];
		for (let c = 0; c < count + 1; c++) {
			const members = docs.filter((d, i) => comm[i] === c);
			if (!members.length) continue;
			const score = new Map();
			for (const d of members) {
				for (const t of d.title) score.set(t, (score.get(t) || 0) + 3);
				for (const t of d.body) if (!d.title.has(t)) score.set(t, (score.get(t) || 0) + 1);
			}
			let best = [];
			for (const [t, s] of score) {
				const inside = members.filter(d => d.title.has(t) || d.body.has(t)).length;
				if (inside < Math.min(2, members.length)) continue;                 // one paper's wording is not a topic
				const outside = (df.get(t) || 0) - inside;
				const distinct = Math.log((N + 1) / (outside + 1));
				const coverage = inside / members.length;
				const bigram = t.includes(" ") ? 1.6 : 1;
				best.push([t, s / (3 * members.length) * distinct * (0.4 + coverage) * bigram]);
			}
			best.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
			// Two terms, the second one not a part of the first
			const picked = [];
			for (const [t] of best) {
				if (picked.some(p => p.includes(t) || t.includes(p) || p.split(" ").some(w => t.split(" ").includes(w)))) continue;
				picked.push(t);
				if (picked.length === 2) break;
			}
			out[c] = picked.map(t => t.replace(/\b[a-z]/g, ch => ch.toUpperCase())).join(" · ");
		}
		return out;
	};

	// ------------------------------------------------------------------ citation depth
	/**
	 * How far down the line of descent a paper sits: 0 for papers that build on nothing in the set,
	 * 1 + the deepest paper it builds on otherwise. Citations of a newer paper by an older one
	 * (data errors, preprints) are ignored, which also keeps the walk free of cycles.
	 * @param {object[]} nodes - { id, year }
	 * @param {{s:string,t:string}[]} citations - t builds on s
	 * @returns {Map<string, number>}
	 */
	A.depths = function (nodes, citations) {
		const year = new Map(nodes.map(n => [n.id, n.year || 0]));
		const order = nodes.slice().sort((a, b) => (a.year || 0) - (b.year || 0) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
		const pos = new Map(order.map((n, i) => [n.id, i]));
		const parents = new Map(nodes.map(n => [n.id, []]));
		for (const e of citations || []) {
			if (!pos.has(e.s) || !pos.has(e.t) || e.s === e.t) continue;
			if (pos.get(e.s) < pos.get(e.t) && year.get(e.s) <= year.get(e.t)) parents.get(e.t).push(e.s);
		}
		const depth = new Map();
		for (const n of order) {
			let d = 0;
			for (const p of parents.get(n.id)) d = Math.max(d, depth.get(p) + 1);
			depth.set(n.id, d);
		}
		return depth;
	};

	// ------------------------------------------------------------------ arrangements of the desk
	/**
	 * Places groups of cards as titled blocks, the cards of a block in a grid, the blocks in rows —
	 * in the order given, and so that the whole has roughly the shape of the window (`aspect`,
	 * width / height): the number of card rows per block and the width at which the rows of blocks
	 * wrap are chosen for the largest scale at which everything fits.
	 * @param {{ title: string, ids: string[] }[]} groups
	 * @param {object} size - { w, h: card; gap: between cards; pad, head: of a block; between: blocks; aspect }
	 * @returns {{ positions: Map<string, {x, y}>, frames: { title, x, y, w, h }[] }} frames in the order of the non-empty groups
	 */
	A.blocks = function (groups, { w = 160, h = 268, gap = 18, pad = 20, head = 46, between = 44, aspect = 1.4 } = {}) {
		const filled = groups.filter(g => g.ids.length);
		let best = null;
		for (let rows = 1; rows <= 8; rows++) {
			const sized = filled.map((g) => {
				// at least two cards wide, so that the name of the block has room
				const cols = Math.max(Math.min(2, g.ids.length), Math.ceil(g.ids.length / rows)), used = Math.ceil(g.ids.length / cols);
				return { g, cols, fw: pad * 2 + cols * w + (cols - 1) * gap, fh: head + pad + used * h + (used - 1) * gap + pad };
			});
			if (!sized.length) break;
			const min = Math.max(...sized.map(s => s.fw)), sum = sized.reduce((a, s) => a + s.fw + between, 0);
			for (let i = 0; i <= 16; i++) {
				const layout = shelves(sized, min + (sum - min) * i / 16, between);
				const scale = Math.min(aspect / layout.w, 1 / layout.h);
				if (!best || scale > best.scale * 1.0001) best = { scale, layout, sized };
			}
		}
		const positions = new Map(), frames = [];
		if (!best) return { positions, frames };
		best.sized.forEach((s, i) => {
			const { x, y } = best.layout.at[i];
			frames.push({ title: s.g.title, x, y, w: s.fw, h: s.fh });
			s.g.ids.forEach((id, j) => positions.set(id, { x: x + pad + (j % s.cols) * (w + gap), y: y + head + pad + Math.floor(j / s.cols) * (h + gap) }));
		});
		return { positions, frames };
	};

	function shelves(sized, width, between) {
		const at = [];
		let x = 0, y = 0, rowH = 0, w = 0;
		for (const s of sized) {
			if (x > 0 && x + s.fw > width + 0.5) {
				x = 0;
				y += rowH + between;
				rowH = 0;
			}
			at.push({ x, y });
			x += s.fw + between;
			w = Math.max(w, x - between);
			rowH = Math.max(rowH, s.fh);
		}
		return { at, w, h: y + rowH };
	}

	/** One column per key (a year, a depth), the cards of a column stacked; columns left to right. */
	A.columns = function (columns, { w = 160, h = 268, gap = 18, head = 52, wrap = 6 } = {}) {
		const positions = new Map(), labels = [];
		let x = 0;
		for (const col of columns) {
			if (!col.ids.length) continue;
			const lanes = Math.ceil(col.ids.length / wrap);
			labels.push({ title: col.title, x, y: 0, w: lanes * (w + gap) - gap });
			col.ids.forEach((id, i) => {
				positions.set(id, { x: x + Math.floor(i / wrap) * (w + gap), y: head + (i % wrap) * (h + gap) });
			});
			x += lanes * (w + gap) + gap * 2;
		}
		return { positions, labels };
	};

	if (typeof module !== "undefined" && module.exports) module.exports = A;
	else root.CGAnalysis = A;
})(typeof window !== "undefined" ? window : this);
