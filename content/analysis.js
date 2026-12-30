/* Analysis of papers and their relationships.
 *
 * Topic clusters (Louvain community detection on the weighted relations), their names (the terms
 * that set a cluster apart from the rest), citation depth, and the arrangements of the desk.
 * Pure functions without DOM or Zotero: the page loads this file with a <script>, and the tests
 * evaluate it in a separate JavaScript context.
 */

(function (root) {
	"use strict";

	const analysis = {};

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

	analysis.words = function (text) {
		return tokenize(String(text || "")).filter(informative);
	};

	/** Unigrams and bigrams of a text; bigrams only from words that were adjacent in the text. */
	analysis.terms = function (text) {
		const out = new Set();
		for (const chunk of String(text || "").split(/[.,;:!?()[\]"–\u2014。！？、]+/)) {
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
	analysis.louvain = function (n, edges) {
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

	function localMove(adjacency) {
		const nodeCount = adjacency.length;
		// Weighted degree of each node, and twice the total graph weight.
		const degree = adjacency.map((neighbours) => {
			let total = 0;
			for (const weight of neighbours.values()) total += weight;
			return total;
		});
		const totalWeight = degree.reduce((sum, weight) => sum + weight, 0);
		const community = Array.from({ length: nodeCount }, (_, i) => i);
		const communityDegree = degree.slice();
		let moved = false;
		// Without links every node stays in its own community.
		if (!totalWeight) return { part: community, moved, count: nodeCount };
		for (let pass = 0; pass < 50; pass++) {
			let changed = false;
			for (let index = 0; index < nodeCount; index++) {
				const own = community[index];
				const weightTo = new Map();
				for (const [neighbor, w] of adjacency[index]) {
					if (neighbor === index) continue;
					weightTo.set(community[neighbor], (weightTo.get(community[neighbor]) || 0) + w);
				}
				communityDegree[own] -= degree[index];
				let best = own;
				let bestGain = (weightTo.get(own) || 0) - communityDegree[own] * degree[index] / totalWeight;
				for (const [c, w] of weightTo) {
					const gain = w - communityDegree[c] * degree[index] / totalWeight;
					if (gain > bestGain + 1e-12 || (Math.abs(gain - bestGain) <= 1e-12 && c < best)) {
						best = c;
						bestGain = gain;
					}
				}
				communityDegree[best] += degree[index];
				if (best !== own) {
					community[index] = best;
					changed = true;
					moved = true;
				}
			}
			if (!changed) break;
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
	 * @returns {{ of: Map<string, number>, clusters: { index, ids, label, rest }[] }}
	 *     papers without any relation form no cluster of their own: they share the last one, marked `rest`.
	 *     It is called "Unconnected", or "Other Topics" once it also holds the topics beyond maxClusters.
	 */
	analysis.clusters = function (nodes, relations, { minSize = 2, maxClusters = 10 } = {}) {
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
		let comm = analysis.louvain(nodes.length, edges);
		// Small communities and papers without relations are gathered in one last cluster
		const size = new Map();
		comm.forEach(c => size.set(c, (size.get(c) || 0) + 1));
		const topics = [...size.entries()].filter(([, s]) => s >= minSize).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([c]) => c);
		const keep = topics.slice(0, maxClusters);
		const rank = new Map(keep.map((c, i) => [c, i]));
		const rest = keep.length;
		comm = comm.map(c => (rank.has(c) ? rank.get(c) : rest));
		const clusters = [];
		for (let c = 0; c <= rest; c++) {
			const ids = nodes.filter((n, i) => comm[i] === c).map(n => n.id);
			if (ids.length) clusters.push({ index: c, ids, label: "", rest: c === rest && keep.length > 0 });
		}
		const labels = analysis.labels(nodes, comm, clusters.length);
		const restLabel = topics.length > keep.length ? "Other Topics" : "Unconnected";
		clusters.forEach((cl) => {
			cl.label = cl.rest ? restLabel : labels[cl.index] || `Topic ${cl.index + 1}`;
		});
		return { of: new Map(nodes.map((n, i) => [n.id, comm[i]])), clusters };
	};

	/** Count each term once per paper, giving title words triple weight.
	 * Keeping coverage with the score avoids rescanning every abstract for every term. */
	analysis.labels = function (papers, clusterByPaperIndex, count) {
		const clusters = new Map();
		const documentFrequency = new Map();
		for (const [index, paper] of papers.entries()) {
			const cluster = clusterByPaperIndex[index];
			if (!clusters.has(cluster)) clusters.set(cluster, { size: 0, terms: new Map() });
			const group = clusters.get(cluster);
			group.size++;

			const title = analysis.terms(paper.title);
			const body = analysis.terms(paper.abstract);
			for (const term of title) countTerm(term, 3, group.terms, documentFrequency);
			for (const term of body) {
				if (!title.has(term)) countTerm(term, 1, group.terms, documentFrequency);
			}
		}

		// Once global frequencies are known we can distinguish shared vocabulary
		// from words that characterize a single cluster.
		const labels = [];
		for (const [index, group] of clusters) {
			if (index <= count) labels[index] = nameCluster(group, documentFrequency, papers.length);
		}
		return labels;
	};

	function countTerm(term, weight, terms, documentFrequency) {
		if (!terms.has(term)) terms.set(term, { papers: 0, score: 0 });
		const counts = terms.get(term);
		counts.papers++;
		counts.score += weight;
		documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1);
	}

	function nameCluster({ size, terms }, documentFrequency, totalPapers) {
		const ranked = [];
		for (const [term, { papers, score }] of terms) {
			// A single paper's wording only qualifies in a one-paper cluster.
			if (papers < Math.min(2, size)) continue;
			const outside = documentFrequency.get(term) - papers;
			const distinct = Math.log((totalPapers + 1) / (outside + 1));
			const coverage = papers / size;
			const bigram = term.includes(" ") ? 1.6 : 1;
			const weight = score / (3 * size) * distinct * (0.4 + coverage) * bigram;
			ranked.push({ term, weight });
		}
		ranked.sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term));

		// A second phrase adds information only if it uses different words.
		const picked = [];
		for (const { term } of ranked) {
			if (picked.some(other => sharesWords(term, other))) continue;
			picked.push(term);
			if (picked.length === 2) break;
		}
		// \b only knows ASCII words and would put a capital after every ß or ł.
		return picked.map(term => term.replace(/(^| )\p{Ll}/gu, start => start.toUpperCase())).join(" · ");
	}

	function sharesWords(term, other) {
		return term.includes(other) || other.includes(term) || other.split(" ").some(word => term.split(" ").includes(word));
	}

	// ------------------------------------------------------------------ citation depth
	/**
	 * Papers with no references in the set have depth 0. For other papers, the depth
	 * is one more than the maximum depth of their references. Citations of a newer paper by an older one
	 * (data errors, preprints) are ignored, which also keeps the walk free of cycles.
	 * @param {object[]} nodes - { id, year }
	 * @param {{s:string,t:string}[]} citations - t cites s
	 * @returns {Map<string, number>}
	 */
	analysis.depths = function (nodes, citations) {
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
	 * Places each group in a titled grid. Grids fill rows in the order given.
	 * Choose the grid heights and row breaks that fit all groups into the
	 * window at the largest scale for its aspect ratio (width / height).
	 * @param {{ title: string, ids: string[] }[]} groups
	 * @param {object} size - { w, h: card; gap: between cards; pad, head: of a block; between: blocks; aspect }
	 * @returns {{ positions: Map<string, {x, y}>, frames: { title, x, y, w, h }[] }} frames in the order of the non-empty groups
	 */
	analysis.blocks = function (groups, { w = 160, h = 268, gap = 18, pad = 20, head = 46, between = 44, aspect = 1.4 } = {}) {
		const filled = groups.filter(g => g.ids.length);
		// Keep the familiar small grids. For a large group also try row counts
		// around the aspect-matched rectangle instead of making a long strip.
		const candidates = new Set([1, 2, 3, 4, 5, 6, 7, 8]);
		const largest = Math.max(0, ...filled.map(group => group.ids.length));
		const ideal = Math.sqrt(largest * (w + gap) / (aspect * (h + gap)));
		if (ideal > 8) {
			candidates.add(Math.floor(ideal));
			candidates.add(Math.ceil(ideal));
		}
		let best = null;
		for (const rows of candidates) {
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
	analysis.columns = function (columns, { w = 160, h = 268, gap = 18, head = 52, wrap = 6 } = {}) {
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

	if (typeof module !== "undefined" && module.exports) module.exports = analysis;
	else root.CGAnalysis = analysis;
})(typeof window !== "undefined" ? window : this);
