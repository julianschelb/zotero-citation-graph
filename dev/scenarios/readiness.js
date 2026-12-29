/* Offline, disposable profile only. Exercise real input and the close-before-save window. */
/* global CitationGraph, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	try {
		await runReadiness(dev);
	}
	finally {
		if (CitationGraph.pref("devQuit", false)) dev.quit();
	}
}

async function runReadiness(dev) {
	const { collection, items } = await dev.seed();
	const scope = { type: "collection", id: collection.id };
	const plugin = dev.plugin;
	const saved = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
	const load = async () => await IOUtils.exists(saved) ? IOUtils.readJSON(saved) : null;
	const open = async () => {
		const id = await plugin.openGraph(scope);
		return dev.until(() => {
			const tab = dev.tab();
			return tab.id === id && tab.page?.CitationGraphPage?.app?.view && tab;
		}, 12000, "interactive tab");
	};
	for (const delay of [0, 250, 499, 501, 900]) {
		await dev.step("close after " + delay + " ms", async () => {
			const tab = await open();
			const app = tab.page.CitationGraphPage.app;
			await dev.call(tab, "command", "view", "desk");
			const board = app.view.canvas;
			const paperKey = items[0].key;
			const paper = app.byID.get(String(items[0].id));
			if (!board.cards.length) board.addPaper(paper);
			const placed = board.cards.find(card => card.key === paperKey);
			const handle = tab.doc.querySelector(`[data-piece="${placed.id}"] .scratch-resize`);
			const expected = placed.w + 8;
			handle.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
			if (placed.w !== expected) throw Error("Resize did not apply");
			dev.call(tab, "select", []);
			await dev.call(tab, "command", "desk", "note");
			const editor = tab.doc.querySelector('[contenteditable="true"]');
			if (!editor) throw Error("no note editor");
			const text = "Résumé 研究 " + delay;
			editor.textContent = text;
			editor.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
			const last = board.cards.at(-1).id;
			if (delay) await dev.wait(delay);
			dev.win.Zotero_Tabs.close(tab.id);
			// Keep the close timing exact, but let the asynchronous final write finish.
			await dev.until(async () => {
				const state = await load();
				const cards = state?.desk.canvas?.cards;
				return cards?.find(card => card.id === last)?.text === text &&
					cards.find(card => card.key === paperKey)?.w === expected && !plugin._tabs.size;
			}, 5000, "saved note, card resize and closed tab after " + delay + " ms");
		});
	}
	await dev.step("reopen desk", async () => {
		const tab = await open();
		const notes = tab.page.CitationGraphPage.app.view.canvas.cards.filter(card => card.kind === "note");
		if (notes.length !== 5) throw Error("restored " + notes.length + " of 5 notes");
		dev.win.Zotero_Tabs.close(tab.id);
	});
}
