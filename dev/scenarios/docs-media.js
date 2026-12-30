/* The pictures of docs/ and the README, taken from the sample library in a disposable
 * Zotero profile: every screenshot under a stable name and the frames of the recordings.
 * `npm run docs:media` runs this once per theme and files the results (scripts/capture-docs.mjs).
 * The scenario checks only what a picture needs: the right paper, a drawn PDF page, the cards. */
/* global IOUtils, PathUtils, Services, Zotero */
/* exported scenario */

const HTML = "http://www.w3.org/1999/xhtml";
// The README is about 880 pixels wide. A wider window makes its text too small there.
const WINDOW = [1500, 900];
const STILL = 1.5, FRAME = 1, ZOOM = .62;
// The sample papers that get a generated two-page PDF, as in the demo.
const SHEETS = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 19, 21];

async function scenario(dev) {
	const { plugin, win } = dev;
	const doc = win.document, tabs = win.Zotero_Tabs;
	plugin.resolver().getJSON = async () => { throw Error("Catalogue lookups are disabled while the pictures are taken."); };
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label, timeout = 12000) => dev.until(condition, timeout, label);
	// Zotero draws a window in the background paler. Show it as it is while in use, whichever
	// application has the focus during the run. In its test mode the focus manager marks a
	// window as active without raising it, as it does while Firefox's own tests run.
	const activate = () => {
		try {
			Services.prefs.setBoolPref("focusmanager.testmode", true);
			if (Services.focus.activeWindow !== win) win.focus();
		}
		catch { /* The pictures then show the window as it is. */ }
	};
	activate();
	const shots = recorder(dev, activate);
	try {
		const { collection, items, pdfs } = await sampleLibrary(dev);
		const by = start => items.find(item => item.getField("title").startsWith(start));
		const gector = by("GECToR"), felix = by("FELIX"), malmi = by("Encode, Tag, Realize");
		const levenshtein = by("Levenshtein Transformer"), bryant = by("Automatic Annotation");
		check(items.length === 32 && pdfs === SHEETS.length && gector && felix && malmi && levenshtein && bryant, "Incomplete sample library");
		check(!bryant.getAttachments().length && [gector, felix, levenshtein].every(item => item.getAttachments().length), "Unexpected sample PDFs");
		await highlight(gector);
		dev.ok("sample library", { items: items.length, pdfs });

		// ------------------------------------------------------------ what the steps share
		const { view, panel, library } = await dev.openLibraryPane(collection, gector);
		await dev.resize(...WINDOW);
		check(win.innerWidth === WINDOW[0] && win.innerHeight === WINDOW[1], "The window did not take the size of the pictures");
		// Pages and cards are bitmaps. Draw them for a display of twice the density,
		// so that they stay sharp in a picture that is larger than the window.
		const sharpen = (browser) => {
			try {
				const context = browser?.browsingContext?.top;
				if (context && context.overrideDPPX !== 2) context.overrideDPPX = 2;
			}
			catch { /* The pictures are then as sharp as this display. */ }
		};
		sharpen({ browsingContext: win.browsingContext });
		const table = view.itemsView;
		const element = id => view.getElement ? view.getElement(id) : doc.getElementById(id);
		const itemPane = view.itemPane || element("zotero-item-pane");
		const list = plugin._canvasLists.get(view);
		const libraryTab = tabs.selectedID;
		const layout = panel.layout;
		const graphFrame = () => dev.frame(panel.entry.iframe);
		const graph = () => graphFrame().page?.CitationGraphPage?.app;
		const canvasFrame = () => dev.frame(panel.canvas.iframe);
		const board = () => canvasFrame().page?.CitationGraphPage?.app?.view?.canvas;
		const tabButton = id => doc.querySelector('#tab-bar-container .tab[data-id="' + id + '"]');
		const within = (frame, selector) => [frame.doc.querySelector(selector), frame.iframe];
		const settled = () => dev.wait(450);
		const pointer = (frame, target, type, at = {}) => target.dispatchEvent(new frame.win.PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 7, button: 0, ...at
		}));

		// A row of Zotero's list, scrolled into view. The list draws only the rows that show.
		const row = async (item) => {
			const index = table.getRowIndexByID(item.id);
			check(Number.isInteger(index) && index >= 0, "No row for " + item.getField("title"));
			const find = () => panel.tree.querySelector('[id$="-row-' + index + '"]');
			// The list has the keyboard focus, as after a click on one of its rows.
			(panel.tree.querySelector(".virtualized-table") || panel.tree).focus();
			if (table.ensureRowIsVisible) table.ensureRowIsVisible(index);
			else table.tree.scrollToRow(index);
			// Begin the list with a whole row, as after scrolling with the keyboard.
			const first = await wait(find, "row of " + item.getField("title"));
			const body = first.closest(".virtualized-table-body"), height = first.getBoundingClientRect().height;
			if (body && height && body.scrollTop % height) {
				const top = Math.round(body.scrollTop / height) * height;
				const above = first.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
				// Rounding may hide the row at either edge. Keep it in view.
				body.scrollTop = above < top ? top - height : above + height > top + body.clientHeight ? top + height : top;
				await dev.wait(200);
			}
			return wait(find, "row of " + item.getField("title"));
		};
		const selectRow = async (item) => {
			await table.selectItem(item.id);
			await wait(() => table.getSelectedItems()[0]?.id === item.id, "selected row");
		};
		const selectedInGraph = item => wait(() => graph()?.selected.size === 1 && graph().selected.has(String(item.id)), "selection in the panel");

		// The PDF pane shows this paper, and its page is drawn at the density of the pictures.
		const page = (reader) => {
			const index = reader.native?._internalReader?._state.primaryViewStats?.pageIndex;
			const inner = reader.browser?.contentDocument?.querySelector("iframe");
			return Number.isInteger(index) ? inner?.contentDocument?.querySelector('.page[data-page-number="' + (index + 1) + '"] canvas') : null;
		};
		const crisp = canvas => canvas.width >= canvas.getBoundingClientRect().width * STILL;
		let hidpi = null;
		const pdfShown = async (reader, item) => {
			await wait(() => {
				if (reader.displayed !== item.id || reader.browser?.style.visibility !== "visible") return false;
				sharpen(reader.browser);
				return drawn(win, page(reader));
			}, "PDF of " + item.getField("title"), 25000);
			// The first page tells whether this Zotero follows the density. Do not wait for it again if not.
			if (hidpi !== false) {
				hidpi = await dev.until(() => crisp(page(reader)) && drawn(win, page(reader)), 6000, "sharp page").catch(() => false);
			}
			await settled();
		};
		const cardsDrawn = frame => wait(() => {
			const bodies = [...frame.doc.querySelectorAll(".scratch-pdf .scratch-body")];
			return bodies.length && bodies.every(body => drawn(win, body.querySelector("canvas")));
		}, "pages on the cards", 25000);

		// The sidebar follows the selected paper at its Citation Graph section.
		const details = () => itemPane.querySelector("item-details");
		const sidebarShows = async (item, paneID = plugin._previewPaneID) => {
			const shown = await wait(() => details()?.item?.id === item.id && itemPane.mode !== "message" && details(), "item pane of " + item.getField("title"));
			// Zotero opens every paper at the pinned section.
			shown.pinnedPane = paneID === plugin._previewPaneID ? paneID : "";
			await shown.scrollToPane(paneID, "instant");
			if (paneID !== plugin._previewPaneID) return shown.getEnabledPane(paneID);
			return wait(() => {
				const section = shown.getEnabledPane(paneID);
				const focus = section?.querySelector(".cg-mini-node.focus");
				return focus?.dataset.item === String(item.id) && focus.getBoundingClientRect().width && section;
			}, "sidebar graph of " + item.getField("title"));
		};
		const arranged = async (name) => {
			await wait(() => panel.entry.activeView === name && graph()?.view && !graph().view._layoutJob, name + " in the panel");
			await dev.wait(700);
		};
		const showView = async (name) => {
			await dev.click(graphFrame(), '.views [data-view="' + name + '"]');
			await arranged(name);
		};
		const setLayout = async (name) => {
			layout[name].click();
			await wait(() => layout.effectiveLayout === name, "panel " + name + " the list");
			await dev.wait(700);
		};
		const fitGraph = async () => {
			await dev.click(graphFrame(), "#zoom-fit");
			await dev.wait(500);
		};

		// ------------------------------------------------------------ canvases, before any picture shows their list
		const review = await plugin.boards.create(gector.libraryID, "Literature review");
		await plugin.boards.create(gector.libraryID, "Method comparison");
		await wait(() => list.root.querySelectorAll(".cg-canvases-row").length === 2, "both canvases in the list");
		const reviewRow = () => [...list.root.querySelectorAll(".cg-canvases-row")].find(entry => entry.textContent === "Literature review");
		{
			// Zotero's own drag flavour, as when two rows are dropped on the canvas.
			const first = await dev.paneCanvas(panel, review);
			const transfer = new win.DataTransfer();
			transfer.setData("zotero/item", gector.id + "," + felix.id);
			first.frame.doc.querySelector(".scratch").dispatchEvent(new win.DragEvent("drop", {
				dataTransfer: transfer, clientX: 120, clientY: 160, bubbles: true, cancelable: true, view: first.frame.win
			}));
			await wait(() => board()?.cards.length === 2, "two papers on the canvas");
			await cardsDrawn(canvasFrame());
			board().pick(null);
			layout.tabs.buttons.graph.click();
			await wait(() => layout.tab === "graph" && !panel.entry.suspended && graph()?.view, "back on the Citation Graph tab");
		}

		// ------------------------------------------------------------ below the list, with a PDF
		await setLayout("below");
		await showView("graph");
		await selectRow(gector);
		await selectedInGraph(gector);
		await fitGraph();
		await pdfShown(library.reader, gector);
		const preview = await sidebarShows(gector);
		await row(gector);
		await shots.still("library-graph-below");
		const section = preview.getBoundingClientRect();
		await shots.still("paper-preview", shots.area(Math.floor(section.x) - 8, Math.floor(section.y) - 4, Math.ceil(section.width) + 16, Math.ceil(section.height) + 8), 2);

		// Recording: select a paper, follow a citation, clear the selection.
		await shots.frame("follow", [await row(felix)], 1600);
		await selectRow(felix);
		await selectedInGraph(felix);
		await pdfShown(library.reader, felix);
		await sidebarShows(felix);
		const node = item => within(graphFrame(), '.node[data-item="' + item.id + '"]');
		check(node(levenshtein)[0], "The cited paper is not drawn in the panel");
		await shots.frame("follow", node(levenshtein), 1800);
		for (const type of ["pointerdown", "pointerup"]) pointer(graphFrame(), node(levenshtein)[0], type);
		await wait(() => table.getSelectedItems()[0]?.id === levenshtein.id, "the list follows the graph");
		await pdfShown(library.reader, levenshtein);
		await sidebarShows(levenshtein);
		await row(levenshtein);
		const stage = graphFrame().doc.querySelector("svg.graph");
		const corner = [stage, graphFrame().iframe, .12, .14];
		await shots.frame("follow", corner, 1800);
		const spot = shots.middle(...corner), origin = graphFrame().iframe.getBoundingClientRect();
		stage.dispatchEvent(new (graphFrame().win.MouseEvent)("click", {
			bubbles: true, cancelable: true, view: graphFrame().win, clientX: spot.x - origin.x, clientY: spot.y - origin.y
		}));
		await wait(() => !graph().selected.size && !table.getSelectedItems().length && itemPane.mode === "message", "cleared selection");
		check(library.reader.displayed === levenshtein.id && drawn(win, page(library.reader)), "Clearing the selection took the PDF away");
		await settled();
		await shots.frame("follow", null, 2600);
		await shots.still("collection-preview");

		// A paper without a PDF keeps the last one and says why.
		await selectRow(bryant);
		await selectedInGraph(bryant);
		await wait(() => !library.reader.notice.hidden && library.reader.notice.textContent.includes("Automatic Annotation"), "notice for a paper without a PDF");
		check(library.reader.displayed === levenshtein.id, "A paper without a PDF replaced the reader");
		await sidebarShows(bryant);
		await row(bryant);
		await settled();
		await shots.still("pdf-notice", shots.around(panel.tree.parentElement));
		dev.ok("panel below the list with a PDF", {
			hidpi: hidpi !== false, layout: layout.effectiveLayout, active: !doc.documentElement.matches(":-moz-window-inactive")
		});

		// ------------------------------------------------------------ beside the list
		library.close();
		await wait(() => !library.reader && !doc.querySelector(".cg-reader"), "closed PDF pane");
		await setLayout("beside");
		await selectRow(gector);
		await selectedInGraph(gector);
		await sidebarShows(gector);
		await fitGraph();
		await row(gector);
		await shots.still("library-graph");
		// Timeline has the room for one lane per group here. Show the selected paper between
		// the papers it cites and those that cite it.
		await showView("timeline");
		const years = () => graphFrame().doc.querySelector(".timeline-panel");
		const end = () => years().scrollWidth - years().clientWidth;
		const plan = () => graph().view.panel.plan;
		const centre = async (year) => {
			const span = plan().spans.find(candidate => candidate.year === year);
			check(span, "No year " + year + " in Timeline");
			years().scrollLeft = Math.max(0, Math.min(end(), Math.round(span.x + span.width / 2 - years().clientWidth / 2)));
			await dev.wait(700);
		};
		await wait(() => plan()?.mode === "lanes", "Timeline in lanes beside the list");
		await centre(2020);
		await shots.still("timeline");
		await showView("graph");

		// Recording: both layouts, Timeline and the graph in a tab of its own.
		await shots.frame("layouts", [layout.below], 1600);
		await setLayout("below");
		await fitGraph();
		await row(gector);
		await shots.frame("layouts", within(graphFrame(), '.views [data-view="timeline"]'), 1600);
		await showView("timeline");
		await wait(() => plan()?.mode === "packed", "Timeline in packed rows below the list");
		await centre(2020);
		await shots.still("timeline-below");
		const wheel = async (delta) => {
			years().dispatchEvent(new (graphFrame().win.WheelEvent)("wheel", { deltaY: delta, bubbles: true, cancelable: true }));
			await dev.wait(500);
		};
		const scrollable = end();
		check(scrollable > 200, "Timeline has nothing to scroll in the pictures: " + scrollable);
		years().scrollLeft = 0;
		await dev.wait(400);
		const track = [years(), graphFrame().iframe, .62, .55];
		await shots.frame("layouts", track, 1300);
		await wheel(Math.round(scrollable / 2));
		await shots.frame("layouts", track, 1200);
		await wheel(scrollable);
		check(years().scrollLeft === end(), "Timeline did not reach its last year");
		await shots.frame("layouts", within(graphFrame(), '.views [data-view="graph"]'), 1600);
		await showView("graph");
		await shots.frame("layouts", [layout.openButton], 1600);
		layout.openButton.click();
		const graphTab = await wait(() => {
			const open = [...plugin._tabs].find(([, entry]) => !entry.board);
			const tab = open && dev.frame(open[1].iframe, open[0]);
			const app = tab?.page?.CitationGraphPage?.app;
			return tabs.selectedID === tab?.id && app?.view && !app.view._layoutJob && app.nodes.length === items.length && tab;
		}, "graph in a tab of its own", 30000);
		await dev.wait(1200);
		await shots.frame("layouts", [tabButton(libraryTab)], 2200);
		tabs.select(libraryTab);
		await wait(() => tabs.selectedID === libraryTab && !panel.entry.suspended && graph()?.view, "back in the library");
		await dev.wait(700);
		await shots.frame("layouts", [layout.beside], 1600);
		await setLayout("beside");
		await fitGraph();
		await row(gector);
		dev.ok("panel beside the list, layouts and Timeline", { scrollable });

		// ------------------------------------------------------------ a named canvas
		// A card dragged by its heading to a place on the board, as when tidying up.
		const cardOf = (item, kind = "paper") => canvasFrame().doc.querySelector('.scratch-' + kind + '[data-item="' + item.id + '"]');
		const data = card => board().cards.find(entry => entry.id === Number(card.dataset.piece));
		const moveCard = async (card, x, y) => {
			const frame = canvasFrame(), scale = board().viewport.t.k, entry = data(card);
			const handle = card.querySelector("header"), box = (handle.getBoundingClientRect().height ? handle : card).getBoundingClientRect();
			const from = { clientX: box.left + box.width / 2, clientY: box.top + Math.min(box.height / 2, 8) };
			const to = { clientX: from.clientX + (x - entry.x) * scale, clientY: from.clientY + (y - entry.y) * scale };
			pointer(frame, handle, "pointerdown", from);
			pointer(frame, handle, "pointermove", to);
			pointer(frame, handle, "pointerup", to);
			// A drag begins after three pixels on the screen.
			const near = Math.max(3, 4 / scale);
			await wait(() => Math.abs(entry.x - x) < near && Math.abs(entry.y - y) < near, "a card in its place");
		};
		const tidy = async () => {
			board().pick(null);
			board().fit(false);
			await cardsDrawn(canvasFrame());
			await settled();
		};
		await shots.frame("canvas", [reviewRow()], 1600);
		reviewRow().click();
		await wait(() => layout.tab === "canvas" && panel.canvas?.board.id === review.id && !panel.canvas.suspended && board()?.cards.length === 2, "the canvas from the list");
		await cardsDrawn(canvasFrame());
		const left = data(cardOf(gector)), gap = 40;
		const [x0, y0] = [left.x, left.y], column = left.w + gap;
		await moveCard(cardOf(felix), x0 + column, y0);
		await tidy();
		await shots.frame("canvas", [await row(levenshtein)], 1600);
		await selectRow(levenshtein);
		await wait(() => !board().selection, "the canvas after a selection in the list");
		await settled();
		await shots.frame("canvas", within(canvasFrame(), '[data-tool="paper"]'), 1600);
		canvasFrame().doc.querySelector('[data-tool="paper"]').click();
		await wait(() => board().cards.length === 3 && cardOf(levenshtein), "the paper from the list on the canvas");
		await moveCard(cardOf(levenshtein), x0 + 2 * column, y0);
		await tidy();
		const pin = () => cardOf(levenshtein).querySelector('[aria-label="Pin current page"]');
		await wait(() => pin() && !pin().disabled, "Pin on the new card");
		await shots.frame("canvas", [pin(), canvasFrame().iframe], 1600);
		pin().click();
		const pinned = await wait(() => board().cards.length === 4 && cardOf(levenshtein, "page"), "the pinned page");
		await moveCard(pinned, x0 + 2 * column + (left.w - data(pinned).w) / 2, y0 + left.h + gap);
		await tidy();
		await shots.frame("canvas", within(canvasFrame(), '[data-tool="note"]'), 1600);
		canvasFrame().doc.querySelector('[data-tool="note"]').click();
		const field = await wait(() => canvasFrame().doc.querySelector(".scratch-note .note-text[contenteditable=true]"), "the new note");
		field.textContent = "Which edits can both models make in one pass?";
		field.dispatchEvent(new (canvasFrame().win.Event)("input", { bubbles: true }));
		board().notes.finish();
		const note = () => canvasFrame().doc.querySelector(".scratch-note");
		await moveCard(note(), x0 + (left.w + column - data(note()).w) / 2, y0 + left.h + 2 * gap);
		await tidy();
		// Drag the round handle of a paper onto the note.
		const connect = (from) => {
			const port = from.querySelector(".port"), frame = canvasFrame();
			const at = (target) => {
				const box = target.getBoundingClientRect();
				return { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
			};
			pointer(frame, port, "pointerdown", at(port));
			pointer(frame, port, "pointermove", at(note()));
			pointer(frame, port, "pointerup", at(note()));
		};
		await shots.frame("canvas", [cardOf(gector).querySelector(".port"), canvasFrame().iframe], 1600);
		connect(cardOf(gector));
		connect(cardOf(felix));
		await wait(() => board().links.length === 2, "the note connected to two papers");
		await tidy();
		await shots.frame("canvas", [layout.openButton], 1800);
		await sidebarShows(levenshtein);
		await row(levenshtein);
		await shots.still("canvas");
		await shots.still("canvases", shots.around(element("zotero-collections-tree"), list.root), 2);

		layout.openButton.click();
		const canvasTab = await wait(() => {
			const open = [...plugin._tabs].find(([, entry]) => entry.board?.id === review.id);
			const tab = open && dev.frame(open[1].iframe, open[0]);
			const canvas = tab?.page?.CitationGraphPage?.app?.view?.canvas;
			return tabs.selectedID === tab?.id && canvas?.cards.length === 5 && tab;
		}, "canvas in a tab of its own", 30000);
		const tabBoard = () => canvasTab.page.CitationGraphPage.app.view.canvas;
		await cardsDrawn(canvasTab);
		tabBoard().fit(false);
		await cardsDrawn(canvasTab);
		await dev.wait(900);
		await shots.frame("canvas", [tabButton(graphTab.id)], 2000);
		await shots.still("canvas-tab");
		const bar = doc.getElementById("zotero-title-bar").getBoundingClientRect();
		await shots.still("tabs", shots.area(0, 0, Math.ceil(tabButton(canvasTab.id).getBoundingClientRect().right) + 60, Math.ceil(bar.bottom) + 47), 2);
		tabs.select(graphTab.id);
		await wait(() => tabs.selectedID === graphTab.id && !plugin._tabs.get(graphTab.id).suspended, "the graph tab");
		await dev.wait(900);
		await shots.frame("canvas", [tabButton(canvasTab.id)], 2000);
		tabs.select(canvasTab.id);
		await wait(() => tabs.selectedID === canvasTab.id, "the canvas tab again");
		await dev.wait(900);
		await shots.frame("canvas", [tabButton(libraryTab)], 2000);
		tabs.select(libraryTab);
		await wait(() => tabs.selectedID === libraryTab && !panel.canvas.suspended && board()?.cards.length === 5, "the same canvas in the library");
		await cardsDrawn(canvasFrame());
		await dev.wait(700);
		await shots.frame("canvas", null, 2800);

		// The same canvas below the list.
		await setLayout("below");
		await tidy();
		await row(levenshtein);
		await shots.still("canvas-below");
		await setLayout("beside");
		dev.ok("a named canvas in the panel and in its tab", { cards: board().cards.length, links: board().links.length });

		// ------------------------------------------------------------ the PDF follows the list without the panel
		panel.close();
		await wait(() => !panel.entry && !layout.root, "closed panel");
		// A double-click opens the PDF of its row. From then on the PDF follows the selection.
		await selectRow(gector);
		await library.openPaper(gector);
		await pdfShown(library.reader, gector);
		await selectRow(felix);
		await pdfShown(library.reader, felix);
		await sidebarShows(felix, "info");
		await row(felix);
		await settled();
		await shots.still("library");
		await dev.resize(1100, 900);
		await wait(() => library.reader.root.getBoundingClientRect().top > panel.tree.getBoundingClientRect().top + 100, "PDF below the list in a narrow window");
		await pdfShown(library.reader, felix);
		await row(felix);
		await shots.still("library-narrow");
		await dev.resize(...WINDOW);
		library.close();
		await wait(() => !library.reader, "closed PDF pane");
		dev.ok("PDF beside the list");

		// ------------------------------------------------------------ a graph in a tab of its own
		const full = graphTab, entry = plugin._tabs.get(full.id);
		const app = () => full.page.CitationGraphPage.app;
		const part = id => full.doc.getElementById(id);
		const command = (...args) => dev.call(full, "command", ...args);
		const select = (...papers) => dev.call(full, "select", papers.map(paper => String(paper.id)));
		const fit = async () => {
			await wait(() => app().view && !app().view._layoutJob, "settled view in the tab");
			part("zoom-fit").click();
			await dev.wait(900);
		};
		tabs.select(full.id);
		await wait(() => tabs.selectedID === full.id && !entry.suspended && app()?.view, "the graph tab");
		if (part("sidebar").hidden) part("tb-sidebar").click();
		if (!entry.pane.collapsed) await command("pane");
		await command("view", "graph");
		select();
		for (const [name, still] of [["force", "graph"], ["neighborhoods", "neighborhoods"], ["wheel", "wheel"], ["pathways", "pathways"]]) {
			// Pathways starts from the paper that is selected when it is chosen.
			if (name === "pathways") select(malmi);
			await command("layout", name);
			await wait(() => full.doc.querySelector('svg.graph[data-layout="' + name + '"]') && app().state.graph.layout === name, name + " layout");
			select();
			await fit();
			await shots.still(still);
		}
		await command("layout", "force");
		await fit();

		// Recording: zoom in on a paper, select it and zoom out again. Every frame is the
		// real graph at a camera position between the two ends.
		{
			const graphView = app().view, svg = full.doc.querySelector("svg.graph").getBoundingClientRect();
			const home = { x: graphView.viewport.t.x, y: graphView.viewport.t.y, k: graphView.viewport.t.k };
			const dot = full.doc.querySelector('.node[data-item="' + malmi.id + '"] circle').getBoundingClientRect();
			// The paper's place in the drawing, from where it is on the screen now.
			const focus = { x: (dot.x + dot.width / 2 - svg.x - home.x) / home.k, y: (dot.y + dot.height / 2 - svg.y - home.y) / home.k };
			const zoom = async (to, steps, target) => {
				const from = { x: graphView.viewport.t.x, y: graphView.viewport.t.y, k: graphView.viewport.t.k };
				const startX = from.x + from.k * focus.x, startY = from.y + from.k * focus.y;
				for (let step = 1; step <= steps; step++) {
					const phase = step / steps, eased = phase * phase * (3 - 2 * phase);
					const k = step === steps ? to : from.k * Math.pow(to / from.k, eased);
					const x = startX + (target.x - startX) * eased - k * focus.x, y = startY + (target.y - startY) * eased - k * focus.y;
					const now = graphView.viewport.t, ratio = k / now.k;
					graphView.viewport.zoomAt((x - ratio * now.x) / (1 - ratio), (y - ratio * now.y) / (1 - ratio), ratio);
					await new Promise(resolve => win.requestAnimationFrame(resolve));
					await shots.frame("zoom", null, step === steps ? 500 : 70, ZOOM, 0);
				}
			};
			await shots.frame("zoom", null, 1300, ZOOM, 0);
			await zoom(2.1, 16, { x: svg.width * .48, y: svg.height * .5 });
			select(malmi);
			await dev.wait(900);
			await shots.frame("zoom", null, 2600, ZOOM, 0);
			select();
			await dev.wait(500);
			await zoom(home.k, 16, { x: home.x + home.k * focus.x, y: home.y + home.k * focus.y });
			check(Math.abs(graphView.viewport.t.k - home.k) < .001, "The zoom did not return to the whole collection");
		}

		await command("view", "timeline");
		await wait(() => app().state.view === "timeline" && app().view, "Timeline in the tab");
		if (entry.pane.collapsed) await command("pane");
		select(gector);
		await wait(() => entry.details.item?.id === gector.id, "item pane of the tab");
		await fit();
		await entry.details.scrollToPane(plugin._paneID, "instant");
		await dev.wait(900);
		// How far the drawing reaches below its pane after Zoom to Fit, for the report.
		const drawing = [...full.doc.querySelectorAll("svg.graph .node")].map(mark => mark.getBoundingClientRect().bottom);
		const overflow = Math.round(Math.max(...drawing) - part("stage").getBoundingClientRect().bottom);
		const zoomed = Math.round(app().view.viewport.t.k * 100);
		await shots.still("timeline-selected");

		// The PDF beside the graph, with its annotations, and in a narrow window.
		await command("view", "graph");
		await wait(() => app().state.view === "graph" && app().view, "Graph in the tab");
		part("tb-reader").click();
		await wait(() => entry.reader, "PDF pane of the tab");
		select(gector);
		await pdfShown(entry.reader, gector);
		if (!part("sidebar").hidden) part("tb-sidebar").click();
		await fit();
		await entry.details.scrollToPane(plugin._previewPaneID, "instant");
		await dev.wait(600);
		await shots.still("reader");
		const readerDoc = () => entry.reader.browser.contentDocument;
		readerDoc().getElementById("sidebarToggle").click();
		(await wait(() => readerDoc().getElementById("viewAnnotations"), "sidebar of the PDF")).click();
		await wait(() => readerDoc().querySelector("[data-sidebar-annotation-id]"), "sample highlight in the sidebar");
		await entry.details.scrollToPane(plugin._paneID, "instant");
		await pdfShown(entry.reader, gector);
		await shots.still("annotations");
		readerDoc().getElementById("sidebarToggle").click();
		await dev.resize(927, 800);
		await wait(() => entry.pane.collapsed, "item pane closed in a narrow window");
		await pdfShown(entry.reader, gector);
		await fit();
		await shots.still("reader-narrow");
		await command("pane");
		await wait(() => !entry.pane.collapsed && entry.details.item?.id === gector.id, "item pane in a narrow window");
		await entry.details.scrollToPane("info", "instant");
		await pdfShown(entry.reader, gector);
		await fit();
		await shots.still("reader-stacked");
		await command("pane");
		await dev.resize(...WINDOW);
		dev.ok("graph layouts, Timeline and the PDF in a tab", { layout: app().state.graph.layout, timelineZoom: zoomed, timelineBelowPane: overflow });

		await shots.finish({ theme: win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", window: WINDOW, hidpi: hidpi !== false });
		dev.ok("list of pictures", { stills: shots.media.stills.length, frames: Object.values(shots.media.loops).map(frames => frames.length) });
	}
	catch (error) {
		shots.hide();
		await dev.shot("failure", { scale: 1 });
		throw Error(error.message + " " + error.stack);
	}
}

/** The sample collection with a reading sheet for some papers. The launcher writes
 * those sheets for a few scenarios by name. Make them here with the same generator. */
async function sampleLibrary(dev) {
	const root = PathUtils.parent(dev.report.scenario, 3);
	const sheets = PathUtils.join(PathUtils.parent(Zotero.DataDirectory.dir), "sheets");
	await IOUtils.makeDirectory(sheets, { ignoreExisting: true });
	// The generator is a module for Node. Without its exports it loads as a plain script.
	const source = await IOUtils.readUTF8(PathUtils.join(root, "scripts", "fixture-pdf.mjs"));
	const script = PathUtils.join(sheets, "fixture-pdf.js");
	await IOUtils.writeUTF8(script, source.replace(/^export /gm, ""));
	const tools = {};
	Services.scriptloader.loadSubScriptWithOptions(PathUtils.toFileURI(script), { target: tools, allowUnsafeURL: true });
	await IOUtils.remove(script);
	const sample = await IOUtils.readJSON(PathUtils.join(root, "dev", "sample-library.json"));
	for (const index of SHEETS) {
		await IOUtils.writeUTF8(PathUtils.join(sheets, index + ".pdf"), tools.makeReadingSheet(sample.items[index]));
	}
	return dev.seed({ pdfDir: sheets, limit: 32 });
}

// One real Zotero highlight with a comment on the first page, as in the demo.
async function highlight(paper) {
	const mark = new Zotero.Item("annotation");
	mark.libraryID = paper.libraryID;
	mark.parentID = (await paper.getBestAttachment()).id;
	mark.annotationType = "highlight";
	mark.annotationText = "Tag, Not Rewrite";
	mark.annotationComment = "Compare these edits with Malmi et al. (2019).";
	mark.annotationColor = "#ffd400";
	mark.annotationPageLabel = "1";
	mark.annotationSortIndex = "00000|000079|00120";
	mark.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[48, 651, 206, 671]] });
	await mark.saveTx();
}

// A page that is not drawn yet is one flat colour.
function drawn(win, canvas) {
	if (!canvas?.width || !canvas.height) return false;
	const probe = win.document.createElementNS(HTML, "canvas");
	probe.width = probe.height = 40;
	const context = probe.getContext("2d");
	context.drawImage(canvas, 0, 0, 40, 40);
	const data = context.getImageData(0, 0, 40, 40).data;
	let low = 255, high = 0;
	for (let i = 0; i < data.length; i += 4) {
		const light = (data[i] + data[i + 1] + data[i + 2]) / 3;
		low = Math.min(low, light);
		high = Math.max(high, light);
	}
	return high - low > 24;
}

/** Screenshots under stable names and the frames of each recording, listed in media.json.
 * A frame shows the result of one action and a ring on the control that the next one uses. */
function recorder(dev, prepare) {
	const { win } = dev;
	const media = { stills: [], loops: {} };
	const ring = win.document.createElementNS(HTML, "div");
	ring.style.cssText = [
		"position:fixed", "z-index:2147483647", "width:30px", "height:30px", "margin:-15px 0 0 -15px", "box-sizing:border-box",
		"border-radius:50%", "border:2px solid rgb(255 149 0)", "background:rgb(255 149 0 / .28)",
		"box-shadow:0 0 0 1px rgb(0 0 0 / .3)", "pointer-events:none", "display:none"
	].join(";");
	win.document.documentElement.append(ring);
	// The middle of an element in window coordinates, or another point of it. An element
	// of a page needs the browser that shows the page.
	const middle = (target, browser = null, x = .5, y = .5) => {
		const box = target.getBoundingClientRect();
		const origin = browser ? browser.getBoundingClientRect() : { x: 0, y: 0 };
		return { x: origin.x + box.x + box.width * x, y: origin.y + box.y + box.height * y };
	};
	const area = (x, y, width, height) => ({ getBoundingClientRect: () => ({ x, y, width, height }) });
	const hide = () => { ring.style.display = "none"; };
	return {
		media, middle, area, hide,
		/** The whole pixels that these elements cover together. */
		around(...elements) {
			const boxes = elements.map(element => element.getBoundingClientRect());
			const x = Math.floor(Math.min(...boxes.map(box => box.left))), y = Math.floor(Math.min(...boxes.map(box => box.top)));
			return area(x, y, Math.ceil(Math.max(...boxes.map(box => box.right))) - x, Math.ceil(Math.max(...boxes.map(box => box.bottom))) - y);
		},
		async still(name, element = null, scale = STILL) {
			hide();
			prepare();
			await dev.wait(250);
			media.stills.push({ name, file: await dev.shot("still-" + name, { scale, element }) });
		},
		async frame(loop, target, ms, scale = FRAME, pause = 250) {
			const frames = media.loops[loop] ||= [];
			if (target) {
				if (!target[0]) throw Error("Nothing to point at in frame " + (frames.length + 1) + " of " + loop);
				const { x, y } = middle(...target);
				Object.assign(ring.style, { left: x + "px", top: y + "px", display: "block" });
			}
			else hide();
			prepare();
			if (pause) await dev.wait(pause);
			frames.push({ file: await dev.shot("frame-" + loop + "-" + String(frames.length + 1).padStart(2, "0"), { scale }), ms });
			hide();
		},
		async finish(facts) {
			ring.remove();
			await IOUtils.writeJSON(PathUtils.join(dev.out, "media.json"), { ...facts, ...media });
		}
	};
}
