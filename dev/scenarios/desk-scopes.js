/* global Zotero */
/* exported scenario */
// Two collections can contain the same paper and have different saved work.
async function scenario(dev) {
	const { items, collection } = await dev.seed({ limit: 6 });
	const second = new Zotero.Collection();
	second.libraryID = collection.libraryID;
	second.name = "Second reading list";
	await second.saveTx();
	const paper = items[0];
	paper.addToCollection(second.id);
	await paper.saveTx();

	const examples = [
		{ scope: collection, text: "Check the first result" },
		{ scope: second, text: "Discuss at the reading group" }
	];
	for (const { scope, text } of examples) {
		const tab = await openDesk(dev, scope);
		const app = tab.page.CitationGraphPage.app;
		if (app.view.canvas.cards.length) throw Error("A new collection inherited another Desk");
		const id = String(paper.id);
		dev.call(tab, "select", [id]);
		app.view.canvas.addPaper(app.byID.get(id));
		await typeThroughRefresh(dev, tab, paper, text);
		await closeDesk(dev, tab);
	}
	dev.ok("edit the same paper on two Desks");

	for (const { scope, text } of examples) {
		const tab = await openDesk(dev, scope);
		const { cards } = tab.page.CitationGraphPage.app.view.canvas;
		if (cards.length !== 2 || cards[0].key !== paper.key || cards[1].text !== text) {
			throw Error("Wrong cards on " + scope.name);
		}
		await closeDesk(dev, tab);
	}
	dev.ok("restore each collection independently");
}

async function openDesk(dev, collection) {
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => {
		const active = dev.tab();
		return active?.id === id && active.page?.CitationGraphPage?.app?.view && active;
	}, 12000, "collection tab");
	await dev.call(tab, "command", "view", "desk");
	return tab;
}

async function closeDesk(dev, tab) {
	dev.win.Zotero_Tabs.close(tab.id);
	await dev.until(() => !dev.plugin._tabs.size);
}

// Trigger a real library notification with the editor still focused. The
// original DOM node must accept more typing and save it on immediate close.
async function typeThroughRefresh(dev, tab, paper, text) {
	const app = tab.page.CitationGraphPage.app;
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
