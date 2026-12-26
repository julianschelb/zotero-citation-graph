/* Citation Graph — what a view keeps between sessions, and the PDFs behind the cards.
 *
 * One JSON file per scope in <data dir>/citation-graph/desks/ holds the state of its tab: the
 * view that was open, the positions of the papers, and everything the user put on the desk
 * (links drawn by hand, notes, groups). Page thumbnails are cached as JPEG files separately.
 * The PDF bytes and the PDF engine (the pdf.js that ships with Zotero) are handed to the page,
 * which renders them without privileges.
 */

/* global Zotero, IOUtils, PathUtils, CitationGraphResolver */

"use strict";

var CitationGraphDesk = {
	MAX_STATE: 8 * 1024 * 1024,  // UTF-16 code units, as in previous versions
	MAX_THUMB: 600 * 1024,
	MAX_PDF: 80 * 1024 * 1024,
	_lib: null,
	_saves: new Map(),
	_recoveries: new Map(),              // unsaved snapshots after a failed tab close
	_revisions: new Map(),
	_copyID: 0,

	get dir() {
		return PathUtils.join(CitationGraphResolver.dir, "desks");
	},

	get thumbDir() {
		return PathUtils.join(CitationGraphResolver.dir, "thumbnails");
	},

	file(key) {
		return PathUtils.join(this.dir, `${String(key).replace(/[^\w.-]/g, "_")}.json`);
	},

	/** Accept partial states from older releases, but never silently load a broken
	 * document as an empty Desk. The caller merges missing fields with defaults. */
	checkState(json, allowOversize = false) {
		if (typeof json !== "string" || (!allowOversize && json.length > this.MAX_STATE)) {
			throw new Error("The view state is too large to store.");
		}
		const state = JSON.parse(json);
		const record = value => value && typeof value === "object" && !Array.isArray(value);
		const invalid = () => { throw new Error("The saved view has an invalid format."); };
		if (!record(state) || Object.hasOwn(state, "__proto__")) invalid();
		for (const key of ["graph", "timeline", "desk", "sidebar", "layers"]) {
			if (key in state && !record(state[key])) invalid();
		}
		for (const key of ["selected", "hidden"]) {
			if (key in state && !Array.isArray(state[key])) invalid();
		}
		if (state.graph && "positions" in state.graph && !record(state.graph.positions)) invalid();
		if (state.sidebar && "sections" in state.sidebar && !record(state.sidebar.sections)) invalid();
		for (const layout of [state.desk, state.desk?.own]) {
			if (layout == null) continue;
			if (!record(layout)) invalid();
			if ("cards" in layout && (!record(layout.cards) || !Object.values(layout.cards).every(record))) invalid();
			for (const key of ["notes", "frames", "links", "labels"]) {
				if (key in layout && (!Array.isArray(layout[key]) || !layout[key].every(record))) invalid();
			}
			for (const note of layout.notes || []) {
				if ("text" in note && typeof note.text !== "string") invalid();
				if ("paperKeys" in note && !Array.isArray(note.paperKeys)) invalid();
			}
		}
	},

	/** Serialize loads too. A tab reopened as its predecessor closes must read
	 * the last pending edit. A rejected operation must not poison the queue. */
	async enqueue(file, operation) {
		const previous = this._saves.get(file) || Promise.resolve();
		const next = previous.catch(() => {}).then(operation);
		this._saves.set(file, next);
		try {
			return await next;
		}
		finally {
			if (this._saves.get(file) === next) this._saves.delete(file);
		}
	},

	async flush() {
		while (this._saves.size) await Promise.allSettled([...this._saves.values()]);
	},

	async readState(file, session) {
		const exists = await IOUtils.exists(file);
		if (exists) {
			// A permissions error is different from corrupt data. Never overwrite
			// a file that could not be read with an older version of the desk.
			const json = await IOUtils.readUTF8(file);
			try {
				this.checkState(json);
				return json;
			}
			catch (error) {
				if (!(await IOUtils.exists(file + ".bak"))) {
					throw new Error("The saved view is damaged. The original file has been kept in citation-graph/desks.");
				}
			}
		}
		const backup = file + ".bak";
		if (!(await IOUtils.exists(backup))) return null;
		const json = await IOUtils.readUTF8(backup);
		this.checkState(json);
		session.warning = "The most recent save was missing or damaged. An earlier copy of this view was recovered.";
		session.preserveOriginal = exists;
		return json;
	},

	/** One session per tab. Two windows may open the same collection. Keep
	 * separate recovery copies if both change it, rather than losing edits. */
	session(key) {
		const desk = this;
		const file = desk.file(key);
		let revision;
		let last;
		let lastConflict;
		return {
			warning: null,
			conflict: null,
			preserveOriginal: false,
			recovery: null,

			get otherDrafts() {
				return this.recovery && desk._recoveries.get(file)?.some(draft => draft !== this.recovery);
			},

			forgetDraft() {
				const drafts = desk._recoveries.get(file);
				const index = drafts?.indexOf(this.recovery) ?? -1;
				if (index !== -1) drafts.splice(index, 1);
				if (!drafts?.length) desk._recoveries.delete(file);
				this.recovery = null;
			},

			// A full disk can prevent multiple windows from closing cleanly.
			// On retry, keep each other draft until its own copy is durable.
			async archiveOtherDrafts() {
				const drafts = desk._recoveries.get(file);
				for (const draft of drafts.slice()) {
					if (draft === this.recovery) continue;
					await desk.writeState(desk.copyName(file, "conflict"), draft.json);
					drafts.splice(drafts.indexOf(draft), 1);
				}
			},

			load() {
				return desk.enqueue(file, async () => {
					this.warning = null;
					this.preserveOriginal = false;
					this.conflict = null;
					revision = undefined;
					lastConflict = undefined;
					last = await desk.readState(file, this);
					this.recovery = desk._recoveries.get(file)?.at(-1);
					revision = this.recovery?.revision ?? (desk._revisions.get(file) || 0);
					return this.recovery?.json ?? last;
				});
			},

			async save(json, closing = false) {
				return desk.enqueue(file, async () => {
					desk.checkState(json, closing);
					try {
						if (json.length > desk.MAX_STATE) throw new Error("The view state is too large to store.");
						if (this.otherDrafts) await this.archiveOtherDrafts();
						await this.commit(json);
						if (this.recovery) this.forgetDraft();
					}
					catch (error) {
						if (json === lastConflict && this.recovery) {
							// The conflicting edit now has a durable copy. The next
							// reopen should show the other window's main file.
							this.forgetDraft();
						}
						else if (closing && revision !== undefined && json !== lastConflict) {
							// The page and its retry UI may already be gone. A new
							// session must see the edit before it reads the old snapshot.
							if (this.recovery) this.forgetDraft();
							const drafts = desk._recoveries.get(file) || [];
							this.recovery = { json, revision };
							drafts.push(this.recovery);
							desk._recoveries.set(file, drafts);
						}
						throw error;
					}
				});
			},

			async commit(json) {
				if (revision === undefined) throw new Error("The view has not finished loading.");
				if (revision !== (desk._revisions.get(file) || 0)) {
					if (json === last && !this.conflict) return;
					// Two freshly opened windows can save identical initial positions.
					if (!this.conflict && json === await IOUtils.readUTF8(file)) {
						revision = desk._revisions.get(file);
						last = json;
						return;
					}
					if (!this.conflict) this.conflict = desk.copyName(file, "conflict");
					if (json !== lastConflict) await desk.writeState(this.conflict, json);
					lastConflict = json;
					const name = this.conflict.slice(desk.dir.length + 1);
					throw new Error(`Another window saved this view. This window's edits are kept separately in citation-graph/desks/${name}`);
				}
				if (json === last && !this.warning) return;
				if (this.preserveOriginal) {
					await IOUtils.copy(file, desk.copyName(file, "damaged"));
					this.preserveOriginal = false;
				}
				if (last !== null && !this.warning) await desk.writeState(file + ".bak", last);
				await desk.writeState(file, json);
				this.warning = null;
				last = json;
				desk._revisions.set(file, ++revision);
			}
		};
	},

	copyName(file, reason) {
		return `${file.slice(0, -5)}.${reason}-${Date.now()}-${++this._copyID}.json`;
	},

	async writeState(file, json) {
		await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
		await IOUtils.writeUTF8(file, json, { tmpPath: `${file}.tmp` });
	},

	load(key) {
		return this.session(key).load();
	},

	async save(key, json) {
		this.checkState(json);
		const file = this.file(key);
		await this.enqueue(file, async () => {
			await this.writeState(file, json);
			this._revisions.set(file, (this._revisions.get(file) || 0) + 1);
		});
	},

	/** The PDF attachment behind a card: the attachment itself, or the best one of a regular item. */
	async attachment(itemID) {
		let item = Zotero.Items.get(parseInt(itemID));
		if (!item) return null;
		if (item.isRegularItem()) item = await item.getBestAttachment();
		return item && item.isPDFAttachment() ? item : null;
	},

	thumbFile(attachment, page, version) {
		return PathUtils.join(this.thumbDir, `${attachment.libraryID}-${attachment.key}-${version}-p${parseInt(page) || 1}.jpg`);
	},

	async pdfInfo(attachment) {
		let path = await attachment.getFilePathAsync();
		if (!path) return null;
		let info = await IOUtils.stat(path);
		if (!Number.isFinite(info.lastModified) || !Number.isFinite(info.size)) return null;
		let version = `${attachment.libraryID}-${attachment.key}-${Math.trunc(info.lastModified)}-${info.size}`;
		return { path, size: info.size, version };
	},

	async pdfVersion(itemID) {
		const attachment = await this.attachment(itemID);
		const info = attachment && await this.pdfInfo(attachment);
		return info && info.size <= this.MAX_PDF ? info.version : null;
	},

	isThumbnail(data) {
		return data && data.length >= 4 && data.length <= this.MAX_THUMB
			&& data[0] === 0xff && data[1] === 0xd8
			&& data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
	},

	/** A cached page thumbnail (JPEG bytes) or null. */
	async thumb(itemID, page, version) {
		try {
			if (!Number.isSafeInteger(page) || page < 1) return null;
			let attachment = await this.attachment(itemID);
			if (!attachment) return null;
			let info = await this.pdfInfo(attachment);
			if (!info || info.size > this.MAX_PDF || (version && info.version !== version)) return null;
			let file = this.thumbFile(attachment, page, info.version);
			if (await IOUtils.exists(file)) {
				const data = await IOUtils.read(file, { maxBytes: this.MAX_THUMB + 1 });
				if (this.isThumbnail(data)) return data;
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
		return null;
	},

	async saveThumb(itemID, page, bytes, version) {
		let attachment = await this.attachment(itemID);
		if (!attachment || !bytes || typeof bytes !== "object"
			|| bytes.byteLength > this.MAX_THUMB || bytes.length > this.MAX_THUMB
			|| !Number.isSafeInteger(page) || page < 1) return false;
		let data = new Uint8Array(bytes);
		if (!this.isThumbnail(data)) return false;
		let info = await this.pdfInfo(attachment);
		if (!info || info.size > this.MAX_PDF || info.version !== version) return false;
		await IOUtils.makeDirectory(this.thumbDir, { ignoreExisting: true });
		await IOUtils.write(this.thumbFile(attachment, page, version), data);
		return true;
	},

	/** The bytes of the PDF behind a card, or null (no PDF, file not on this computer, too large). */
	async pdf(itemID) {
		let attachment = await this.attachment(itemID);
		if (!attachment) return null;
		let info = await this.pdfInfo(attachment);
		if (!info) return null;
		if (info.size > this.MAX_PDF) return null;
		let bytes = await IOUtils.read(info.path, { maxBytes: this.MAX_PDF + 1 });
		let infoAfterRead = await this.pdfInfo(attachment);
		if (bytes.byteLength !== info.size || !infoAfterRead || infoAfterRead.version !== info.version) {
			throw new Error("PDF changed while being read");
		}
		return { bytes, version: info.version };
	},

	/** The source of the pdf.js that ships with Zotero: the page loads it from a blob, since a
	 *  content page cannot import across resource: origins. */
	async pdfLib() {
		if (!this._lib) {
			this._lib = {
				lib: await Zotero.File.getContentsFromURLAsync("resource://zotero/reader/pdf/build/pdf.mjs"),
				worker: await Zotero.File.getContentsFromURLAsync("resource://zotero/reader/pdf/build/pdf.worker.mjs")
			};
		}
		return this._lib;
	},

	async clearThumbs() {
		try {
			await IOUtils.remove(this.thumbDir, { recursive: true, ignoreAbsent: true });
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
};
