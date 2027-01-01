import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
export const filename = `citation-graph-${manifest.version}.xpi`;

export const prerequisites = {
	"src/resolver.js": ["citationCache", "citationProviders", "citationIndex"],
	"src/model.js": ["scopeMembership", "scopeSearch", "graphRelations", "citationEvidence"],
	"src/desk.js": ["deskState", "deskFiles"],
	"src/graphReader.js": ["nativeReader"],
	"src/libraryReader.js": ["nativeReader", "libraryLayout"],
	"src/plugin.js": ["graphPane", "graphBridge", "nativeColours", "graphTabSession", "graphHost", "referenceImport", "graphNavigation", "deskState", "boards", "canvasTabs", "canvasList", "libraryChanges", "libraryColours", "editors", "libraryPane", "lookupReport", "pdfText", "pdfRecords", "pdfReading", "pdfActions", "extractionTask", "extractionWindow", "extraction"],
	"content/graphview.js": ["timelineLayout", "timelineYearList", "timelinePanel", "graphLabels", "graphDetail", "landmarkMotion", "graphDensity", "pageTools"],
	"content/notice.js": ["pageTools"],
	"content/deskview.js": ["deskPages", "canvasState", "canvasnotes", "canvaspdf", "deskcanvas"],
	"content/app.js": ["navigation", "pageTools", "pageBridge", "notice", "viewState", "paperList", "pageCommands", "shortcuts", "libraryView", "boardView"]
};

// Keep this list explicit. Local screenshots, scratch files, test hooks and
// credentials must never enter a release through a recursive directory copy.
export const files = [
	"LICENSE", "manifest.json", "bootstrap.js", "prefs.js", "content/pdfMatcher.js",
	"locale/en-US/citation-graph.ftl",
	...new Set(Object.entries(prerequisites).flatMap(([entry, names]) =>
		names.map(name => entry.split("/")[0] + "/" + name + ".js")
	)),
	...["citations", "desk", "graphReader", "libraryReader", "model", "plugin", "preview", "resolver"].map(name => `src/${name}.js`),
	...[
		"analysis.js", "app.css", "app.js", "canvasnotes.css", "deskcanvas.css", "desknotes.css", "desknotes.js", "deskview.js", "graph.html",
		"graphlayouts.js", "graphview.js", "preferences.js", "preferences.xhtml",
		"scopepicker.js", "viewport.js", "zotero.css", "lib/LICENSE-d3.txt", "lib/d3.min.js",
		"icons/canvas16.svg", "icons/fetch16.svg", "icons/glyph16.svg", "icons/glyph20.svg", "icons/icon.svg",
		"icons/icon48.png", "icons/icon96.png", "icons/open16.svg", "icons/pdf20.svg", "icons/preview.svg", "icons/section16-dark.svg",
		"icons/section16.svg", "icons/section20-dark.svg", "icons/section20.svg"
	].map(path => "content/" + path)
].sort();
