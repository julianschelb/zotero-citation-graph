/* Saved views, Desk cards and their PDF attachments.
 *
 * One JSON file per scope in <data dir>/citation-graph/desks/ holds the state of its tab: the
 * view that was open, the positions of the papers, and everything the user put on the desk
 * (links drawn by hand, notes, groups). Page thumbnails are cached as JPEG files separately.
 * The PDF bytes and the PDF engine (the pdf.js that ships with Zotero) are handed to the page,
 * which renders them without privileges.
 */

/* global IOUtils, PathUtils, CitationGraphResolver, CitationGraphDeskFiles, CitationGraphDeskSession, CitationGraphDeskState */

"use strict";

var CitationGraphDesk = {
	MAX_STATE: 8 * 1024 * 1024,  // UTF-16 code units, as in previous versions
	...CitationGraphDeskFiles,
	_saves: new Map(),
	_recoveries: new Map(),              // unsaved snapshots after a failed tab close
	_revisions: new Map(),
	_copyID: 0,

	folder: "desks",                      // named in messages that point the user to a file

	get dir() {
		return PathUtils.join(CitationGraphResolver.dir, this.folder);
	},

	get thumbDir() {
		return PathUtils.join(CitationGraphResolver.dir, "thumbnails");
	},

	file(key) {
		return PathUtils.join(this.dir, `${String(key).replace(/[^\w.-]/g, "_")}.json`);
	},

	checkState(json, allowOversize = false) {
		if (typeof json !== "string" || (!allowOversize && json.length > this.MAX_STATE)) {
			throw new Error("The view state is too large to store.");
		}
		return CitationGraphDeskState.validate(json);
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
				return { original: json, restored: this.checkState(json) };
			}
			catch (error) {
				// Recovering the backup would later set the newer file aside.
				if (error.message === CitationGraphDeskState.NEWER_FORMAT) throw error;
				if (!(await IOUtils.exists(file + ".bak"))) {
					throw new Error(`The saved view is damaged. The original file has been kept in citation-graph/${this.folder}.`);
				}
			}
		}
		const backup = file + ".bak";
		if (!(await IOUtils.exists(backup))) return null;
		const json = await IOUtils.readUTF8(backup);
		const restored = this.checkState(json);
		session.warning = "The most recent save was missing or damaged. An earlier copy of this view was recovered.";
		session.preserveOriginal = exists;
		return { original: json, restored };
	},

	session(key) {
		return new CitationGraphDeskSession(this, this.file(key));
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
		json = this.checkState(json);
		const file = this.file(key);
		await this.enqueue(file, async () => {
			await this.writeState(file, json);
			this._revisions.set(file, (this._revisions.get(file) || 0) + 1);
		});
	}
};
