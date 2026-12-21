/* Citation Graph — resolver.
 *
 * Finds every Zotero item in OpenAlex and Semantic Scholar, stores the two
 * reference lists in a cache file in the Zotero data directory, and turns
 * them into "A is cited by B" edges between items of the library.
 *
 * Runs inside Zotero's privileged plugin scope (Zotero, IOUtils, PathUtils
 * are globals there). No item is ever modified by this file.
 */

/* global Zotero, IOUtils, PathUtils */

"use strict";

var CitationGraphResolver = {
	CACHE_VERSION: 1,
	OPENALEX: "https://api.openalex.org",
	S2: "https://api.semanticscholar.org/graph/v1",
	OA_SELECT: "id,doi,title,publication_year,cited_by_count,referenced_works,abstract_inverted_index,primary_location,authorships,primary_topic",
	S2_FIELDS: "paperId,title,year,citationCount,externalIds,references.paperId,references.title,references.year,references.externalIds",
	OA_BATCH: 40,
	S2_BATCH: 50,
	RETRY_DELAYS: [2000, 5000, 12000],   // pauses before the retries of a throttled or failed request
	RETRY_AFTER_MAX: 30,                 // a longer Retry-After (seconds) means "come back later", not "wait"

	_cache: null,
	_stamp: 0,           // bumped on every cache change; indexes compare against it
	_libraryIndex: new Map(),
	_saving: null,

	log(msg) {
		Zotero.debug(`Citation Graph: ${msg}`);
	},

	pref(name, fallback) {
		let value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	// ------------------------------------------------------------------ cache
	get dir() {
		return PathUtils.join(Zotero.DataDirectory.dir, "citation-graph");
	},

	get path() {
		return PathUtils.join(this.dir, "cache.json");
	},

	async load() {
		if (this._cache) return this._cache;
		try {
			if (await IOUtils.exists(this.path)) {
				let cache = await IOUtils.readJSON(this.path);
				if (!this._cache && cache && cache.version === this.CACHE_VERSION && cache.items) {
					this._cache = cache;
				}
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
		if (!this._cache) {
			this._cache = { version: this.CACHE_VERSION, items: {} };
		}
		this._stamp++;
		return this._cache;
	},

	async save() {
		// Serialise concurrent saves so a slow disk never interleaves two writes
		this._saving = (this._saving || Promise.resolve()).catch(() => {}).then(async () => {
			await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
			await IOUtils.writeJSON(this.path, this._cache, { tmpPath: `${this.path}.tmp` });
		});
		return this._saving;
	},

	async clear() {
		this._cache = { version: this.CACHE_VERSION, items: {} };
		this._stamp++;
		this._libraryIndex.clear();
		await this.save();
	},

	get size() {
		return this._cache ? Object.keys(this._cache.items).length : 0;
	},

	idOf(item) {
		return `${item.libraryID}/${item.key}`;
	},

	entry(item) {
		return (this._cache && this._cache.items[this.idOf(item)]) || null;
	},

	isResolved(item) {
		let e = this.entry(item);
		return !!(e && (e.openalex || e.s2));
	},

	/** True if the item still needs a lookup: never looked up, found nowhere, or a service that is
	 *  switched on did not answer the last time (as opposed to answering "unknown paper"). */
	needsFetch(item) {
		let e = this.entry(item);
		if (!e || !(e.openalex || e.s2)) return true;
		let failed = e.failed || {};
		return !!(failed.openalex || (failed.s2 && this.pref("useSemanticScholar", true)));
	},

	/** Items of a library that have a cache entry (resolved or attempted). */
	cachedItems(libraryID) {
		let items = [];
		if (!this._cache) return items;
		for (let id of Object.keys(this._cache.items)) {
			let [lib, key] = id.split("/");
			if (parseInt(lib) !== libraryID) continue;
			let item = Zotero.Items.getByLibraryAndKey(libraryID, key);
			if (item && !item.deleted && item.isRegularItem()) items.push(item);
		}
		return items;
	},

	// ------------------------------------------------------------------ item metadata
	normTitle(t) {
		return (t || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
	},

	normDOI(doi) {
		return (doi || "").trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").toLowerCase();
	},

	meta(item) {
		let doi = "";
		try {
			doi = item.getField("DOI") || "";
		}
		catch (e) {
			doi = "";
		}
		if (!doi) {
			let m = (item.getField("extra") || "").match(/^\s*DOI:\s*(\S+)/im);
			if (m) doi = m[1];
		}
		let year = null;
		try {
			let date = Zotero.Date.strToDate(item.getField("date"));
			if (date && date.year) year = parseInt(date.year);
		}
		catch (e) {
			year = null;
		}
		return { title: item.getField("title") || "", doi: this.normDOI(doi), year };
	},

	// ------------------------------------------------------------------ HTTP
	/** A URL as it may appear in a log or an error message: without the API key. */
	redact(url) {
		return String(url).replace(/([?&]api_key=)[^&]+/, "$1***");
	},

	/**
	 * Request returning the parsed JSON body, or null for 404. A throttled (429) or failed (5xx)
	 * request is repeated a few times after a short pause; when the service asks for a long pause
	 * (a used-up daily budget) or keeps failing, the error thrown carries `.status`, so that the
	 * caller can leave the service alone for the rest of the run.
	 *
	 * successCodes:false keeps Zotero.HTTP from retrying by itself: it would sleep for whatever
	 * Retry-After says, even if that is several hours.
	 */
	async getJSON(url, options = {}) {
		let headers = Object.assign({ Accept: "application/json" }, options.headers || {});
		for (let attempt = 0; ; attempt++) {
			let xhr = await Zotero.HTTP.request(options.method || "GET", url, {
				headers,
				body: options.body,
				responseType: "json",
				timeout: 60000,
				successCodes: false
			});
			if (xhr.status === 404) return null;
			if (xhr.status >= 200 && xhr.status < 300) return xhr.response;
			let retryAfter = parseInt(xhr.getResponseHeader ? xhr.getResponseHeader("Retry-After") : "");
			let retryable = (xhr.status === 429 || xhr.status >= 500) && !(retryAfter > this.RETRY_AFTER_MAX);
			if (retryable && attempt < this.RETRY_DELAYS.length) {
				await this.sleep(retryAfter > 0 ? retryAfter * 1000 : this.RETRY_DELAYS[attempt]);
				continue;
			}
			let error = new Error(`HTTP ${xhr.status} for ${this.redact(url)}`);
			error.status = xhr.status;
			throw error;
		}
	},

	/** Per-run circuit breaker of one service. A request that was still throttled (429) or failing
	 *  (5xx) after its retries means the service is out for now; so do three other errors in a row
	 *  (no network, timeouts). Once open, the service is not asked again in this run. */
	breaker() {
		return {
			open: false,
			throttled: false,
			failures: 0,
			ok() {
				this.failures = 0;
			},
			fail(error) {
				this.failures++;
				let status = (error && error.status) || 0;
				if (status === 429) this.throttled = true;
				if (status === 429 || status >= 500 || this.failures >= 3) this.open = true;
			}
		};
	},

	sleep(ms) {
		return new Promise(resolve => setTimeout(resolve, ms));
	},

	oaURL(path, params) {
		let url = new URL(this.OPENALEX + path);
		for (let [k, v] of Object.entries(params)) url.searchParams.set(k, v);
		let mailto = this.pref("openalexMailto", "");
		if (mailto) url.searchParams.set("mailto", mailto);
		let key = this.pref("openalexApiKey", "");
		if (key) url.searchParams.set("api_key", key);
		return url.href;
	},

	s2Headers() {
		let key = this.pref("s2ApiKey", "");
		return key ? { "x-api-key": key } : {};
	},

	get s2Pause() {
		return this.pref("s2ApiKey", "") ? 150 : 1100;
	},

	// ------------------------------------------------------------------ OpenAlex
	_oaWork(w) {
		let abstract = null;
		let inv = w.abstract_inverted_index;
		if (inv) {
			let pos = [];
			for (let [word, positions] of Object.entries(inv)) {
				for (let p of positions) pos[p] = word;
			}
			abstract = pos.filter(Boolean).join(" ");
		}
		return {
			id: w.id,
			ids: [w.id],
			doi: this.normDOI(w.doi),
			title: w.title || w.display_name || "",
			year: w.publication_year || null,
			cited_by_count: w.cited_by_count || 0,
			referenced_works: w.referenced_works || [],
			abstract,
			venue: (((w.primary_location || {}).source) || {}).display_name || null,
			authors: (w.authorships || []).map(a => (a.author || {}).display_name).filter(Boolean),
			topic: w.primary_topic ? { name: w.primary_topic.display_name, subfield: (w.primary_topic.subfield || {}).display_name || null, field: (w.primary_topic.field || {}).display_name || null } : null
		};
	},

	/**
	 * Resolve a set of items in OpenAlex: batched DOI lookup, then one title search per item. The
	 * title search finds the items the DOI lookup did not, and collects the IDs of duplicate records
	 * (arXiv version, venue version) so that a reference to either one matches. A title search costs
	 * ten times a DOI batch against OpenAlex's daily budget, so the items that depend on it go first.
	 *
	 * @returns {{ works: Map, failed: Set, throttled: boolean }} works by item ID; the IDs of the
	 *     items whose lookup ended in an error rather than in an answer; whether OpenAlex throttled us
	 */
	async resolveOpenAlex(items, metas, report) {
		let works = new Map();
		let failed = new Set();
		let state = this.breaker();
		// "," and "|" are operators of the filter syntax: such a DOI would break the whole batch
		let withDOI = items.filter(it => /^[^,|]+$/.test(metas.get(it.id).doi));
		for (let i = 0; i < withDOI.length; i += this.OA_BATCH) {
			let chunk = withDOI.slice(i, i + this.OA_BATCH);
			if (state.open) {
				for (let it of chunk) failed.add(it.id);
				continue;
			}
			let filter = "doi:" + chunk.map(it => metas.get(it.id).doi).join("|");
			let byDOI = new Map();
			try {
				let res = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select: this.OA_SELECT }));
				for (let w of (res && res.results) || []) {
					let work = this._oaWork(w);
					if (work.doi) byDOI.set(work.doi, work);
				}
				state.ok();
			}
			catch (e) {
				Zotero.logError(e);
				state.fail(e);
				for (let it of chunk) failed.add(it.id);
			}
			for (let it of chunk) {
				let w = byDOI.get(metas.get(it.id).doi);
				if (w) works.set(it.id, w);
			}
			report(`OpenAlex: ${Math.min(i + this.OA_BATCH, withDOI.length)} of ${withDOI.length} DOIs looked up`);
			await this.sleep(150);
		}
		let searchable = items.filter(it => metas.get(it.id).title);
		let queue = [...searchable.filter(it => !works.has(it.id)), ...searchable.filter(it => works.has(it.id))];
		let n = 0;
		for (let it of queue) {
			n++;
			if (state.open) {
				if (!works.has(it.id)) failed.add(it.id);
				continue;
			}
			let meta = metas.get(it.id);
			let query = meta.title.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200);
			if (!query) continue;
			try {
				let res = await this.getJSON(this.oaURL("/works", { search: query, "per-page": 12, select: this.OA_SELECT }));
				let nt = this.normTitle(meta.title);
				let matches = [];
				for (let w of (res && res.results) || []) {
					let ct = this.normTitle(w.title || w.display_name);
					if (!ct) continue;
					let sameTitle = ct === nt;
					let yearOK = !meta.year || !w.publication_year || Math.abs(w.publication_year - meta.year) <= 2;
					if (sameTitle && yearOK) matches.push(this._oaWork(w));
				}
				let work = works.get(it.id);
				if (!work && matches.length) {
					work = matches[0];
					works.set(it.id, work);
				}
				if (work) {
					failed.delete(it.id);
					for (let m of matches) {
						if (!work.ids.includes(m.id)) work.ids.push(m.id);
						if (!work.referenced_works.length && m.referenced_works.length) work.referenced_works = m.referenced_works;
						if (!work.abstract && m.abstract) work.abstract = m.abstract;
					}
				}
				state.ok();
			}
			catch (e) {
				Zotero.logError(e);
				state.fail(e);
				if (!works.has(it.id)) failed.add(it.id);
			}
			report(`OpenAlex: ${n} of ${queue.length} titles searched`);
			await this.sleep(150);
		}
		return { works, failed, throttled: state.throttled };
	},

	// ------------------------------------------------------------------ Semantic Scholar
	_s2Paper(p) {
		return {
			id: p.paperId,
			title: p.title || "",
			year: p.year || null,
			citationCount: p.citationCount || 0,
			externalIds: p.externalIds || {},
			references: (p.references || []).filter(r => r && r.paperId).map(r => ({
				paperId: r.paperId,
				title: r.title || "",
				year: r.year || null,
				doi: this.normDOI(((r.externalIds || {}).DOI) || ""),
				arxiv: ((r.externalIds || {}).ArXiv) || null
			}))
		};
	},

	/** Papers for a list of Semantic Scholar IDs ("DOI:…", paper IDs): what was found, and the IDs
	 *  whose request failed. */
	async s2Batch(ids, state) {
		let found = new Map();
		let failed = new Set();
		for (let i = 0; i < ids.length; i += this.S2_BATCH) {
			let chunk = ids.slice(i, i + this.S2_BATCH);
			if (state.open) {
				for (let id of chunk) failed.add(id);
				continue;
			}
			try {
				let res = await this.getJSON(`${this.S2}/paper/batch?fields=${encodeURIComponent(this.S2_FIELDS)}`, {
					method: "POST",
					headers: Object.assign({ "Content-Type": "application/json" }, this.s2Headers()),
					body: JSON.stringify({ ids: chunk })
				});
				(res || []).forEach((p, j) => {
					if (p && p.paperId) found.set(chunk[j], this._s2Paper(p));
				});
				state.ok();
			}
			catch (e) {
				Zotero.logError(e);
				state.fail(e);
				for (let id of chunk) failed.add(id);
			}
			await this.sleep(this.s2Pause);
		}
		return { found, failed };
	},

	/** @returns {{ papers: Map, failed: Set, throttled: boolean }} as resolveOpenAlex() */
	async resolveSemanticScholar(items, metas, report) {
		let papers = new Map();
		let failed = new Set();
		let state = this.breaker();
		let withDOI = items.filter(it => metas.get(it.id).doi);
		if (withDOI.length) {
			report(`Semantic Scholar: looking up ${withDOI.length} DOIs`);
			let s2ID = it => "DOI:" + metas.get(it.id).doi;
			let batch = await this.s2Batch(withDOI.map(s2ID), state);
			for (let it of withDOI) {
				let p = batch.found.get(s2ID(it));
				if (p) papers.set(it.id, p);
				else if (batch.failed.has(s2ID(it))) failed.add(it.id);
			}
		}
		let missing = items.filter(it => !papers.has(it.id) && metas.get(it.id).title);
		let foundByTitle = [];
		let n = 0;
		for (let it of missing) {
			n++;
			if (state.open) {
				failed.add(it.id);
				continue;
			}
			let meta = metas.get(it.id);
			let query = meta.title.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 150);
			if (!query) continue;
			try {
				let res = await this.getJSON(`${this.S2}/paper/search?query=${encodeURIComponent(query)}&fields=paperId,title,year&limit=5`, { headers: this.s2Headers() });
				let nt = this.normTitle(meta.title);
				let hit = ((res && res.data) || []).find((p) => {
					let ct = this.normTitle(p.title);
					if (!ct || !nt) return false;
					let sameTitle = ct === nt;
					return sameTitle && (!meta.year || !p.year || Math.abs(p.year - meta.year) <= 2);
				});
				if (hit) foundByTitle.push([it, hit.paperId]);
				state.ok();
			}
			catch (e) {
				Zotero.logError(e);
				state.fail(e);
				failed.add(it.id);
			}
			report(`Semantic Scholar: ${n} of ${missing.length} titles searched`);
			await this.sleep(this.s2Pause);
		}
		if (foundByTitle.length) {
			let batch = await this.s2Batch(foundByTitle.map(([, id]) => id), state);
			for (let [it, id] of foundByTitle) {
				let p = batch.found.get(id);
				if (p) {
					papers.set(it.id, p);
					failed.delete(it.id);
				}
				else if (batch.failed.has(id)) {
					failed.add(it.id);
				}
			}
		}
		return { papers, failed, throttled: state.throttled };
	},

	// ------------------------------------------------------------------ driver
	/**
	 * Resolve items against the two APIs and store the results.
	 * @param {Zotero.Item[]} items
	 * @param {Object} [options]
	 * @param {boolean} [options.force] - re-fetch items that are already resolved
	 * @param {Function} [options.progress] - progress(fraction 0..1, text)
	 * @returns {Promise<{ attempted: number, resolved: number, incomplete: number, throttled: string[] }>}
	 *     incomplete: items for which a service did not answer (they are looked up again by the next
	 *     fetch); throttled: the services that limited the requests
	 */
	async resolveItems(items, { force = false, progress = null } = {}) {
		let cache = await this.load();
		let todo = items.filter(it => it.isRegularItem() && !it.deleted && (force || this.needsFetch(it)));
		if (!todo.length) return { attempted: 0, resolved: 0, incomplete: 0, throttled: [] };
		let metas = new Map(todo.map(it => [it.id, this.meta(it)]));
		let stage = 0;
		let useS2 = !!this.pref("useSemanticScholar", true);
		let stages = useS2 ? 2 : 1;
		let report = (text) => {
			if (progress) progress(Math.min(0.95, (stage + 0.5) / stages), text);
		};

		let oa = await this.resolveOpenAlex(todo, metas, report);
		if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");
		stage = 1;
		let s2 = { papers: new Map(), failed: new Set(), throttled: false };
		if (useS2) {
			s2 = await this.resolveSemanticScholar(todo, metas, report);
		}
		if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");

		let resolved = 0, incomplete = 0;
		for (let it of todo) {
			let meta = metas.get(it.id);
			let old = this.entry(it) || {};
			// A service that did not answer (or is switched off) keeps what an earlier lookup found
			let openalex = oa.works.get(it.id) || (oa.failed.has(it.id) && old.openalex) || null;
			let paper = s2.papers.get(it.id) || ((s2.failed.has(it.id) || !useS2) && old.s2) || null;
			let entry = {
				title: meta.title,
				doi: meta.doi,
				year: meta.year,
				openalex,
				s2: paper,
				updated: new Date().toISOString()
			};
			let failed = { openalex: oa.failed.has(it.id), s2: useS2 ? s2.failed.has(it.id) : !!old.failed?.s2 };
			if (failed.openalex || failed.s2) {
				entry.failed = failed;
				if (failed.openalex || (useS2 && failed.s2)) incomplete++;
			}
			if (entry.openalex || entry.s2) resolved++;
			this._cache.items[this.idOf(it)] = entry;
		}
		this._stamp++;
		this._libraryIndex.clear();
		await this.save();
		if (progress) progress(1, `${resolved} of ${todo.length} items found`);
		let throttled = [];
		if (oa.throttled) throttled.push("OpenAlex");
		if (s2.throttled) throttled.push("Semantic Scholar");
		return { attempted: todo.length, resolved, incomplete, throttled };
	},

	/**
	 * Title, authors and year of OpenAlex works that are not items of the library (the "often cited,
	 * not in your library" list). One request per 50 works; what was learnt stays in the cache file.
	 * @param {string[]} ids - OpenAlex work IDs
	 * @returns {Promise<object[]>} one { id, title, year, authors, doi, venue, cited } per ID; title "" if unknown
	 */
	async lookupWorks(ids) {
		let cache = await this.load();
		let known = cache.works || (cache.works = {});
		let todo = ids.filter(id => !known[id]);
		for (let i = 0; i < todo.length; i += 50) {
			let chunk = todo.slice(i, i + 50);
			let filter = "openalex:" + chunk.map(id => id.replace(/^https?:\/\/openalex\.org\//i, "")).join("|");
			let res = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select: "id,doi,title,publication_year,cited_by_count,authorships,primary_location" }));
			if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");
			for (let w of (res && res.results) || []) {
				known[w.id] = {
					title: w.title || "",
					year: w.publication_year || null,
					doi: this.normDOI(w.doi),
					cited: w.cited_by_count || 0,
					authors: (w.authorships || []).slice(0, 3).map(a => (a.author || {}).display_name).filter(Boolean),
					more: Math.max(0, (w.authorships || []).length - 3),
					venue: (((w.primary_location || {}).source) || {}).display_name || ""
				};
			}
		}
		if (todo.length) await this.save();
		return ids.map(id => Object.assign({ id, title: "" }, known[id] || {}));
	},

	// ------------------------------------------------------------------ edges
	/**
	 * Citation edges between the given items: { source: citedItemID, target: citingItemID, via: [...] }.
	 * A reference is matched by OpenAlex ID (including the duplicates collected as aliases),
	 * Semantic Scholar ID, DOI, or normalised title.
	 */
	buildEdges(items, { related = !!this.pref("includeRelated", true) } = {}) {
		let oa = new Map(), s2 = new Map(), dois = new Map(), titles = new Map();
		let metas = new Map();
		for (let it of items) {
			let meta = this.meta(it);
			metas.set(it.id, meta);
			let e = this.entry(it);
			if (meta.doi) dois.set(meta.doi, it.id);
			if (e && e.openalex) {
				for (let a of e.openalex.ids || [e.openalex.id]) oa.set(a, it.id);
				if (e.openalex.doi) dois.set(e.openalex.doi, it.id);
			}
			if (e && e.s2) {
				s2.set(e.s2.id, it.id);
				let d = this.normDOI((e.s2.externalIds || {}).DOI || "");
				if (d) dois.set(d, it.id);
			}
			let t = this.normTitle(meta.title);
			if (t.length >= 20) titles.set(t, it.id);
		}
		let edges = new Map();
		let add = (citing, cited, via) => {
			if (citing === cited) return;
			let k = `${cited}>${citing}`;
			if (!edges.has(k)) edges.set(k, { source: cited, target: citing, via: new Set() });
			edges.get(k).via.add(via);
		};
		for (let it of items) {
			let e = this.entry(it);
			if (!e) continue;
			for (let r of (e.openalex && e.openalex.referenced_works) || []) {
				let t = oa.get(r);
				if (t) add(it.id, t, "openalex");
			}
			for (let r of (e.s2 && e.s2.references) || []) {
				let t = s2.get(r.paperId) || (r.doi && dois.get(this.normDOI(r.doi))) || titles.get(this.normTitle(r.title));
				if (t) add(it.id, t, "semanticscholar");
			}
		}
		if (related) {
			// Zotero's own "Related" links, directed from the older to the newer item
			let ids = new Map(items.map(it => [it.key, it]));
			for (let it of items) {
				let related = [];
				try {
					related = it.relatedItems || [];
				}
				catch (e) {
					related = [];                             // relations not loaded for this item
				}
				for (let key of related) {
					let other = ids.get(key);
					if (!other) continue;
					let ya = metas.get(it.id).year || 0, yb = metas.get(other.id).year || 0;
					if (ya < yb || (ya === yb && it.id < other.id)) add(other.id, it.id, "related");
					else add(it.id, other.id, "related");
				}
			}
		}
		return [...edges.values()].map(e => ({ source: e.source, target: e.target, via: [...e.via].sort() }));
	},

	/** Edges among all cached items of a library, memoised until the cache changes. */
	libraryEdges(libraryID) {
		let idx = this._libraryIndex.get(libraryID);
		if (idx && idx.stamp === this._stamp) return idx;
		let items = this.cachedItems(libraryID);
		idx = { stamp: this._stamp, items, edges: this.buildEdges(items, { related: false }) };
		this._libraryIndex.set(libraryID, idx);
		return idx;
	}
};
