/* Saved page state and the synchronous handoff from a closing tab to the host. */
(function () {
	"use strict";

	const { $, T } = window.CGPageTools;
	window.CGViewState = {
		defaults() {
			return {
				version: 1,
				view: "graph",
				colorBy: "group",
				sizeBy: "local",
				labels: "author",
				deskAll: false,
				cardDetails: {
					order: "authorFirst", showYear: true, showVenue: false,
					showCitations: false, showReferences: false, showNotes: false
				},
				lookupDismissed: false,
				layers: { citation: true, coauthor: false, coupling: false, related: true, manual: true },
				hidden: [],
				sort: "cited",
				sidebar: {
					open: window.innerWidth >= 760,
					sections: { papers: true, colour: true, relations: true, missing: false },
					itemDisplay: "titleFirst", showYear: true, showCounts: true
				},
				selected: [],
				graph: { layout: "force", anchor: null, positions: {}, transform: null },
				timeline: { transform: null },
				desk: { cards: {}, notes: [], frames: [], links: [], labels: [], transform: null, arranged: null }
			};
		},

		/** Older tabs can use colour modes and filters that no longer exist. */
		restoreState(saved) {
			const state = this.merge(this.defaults(), saved);
			delete state.rings;
			if (!Object.hasOwn(T.views, state.view)) state.view = "graph";

			// A tab restored directly from an older session may bypass the file reader.
			const cameras = state.graph.transforms;
			if (cameras != null && (typeof cameras !== "object" || Array.isArray(cameras))) delete state.graph.transforms;
			if (!Object.hasOwn(T.itemDisplays, state.sidebar.itemDisplay)) state.sidebar.itemDisplay = "titleFirst";
			if (!state.cardDetails || typeof state.cardDetails !== "object" || Array.isArray(state.cardDetails)) {
				state.cardDetails = this.defaults().cardDetails;
			}
			if (!Object.hasOwn(T.itemDisplays, state.cardDetails.order)) state.cardDetails.order = "authorFirst";
			if (!Object.hasOwn(T.colourBy, state.colorBy)) {
				state.colorBy = "group";
				state.hidden = [];
			}
			if (!Object.hasOwn(T.layouts, state.graph.layout)) state.graph.layout = "force";
			return state;
		},

		/** Apply saved preferences over the defaults, retaining defaults for missing nested keys. */
		merge(base, saved) {
			for (const [key, value] of Object.entries(saved || {})) {
				if (["__proto__", "prototype", "constructor"].includes(key)) continue;
				const nested = value && typeof value === "object" && !Array.isArray(value);
				const hasNestedDefault = Object.hasOwn(base, key) && base[key] && typeof base[key] === "object" && !Array.isArray(base[key]);
				if (nested && hasNestedDefault) this.merge(base[key], value);
				else base[key] = value;
			}
			return base;
		},

		// ---------------------------------------------------------------- what is kept between sessions
		save() {
			this.edit++;
			clearTimeout(this._save);
			this._save = setTimeout(() => this.saveNow(), 500);
		},

		async saveNow() {
			clearTimeout(this._save);
			const edit = this.edit;
			try {
				await this.host.saveState(JSON.stringify(this.state), edit);
				this.saved = Math.max(this.saved, edit);
				if (this.saved === this.edit && this.failedSave) {
					$("#save-alert").hidden = true;
					this.failedSave = false;
				}
			}
			catch (error) {
				if (edit > this.saved) this.saveAlert("Could not save this view. " + error.message, true);
			}
		},

		saveAlert(message, retry) {
			this.failedSave = retry;
			$("#save-alert span").textContent = message;
			$("#save-alert").hidden = false;
			$("#save-retry").hidden = !retry;
			$("#save-retry").onclick = () => this.saveNow();
			$("#save-dismiss").onclick = () => { $("#save-alert").hidden = true; };
			$("#save-copy").onclick = () => this.host.exportText("citation-graph-recovery.json", JSON.stringify(this.state));
		},

		// A posted message may never run once the browser is detached. Hand the
		// final snapshot to the host synchronously, before Zotero closes the tab.
		flush() {
			if (!this.state) return;
			this.view?.cancelDrag?.();
			this.view?.finishNote?.();
			// Camera capture is optional. A detached view must not block note recovery.
			try {
				const [store, key] = this.view?.camera?.() || [this.state[this.state.view], "transform"];
				const before = JSON.stringify(store?.[key]);
				this.view?.remember?.();
				if (before !== JSON.stringify(store?.[key])) this.edit++;
			}
			catch (error) {
				this.host.log("Could not save camera position: " + error.message).catch(() => {});
			}
			if (this.edit <= this.saved) return;
			clearTimeout(this._save);
			window.dispatchEvent(new CustomEvent("citation-graph-snapshot", {
				detail: JSON.stringify({ edit: this.edit, state: this.state })
			}));
		}
	};
})();
