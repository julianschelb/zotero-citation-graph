/* Validate saved state and track one tab's editing session. The Desk store
 * serializes disk access shared by tabs, including reads during a close.
 */
/* global IOUtils */
"use strict";

var CitationGraphDeskState = {
	isRecord(value) {
		return !!value && typeof value === "object" && !Array.isArray(value);
	},

	require(condition) {
		if (!condition) throw new Error("The saved view has an invalid format.");
	},

	// Older versions omit many fields. Validate only the structure they saved.
	validate(json) {
		const state = JSON.parse(json);
		this.require(this.isRecord(state) && !Object.hasOwn(state, "__proto__"));
		for (const key of ["graph", "timeline", "desk", "sidebar", "layers"]) {
			if (key in state) this.require(this.isRecord(state[key]));
		}
		for (const key of ["selected", "hidden"]) {
			if (key in state) this.require(Array.isArray(state[key]));
		}

		if (state.graph && "positions" in state.graph) this.require(this.isRecord(state.graph.positions));
		if (state.sidebar && "sections" in state.sidebar) this.require(this.isRecord(state.sidebar.sections));
		// Only manual paper links are shared with older layouts. Pass the
		// rest of the saved data through unchanged, even for newer formats.
		if (state.desk && "links" in state.desk) {
			this.require(Array.isArray(state.desk.links) && state.desk.links.every(this.isRecord));
		}

		// A damaged camera can safely fall back to Fit. Keep the original file
		// as the next backup, and leave all other fields untouched.
		return this.restoreCameras(state) ? JSON.stringify(state) : json;
	},

	// A window changes its selection, open view, sidebar and cameras just by
	// being used. The rest of the saved view is the user's work.
	contents(json, { keepTimelineCamera = false } = {}) {
		const state = JSON.parse(json);
		// libraryFrames records the size used to centre each camera, including
		// the space above the lookup row when no paper is selected.
		for (const key of ["selected", "view", "sidebar", "libraryFrames"]) delete state[key];
		if (!keepTimelineCamera && state.timeline) delete state.timeline.transform;
		if (state.graph) {
			delete state.graph.transform;
			delete state.graph.transforms;
		}
		return JSON.stringify(state);
	},

	isCamera(value) {
		// Null means the user has left this view in automatic fit mode.
		if (value == null) return true;
		return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite) && value[2] > 0;
	},

	restoreCameras(state) {
		let changed = false;
		for (const view of [state.graph, state.timeline]) {
			if (view && !this.isCamera(view.transform)) {
				delete view.transform;
				changed = true;
			}
		}

		// Structured layouts keep independent positions under graph.transforms.
		const cameras = state.graph?.transforms;
		if (cameras == null) return changed;
		if (!this.isRecord(cameras)) {
			delete state.graph.transforms;
			return true;
		}
		for (const [layout, camera] of Object.entries(cameras)) {
			if (!this.isCamera(camera)) {
				delete cameras[layout];
				changed = true;
			}
		}
		return changed;
	}
};

var CitationGraphDeskSession = class {
	constructor(store, file) {
		this.store = store;
		this.file = file;
		this.warning = null;
		this.conflict = null;
		this.preserveOriginal = false;
		this.recovery = null;
	}

	load() {
		return this.store.enqueue(this.file, async () => {
			// A failed load must never let this tab overwrite a saved view.
			this.revision = undefined;
			this.warning = null;
			this.preserveOriginal = false;
			this.conflict = null;
			this.lastConflict = undefined;
			const saved = await this.store.readState(this.file, this);
			this.lastSaved = saved?.original ?? null;

			// A tab that closed during a write failure has the latest draft.
			this.recovery = this.store._recoveries.get(this.file)?.at(-1);
			this.revision = this.recovery?.revision ?? this.currentRevision;
			return this.recovery?.json ?? saved?.restored ?? null;
		});
	}

	get currentRevision() {
		return this.store._revisions.get(this.file) || 0;
	}

	get otherDrafts() {
		return this.recovery && this.store._recoveries.get(this.file)?.some(draft => draft !== this.recovery);
	}

	forgetDraft() {
		const drafts = this.store._recoveries.get(this.file);
		const index = drafts?.indexOf(this.recovery) ?? -1;
		if (index !== -1) drafts.splice(index, 1);
		if (!drafts?.length) this.store._recoveries.delete(this.file);
		this.recovery = null;
	}

	rememberDraft(json) {
		if (this.recovery) this.forgetDraft();
		const drafts = this.store._recoveries.get(this.file) || [];
		this.recovery = { json, revision: this.revision };
		drafts.push(this.recovery);
		this.store._recoveries.set(this.file, drafts);
	}

	// A full disk can prevent several windows from closing cleanly. Retain
	// each draft until the corresponding recovery file is durable.
	async archiveOtherDrafts() {
		const drafts = this.store._recoveries.get(this.file);
		for (const draft of drafts.slice()) {
			if (draft === this.recovery) continue;
			await this.store.writeState(this.store.copyName(this.file, "conflict"), draft.json);
			drafts.splice(drafts.indexOf(draft), 1);
		}
	}

	save(json, closing = false) {
		return this.store.enqueue(this.file, async () => {
			json = this.store.checkState(json, closing);
			try {
				if (json.length > this.store.MAX_STATE) throw new Error("The view state is too large to store.");
				if (this.otherDrafts) await this.archiveOtherDrafts();
				await this.commit(json);
				if (this.recovery) this.forgetDraft();
			}
			catch (error) {
				// Successful conflict copies survive a restart. Unsaved edits
				// from a closed tab need an in-memory copy until the next retry.
				if (json === this.lastConflict && this.recovery) this.forgetDraft();
				else if (closing && this.revision !== undefined && json !== this.lastConflict) this.rememberDraft(json);
				throw error;
			}
		});
	}

	async commit(json) {
		if (this.revision === undefined) throw new Error("The view has not finished loading.");
		if (this.revision !== this.currentRevision) return this.resolveConflict(json);
		if (json === this.lastSaved && !this.warning) return;

		// Preserve unreadable originals and never rotate a bad save over a clean backup.
		if (this.preserveOriginal) {
			await IOUtils.copy(this.file, this.store.copyName(this.file, "damaged"));
			this.preserveOriginal = false;
		}
		if (this.lastSaved !== null && !this.warning) await this.store.writeState(this.file + ".bak", this.lastSaved);
		await this.store.writeState(this.file, json);

		this.warning = null;
		this.lastSaved = json;
		this.store._revisions.set(this.file, ++this.revision);
	}

	// True while the file holds the work this window last read or wrote. A
	// draft or backup recovered on load was never the file at this revision.
	isUpToDate(current, options) {
		if (this.lastSaved === null || this.recovery || this.warning) return false;
		try {
			return CitationGraphDeskState.contents(current, options) === CitationGraphDeskState.contents(this.lastSaved, options);
		}
		catch {
			return false;
		}
	}

	async resolveConflict(json) {
		if (json === this.lastSaved && !this.conflict) return;
		if (!this.conflict) {
			const current = await IOUtils.readUTF8(this.file);
			// Two freshly opened windows can save identical initial positions.
			if (json === current) {
				this.revision = this.currentRevision;
				this.lastSaved = json;
				return;
			}
			// Selecting a paper or panning in the other window saves too. It
			// changed nothing this window shows, so these edits belong in the
			// shared file and the other window's save becomes the backup.
			if (this.isUpToDate(current)) {
				this.revision = this.currentRevision;
				this.lastSaved = current;
				return this.commit(json);
			}
		}

		// Reuse this tab's separate file on subsequent saves.
		this.conflict ||= this.store.copyName(this.file, "conflict");
		if (json !== this.lastConflict) await this.store.writeState(this.conflict, json);
		this.lastConflict = json;
		const name = this.conflict.slice(this.store.dir.length + 1);
		throw new Error(`Another window saved this view. This window's edits are kept separately in citation-graph/${this.store.folder}/${name}`);
	}
};
