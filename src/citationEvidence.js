/* Combine the two kinds of evidence without adding local findings to a
 * catalogue record. The sidebar needs only the matching method, never PDF text. */
/* global CitationGraphPDFs, CitationGraphResolver, Zotero */

"use strict";

var CitationGraphEvidence = {
	citationSources() {
		const mode = this.pref("sources", "both");
		return {
			pdf: mode !== "catalogue",
			catalogue: mode !== "pdf",
			readOnOpen: !!this.pref("readOnOpen", true)
		};
	},

	async citationEvidence(libraryID) {
		const sources = this.citationSources();
		const readings = sources.pdf && libraryID && typeof CitationGraphPDFs !== "undefined"
			? await CitationGraphPDFs.findings(libraryID) : null;
		return { sources, readings };
	},

	// Looking up who cites the selected paper should not cost another scan of
	// every bibliography on every click. Each saved revision has its own Map.
	_incomingPDFs: new WeakMap(),
	incomingPDFs(readings) {
		if (!this._incomingPDFs.has(readings)) {
			this._incomingPDFs.set(readings, this.indexPDFs(readings));
		}
		return this._incomingPDFs.get(readings);
	},

	async indexPDFs(readings) {
		const incoming = new Map();
		const yieldIfBusy = CitationGraphResolver.yieldClock();
		let count = 0;
		for (const [from, record] of readings) {
			for (const finding of record.findings || []) {
				if (!CitationGraphResolver.drawFinding(finding, from)) continue;
				if (!incoming.has(finding.id)) incoming.set(finding.id, new Map());
				incoming.get(finding.id).set(from, finding);
				if (++count % 1024 === 0) await yieldIfBusy();
			}
		}
		return incoming;
	},

	/** Keep direction explicit. Two papers can cite one another in different
	 * editions, and each direction has its own matching method and sources. */
	catalogueLinks(item, catalogue) {
		const cites = new Map(), citedBy = new Map();
		for (const paper of catalogue?.cites.get(item.id) || []) {
			const via = catalogue.providers.get(item.id).get(paper.id);
			cites.set(paper.id, { paper, via });
		}
		for (const paper of catalogue?.citedBy.get(item.id) || []) {
			const via = catalogue.providers.get(paper.id).get(item.id);
			citedBy.set(paper.id, { paper, via });
		}
		return { cites, citedBy, possible: new Map() };
	},

	async addPDFLinks(item, links, readings) {
		const incoming = (await this.incomingPDFs(readings)).get(item.id);
		const outgoing = readings.get(item.id)?.findings || [];
		const ids = new Set([...(incoming?.keys() || []), ...outgoing.map(finding => finding.id)]);
		if (!ids.size) return;
		const items = await Zotero.Items.getAsync([...ids]);
		const valid = paper => paper && paper.libraryID === item.libraryID && !paper.deleted && paper.isRegularItem();
		const papers = new Map(items.filter(valid).map(paper => [paper.id, paper]));

		// A possible finding is never counted, even if a catalogue independently
		// knows that reference. It stays in the citing paper's own details.
		const include = (group, id, finding) => {
			if (!papers.has(id) || id === item.id) return;
			const via = group.get(id)?.via || [];
			group.set(id, { paper: papers.get(id), via: [...via, "pdf"], pdfMethod: finding.how });
		};
		for (const finding of outgoing) {
			if (finding.grade === "possible") include(links.possible, finding.id, finding);
			else if (CitationGraphResolver.drawFinding(finding, item.id)) include(links.cites, finding.id, finding);
		}
		for (const [id, finding] of incoming || []) include(links.citedBy, id, finding);
	},

	orderedPapers(group) {
		return [...group.values()].filter(({ paper }) => !paper.deleted)
			.map(({ paper }) => ({ paper, ...CitationGraphResolver.meta(paper) }))
			.sort((a, b) => (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title))
			.map(row => row.paper);
	},

	/** A paper can have links even when it has never been looked up. Only
	 * catalogue records supply overall counts and out-of-library references. */
	async neighbours(item) {
		const resolver = CitationGraphResolver;
		const { sources, readings } = await this.citationEvidence(item.libraryID);
		const catalogue = sources.catalogue ? await resolver.libraryEdges(item.libraryID, item.id) : null;
		const links = this.catalogueLinks(item, catalogue);
		if (readings?.size) await this.addPDFLinks(item, links, readings);
		const papers = [...links.cites.values(), ...links.citedBy.values(), ...links.possible.values()];
		if (papers.length) await Zotero.Items.loadDataTypes(papers.map(row => row.paper), ["itemData"]);
		const entry = resolver.entry(item);
		const references = new Set(entry?.openalex?.referenced_works || []);
		return {
			outside: catalogue ? [...references].filter(id => !catalogue.openAlex.has(id) && !catalogue.aliases.has(id)) : [],
			cites: this.orderedPapers(links.cites),
			citedBy: this.orderedPapers(links.citedBy),
			possible: this.orderedPapers(links.possible),
			links, enabled: sources, pdfStatus: readings?.get(item.id)?.status,
			...this.citationSummary(entry),
			sources: [entry?.openalex ? "OpenAlex" : null, entry?.s2 ? "Semantic Scholar" : null].filter(Boolean)
		};
	}
};
