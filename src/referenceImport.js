/* Bibliography suggestions and Zotero reference imports. Keep provider
 * lookups outside the transaction that detects duplicates and adds items.
 */
/* global CitationGraphResolver, CitationGraphModel, Zotero */
"use strict";

var CitationGraphReferenceImport = {
	// Source settings can change while Zotero looks for a duplicate or
	// loads its translators. Check again at each network boundary.
	requireCatalogue() {
		if (!this.citationSources().catalogue) throw new Error("Enable catalogues in Citation Graph Settings first.");
	},

	async findMissingReferences(items, missing) {
		const resolver = CitationGraphResolver;
		this.requireCatalogue();
		const works = await resolver.lookupWorks(missing.map(reference => reference.id));

		// Different provider records may describe the same library item.
		const titles = new Set(), dois = new Set();
		for (const item of items) {
			const metadata = resolver.meta(item);
			titles.add(resolver.normTitle(metadata.title));
			if (metadata.doi) dois.add(metadata.doi);
		}
		return missing.map((reference, index) => ({ ...works[index], ...reference }))
			.filter(work => work.title && !titles.has(resolver.normTitle(work.title)) && !(work.doi && dois.has(work.doi)));
	},

	/** The library can hold a suggested work outside the collection in view.
	 * File that item there instead of importing a second copy. */
	async addSuggestedWork(work, libraryID, collectionID) {
		let existing;
		await Zotero.DB.executeTransaction(async () => {
			existing = await this.matchingReference(work, libraryID);
			const collection = this.referenceDestination(libraryID, collectionID);
			if (existing && collection && !existing.inCollection(collection.id)) {
				await collection.addItem(existing.id, { skipSelect: true });
			}
		});
		return existing ? 1 : this.addByDOI(work.doi, libraryID, collectionID);
	},

	/** Adds a work by DOI to the library (and the collection of the view), with Zotero's own lookup. */
	async addByDOI(doi, libraryID, collectionID) {
		this.requireCatalogue();
		const translate = new Zotero.Translate.Search();
		translate.setIdentifier({ DOI: String(doi) });
		const translators = await translate.getTranslators();
		if (!translators.length) throw new Error("no metadata found for this DOI");
		this.requireCatalogue();
		translate.setTranslator(translators);
		const items = await translate.translate({ libraryID, collections: collectionID ? [collectionID] : false });
		return items.length;
	},

	referenceDestination(libraryID, collectionID) {
		if (!Zotero.Libraries.get(libraryID)?.editable) throw new Error("This library is read-only.");
		if (collectionID == null) return null;
		const collection = Zotero.Collections.get(collectionID);
		if (!collection || collection.deleted || collection.libraryID !== libraryID || !collection.isEditable()) {
			throw new Error("The selected collection is no longer available.");
		}
		return collection;
	},

	/** Include papers whose citations have never been looked up. A DOI
	 * takes precedence over a title match. Never choose between duplicates. */
	async matchingReference(work, libraryID) {
		const resolver = CitationGraphResolver;
		const doi = resolver.normDOI(work.doi);
		const title = resolver.normTitle(work.title);
		const search = new Zotero.Search();
		search.libraryID = libraryID;
		search.addCondition("joinMode", "any");
		search.addCondition("url", "is", work.id);
		search.addCondition("title", "is", work.title);
		if (doi) {
			search.addCondition("DOI", "contains", doi);
			search.addCondition("extra", "contains", doi);
		}
		const ids = await search.search();
		const candidates = (await Zotero.Items.getAsync(ids)).filter(item =>
			item.libraryID === libraryID && !item.deleted && item.isRegularItem());
		await Zotero.Items.loadDataTypes(candidates, ["itemData", "creators", "collections"]);
		const exact = [], similar = [];
		for (const item of candidates) {
			const meta = resolver.meta(item);
			if (doi && meta.doi && doi !== meta.doi) continue;
			if ((doi && doi === meta.doi) || item.getField("url") === work.id) exact.push(item);
			else if (title && meta.year && meta.year === work.year && resolver.normTitle(meta.title) === title) {
				if (this.matchesReferenceAuthor(item, work)) similar.push(item);
			}
		}
		const matches = exact.length ? exact : similar;
		if (matches.length > 1) throw new Error("Several items match this reference. Check for duplicates in Zotero.");
		return matches[0];
	},

	// Two papers can share a generic title and year. Require the same lead
	// author before accepting a match without stronger evidence.
	matchesReferenceAuthor(item, work) {
		const author = CitationGraphModel.authorsOf(item)[0];
		const name = work.authors?.[0];
		if (!author || !name) return false;
		const imported = Zotero.Utilities.cleanAuthor(name, "author", name.includes(","));
		const [family, initial] = CitationGraphModel.authorKey(author).split("|");
		const [otherFamily, otherInitial] = CitationGraphModel.authorKey(imported).split("|");
		return !!family && family === otherFamily && (!initial || !otherInitial || initial === otherInitial);
	},

	/** A reference without a DOI can still become a regular Zotero item. */
	referenceItem(work, libraryID) {
		const item = new Zotero.Item(work.itemType || "journalArticle");
		item.libraryID = libraryID;
		const set = (field, value) => {
			if (!value || !Zotero.ItemFields.isValidForType(Zotero.ItemFields.getID(field), item.itemTypeID)) return false;
			item.setField(field, String(value));
			return true;
		};
		item.setField("title", work.title);
		set("date", work.date || work.year);
		set("url", work.id);
		set("libraryCatalog", "OpenAlex");
		if (work.doi && !set("DOI", work.doi)) set("extra", "DOI: " + work.doi);
		const venues = { conferencePaper: "proceedingsTitle", bookSection: "bookTitle", preprint: "repository" };
		set(venues[work.itemType] || "publicationTitle", work.venue);
		for (const field of ["volume", "issue", "pages"]) set(field, work[field]);
		const names = [...(work.authors || []), ...(work.otherAuthors || [])];
		item.setCreators(names.map(name => Zotero.Utilities.cleanAuthor(name, "author", name.includes(","))));
		return item;
	},

	async addReference(work, libraryID, collectionID = null) {
		this.referenceDestination(libraryID, collectionID);
		if (!work.title || !/^https:\/\/openalex\.org\/W\d+$/i.test(work.id)) throw new Error("Missing OpenAlex reference details.");
		const resolver = CitationGraphResolver;
		const epoch = resolver._lookupEpoch;
		await resolver.load();
		if (resolver.cacheReadError) throw new Error(resolver.cacheReadError);
		// Older previews omitted the item type and all but the first three authors.
		if (!work.itemType || (work.more && !work.otherAuthors)) {
			this.requireCatalogue();
			[work] = await resolver.lookupWorks([work.id], { refresh: true });
			if (!work.title || !work.itemType || (work.more && !work.otherAuthors)) {
				throw new Error("Could not retrieve the item type and authors. Please try again.");
			}
		}
		let item;
		// Serialize the duplicate check and write across windows. No network
		// requests should be made while holding Zotero's database transaction.
		await Zotero.DB.executeTransaction(async () => {
			item = await this.matchingReference(work, libraryID);
			resolver.checkLookup(epoch);
			const collection = this.referenceDestination(libraryID, collectionID);
			if (item) {
				if (collection && !item.inCollection(collection.id)) await collection.addItem(item.id, { skipSelect: true });
			}
			else {
				item = this.referenceItem(work, libraryID);
				if (collection) item.setCollections([collection.id]);
				await item.save({ skipSelect: true });
			}
		});
		if (resolver._lookupEpoch === epoch && !item.deleted) {
			try {
				await resolver.rememberReference(item, work.id);
			}
			catch (error) {
				Zotero.logError(error);
				throw new Error("The item is in Zotero, but its citation link could not be saved. Try adding it again.");
			}
		}
		return item;
	}
};
