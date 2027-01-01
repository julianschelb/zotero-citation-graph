/* Search a single scope and keep one page of rows and one query index per tab. */
/* global Zotero, CitationGraphResolver */

"use strict";

var CitationGraphSearch = {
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
			count(owner, year, item) {
				const typeID = item.itemTypeID;
				const inGroup = !filters.group || filters.group === groupValue(owner);
				const inYear = range ? year !== null && year >= firstYear && year <= lastYear
					: !filters.year || filters.year === yearValue(year);
				const inType = !filters.type || filters.type === String(typeID);
				if (inYear && inType) increment(groups, owner);
				if (inGroup && inType) increment(years, year);
				if (inGroup && inYear) {
					if (!types.has(typeID)) {
						types.set(typeID, { value: String(typeID), label: typeLabel(typeID), type: item.itemType, count: 0 });
					}
					types.get(typeID).count++;
				}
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
					types: [...types.values()].sort(byCount)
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
		return { id: String(item.id), key: item.key, type: item.itemType, title, year, label };
	},

	normalizeQuery(value) {
		return String(value || "").normalize("NFKC").toLowerCase();
	},

	matchesWords(item, words) {
		if (!words.length) return true;
		const names = item.getCreators().map(creator => [creator.firstName, creator.lastName].join(" "));
		const text = this.normalizeQuery([item.getField("title"), item.getField("firstCreator"),
			item.getField("date"), CitationGraphResolver.itemDOI(item), item.key, ...names].join(" "));
		return words.every(word => text.includes(word));
	},

	/** The picker acknowledges counts only after rendering them. A reload,
	 * different query or invalidated index gets a complete summary again. */
	async readCachedPage(index, start, size, acknowledgement) {
		const { ids, summary } = index;
		const visible = ids.slice(start, start + size);
		const page = this.regular(await this.itemsByIDs(visible));
		if (page.length !== visible.length || summary !== index.summary) return null;
		const result = { ...summary, items: page.map(item => this.overviewRow(item, this.overviewYear(item))) };
		if (acknowledgement === summary.summaryRevision) delete result.facets;
		return result;
	},

	// Revisions remain unique when notifications replace an entire tab index.
	_summaryRevision: 0,

	async searchScope(scope, query, options = {}) {
		const { offset = 0, limit = 100, filters, index, summaryRevision, shouldCancel } = options;
		const start = Math.max(0, Math.trunc(offset) || 0);
		const size = Math.min(250, Math.max(1, Math.trunc(limit) || 100));
		const key = index && JSON.stringify([query, filters]);
		if (index && index.scope === scope && index.key === key) {
			const cached = await this.readCachedPage(index, start, size, summaryRevision);
			if (shouldCancel?.()) return null;
			if (cached) return cached;
		}

		// A tab owns its last completed query. Superseded scans publish nothing.
		const all = await this.scopeItems(scope, options.resultIDs);
		if (shouldCancel?.()) return null;
		const words = this.normalizeQuery(query).split(/\s+/).filter(Boolean);
		const facets = filters && this.scopeFacets(scope, filters);
		const page = new this.QueryPage(this, { start, size, words, facets, keepIDs: !!index });
		if (!await page.scan(all, shouldCancel) || shouldCancel?.()) return null;

		const summary = page.summary(all.length);
		// Only indexed queries with facets retain the IDs needed for paging.
		if (page.ids) {
			summary.summaryRevision = ++this._summaryRevision;
			Object.assign(index, { scope, key, ids: page.ids, summary });
		}
		return { ...summary, items: page.items };
	},

	/** One cancellable scan. Keep only the visible page, the IDs needed for
	 * paging, and up to MAX_SUBSET strings for the "open matches" action. */
	QueryPage: class {
		constructor(model, { start, size, words, facets, keepIDs }) {
			this.model = model;
			this.start = start;
			this.size = size;
			this.words = words;
			this.facets = facets;
			this.ids = keepIDs && facets ? [] : null;
			this.matchIDs = [];
			this.items = [];
			this.matches = 0;
		}

		async scan(all, shouldCancel) {
			const fields = ["itemData"];
			if (this.words.length) fields.push("creators");
			if (this.facets) fields.push("collections");

			// Simple unfiltered requests can load just the visible rows.
			const filtered = this.words.length > 0 || !!this.facets;
			const pool = filtered ? all : all.slice(this.start, this.start + this.size);
			const yieldIfBusy = CitationGraphResolver.yieldClock();
			for (let offset = 0; offset < pool.length; offset += 512) {
				await yieldIfBusy();
				if (shouldCancel?.()) return false;
				const chunk = pool.slice(offset, offset + 512);
				await Zotero.Items.loadDataTypes(chunk, fields);
				if (shouldCancel?.()) return false;
				for (const item of chunk) this.consider(item, filtered);
			}
			if (!filtered) this.matches = all.length;
			return true;
		}

		summary(total) {
			const result = { total, matches: this.matches };
			if (this.facets) {
				result.facets = this.facets.summary();
				// Only offer to open all matches when we retained every ID.
				result.matchIDs = this.matches === this.matchIDs.length ? this.matchIDs : [];
			}
			return result;
		}

		consider(item, filtered) {
			// Assign owners before matching text so duplicate names keep their suffixes.
			const owner = this.facets?.ownerOf(item);
			if (!this.model.matchesWords(item, this.words)) return;
			const year = this.model.overviewYear(item);
			if (this.facets && !this.facets.count(owner, year, item)) return;

			if (filtered) {
				this.matches++;
				this.ids?.push(item.id);
				if (this.facets && this.matches <= this.model.MAX_SUBSET) this.matchIDs.push(String(item.id));
				if (this.matches <= this.start || this.items.length >= this.size) return;
			}
			this.items.push(this.model.overviewRow(item, year));
		}
	}
};
