/* exported scenario */
// Two canvases of one library can show the same paper and have different saved work.
async function scenario(dev) {
	const { items } = await dev.seed({ limit: 6 });
	const paper = items[0];

	const examples = [
		{ name: "First reading", text: "Check the first result" },
		{ name: "Reading group", text: "Discuss at the reading group" }
	];
	for (const example of examples) {
		const tab = await dev.openCanvas([paper], example.name);
		example.board = tab.board;
		if (tab.app.view.canvas.cards.length) throw Error("A new canvas inherited the cards of another");
		const id = String(paper.id);
		dev.call(tab, "select", [id]);
		tab.app.view.canvas.addPaper(tab.app.byID.get(id));
		await typeThroughRefresh(dev, tab, paper, example.text);
		await closeCanvases(dev, tab);
	}
	if (examples[0].board.id === examples[1].board.id) throw Error("Two canvases share one board");
	dev.ok("edit the same paper on two canvases");

	// Both canvases are open at once, each in its own tab with its own cards.
	const open = [];
	for (const example of examples) {
		open.push(await openCanvas(dev, example.board));
		if (dev.plugin._tabs.size !== open.length) throw Error(example.name + " replaced the tab of another canvas");
		// Opening the second canvas leaves the cards of the first as they were.
		for (const [index, tab] of open.entries()) {
			const { name, text } = examples[index];
			const { cards } = tab.page.CitationGraphPage.app.view.canvas;
			if (cards.length !== 2 || cards[0].key !== paper.key || cards[1].text !== text) throw Error("Wrong cards on " + name);
		}
	}
	await closeCanvases(dev, ...open);
	dev.ok("restore each canvas independently");
}

async function openCanvas(dev, board) {
	const id = await dev.plugin.openCanvas(board);
	return dev.until(() => {
		const active = dev.tab();
		return active?.id === id && active.page?.CitationGraphPage?.app?.view?.canvas && active;
	}, 12000, "canvas tab");
}

async function closeCanvases(dev, ...tabs) {
	for (const tab of tabs) dev.win.Zotero_Tabs.close(tab.id);
	await dev.until(() => !dev.plugin._tabs.size);
}

// Trigger a real library notification with the editor still focused. The
// original DOM node must accept more typing and save it on immediate close.
async function typeThroughRefresh(dev, tab, paper, text) {
	const { app } = tab;
	await dev.call(tab, "command", "desk", "note");
	const editor = tab.doc.querySelector('[contenteditable="true"]');
	const type = body => {
		editor.textContent = body;
		editor.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	};
	type("Start");
	const tag = "during edit " + tab.id;
	paper.addTag(tag);
	await paper.saveTx();
	await dev.until(() => app.byID.get(String(paper.id)).tags.includes(tag), 10000, "updated tags");
	if (!editor.isConnected || !editor.isContentEditable || editor.textContent !== "Start") {
		throw Error("A library refresh interrupted typing");
	}
	type(text);
}
