/* global CitationGraph, IOUtils, PathUtils */
/* exported scenario */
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
	for (let i = 0; i < cycles; i++) {
		const id = await plugin.openGraph(scope);
		const tab = await dev.until(() => {
			const active = dev.tab();
			return active.id === id && active.page?.CitationGraphPage?.app?.view && active;
		});
		const app = tab.page.CitationGraphPage.app;
		if (i && app.state.desk.canvas.cards.at(-1)?.text !== "Cycle " + i) throw Error("Lost note at cycle " + i);
		for (const view of ["graph", "timeline", "desk"]) {
			await dev.call(tab, "command", "view", view);
			dev.call(tab, "select", [String(items[i].id)]);
			if (!app.selected.has(String(items[i].id))) throw Error("Wrong selection");
			const vp = app.view.viewport;
			vp.set(dev.into(tab, { ...vp.t, x: vp.t.x + i }));
			await dev.wait(100);
		}
		if (pdfs) {
			const paper = items[1];
			dev.call(tab, "select", [String(paper.id)]);
			const board = app.view.canvas;
			if (!board.paperCard(String(paper.id))) board.addPaper(app.byID.get(String(paper.id)));
			const card = tab.doc.querySelector(`.scratch-paper[data-item="${paper.id}"]`);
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
		await dev.until(() => app.byID.get(String(items[i].id))?.tags.includes(tag), 10000, "Zotero tag refresh");
		dev.call(tab, "select", []);
		await dev.call(tab, "command", "desk", "note");
		const field = tab.doc.querySelector('[contenteditable="true"]');
		field.textContent = "Cycle " + (i + 1);
		field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		dev.win.Zotero_Tabs.close(id);
		await dev.wait(Math.max(900, start + duration * (i + 1) / cycles - Date.now()));
		if (plugin._tabs.size || plugin._opening.size || plugin._graphReturns?.size) throw Error("Retained tab");
		const sections = plugin._sections?.size;
		if (sections > 3) throw Error("Detached item panes remain registered");
		const deskFile = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
		const saved = await IOUtils.readJSON(deskFile);
		const notes = saved.desk.canvas.cards.filter(card => card.kind === "note");
		if (notes.length !== i + 1 || notes[i].text !== "Cycle " + (i + 1)) throw Error("Lost edit");
		const result = { cycle: i + 1, elapsed: Date.now() - start, sections, resident: memory?.resident };
		dev.ok("cycle " + (i + 1), result);
		log.push(result);
		await IOUtils.writeJSON(PathUtils.join(dev.out, "cycles.json"), log);
	}
}
