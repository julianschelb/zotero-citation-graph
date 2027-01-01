/* A run owns its progress, never a window. Store just the identifiers
 * and display fields needed to inspect it or repeat it on the same papers. */
"use strict";

var CitationGraphExtractionTask = class {
	constructor(id, items, mode, sources, previous) {
		this.id = id;
		this.mode = mode;
		this.sources = sources;
		this.running = true;
		this.progress = 0;
		this.message = mode === "pdf" ? "Extracting references from PDFs" : "Looking up references online";
		this.steps = sources.filter(source => (source === "pdf") === (mode === "pdf"));
		this.completed = 0;
		this.byID = new Map();
		for (const item of items) {
			const prior = previous?.byID.get(item.id);
			const row = {
				id: item.id, key: item.key, libraryID: item.libraryID, status: "pending",
				title: item.getField("title") || "Untitled",
				pdf: prior?.pdf || "idle", openalex: prior?.openalex || "idle", s2: prior?.s2 || "idle"
			};
			for (const source of this.steps) row[source] = "pending";
			this.byID.set(item.id, row);
		}
		this.rows = Array.from(this.byID.values());
	}

	// The columns distinguish missing sources from failures. Count a row
	// only when every requested source has reported a result.
	update(item, source, status) {
		const row = this.byID.get(item.id);
		if (!row || !this.steps.includes(source) || row[source] === status) return;
		const wasBusy = row.status === "running" || row.status === "pending";
		row[source] = status;
		const states = this.steps.map(step => row[step]);
		row.status = this.itemStatus(states);
		const busy = row.status === "running" || row.status === "pending";
		this.completed += Number(wasBusy) - Number(busy);
	}

	itemStatus(states) {
		if (states.includes("running") || states.includes("pending")) return "running";
		const checked = states.filter(state => state !== "skipped");
		if (!checked.length) return "skipped";
		if (checked.every(state => state === checked[0])) return checked[0];
		if (checked.some(state => ["failed", "partial", "cancelled"].includes(state))) return "partial";
		if (checked.some(state => state === "done" || state === "cached")) return "done";
		return "empty";
	}

	finish({ cancelled = false, error, replaced } = {}) {
		this.running = false;
		for (const row of this.rows) {
			for (const source of this.steps) {
				if (row[source] === "pending" || row[source] === "running") {
					this.update(row, source, cancelled ? "cancelled" : error ? "failed" : "skipped");
				}
			}
			if (replaced?.has(row.id)) row.pdf = "replaced";
		}
		if (cancelled) this.message = "Stopped";
		else if (error) this.message = error;
		else {
			this.progress = 1;
			this.message = "Finished";
			if (replaced) {
				const lists = replaced.size === 1 ? "1 local reference list" : replaced.size + " local reference lists";
				this.message += " · " + lists + " replaced";
			}
		}
	}
};
