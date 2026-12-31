// Default preferences. Zotero reads this file when the plugin starts; every
// pref lives under extensions.zotero.citationgraph.* and can be changed in
// Settings → Citation Graph.

pref("extensions.zotero.citationgraph.sources", "both");
pref("extensions.zotero.citationgraph.readOnOpen", false);
pref("extensions.zotero.citationgraph.useSemanticScholar", true);
pref("extensions.zotero.citationgraph.s2ApiKey", "");
pref("extensions.zotero.citationgraph.openalexApiKey", "");
pref("extensions.zotero.citationgraph.openalexMailto", "");
pref("extensions.zotero.citationgraph.includeRelated", true);
pref("extensions.zotero.citationgraph.selfTest", false);   // developers only, see README
pref("extensions.zotero.citationgraph.devScenario", "");    // developers only: a scenario file for dev/runner.js
pref("extensions.zotero.citationgraph.devPDFs", "");        // developers only: a folder of PDFs for the sample library
pref("extensions.zotero.citationgraph.devQuit", false);      // developers only: quit when the scenario is done
pref("extensions.zotero.citationgraph.selectionDesks", "[]"); // original desk IDs for restored selections
pref("extensions.zotero.citationgraph.openTabs", "[]");      // the views that were open, to bring them back
pref("extensions.zotero.citationgraph.openCanvasTabs", "");  // the canvases that were open. Empty until this version has run once
pref("extensions.zotero.citationgraph.sectionSort", "oldest");
pref("extensions.zotero.citationgraph.libraryReader", true);
pref("extensions.zotero.citationgraph.libraryLayout", "");
pref("extensions.zotero.citationgraph.canvasList", "open");   // the list of canvases below the collection tree: open or closed
pref("extensions.zotero.citationgraph.paneOpen", true);
pref("extensions.zotero.citationgraph.paneWidth", 360);
