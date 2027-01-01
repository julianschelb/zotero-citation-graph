/* Catalogue requests and matching. Each lookup has its own service failure counters. */
/* global Zotero */

"use strict";

var CitationGraphProviders = {
	OPENALEX: "https://api.openalex.org",
	S2: "https://api.semanticscholar.org/graph/v1",
	OA_SELECT: "id,doi,title,publication_year,cited_by_count,referenced_works,abstract_inverted_index,primary_location,primary_topic",
	S2_FIELDS: "paperId,title,year,citationCount,externalIds,references.paperId,references.title,references.year,references.externalIds",
	OA_BATCH: 40,
	S2_BATCH: 50,
	OA_PAUSE: 150,                       // ms after each OpenAlex request; Semantic Scholar's depends on the API key
	REQUEST_TIMEOUT: 60000,              // a channel that never answers must not keep the status bar busy
	MAX_ABSTRACT: 900,                   // characters of an abstract that the views show; no more are stored
	RETRY_DELAYS: [2000, 5000, 12000],   // pauses before the retries of a throttled or failed request
	RETRY_AFTER_MAX: 30,                 // a longer Retry-After (seconds) means "come back later", not "wait"

	// Short progress lines are shared by the graph and Zotero’s native progress window.
	lookupQuantity(count, noun) {
		return count + " " + noun + (count === 1 ? "" : "s");
	},

	// ------------------------------------------------------------------ HTTP
	/** Remove contact details, lookup text and credentials from diagnostic URLs. */
	redact(url) {
		return String(url).replace(/([?&](?:api_key|mailto|query|search|filter)=)[^&]*/gi, "$1***");
	},

	// Clearing or disabling stops every request. A page may stop its own
	// requests even when another lookup is waiting for the same provider.
	onCancel(epoch, stop) {
		this._requests.add(stop);
		epoch.requests?.add(stop);
		return () => {
			this._requests.delete(stop);
			epoch.requests?.delete(stop);
		};
	},

	/** Bound the wait independently of the transport, which can ignore an
	 * abort or fail to deliver a timeout event. A late reply cannot commit. */
	async requestJSON(url, options, epoch) {
		// A retry or a menu that predates a change to local-only mode must stay offline.
		if (Zotero.Prefs.get("citationgraph.sources") === "pdf") throw new Error("Catalogue lookups are disabled.");
		let cancel, interrupt, interrupted = false;
		const stopped = new Promise((resolve, reject) => {
			interrupt = () => reject(new Error("Catalogue request stopped."));
		});
		const stop = () => {
			interrupted = true;
			interrupt();
			try {
				cancel?.();
			}
			catch {
				Zotero.debug?.("Citation Graph could not abort a stopped request.");
			}
		};
		const release = this.onCancel(epoch, stop);
		const timer = setTimeout(stop, this.REQUEST_TIMEOUT);
		try {
			const request = Zotero.HTTP.request(options.method || "GET", url, {
				headers: { Accept: "application/json", ...options.headers },
				body: options.body,
				anon: true,
				logBodyLength: 0,
				followRedirects: false,
				cancellerReceiver: callback => {
					cancel = callback;
					if (interrupted) stop();
				},
				responseType: "json",
				timeout: this.REQUEST_TIMEOUT,
				successCodes: false
			});
			return await Promise.race([request, stopped]);
		}
		catch (error) {
			// A transport error can echo the original URL or request headers.
			this.checkLookup(epoch);
			throw new Error(`Request failed for ${this.redact(url)}`);
		}
		finally {
			clearTimeout(timer);
			release();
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
	async getJSON(url, options = {}, epoch = this._lookupEpoch) {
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
			await this.sleep(delay, epoch);
		}
	},

	/** Per-run circuit breaker of one service. A request that was still throttled (429) or failing
	 *  (5xx) after its retries means the service is out for now; so do three other errors in a row
	 *  (no network, timeouts). Once open, the service is not asked again in this run. */
	breaker(epoch = this._lookupEpoch) {
		return {
			epoch,
			open: false,
			throttled: false,
			failures: 0,
			ok() {
				this.failures = 0;
			},
			fail(error) {
				this.failures++;
				const status = (error && error.status) || 0;
				// An unavailable catalogue is reported to the user as retryable.
				// Keep diagnostics free of titles, URL parameters and credentials.
				Zotero.debug?.("Citation Graph catalogue unavailable (" + status + ")");
				if (status === 429) this.throttled = true;
				if (status === 429 || status >= 500 || this.failures >= 3) this.open = true;
			}
		};
	},

	sleep(ms, epoch = this._lookupEpoch) {
		if (!ms) return new Promise(resolve => setTimeout(resolve, 0));
		return new Promise(resolve => {
			const finish = () => {
				clearTimeout(timer);
				release();
				resolve();
			};
			const timer = setTimeout(finish, ms);
			const release = this.onCancel(epoch, finish);
		});
	},

	/** setTimeout(0) is expensive in Zotero. A long loop asks the returned
	 * function, which yields only after 12 ms of work and then answers true. */
	yieldClock() {
		let lastYield = Date.now();
		return async () => {
			if (Date.now() - lastYield < 12) return false;
			await this.sleep(0);
			lastYield = Date.now();
			return true;
		};
	},

	/** The pause after a request belongs to its service. Lookups that overlap
	 * queue their pauses, so together they ask no faster than a single one. */
	pace(service, pause, epoch = this._lookupEpoch) {
		const turn = (this._pauses.get(service) || Promise.resolve()).then(() => {
			if (!epoch.cancelled && (epoch.generation ?? epoch) === this._lookupEpoch) return this.sleep(pause, epoch);
		});
		this._pauses.set(service, turn);
		return turn;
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
		return words.filter(Boolean).join(" ").slice(0, this.MAX_ABSTRACT);
	},

	validateOpenAlexWork(work) {
		const references = work?.referenced_works;
		const validID = id => typeof id === "string" && id.length > 0;
		if (!validID(work?.id) || (references != null && (!Array.isArray(references) || !references.every(validID)))) {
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
			topic: work.primary_topic ? {
				name: work.primary_topic.display_name,
				subfield: work.primary_topic.subfield?.display_name || null,
				field: work.primary_topic.field?.display_name || null
			} : null
		};
	},

	/** Resolve exact identifiers first. Spend title searches on unresolved
	 * papers before enriching DOI matches with alternate editions. */
	async resolveOpenAlex(items, identities, report, service = this.breaker()) {
		const lookup = {
			epoch: service.epoch, identities, report,
			works: new Map(), failed: new Set(), service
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
			for (const item of chunk) service.updates?.start(item);
			const filter = "doi:" + chunk.map(item => identities.get(item.id).doi).join("|");
			const byDOI = new Map();
			try {
				const response = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select: this.OA_SELECT }), {}, epoch);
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
				service.fail(error);
				for (const item of chunk) failed.add(item.id);
			}

			for (const item of chunk) {
				const work = byDOI.get(identities.get(item.id).doi);
				if (work) works.set(item.id, work);
				else if (work === null) failed.add(item.id);
				if (!identities.get(item.id).title) service.updates?.finish(item, works, failed);
			}
			report(`OpenAlex: ${offset + chunk.length} of ${this.lookupQuantity(withDOI.length, "DOI")} looked up`);
			await this.pace("openalex", this.OA_PAUSE, epoch);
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
			service.updates?.start(item);
			try {
				const url = this.oaURL("/works", { search, "per-page": 12, select: this.OA_SELECT });
				const response = await this.getJSON(url, {}, epoch);
				this.attachOpenAlexMatches(item.id, this.matchOpenAlexTitles(response, identity), works, failed);
				service.ok();
			}
			catch (error) {
				this.checkLookup(epoch);
				service.fail(error);
				failed.add(item.id);
			}
			service.updates?.finish(item, works, failed);
			report(`OpenAlex: ${index + 1} of ${this.lookupQuantity(queue.length, "title")} searched`);
			await this.pace("openalex", this.OA_PAUSE, epoch);
		}
	},

	// ------------------------------------------------------------------ Semantic Scholar
	_s2Paper(paper) {
		if (!paper?.paperId || typeof paper.paperId !== "string" || (paper.references != null && !Array.isArray(paper.references))) {
			throw new Error("Invalid Semantic Scholar paper.");
		}
		return {
			id: paper.paperId,
			title: paper.title || "",
			year: paper.year || null,
			citationCount: paper.citationCount || 0,
			externalIds: paper.externalIds || {},
			references: (paper.references || []).filter(reference => reference?.paperId).map(reference => ({
				paperId: reference.paperId,
				title: reference.title || "",
				year: reference.year || null,
				doi: this.normDOI(reference.externalIds?.DOI)
			}))
		};
	},

	matchSemanticBatch(response, ids, found, failed) {
		if (!Array.isArray(response)) throw new Error("Semantic Scholar did not return a list of papers.");
		const byDOI = ids[0].startsWith("DOI:");
		const hasIdentity = paper => paper && (!byDOI || paper.externalIds?.DOI);
		const keyFor = paper => byDOI ? "DOI:" + this.normDOI(paper.externalIds.DOI) : paper.paperId;

		// Trust list positions for papers lacking an external ID unless a
		// requested paper turns up at another position. A record under an
		// identifier nobody requested is skipped without doubting the rest.
		const misplaced = (paper, index) => hasIdentity(paper) && keyFor(paper) !== ids[index] && ids.includes(keyFor(paper));
		const aligned = response.length === ids.length && !response.some(misplaced);
		const answers = new Map();
		for (const [index, paper] of response.entries()) {
			if (paper === null) continue;
			const key = hasIdentity(paper) ? keyFor(paper) : aligned ? ids[index] : null;
			if (!key || !ids.includes(key)) continue;
			const ambiguous = answers.has(key) && answers.get(key)?.id !== paper.paperId;
			answers.set(key, ambiguous ? null : this._s2Paper(paper));
		}
		for (const id of ids) {
			if (answers.get(id)) found.set(id, answers.get(id));
			else if (!aligned || answers.has(id)) failed.add(id);
		}
	},

	/** Batch keys are either DOI strings prefixed with "DOI:" or paper IDs. */
	async s2Batch(ids, service) {
		const epoch = service.epoch;
		const found = new Map();
		const failed = new Set();
		for (let offset = 0; offset < ids.length; offset += this.S2_BATCH) {
			this.checkLookup(epoch);
			const chunk = ids.slice(offset, offset + this.S2_BATCH);
			if (service.open) {
				for (const id of chunk) failed.add(id);
				continue;
			}
			try {
				const response = await this.getJSON(`${this.S2}/paper/batch?fields=${encodeURIComponent(this.S2_FIELDS)}`, {
					method: "POST",
					headers: { "Content-Type": "application/json", ...this.s2Headers() },
					body: JSON.stringify({ ids: chunk })
				}, epoch);
				this.matchSemanticBatch(response, chunk, found, failed);
				service.ok();
			}
			catch (error) {
				this.checkLookup(epoch);
				service.fail(error);
				for (const id of chunk) failed.add(id);
			}
			await this.pace("s2", this.s2Pause, epoch);
		}
		return { found, failed };
	},

	async searchSemanticTitle(identity, query, epoch) {
		const url = `${this.S2}/paper/search?query=${encodeURIComponent(query)}&fields=paperId,title,year&limit=5`;
		const response = await this.getJSON(url, { headers: this.s2Headers() }, epoch);
		if (response && !Array.isArray(response.data) && response.total !== 0) {
			throw new Error("Invalid Semantic Scholar search results.");
		}
		const matches = (response?.data || []).filter(paper =>
			paper?.paperId && this.matchesTitleAndYear(identity, paper.title, paper.year));
		const exact = matches.filter(paper => paper.year && paper.year === identity.year);
		const candidates = exact.length ? exact : matches;
		return candidates.length === 1 ? candidates[0].paperId : null;
	},

	async searchSemanticTitles(items, { epoch, identities, report, failed, papers, service }) {
		const matches = [];
		for (const [index, item] of items.entries()) {
			this.checkLookup(epoch);
			if (service.open) {
				failed.add(item.id);
				continue;
			}
			const identity = identities.get(item.id);
			const query = this.searchTitle(identity.title, 150);
			if (!query) continue;
			service.updates?.start(item);
			let paperID;
			try {
				paperID = await this.searchSemanticTitle(identity, query, epoch);
				if (paperID) matches.push([item, paperID]);
				service.ok();
			}
			catch (error) {
				this.checkLookup(epoch);
				service.fail(error);
				failed.add(item.id);
			}
			if (!paperID) service.updates?.finish(item, papers, failed);
			report(`Semantic Scholar: ${index + 1} of ${this.lookupQuantity(items.length, "title")} searched`);
			await this.pace("s2", this.s2Pause, epoch);
		}
		return matches;
	},

	/** @returns {{ papers: Map, failed: Set, throttled: boolean }} as resolveOpenAlex() */
	async resolveSemanticScholar(items, identities, report, service = this.breaker()) {
		const epoch = service.epoch;
		const papers = new Map();
		const failed = new Set();

		// Exact DOI results do not need an additional title query.
		const withDOI = items.filter(item => identities.get(item.id).doi);
		if (withDOI.length) {
			report(`Semantic Scholar: looking up ${this.lookupQuantity(withDOI.length, "DOI")}`);
			const keyFor = item => "DOI:" + identities.get(item.id).doi;
			for (const item of withDOI) service.updates?.start(item);
			const batch = await this.s2Batch(withDOI.map(keyFor), service);
			for (const item of withDOI) {
				const key = keyFor(item);
				const paper = batch.found.get(key);
				if (paper) papers.set(item.id, paper);
				else if (batch.failed.has(key)) failed.add(item.id);
				if (paper || !identities.get(item.id).title) service.updates?.finish(item, papers, failed);
			}
		}

		// Validate title matches against the DOI in the full record.
		const missing = items.filter(item => !papers.has(item.id) && identities.get(item.id).title);
		const matches = await this.searchSemanticTitles(missing, { epoch, identities, report, failed, papers, service });
		if (matches.length) {
			this.checkLookup(epoch);
			const batch = await this.s2Batch(matches.map(([, id]) => id), service);
			for (const [item, id] of matches) {
				const paper = batch.found.get(id);
				const doi = identities.get(item.id).doi;
				if (paper?.externalIds?.DOI && doi && this.normDOI(paper.externalIds.DOI) !== doi) continue;
				if (paper) {
					papers.set(item.id, paper);
					failed.delete(item.id);
				}
				else if (batch.failed.has(id)) failed.add(item.id);
			}
		}
		return { papers, failed, throttled: service.throttled };
	}
};
