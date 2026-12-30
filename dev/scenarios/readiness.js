/* Offline, disposable profile only. Exercise real input and the close-before-save window. */
/* global CitationGraph, IOUtils */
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
	const { items } = await dev.seed();
	const plugin = dev.plugin;
	// A canvas has a tab and a file of its own. The first tab makes the board and is
	// given the paper as from Zotero's list. Each later one opens what was saved.
	let board = null;
	const load = async () => {
		const saved = plugin.boards.boardFile(board);
		return await IOUtils.exists(saved) ? IOUtils.readJSON(saved) : null;
	};
	const open = async () => {
		if (!board) {
			const first = await dev.openCanvas([items[0]], "Readiness");
			board = first.board;
			return first;
		}
		const id = await plugin.openCanvas(board, { win: dev.win });
		return dev.until(() => {
			const tab = dev.tab();
			return tab.id === id && tab.page?.CitationGraphPage?.app?.view?.canvas && tab;
		}, 12000, "interactive canvas tab");
	};
	for (const delay of [0, 250, 499, 501, 900]) {
		await dev.step("close after " + delay + " ms", async () => {
			const tab = await open();
			const app = tab.page.CitationGraphPage.app;
			if (app.state.view !== "desk" || tab.doc.querySelector(".views")?.getBoundingClientRect().width) throw Error("Expected a page with the canvas alone");
			const canvas = app.view.canvas;
			const paperKey = items[0].key;
			const paper = app.byID.get(String(items[0].id));
			if (!paper) throw Error("The canvas does not know the paper on its board");
			if (!canvas.cards.length) canvas.addPaper(paper);
			const placed = canvas.cards.find(card => card.key === paperKey);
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
			const last = canvas.cards.at(-1).id;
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
	await dev.step("reopen canvas", async () => {
		const tab = await open();
		const notes = tab.page.CitationGraphPage.app.view.canvas.cards.filter(card => card.kind === "note");
		if (notes.length !== 5) throw Error("restored " + notes.length + " of 5 notes");
		dev.win.Zotero_Tabs.close(tab.id);
	});
}
