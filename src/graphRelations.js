/* Non-citation links and reference counts. Keep pair expansion within the model budgets. */
/* global CitationGraphResolver */

"use strict";

var CitationGraphRelations = {
	/** Each layer consumes the budget left by the preceding ones. Returning
	 * null selects the compact citation graph when a budget is exhausted. */
	async buildRelations(items, scope, options) {
		const { snapshot, shouldCancel, evidence } = options;
		const edges = await CitationGraphResolver.scopeEdges(items, scope, this.MAX_EDGES, options);
		if (!edges || shouldCancel?.()) return null;
		const citation = edges.map(edge => ({ s: String(edge.source), t: String(edge.target), via: edge.via }));

		const coauthor = this.coauthorEdges(items, this.MAX_EDGES - citation.length, snapshot);
		if (!coauthor || shouldCancel?.()) return null;
		const remaining = this.MAX_EDGES - citation.length - coauthor.length;
		const related = this.pref("includeRelated", true) ? this.relatedEdges(items, remaining) : [];
		if (!related || shouldCancel?.()) return null;

		const coupling = evidence.sources.catalogue ? this.couplingEdges(items, { maxPairs: this.MAX_PAIR_VISITS, snapshot }) : [];
		if (!coupling || coupling.length + related.length > remaining) return null;
		return { citation, coauthor, related, coupling };
	},

	// Every paper retains its original ID. Deduplicate one bibliography at
	// a time so temporary storage depends on its length, not all graph edges.
	async citationLayer(items, scope, options) {
		const resolver = CitationGraphResolver;
		const { snapshot, shouldCancel, evidence } = options;
		const index = await resolver.scopeIdentities(items, scope, options);
		if (!index || shouldCancel?.()) return null;
		const citation = [];
		const targets = new Map();
		const yieldIfBusy = resolver.yieldClock();
		for (const item of items) {
			const { id, entry } = snapshot.get(item.id);
			targets.clear();
			let overflow = false;
			resolver.visitGraphCitations(index, item, (cited, via) => {
				const source = snapshot.get(cited);
				if (!source) return;
				const prior = targets.get(cited);
				if (!prior) {
					if (citation.length >= this.MAX_GRAPH_CITATIONS) {
						overflow = true;
						return false;
					}
					const edge = { s: source.id, t: id, via: [via] };
					targets.set(cited, edge);
					citation.push(edge);
				}
				else if (!prior.via.includes(via)) prior.via.push(via);
			}, entry, evidence);
			if (overflow) return { overflow };
			if (await yieldIfBusy() && shouldCancel?.()) return null;
		}
		return { citation, coauthor: [], coupling: [], related: [] };
	},

	indexAuthors(items, snapshot) {
		const byAuthor = new Map();
		for (const item of items) {
			const authors = snapshot ? snapshot.get(item.id).authors : this.authorsOf(item);
			for (const author of authors) {
				const key = this.authorKey(author);
				if (!key) continue;
				if (!byAuthor.has(key)) byAuthor.set(key, { name: author.lastName || key, ids: new Set() });
				byAuthor.get(key).ids.add(item.id);
			}
		}
		return byAuthor;
	},

	/** Undirected links { s, t, n, names } with s < t and n shared authors. */
	coauthorEdges(items, maxEdges = Infinity, snapshot = null) {
		const pairs = new Map();
		for (const { name, ids } of this.indexAuthors(items, snapshot).values()) {
			// Very large consortia would connect almost every paper.
			if (ids.size < 2 || ids.size > 60) continue;
			const list = [...ids].sort((a, b) => a - b);
			for (let i = 0; i < list.length; i++) {
				for (let j = i + 1; j < list.length; j++) {
					const key = `${list[i]}|${list[j]}`;
					const existing = pairs.get(key);
					if (!existing && pairs.size >= maxEdges) return null;
					const pair = existing || { s: String(list[i]), t: String(list[j]), n: 0, names: [] };
					if (!existing) pairs.set(key, pair);
					pair.n++;
					if (pair.names.length < 4) pair.names.push(name);
				}
			}
		}
		return [...pairs.values()];
	},

	/** Zotero's undirected "Related" links use { s, t } with s < t. */
	relatedEdges(items, maxEdges = Infinity) {
		let byKey = new Map(items.map(it => [it.key, it]));
		let seen = new Set(), out = [];
		for (let it of items) {
			let related = [];
			try {
				related = it.relatedItems || [];
			}
			catch (e) {
				related = [];                                 // relations not loaded for this item
			}
			for (let key of related) {
				let other = byKey.get(key);
				if (!other || other.id === it.id) continue;
				let [a, b] = it.id < other.id ? [it.id, other.id] : [other.id, it.id];
				if (seen.has(`${a}|${b}`)) continue;
				if (out.length >= maxEdges) return null;
				seen.add(`${a}|${b}`);
				out.push({ s: String(a), t: String(b) });
			}
		}
		return out;
	},

	graphEntry(item, snapshot) {
		return snapshot ? snapshot.get(item.id).entry : CitationGraphResolver.entry(item);
	},

	/** Prefer OpenAlex if it provides a bibliography. Prefix Semantic Scholar IDs to avoid collisions. */
	references(item, snapshot = null) {
		const entry = this.graphEntry(item, snapshot);
		const references = entry?.openalex?.referenced_works;
		if (references?.length) return references;
		return (entry?.s2?.references || []).filter(reference => reference?.paperId).map(reference => `s2:${reference.paperId}`);
	},

	indexReferences(papers, snapshot, maxPairs) {
		const byReference = new Map();
		const lengths = papers.map((item, index) => {
			const references = new Set(this.references(item, snapshot));
			for (const reference of references) {
				if (!byReference.has(reference)) byReference.set(reference, []);
				byReference.get(reference).push(index);
			}
			return references.size;
		});

		// Preflight pair expansion. A single popular paper can add millions
		// of candidate pairs even when almost none would qualify as an edge.
		const lists = papers.map(() => []);
		const limit = Math.max(12, papers.length * 0.5);
		let pairs = 0;
		for (const indices of byReference.values()) {
			if (indices.length < 2 || indices.length > limit) continue;
			pairs += indices.length * (indices.length - 1) / 2;
			if (pairs > maxPairs) return null;
			for (const index of indices) lists[index].push(indices);
		}
		return { lengths, lists };
	},

	/** Similar reference lists, weighted by cosine similarity. Keep the
	 * strongest few partners of either endpoint. Order ties by paper ID. */
	couplingEdges(items, { minShared = 3, minCosine = 0.1, perPaper = 5, maxPairs = Infinity, snapshot = null } = {}) {
		if (!perPaper) return [];
		const papers = [...items].sort((a, b) => a.id - b.id);
		const references = this.indexReferences(papers, snapshot, maxPairs);
		if (!references) return null;
		const { lists, lengths } = references;

		// Two short lists per candidate are enough to avoid sorting every pair.
		const compare = (a, b) => b.w - a.w || a.s - b.s || a.t - b.t;
		const best = papers.map(() => []);
		const remember = (list, edge) => {
			let position = list.length;
			while (position && compare(edge, list[position - 1]) < 0) position--;
			if (position >= perPaper) return;
			list.splice(position, 0, edge);
			if (list.length > perPaper) list.pop();
		};

		// Reuse a single count array and reset only the visited cells.
		const counts = new Uint32Array(papers.length);
		for (let i = 0; i < papers.length; i++) {
			if (lists[i].length < minShared) continue;
			const touched = [];
			for (const indices of lists[i]) {
				for (const j of indices) {
					if (j > i && counts[j]++ === 0) touched.push(j);
				}
			}
			for (const j of touched) {
				const shared = counts[j];
				counts[j] = 0;
				if (shared < minShared) continue;
				const cosine = shared / Math.sqrt(lengths[i] * lengths[j]);
				if (cosine < minCosine) continue;
				const weight = Math.round(cosine * 1000) / 1000;
				const edge = { s: String(papers[i].id), t: String(papers[j].id), n: shared, w: weight };
				remember(best[i], edge);
				remember(best[j], edge);
			}
		}
		return [...new Set(best.flat())].sort(compare);
	},

	/** Group works cited repeatedly by this scope but absent from the scope itself. */
	missingWorks(items, { limit = 30, snapshot = null } = {}) {
		const known = new Set();
		const bibliographies = new Map();
		for (const item of items) {
			const entry = this.graphEntry(item, snapshot);
			const work = entry?.openalex;
			if (work) for (const id of work.ids || [work.id]) known.add(id);
			for (const id of entry?.referenceIDs || []) known.add(id);
			if (work?.referenced_works?.length) bibliographies.set(item.id, work.referenced_works);
		}

		const counts = new Map();
		for (const [itemID, references] of bibliographies) {
			for (const id of new Set(references)) {
				if (known.has(id)) continue;
				if (!counts.has(id)) counts.set(id, []);
				counts.get(id).push(String(itemID));
			}
		}
		const minimum = Math.max(2, Math.ceil(items.length * 0.05));
		return [...counts.entries()].filter(([, citing]) => citing.length >= minimum)
			.map(([id, citing]) => ({ id, count: citing.length, citedBy: citing }))
			.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).slice(0, limit);
	}
};
