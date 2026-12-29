/* Shared text, native-style icons and HTML escaping for the graph page. */
(function () {
	"use strict";

	const findElement = (sel, root = document) => root.querySelector(sel);
	const escapeHTML = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	const PALETTE = ["--tag-blue", "--tag-orange", "--tag-green", "--tag-red", "--tag-purple", "--tag-yellow", "--tag-teal", "--tag-magenta", "--tag-gray", "--tag-plum", "--tag-indigo"];

	// Icons: 20 × 20, drawn with the line weight of Zotero's toolbar icons
	const ICONS = {
		graph: "<circle cx='10' cy='4.5' r='2.6'/><circle cx='4.5' cy='15' r='2.6'/><circle cx='15.5' cy='15' r='2.6'/><path d='M8.8 7 5.7 12.5M11.2 7l3.1 5.5M7.2 15h5.6'/>",
		timeline: "<path d='M2 5h9M6 10h12M2 15h6'/><circle cx='14' cy='5' r='2'/><circle cx='4' cy='10' r='2'/><circle cx='10' cy='15' r='2'/>",
		desk: "<rect x='2.5' y='3' width='6.2' height='9.5' rx='1'/><rect x='11.4' y='7.5' width='6.1' height='9.5' rx='1'/><path d='M3 16h5m4-12h5'/>",
		sidebar: "<rect x='2.5' y='3.5' width='15' height='13' rx='2'/><path d='M7.5 3.5v13'/>",
		pane: "<rect x='2.5' y='3.5' width='15' height='13' rx='2'/><path d='M12.5 3.5v13'/>",
		search: "<circle cx='8.5' cy='8.5' r='5'/><path d='m12.5 12.5 4.5 4.5'/>",
		sliders: "<path d='M3 6h6m4 0h4M3 14h3m4 0h7'/><circle cx='11' cy='6' r='2'/><circle cx='8' cy='14' r='2'/>",
		lookup: "<path d='M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13'/>",
		share: "<path d='M10 12.5V3m0 0L6.5 6.5M10 3l3.5 3.5M3.5 11v4.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V11'/>",
		note: "<path d='M4 3.5h12v9l-4 4H4z'/><path d='M16 12.5h-4v4'/>",
		frame: "<rect x='3' y='4' width='14' height='12' rx='2' stroke-dasharray='2.5 2'/>",
		caret: "<path d='m1.5 3 2.5 2.5L6.5 3' />",
		twisty: "<path d='m6 8 4 4 4-4'/>",
		minus: "<path d='M5 10h10'/>",
		plus: "<path d='M5 10h10M10 5v10'/>",
		fit: "<path d='M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4'/>",
		close: "<path d='m6 6 8 8M14 6l-8 8'/>",
		sort: "<path d='M4 6h12M6 10h8M8 14h4'/>",
		list: "<rect x='2.5' y='3.5' width='3' height='4.5' rx='.6'/><rect x='2.5' y='12' width='3' height='4.5' rx='.6'/><path d='M8.5 4h9m-9 3.5H15m-6.5 5h9m-9 3.5H15'/>",
		left: "<path d='m12 5-5 5 5 5'/>",
		right: "<path d='m8 5 5 5-5 5'/>",
		arrange: "<rect x='3' y='3.5' width='5.5' height='5.5' rx='1'/><rect x='11.5' y='3.5' width='5.5' height='5.5' rx='1'/><rect x='3' y='11.5' width='5.5' height='5.5' rx='1'/><rect x='11.5' y='11.5' width='5.5' height='5.5' rx='1'/>",
		undo: "<path d='M7 4 3.5 7.5 7 11'/><path d='M3.5 7.5H12a4.5 4.5 0 0 1 0 9H8'/>"
	};
	const icon = (name, cls = "") => `<svg class="i ${cls}" viewBox="${name === "caret" ? "0 0 8 8" : "0 0 20 20"}" aria-hidden="true">${ICONS[name]}</svg>`;

	const SHORTCUTS = [
		"Cmd/Ctrl+F    Filter items",
		"1, 2, 3    Switch to Graph, Timeline or Desk",
		"Alt+Left / Right    Go back or forward in Graph and Timeline",
		"Arrow keys    Select the next item. Hold Shift to extend the selection.",
		"Enter    Open the PDF or show the item in the library",
		"M or Menu    Open the selection’s menu",
		"L    Link two selected items",
		"Escape    Clear the selection",
		"+  −  0    Zoom in, zoom out or fit the view",
		"",
		"On the Desk",
		"Alt+Arrow keys    Move selected cards. Hold Shift for larger steps.",
		"Page Down / Page Up    Turn pages on the selected card",
		"N    Add a note",
		"G    Group selected cards",
		"Delete    Remove the selected note, group or manual link",
		"Cmd/Ctrl+Z    Undo"
	].join("\n");

	const strings = {            // every string of the page in one place
		views: { graph: "Graph", timeline: "Timeline", desk: "Desk" },
		layout: "Layout",
		layouts: {
			force: "Constellation",
			neighborhoods: "Research Neighborhoods",
			wheel: "Bundled Citation Wheel",
			pathways: "Citation Pathways"
		},
		sidebar: "Show or Hide the Sidebar", pane: "Show or Hide the Item Pane",
		display: "Display", lookup: "Look Up Citations", export: "Export", arrange: "Arrange", cardDetails: "Card Details",
		addNote: "Add Desk Note", addGroup: "Add Group", undo: "Undo",
		filter: "Filter Items", papers: "Items", relations: "Relations",
		colourBy: { group: "Collections", topic: "Topics" },
		layers: { citation: "Citations", coauthor: "Shared Authors", coupling: "Shared References", related: "Related in Zotero", manual: "My Links" },
		layerHints: {
			citation: "An arrow points to the paper that cites the other one.",
			coauthor: "Works with an author in common.",
			coupling: "Works that cite many of the same works, even if they do not cite each other.",
			related: "Items you linked with Zotero's Related.",
			manual: "Select two papers and press L to link them. Manual links do not count as citations."
		},
		missing: "Often Cited, Not Here",
		itemDisplays: { titleFirst: "Title First", authorFirst: "Author First", titleOnly: "Title Only", authorOnly: "Author Only" },
		cardFields: {
			showYear: "Show Year", showVenue: "Show Publication", showCitations: "Show Citations",
			showReferences: "Show References", showNotes: "Show Note Count"
		},
		sorts: { cited: "Most Cited Here", total: "Most Cited Overall", newest: "Newest First", oldest: "Oldest First", author: "Author", title: "Title" },
		sortHints: { cited: "How many papers in this view cite each item.", total: "Total citations reported by the catalogues.", newest: "", oldest: "", author: "", title: "" },
		referencesHere: count => `References (${count} here)`,
		citedByHere: count => `Cited by (${count} here)`,
		unconnected: "Unconnected"
	};

	window.CGPageTools = { findElement, escapeHTML, PALETTE, icon, SHORTCUTS, strings };
})();
