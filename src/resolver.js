/* Citation Graph resolver.
 *
 * Finds every Zotero item in OpenAlex and Semantic Scholar, stores the two
 * reference lists in a cache file in the Zotero data directory, and turns
 * them into "A is cited by B" edges between items of the library.
 *
 * Runs inside Zotero's privileged plugin scope (Zotero, IOUtils, PathUtils
 * are globals there). No item is ever modified by this file.
 */

/* global Zotero, CitationGraphProviders, CitationGraphIndex, CitationGraphCache */

"use strict";

var CitationGraphResolver = {
	...CitationGraphProviders,
	...CitationGraphIndex,

	get s2Pause() {
		return this.pref("s2ApiKey", "") ? 150 : 1100;
	},

	CACHE_VERSION: 1,
	MAX_INDEX_REFERENCES: 500000,        // beyond this, index identities and compute immediate neighbours on demand
	NOT_FOUND_RETRY_DAYS: 30,            // an ordinary lookup leaves a paper no catalogue knows alone for this long
	LOOKUP_SLICE: 200,                   // papers looked up between two writes of the cache file

	_cache: null,
	cacheReadError: "",
	_stamp: 0,           // bumped on every cache change; indexes compare against it
	_libraryIndex: new Map(),
	_duplicateWorks: null,
	storage: new CitationGraphCache(),
	_lookupEpoch: 0,
	_lookupSequence: 0,
	_entrySequence: new WeakMap(),
	_requests: new Set(),
	_pauses: new Map(),  // service -> the pause after its latest request

	pref(name, fallback) {
		let value = Zotero.Prefs.get(`citationgraph.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	// ------------------------------------------------------------------ cache
	get dir() {
		return this.storage.dir;
	},

	async load() {
		if (this._cache) return this._cache;
		try {
			const stored = await this.storage.read(this.CACHE_VERSION);
			// A clear or another load may have completed while the file was read.
			if (!this._cache) this._cache = stored;
		}
		catch (error) {
			if (this._cache) return this._cache;
			// Keep the unreadable file intact until an explicit reset.
			this.cacheReadError = "Cannot read cache.json. Restore the file and restart Zotero, "
				+ "or use Delete Stored Citation Data in Citation Graph settings.";
			Zotero.logError(new Error(this.cacheReadError));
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
		const yieldIfBusy = this.yieldClock();
		let count = 0;
		for (const key of Object.keys(items)) {
			const id = items[key]?.openalex?.id;
			if (id) {
				if (seen.has(id)) duplicate.add(id);
				else seen.add(id);
			}
			if (++count % 1024 === 0 && await yieldIfBusy() && this._stamp !== stamp) return this.duplicateWorks();
		}
		return duplicate;
	},

	/** Persist an existing cache, including batches injected by the scenario runner. */
	save() {
		return this.storage.enqueue(async () => {
			if (this.cacheReadError) throw new Error(this.cacheReadError);
			await this.duplicateWorks();
			await this.storage.write(this._cache);
		});
	},

	flush() {
		return this.storage.flush();
	},

	clear() {
		this.cancelLookups();
		return this.storage.enqueue(async () => {
			const empty = { version: this.CACHE_VERSION, items: {} };
			await this.storage.write(empty);
			this._cache = empty;
			this.cacheReadError = "";
			this.invalidateIndexes();
		});
	},

	invalidateIndexes() {
		this._stamp++;
		this._libraryIndex.clear();
	},

	/** Reject writes admitted against a cache that a queued reset replaced. */
	checkCache(cache) {
		if (this._cache !== cache) throw new Error("Citation cache was cleared during lookup");
		if (this.cacheReadError) throw new Error(this.cacheReadError);
	},

	// A cancel button belongs to one lookup. Clearing the cache or disabling
	// the plugin invalidates all jobs, including those waiting to write.
	newLookup() {
		return { generation: this._lookupEpoch, requests: new Set(), cancelled: false };
	},

	cancelLookup(job) {
		job.cancelled = true;
		this.stopRequests(job.requests);
	},

	cancelLookups() {
		this._lookupEpoch++;
		this.stopRequests(this._requests);
		this._pauses.clear();
	},

	stopRequests(requests) {
		// A stale transport handle must not block other requests from stopping.
		const callbacks = [...requests];
		requests.clear();
		for (const cancel of callbacks) {
			try {
				cancel();
			}
			catch (error) {
				// Transport errors can include the original request URL.
				Zotero.logError(new Error("Could not stop a catalogue request."));
			}
		}
	},

	checkLookup(epoch) {
		if (epoch.cancelled) throw new Error("Lookup cancelled.");
		if ((epoch.generation ?? epoch) !== this._lookupEpoch) throw new Error("Citation cache was cleared during lookup or the plugin was disabled.");
	},

	get size() {
		return this._cache ? Object.keys(this._cache.items).length : 0;
	},

	idOf(item) {
		return `${item.libraryID}/${item.key}`;
	},

	storedDOI(entry) {
		return entry.doi || entry.openalex?.doi || entry.s2?.externalIds?.DOI;
	},

	/** Cache keys survive metadata edits and merges. Only reuse answers that
	 * still identify this work. A matching DOI permits a corrected title. */
	entry(item, current = null) {
		const entry = this._cache?.items[this.idOf(item)];
		if (!entry || item.deleted) return null;
		const doi = this.storedDOI(entry);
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

	/** True if the item still needs a lookup: never looked up, or a service that is switched on did
	 *  not answer the last time (as opposed to answering "unknown paper"). A paper that every service
	 *  called unknown is asked for again when its title, DOI or year was corrected, once the
	 *  catalogues had time to add it, or by a forced lookup. */
	needsFetch(item, entry = this.entry(item)) {
		if (!entry) return true;
		const failed = entry.failed || {};
		if (failed.openalex) return true;
		if ((failed.s2 || entry.s2Skipped) && this.pref("useSemanticScholar", true)) return true;
		if (entry.openalex || entry.s2) return false;
		if (!this.matchesIdentity(this.meta(item), entry)) return true;
		const age = Date.now() - Date.parse(entry.updated);
		return !(age >= 0 && age < this.NOT_FOUND_RETRY_DAYS * 86400000);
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

	/** The DOI as the user wrote it: the field, or a "DOI:" line in Extra for an item
	 * type without one. An empty line must not take the name of the field below it. */
	itemDOI(item) {
		let doi = "";
		try {
			doi = item.getField("DOI") || "";
		}
		catch (e) {
			doi = "";
		}
		return doi || (item.getField("extra") || "").match(/^[ \t]*DOI:[ \t]*(\S+)/im)?.[1] || "";
	},

	meta(item) {
		let year = null;
		try {
			let date = Zotero.Date.strToDate(item.getField("date"));
			if (date && date.year) year = parseInt(date.year);
		}
		catch (e) {
			year = null;
		}
		return { title: item.getField("title") || "", doi: this.normDOI(this.itemDOI(item)), year };
	},

	/** Pending writes must still describe the exact paper requested. */
	matchesIdentity(current, requested) {
		return current.doi === requested.doi && current.title === requested.title && current.year === requested.year;
	},

	// ------------------------------------------------------------------ driver
	/**
	 * Resolve items against the two APIs and store the results.
	 * @param {Zotero.Item[]} items
	 * @param {Object} [options]
	 * @param {boolean} [options.force] - also look up items that are resolved or were recently found nowhere
	 * @param {Object} [options.job] - a cancellation handle from newLookup()
	 * @param {Function} [options.progress] - progress(fraction 0..1, text)
	 * @param {Function} [options.onSource] - onSource(item, source, status) for each catalogue
	 * @returns {Promise<{ attempted: number, resolved: number, incomplete: number, throttled: string[] }>}
	 *     incomplete: items for which a service did not answer (they are looked up again by the next
	 *     fetch); throttled: the services that limited the requests
	 */
	async resolveItems(items, { force = false, progress = null, onSource, job = this.newLookup() } = {}) {
		// Only a forced lookup can authorize replacing stored PDF matches.
		// These references belong to this invocation and never enter the cache.
		job.verified = new Map();
		job.replaced = new Set();
		const epoch = job;
		// A running lookup may drop a catalogue, but never add one the user
		// did not agree to when they started it.
		job.openAlexOnly = !this.pref("useSemanticScholar", true);
		const cache = await this.load();
		this.checkLookup(epoch);
		this.checkCache(cache);

		const pending = this.pendingLookups(items, { force, onSource, openAlexOnly: job.openAlexOnly });
		const result = { attempted: pending.length, resolved: 0, incomplete: 0, throttled: [] };
		if (!pending.length) return result;

		// Store each slice before asking for the next one. A long lookup that is
		// cancelled or fails keeps the answers it has. A service that gave up
		// stays out for the remaining slices.
		const total = pending.length;
		const services = { openAlex: this.breaker(epoch), semantic: this.breaker(epoch) };
		for (let done = 0; done < total; done += this.LOOKUP_SLICE) {
			const slice = pending.slice(done, done + this.LOOKUP_SLICE);
			const range = total > slice.length ? ` · items ${done + 1}–${done + slice.length} of ${total}` : "";
			const report = (share, message) => progress?.((done + share * slice.length) / total, message + range);
			let stored;
			try {
				stored = await this.resolveSlice(slice, { cache, epoch, services, report, force, onSource });
			}
			catch (error) {
				if (onSource) this.reportUnfinishedLookups(pending, done, job, onSource);
				throw error;
			}
			result.resolved += stored.resolved;
			result.incomplete += stored.incomplete;
			result.throttled = stored.throttled;        // the shared breakers remember earlier slices
		}
		progress?.(1, `${result.resolved} of ${this.lookupQuantity(total, "item")} found`);
		return result;
	},

	// Validate the cache identity once per paper, whether it contributes a
	// progress row or goes to a provider. Forced checks bypass this shortcut.
	pendingLookups(items, { force, onSource, openAlexOnly }) {
		const pending = [];
		for (const item of items) {
			if (!item.isRegularItem() || item.deleted) continue;
			const entry = force ? null : this.entry(item);
			if (force || this.needsFetch(item, entry)) pending.push(item);
			else if (onSource) {
				onSource(item, "openalex", this.sourceStatus("openalex", entry.openalex, false, true));
				onSource(item, "s2", openAlexOnly ? "skipped" : this.sourceStatus("s2", entry.s2, false, true));
			}
		}
		return pending;
	},

	// Earlier slices are already durable. Retract progress only for unfinished
	// work, including a failed write of the current slice.
	reportUnfinishedLookups(pending, done, job, onSource) {
		const cancelled = job.cancelled || job.generation !== this._lookupEpoch;
		const status = cancelled ? "cancelled" : "failed";
		for (let index = done; index < pending.length; index++) {
			onSource(pending[index], "openalex", status);
			onSource(pending[index], "s2", job.openAlexOnly ? "skipped" : status);
		}
	},

	async resolveSlice(items, { cache, epoch, services, report, force, onSource }) {
		// Capture exactly what each catalogue will see. Recheck it at commit time.
		const sequence = ++this._lookupSequence;
		const identities = new Map(items.map(item => [item.id, this.meta(item)]));
		const answers = await this.fetchProviderAnswers(items, identities, { epoch, services, report, onSource });
		this.checkLookup(epoch);

		// Only the read, merge and write need to wait for other tabs.
		const result = await this.storage.enqueue(async () => {
			this.checkLookup(epoch);
			this.checkCache(cache);
			const updates = new Map();
			const summary = this.reconcileAnswers(items, { sequence, identities, ...answers }, updates);
			await this.commitAnswers(cache, updates);
			if (force) this.recordVerified(items, answers, updates, epoch);
			return summary;
		});
		this.checkLookup(epoch);
		return result;
	},

	// A stored answer may combine this run with older data after a failure.
	// Only trust fresh, successful replies that actually supplied references.
	recordVerified(items, { openAlex, semantic }, updates, job) {
		for (const item of items) {
			const stored = updates.get(this.idOf(item));
			if (!stored || openAlex.failed.has(item.id) || semantic?.failed.has(item.id)) continue;
			const hasReferences = this.usableReferences("openalex", openAlex.works.get(item.id))
				|| this.usableReferences("s2", semantic?.papers.get(item.id));
			if (hasReferences) job.verified.set(item.id, stored);
		}
	},

	usableReferences(source, answer) {
		const references = source === "openalex" ? answer?.referenced_works : answer?.references;
		if (!Array.isArray(references)) return false;
		return references.some(reference => {
			const id = source === "openalex" ? reference : reference?.paperId;
			return typeof id === "string" && id.trim() !== "" && id !== answer.id;
		});
	},

	sourceStatus(source, answer, failed, cached = false) {
		if (failed) return answer ? "partial" : "failed";
		if (!answer) return "missing";
		if (!this.usableReferences(source, answer)) return "empty";
		return cached ? "cached" : "done";
	},

	// DOI batches and individual title searches can touch the same paper.
	// Report each state once and release this slice when the next one starts.
	providerUpdates(source, onSource) {
		if (!onSource) return null;
		const last = new Map();
		const emit = (item, status) => {
			if (last.get(item.id) === status) return;
			last.set(item.id, status);
			onSource(item, source, status);
		};
		return {
			start: item => emit(item, "running"),
			finish: (item, answers, failed) => emit(item, this.sourceStatus(source, answers.get(item.id), failed.has(item.id)))
		};
	},

	async fetchProviderAnswers(items, identities, { epoch, services, report, onSource }) {
		services.openAlex.updates = this.providerUpdates("openalex", onSource);
		services.semantic.updates = this.providerUpdates("s2", onSource);
		epoch.openAlexOnly ||= !this.pref("useSemanticScholar", true);
		const during = share => message => report(share, message);
		const openAlex = await this.resolveOpenAlex(items, identities, during(epoch.openAlexOnly ? 0.5 : 0.25), services.openAlex);
		this.checkLookup(epoch);
		if (onSource) {
			for (const item of items) services.openAlex.updates.finish(item, openAlex.works, openAlex.failed);
		}
		epoch.openAlexOnly ||= !this.pref("useSemanticScholar", true);
		const semantic = !epoch.openAlexOnly
			? await this.resolveSemanticScholar(items, identities, during(0.75), services.semantic)
			: null;
		if (onSource) {
			for (const item of items) {
				if (semantic) services.semantic.updates.finish(item, semantic.papers, semantic.failed);
				else onSource(item, "s2", "skipped");
			}
		}
		return { openAlex, semantic };
	},

	reconcileAnswers(items, batch, updates) {
		const result = { attempted: items.length, resolved: 0, incomplete: 0, throttled: [] };
		if (batch.openAlex.throttled) result.throttled.push("OpenAlex");
		if (batch.semantic?.throttled) result.throttled.push("Semantic Scholar");
		for (const item of items) {
			const entry = this.reconcilePaperAnswer(item, batch, updates);
			if (entry?.openalex || entry?.s2) result.resolved++;
			if (!entry || entry.failed?.openalex || (batch.semantic && entry.failed?.s2)) result.incomplete++;
		}
		return result;
	},

	reconcilePaperAnswer(item, batch, updates) {
		// The paper may have changed, merged or disappeared since the request.
		if (item.deleted) return null;
		const requested = batch.identities.get(item.id);
		const current = this.meta(item);
		if (!this.matchesIdentity(current, requested)) return null;

		// A later request might already have committed this one paper in the batch.
		const key = this.idOf(item);
		const stored = this._cache.items[key];
		const compatible = this.entry(item, current);
		if (this._entrySequence.get(stored) > batch.sequence) return compatible;

		const answer = this.mergeAnswers(item.id, current, compatible || {}, batch);
		// Retain the old identity if there was no replacement. It remains hidden
		// unless the old metadata is restored.
		if (compatible || !stored || answer.openalex || answer.s2) {
			this._entrySequence.set(answer, batch.sequence);
			updates.set(key, answer);
		}
		return answer;
	},

	mergeAnswers(itemID, identity, previous, { openAlex, semantic }) {
		// An unavailable catalogue should leave its previous evidence intact.
		const failed = {
			openalex: openAlex.failed.has(itemID),
			s2: semantic ? semantic.failed.has(itemID) : !!previous.failed?.s2
		};
		const answer = {
			...identity,
			openalex: this.mergeOpenAlex(openAlex.works.get(itemID), previous.openalex, failed.openalex),
			s2: semantic?.papers.get(itemID) || ((!semantic || failed.s2) && previous.s2) || null,
			updated: new Date().toISOString()
		};
		// Older caches stored null for both a miss and a skipped service.
		// Preserve those results until a forced lookup. Mark only known skips.
		if (!semantic && (previous.s2Skipped || previous.s2 === undefined)) answer.s2Skipped = true;
		if (previous.referenceIDs) answer.referenceIDs = previous.referenceIDs;
		if (failed.openalex || failed.s2) answer.failed = failed;
		return answer;
	},

	mergeOpenAlex(work, previous, failed) {
		if (!work) return failed && previous ? previous : null;
		if (!failed || work.id !== previous?.id) return work;
		// A DOI hit followed by a failed preprint search can lack verified aliases.
		return {
			...work,
			ids: [...new Set([work.id, ...(work.ids || []), ...(previous.ids || [])])],
			referenced_works: work.referenced_works?.length ? work.referenced_works : previous.referenced_works || [],
			abstract: work.abstract || previous.abstract || null
		};
	},

	async commitAnswers(cache, changes) {
		if (!changes.size) return;
		cache.items = await this.storage.writeChanges(cache, "items", changes);
		this.invalidateIndexes();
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
		const sequence = ++this._lookupSequence;
		const cache = await this.load();
		this.checkLookup(epoch);
		this.checkCache(cache);

		// Collect the complete response outside the write queue.
		const pending = ids.filter(id => refresh || !cache.works?.[id]);
		const updates = new Map();
		for (let offset = 0; offset < pending.length; offset += 50) {
			this.checkLookup(epoch);
			const chunk = pending.slice(offset, offset + 50);
			const filter = "openalex:" + chunk.map(id => id.replace(/^https?:\/\/openalex\.org\//i, "")).join("|");
			const select = "id,doi,title,type,publication_year,publication_date,cited_by_count,authorships,primary_location,biblio";
			const response = await this.getJSON(this.oaURL("/works", { filter, "per-page": 50, select }));
			this.checkLookup(epoch);
			for (const work of this.oaResults(response)) {
				if (chunk.includes(work.id)) updates.set(work.id, this.referenceMetadata(work));
			}
			// A lookup that runs meanwhile waits for this pause as well.
			const pause = this.pace("openalex", this.OA_PAUSE);
			if (offset + 50 < pending.length) await pause;
		}

		// A second tab may have refreshed just part of this batch.
		if (updates.size) {
			await this.storage.enqueue(async () => {
				this.checkLookup(epoch);
				this.checkCache(cache);
				for (const [id, preview] of updates) {
					if (this._entrySequence.get(cache.works?.[id]) > sequence) updates.delete(id);
					else this._entrySequence.set(preview, sequence);
				}
				if (updates.size) cache.works = await this.storage.writeChanges(cache, "works", updates);
			});
		}
		this.checkLookup(epoch);
		return ids.map(id => ({ id, title: "", ...cache.works?.[id] }));
	},

	/** An imported reference supplies an alias, never a new bibliography. */
	rememberReference(item, id) {
		const cache = this._cache;
		const key = this.idOf(item);
		const requested = this.meta(item);
		return this.storage.enqueue(async () => {
			this.checkCache(cache);
			if (item.deleted) return;
			const metadata = this.meta(item);
			if (this.idOf(item) !== key || !this.matchesIdentity(metadata, requested)) {
				throw new Error("The Zotero item changed during import.");
			}

			// Merge any aliases added while this write was waiting.
			const current = this.entry(item, metadata);
			if (current?.openalex?.id === id || current?.openalex?.ids?.includes(id) || current?.referenceIDs?.includes(id)) return;
			const entry = { ...metadata, ...current, referenceIDs: [...(current?.referenceIDs || []), id] };

			// Keep the last provider sequence so a pending lookup can still fill
			// in the references without removing any newly imported alias.
			this._entrySequence.set(entry, this._entrySequence.get(current) || 0);
			await this.commitAnswers(cache, new Map([[key, entry]]));
		});
	}
};
