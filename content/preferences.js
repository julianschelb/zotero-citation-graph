/* Zotero loads this script into the pane's sandbox before inserting the controls.
 * An inline command runs in the window and cannot see this scope. Bind only the
 * pane that Zotero announces as loaded, then let its controls own the listeners. */

/* global Zotero, document */

var CitationGraphPrefs = {
	init(pane) {
		this.updateCacheInfo();
		pane.addEventListener("showing", () => this.updateCacheInfo());
		pane.querySelector("#cg-clear").addEventListener("command", () => this.clearCache());
	},

	updateCacheInfo(failed = false) {
		const plugin = Zotero.CitationGraph;
		const label = document.getElementById("cg-cache-info");
		if (!plugin || !label) {
			return;
		}
		const resolver = plugin.resolver();
		const count = resolver.size;
		label.value = `Citation data for ${count === 1 ? "1 item" : count + " items"} · ${resolver.dir}`;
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
			await plugin.clearCache();
			this.updateCacheInfo();
		}
		catch {
			// A partial clear must be visible where the user can retry it.
			this.updateCacheInfo(true);
		}
		finally {
			button.disabled = false;
		}
	}
};

document.addEventListener("load", function settingsLoaded(event) {
	if (event.target.id !== "citation-graph-prefs") return;
	document.removeEventListener("load", settingsLoaded, true);
	CitationGraphPrefs.init(event.target);
}, true);
