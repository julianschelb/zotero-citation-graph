/* Identify cited papers and compute edges within one scope or a complete library. */
/* global Zotero */

"use strict";

var CitationGraphIndex = {
	STALE_INDEX_PAUSE: 250,              // ms before a library index that changed during its scan is built again

	// ------------------------------------------------------------------ edges
	/** null marks an ambiguous identifier. Never pick whichever duplicate
	 * Zotero returned last, including for two different editions of a title. */
	addIdentity(index, key, id) {
		if (!key) return;
		const previous = index.get(key);
		if (previous === undefined) index.set(key, id);
		else if (previous !== id) index.set(key, null);
	},

	identityIndex() {
		return {
			openAlex: new Map(), aliases: new Map(), semantic: new Map(),
			dois: new Map(), titles: new Map(), metadata: new Map()
		};
	},

	indexItem(index, item, semantic = true, paper = null) {
		const metadata = paper?.metadata || (semantic ? this.meta(item) : null);
		const entry = paper ? paper.entry : this.entry(item, metadata);
		for (const id of entry?.referenceIDs || []) this.addIdentity(index.aliases, id, item.id);
		const openAlex = entry?.openalex;
		if (openAlex) {
			this.addIdentity(index.openAlex, openAlex.id, item.id);
			for (const alias of openAlex.ids || []) {
				if (alias !== openAlex.id) this.addIdentity(index.aliases, alias, item.id);
			}
		}

		// Skip DOI and title indexes entirely for OpenAlex-only lists.
		if (semantic) this.indexSemanticIdentity(index, item, metadata, entry);
	},

	indexSemanticIdentity(index, item, metadata, entry) {
		const openAlex = entry?.openalex;
		index.metadata.set(item.id, metadata);
		this.addIdentity(index.dois, metadata.doi, item.id);
		if (openAlex) this.addIdentity(index.dois, this.normDOI(openAlex.doi), item.id);
		if (entry?.s2) {
			this.addIdentity(index.semantic, entry.s2.id, item.id);
			this.addIdentity(index.dois, this.normDOI(entry.s2.externalIds?.DOI), item.id);
		}
		const title = this.normTitle(metadata.title);
		if (title.length >= 20) this.addIdentity(index.titles, title, item.id);
	},

	semanticTarget(index, reference) {
		const id = index.semantic.get(reference.paperId);
		const doi = this.normDOI(reference.doi);
		const doiID = doi && index.dois.get(doi);
		// Prefer a unique paper ID, unless another known identifier disagrees.
		if (id !== undefined) {
			if (!id || (doiID && id !== doiID)) return null;
			const known = index.metadata.get(id).doi;
			return doi && known && doi !== known ? null : id;
		}
		if (doi && doiID !== undefined) return doiID;
		const candidate = index.titles.get(this.normTitle(reference.title));
		if (!candidate) return null;
		const meta = index.metadata.get(candidate);
		if (doi && meta.doi && doi !== meta.doi) return null;
		if (reference.year && meta.year && Math.abs(reference.year - meta.year) > 2) return null;
		return candidate;
	},

	/** Visit citations of one item. Shared by the graph and the library pane. */
	visitCitations(index, item, visit, entry = this.entry(item)) {
		if (!entry) return;
		for (const reference of entry.openalex?.referenced_works || []) {
			const cited = index.openAlex.has(reference)
				? index.openAlex.get(reference) : index.aliases.get(reference);
			if (cited && cited !== item.id && visit(cited, "openalex") === false) return;
		}
		for (const reference of entry.s2?.references || []) {
			const cited = this.semanticTarget(index, reference);
			if (cited && cited !== item.id && visit(cited, "semanticscholar") === false) return;
		}
	},

	itemIndex(items, related, snapshot = null) {
		const index = this.identityIndex();
		const semantic = related || items.some(item => {
			const entry = snapshot ? snapshot.get(item.id).entry : this.entry(item);
			return entry?.s2?.references?.length;
		});
		for (const item of items) this.indexItem(index, item, semantic, snapshot?.get(item.id));
		return index;
	},

	/** Filtering a collection must not promote a preprint alias or a title
	 * above a stronger match in another collection. */
	needsLibraryIdentity(index, entry, duplicate) {
		const ambiguous = (index.aliases.size || duplicate.size) && entry?.openalex?.referenced_works?.some(id =>
			index.openAlex.has(id) ? duplicate.has(id) : index.aliases.has(id));
		return ambiguous || entry?.s2?.references?.some(reference => this.semanticTarget(index, reference));
	},

	async scopeIdentities(items, scope, { snapshot, shouldCancel } = {}) {
		const index = this.itemIndex(items, false, snapshot);
		if (scope.type === "library") return index;
		const duplicate = await this.duplicateWorks();
		if (shouldCancel?.()) return null;
		for (const item of items) {
			const entry = snapshot ? snapshot.get(item.id).entry : this.entry(item);
			if (this.needsLibraryIdentity(index, entry, duplicate)) {
				return this.libraryEdges(item.libraryID, null, { identitiesOnly: true });
			}
		}
		return index;
	},

	async scopeEdges(items, scope, maxEdges, { snapshot, shouldCancel } = {}) {
		if (items.length < 2) return [];
		const index = await this.scopeIdentities(items, scope, { snapshot, shouldCancel });
		if (!index || shouldCancel?.()) return null;
		return this.buildEdges(items, { related: false, maxEdges, index, snapshot });
	},

	/** Legacy resolver callers orient Zotero Related links by publication
	 * year. The graph model keeps its own undirected layer in numeric ID order. */
	addRelatedCitations(items, index, add) {
		const byKey = new Map(items.map(item => [item.key, item]));
		for (const item of items) {
			let related;
			try {
				related = item.relatedItems || [];
			}
			catch (error) {
				continue; // Relations can still be unloaded.
			}
			for (const key of related) {
				const other = byKey.get(key);
				if (!other || other.id === item.id) continue;
				const itemYear = index.metadata.get(item.id).year || 0;
				const otherYear = index.metadata.get(other.id).year || 0;
				const earlier = itemYear < otherYear || (itemYear === otherYear && item.id < other.id);
				const accepted = earlier ? add(other.id, item.id, "related") : add(item.id, other.id, "related");
				if (!accepted) return false;
			}
		}
		return true;
	},

	/** Directed from the cited paper (source) to the citing one (target).
	 * Return null when the view budget is exceeded, never a partial graph. */
	buildEdges(items, { related = !!this.pref("includeRelated", true), maxEdges = Infinity, index, snapshot } = {}) {
		index ||= this.itemIndex(items, related, snapshot);
		const inScope = new Set(items.map(item => item.id));
		const edges = new Map();
		const add = (citing, cited, via) => {
			if (!inScope.has(cited)) return true;
			const key = `${cited}>${citing}`;
			if (!edges.has(key)) edges.set(key, { source: cited, target: citing, via: new Set() });
			edges.get(key).via.add(via);
			return edges.size <= maxEdges;
		};
		for (const item of items) {
			const entry = snapshot?.get(item.id).entry;
			this.visitCitations(index, item, (cited, via) => add(item.id, cited, via), entry);
			if (edges.size > maxEdges) return null;
		}
		if (related && !this.addRelatedCitations(items, index, add)) return null;
		return [...edges.values()].map(({ source, target, via }) => ({ source, target, via: [...via].sort() }));
	},

	/** An import into one library must not restart scans in another. An
	 * uncached addition can only be a new Semantic Scholar target. Include it
	 * in an ongoing identity scan, before resolving any references. */
	itemsChanged(event, ids) {
		if (!this._libraryIndex.size) return;
		try {
			for (const id of ids) {
				const info = Zotero.Items.getLibraryAndKeyFromID
					? Zotero.Items.getLibraryAndKeyFromID(id) : Zotero.Items.get(id);
				if (!info?.libraryID || !info.key) {
					this._libraryIndex.clear();
					return;
				}
				const state = this._libraryIndex.get(info.libraryID);
				if (!state) continue;
				// Only regular items are indexed. A highlight, attachment or
				// note that still exists leaves every identity as it was.
				if (Zotero.Items.get(id)?.isRegularItem?.() === false) continue;
				if (event === "add" && !this._cache?.items[this.idOf(info)]) {
					// Before getAll starts it will already include this item.
					// OpenAlex-only lists never consult uncached items.
					if (!state.semantic) continue;
					if (state.additions) {
						state.additions.add(id);
						continue;
					}
				}
				this._libraryIndex.delete(info.libraryID);
			}
		}
		catch (error) {
			// A removed or unloaded item may no longer be identifiable.
			this._libraryIndex.clear();
		}
	},

	async libraryEdges(libraryID, itemID, { identitiesOnly = false } = {}) {
		// Concurrent readers share a build. An edit or clear during a yield
		// invalidates the partial result and all callers retry on the latest state.
		for (;;) {
			let index = this._libraryIndex.get(libraryID);
			if (!index || !index.isCurrent()) {
				index = new this.LibraryIndex(this, libraryID);
				this._libraryIndex.set(libraryID, index);
				index.ready = index.build();
			}
			try {
				await index.ready;
				if (index.isCurrent()) {
					if (identitiesOnly) return index.identities;
					const result = await index.readLists(itemID);
					if (index.isCurrent()) return result;
				}
			}
			catch (error) {
				if (index.isCurrent()) this._libraryIndex.delete(libraryID);
				throw error;
			}
			// An import or a lookup changes the library many times in a row.
			// Let the burst pass instead of starting one scan per change.
			await this.sleep(this.STALE_INDEX_PAUSE);
		}
	},

	/** One revision of one library. It owns the identity map, the outstanding
	 * scan and either complete adjacency lists or just the latest focal paper. */
	LibraryIndex: class {
		constructor(resolver, libraryID) {
			this.resolver = resolver;
			this.libraryID = libraryID;
			this.stamp = resolver._stamp;
			this.identities = resolver.identityIndex();
			this.sources = [];
			this.byID = new Map();
			this.lastYield = Date.now();
		}

		isCurrent() {
			return this.resolver._libraryIndex.get(this.libraryID) === this && this.stamp === this.resolver._stamp;
		}

		async yieldIfBusy() {
			// setTimeout(0) is expensive in Zotero. Yield based on elapsed time.
			if (Date.now() - this.lastYield < 12) return;
			await this.resolver.sleep(0);
			this.lastYield = Date.now();
		}

		countReferences(entry) {
			const semanticCount = entry?.s2?.references?.length || 0;
			if (semanticCount) this.semantic = true;
			return semanticCount + (entry?.openalex?.referenced_works?.length || 0);
		}

		async collectSources() {
			const prefix = this.libraryID + "/";
			const cache = this.resolver._cache?.items || {};
			let count = 0;
			this.semantic = false;
			for (const id of Object.keys(cache)) {
				if (!id.startsWith(prefix)) continue;
				const key = id.slice(prefix.length);
				let item;
				try {
					item = Zotero.Items.getByLibraryAndKey(this.libraryID, key);
				}
				catch (error) {
					if (!(error instanceof Zotero.Exception.UnloadedDataException)) throw error;
					item = await Zotero.Items.getByLibraryAndKeyAsync(this.libraryID, key);
				}
				if (!item || item.deleted || !item.isRegularItem()) continue;
				this.sources.push(item);
				count += this.countReferences(cache[id]);
				if (this.sources.length % 1024 === 0) {
					await this.yieldIfBusy();
					if (!this.isCurrent()) return;
				}
			}
			this.dense = count > this.resolver.MAX_INDEX_REFERENCES;
		}

		async build() {
			// Only cached papers have outgoing citations. Semantic Scholar can
			// also identify uncached targets in this library by DOI or title.
			await this.collectSources();
			if (!this.isCurrent()) return;
			if (this.semantic) this.additions = new Set();
			const candidates = this.semantic ? await Zotero.Items.getAll(this.libraryID, true, false) : this.sources;
			await this.indexBatches(candidates);

			// Include any papers imported after getAll took its snapshot.
			while (this.isCurrent() && this.additions?.size) {
				const ids = [...this.additions];
				this.additions.clear();
				await this.indexBatches(ids, true);
			}
			this.additions = null;
		}

		async indexBatches(rows, fromIDs = false) {
			for (let offset = 0; offset < rows.length; offset += 512) {
				await this.yieldIfBusy();
				if (!this.isCurrent()) return;
				let batch = rows.slice(offset, offset + 512);
				if (fromIDs) batch = await Zotero.Items.getAsync(batch);
				await Zotero.Items.loadDataTypes(batch, ["itemData"]);
				for (const item of batch) {
					if (!item || item.libraryID !== this.libraryID || item.deleted || !item.isRegularItem()) continue;
					if (this.byID.has(item.id)) continue;
					this.byID.set(item.id, item);
					this.resolver.indexItem(this.identities, item, this.semantic);
				}
			}
		}

		readLists(itemID) {
			// Single-paper results can be shared by the preview, pane and menu.
			// Keep only the most recent request, even on a very dense library.
			if (this.dense) {
				if (!itemID) return this.scanLists();
				if (this.focus !== itemID) {
					this.focus = itemID;
					this.edges = this.scanLists(itemID);
				}
			}
			else {
				this.edges ||= this.scanLists();
			}
			return this.edges;
		}

		async scanLists(focus) {
			const cites = new Map(), citedBy = new Map();
			for (let i = 0; i < this.sources.length; i++) {
				if (i && i % 128 === 0) {
					await this.yieldIfBusy();
					if (!this.isCurrent()) return null;
				}
				const item = this.sources[i];
				const unique = new Set();
				this.resolver.visitCitations(this.identities, item, id => {
					if (!focus || item.id === focus || id === focus) unique.add(id);
				});
				if (!unique.size) continue;
				if (!focus || item.id === focus) cites.set(item.id, [...unique].map(id => this.byID.get(id)));
				for (const id of unique) {
					if (focus && id !== focus) continue;
					if (!citedBy.has(id)) citedBy.set(id, []);
					citedBy.get(id).push(item);
				}
			}

			// Complete adjacency no longer needs the source and item lookup tables.
			if (!this.dense) {
				this.byID = null;
				this.sources = null;
			}
			const { openAlex, aliases } = this.identities;
			return { cites, citedBy, openAlex, aliases };
		}
	}
};
