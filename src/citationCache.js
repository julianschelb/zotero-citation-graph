/* Serialize cache transactions from all tabs. The resolver fetches answers in
 * parallel, then reconciles each batch inside this queue against committed data.
 * A failed write leaves the previous revision visible to readers.
 */
/* global Zotero, IOUtils, PathUtils */

"use strict";

var CitationGraphCache = class {
	constructor() {
		this.pending = null;
	}

	get dir() {
		return PathUtils.join(Zotero.DataDirectory.dir, "citation-graph");
	}

	get path() {
		return PathUtils.join(this.dir, "cache.json");
	}

	async read(version) {
		if (!await IOUtils.exists(this.path)) return { version, items: {} };
		const cache = await IOUtils.readJSON(this.path);
		if (cache?.version !== version || !cache.items ||
			typeof cache.items !== "object" || Array.isArray(cache.items)) {
			throw new Error("Invalid citation cache.");
		}
		return cache;
	}

	/** Register synchronously so shutdown can wait even during preparation. */
	enqueue(transaction) {
		const previous = this.pending || Promise.resolve();

		// Each writer observes its own error. The next one may still recover.
		const pending = previous.then(() => transaction(), () => transaction());
		this.pending = pending;
		const release = () => {
			if (this.pending === pending) this.pending = null;
		};
		pending.then(release, release);
		return pending;
	}

	async flush() {
		// A later writer may have joined while the first one was failing.
		// Drain all admitted work before surfacing an error to shutdown.
		let failure;
		while (this.pending) {
			try {
				await this.pending;
			}
			catch (error) {
				failure ||= error;
			}
		}
		if (failure) throw failure;
	}

	async write(snapshot) {
		await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
		await IOUtils.writeJSON(this.path, snapshot, { tmpPath: this.path + ".tmp" });
	}

	/** Write only a shallow copy of the changed dictionary. The owning
	 * transaction publishes it alongside its index invalidation after success. */
	async writeChanges(cache, section, changes) {
		const next = { ...cache[section] };
		for (const [key, record] of changes) next[key] = record;
		await this.write({ ...cache, [section]: next });
		return next;
	}
};
