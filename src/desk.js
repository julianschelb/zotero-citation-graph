/* Saved graph and Timeline settings, one file per scope in citation-graph/desks. */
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

	// Check only when a panel opens, never while Zotero starts. Share the
	// search across windows, including when there are no older files.
	hasEarlierWork() {
		this.migrationCheck ||= this.findEarlierWork().catch(error => {
			this.migrationCheck = null;
			throw error;
		});
		return this.migrationCheck;
	},

	async findEarlierWork() {
		const index = PathUtils.join(CitationGraphResolver.dir, "boards", "index.json");
		const hidden = new Set();
		if (await IOUtils.exists(index)) {
			const entries = await this.legacyJSON(index);
			for (const entry of Array.isArray(entries?.boards) ? entries.boards : []) {
				if (entry?.id && !entry.hidden) return true;
				if (entry?.legacy) hidden.add(entry.legacy);
			}
		}

		// A manual graph link alone doesn't imply a board. An empty saved
		// card list takes precedence over the earlier layout it replaced.
		if (!await IOUtils.exists(this.dir)) return false;
		for (const file of await IOUtils.getChildren(this.dir)) {
			const key = /^(\d+-(?:C[A-Z0-9]+|library|S[0-9a-f]{12}))\.json$/.exec(PathUtils.filename(file))?.[1];
			if (!key || hidden.has(key)) continue;
			const desk = (await this.legacyJSON(file))?.desk;
			if (desk?.canvas ? desk.canvas.cards?.length : this.hasEarlierLayout(desk)) return true;
		}
		return false;
	},

	hasEarlierLayout(desk) {
		return desk && (Object.keys(desk.cards || {}).length > 0
			|| ["notes", "frames", "labels"].some(key => desk[key]?.length));
	},

	async legacyJSON(file) {
		try {
			return JSON.parse(await IOUtils.readUTF8(file));
		}
		catch {
			// A damaged file should not hide work in the rest of the library.
			return null;
		}
	},

	get dir() {
		return PathUtils.join(CitationGraphResolver.dir, this.folder);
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
			catch {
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
