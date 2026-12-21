/* Citation Graph — settings pane logic. Runs in Zotero's preferences window;
 * the plugin object is reachable as Zotero.CitationGraph. */

/* global Zotero, document */

var CitationGraphPrefs = {
	init() {
		this.updateCacheInfo();
	},

	updateCacheInfo() {
		const plugin = Zotero.CitationGraph;
		const label = document.getElementById("cg-cache-info");
		if (!plugin || !label) {
			return;
		}
		const resolver = plugin.resolver();
		label.value = `Citation data of ${resolver.size} items · ${resolver.dir}`;
	},

	async clearCache() {
		const plugin = Zotero.CitationGraph;
		if (!plugin) {
			return;
		}
		await plugin.clearCache();
		this.updateCacheInfo();
	}
};
