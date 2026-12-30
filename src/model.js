/* The Citation Graph data model.
 *
 * Turns a collection, library or list of items into papers, groups and relations for the views.
 * Separate lists hold cached citations, shared authors, Zotero's "Related" links and
 * similar reference lists (bibliographic coupling). Nothing here touches the network or the UI.
 */

/* global Zotero, CitationGraphResolver, CitationGraphScopes, CitationGraphSearch, CitationGraphRelations */

"use strict";

var CitationGraphModel = {
	...CitationGraphScopes,
	...CitationGraphSearch,
	...CitationGraphRelations,

	pref(name, fallback) {
		let value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	// ------------------------------------------------------------------ scopes
	OVERVIEW_THRESHOLD: 100,
	MAX_SUBSET: 500,
	// Keep the full graph's original data budgets independent of how many
	// dots and labels the current viewport has room to display.
	MAX_ITEMS: 2500,
	MAX_EDGES: 30000,
	// Also bound the compact graph. Desktop memory includes a host copy,
	// the serialized response, the page model and the force simulation.
	MAX_GRAPH_PAPERS: 10000,
	MAX_GRAPH_CITATIONS: 200000,
	MAX_PAIR_VISITS: 5000000,

	async collect(scope, items = null) {
		if (!items) items = await this.scopeItems(scope);
		await Zotero.Items.loadDataTypes(items); // Group libraries can load metadata lazily.
		return this.groupScope(scope, items);
	},

	async groupScope(scope, items) {
		const name = await this.scopeName(scope);
		const collectionID = scope.type === "collection" ? scope.id : null;
		const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
		const { groupOf, groups } = this.groupItems(items, libraryID, collectionID, collectionID ? name : "Unfiled");
		return { items, groupOf, groups, name, libraryID, collectionID };
	},

	// ------------------------------------------------------------------ papers
	incomplete(entry) {
		let failed = entry && entry.failed;
		return !!(failed && (failed.openalex || (failed.s2 && this.pref("useSemanticScholar", true))));
	},

	authorsOf(item) {
		let primary = null;
		try {
			primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
		}
		catch (e) {
			primary = null;
		}
		let creators = item.getCreators();
		let authors = creators.filter(c => primary === null || c.creatorTypeID === primary);
		return authors.length ? authors : creators;
	},

	/** Match authors by keys like "meyer|a", allowing for accents, initials and name order. */
	authorKey(creator) {
		const fold = s => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
			.toLowerCase().replace(/[^\p{L}\p{M}]+/gu, " ").trim();
		let last = fold(creator.lastName), first = fold(creator.firstName);
		if (creator.fieldMode === 1 || !first) {
			let parts = last.split(/\s+/);
			if (parts.length < 2) return last;
			last = parts[parts.length - 1];
			first = parts[0];
		}
		return last ? `${last}|${[...first][0] || ""}` : "";
	},

	/** The first publication field applicable to the item's type and containing a value. */
	venueOf(item) {
		for (let field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "repository", "publisher"]) {
			try {
				let value = item.getField(field);
				if (value) return value;
			}
			catch (err) {
				// Some fields do not exist for every Zotero item type.
			}
		}
		return "";
	},

	/** Read once per graph, after Zotero has loaded the item data. This snapshot
	 * expires with the build. Catalogue writes always revalidate live metadata. */
	readPaper(item, citationOnly = false) {
		const metadata = CitationGraphResolver.meta(item);
		const entry = CitationGraphResolver.entry(item, metadata);
		return { id: String(item.id), metadata, entry, authors: citationOnly ? null : this.authorsOf(item) };
	},

	// Large graphs do not need attachments, tags, full creator lists or notes.
	// Yield between batches so closing a tab can interrupt a long library scan.
	async citationPapers(items, shouldCancel, preferred) {
		const snapshot = new Map();
		const yieldIfBusy = CitationGraphResolver.yieldClock();
		for (let offset = 0; offset < items.length; offset += 512) {
			const batch = items.slice(offset, offset + 512);
			await Zotero.Items.loadDataTypes(batch, ["itemData", "collections"]);
			if (shouldCancel?.()) return null;
			for (const item of batch) snapshot.set(item.id, this.readPaper(item, true));
			// Discard low-ranked records as we scan, keeping memory bounded
			// even when a library is many times larger than the graph.
			if (snapshot.size >= 2 * this.MAX_GRAPH_PAPERS) {
				this.trimPapers(snapshot, this.MAX_GRAPH_PAPERS, preferred);
			}
			if (await yieldIfBusy() && shouldCancel?.()) return null;
		}
		this.trimPapers(snapshot, this.MAX_GRAPH_PAPERS, preferred);
		return snapshot;
	},

	/** Keep selected papers first, then prefer known citation counts. When
	 * counts tie, favour useful bibliographies and retain Zotero's order.
	 * Removing entries in place preserves the original graph traversal order. */
	trimPapers(snapshot, limit, preferred) {
		if (snapshot.size <= limit) return;
		const scores = Array.from(snapshot, ([id, paper]) => {
			const { citations, references } = this.citationSummary(paper.entry);
			return { id, selected: preferred.has(id), citations, references };
		});
		scores.sort((a, b) => b.selected - a.selected || b.citations - a.citations || b.references - a.references);
		for (let i = limit; i < scores.length; i++) snapshot.delete(scores[i].id);
	},

	async findPDF(item) {
		try {
			if (item.numAttachments?.() === 0) return null;
			const best = await item.getBestAttachment();
			if (best?.isPDFAttachment()) return { id: String(best.id), key: best.key };
		}
		catch (error) {
			// A missing attachment must not prevent the paper itself from opening.
		}
		return null;
	},

	/** Graph and sidebar use the same provider counts and lookup state. */
	citationSummary(entry) {
		const openAlex = entry?.openalex;
		const semantic = entry?.s2;
		return {
			resolved: !!(openAlex || semantic),
			incomplete: this.incomplete(entry),
			lookedUp: entry?.updated || null,
			references: Math.max(openAlex?.referenced_works?.length || 0, semantic?.references?.length || 0),
			citations: Math.max(openAlex?.cited_by_count || 0, semantic?.citationCount || 0)
		};
	},

	/** Fall back to catalogue fields only when the user's copy has no value. */
	bibliography(item, { metadata, entry }) {
		const openAlex = entry?.openalex || {};
		return {
			year: metadata.year || openAlex.year || entry?.s2?.year || null,
			venue: this.venueOf(item) || openAlex.venue || "",
			doi: metadata.doi || openAlex.doi || "",
			abstract: (item.getField("abstractNote") || openAlex.abstract || "").slice(0, CitationGraphResolver.MAX_ABSTRACT)
		};
	},

	nodeSummary(item, group, { metadata, entry }) {
		const summary = this.citationSummary(entry);
		return {
			id: String(item.id), key: item.key, type: item.itemType,
			title: metadata.title, creator: item.getField("firstCreator") || "",
			group, editable: item.isEditable(),
			resolved: summary.resolved,
			notFound: !summary.resolved && !!summary.lookedUp && !summary.incomplete,
			incomplete: summary.incomplete,
			lookedUp: summary.lookedUp,
			cited: summary.citations,
			refs: summary.references,
			topic: entry?.openalex?.topic?.name || null
		};
	},

	citationNode(item, group, paper) {
		const { metadata, entry } = paper;
		const node = this.nodeSummary(item, group, paper);
		// Zotero supplies a display-ready byline without loading every creator.
		node.authors = node.creator ? [node.creator] : [];
		node.tags = [];
		node.first_author = node.creator.replace(/\s+et al\.?$/i, "").split(" and ")[0];
		node.year = metadata.year || entry?.openalex?.year || entry?.s2?.year || null;
		node.doi = metadata.doi || entry?.openalex?.doi || "";
		return node;
	},

	async nodeOf(item, group, paper = this.readPaper(item)) {
		const names = paper.authors.map(creator => creator.fieldMode === 1
			? creator.lastName : [creator.lastName, creator.firstName].filter(Boolean).join(", "));
		return {
			...this.nodeSummary(item, group, paper),
			authors: names,
			first_author: paper.authors[0]?.lastName?.trim() || "",
			...this.bibliography(item, paper),
			tags: item.getTags().map(tag => tag.tag),
			pdf: await this.findPDF(item),
			notes: item.getNotes().length
		};
	},

	/** Keep attachment queries bounded. A closed tab can abandon its own
	 * work without cancelling shared neighbour or library identity requests. */
	async loadNodes(items, groupOf, snapshot, shouldCancel) {
		const nodes = [];
		for (let offset = 0; offset < items.length; offset += 16) {
			if (shouldCancel?.()) return null;
			const batch = items.slice(offset, offset + 16);
			const load = item => this.nodeOf(item, groupOf.get(item.id), snapshot.get(item.id));
			nodes.push(...await Promise.all(batch.map(load)));
		}
		return nodes;
	},

	async limitedScope(scope, total, reason) {
		const collectionID = scope.type === "collection" ? scope.id : null;
		const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
		return {
			limited: true, reason, total, limit: this.MAX_GRAPH_PAPERS, subsetLimit: this.MAX_SUBSET,
			name: await this.scopeName(scope), libraryID, collectionID, scope, nodes: []
		};
	},

	// The compact response keeps all directed citations. Pair analysis,
	// bibliography suggestions and attachment scans belong to smaller scopes.
	// A detailed build that ran out of budget hands over the papers it has read.
	async buildCitations(scope, items, { shouldCancel, preferred, identities }, snapshot = null) {
		snapshot ||= await this.citationPapers(items, shouldCancel, preferred);
		if (!snapshot) return null;
		const total = items.length;
		let relations;
		do {
			// A subset of a library must resolve ambiguous citations against
			// the whole library, just like a hand-picked selection.
			if (snapshot.size < items.length) items = items.filter(item => snapshot.has(item.id));
			const identityScope = items.length < total ? { type: "items" } : identities;
			relations = await this.citationLayer(items, identityScope, snapshot, shouldCancel);
			if (!relations || shouldCancel?.()) return null;
			// Reduce a pathologically dense set instead of returning partial
			// links, which would give incorrect local citation counts.
			if (relations.overflow) this.trimPapers(snapshot, Math.ceil(items.length / 2), preferred);
		} while (relations.overflow);

		const context = await this.groupScope(scope, items);
		const nodes = items.map(item => this.citationNode(item, context.groupOf.get(item.id), snapshot.get(item.id)));
		return this.graphData(scope, context, nodes, relations, { citationOnly: true, total });
	},

	/** Build the graph directly. Only an explicit overview opens the picker. */
	async build(scope, { mode = "detail", shouldCancel = null, preferred = new Set(), resultIDs } = {}) {
		if (shouldCancel?.()) return null;
		// Native search and tag filters define membership. Keep the collection
		// as the grouping root and Desk key even while the list is filtered.
		const items = await this.scopeItems(scope, resultIDs);
		if (shouldCancel?.()) return null;
		if (mode === "overview" && items.length > 1) return this.limitedScope(scope, items.length, "overview");
		const identities = resultIDs && scope.type === "library" ? { type: "items" } : scope;
		return this.buildDetail(scope, items, { shouldCancel, preferred, identities });
	},

	async buildDetail(scope, items, options) {
		if (items.length > this.MAX_ITEMS) return this.buildCitations(scope, items, options);

		const { shouldCancel, identities } = options;
		const context = await this.collect(scope, items);
		if (shouldCancel?.()) return null;
		const snapshot = new Map(items.map(item => [item.id, this.readPaper(item)]));
		const relations = await this.buildRelations(items, identities, snapshot, shouldCancel);
		if (shouldCancel?.()) return null;
		if (!relations) return this.buildCitations(scope, items, options, snapshot);

		const nodes = await this.loadNodes(items, context.groupOf, snapshot, shouldCancel);
		if (!nodes || shouldCancel?.()) return null;
		return this.graphData(scope, context, nodes, relations, { missing: this.missingWorks(items, { snapshot }).length });
	},

	graphData(scope, context, nodes, relations, extra) {
		const { name, libraryID, collectionID, groups } = context;
		return {
			generated: new Date().toISOString(),
			name, scope, libraryID, collectionID, groups, nodes, relations,
			overviewThreshold: this.OVERVIEW_THRESHOLD,
			key: this.scopeKey(scope),
			unresolved: nodes.filter(node => !node.resolved).length,
			incomplete: nodes.filter(node => node.incomplete).length,
			...extra
		};
	},

	/** What the item-pane section shows for one item: the library items it cites and those citing it. */
	async neighbours(item) {
		const resolver = CitationGraphResolver;
		const { cites, citedBy, openAlex, aliases } = await resolver.libraryEdges(item.libraryID, item.id);
		const incoming = citedBy.get(item.id) || [];
		const outgoing = cites.get(item.id) || [];
		if (incoming.length || outgoing.length) await Zotero.Items.loadDataTypes([...incoming, ...outgoing], ["itemData"]);

		const ordered = papers => papers.filter(paper => !paper.deleted)
			.map(paper => ({ paper, ...resolver.meta(paper) }))
			.sort((a, b) => (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title))
			.map(row => row.paper);
		const entry = resolver.entry(item);
		const references = new Set(entry?.openalex?.referenced_works || []);
		return {
			outside: [...references].filter(id => !openAlex.has(id) && !aliases.has(id)),
			cites: ordered(outgoing),
			citedBy: ordered(incoming),
			...this.citationSummary(entry),
			sources: [entry?.openalex ? "OpenAlex" : null, entry?.s2 ? "Semantic Scholar" : null].filter(Boolean)
		};
	}
};
