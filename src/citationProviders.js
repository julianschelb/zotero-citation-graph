/* Catalogue requests and matching. Each lookup has its own service failure counters. */
/* global Zotero */

"use strict";

var CitationGraphProviders = {
	OPENALEX: "https://api.openalex.org",
	S2: "https://api.semanticscholar.org/graph/v1",
	OA_SELECT: "id,doi,title,publication_year,cited_by_count,referenced_works,abstract_inverted_index,primary_location,authorships,primary_topic",
	S2_FIELDS: "paperId,title,year,citationCount,externalIds,references.paperId,references.title,references.year,references.externalIds",
	OA_BATCH: 40,
	S2_BATCH: 50,
	RETRY_DELAYS: [2000, 5000, 12000],   // pauses before the retries of a throttled or failed request
	RETRY_AFTER_MAX: 30,                 // a longer Retry-After (seconds) means "come back later", not "wait"

	// ------------------------------------------------------------------ HTTP
	/** Remove contact details, lookup text and credentials from diagnostic URLs. */
	redact(url) {
		return String(url).replace(/([?&](?:api_key|mailto|query|search|filter)=)[^&]*/gi, "$1***");
	},

	/** Each request belongs to one lookup. Zotero's own retry logic can wait
	 * for hours, so getJSON applies the bounded retry policy instead. */
	async requestJSON(url, options, epoch) {
		let cancel;
		try {
			return await Zotero.HTTP.request(options.method || "GET", url, {
				headers: { Accept: "application/json", ...options.headers },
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
			// A transport error can echo the original URL or request headers.
			this.checkLookup(epoch);
			throw new Error(`Request failed for ${this.redact(url)}`);
		}
		finally {
			if (cancel) this._requests.delete(cancel);
		}
	},

	retryDelay(response, attempt) {
		if (attempt >= this.RETRY_DELAYS.length) return null;
		if (response.status !== 429 && response.status < 500) return null;
		const header = response.getResponseHeader?.("Retry-After")?.trim() || "";
		const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
		if (seconds > this.RETRY_AFTER_MAX) return null;
		return seconds > 0 ? seconds * 1000 : this.RETRY_DELAYS[attempt];
	},

	/** A missing paper (404) is a valid negative result. Surface other
	 * failures with status so a throttled service can sit out this run. */
	async getJSON(url, options = {}) {
		const epoch = this._lookupEpoch;
		for (let attempt = 0; ; attempt++) {
			this.checkLookup(epoch);
			const response = await this.requestJSON(url, options, epoch);
			this.checkLookup(epoch);
			if (response.status === 404) return null;
			if (response.status >= 200 && response.status < 300) {
				const data = response.response;
				if (!data || typeof data !== "object") throw new Error("Invalid catalogue response.");
				return data;
			}

			const delay = this.retryDelay(response, attempt);
			if (delay === null) {
				const error = new Error(`HTTP ${response.status} for ${this.redact(url)}`);
				error.status = response.status;
				throw error;
			}
			await this.sleep(delay);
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

	// ------------------------------------------------------------------ OpenAlex
	oaResults(response) {
		if (response === null) return [];
		if (!Array.isArray(response?.results)) throw new Error("OpenAlex did not return a list of works.");
		return response.results;
	},

	/** Reconstruct the abstract from word positions, bounding malformed offsets. */
	readOpenAlexAbstract(invertedIndex) {
		if (!invertedIndex) return null;
		const words = [];
		for (const [word, positions] of Object.entries(invertedIndex)) {
			for (const position of positions) {
				if (Number.isInteger(position) && position >= 0 && position < 100000) words[position] = word;
			}
		}
		return words.filter(Boolean).join(" ");
	},

	validateOpenAlexWork(work) {
		const references = work?.referenced_works;
		const validID = id => typeof id === "string" && id.length > 0;
		if (!validID(work?.id) || (references && (!Array.isArray(references) || !references.every(validID)))) {
			throw new Error("Invalid OpenAlex work.");
		}
	},

	_oaWork(work) {
		this.validateOpenAlexWork(work);
		return {
			id: work.id,
			ids: [work.id],
			doi: this.normDOI(work.doi),
			title: work.title || work.display_name || "",
			year: work.publication_year || null,
			cited_by_count: work.cited_by_count || 0,
			referenced_works: work.referenced_works || [],
			abstract: this.readOpenAlexAbstract(work.abstract_inverted_index),
			venue: work.primary_location?.source?.display_name || null,
			authors: (work.authorships || []).map(authorship => (authorship.author || {}).display_name).filter(Boolean),
			topic: work.primary_topic ? {
				name: work.primary_topic.display_name,
				subfield: work.primary_topic.subfield?.display_name || null,
				field: work.primary_topic.field?.display_name || null
			} : null
		};
	},

	/** Resolve exact identifiers first. Spend title searches on unresolved
	 * papers before enriching DOI matches with alternate editions. */
	async resolveOpenAlex(items, identities, report) {
		const lookup = {
			epoch: this._lookupEpoch, identities, report,
			works: new Map(), failed: new Set(), service: this.breaker()
		};
		await this.searchOpenAlexDOIs(items, lookup);

		const searchable = items.filter(item => identities.get(item.id).title);
		const queue = [
			...searchable.filter(item => !lookup.works.has(item.id)),
			...searchable.filter(item => lookup.works.has(item.id))
		];
		await this.searchOpenAlexTitles(queue, lookup);
		return { works: lookup.works, failed: lookup.failed, throttled: lookup.service.throttled };
	},

	async searchOpenAlexDOIs(items, { epoch, identities, report, works, failed, service }) {
		// A DOI containing an OpenAlex filter operator could invalidate a whole batch.
		const withDOI = items.filter(item => /^[^,|]+$/.test(identities.get(item.id).doi));
		for (let offset = 0; offset < withDOI.length; offset += this.OA_BATCH) {
			this.checkLookup(epoch);
			const chunk = withDOI.slice(offset, offset + this.OA_BATCH);
			if (service.open) {
				for (const item of chunk) failed.add(item.id);
				continue;
			}
			const filter = "doi:" + chunk.map(item => identities.get(item.id).doi).join("|");
			const byDOI = new Map();
			try {
				const response = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select: this.OA_SELECT }));
				for (const row of this.oaResults(response)) {
					const work = this._oaWork(row);
					if (!work.doi) continue;
					const ambiguous = byDOI.has(work.doi) && byDOI.get(work.doi)?.id !== work.id;
					byDOI.set(work.doi, ambiguous ? null : work);
				}
				service.ok();
			}
			catch (error) {
				this.checkLookup(epoch);
				Zotero.logError(error);
				service.fail(error);
				for (const item of chunk) failed.add(item.id);
			}

			for (const item of chunk) {
				const work = byDOI.get(identities.get(item.id).doi);
				if (work) works.set(item.id, work);
				else if (work === null) failed.add(item.id);
			}
			report(`OpenAlex: ${offset + chunk.length} of ${withDOI.length} DOIs looked up`);
			await this.sleep(150);
		}
	},

	matchOpenAlexTitles(response, identity) {
		const matches = [];
		for (const row of this.oaResults(response)) {
			if (identity.doi && row.doi && this.normDOI(row.doi) !== identity.doi) continue;
			if (this.matchesTitleAndYear(identity, row.title || row.display_name, row.publication_year)) {
				matches.push(this._oaWork(row));
			}
		}
		// Matching titles do not disambiguate conflicting persistent identifiers.
		const dois = new Set(matches.map(match => match.doi).filter(Boolean));
		return dois.size > 1 ? [] : matches;
	},

	attachOpenAlexMatches(itemID, matches, works, failed) {
		const work = works.get(itemID) || matches[0];
		if (!work) return;
		works.set(itemID, work);
		failed.delete(itemID);
		for (const match of matches) {
			if (!work.ids.includes(match.id)) work.ids.push(match.id);
			if (!work.referenced_works.length && match.referenced_works.length) work.referenced_works = match.referenced_works;
			if (!work.abstract && match.abstract) work.abstract = match.abstract;
		}
	},

	async searchOpenAlexTitles(queue, { epoch, identities, report, works, failed, service }) {
		for (const [index, item] of queue.entries()) {
			this.checkLookup(epoch);
			if (service.open) {
				failed.add(item.id);
				continue;
			}
			const identity = identities.get(item.id);
			const search = this.searchTitle(identity.title, 200);
			if (!search) continue;
			try {
				const url = this.oaURL("/works", { search, "per-page": 12, select: this.OA_SELECT });
				const response = await this.getJSON(url);
				this.attachOpenAlexMatches(item.id, this.matchOpenAlexTitles(response, identity), works, failed);
				service.ok();
			}
			catch (error) {
				this.checkLookup(epoch);
				Zotero.logError(error);
				service.fail(error);
				failed.add(item.id);
			}
			report(`OpenAlex: ${index + 1} of ${queue.length} titles searched`);
			await this.sleep(150);
		}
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
	}
};
