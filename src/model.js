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
	/** A scope names the set of items a view is built from. */
	scopeKey(scope) {
		if (scope.type === "collection") {
			let coll = Zotero.Collections.get(scope.id);
			return coll ? `${coll.libraryID}-C${coll.key}` : `C${scope.id}`;
		}
		if (scope.type === "library") return `${scope.libraryID}-library`;
		let keys = Zotero.Items.get(scope.itemIDs).filter(Boolean).map(it => it.key).sort().join("");
		return `${scope.libraryID}-S${Zotero.Utilities.Internal.md5(keys).slice(0, 12)}`;
	},

	descendantItemIDs(collection, out = new Set()) {
		for (let id of collection.getChildItems(true, false)) out.add(id);
		for (let child of collection.getChildCollections()) this.descendantItemIDs(child, out);
		return out;
	},

	regular(items) {
		return items.filter(it => it && it.isRegularItem() && !it.deleted);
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

	/** Items of a scope plus a group for each: the subcollections of a collection, the top-level
	 *  collections of a library. */
	async collect(scope) {
		let items = [], groupOf = new Map(), groups = [], name = "", libraryID, collectionID = null;
		let assign = (colls, fallback) => {
			let inScope = new Set(items.map(it => it.id));
			for (let c of colls) {
				let used = false;
				for (let id of this.descendantItemIDs(c)) {
					if (!inScope.has(id) || groupOf.has(id)) continue;
					groupOf.set(id, c.name);
					used = true;
				}
				// A collection without an item of the scope would only use up a colour
				if (used && !groups.includes(c.name)) groups.push(c.name);
			}
			for (let it of items) if (!groupOf.has(it.id)) groupOf.set(it.id, fallback);
			if (items.some(it => groupOf.get(it.id) === fallback) && !groups.includes(fallback)) groups.push(fallback);
		};
		let byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
		if (scope.type === "collection") {
			let coll = Zotero.Collections.get(scope.id);
			if (!coll) throw new Error(`collection ${scope.id} not found`);
			libraryID = coll.libraryID;
			collectionID = coll.id;
			name = coll.name;
			items = this.regular(Zotero.Items.get([...this.descendantItemIDs(coll)]));
			assign(coll.getChildCollections().sort(byName), coll.name);
		}
		else if (scope.type === "library") {
			libraryID = scope.libraryID;
			name = Zotero.Libraries.get(libraryID).name;
			items = this.regular(await Zotero.Items.getAll(libraryID, true, false));
			assign(Zotero.Collections.getByLibrary(libraryID).sort(byName), "Unfiled");
		}
		else if (scope.type === "items") {
			libraryID = scope.libraryID;
			items = this.regular(Zotero.Items.get(scope.itemIDs));
			name = `${items.length} items`;
			assign(Zotero.Collections.getByLibrary(libraryID).sort(byName), "Unfiled");
		}
		else {
			throw new Error(`unknown scope ${JSON.stringify(scope)}`);
		}
		await Zotero.Items.loadDataTypes(items);          // creators, tags, relations may be lazy for group libraries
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
		let prefix = this.statusPrefix();
		let changed = 0;
		for (let item of Zotero.Items.get(itemIDs)) {
			if (!item || !item.isEditable()) continue;
			for (let tag of item.getTags()) {
				if (tag.tag.startsWith(prefix)) item.removeTag(tag.tag);
			}
			if (status) item.addTag(prefix + status);
			await item.saveTx();
			changed++;
		}
		return changed;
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
		let fold = s => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]+/g, " ").trim();
		let last = fold(creator.lastName), first = fold(creator.firstName);
		if (creator.fieldMode === 1 || !first) {
			let parts = last.split(/\s+/);
			if (parts.length < 2) return last;
			last = parts[parts.length - 1];
			first = parts[0];
		}
		return last ? `${last}|${first.charAt(0)}` : "";
	},

	async nodeOf(item, group) {
		let R = CitationGraphResolver;
		let meta = R.meta(item);
		let e = R.entry(item) || {};
		let oa = e.openalex || {}, s2 = e.s2 || {};
		let authors = this.authorsOf(item);
		let names = authors.map(c => (c.fieldMode === 1 ? c.lastName : [c.lastName, c.firstName].filter(Boolean).join(", ")));
		let venue = "";
		for (let field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "repository", "publisher"]) {
			try {
				venue = item.getField(field);
			}
			catch (err) {
				venue = "";
			}
			if (venue) break;
		}
		let pdf = null;
		try {
			let best = await item.getBestAttachment();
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
			year: meta.year || oa.year || s2.year || null,
			venue: venue || oa.venue || "",
			doi: meta.doi || oa.doi || "",
			abstract: (item.getField("abstractNote") || oa.abstract || "").slice(0, 900),
			group,
			status: this.statusOf(item),
			tags: item.getTags().map(t => t.tag).filter(t => !t.startsWith(prefix)),
			editable: item.isEditable(),
			resolved: R.isResolved(item),
			notFound: !R.isResolved(item) && !!e.updated && !this.incomplete(e),   // looked up, and neither catalogue knows it
			incomplete: this.incomplete(e),
			lookedUp: e.updated || null,
			cited: Math.max(oa.cited_by_count || 0, s2.citationCount || 0),
			refs: Math.max((oa.referenced_works || []).length, (s2.references || []).length),
			topic: (oa.topic && oa.topic.name) || null,
			pdf: pdf ? { id: String(pdf.id), key: pdf.key } : null,
			notes: item.getNotes().length
		};
	},

	// ------------------------------------------------------------------ relations
	/** Papers that share an author: { s, t, n: shared authors, names } — undirected, s < t. */
	coauthorEdges(items) {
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
					if (!pairs.has(k)) pairs.set(k, { s: String(list[i]), t: String(list[j]), n: 0, names: [] });
					let p = pairs.get(k);
					p.n++;
					if (p.names.length < 4) p.names.push(name);
				}
			}
		}
		return [...pairs.values()];
	},

	/** Zotero's own "Related" links between the items: { s, t } — undirected, s < t. */
	relatedEdges(items) {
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
		return ((e.s2 && e.s2.references) || []).map(r => `s2:${r.paperId}`);
	},

	/**
	 * Similar reference lists (bibliographic coupling): { s, t, n: shared references, w: cosine }.
	 * Two papers that cite the same works are about the same thing even if neither cites the other.
	 * Kept: at least 3 shared references and the strongest few partners of each paper.
	 */
	couplingEdges(items, { minShared = 3, minCosine = 0.1, perPaper = 5 } = {}) {
		let size = new Map(), citing = new Map();
		for (let it of items) {
			let refs = new Set(this.references(it));
			if (!refs.size) continue;
			size.set(it.id, refs.size);
			for (let r of refs) {
				if (!citing.has(r)) citing.set(r, []);
				citing.get(r).push(it.id);
			}
		}
		let shared = new Map();
		let limit = Math.max(12, items.length * 0.5);
		for (let ids of citing.values()) {
			if (ids.length < 2 || ids.length > limit) continue; // cited by half the collection: says nothing
			for (let i = 0; i < ids.length; i++) {
				for (let j = i + 1; j < ids.length; j++) {
					let k = ids[i] < ids[j] ? `${ids[i]}|${ids[j]}` : `${ids[j]}|${ids[i]}`;
					shared.set(k, (shared.get(k) || 0) + 1);
				}
			}
		}
		let edges = [];
		for (let [k, n] of shared) {
			if (n < minShared) continue;
			let [a, b] = k.split("|").map(Number);
			let w = n / Math.sqrt(size.get(a) * size.get(b));
			if (w >= minCosine) edges.push({ s: String(a), t: String(b), n, w: Math.round(w * 1000) / 1000 });
		}
		edges.sort((x, y) => y.w - x.w);
		let count = new Map(), kept = [];
		for (let e of edges) {
			let cs = count.get(e.s) || 0, ct = count.get(e.t) || 0;
			if (cs >= perPaper && ct >= perPaper) continue;
			count.set(e.s, cs + 1);
			count.set(e.t, ct + 1);
			kept.push(e);
		}
		return kept;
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
	async build(scope) {
		let R = CitationGraphResolver;
		let { items, groupOf, groups, name, libraryID, collectionID } = await this.collect(scope);
		let nodes = [];
		for (let it of items) nodes.push(await this.nodeOf(it, groupOf.get(it.id)));
		let includeRelated = !!this.pref("includeRelated", true);
		let citation = R.buildEdges(items, { related: false }).map(e => ({ s: String(e.source), t: String(e.target), via: e.via }));
		return {
			generated: new Date().toISOString(),
			name,
			scope,
			key: this.scopeKey(scope),
			libraryID,
			collectionID,
			groups,
			statuses: this.statusValues(items),
			statusPrefix: this.statusPrefix(),
			nodes,
			relations: {
				citation,
				coauthor: this.coauthorEdges(items),
				related: includeRelated ? this.relatedEdges(items) : [],
				coupling: this.couplingEdges(items)
			},
			unresolved: nodes.filter(n => !n.resolved).length,
			incomplete: nodes.filter(n => n.incomplete).length,
			missing: this.missingWorks(items).length
		};
	},

	/** What the item-pane section shows for one item: the library items it cites and those citing it. */
	async neighbours(item) {
		let R = CitationGraphResolver;
		let { items, edges } = R.libraryEdges(item.libraryID);
		let pool = items.some(it => it.id === item.id) ? items : [...items, item];
		let touching = edges;
		if (pool !== items) touching = R.buildEdges(pool, { related: false });   // an item never looked up can still be cited
		let byID = new Map(pool.map(it => [it.id, it]));
		let cites = [], citedBy = [];
		for (let e of touching) {
			if (e.source === item.id && byID.has(e.target)) citedBy.push(byID.get(e.target));
			else if (e.target === item.id && byID.has(e.source)) cites.push(byID.get(e.source));
		}
		let byYear = (a, b) => (R.meta(a).year || 0) - (R.meta(b).year || 0) || a.getField("title").localeCompare(b.getField("title"));
		let entry = R.entry(item) || {};
		let oa = entry.openalex || {}, s2 = entry.s2 || {};
		// The references that are no item of the library, by their OpenAlex IDs
		let own = new Set();
		for (let it of pool) {
			let e = R.entry(it);
			if (e && e.openalex) for (let id of e.openalex.ids || [e.openalex.id]) own.add(id);
		}
		return {
			outside: (oa.referenced_works || []).filter(id => !own.has(id)),
			cites: cites.sort(byYear),
			citedBy: citedBy.sort(byYear),
			resolved: R.isResolved(item),
			incomplete: this.incomplete(entry),
			lookedUp: entry.updated || null,
			sources: [entry.openalex ? "OpenAlex" : null, entry.s2 ? "Semantic Scholar" : null].filter(Boolean),
			references: Math.max((oa.referenced_works || []).length, (s2.references || []).length),
			citations: Math.max(oa.cited_by_count || 0, s2.citationCount || 0)
		};
	}
};
