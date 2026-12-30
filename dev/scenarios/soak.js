/* global CitationGraph, IOUtils, PathUtils */
/* exported scenario */
// Two hours of opening, editing and closing the same collection: its graph tab with
// Graph and Timeline, and beside it the tab of one canvas that grows by a note per cycle.
async function scenario(dev) {
	const { plugin } = dev;
	const { items, collection, pdfs } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	const scope = { type: "collection", id: collection.id };
	const start = Date.now();
	const duration = Number(plugin.pref("soakDuration", 7200000));
	const cycles = 30;
	const log = [];
	let memory;
	try {
		const { classes, interfaces } = dev.win.Components;
		memory = classes["@mozilla.org/memory-reporter-manager;1"].getService(interfaces.nsIMemoryReporterManager);
	}
	catch { /* not available on every platform */ }
	// The first cycle makes the board. Each later one opens what the last one saved and,
	// as after Add to Canvas in Zotero, lets the board show the papers of this cycle.
	let board = null;
	const openBoard = async (papers) => {
		if (!board) {
			const first = await dev.openCanvas(papers, "Soak");
			board = first.board;
			return first;
		}
		const id = await plugin.openCanvas(board, { win: dev.win });
		const entry = plugin._tabs.get(id);
		const frame = dev.frame(entry.iframe, id);
		const app = await dev.until(() => {
			const page = frame.page?.CitationGraphPage?.app;
			return page?.view?.canvas && page;
		}, 15000, "canvas tab");
		plugin.allowPapers(entry, papers);
		await app.refresh("detail");
		await dev.until(() => papers.every(paper => app.byID.has(String(paper.id))), 15000, "papers of the canvas");
		return { ...frame, app };
	};
	for (let i = 0; i < cycles; i++) {
		const id = await plugin.openGraph(scope);
		const tab = await dev.until(() => {
			const active = dev.tab();
			return active.id === id && active.page?.CitationGraphPage?.app?.view && active;
		});
		const app = tab.page.CitationGraphPage.app;
		const current = String(items[i].id);
		// Select a paper and move the camera, in each view of the graph tab and on the canvas.
		const visit = async (page, display) => {
			dev.call(page, "select", [current]);
			if (!display.selected.has(current)) throw Error("Wrong selection");
			const vp = display.view.viewport;
			vp.set(dev.into(page, { ...vp.t, x: vp.t.x + i }));
			await dev.wait(100);
		};
		if (i && app.state.view !== "timeline") throw Error("Lost view at cycle " + i);
		for (const view of ["graph", "timeline"]) {
			await dev.call(tab, "command", "view", view);
			if (app.state.view !== view) throw Error("Wrong view");
			await visit(tab, app);
		}
		const canvasTab = await openBoard([items[i], items[1]]);
		const canvasApp = canvasTab.app;
		if (i && canvasApp.state.desk.canvas.cards.at(-1)?.text !== "Cycle " + i) throw Error("Lost note at cycle " + i);
		await visit(canvasTab, canvasApp);
		if (pdfs) {
			const paper = items[1];
			dev.call(canvasTab, "select", [String(paper.id)]);
			const cards = canvasApp.view.canvas;
			if (!cards.paperCard(String(paper.id))) cards.addPaper(canvasApp.byID.get(String(paper.id)));
			const card = canvasTab.doc.querySelector(`.scratch-paper[data-item="${paper.id}"]`);
			const label = () => card.querySelector("canvas")?.getAttribute("aria-label");
			const before = i % 2 ? 2 : 1;
			await dev.until(() => label()?.includes(`page ${before} of 2`), 15000, "last saved reading position");
			card.querySelector(i % 2 ? '[aria-label="Previous page"]' : '[aria-label="Next page"]').click();
			await dev.until(() => label()?.includes(`page ${3 - before} of 2`), 10000, "changed PDF page");
		}
		if (i < 5) await dev.seedSynthetic({ n: 200, seed: 137 + i, name: "Import " + i });
		const tag = "batch-" + i;
		items[i].addTag(tag);
		await items[i].saveTx();
		// Both open pages hear of the change, the one in front and the one behind it.
		for (const [display, where] of [[canvasApp, "on the canvas"], [app, "in the graph tab"]]) {
			await dev.until(() => display.byID.get(current)?.tags.includes(tag), 10000, "Zotero tag refresh " + where);
		}
		dev.call(canvasTab, "select", []);
		await dev.call(canvasTab, "command", "desk", "note");
		const field = canvasTab.doc.querySelector('[contenteditable="true"]');
		field.textContent = "Cycle " + (i + 1);
		field.dispatchEvent(new canvasTab.win.Event("input", { bubbles: true }));
		dev.win.Zotero_Tabs.close(canvasTab.id);
		dev.win.Zotero_Tabs.close(id);
		await dev.wait(Math.max(900, start + duration * (i + 1) / cycles - Date.now()));
		if (plugin._tabs.size || plugin._opening.size || plugin._graphReturns?.size) throw Error("Retained tab");
		const sections = plugin._sections?.size;
		if (sections > 3) throw Error("Detached item panes remain registered");
		const saved = await IOUtils.readJSON(plugin.boards.boardFile(board));
		const notes = saved.desk.canvas.cards.filter(card => card.kind === "note");
		if (notes.length !== i + 1 || notes[i].text !== "Cycle " + (i + 1)) throw Error("Lost edit");
		// The graph tab keeps its own file, which holds no card of the canvas.
		const graphFile = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
		const view = await IOUtils.readJSON(graphFile);
		if (view.view !== "timeline" || view.desk.canvas?.cards.length) throw Error("The graph tab saved another view or a card");
		const result = { cycle: i + 1, elapsed: Date.now() - start, sections, resident: memory?.resident };
		dev.ok("cycle " + (i + 1), result);
		log.push(result);
		await IOUtils.writeJSON(PathUtils.join(dev.out, "cycles.json"), log);
	}
}
