/* Runs in Zotero's preferences window, where Zotero.CitationGraph exposes the plugin. */

/* global Zotero, document */

var CitationGraphPrefs = {
	init() {
		this.updateCacheInfo();
		const sources = Zotero.CitationGraph?.citationSources();
		if (sources) {
			document.getElementById("cg-sources").value = sources.pdf ? (sources.catalogue ? "both" : "pdf") : "catalogue";
			this.enableControls(sources);
		}
	},

	chooseSources(value) {
		const plugin = Zotero.CitationGraph;
		if (!plugin || !["both", "pdf", "catalogue"].includes(value)) return;
		plugin.setPref("sources", value);
		this.enableControls(plugin.citationSources());
	},

	enableControls({ pdf, catalogue }) {
		document.getElementById("cg-read-on-open").disabled = !pdf;
		for (const id of ["cg-use-s2", "cg-s2-key", "cg-oa-key", "cg-mailto"]) {
			document.getElementById(id).disabled = !catalogue;
		}
	},

	updateCacheInfo() {
		const plugin = Zotero.CitationGraph;
		const label = document.getElementById("cg-cache-info");
		if (!plugin || !label) {
			return;
		}
		const resolver = plugin.resolver();
		label.value = `Catalogue data for ${resolver.size} items · ${resolver.dir}`;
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
