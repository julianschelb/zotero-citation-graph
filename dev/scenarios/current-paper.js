/* The paper being read. Zotero's list, the graph, the PDF and the item pane agree
 * on it: a paper chosen anywhere moves the PDF and the item pane, the graph brings
 * it into view, and clearing the selection leaves the PDF and the item pane on the
 * paper they show. The item pane never shows another paper than the PDF beside it,
 * apart from a PDF that is kept on purpose and a selection of several papers. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const pdfDir = plugin.pref("devPDFs", "");
	const { collection, items } = await dev.seed({ pdfDir, limit: 32 });
	const find = title => items.find(item => item.getField("title").startsWith(title));
	const withPDF = items.filter(item => item.isRegularItem() && item.getAttachments().length);
	const paper = find("GECToR"), other = find("Encode, Tag, Realize");
	const third = withPDF.find(item => item !== paper && item !== other);
	const bare = items.find(item => item.isRegularItem() && !item.getAttachments().length);
	const check = (condition, message) => { if (!condition) throw Error(message); };
	if (!paper || !other || !third || !bare) throw Error("The sample lacks a paper for this scenario");
	const tabs = win.Zotero_Tabs;

	try {
		const { view, panel, library } = await dev.openLibraryPane(collection, paper);
		const table = view.itemsView;
		const frame = () => dev.frame(panel.entry.iframe);
		// Null while the panel is closed.
		const app = () => panel.entry && frame().page?.CitationGraphPage?.app;
		const reader = () => library.reader;
		const itemPane = view.getElement ? view.getElement("zotero-item-pane") : win.document.getElementById("zotero-item-pane");
		const details = itemPane.querySelector("item-details");
		// What each of the four shows. The item pane shows one item, or names its mode.
		const state = () => ({
			rows: table.getSelectedItems().map(item => item.id),
			graph: [...(app()?.selected || [])].map(Number),
			pdf: reader()?.displayed ?? null,
			about: reader()?.paper?.id ?? null,
			sidebar: itemPane.mode === "item" ? details.item?.id ?? null : itemPane.mode,
			message: !reader() || reader().message.hidden ? "" : reader().message.textContent
		});
		const expect = (label, wanted) => dev.until(() => {
			const now = state();
			return Object.entries(wanted).every(([key, value]) => JSON.stringify(now[key]) === JSON.stringify(value));
		}, 10000, label).catch(async error => {
			await dev.shot("failure-current-paper", { scale: 1 });
			throw Error(error.message + ": wanted " + JSON.stringify(wanted) + ", found " + JSON.stringify(state()));
		});
		// The item pane and the PDF name the same paper, whatever else is selected.
		const aligned = label => {
			const now = state();
			check(now.about === null || now.sidebar === now.about, label + ": the item pane shows " + now.sidebar + " beside the PDF of " + now.about);
			check(now.pdf === null || now.pdf === now.about, label + ": the PDF on screen is " + now.pdf + ", the pane is about " + now.about);
		};
		const node = id => frame().doc.querySelector('.node[data-item="' + id + '"]');
		const clickNode = item => {
			for (const type of ["pointerdown", "pointerup"]) {
				node(item.id).dispatchEvent(new (frame().win.PointerEvent)(type, { bubbles: true, button: 0, pointerId: 7 }));
			}
		};
		const clearGraph = () => dev.call(frame(), "select", []);
		const inView = item => {
			const dot = node(item.id)?.getBoundingClientRect(), stage = frame().doc.querySelector("svg.graph").getBoundingClientRect();
			return !!dot && dot.left >= stage.left && dot.right <= stage.right && dot.top >= stage.top && dot.bottom <= stage.bottom;
		};
		await expect("the paper that was opened", { rows: [paper.id], pdf: paper.id, sidebar: paper.id });

		// ------------------------------------------------------------ a paper chosen in the list
		await table.selectItem(other.id);
		await expect("a row moves the graph, the PDF and the item pane", { rows: [other.id], graph: [other.id], pdf: other.id, about: other.id, sidebar: other.id });
		aligned("after a row");
		// The graph brings a paper into view that lies outside what it shows.
		const camera = app().view.viewport;
		camera.set(dev.into(frame(), { x: camera.t.x + 4000, y: camera.t.y + 3000, k: camera.t.k }));
		camera.moved = true;
		check(!inView(third), "The graph was not moved away");
		await table.selectItem(third.id);
		await expect("another row", { rows: [third.id], graph: [third.id], pdf: third.id, sidebar: third.id });
		await dev.until(() => inView(third), 5000, "the graph brings the paper of the row into view");
		const zoom = app().view.viewport.t.k;
		await table.selectItem(other.id);
		await dev.until(() => inView(other), 5000, "the graph follows the next row");
		check(app().view.viewport.t.k === zoom, "Following a row changed the zoom");
		dev.ok("a paper chosen in the list");

		// ------------------------------------------------------------ a paper chosen in the graph, and a cleared selection
		clickNode(paper);
		await expect("a dot moves the list, the PDF and the item pane", { rows: [paper.id], graph: [paper.id], pdf: paper.id, about: paper.id, sidebar: paper.id });
		clearGraph();
		await expect("nothing selected", { rows: [], graph: [] });
		await dev.wait(700);
		await expect("the PDF and the item pane stay on the paper", { rows: [], graph: [], pdf: paper.id, about: paper.id, sidebar: paper.id });
		aligned("after clearing the selection in the graph");
		// Until another dot is chosen.
		clickNode(third);
		await expect("the next dot", { rows: [third.id], pdf: third.id, sidebar: third.id });
		clearGraph();
		await expect("cleared again", { rows: [], graph: [], pdf: third.id, sidebar: third.id });
		// Or until a paper is chosen elsewhere.
		await table.selectItem(other.id);
		await expect("a row after a cleared selection", { rows: [other.id], graph: [other.id], pdf: other.id, sidebar: other.id });
		// Clearing the selection in Zotero's own list is the same.
		table.selection.clearSelection();
		await expect("nothing selected in the list", { rows: [], pdf: other.id, about: other.id, sidebar: other.id });
		aligned("after clearing the selection in the list");
		dev.ok("a cleared selection keeps the PDF and the item pane");

		// ------------------------------------------------------------ a paper without a PDF
		await table.selectItem(bare.id);
		await expect("a paper without a PDF takes the place of the last PDF", {
			rows: [bare.id], pdf: null, about: bare.id, sidebar: bare.id, message: "This paper has no PDF attachment."
		});
		check(reader().title.textContent === bare.getField("title"), "The PDF pane is headed " + reader().title.textContent);
		check(!reader().browser || reader().browser.style.visibility === "hidden", "The PDF of the last paper is still on screen");
		clearGraph();
		await dev.wait(500);
		await expect("it stays when the selection is cleared", { rows: [], pdf: null, about: bare.id, sidebar: bare.id });
		await dev.shot("current-paper-no-pdf", { scale: 1 });
		await table.selectItem(paper.id);
		await expect("a PDF again", { rows: [paper.id], pdf: paper.id, sidebar: paper.id, message: "" });
		dev.ok("a paper without a PDF");

		// ------------------------------------------------------------ several papers, and a PDF kept on purpose
		await table.selectItems([paper.id, other.id]);
		await dev.wait(700);
		await expect("several papers leave the PDF", { rows: [paper.id, other.id].sort((a, b) => a - b), pdf: paper.id, about: paper.id });
		check(typeof state().sidebar !== "number" || state().sidebar === paper.id, "The item pane shows one other paper for a selection of several");
		await table.selectItem(other.id);
		await expect("one paper again", { rows: [other.id], pdf: other.id, sidebar: other.id });
		reader().keep.click();
		check(reader().kept, "Keep This PDF did not hold");
		await table.selectItem(third.id);
		await dev.wait(700);
		await expect("a kept PDF stays while the item pane follows the list", { rows: [third.id], pdf: other.id, sidebar: third.id });
		table.selection.clearSelection();
		await expect("with nothing selected the item pane shows the kept paper", { rows: [], pdf: other.id, sidebar: other.id });
		reader().keep.click();
		check(!reader().kept, "Keep This PDF did not let go");
		dev.ok("several papers, and a PDF kept on purpose");

		// ------------------------------------------------------------ another collection
		const sub = Zotero.Collections.get(third.getCollections().find(id => id !== collection.id) || third.getCollections()[0]);
		const outside = withPDF.find(item => !item.getCollections().includes(sub.id) && item !== other);
		check(sub && outside && !other.getCollections().includes(sub.id), "The sample has no subcollection without the open paper");
		await dev.selectCollection(sub);
		await dev.until(() => panel.entry?.resultIDs.has(third.id) && !panel.entry.resultIDs.has(other.id) && panel.entry.activeView, 10000, "the subcollection in the pane");
		await dev.wait(500);
		await expect("another collection keeps the PDF and the item pane", { rows: [], pdf: other.id, about: other.id, sidebar: other.id });
		aligned("after a change of collection");
		await dev.shot("current-paper-other-collection", { scale: 1 });
		await table.selectItem(third.id);
		await expect("a row of the new collection", { rows: [third.id], pdf: third.id, sidebar: third.id });
		dev.ok("another collection");

		// ------------------------------------------------------------ a card of a paper that the list does not hold
		const board = await plugin.boards.create(paper.libraryID, "Reading");
		const canvas = await dev.paneCanvas(panel, board);
		const cards = () => canvas.app.view?.canvas?.cards || [];
		plugin.dropOnBoard(panel.canvas, plugin.allowPapers(panel.canvas, [outside, third]));
		await dev.until(() => cards().length === 2, 10000, "two cards");
		dev.call(canvas.frame, "select", [String(third.id)]);
		await expect("a card of a listed paper", { rows: [third.id], pdf: third.id, sidebar: third.id });
		dev.call(canvas.frame, "select", [String(outside.id)]);
		await expect("a card of a paper outside the list", { rows: [third.id], pdf: outside.id, about: outside.id, sidebar: outside.id });
		aligned("after a card outside the list");
		await dev.shot("current-paper-card", { scale: 1 });
		dev.call(canvas.frame, "select", []);
		await dev.wait(500);
		await expect("it stays when the card is let go", { pdf: outside.id, sidebar: outside.id });
		// The row is still selected. A click on it is a choice too, and moves both back.
		dev.mouse(panel.tree.querySelector('[aria-selected="true"]'), "click");
		await expect("the row that was selected all along", { rows: [third.id], pdf: third.id, about: third.id, sidebar: third.id });
		aligned("after a click on the selected row");
		dev.call(canvas.frame, "select", [String(outside.id)]);
		await expect("the card again", { rows: [third.id], pdf: outside.id, sidebar: outside.id });
		// So does another row.
		const next = withPDF.find(item => item !== third && item.getCollections().includes(sub.id));
		check(next, "The subcollection holds one paper with a PDF only");
		await table.selectItem(next.id);
		await expect("another row after a card", { rows: [next.id], pdf: next.id, about: next.id, sidebar: next.id });
		await table.selectItem(third.id);
		await expect("the list again", { rows: [third.id], pdf: third.id, sidebar: third.id });
		dev.ok("a card of a paper that the list does not hold");

		// ------------------------------------------------------------ closing the PDF
		table.selection.clearSelection();
		await expect("nothing selected before closing", { rows: [], pdf: third.id, sidebar: third.id });
		reader().closeButton.click();
		await dev.until(() => !library.reader, 10000, "the PDF pane closes");
		await expect("without a PDF the item pane is Zotero's own again", { rows: [], sidebar: "message" });
		await table.selectItem(third.id);
		await expect("and follows the list", { rows: [third.id], sidebar: third.id });
		check(!library.reader, "Selecting a row opened the PDF pane again");
		dev.ok("closing the PDF");

		// ------------------------------------------------------------ the button in the toolbar
		const toolbar = view.getElement ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
		const graphButton = toolbar.querySelector(".citation-graph-tb"), pdfButton = toolbar.querySelector(".citation-graph-tb-pdf");
		check(pdfButton && graphButton.nextElementSibling === pdfButton, "The PDF button is not beside the button of the panel");
		const size = pdfButton.getBoundingClientRect(), beside = graphButton.getBoundingClientRect();
		check(size.width === beside.width && size.height === beside.height && size.top === beside.top, "The two buttons differ in size or place");
		check(win.getComputedStyle(pdfButton).listStyleImage.includes("pdf20.svg"), "The PDF button has no icon of its own");
		check(pdfButton.getAttribute("aria-label") === "Toggle PDF" && pdfButton.getAttribute("tooltiptext")?.includes("PDF of the selected paper"),
			"The PDF button is not named: " + pdfButton.getAttribute("aria-label"));
		check(graphButton.getAttribute("checked") === "true" && !pdfButton.hasAttribute("checked"), "A button is pressed for a pane that is closed");
		const press = () => pdfButton.dispatchEvent(new win.Event("command"));
		press();
		await expect("the button opens the PDF of the selected paper", { rows: [third.id], pdf: third.id, about: third.id, sidebar: third.id });
		check(pdfButton.getAttribute("checked") === "true", "The button is not pressed while the PDF is open");
		await dev.wait(400);
		await dev.shot("current-paper-buttons", { scale: 3, element: toolbar });
		for (const button of [graphButton, pdfButton]) {
			check(button.getAttribute("aria-pressed") === "true", "The open pane is not announced");
			check(win.getComputedStyle(button).fill === win.getComputedStyle(pdfButton).fill, "The pressed icons use different colours");
		}
		press();
		await dev.until(() => !library.reader, 10000, "the button closes the PDF");
		check(!pdfButton.hasAttribute("checked"), "The button stayed pressed");
		check(pdfButton.getAttribute("aria-pressed") === "false", "The closed pane still sounds open");
		check(win.getComputedStyle(pdfButton).backgroundColor !== win.getComputedStyle(graphButton).backgroundColor,
			"The open pane has no visible toolbar state");
		// With nothing selected the pane asks for one paper, and follows the next row.
		table.selection.clearSelection();
		await expect("nothing selected", { rows: [] });
		press();
		await dev.until(() => library.reader && !library.reader.message.hidden && library.reader.message.textContent.includes("Select one paper"),
			10000, "an empty PDF pane that asks for a paper");
		await expect("Zotero's own item pane beside an empty PDF pane", { rows: [], pdf: null, about: null, sidebar: "message" });
		await dev.shot("current-paper-empty-pane", { scale: 1 });
		await table.selectItem(next.id);
		await expect("a row moves the pane that the button opened", { rows: [next.id], pdf: next.id, sidebar: next.id });
		// The pane's own close button lets the toolbar button go.
		reader().closeButton.click();
		await dev.until(() => !library.reader, 10000, "the PDF pane closes");
		check(!pdfButton.hasAttribute("checked"), "The button stayed pressed after the pane was closed");
		// Hiding the panel leaves the PDF button and its pane alone.
		press();
		await expect("the PDF again", { pdf: next.id });
		graphButton.dispatchEvent(new win.Event("command"));
		await dev.until(() => !panel.table, 10000, "the panel closes");
		check(library.reader && pdfButton.getAttribute("checked") === "true" && !graphButton.hasAttribute("checked"), "Closing the panel changed the PDF button");
		await table.selectItem(third.id);
		await expect("the PDF follows the list without the panel", { pdf: third.id, sidebar: third.id });
		table.selection.clearSelection();
		await expect("and the item pane stays on its paper", { rows: [], pdf: third.id, sidebar: third.id });
		press();
		await dev.until(() => !library.reader, 10000, "the PDF pane closes");
		graphButton.dispatchEvent(new win.Event("command"));
		await dev.until(() => panel.table && panel.entry?.activeView, 10000, "the panel opens again");
		dev.ok("the button in the toolbar");

		// ------------------------------------------------------------ the same in a graph tab
		panel.layout.tabs.buttons.graph.click();
		await dev.until(() => panel.layout.tab === "graph" && panel.entry?.activeView, 10000, "graph in the pane");
		await dev.selectCollection(collection);
		const id = await plugin.openGraph({ type: "collection", id: collection.id }, { win });
		const tab = await dev.until(() => dev.tab()?.id === id && dev.tab().page?.CitationGraphPage?.app?.view && dev.tab(), 15000, "graph tab");
		const entry = plugin._tabs.get(id);
		const select = (...papers) => dev.call(tab, "select", papers.map(item => String(item.id)));
		const shown = () => ({
			pdf: entry.reader?.displayed ?? null,
			about: entry.reader?.paper?.id ?? null,
			sidebar: entry.deck.selectedPanel === entry.details ? entry.details.item?.id ?? null : "message",
			message: !entry.reader || entry.reader.message.hidden ? "" : entry.reader.message.textContent
		});
		const expectTab = (label, wanted) => dev.until(() => {
			const now = shown();
			return Object.entries(wanted).every(([key, value]) => JSON.stringify(now[key]) === JSON.stringify(value));
		}, 10000, label).catch(error => { throw Error(error.message + ": wanted " + JSON.stringify(wanted) + ", found " + JSON.stringify(shown())); });
		if (entry.pane.collapsed) plugin.togglePane(entry, true);
		await plugin.setReader(entry, true);
		select(paper);
		await expectTab("a dot in the tab", { pdf: paper.id, about: paper.id, sidebar: paper.id });
		select();
		await dev.wait(700);
		await expectTab("cleared in the tab", { pdf: paper.id, about: paper.id, sidebar: paper.id });
		select(bare);
		await expectTab("a paper without a PDF in the tab", { pdf: null, about: bare.id, sidebar: bare.id, message: "This paper has no PDF attachment." });
		select();
		await dev.wait(500);
		await expectTab("cleared on a paper without a PDF", { pdf: null, about: bare.id, sidebar: bare.id });
		select(other);
		await expectTab("another dot", { pdf: other.id, sidebar: other.id, message: "" });
		select(paper, other);
		await dev.wait(700);
		await expectTab("several dots leave the PDF and count in the item pane", { pdf: other.id, sidebar: "message" });
		select();
		await expectTab("cleared after several", { pdf: other.id, sidebar: other.id });
		await plugin.setReader(entry, false);
		await expectTab("without a PDF the item pane counts the papers of the view", { pdf: null, sidebar: "message" });
		tabs.close(id);
		dev.ok("the same in a graph tab");
	}
	finally {
		Zotero.Prefs.clear("recursiveCollections");
	}
}
