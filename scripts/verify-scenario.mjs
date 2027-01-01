import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { manifest } from "./package-files.mjs";

const goals = (prefix, count) => Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, "0"));
const journeys = {
	"workspace-checks": goals("W", 11),
	"settings-journeys": goals("S", 6),
	"first-steps": goals("N", 15),
	"editor-journeys": goals("E", 16),
	"library-faults": goals("L", 10),
	"reading-journeys": goals("R", 18)
};

const expected = {
	"canvas-sources": ["drop from another library", "compact PDF and pinned page", "compact image card", "open a linked note in a narrow panel"],
	"graph-limits": ["long title in a counted year", "show the selected hidden group", "narrow topic and relation rows", "narrow export menu", "empty graph zoom", "offline limits"],
	"lookup-actions": ["minimum width lookup", "cancel at minimum width", "details and retry at minimum width", "native success closes automatically"],
	"library-actions": ["native graph colours", "recycled colour cells", "keyboard divider bounds", "stacked reader bounds", "restore pane sizes", "closed return target"],
	"canvas-actions": ["compact paper and tools", "narrow handles and cancelled connection", "format notes at the edges", "dismiss and copy a failed save", "retry from a narrow canvas", "recover a draft after closing the panel"],
	"graph-actions": ["loading outside titles and retry", "missing DOI and citing items", "paper and display commands", "overview chips and retry", "page selection and limit", "open selection across pages", "offline actions"],
	"canvas-details": ["focus after deleting a canvas", "long board names in both layouts", "blank canvas tools", "keyboard connection without a caption", "note formatting and clearing", "deleted Zotero note"],
	"graph-details": ["sort and item fields", "group actions and relation samples", "dot size and display", "hover at four corners", "narrow hover and missing metadata", "offline graph"],
	"sidebar-details": ["unknown and incomplete citations", "empty citation lists", "sort incomplete records", "outside titles and unavailable works", "links without a DOI", "keyboard navigation"],
	"menu-access": ["Tools before selection", "collection commands", "one paper and Tools", "multiple papers", "child note", "standalone note"],
	...journeys, sequences: [],
	"pdf-public": ["import public PDFs", "index public PDFs", "look up public DOIs", "no requests while reading", "measure local links"],
	"desk-scopes": ["edit the same paper on two canvases", "restore each canvas independently"],
	"desk-canvas": [
		"independent page pins", "turn, jump and pin pages independently", "format, recolour and cancel a note",
		"paper, note and local image", "move and connect", "resize and redo at canvas zoom",
		"remove and undo", "autosave and reopen the complete canvas", "scanned page"
	],
	"landmark-tour": ["overview", "paper", "return"],
	"landmark-motion": ["zoom in", "pan", "zoom out"],
	"landmark-comparison": ["constellation"],
	"small-motion": ["small graph", "label fade", "link fade", "same layout"],
	"density-baseline": [1, 4, 50, 100, 150, 250, 350, 500, 700, 999, 1250].map(count => "density " + count),
	demo: ["sample library", "open collection"],
	"canvas-boards": [
		"canvases below the collection tree", "open from the list and from the chooser",
		"papers from two collections on one canvas", "a canvas tab beside a graph tab",
		"one board in the panel and in its tab", "rename and delete", "restore both kinds of tab"
	],
	"docs-media": [
		"sample library", "panel below the list with a PDF", "panel beside the list, layouts and Timeline",
		"a named canvas in the panel and in its tab", "PDF beside the list",
		"graph layouts, Timeline and the PDF in a tab", "list of pictures"
	],
	"library-load": ["large library", "virtual selection", "views and search"],
	"library-pane": [
		"library graph", "independent paper preview", "views and layouts", "linked selection",
		"Canvas transfer", "collection change", "close and reopen"
	],
	"native-colours": [
		"embedded page has Zotero's colours", "embedded views beside and below the list",
		"full tab has Zotero's colours", "full-tab views", "theme change repaints the full tab in place",
		"theme change repaints the embedded page in place", "a hidden tab follows the theme"
	],
	"timeline-panel": [
		"lanes beside the list", "packed rows below the list", "scrolling stays within the years", "selection from the list",
		"counts in a small pane", "empty, one paper and no year", "the tab keeps its camera", "3,000 papers"
	],
	"library-reader": [
		"double-click a paper in the library", "open page two in a tab and sync comments both ways",
		"share annotations with an independent graph reader", "resize the library without replacing the PDF",
		"follow the selected paper", "switch papers and close with a pending comment", "double-click a specific PDF attachment",
		"keep Zotero's Enter shortcut", "respect the library reader preference"
	],
	"graph-reader": [
		"opt in and follow selection", "place a note with the native PDF tool", "annotate and immediately change papers",
		"hand page two to Zotero and sync annotations both ways", "latest selection wins",
		"unattached and missing papers, and a PDF kept without one selected paper", "resize and return from overview",
		"save a pending comment and restore the item pane on close", "close the graph with unsaved comments during selection"
	],
	citations: [
		"headings, icons and totals", "sort all groups without another lookup", "file in nested collection and library",
		"open a PDF in a separate tab", "open metadata in a separate tab", "follow citation in the current tab",
		"keep the active collection tab", "native counts without a paper preview", "restore the selected paper graph", "offline"
	],
	overview: [
		"overview totals without a graph", "decade, year, collection and type",
		"open matches across pages in both views and on a canvas", "show all and retain Timeline and canvas edits",
		"jump from Zotero into existing overview", "close immediately after switching to overview", "offline"
	],
	structure: ["deep and broad tree", "rename and move a branch while selected", "follow citations during imports"],
	"pdf-scale": [
		"index 300 PDFs among 5000 papers", "read 300 PDFs", "reuse all readings", "match one new paper",
		"stop during a read", "finish without repeats", "responsive while reading", "no requests while reading"
	],
	"library-scale": [
		...[20, 1500, 5000, 10000, 25000, 50000, 100000].flatMap(n => [
			"fixture " + n, ...[1, 2, 3, 4, 5].map(round => `library ${n} round ${round}`), "child and mixed selection " + n
		]), "progress and cancellation", "offline"
	],
	lifecycle: ["disable clears live resources", "re-enable restores final edit"],
	"extraction-demo": ["fresh extraction library"],
	extraction: [
		"open from a menu and continue after closing", "reopen from the footer", "run with APIs and reread PDFs",
		"no requests while reading"
	],
	"pdf-citations": [
		"find the sample bibliography", "open the collection offline", "stop and resume on reopening",
		"read only a replacement file", "missing PDF, scan and long book", "short titles and different editions",
		"inspect evidence by keyboard in both themes", "no requests while reading"
	],
	"pdf-edges": [
		"metadata for missing, damaged and unattached PDFs", "render and turn pages after PDF failures",
		"replace a linked PDF while panning", "reopen with the replacement thumbnail"
	],
	interaction: [
		"keyboard filter and selection", "resize while editing", "open PDF and return",
		"cache clear synchronizes pane and graph", "save final wheel camera immediately"
	],
	edgecases: [
		"hand-checked fixture",
		"empty collection with empty child",
		"undated chapter without DOI or citation evidence",
		"note, PDF and mixed selection resolve to B once",
		"three items, nested branch and dual membership",
		"B in the Citations pane and navigation menu",
		"two-page Canvas attachment and manual link",
		"non-citation layers leave citation totals unchanged",
		"force keeps C selected despite matching labels",
		"neighborhoods keeps C selected despite matching labels",
		"wheel keeps C selected despite matching labels",
		"pathways keeps C selected despite matching labels",
		"timeline keeps C selected despite matching labels",
		"canvas keeps C selected despite matching labels",
		"reject a subcollection containing an out-of-scope item",
		"reject subcollection creation in a read-only library",
		"combine a Zotero tag and author in search",
		"keep three papers selected across views",
		"preserve Zotero tags in memory and on disk",
		"hidden group and full-scope paper and link CSVs",
		"cached missing work E, read-only refusal and refresh after import",
		"dismiss lookup and reopen an uncached collection",
		"no catalogue requests"
	],
	selftest: [
		"seed", "model", "tab", "native menu entries", "selection shows in Zotero's item pane",
		"filter", "colour by topic", "graph layouts and focal paper", "timeline", "desk", "turning pages",
		"desk: connect, edit, remove and undo", "kept between sessions", "section in the library",
		"a Zotero tag becomes searchable without moving papers"
	],
	sidenav: [
		"open a collapsed sidebar from Attachments", "graph section icons", "timeline section icons",
		"canvas section icons", "citations after returning to a paper", "clear, select several and reselect"
	],
	navigation: [
		"paper destinations", "graph navigation and history", "timeline navigation and history",
		"canvas navigation and history", "follow citing papers in all alternative graph layouts",
		"reveal a hidden paper", "paper to canvas note and back", "open Zotero note and reuse the originating tab",
		"open Zotero collection and reuse the originating tab", "reference outside the current graph"
	],
	readiness: [...[0, 250, 499, 501, 900].map(ms => `close after ${ms} ms`), "reopen canvas"],
	benchmark: Array.from({ length: 5 }, (_, i) => "open " + i),
	soak: Array.from({ length: 30 }, (_, i) => "cycle " + (i + 1)),
	retention: ["close five populated graph and canvas tabs", "release closed graph and canvas objects"],
	scale: ["narrow a large scope", "limited scope reopens safely", "navigate a windowed list"],
	"upgrade-seed": ["seed both tabs", "board, tags and attachments"],
	upgrade: ["restore both tabs", "board, tags and attachments"],
	"upgrade-back": ["tabs of the earlier version", "work of the earlier version"],
	"upgrade-reopen": ["restore tabs after rollback", "recover the newer edit"],
	"current-paper": [
		"a paper chosen in the list", "a cleared selection keeps the PDF and the item pane", "a paper without a PDF",
		"several papers, and a PDF kept on purpose", "another collection", "a card of a paper that the list does not hold",
		"closing the PDF", "the button in the toolbar", "the same in a graph tab"
	],
	"shared-editing": [
		"a tab that opened behind the library", "Graph in the pane and in its tab, in turn", "Timeline in both",
		"a canvas, and papers that Zotero hands to it"
	],
	"zotero10-toolbar": ["library toolbar opens the selected collection"],
	"zotero11-tabs": ["toolbar in each library tab", "graph and item selection in another window", "one graph edited in two library tabs and two windows"],
	"lookup-notice": [
		"a lookup asked for in the panel", "a command of Zotero reports in the graph in front",
		"a failure is one line, not a dialog", "Zotero's small window without a graph in front"
	],
	lookup: ["lookup", "graph"]
};

function verifyActions(report, scenario, names) {
	assert.deepEqual(report.errors, [], "unhandled error or unexpected window");
	assert.ok(report.actions?.length && report.actions.every(action => action.ok && action.label && action.state), "incomplete action log");
	if (scenario === "sequences") {
		assert.equal(report.actions.length, 40 * names.length);
		for (const [i, action] of report.actions.entries()) {
			assert.ok(action.label.startsWith(names[Math.floor(i / 40)] + " · " + (i % 40 + 1) + "/40 · "), action.label);
		}
	}
	else {
		assert.deepEqual([...new Set(report.actions.map(action => action.goal))], names, "missing actions for a goal");
		for (const step of report.steps) assert.ok(step.detail?.persona && step.detail?.goal, "missing persona or goal");
	}
}

export function verify(status, report, scenario, version = manifest.version, major, seeds = { start: 1, count: 1 }) {
	assert.equal(status.version, version, "unexpected plugin version");
	assert.deepEqual(status.errors, [], "startup errors");
	assert.ok(status.section && status.preview && status.preferencePane, "missing startup registrations");
	assert.equal(status.menus, 3, "missing native menu");
	// The release an upgrade starts from, and returns to, may not record its menu keys.
	const earlier = scenario === "upgrade-seed" || scenario === "upgrade-back";
	if (!earlier) {
		assert.deepEqual([...status.menuKeys].sort(), ["citation-graph-collection", "citation-graph-item", "citation-graph-tools"]);
		assert.equal(status.menuIDs.length, 3);
		assert.equal(new Set(status.menuIDs.filter(Boolean)).size, 3, "duplicate native menu");
	}
	const reopen = scenario === "upgrade-reopen";
	if (scenario === "upgrade" || reopen) {
		assert.ok(report.upgrade?.from && report.upgrade.from !== version, "no previous release restored");
		assert.equal(report.upgrade.to, version);
	}
	if (major) assert.equal(status.zotero.split(".")[0], String(major), "unexpected Zotero version");
	// These scenarios deliberately re-register the plugin after the test starts.
	const restart = scenario === "lifecycle" || (["library-pane", "first-steps", "settings-journeys"].includes(scenario) && report.restarted);
	const deadline = restart ? report.finished : report.started;
	assert.ok(Date.parse(status.started) <= Date.parse(deadline), "stale report");
	assert.ok(Date.parse(report.finished) >= Date.parse(report.started), "incomplete report");
	const script = report.scenario.split(/[\\/]/).at(-1).replace(/\.js$/, "");
	assert.equal(script, earlier || reopen ? "upgrade" : scenario);
	assert.ok(Object.hasOwn(expected, scenario), "unknown scenario");
	for (const [index, step] of report.steps.entries()) {
		// An uncaught driver error is reported as "scenario". Include the action
		// that was underway so identical waits can be distinguished in CI logs.
		const name = step.name === "scenario" ? expected[scenario][index] || step.name : step.name;
		assert.equal(step.ok, true, name + " failed: " + step.error);
	}
	const names = scenario === "sequences"
		? Array.from({ length: seeds.count }, (_, i) => "seed " + (i + seeds.start))
		: expected[scenario].filter(name => name !== "turning pages" || report.steps[0]?.detail?.pdfs);
	assert.deepEqual(report.steps.map(step => step.name), names, "missing or unexpected step");
	if (Object.hasOwn(journeys, scenario) || scenario === "sequences") verifyActions(report, scenario, names);
	return `${scenario} passed all ${names.length} steps on Zotero ${status.zotero} with Citation Graph ${status.version}`;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [data, scenario, version, major] = process.argv.slice(2);
	const read = file => JSON.parse(readFileSync(join(data, "citation-graph", file), "utf8"));
	console.log(verify(read("status.json"), read("dev/report.json"), scenario, version, major));
}
