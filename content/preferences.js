/* Zotero loads this script into the pane's sandbox before inserting the controls.
 * An inline command runs in the window and cannot see this scope. Bind only the
 * pane that Zotero announces as loaded, then let its controls own the listeners. */

/* global Zotero, document */

var CitationGraphPrefs = {
	init(pane) {
		this.updateSources();
		const sources = pane.querySelector("#cg-sources");
		sources.addEventListener("command", () => this.chooseSources(sources.value));
		this.updateCacheInfo();
		const clear = pane.querySelector("#cg-clear");
		const prompt = pane.querySelector("#cg-confirm");
		const cancel = pane.querySelector("#cg-cancel");
		const confirm = pane.querySelector("#cg-delete");
		const dismiss = () => {
			prompt.hidden = true;
			clear.setAttribute("aria-expanded", "false");
		};
		const ask = () => {
			const plugin = Zotero.CitationGraph;
			if (!plugin || clear.disabled) return;
			this.count = plugin.resolver().size;
			pane.querySelector("#cg-question").textContent = plugin.string("citation-graph-clear-confirm", { count: this.count });
			prompt.hidden = false;
			clear.setAttribute("aria-expanded", "true");
			cancel.focus();
		};
		const back = () => {
			dismiss();
			clear.focus();
		};
		pane.addEventListener("showing", () => {
			dismiss();
			this.updateSources();
			this.updateCacheInfo();
		});
		clear.addEventListener("command", () => prompt.hidden ? ask() : back());
		cancel.addEventListener("command", back);
		confirm.addEventListener("command", () => {
			if (prompt.hidden || !Zotero.CitationGraph) return;
			// A lookup could have completed while the question was visible.
			if (Zotero.CitationGraph.resolver().size !== this.count) return ask();
			dismiss();
			this.clearCache();
		});
		pane.addEventListener("keydown", event => {
			if (event.key !== "Escape" || prompt.hidden) return;
			event.preventDefault();
			event.stopPropagation();
			back();
		}, true);
	},

	updateSources() {
		const sources = Zotero.CitationGraph?.citationSources();
		if (!sources) return;
		const menu = document.getElementById("cg-sources");
		menu.value = sources.pdf ? (sources.catalogue ? "both" : "pdf") : "catalogue";
		document.getElementById("cg-read-on-open").disabled = !sources.pdf;
		for (const id of ["cg-use-s2", "cg-s2-key", "cg-oa-key", "cg-mailto"]) {
			document.getElementById(id).disabled = !sources.catalogue;
		}
	},

	chooseSources(value) {
		const plugin = Zotero.CitationGraph;
		if (!plugin || !["both", "pdf", "catalogue"].includes(value)) return;
		plugin.setPref("sources", value);
		this.updateSources();
	},

	updateCacheInfo(failed = false) {
		const plugin = Zotero.CitationGraph;
		const label = document.getElementById("cg-cache-info");
		if (!plugin || !label) {
			return;
		}
		const resolver = plugin.resolver();
		const count = resolver.size;
		label.value = `Catalogue data for ${count === 1 ? "1 item" : count + " items"} · ${resolver.dir}`;
		if (failed) label.value = `Could not delete all citation data. Try again. · ${count} remaining`;
		label.setAttribute("tooltiptext", label.value);
	},

	async clearCache() {
		const plugin = Zotero.CitationGraph;
		if (!plugin) {
			return;
		}
		const button = document.getElementById("cg-clear");
		if (!button || button.disabled) return;
		button.disabled = true;
		try {
			await plugin.deleteCitationData();
			this.updateCacheInfo();
		}
		catch {
			// A partial clear must be visible where the user can retry it.
			this.updateCacheInfo(true);
		}
		finally {
			button.disabled = false;
			if (button.isConnected) button.focus();
		}
	}
};

document.addEventListener("load", function settingsLoaded(event) {
	if (event.target.id !== "citation-graph-prefs") return;
	document.removeEventListener("load", settingsLoaded, true);
	CitationGraphPrefs.init(event.target);
}, true);
