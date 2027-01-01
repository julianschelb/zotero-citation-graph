/* Per-library revisions keep incremental reads small. A PDF records the last
 * set of titles it was searched against. An edited title, date, author or DOI
 * becomes a new target even when the Zotero item key stays the same. */
/* global CitationGraphResolver, IOUtils, PathUtils, Zotero */
"use strict";

var CitationGraphPDFRecords = class {
	constructor(libraryID) {
		if (!Number.isSafeInteger(libraryID) || libraryID < 1) throw Error("Invalid library");
		this.libraryID = libraryID;
		this.folder = PathUtils.join(CitationGraphPDFRecords.root, String(libraryID));
		this.path = PathUtils.join(this.folder, "findings.json");
		this.data = { format: 1, revision: 0, targets: {}, papers: {} };
	}

	static get root() {
		return PathUtils.join(Zotero.DataDirectory.dir, "citation-graph", "pdf-citations");
	}

	async open() {
		if (!await IOUtils.exists(this.path)) return this;
		// Never replace an unreadable file on an I/O failure. Only discard a
		// cache we actually read and know cannot be used.
		const text = await IOUtils.readUTF8(this.path);
		try {
			const data = JSON.parse(text);
			if (!this.valid(data)) throw Error("Invalid PDF citation data");
			this.data = data;
		}
		catch {
			this.rebuild = true;
			Zotero.logError(Error("Damaged PDF citation data. Extract references again to rebuild it."));
		}
		return this;
	}

	valid(data) {
		const dictionary = value => value && typeof value === "object" && !Array.isArray(value);
		if (data?.format !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0) return false;
		if (!dictionary(data.targets) || !dictionary(data.papers)) return false;
		for (const target of Object.values(data.targets)) {
			if (typeof target?.signature !== "string" || !Number.isSafeInteger(target.revision)
				|| target.revision > data.revision) return false;
		}
		return Object.values(data.papers).every(record => Array.isArray(record?.files)
			&& record.files.every(file => Number.isSafeInteger(file?.through) && file.through <= data.revision
				&& Array.isArray(file.findings) && file.findings.every(hit => typeof hit?.key === "string")));
	}

	// Each read gets its own working copy. A failed disk write must never
	// become the snapshot used by the graph or by the next queued request.
	async prepare(items, stopped) {
		const { targets, revision, papers } = this.data;
		const next = { format: 1, revision, targets: {}, papers: {} };
		const candidates = [];
		const yieldIfBusy = CitationGraphResolver.yieldClock();
		// getAll() provides primary rows. Group libraries need explicit
		// metadata loads before meta() and getCreators() can read the items.
		for (const [index, item] of items.entries()) {
			if (stopped()) break;
			if (index % 256 === 0) {
				const batch = items.slice(index, index + 256);
				await Zotero.Items.loadDataTypes?.(batch, ["itemData", "creators"]);
				if (stopped()) break;
			}
			const { key } = item;
			const { title, doi, year } = CitationGraphResolver.meta(item);
			const creators = item.getCreators().map(({ lastName }) => ({ lastName }));
			const signature = JSON.stringify([title, doi, year, creators.map(author => author.lastName)]);
			if (targets[key]?.signature !== signature) next.revision = revision + 1;
			const target = targets[key]?.signature === signature ? targets[key] : { signature, revision: next.revision };
			next.targets[key] = target;
			if (papers[key]) next.papers[key] = papers[key];
			candidates.push({ key, title, doi, date: year, creators, revision: target.revision });
			if (candidates.length % 64 === 0) await yieldIfBusy();
		}
		if (stopped()) return [];
		this.changed = next.revision !== revision || Object.keys(targets).length !== candidates.length;
		if (this.changed) this.retireStaleMatches(papers, next);
		this.data = next;
		return candidates.sort((a, b) => a.revision - b.revision);
	}

	// A changed target invalidates matches even outside today's collection.
	// Keep the graph stable when the inventory changed but its edges did not.
	retireStaleMatches(papers, next) {
		for (const [key, record] of Object.entries(papers)) {
			const removed = !next.papers[key];
			if (removed) this.prune = true;
			for (const file of record.files) {
				const before = file.findings.length;
				file.findings = file.findings.filter(hit => next.targets[hit.key]?.revision <= file.through);
				if (before && (removed || before !== file.findings.length)) this.linksChanged = true;
			}
		}
	}

	// Keep version keys so a normal collection opening respects the choice
	// and a replacement PDF can be matched again. Leave all files in place.
	preferCatalogue(key) {
		const record = this.data.papers[key];
		if (!record || !record.files.some(file => file.findings.length)) return false;
		for (const file of record.files) file.findings = [];
		record.preferCatalogue = true;
		return true;
	}

	async commit() {
		await IOUtils.writeJSON(this.path, this.data, { tmpPath: this.path + ".tmp" });
	}

	// Remove only our versioned text copies after their replacements are
	// committed. A removed attachment can have moved to another parent.
	async pruneTexts() {
		if (!this.prune && !this.rebuild) return;
		const keep = new Set();
		for (const { files } of Object.values(this.data.papers)) {
			for (const file of files) keep.add(file.version + ".txt");
		}
		for (const path of await IOUtils.getChildren(this.folder)) {
			const name = PathUtils.filename(path);
			if (/^\d+-[A-Za-z0-9]+-\d+-\d+\.txt$/.test(name) && !keep.has(name)) {
				await IOUtils.remove(path, { ignoreAbsent: true });
			}
		}
	}

	// Collapse duplicate attachments to the strongest evidence for each target.
	// Retire findings for a removed or changed target before rechecking the file.
	links(files) {
		const byKey = new Map(), rank = { certain: 3, likely: 2, possible: 1 };
		for (const file of files) {
			for (const hit of file.findings) {
				const target = this.data.targets[hit.key];
				if (!target || target.revision > file.through) continue;
				const previous = byKey.get(hit.key);
				if (!previous || rank[hit.grade] > rank[previous.grade]) byKey.set(hit.key, hit);
			}
		}
		return [...byKey.values()];
	}

	async snapshot() {
		const result = new Map();
		const itemID = key => Zotero.Items.getIDFromLibraryAndKey(this.libraryID, key);
		const yieldIfBusy = CitationGraphResolver.yieldClock();
		for (const [key, record] of Object.entries(this.data.papers)) {
			const id = itemID(key);
			if (!id || record.preferCatalogue) continue;
			const findings = [];
			for (const { key: target, grade, snippet, how } of this.links(record.files)) {
				const cited = itemID(target);
				if (cited && cited !== id) findings.push({ id: cited, grade, snippet, how });
			}
			result.set(id, { status: record.status, findings });
			if (result.size % 64 === 0) await yieldIfBusy();
		}
		return result;
	}
};
