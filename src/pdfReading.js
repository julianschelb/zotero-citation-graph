/* One worker per run. It owns the target index, alignment tables and document
 * offsets. Only one PDF is in flight, so a large library cannot queue its texts. */
/* global CitationGraphPDFRecords, CitationGraphPDFText, CitationGraphResolver, ChromeWorker, Zotero, IOUtils */
"use strict";

var CitationGraphPDFRun = class {
	constructor(libraryID, options, summary) {
		this.records = new CitationGraphPDFRecords(libraryID);
		this.options = options;
		this.summary = summary;
		this.dirty = 0;
	}

	async start() {
		await this.records.open();
		const items = await Zotero.Items.getAll(this.records.libraryID, true, false);
		const papers = items.filter(item => item?.libraryID === this.records.libraryID && item.isRegularItem() && !item.deleted);
		this.targets = await this.records.prepare(papers, this.options.stopped);
		if (this.options.stopped()) return;
		await IOUtils.makeDirectory(this.records.folder, { ignoreExisting: true, createAncestors: true });
		if (this.records.changed) this.dirty++;
	}

	async match(text, ownKey, through) {
		if (!this.worker) {
			this.worker = new ChromeWorker("resource://citationgraph/pdfMatcher.js");
			// Limit the synchronous structured clone on Zotero’s main thread.
			for (let i = 0; i < this.targets.length; i += 250) {
				await this.send({ targets: this.targets.slice(i, i + 250) });
			}
		}
		const { found, searched } = await this.send({ text, ownKey, through });
		this.summary.searched += searched;
		return found;
	}

	send(message) {
		return new Promise((resolve, reject) => {
			this.worker.onerror = event => {
				event.preventDefault();
				reject(Error("Could not run the PDF matcher. " + event.message));
			};
			this.worker.onmessage = ({ data }) => resolve(data);
			this.worker.postMessage(message);
		});
	}

	async scan(file, previous, key, refresh) {
		const { records, summary } = this;
		const through = records.data.revision;
		const result = { version: file.version, through, findings: [] };
		if (file.error) return { ...result, status: "error" };
		if (!refresh && previous && !["error", "truncated"].includes(previous.status)
			&& (previous.through === through || previous.status === "empty")) {
			summary.cached++;
			return previous;
		}

		// If only the targets changed, carry forward all still-current hits.
		// Replacements and failed partial extractions start again from scratch.
		let source;
		try {
			const readFrom = refresh ? "extract" : previous?.readFrom;
			source = await CitationGraphPDFText.read(file, records.folder, summary, readFrom);
			result.readFrom = source.readFrom;
		}
		catch {
			return { ...result, status: "error", readFrom: "extract" };
		}
		summary.scanned++;
		if (!source.text?.trim()) return { ...result, status: source.cut ? "truncated" : "empty" };
		const reuse = !refresh && previous?.status === "read" && !source.cut;
		const hits = await this.match(source.text, key, reuse ? previous.through : -1);
		result.findings = reuse ? records.links([previous]).concat(hits) : hits;
		result.status = source.cut ? "truncated" : "read";
		if (!source.cut) summary.read++;
		return result;
	}

	async readPaper(item, attachments) {
		const { records, summary } = this;
		const available = await CitationGraphPDFText.files(item, attachments, this.options.stopped);
		if (!available || this.options.stopped()) return false;
		const previous = records.data.papers[item.key];
		const saved = new Map(previous?.files.map(file => [file.version, file]));
		const files = [];
		let complete = true;
		for (const file of available) {
			const known = saved.get(file.version);
			// Finish the current attachment on Stop, preserving reusable work
			// on later attachments without reporting a completed paper.
			if (this.options.stopped()) {
				complete = false;
				if (known) files.push(known);
				continue;
			}
			// A new version on an existing paper may even have a different
			// attachment key. Only the original PDF is reliable on that pass.
			const refresh = this.options.force || records.rebuild || (previous && !known);
			const result = await this.scan(file, known, item.key, refresh);
			files.push(result);
			if (result.status !== "read") summary[result.status]++;
		}
		if (!files.length) summary.missing++;
		for (const hit of records.links(files)) {
			if (hit.grade === "possible") summary.possible++;
			else summary.links++;
		}
		const status = ["read", "truncated", "error", "empty"].find(s => files.some(file => file.status === s));
		const unchanged = previous?.files.length === files.length && files.every(file => saved.get(file.version) === file);
		if (!unchanged) {
			const versions = new Set(files.map(file => file.version));
			if (previous?.files.some(old => !versions.has(old.version))) records.prune = true;
			records.data.papers[item.key] = { files, status: status || "missing" };
			this.dirty++;
		}
		return complete;
	}

	async flush() {
		if (!this.dirty) return;
		this.dirty = 0;
		await this.records.commit();
		this.summary.changed = true;
		CitationGraphPDFs.snapshots.delete(this.records.libraryID);
	}

	async run(items, report) {
		await this.start();
		try {
			const yieldIfBusy = CitationGraphResolver.yieldClock();
			for (let offset = 0; offset < items.length; offset += 256) {
				await yieldIfBusy();
				if (this.options.stopped()) break;
				const batch = items.slice(offset, offset + 256);
				const attachments = await CitationGraphPDFText.attachments(batch, this.options.stopped, yieldIfBusy);
				if (!attachments) break;
				for (const item of batch) {
					if (!await this.readPaper(item, attachments)) break;
					report();
					if (this.dirty >= 32) await this.flush();
				}
			}
		}
		finally {
			this.worker?.terminate();
			await this.flush();
		}
		// Never prune on a failed commit: the disk still refers to old files.
		await this.records.pruneTexts().catch(error => Zotero.logError(error));
	}
};

// Queue all writers, including deletion. A Clear cancels both active and
// queued reads, then removes the files only after the last write completes.
var CitationGraphPDFs = {
	snapshots: new Map(),
	epoch: 0,
	pending: null,

	findings(libraryID) {
		if (!this.snapshots.has(libraryID)) {
			const records = new CitationGraphPDFRecords(libraryID);
			const snapshot = records.open().then(() => records.snapshot()).catch(() => {
				// A damaged local file must not prevent use of catalogue links.
				this.snapshots.delete(libraryID);
				Zotero.logError(Error("Could not load citations from PDFs. Rebuild them in Citation Graph."));
				return new Map();
			});
			this.snapshots.set(libraryID, snapshot);
		}
		return this.snapshots.get(libraryID);
	},

	enqueue(work) {
		const previous = this.pending || Promise.resolve();
		const pending = previous.then(work, work);
		this.pending = pending;
		const release = () => {
			if (pending === this.pending) this.pending = null;
		};
		pending.then(release, release);
		return pending;
	},

	shutdown() {
		this.epoch++;
		this.snapshots.clear();
		return this.pending;
	},

	clear() {
		this.epoch++;
		return this.enqueue(async () => {
			await IOUtils.remove(CitationGraphPDFRecords.root, { recursive: true, ignoreAbsent: true });
			this.snapshots.clear();
		});
	},

	read(items, { stopped, progress, force = false } = {}) {
		const epoch = this.epoch;
		const options = { force, stopped: () => this.epoch !== epoch || stopped?.() };
		return this.enqueue(() => this.run(items, options, progress));
	},

	async run(items, options, progress) {
		const summary = {
			read: 0, cached: 0, scanned: 0, searched: 0, extracted: 0, long: 0, missing: 0,
			empty: 0, truncated: 0, error: 0, possible: 0, links: 0, stopped: false, changed: false
		};
		const libraries = new Map();
		for (const item of items) {
			if (!item?.isRegularItem() || item.deleted) continue;
			if (!libraries.has(item.libraryID)) libraries.set(item.libraryID, new Set());
			libraries.get(item.libraryID).add(item);
		}
		let done = 0;
		const total = [...libraries.values()].reduce((sum, papers) => sum + papers.size, 0);
		const report = () => {
			done++;
			progress?.(done / total, "Reading PDFs · " + done + " of " + total);
		};
		for (const [libraryID, papers] of libraries) {
			if (options.stopped()) break;
			await new CitationGraphPDFRun(libraryID, options, summary).run([...papers], report);
		}
		summary.stopped = done < total;
		return summary;
	}
};
