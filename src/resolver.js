/* Citation Graph resolver.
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
	MAX_INDEX_REFERENCES: 500000,        // beyond this, index identities and compute immediate neighbours on demand

	_cache: null,
	cacheReadError: "",
	_stamp: 0,           // bumped on every cache change; indexes compare against it
	_libraryIndex: new Map(),
	_duplicateWorks: null,
	_saving: null,
	_lookupEpoch: 0,
	_lookupSequence: 0,
	_entrySequence: new WeakMap(),
	_requests: new Set(),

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
				if (!cache || cache.version !== this.CACHE_VERSION || !cache.items ||
					typeof cache.items !== "object" || Array.isArray(cache.items)) throw new Error("Invalid citation cache.");
				if (!this._cache) this._cache = cache;
			}
		}
		catch (e) {
			// A temporary read error must not turn a later lookup into a
			// destructive replacement of the user's existing citation data.
			if (!this._cache) {
				this.cacheReadError = "Cannot read cache.json. Restore the file and restart Zotero, or use Delete Stored Citation Data in Citation Graph settings.";
				Zotero.logError(new Error(this.cacheReadError));
			}
		}
		if (!this._cache) {
			this._cache = { version: this.CACHE_VERSION, items: {} };
		}
		this._stamp++;
		await this.duplicateWorks();
		return this._cache;
	},

	/** Most OpenAlex IDs have only one primary owner. Record only collisions
	 * while preparing the cache, before any scope opens. No Zotero item reads
	 * are needed here. Trashed records and different libraries can produce
	 * false alarms, which the live library index resolves before drawing. */
	duplicateWorks() {
		if (this._duplicateWorks?.stamp !== this._stamp) {
			const stamp = this._stamp;
			const ready = this.findDuplicateWorks(this._cache?.items || {}, stamp);
			this._duplicateWorks = { stamp, ready };
		}
		return this._duplicateWorks.ready;
	},

	async findDuplicateWorks(items, stamp) {
		const seen = new Set(), duplicate = new Set();
		let lastYield = Date.now(), count = 0;
		for (const key of Object.keys(items)) {
			const id = items[key]?.openalex?.id;
			if (id) {
				if (seen.has(id)) duplicate.add(id);
				else seen.add(id);
			}
			if (++count % 1024 === 0 && Date.now() - lastYield >= 12) {
				await this.sleep(0);
				if (this._stamp !== stamp) return this.duplicateWorks();
				lastYield = Date.now();
			}
		}
		return duplicate;
	},

	async save() {
		if (this.cacheReadError) throw new Error(this.cacheReadError);
		await this.duplicateWorks();
		// Serialise concurrent saves so a slow disk never interleaves two writes
		this._saving = (this._saving || Promise.resolve()).catch(() => {}).then(async () => {
			await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
			await IOUtils.writeJSON(this.path, this._cache, { tmpPath: `${this.path}.tmp` });
		});
		return this._saving;
	},

	async clear() {
		this.cancelLookups();
		const previous = this._cache, readError = this.cacheReadError;
		const empty = { version: this.CACHE_VERSION, items: {} };
		this._cache = empty;
		this.cacheReadError = "";
		this._stamp++;
		this._libraryIndex.clear();
		try {
			await this.save();
		}
		catch (error) {
			if (this._cache === empty) {
				this._cache = previous;
				this.cacheReadError = readError;
				this._stamp++;
				this._libraryIndex.clear();
			}
			throw error;
		}
	},

	cancelLookups() {
		this._lookupEpoch++;
		for (const cancel of this._requests) cancel();
		this._requests.clear();
	},

	checkLookup(epoch) {
		if (epoch !== this._lookupEpoch) throw new Error("Citation cache was cleared during lookup or the plugin was disabled.");
	},

	get size() {
		return this._cache ? Object.keys(this._cache.items).length : 0;
	},

	idOf(item) {
		return `${item.libraryID}/${item.key}`;
	},

	/** Cache keys survive metadata edits and merges. Only reuse answers that
	 * still identify this work. A matching DOI permits a corrected title. */
	entry(item, current = null) {
		const entry = this._cache?.items[this.idOf(item)];
		if (!entry || item.deleted) return null;
		const doi = entry.doi || entry.openalex?.doi || entry.s2?.externalIds?.DOI;
		if (!doi && entry.title === undefined) return entry;
		const meta = current || this.meta(item);
		if (doi && meta.doi) return this.normDOI(doi) === meta.doi ? entry : null;
		if (entry.title !== undefined && entry.title !== meta.title &&
			this.normTitle(entry.title) !== this.normTitle(meta.title)) return null;
		if (entry.year && meta.year && Math.abs(entry.year - meta.year) > 2) return null;
		return entry;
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

	// ------------------------------------------------------------------ item metadata
	normTitle(t) {
		return String(t || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
	},

	normDOI(doi) {
		return String(doi || "").trim().replace(/^doi:\s*/i, "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase();
	},

	/** Prepare a title for a catalogue's search endpoint. */
	searchTitle(title, maxLength) {
		return title.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").replace(/\s+/g, " ")
			.trim().slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, "");
	},

	/** Match a search result conservatively: titles must agree and known years must be close. */
	matchesTitleAndYear(meta, title, year) {
		const expected = this.normTitle(meta.title);
		const actual = this.normTitle(title);
		const yearsMatch = !meta.year || !year || Math.abs(year - meta.year) <= 2;
		return !!actual && actual === expected && yearsMatch;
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
	/** Remove contact details, lookup text and credentials from diagnostic URLs. */
	redact(url) {
		return String(url).replace(/([?&](?:api_key|mailto|query|search|filter)=)[^&]*/gi, "$1***");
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
		const epoch = this._lookupEpoch;
		let headers = Object.assign({ Accept: "application/json" }, options.headers || {});
		for (let attempt = 0; ; attempt++) {
			this.checkLookup(epoch);
			let xhr, cancel;
			try {
				xhr = await Zotero.HTTP.request(options.method || "GET", url, {
					headers,
					body: options.body,
					anon: true,
					logBodyLength: 0,
					followRedirects: false,
					cancellerReceiver: callback => {
						cancel = callback;
						if (epoch !== this._lookupEpoch) cancel();
						else this._requests.add(cancel);
					},
					responseType: "json",
					timeout: 60000,
					successCodes: false
				});
			}
			catch (error) {
				// Transport errors can echo the original URL or request headers.
				this.checkLookup(epoch);
				throw new Error(`Request failed for ${this.redact(url)}`);
			}
			finally {
				if (cancel) this._requests.delete(cancel);
			}
			this.checkLookup(epoch);
			if (xhr.status === 404) return null;
			if (xhr.status >= 200 && xhr.status < 300) {
				if (!xhr.response || typeof xhr.response !== "object") throw new Error("Invalid catalogue response.");
				return xhr.response;
			}
			const header = xhr.getResponseHeader?.("Retry-After")?.trim() || "";
			const retryAfter = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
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
	oaResults(response) {
		if (response === null) return [];
		if (!Array.isArray(response?.results)) throw new Error("OpenAlex did not return a list of works.");
		return response.results;
	},

	_oaWork(work) {
		if (!work?.id || typeof work.id !== "string" || (work.referenced_works &&
			(!Array.isArray(work.referenced_works) || work.referenced_works.some(id => !id || typeof id !== "string")))) {
			throw new Error("Invalid OpenAlex work.");
		}
		let abstract = null;
		const invertedIndex = work.abstract_inverted_index;
		if (invertedIndex) {
			const words = [];
			for (const [word, positions] of Object.entries(invertedIndex)) {
				for (const position of positions) {
					if (Number.isInteger(position) && position >= 0 && position < 100000) words[position] = word;
				}
			}
			abstract = words.filter(Boolean).join(" ");
		}
		return {
			id: work.id,
			ids: [work.id],
			doi: this.normDOI(work.doi),
			title: work.title || work.display_name || "",
			year: work.publication_year || null,
			cited_by_count: work.cited_by_count || 0,
			referenced_works: work.referenced_works || [],
			abstract,
			venue: work.primary_location?.source?.display_name || null,
			authors: (work.authorships || []).map(authorship => (authorship.author || {}).display_name).filter(Boolean),
			topic: work.primary_topic ? {
				name: work.primary_topic.display_name,
				subfield: work.primary_topic.subfield?.display_name || null,
				field: work.primary_topic.field?.display_name || null
			} : null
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
		const epoch = this._lookupEpoch;
		let works = new Map();
		let failed = new Set();
		let state = this.breaker();
		// "," and "|" are operators of the filter syntax: such a DOI would break the whole batch
		let withDOI = items.filter(it => /^[^,|]+$/.test(metas.get(it.id).doi));
		for (let i = 0; i < withDOI.length; i += this.OA_BATCH) {
			this.checkLookup(epoch);
			let chunk = withDOI.slice(i, i + this.OA_BATCH);
			if (state.open) {
				for (let it of chunk) failed.add(it.id);
				continue;
			}
			let filter = "doi:" + chunk.map(it => metas.get(it.id).doi).join("|");
			let byDOI = new Map();
			try {
				let res = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select: this.OA_SELECT }));
				for (let w of this.oaResults(res)) {
					let work = this._oaWork(w);
					if (!work.doi) continue;
					if (byDOI.has(work.doi) && byDOI.get(work.doi)?.id !== work.id) byDOI.set(work.doi, null);
					else byDOI.set(work.doi, work);
				}
				state.ok();
			}
			catch (e) {
				this.checkLookup(epoch);
				Zotero.logError(e);
				state.fail(e);
				for (let it of chunk) failed.add(it.id);
			}
			for (let it of chunk) {
				let w = byDOI.get(metas.get(it.id).doi);
				if (w) works.set(it.id, w);
				else if (w === null) failed.add(it.id);
			}
			report(`OpenAlex: ${Math.min(i + this.OA_BATCH, withDOI.length)} of ${withDOI.length} DOIs looked up`);
			await this.sleep(150);
		}
		let searchable = items.filter(it => metas.get(it.id).title);
		let queue = [...searchable.filter(it => !works.has(it.id)), ...searchable.filter(it => works.has(it.id))];
		let n = 0;
		for (let it of queue) {
			this.checkLookup(epoch);
			n++;
			if (state.open) {
				failed.add(it.id);
				continue;
			}
			let meta = metas.get(it.id);
			let query = this.searchTitle(meta.title, 200);
			if (!query) continue;
			try {
				let res = await this.getJSON(this.oaURL("/works", { search: query, "per-page": 12, select: this.OA_SELECT }));
				let matches = [];
				for (let w of this.oaResults(res)) {
					if (meta.doi && w.doi && this.normDOI(w.doi) !== meta.doi) continue;
					if (this.matchesTitleAndYear(meta, w.title || w.display_name, w.publication_year)) {
						matches.push(this._oaWork(w));
					}
				}
				// A repeated title alone cannot prove that two different DOIs
				// describe the same work. Reject an ambiguous title match.
				if (new Set(matches.map(match => match.doi).filter(Boolean)).size > 1) matches = [];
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
				this.checkLookup(epoch);
				Zotero.logError(e);
				state.fail(e);
				failed.add(it.id);
			}
			report(`OpenAlex: ${n} of ${queue.length} titles searched`);
			await this.sleep(150);
		}
		return { works, failed, throttled: state.throttled };
	},

	// ------------------------------------------------------------------ Semantic Scholar
	_s2Paper(p) {
		if (!p?.paperId || typeof p.paperId !== "string" || (p.references && !Array.isArray(p.references))) {
			throw new Error("Invalid Semantic Scholar paper.");
		}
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
		const epoch = this._lookupEpoch;
		let found = new Map();
		let failed = new Set();
		for (let i = 0; i < ids.length; i += this.S2_BATCH) {
			this.checkLookup(epoch);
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
				if (!Array.isArray(res)) throw new Error("Semantic Scholar did not return a list of papers.");
				const direct = chunk[0].startsWith("DOI:");
				const hasIdentity = p => p && (!direct || p.externalIds?.DOI);
				const keyFor = p => direct ? "DOI:" + this.normDOI(p.externalIds.DOI) : p.paperId;
				// Honor the documented positions for papers lacking an external ID
				// only if the identifiable results are all in the expected order.
				const aligned = res.length === chunk.length && res.every((p, j) => !hasIdentity(p) || keyFor(p) === chunk[j]);
				const answers = new Map();
				for (const [j, paper] of res.entries()) {
					if (paper === null) continue;
					const key = aligned ? chunk[j] : hasIdentity(paper) ? keyFor(paper) : null;
					if (!key || !chunk.includes(key)) continue;
					if (answers.has(key) && answers.get(key)?.id !== paper.paperId) answers.set(key, null);
					else answers.set(key, this._s2Paper(paper));
				}
				for (const id of chunk) {
					if (answers.get(id)) found.set(id, answers.get(id));
					else if (!aligned || answers.has(id)) failed.add(id);
				}
				state.ok();
			}
			catch (e) {
				this.checkLookup(epoch);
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
		const epoch = this._lookupEpoch;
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
			this.checkLookup(epoch);
			n++;
			if (state.open) {
				failed.add(it.id);
				continue;
			}
			let meta = metas.get(it.id);
			let query = this.searchTitle(meta.title, 150);
			if (!query) continue;
			try {
				let res = await this.getJSON(`${this.S2}/paper/search?query=${encodeURIComponent(query)}&fields=paperId,title,year&limit=5`, { headers: this.s2Headers() });
				if (res && !Array.isArray(res.data) && res.total !== 0) throw new Error("Invalid Semantic Scholar search results.");
				const matches = (res?.data || []).filter(p => p?.paperId && this.matchesTitleAndYear(meta, p.title, p.year));
				const exact = matches.filter(p => p.year && p.year === meta.year);
				const candidates = exact.length ? exact : matches;
				if (candidates.length === 1) foundByTitle.push([it, candidates[0].paperId]);
				state.ok();
			}
			catch (e) {
				this.checkLookup(epoch);
				Zotero.logError(e);
				state.fail(e);
				failed.add(it.id);
			}
			report(`Semantic Scholar: ${n} of ${missing.length} titles searched`);
			await this.sleep(this.s2Pause);
		}
		if (foundByTitle.length) {
			this.checkLookup(epoch);
			let batch = await this.s2Batch(foundByTitle.map(([, id]) => id), state);
			for (let [it, id] of foundByTitle) {
				let p = batch.found.get(id);
				const doi = metas.get(it.id).doi;
				if (p?.externalIds?.DOI && doi && this.normDOI(p.externalIds.DOI) !== doi) continue;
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
		const epoch = this._lookupEpoch;
		const sequence = ++this._lookupSequence;
		let cache = await this.load();
		this.checkLookup(epoch);
		if (this.cacheReadError) throw new Error(this.cacheReadError);
		let pendingItems = items.filter(it => it.isRegularItem() && !it.deleted && (force || this.needsFetch(it)));
		if (!pendingItems.length) return { attempted: 0, resolved: 0, incomplete: 0, throttled: [] };
		let metadataByItem = new Map(pendingItems.map(it => [it.id, this.meta(it)]));
		let stage = 0;
		let useSemanticScholar = !!this.pref("useSemanticScholar", true);
		let stages = useSemanticScholar ? 2 : 1;
		let report = (text) => {
			if (progress) progress(Math.min(0.95, (stage + 0.5) / stages), text);
		};

		let openAlexResult = await this.resolveOpenAlex(pendingItems, metadataByItem, report);
		this.checkLookup(epoch);
		if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");
		stage = 1;
		let semanticResult = { papers: new Map(), failed: new Set(), throttled: false };
		if (useSemanticScholar) {
			semanticResult = await this.resolveSemanticScholar(pendingItems, metadataByItem, report);
		}
		this.checkLookup(epoch);
		if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");

		let resolved = 0, incomplete = 0;
		const updates = [];
		for (let it of pendingItems) {
			let meta = metadataByItem.get(it.id);
			// A lookup can outlive an edit, merge or deletion in Zotero.
			const current = !it.deleted && this.meta(it);
			if (!current || current.doi !== meta.doi || current.title !== meta.title || current.year !== meta.year) {
				incomplete++;
				continue;
			}
			const key = this.idOf(it);
			const compatible = this.entry(it, current);
			// Requests from separate tabs can overlap on just one paper. Report
			// the newer result for that paper and keep the rest of this batch.
			// Sequence numbers live only as long as their cache entries.
			if (this._entrySequence.get(cache.items[key]) > sequence) {
				if (compatible?.openalex || compatible?.s2) resolved++;
				if (!compatible || compatible.failed?.openalex || (useSemanticScholar && compatible.failed?.s2)) incomplete++;
				continue;
			}
			const old = compatible || {};
			// A service that did not answer (or is switched off) keeps what an earlier lookup found
			let openalex = openAlexResult.works.get(it.id) || (openAlexResult.failed.has(it.id) && old.openalex) || null;
			let paper = semanticResult.papers.get(it.id) || ((semanticResult.failed.has(it.id) || !useSemanticScholar) && old.s2) || null;
			// A DOI hit can be followed by a failed search for preprints and
			// duplicate records. Keep previously verified aliases until retry.
			if (openAlexResult.failed.has(it.id) && openalex && openalex !== old.openalex && old.openalex?.id === openalex.id) {
				const previous = old.openalex;
				openalex = {
					...openalex,
					ids: [...new Set([openalex.id, ...(openalex.ids || []), ...(previous.ids || [])])],
					referenced_works: openalex.referenced_works?.length ? openalex.referenced_works : previous.referenced_works || [],
					abstract: openalex.abstract || previous.abstract || null
				};
			}
			let entry = {
				title: meta.title,
				doi: meta.doi,
				year: meta.year,
				openalex,
				s2: paper,
				updated: new Date().toISOString()
			};
			// A later lookup can return another OpenAlex record for the same DOI.
			if (old.referenceIDs) entry.referenceIDs = old.referenceIDs;
			let failed = { openalex: openAlexResult.failed.has(it.id), s2: useSemanticScholar ? semanticResult.failed.has(it.id) : !!old.failed?.s2 };
			if (failed.openalex || failed.s2) {
				entry.failed = failed;
				if (failed.openalex || (useSemanticScholar && failed.s2)) incomplete++;
			}
			if (entry.openalex || entry.s2) resolved++;
			// Keep the previous identity on disk if no replacement was found.
			// It remains invisible unless the original metadata is restored.
			if (!compatible && cache.items[key] && !openalex && !paper) continue;
			updates.push({ key, entry, previous: cache.items[key] });
		}
		if (updates.length) await this.storeAnswers(cache, updates, sequence);
		this.checkLookup(epoch);
		if (progress) progress(1, `${resolved} of ${pendingItems.length} items found`);
		let throttled = [];
		if (openAlexResult.throttled) throttled.push("OpenAlex");
		if (semanticResult.throttled) throttled.push("Semantic Scholar");
		return { attempted: pendingItems.length, resolved, incomplete, throttled };
	},

	async storeAnswers(cache, updates, sequence) {
		for (const { key, entry } of updates) {
			this._entrySequence.set(entry, sequence);
			cache.items[key] = entry;
		}
		this._stamp++;
		this._libraryIndex.clear();
		try {
			await this.save();
		}
		catch (error) {
			// Preserve newer answers if another request completed in the meantime.
			for (const { key, entry, previous } of updates) {
				if (cache.items[key] !== entry) continue;
				if (previous) cache.items[key] = previous;
				else delete cache.items[key];
			}
			this._stamp++;
			this._libraryIndex.clear();
			throw error;
		}
	},

	/** Map an OpenAlex record to a Zotero item type and retain the full
	 * author list for import. The sidebar only needs a short preview. */
	referenceMetadata(work) {
		const source = work.primary_location?.source;
		const types = {
			book: "book", "book-chapter": "bookSection", dissertation: "thesis",
			report: "report", preprint: "preprint", dataset: "dataset"
		};
		const itemType = Object.hasOwn(types, work.type) ? types[work.type]
			: source?.type === "conference" ? "conferencePaper" : "journalArticle";
		const names = (work.authorships || []).map(a => a.author?.display_name || a.raw_author_name).filter(Boolean);
		const { volume, issue, first_page, last_page } = work.biblio || {};
		const pages = first_page && last_page && first_page !== last_page ? first_page + "-" + last_page : first_page;
		return {
			title: work.title || "", itemType, year: work.publication_year || null,
			date: work.publication_date, doi: this.normDOI(work.doi), cited: work.cited_by_count || 0,
			authors: names.slice(0, 3), more: Math.max(0, names.length - 3),
			otherAuthors: names.slice(3), venue: source?.display_name || "", volume, issue, pages
		};
	},

	/**
	 * Title, authors and year of OpenAlex works that are not items of the library (the "often cited,
	 * not in your library" list). One request per 50 works; what was learnt stays in the cache file.
	 * @param {string[]} ids - OpenAlex work IDs
	 * @returns {Promise<object[]>} one { id, title, year, authors, doi, venue, cited } per ID; title "" if unknown
	 */
	async lookupWorks(ids, { refresh = false } = {}) {
		const epoch = this._lookupEpoch;
		let cache = await this.load();
		this.checkLookup(epoch);
		if (this.cacheReadError) throw new Error(this.cacheReadError);
		let known = cache.works || (cache.works = {});
		let todo = ids.filter(id => refresh || !known[id]);
		for (let i = 0; i < todo.length; i += 50) {
			this.checkLookup(epoch);
			let chunk = todo.slice(i, i + 50);
			let filter = "openalex:" + chunk.map(id => id.replace(/^https?:\/\/openalex\.org\//i, "")).join("|");
			const select = "id,doi,title,type,publication_year,publication_date,cited_by_count,authorships,primary_location,biblio";
			let res = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select }));
			this.checkLookup(epoch);
			if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");
			for (let w of this.oaResults(res)) {
				if (chunk.includes(w.id)) known[w.id] = this.referenceMetadata(w);
			}
		}
		if (todo.length) await this.save();
		this.checkLookup(epoch);
		return ids.map(id => Object.assign({ id, title: "" }, known[id] || {}));
	},

	/** Link an imported item immediately. An OpenAlex ID identifies the
	 * target, but doesn't tell us anything about its own bibliography. */
	async rememberReference(item, id) {
		const cache = this._cache;
		const key = this.idOf(item);
		const current = this.entry(item);
		if (current?.openalex?.id === id || current?.openalex?.ids?.includes(id) || current?.referenceIDs?.includes(id)) return;
		const entry = { ...this.meta(item), ...current, referenceIDs: [...(current?.referenceIDs || []), id] };
		// Adding an alias supplies no bibliography. Keep the sequence of the
		// last provider answer so an in-flight lookup can still fill it in.
		const sequence = this._entrySequence.get(current) || 0;
		await this.storeAnswers(cache, [{ key, entry, previous: cache.items[key] }], sequence);
	},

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

	indexItem(index, item, semantic = true) {
		const entry = this.entry(item);
		for (const id of entry?.referenceIDs || []) this.addIdentity(index.aliases, id, item.id);
		const oa = entry?.openalex;
		if (oa) {
			this.addIdentity(index.openAlex, oa.id, item.id);
			for (const alias of oa.ids || []) {
				if (alias !== oa.id) this.addIdentity(index.aliases, alias, item.id);
			}
		}
		if (!semantic) return;
		const meta = this.meta(item);
		index.metadata.set(item.id, meta);
		this.addIdentity(index.dois, meta.doi, item.id);
		if (oa) this.addIdentity(index.dois, this.normDOI(oa.doi), item.id);
		if (entry?.s2) {
			this.addIdentity(index.semantic, entry.s2.id, item.id);
			this.addIdentity(index.dois, this.normDOI(entry.s2.externalIds?.DOI), item.id);
		}
		const title = this.normTitle(meta.title);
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
	visitCitations(index, item, visit) {
		const entry = this.entry(item);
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

	itemIndex(items, related) {
		const index = this.identityIndex();
		const semantic = related || items.some(item => this.entry(item)?.s2?.references?.length);
		for (const item of items) this.indexItem(index, item, semantic);
		return index;
	},

	/** Filtering a collection must not promote a preprint alias or a title
	 * above a stronger match in another collection. Only consult the library
	 * index for references that could produce such an edge in this scope. */
	async scopeEdges(items, scope, maxEdges) {
		if (items.length < 2) return [];
		let index = this.itemIndex(items, false);
		if (scope.type !== "library") {
			const duplicate = await this.duplicateWorks();
			for (const item of items) {
				const entry = this.entry(item);
				const uncertain = (index.aliases.size || duplicate.size) && entry?.openalex?.referenced_works?.some(id =>
					index.openAlex.has(id) ? duplicate.has(id) : index.aliases.has(id));
				const semantic = entry?.s2?.references?.some(ref => this.semanticTarget(index, ref));
				if (uncertain || semantic) {
					index = await this.libraryEdges(item.libraryID, null, { identitiesOnly: true });
					break;
				}
			}
		}
		return this.buildEdges(items, { related: false, maxEdges, index });
	},

	/** Directed from the cited paper (source) to the citing one (target).
	 * Return null when the view budget is exceeded, never a partial graph. */
	buildEdges(items, { related = !!this.pref("includeRelated", true), maxEdges = Infinity, index = null } = {}) {
		index ||= this.itemIndex(items, related);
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
			this.visitCitations(index, item, (cited, via) => add(item.id, cited, via));
			if (edges.size > maxEdges) return null;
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
					if (!other || other.id === it.id) continue;
					const itemYear = index.metadata.get(it.id).year || 0;
					const otherYear = index.metadata.get(other.id).year || 0;
					if (itemYear < otherYear || (itemYear === otherYear && it.id < other.id)) add(other.id, it.id, "related");
					else add(it.id, other.id, "related");
					if (edges.size > maxEdges) return null;
				}
			}
		}
		return [...edges.values()].map(e => ({ source: e.source, target: e.target, via: [...e.via].sort() }));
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

	/** Construct the library's incoming and outgoing lists once, in batches.
	 * Only cached papers have outgoing citations. Semantic Scholar can also
	 * identify uncached targets in this library by DOI or title. */
	async indexLibrary(libraryID, state) {
		const index = this.identityIndex();
		const current = () => this._libraryIndex.get(libraryID) === state && state.stamp === this._stamp;
		let lastYield = Date.now();
		const yieldIfBusy = async () => {
			// setTimeout(0) can take several milliseconds in Zotero. Yield
			// based on elapsed time, not the number of cheap cache reads.
			if (Date.now() - lastYield < 12) return;
			await this.sleep(0);
			lastYield = Date.now();
		};
		const items = [];
		let semantic = false;
		let referenceCount = 0;
		const prefix = `${libraryID}/`;
		const cache = this._cache?.items || {};
		for (const id of Object.keys(cache)) {
			if (!id.startsWith(prefix)) continue;
			const key = id.slice(prefix.length);
			let item;
			try {
				item = Zotero.Items.getByLibraryAndKey(libraryID, key);
			}
			catch (error) {
				if (!(error instanceof Zotero.Exception.UnloadedDataException)) throw error;
				item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
			}
			if (!item || item.deleted || !item.isRegularItem()) continue;
			items.push(item);
			const s2Count = cache[id]?.s2?.references?.length || 0;
			if (s2Count) semantic = true;
			referenceCount += s2Count + (cache[id]?.openalex?.referenced_works?.length || 0);
			if (items.length % 1024 === 0) {
				await yieldIfBusy();
				if (!current()) return null;
			}
		}

		state.semantic = semantic;
		if (semantic) state.additions = new Set();
		const candidates = semantic ? await Zotero.Items.getAll(libraryID, true, false) : items;
		const byID = new Map();
		const indexBatches = async (rows, ids = false) => {
			for (let i = 0; i < rows.length; i += 512) {
				await yieldIfBusy();
				if (!current()) return;
				let batch = rows.slice(i, i + 512);
				if (ids) batch = await Zotero.Items.getAsync(batch);
				await Zotero.Items.loadDataTypes(batch, ["itemData"]);
				for (const item of batch) {
					if (item.libraryID !== libraryID || item.deleted || !item.isRegularItem() || byID.has(item.id)) continue;
					byID.set(item.id, item);
					this.indexItem(index, item, semantic);
				}
			}
		};
		await indexBatches(candidates);
		while (current() && state.additions?.size) {
			const ids = [...state.additions];
			state.additions.clear();
			await indexBatches(ids, true);
		}
		state.additions = null;
		if (!current()) return null;
		// Avoid keeping two more copies of millions of reference links in memory.
		// A dense library still returns every neighbour of the requested paper.
		const lists = async focus => {
			const cites = new Map(), citedBy = new Map();
			for (let i = 0; i < items.length; i++) {
				if (i && i % 128 === 0) {
					await yieldIfBusy();
					if (!current()) return null;
				}
				const item = items[i];
				const unique = new Set();
				this.visitCitations(index, item, id => {
					if (!focus || item.id === focus || id === focus) unique.add(id);
				});
				if (!unique.size) continue;
				if (!focus || item.id === focus) cites.set(item.id, [...unique].map(id => byID.get(id)));
				for (const id of unique) {
					if (focus && id !== focus) continue;
					if (!citedBy.has(id)) citedBy.set(id, []);
					citedBy.get(id).push(item);
				}
			}
			return { cites, citedBy, openAlex: index.openAlex, aliases: index.aliases };
		};
		return { identities: index, lists, dense: referenceCount > this.MAX_INDEX_REFERENCES };
	},

	async libraryEdges(libraryID, itemID, { identitiesOnly = false } = {}) {
		// Share an in-flight build. Drop partial results if an edit or a cache
		// clear invalidates the index while the event loop is yielding.
		for (;;) {
			let state = this._libraryIndex.get(libraryID);
			if (!state || state.stamp !== this._stamp) {
				state = { stamp: this._stamp };
				this._libraryIndex.set(libraryID, state);
				state.ready = this.indexLibrary(libraryID, state);
			}
			try {
				const index = await state.ready;
				if (!index || this._libraryIndex.get(libraryID) !== state || state.stamp !== this._stamp) continue;
				if (identitiesOnly) return index.identities;
				let result;
				if (index.dense) result = await index.lists(itemID);
				else {
					// Build adjacency only when the item pane actually needs it.
					index.edges ||= index.lists();
					result = await index.edges;
					index.lists = null;
				}
				if (result && this._libraryIndex.get(libraryID) === state && state.stamp === this._stamp) return result;
			}
			catch (error) {
				if (this._libraryIndex.get(libraryID) === state) this._libraryIndex.delete(libraryID);
				throw error;
			}
		}
	}
};
