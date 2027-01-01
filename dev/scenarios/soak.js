/* global CitationGraph, IOUtils, PathUtils */
/* exported scenario */
// Two hours of opening, editing and closing a collection in Graph and Timeline.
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
	await dev.resize(1440, 900);
	for (let i = 0; i < cycles; i++) {
		const id = await plugin.openGraph(scope);
		const tab = await dev.until(() => {
			const active = dev.tab();
			return active.id === id && active.page?.CitationGraphPage?.app?.view && active;
		});
		const app = tab.page.CitationGraphPage.app;
		const current = String(items[i].id);
		// Select a paper and move the camera, in each view of the graph tab.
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
		// Stress the same PDF lifecycle as an explicit reader request in the graph tab.
		if (pdfs) {
			const paper = items[1];
			dev.call(tab, "select", [String(paper.id)]);
			const entry = plugin._tabs.get(id);
			await plugin.setReader(entry, true);
			await dev.until(() => entry.reader?.displayed === paper.id && !entry.reader.open.disabled, 15000, "PDF of the selected paper");
			await plugin.setReader(entry, false);
		}
		if (app.links.manual.length !== i) throw Error("Lost a manual link after reopening");
		if (i < 5) await dev.seedSynthetic({ n: 200, seed: 137 + i, name: "Import " + i });
		const tag = "batch-" + i;
		items[i].addTag(tag);
		await items[i].saveTx();
		await dev.until(() => app.byID.get(current)?.tags.includes(tag), 10000, "Zotero tag refresh");
		// Close before the delayed save to exercise the final synchronous snapshot.
		app.addLink(current, String(items[i + 1].id), "Cycle " + (i + 1));
		dev.win.Zotero_Tabs.close(id);
		await dev.wait(Math.max(900, start + duration * (i + 1) / cycles - Date.now()));
		if (plugin._tabs.size || plugin._opening.size || plugin._graphReturns?.size) throw Error("Retained tab");
		const sections = plugin._sections?.size;
		if (sections > 3) throw Error("Detached item panes remain registered");
		const graphFile = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
		const view = await IOUtils.readJSON(graphFile);
		if (view.view !== "timeline" || view.desk.links.length !== i + 1 || view.desk.links[i].label !== "Cycle " + (i + 1)) {
			throw Error("The graph lost its last view or edit");
		}
		const result = { cycle: i + 1, elapsed: Date.now() - start, sections, resident: memory?.resident };
		dev.ok("cycle " + (i + 1), result);
		log.push(result);
		await IOUtils.writeJSON(PathUtils.join(dev.out, "cycles.json"), log);
	}
}
