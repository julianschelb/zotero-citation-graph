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
	// A readability default, independent of the hard rendering budgets below.
	OVERVIEW_THRESHOLD: 100,
	MAX_SUBSET: 500,
	MAX_ITEMS: 2500,
	MAX_EDGES: 30000,
	MAX_PAIR_VISITS: 5000000,

	async collect(scope, items = null) {
		if (!items) items = await this.scopeItems(scope);
		const name = await this.scopeName(scope);
		const collectionID = scope.type === "collection" ? scope.id : null;
		const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
		await Zotero.Items.loadDataTypes(items); // Group libraries can load metadata lazily.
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
	readPaper(item) {
		const metadata = CitationGraphResolver.meta(item);
		const entry = CitationGraphResolver.entry(item, metadata);
		return { metadata, entry, authors: this.authorsOf(item) };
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
			abstract: (item.getField("abstractNote") || openAlex.abstract || "").slice(0, 900)
		};
	},

	async nodeOf(item, group, paper = this.readPaper(item)) {
		const { metadata, entry, authors } = paper;
		const summary = this.citationSummary(entry);
		const names = authors.map(creator => creator.fieldMode === 1
			? creator.lastName : [creator.lastName, creator.firstName].filter(Boolean).join(", "));

		return {
			id: String(item.id),
			key: item.key,
			type: item.itemType,
			title: metadata.title,
			authors: names,
			creator: item.getField("firstCreator") || "",
			first_author: authors[0]?.lastName?.trim() || "",
			...this.bibliography(item, paper),
			group,
			tags: item.getTags().map(tag => tag.tag),
			editable: item.isEditable(),
			resolved: summary.resolved,
			notFound: !summary.resolved && !!summary.lookedUp && !summary.incomplete,
			incomplete: summary.incomplete,
			lookedUp: summary.lookedUp,
			cited: summary.citations,
			refs: summary.references,
			topic: entry?.openalex?.topic?.name || null,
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
			limited: true, reason, total, limit: this.MAX_ITEMS, subsetLimit: this.MAX_SUBSET,
			name: await this.scopeName(scope), libraryID, collectionID, scope, nodes: []
		};
	},

	overviewReason(mode, count) {
		if (count > this.MAX_ITEMS) return "items";
		if (mode === "overview" && count > 1) return "overview";
		if (mode === "auto" && count > this.OVERVIEW_THRESHOLD) return "overview";
		return null;
	},

	/** Build the complete graph, an explicit limited response, or null on cancellation. */
	async build(scope, { mode = "detail", shouldCancel = null } = {}) {
		if (shouldCancel?.()) return null;
		const items = await this.scopeItems(scope);
		if (shouldCancel?.()) return null;

		// Overview and oversized scopes never load full bibliographies or attachments.
		const reason = this.overviewReason(mode, items.length);
		if (reason) return this.limitedScope(scope, items.length, reason);

		const { groupOf, groups, name, libraryID, collectionID } = await this.collect(scope, items);
		if (shouldCancel?.()) return null;
		const snapshot = new Map(items.map(item => [item.id, this.readPaper(item)]));
		const relations = await this.buildRelations(items, scope, snapshot, shouldCancel);
		if (shouldCancel?.()) return null;
		if (!relations) return this.limitedScope(scope, items.length, "edges");

		const nodes = await this.loadNodes(items, groupOf, snapshot, shouldCancel);
		if (!nodes || shouldCancel?.()) return null;
		return {
			generated: new Date().toISOString(),
			name,
			scope,
			overviewThreshold: this.OVERVIEW_THRESHOLD,
			key: this.scopeKey(scope),
			libraryID,
			collectionID,
			groups,
			nodes,
			relations,
			unresolved: nodes.filter(node => !node.resolved).length,
			incomplete: nodes.filter(node => node.incomplete).length,
			missing: this.missingWorks(items, { snapshot }).length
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
