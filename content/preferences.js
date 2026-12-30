/* Runs in Zotero's preferences window, where Zotero.CitationGraph exposes the plugin. */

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
		// A clear that fails part-way has still removed data. Show what is left.
		try {
			await plugin.clearCache();
		}
		finally {
			this.updateCacheInfo();
		}
	}
};
