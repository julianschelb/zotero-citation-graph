/* Citation Graph — the model: what a view shows.
 *
 * Turns a scope (a collection, a library, a list of items) into plain data for the pages:
 * the papers, the groups they are coloured by, and the relations between them, one list per
 * kind — citations (from the resolver's cache), shared authors, Zotero's "Related" links and
 * similar reference lists (bibliographic coupling). Nothing here touches the network or the UI.
 */

/* global Zotero, CitationGraphResolver */

"use strict";

var CitationGraphModel = {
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
	_selectionKeys: new WeakMap(),

	/** A scope names the set of items a view is built from. */
	scopeKey(scope) {
		if (scope.type === "collection") {
			let coll = Zotero.Collections.get(scope.id);
			return coll ? `${coll.libraryID}-C${coll.key}` : `C${scope.id}`;
		}
		if (scope.type === "library") return `${scope.libraryID}-library`;
		// A tab keeps its original desk even when one paper is deleted. A restored
		// selection with missing IDs must never overwrite a smaller selection's desk.
		if (!this._selectionKeys.has(scope)) {
			const keys = scope.itemIDs.map(id => {
				const info = Zotero.Items.getLibraryAndKeyFromID
					? Zotero.Items.getLibraryAndKeyFromID(id) : Zotero.Items.get(id);
				return info?.key || `[missing:${id}]`;
			}).sort().join("");
			this._selectionKeys.set(scope, `${scope.libraryID}-S${Zotero.Utilities.Internal.md5(keys).slice(0, 12)}`);
		}
		return this._selectionKeys.get(scope);
	},

	/** Preserve the original A+B desk when B was removed before a restart.
	 * The persisted value never becomes part of the tab deduplication key. */
	restoreSelection(scope, key) {
		if (scope.type !== "items" || !Array.isArray(scope.itemIDs) || !Number.isSafeInteger(scope.libraryID)) return;
		if (typeof key !== "string" || !/^\d+-S[0-9a-f]{12}$/.test(key) || !key.startsWith(scope.libraryID + "-S")) return;
		this._selectionKeys.set(scope, key);
	},

	descendantItemIDs(collection, out = new Set()) {
		const stack = [collection], visited = new Set();
		while (stack.length) {
			const current = stack.pop();
			if (visited.has(current.id)) continue;
			visited.add(current.id);
			for (const id of current.getChildItems(true, false)) out.add(id);
			const children = current.getChildCollections();
			for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
		}
		return out;
	},

	regular(items) {
		return items.filter(it => it && it.isRegularItem() && !it.deleted);
	},

	/** Trace only the requested papers' memberships. The graph and overview
	 * must choose the same owner even when a paper belongs to several branches. */
	collectionGroups(libraryID, collectionID) {
		const ancestors = new Map();
		const groupFor = id => {
			const path = [];
			let group = null;
			while (id && id !== collectionID) {
				if (ancestors.has(id)) {
					group = ancestors.get(id);
					break;
				}
				const collection = Zotero.Collections.get(id);
				if (!collection || collection.libraryID !== libraryID || collection.deleted) break;
				path.push(id);
				ancestors.set(id, null); // break a malformed parent cycle
				if ((collection.parentID || null) === collectionID) {
					group = collection;
					break;
				}
				id = collection.parentID;
			}
			for (const key of path) ancestors.set(key, group);
			return group;
		};

		let collator;
		const compare = (a, b) => {
			collator ||= new Intl.Collator(undefined, { numeric: true });
			return collator.compare(a.name, b.name) || a.id - b.id;
		};
		const used = new Map();
		let direct = false;
		const ownerOf = item => {
			let owner = null;
			for (const id of item.getCollections()) {
				const candidate = groupFor(id);
				if (candidate && (!owner || compare(candidate, owner) < 0)) owner = candidate;
			}
			if (owner) used.set(owner.id, owner);
			else direct = true;
			return owner?.id;
		};

		// Old desks store group names. Preserve them unless two owners share one.
		const labels = fallback => {
			const names = new Map(), assigned = new Set(), nextSuffix = new Map();
			const addGroup = (id, name) => {
				let label = name;
				if (assigned.has(label)) {
					let n = nextSuffix.get(name) || 2;
					while (assigned.has(label)) label = `${name} (${n++})`;
					nextSuffix.set(name, n);
				}
				names.set(id, label);
				assigned.add(label);
			};
			for (const group of [...used.values()].sort(compare)) addGroup(group.id, group.name);
			if (direct) {
				const suffix = collectionID ? "direct items" : "no collection";
				addGroup(undefined, assigned.has(fallback) ? `${fallback} (${suffix})` : fallback);
			}
			return names;
		};
		return { ownerOf, labels };
	},

	groupItems(items, libraryID, collectionID, fallback) {
		const groups = this.collectionGroups(libraryID, collectionID);
		const owners = items.map(groups.ownerOf);
		const names = groups.labels(fallback);
		const groupOf = new Map(items.map((item, index) => [item.id, names.get(owners[index])]));
		return { groupOf, groups: [...names.values()] };
	},

	/** The regular items a selection stands for: an attachment, note or annotation counts as its
	 *  top-level item; empty slots (Zotero passes [false] for a tab without an item) are dropped. */
	topLevel(items) {
		let out = new Map();
		for (let it of items || []) {
			if (!it) continue;
			let top = it.isRegularItem() ? it : it.topLevelItem;
			if (top && top.isRegularItem() && !top.deleted) out.set(top.id, top);
		}
		return [...out.values()];
	},

	/** Derive a tab title without loading metadata, traversing collections or
	 * touching attachments. The full view can finish building in the tab. */
	async scopeName(scope) {
		if (scope.type === "items") return `${scope.itemIDs.length} items`;
		if (scope.type === "library") return Zotero.Libraries.get(scope.libraryID).name;
		const collection = Zotero.Collections.get(scope.id);
		if (!collection || collection.deleted) throw new Error("The collection no longer exists.");
		return collection.name;
	},

	async itemsByIDs(ids) {
		try {
			return Zotero.Items.get(ids);
		}
		catch (error) {
			// A restored tab can open before its group library is fully loaded.
			if (!(error instanceof Zotero.Exception.UnloadedDataException)) throw error;
			return Zotero.Items.getAsync(ids);
		}
	},

	async scopeItems(scope) {
		if (scope.type === "collection") {
			const collection = Zotero.Collections.get(scope.id);
			if (!collection || collection.deleted) throw new Error("The collection no longer exists.");
			return this.regular(await this.itemsByIDs([...this.descendantItemIDs(collection)]));
		}
		if (scope.type === "library") {
			return this.regular(await Zotero.Items.getAll(scope.libraryID, true, false));
		}
		if (scope.type === "items") {
			const items = this.regular(await this.itemsByIDs([...new Set(scope.itemIDs)]));
			return items.filter(item => item.libraryID === scope.libraryID);
		}
		throw new Error("Unknown graph scope.");
	},

	async checkIDsInScope(scope, ids) {
		if (!Array.isArray(ids) || !ids.length || ids.length > this.MAX_ITEMS) return false;
		const requested = new Set(ids.map(Number));
		if (requested.size !== ids.length) return false;
		for (const item of await this.scopeItems(scope)) {
			requested.delete(item.id);
			if (!requested.size) return true;
		}
		return false;
	},

	/** Count the alternatives in each filter under the other two filters. A user
	 * can switch from 2022 to 2023 without first having to clear the year. */
	scopeFacets(scope, filters) {
		const collectionID = scope.type === "collection" ? scope.id : null;
		const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
		const collections = this.collectionGroups(libraryID, collectionID);
		const groups = new Map(), years = new Map(), types = new Map();
		const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);
		const range = /^(\d{1,4})\.\.(\d{1,4})$/.exec(filters.year);
		const firstYear = range && Number(range[1]), lastYear = range && Number(range[2]);
		const groupValue = id => String(id ?? "direct");
		const yearValue = year => String(year ?? "unknown");
		const byCount = (a, b) => b.count - a.count;
		const typeLabel = id => {
			if (!id) return "Unknown type";
			// Zotero throws when a custom item type has no label.
			try {
				return Zotero.ItemTypes.getLocalizedString(id) || `Item type ${id}`;
			}
			catch (error) {
				return `Item type ${id}`;
			}
		};
		return {
			ownerOf: collections.ownerOf,
			count(owner, year, type) {
				const inGroup = !filters.group || filters.group === groupValue(owner);
				const inYear = range ? year !== null && year >= firstYear && year <= lastYear
					: !filters.year || filters.year === yearValue(year);
				const inType = !filters.type || filters.type === String(type);
				if (inYear && inType) increment(groups, owner);
				if (inGroup && inType) increment(years, year);
				if (inGroup && inYear) increment(types, type);
				return inGroup && inYear && inType;
			},
			summary() {
				const branches = [];
				if (groups.size) {
					const names = collections.labels(collectionID ? "Direct items" : "Unfiled");
					for (const [id, label] of names) {
						if (groups.has(id)) branches.push({ value: groupValue(id), label, count: groups.get(id) });
					}
				}
				return {
					groups: branches.sort(byCount),
					years: Array.from(years, ([year, count]) => ({
						value: yearValue(year), label: String(year ?? "Undated"), count
					})).sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0)),
					types: Array.from(types, ([id, count]) => ({ value: String(id), label: typeLabel(id), count })).sort(byCount)
				};
			}
		};
	},

	overviewYear(item) {
		// Prefer the normalized year that Zotero stores with each date.
		return Number(item.getField("year")) ||
			(item.getField("date") && CitationGraphResolver.meta(item).year) || null;
	},

	overviewRow(item, year) {
		const title = item.getField("title") || "";
		const label = [item.getField("firstCreator"), year].filter(Boolean).join(" ");
		return { id: String(item.id), key: item.key, title, year, label };
	},

	/** Cache just the last query's matching numeric IDs and counts per tab.
	 * Only visible rows and a bounded selection cross the page boundary. */
	async searchScope(scope, query, { offset = 0, limit = 100, shouldCancel = null, filters = null, index = null } = {}) {
		const start = Math.max(0, Math.trunc(offset) || 0);
		const size = Math.min(250, Math.max(1, Math.trunc(limit) || 100));
		const key = index && JSON.stringify([query, filters]);
		if (index && index.key === key) {
			const ids = index.ids.slice(start, start + size);
			const page = this.regular(await this.itemsByIDs(ids));
			if (shouldCancel?.()) return null;
			if (page.length === ids.length && key === index.key) {
				const items = page.map(item => this.overviewRow(item, this.overviewYear(item)));
				return { ...index.summary, items };
			}
		}
		const all = await this.scopeItems(scope);
		const normalize = value => String(value || "").normalize("NFKC").toLowerCase();
		const words = normalize(query).split(/\s+/).filter(Boolean);
		const facets = filters && this.scopeFacets(scope, filters);
		const dataTypes = ["itemData"];
		if (words.length) dataTypes.push("creators");
		if (facets) dataTypes.push("collections");
		const scan = words.length > 0 || !!facets;
		const pool = scan ? all : all.slice(start, start + size);
		const items = [], matchIDs = [], ids = [];
		let matches = 0;
		let lastYield = Date.now();
		for (let i = 0; i < pool.length; i += 512) {
			if (Date.now() - lastYield >= 12) {
				await CitationGraphResolver.sleep(0);
				lastYield = Date.now();
			}
			if (shouldCancel?.()) return null;
			const chunk = pool.slice(i, i + 512);
			await Zotero.Items.loadDataTypes(chunk, dataTypes);
			if (shouldCancel?.()) return null;
			for (const item of chunk) {
				// Assign owners before matching text so duplicate names keep their suffixes.
				const owner = facets?.ownerOf(item);
				if (words.length) {
					const names = item.getCreators().map(creator => [creator.firstName, creator.lastName].join(" "));
					const doi = item.getField("DOI") || (item.getField("extra") || "").match(/^[ \t]*DOI:[ \t]*(\S+)/im)?.[1];
					const haystack = normalize([item.getField("title"), item.getField("firstCreator"),
						item.getField("date"), doi, item.key, ...names].join(" "));
					if (!words.every(word => haystack.includes(word))) continue;
				}
				const year = this.overviewYear(item);
				if (facets && !facets.count(owner, year, item.itemTypeID)) continue;
				if (scan) {
					matches++;
					if (index) ids.push(item.id);
					if (facets && matches <= this.MAX_SUBSET) matchIDs.push(String(item.id));
					if (matches <= start || items.length >= size) continue;
				}
				items.push(this.overviewRow(item, year));
			}
		}
		if (shouldCancel?.()) return null;
		const summary = { total: all.length, matches: scan ? matches : all.length };
		if (facets) {
			summary.facets = facets.summary();
			summary.matchIDs = matches === matchIDs.length ? matchIDs : [];
			if (index) Object.assign(index, { key, ids, summary });
		}
		return { ...summary, items };
	},

	async collect(scope, items = null) {
		if (!items) items = await this.scopeItems(scope);
		const name = await this.scopeName(scope);
		const collectionID = scope.type === "collection" ? scope.id : null;
		const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
		await Zotero.Items.loadDataTypes(items); // Group libraries can load metadata lazily.
		const { groupOf, groups } = this.groupItems(items, libraryID, collectionID, collectionID ? name : "Unfiled");
		return { items, groupOf, groups, name, libraryID, collectionID };
	},

	// ------------------------------------------------------------------ status tags
	/** The status words offered: the ones set in the settings, then any other the given items already carry. */
	statusValues(items = []) {
		let values = String(this.pref("statusValues", "to read, reading, read")).split(",").map(s => s.trim()).filter(Boolean);
		for (let it of items) {
			let status = this.statusOf(it);
			if (status && !values.includes(status)) values.push(status);
		}
		return values;
	},

	statusPrefix() {
		return String(this.pref("statusTagPrefix", "status:"));
	},

	statusOf(item) {
		let prefix = this.statusPrefix();
		for (let tag of item.getTags()) {
			if (tag.tag.startsWith(prefix)) return tag.tag.slice(prefix.length).trim();
		}
		return null;
	},

	incomplete(entry) {
		let failed = entry && entry.failed;
		return !!(failed && (failed.openalex || (failed.s2 && this.pref("useSemanticScholar", true))));
	},

	async setStatus(itemIDs, status) {
		const prefix = this.statusPrefix();
		const items = this.regular(Zotero.Items.get([...new Set(itemIDs)])).filter(item => item.isEditable());
		if (!items.length) return 0;
		const changed = [];
		const newTag = status && !Zotero.Tags?.getID(prefix + status);
		// Zotero 8's Tags.init() never clears IDs rolled back by SQLite.
		// Allocate a new tag first there, so we can purge just that unused
		// tag on failure. All paper changes still share one transaction.
		let allocated;
		if (newTag && parseInt(Zotero.version, 10) === 8) {
			await Zotero.DB.executeTransaction(async () => {
				if (!Zotero.Tags.getID(prefix + status)) allocated = await Zotero.Tags.create(prefix + status);
			});
		}
		try {
			await Zotero.DB.executeTransaction(async () => {
				for (const item of items) {
					const previous = item.getTags().filter(tag => tag.tag.startsWith(prefix));
					if (status ? previous.length === 1 && previous[0].tag === prefix + status : !previous.length) continue;
					changed.push(item);
					for (const tag of previous) item.removeTag(tag.tag);
					if (status) item.addTag(prefix + status);
					await item.save();
				}
			});
		}
		catch (error) {
			// A saved item can retain a rolled-back tag ID in Zotero's cache.
			// A failed save can also leave a pending tag change that shadows
			// the reloaded database values. Discard only that field.
			if (newTag && Zotero.Tags?.getID(prefix + status)) {
				try {
					if (allocated) await Zotero.DB.executeTransaction(() => Zotero.Tags.purge([allocated]));
					else await Zotero.Tags.init();
				}
				catch (reloadError) {
					Zotero.logError(reloadError);
				}
			}
			for (const item of changed) {
				try {
					item._clearChanged?.("tags");
					await item.reload(["primaryData", "tags"], true);
				}
				catch (reloadError) {
					Zotero.logError(reloadError);
				}
			}
			throw error;
		}
		return changed.length;
	},

	// ------------------------------------------------------------------ papers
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

	/** "meyer|a" — one key per person, tolerant of accents, initials and name order. */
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

	async nodeOf(item, group) {
		let resolver = CitationGraphResolver;
		let meta = resolver.meta(item);
		let entry = resolver.entry(item) || {};
		let openAlex = entry.openalex || {};
		let semanticScholar = entry.s2 || {};
		let authors = this.authorsOf(item);
		let names = authors.map(creator => (creator.fieldMode === 1
			? creator.lastName : [creator.lastName, creator.firstName].filter(Boolean).join(", ")));
		let venue = this.venueOf(item);
		let pdf = null;
		try {
			let best = item.numAttachments?.() === 0 ? null : await item.getBestAttachment();
			if (best && best.isPDFAttachment()) pdf = best;
		}
		catch (err) {
			pdf = null;
		}
		let prefix = this.statusPrefix();
		return {
			id: String(item.id),
			key: item.key,
			type: item.itemType,
			title: meta.title,
			authors: names,
			first_author: authors.length ? (authors[0].lastName || "").trim() : "",
			year: meta.year || openAlex.year || semanticScholar.year || null,
			venue: venue || openAlex.venue || "",
			doi: meta.doi || openAlex.doi || "",
			abstract: (item.getField("abstractNote") || openAlex.abstract || "").slice(0, 900),
			group,
			status: this.statusOf(item),
			tags: item.getTags().map(t => t.tag).filter(t => !t.startsWith(prefix)),
			editable: item.isEditable(),
			resolved: resolver.isResolved(item),
			notFound: !resolver.isResolved(item) && !!entry.updated && !this.incomplete(entry),
			incomplete: this.incomplete(entry),
			lookedUp: entry.updated || null,
			cited: Math.max(openAlex.cited_by_count || 0, semanticScholar.citationCount || 0),
			refs: Math.max((openAlex.referenced_works || []).length, (semanticScholar.references || []).length),
			topic: (openAlex.topic && openAlex.topic.name) || null,
			pdf: pdf ? { id: String(pdf.id), key: pdf.key } : null,
			notes: item.getNotes().length
		};
	},

	// ------------------------------------------------------------------ relations
	/** Papers that share an author: { s, t, n: shared authors, names } — undirected, s < t. */
	coauthorEdges(items, maxEdges = Infinity) {
		let byAuthor = new Map();
		for (let it of items) {
			for (let c of this.authorsOf(it)) {
				let key = this.authorKey(c);
				if (!key) continue;
				if (!byAuthor.has(key)) byAuthor.set(key, { name: c.lastName || key, ids: new Set() });
				byAuthor.get(key).ids.add(it.id);
			}
		}
		let pairs = new Map();
		for (let { name, ids } of byAuthor.values()) {
			if (ids.size < 2 || ids.size > 60) continue;       // one paper, or a consortium that links everything
			let list = [...ids].sort((a, b) => a - b);
			for (let i = 0; i < list.length; i++) {
				for (let j = i + 1; j < list.length; j++) {
					let k = `${list[i]}|${list[j]}`;
					if (!pairs.has(k)) {
						if (pairs.size >= maxEdges) return null;
						pairs.set(k, { s: String(list[i]), t: String(list[j]), n: 0, names: [] });
					}
					let p = pairs.get(k);
					p.n++;
					if (p.names.length < 4) p.names.push(name);
				}
			}
		}
		return [...pairs.values()];
	},

	/** Zotero's own "Related" links between the items: { s, t } — undirected, s < t. */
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

	/** The reference list of an item as a set of work IDs (OpenAlex if known, else Semantic Scholar). */
	references(item) {
		let e = CitationGraphResolver.entry(item);
		if (!e) return [];
		if (e.openalex && (e.openalex.referenced_works || []).length) return e.openalex.referenced_works;
		return ((e.s2 && e.s2.references) || []).filter(r => r?.paperId).map(r => `s2:${r.paperId}`);
	},

	/**
	 * Similar reference lists (bibliographic coupling): { s, t, n: shared references, w: cosine }.
	 * Two papers that cite the same works are about the same thing even if neither cites the other.
	 * Kept: at least 3 shared references and the strongest few partners of each paper.
	 */
	couplingEdges(items, { minShared = 3, minCosine = 0.1, perPaper = 5, maxPairs = Infinity } = {}) {
		if (!perPaper) return [];
		const papers = [...items].sort((a, b) => a.id - b.id);
		const byReference = new Map();
		const lengths = papers.map((item, index) => {
			const references = new Set(this.references(item));
			for (const reference of references) {
				if (!byReference.has(reference)) byReference.set(reference, []);
				byReference.get(reference).push(index);
			}
			return references.size;
		});

		// Estimate pair work before expansion. A popular paper can add millions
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

		// A pair survives the old strongest-first sweep exactly when it is
		// among either endpoint's first k pairs. Keep just those short lists.
		// Order ties by numeric item ID to make imports reproducible.
		const compare = (a, b) => b.w - a.w || a.s - b.s || a.t - b.t;
		const best = papers.map(() => []);
		const remember = (list, edge) => {
			let pos = list.length;
			while (pos && compare(edge, list[pos - 1]) < 0) pos--;
			if (pos < perPaper) {
				list.splice(pos, 0, edge);
				if (list.length > perPaper) list.pop();
			}
		};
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
				const n = counts[j];
				counts[j] = 0;
				if (n < minShared) continue;
				const cosine = n / Math.sqrt(lengths[i] * lengths[j]);
				if (cosine < minCosine) continue;
				const w = Math.round(cosine * 1000) / 1000;
				// For a given i the touched list isn't necessarily sorted by j.
				const edge = { s: String(papers[i].id), t: String(papers[j].id), n, w };
				remember(best[i], edge);
				remember(best[j], edge);
			}
		}
		return [...new Set(best.flat())].sort(compare);
	},

	/**
	 * Works that several papers of the scope cite and that are not among them:
	 * [{ id (OpenAlex), count, citedBy: [item IDs] }], most cited first.
	 */
	missingWorks(items, { limit = 30 } = {}) {
		let own = new Set();
		for (let it of items) {
			let e = CitationGraphResolver.entry(it);
			if (e && e.openalex) for (let id of e.openalex.ids || [e.openalex.id]) own.add(id);
		}
		let counts = new Map();
		for (let it of items) {
			let e = CitationGraphResolver.entry(it);
			for (let r of new Set((e && e.openalex && e.openalex.referenced_works) || [])) {
				if (own.has(r)) continue;
				if (!counts.has(r)) counts.set(r, []);
				counts.get(r).push(String(it.id));
			}
		}
		let min = Math.max(2, Math.ceil(items.length * 0.05));
		return [...counts.entries()].filter(([, by]) => by.length >= min)
			.map(([id, by]) => ({ id, count: by.length, citedBy: by }))
			.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).slice(0, limit);
	},

	// ------------------------------------------------------------------ the whole view
	async build(scope, { mode = "detail" } = {}) {
		const items = await this.scopeItems(scope);
		const limited = async reason => {
			const collectionID = scope.type === "collection" ? scope.id : null;
			const libraryID = collectionID ? Zotero.Collections.get(collectionID).libraryID : scope.libraryID;
			return {
				limited: true, reason, total: items.length, limit: this.MAX_ITEMS, subsetLimit: this.MAX_SUBSET,
				name: await this.scopeName(scope), libraryID, collectionID, scope, nodes: []
			};
		};
		if (items.length > this.MAX_ITEMS) return limited("items");
		if ((mode === "overview" && items.length > 1) || (mode === "auto" && items.length > this.OVERVIEW_THRESHOLD)) {
			return limited("overview");
		}
		const { groupOf, groups, name, libraryID, collectionID } = await this.collect(scope, items);
		const edges = await CitationGraphResolver.scopeEdges(items, scope, this.MAX_EDGES);
		if (!edges) return limited("edges");
		const citation = edges.map(e => ({ s: String(e.source), t: String(e.target), via: e.via }));
		const coauthor = this.coauthorEdges(items, this.MAX_EDGES - citation.length);
		if (!coauthor) return limited("edges");
		const related = this.pref("includeRelated", true)
			? this.relatedEdges(items, this.MAX_EDGES - citation.length - coauthor.length) : [];
		if (!related) return limited("edges");
		const coupling = this.couplingEdges(items, { maxPairs: this.MAX_PAIR_VISITS });
		if (!coupling || citation.length + coauthor.length + related.length + coupling.length > this.MAX_EDGES) {
			return limited("edges");
		}

		// Keep attachment queries bounded and return papers in the original order.
		const nodes = [];
		for (let offset = 0; offset < items.length; offset += 16) {
			const batch = items.slice(offset, offset + 16);
			nodes.push(...await Promise.all(batch.map(item => this.nodeOf(item, groupOf.get(item.id)))));
		}
		return {
			generated: new Date().toISOString(),
			name,
			scope,
			overviewThreshold: this.OVERVIEW_THRESHOLD,
			key: this.scopeKey(scope),
			libraryID,
			collectionID,
			groups,
			statuses: this.statusValues(items),
			statusPrefix: this.statusPrefix(),
			nodes,
			relations: { citation, coauthor, related, coupling },
			unresolved: nodes.filter(n => !n.resolved).length,
			incomplete: nodes.filter(n => n.incomplete).length,
			missing: this.missingWorks(items).length
		};
	},

	/** What the item-pane section shows for one item: the library items it cites and those citing it. */
	async neighbours(item) {
		const R = CitationGraphResolver;
		const { cites, citedBy, openAlex, aliases } = await R.libraryEdges(item.libraryID, item.id);
		const incoming = citedBy.get(item.id) || [], outgoing = cites.get(item.id) || [];
		if (incoming.length || outgoing.length) await Zotero.Items.loadDataTypes([...incoming, ...outgoing], ["itemData"]);
		const ordered = papers => (papers || []).filter(paper => !paper.deleted)
			.map(paper => ({ paper, ...R.meta(paper) }))
			.sort((a, b) => (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title))
			.map(row => row.paper);
		const entry = R.entry(item) || {};
		const oa = entry.openalex || {}, s2 = entry.s2 || {};
		const references = new Set(oa.referenced_works || []);
		return {
			outside: [...references].filter(id => !openAlex.has(id) && !aliases.has(id)),
			cites: ordered(outgoing),
			citedBy: ordered(incoming),
			resolved: R.isResolved(item),
			incomplete: this.incomplete(entry),
			lookedUp: entry.updated || null,
			sources: [entry.openalex ? "OpenAlex" : null, entry.s2 ? "Semantic Scholar" : null].filter(Boolean),
			references: Math.max((oa.referenced_works || []).length, (s2.references || []).length),
			citations: Math.max(oa.cited_by_count || 0, s2.citationCount || 0)
		};
	}
};
