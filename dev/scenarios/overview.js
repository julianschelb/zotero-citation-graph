/* Exercise the full overview, filtering and both routes back to paper views, in a
 * graph tab and on a canvas whose board holds more papers than a view shows at once. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => {
		requests++;
		throw Error("Unexpected catalogue request");
	};
	try {
		await exerciseOverview(dev);
	}
	finally {
		resolver.getJSON = original;
		for (const id of plugin._tabs.keys()) win.Zotero_Tabs.close(id);
		if (requests) dev.fail("offline", requests + " unexpected requests");
		else dev.ok("offline", { requests });
	}
}

async function exerciseOverview(dev) {
	const { plugin, win } = dev;
	await dev.resize(1440, 900);
	const { collection, items } = await dev.seedSynthetic({ n: 624, collections: 4, name: "Research library" });
	const book = new Zotero.Item("book");
	book.libraryID = collection.libraryID;
	book.setField("title", "Undated <draft> & field notes");
	book.setCollections([collection.id]);
	await book.saveTx();
	await dev.wait(1000);
	const scope = { type: "collection", id: collection.id };
	const start = Date.now();
	const id = await plugin.openGraph(scope);
	const tab = dev.tab();
	const app = await dev.until(() => {
		const page = tab.page?.CitationGraphPage?.app;
		return page?.view && page.nodes.length === 625 && page;
	}, 15000, "direct graph");
	const overview = tab.doc.getElementById("tb-overview");
	if (app.picker || app.state.view !== "graph" || !overview?.getBoundingClientRect().width) throw Error("Expected graph with optional filters");
	overview.click();
	await dev.until(() => app.picker && !app.picker.busy, 15000, "overview");
	const ui = app.picker;
	const el = selector => tab.doc.querySelector(selector);
	const bar = (key, value) => el('#scope-' + key + ' [data-value="' + value + '"]');
	const count = button => Number(button.querySelector("b").textContent);
	const click = async button => {
		if (!button || button.hidden || button.disabled) throw Error("Unavailable control " + button?.id);
		button.click();
		await dev.until(() => !ui.busy, 10000, "counts");
	};
	const verifyMatches = list => {
		const actual = [...ui.matchIDs].sort().join();
		if (actual !== list.map(item => String(item.id)).sort().join()) throw Error("Incorrect filter result");
		if (ui.results.childElementCount !== Math.min(list.length - ui.offset, 100)) throw Error("Wrong page size");
	};
	const verifyIcons = async () => {
		const rows = [...ui.results.querySelectorAll("label")];
		const icons = [...tab.doc.querySelectorAll("#scope-type img.ti, #scope-results img.ti")];
		await dev.until(() => icons.every(image => image.naturalWidth > 0), 5000, "overview icons");
		for (const row of rows) {
			const item = Zotero.Items.get(Number(row.querySelector("input").value));
			const icon = row.querySelector("img.ti");
			const key = bar("type", item.itemTypeID).querySelector("img.ti");
			if (icon?.dataset.type !== item.itemType || icon.src !== key?.src) throw Error("Wrong icon for " + item.itemType);
		}
	};
	const year = item => Number(item.getField("date"));
	// Only the selected Zotero tab is laid out and painted.
	const show = async (page) => {
		win.Zotero_Tabs.select(page.id);
		await dev.wait(300);
	};
	// The canvas of the matching papers, in a tab of its own beside the graph tab.
	let canvas = null;
	const graphNote = "Preserve the complete graph", canvasNote = "Preserve the complete canvas";
	await dev.step("overview totals without a graph", async () => {
		const open = Date.now() - start;
		if (app.nodes.length || app.view || ui.detail.hidden || ui.results.childElementCount !== 100) throw Error(ui.status.textContent);
		for (const key of ["group", "year", "type"]) {
			const total = [...tab.doc.querySelectorAll("#scope-" + key + " .scope-bar")].reduce((sum, b) => sum + count(b), 0);
			if (total !== 625) throw Error("Bad " + key + " total " + total);
		}
		await verifyIcons();
		await dev.wait(200);
		await dev.shot("overview");
		return { open };
	});
	const branch = items[0].getCollections()[0];
	const group = items.filter(item => item.getCollections().includes(branch));
	await dev.step("decade, year, collection and type", async () => {
		await click(bar("year", "2000..2009"));
		verifyMatches(items.filter(item => year(item) >= 2000 && year(item) <= 2009));
		await click(bar("group", branch));
		const decade = group.filter(item => year(item) >= 2000 && year(item) <= 2009);
		verifyMatches(decade);
		await dev.wait(200);
		await dev.shot("filtered");
		const exact = year(decade[0]);
		await click(bar("year", exact));
		await click(bar("type", items[0].itemTypeID));
		verifyMatches(decade.filter(item => year(item) === exact));
		await dev.type(tab, "#scope-query", "no such paper 987654");
		await dev.until(() => !ui.busy);
		if (ui.results.childElementCount || !ui.matches.hidden) throw Error("Stale matches after search");
		await click(ui.reset);
		await click(bar("year", "unknown"));
		verifyMatches([book]);
		await verifyIcons();
		if (!ui.results.textContent.includes("<draft>") || el("#scope-results draft")) throw Error("Incorrect literal title");
		await click(ui.reset);
	});
	await dev.step("open matches across pages in both views and on a canvas", async () => {
		await click(bar("group", branch));
		verifyMatches(group);
		if (group.length <= 100) throw Error("Need more than one page");
		await click(ui.next);
		await verifyIcons();
		await click(ui.matches);
		const child = await dev.until(() => {
			const current = dev.tab();
			return current && current.id !== id && current.page?.CitationGraphPage?.app?.view && current;
		}, 15000, "filtered tab");
		const page = child.page.CitationGraphPage.app;
		if (page.nodes.length !== group.length || group.some(item => !page.byID.has(String(item.id)))) throw Error("Lost a page");
		const last = String(group.at(-1).id);
		for (const view of ["graph", "timeline"]) {
			await dev.call(child, "command", "view", view);
			dev.call(child, "select", [last]);
			if (!page.selected.has(last) || page.state.view !== view) throw Error(view);
		}
		win.Zotero_Tabs.close(child.id);
		await dev.wait(250);
		if (ui.offset !== 100 || ui.root.hidden) throw Error("Lost original overview");
		verifyMatches(group);
		// A graph tab has no canvas. The same papers get onto one from Zotero's side, each as a card.
		canvas = await dev.openCanvas(group, "Matches");
		const board = canvas.app.view.canvas;
		if (group.some(item => !canvas.app.byID.has(String(item.id)))) throw Error("The canvas lost a page of papers");
		board.addLibraryPapers(dev.into(canvas, group.map(item => String(item.id))));
		dev.call(canvas, "select", [last]);
		if (!canvas.app.selected.has(last) || canvas.app.state.view !== "desk") throw Error("desk");
		if (board.cards.length !== group.length || board.paperCard(last)?.id !== board.selection) throw Error("Missing or unselected card");
		return group.length;
	});
	await dev.step("show all and retain Timeline and canvas edits", async () => {
		await show(tab);
		await click(ui.detail);
		await dev.until(() => app.view && app.nodes.length === 625, 15000, "full view");
		if (plugin._tabs.get(id).pane.hidden || el("#tb-overview").hidden) throw Error("Missing pane or overview button");
		// The graph tab returns to the view it left, with a link that was drawn a moment before.
		await dev.call(tab, "command", "view", "desk");
		if (app.state.view !== "graph" || tab.doc.querySelector(".scratch")) throw Error("A graph tab opened a canvas");
		await dev.call(tab, "command", "view", "timeline");
		app.addLink(String(group[0].id), String(group[1].id), graphNote);
		el("#tb-overview").click();
		await dev.until(() => !ui.root.hidden && !ui.busy);
		if (app.view || app.nodes.length || app.byKey.size || app.selected.size) throw Error("Stale detail state");
		await click(ui.detail);
		await dev.until(() => app.view && app.state.view === "timeline");
		if (app.links.manual.at(-1)?.label !== graphNote || app.nodes.length !== 625) throw Error("Lost link");

		// The board holds more papers than a view shows at once, so the canvas offers
		// the overview too. A note that is still being typed survives the way there and back.
		await show(canvas);
		const page = canvas.app, find = selector => canvas.doc.querySelector(selector);
		if (find("#tb-overview").hidden) throw Error("Missing overview button on a canvas of " + page.nodes.length + " papers");
		await dev.call(canvas, "command", "desk", "note");
		const editor = find('[contenteditable="true"]');
		editor.textContent = canvasNote;
		editor.dispatchEvent(new canvas.win.Event("input", { bubbles: true }));
		find("#tb-overview").click();
		const filters = await dev.until(() => page.picker && !page.picker.root.hidden && !page.picker.busy && page.picker, 15000, "overview of the canvas");
		if (page.view || page.nodes.length || page.byKey.size || page.selected.size) throw Error("Stale canvas state");
		filters.detail.click();
		await dev.until(() => page.view && page.state.view === "desk" && !filters.busy, 15000, "canvas after its overview");
		if (page.view.canvas.cards.at(-1)?.text !== canvasNote || page.nodes.length !== group.length) throw Error("Lost note");
		if (page.view.canvas.cards.length !== group.length + 1) throw Error("Lost cards");
	});
	await dev.step("jump from Zotero into existing overview", async () => {
		await show(tab);
		await dev.call(tab, "command", "view", "graph");
		el("#tb-overview").click();
		await dev.until(() => !ui.root.hidden && !ui.busy);
		await plugin.openGraphForItem(book, win);
		await dev.until(() => app.view && app.selected.has(String(book.id)), 15000, "focused paper");
		// The jump goes to the graph tab of the collection and leaves the canvas where it is.
		if (plugin._tabs.size !== 2 || !plugin._tabs.has(canvas.id) || win.Zotero_Tabs.selectedID !== id) throw Error("Duplicated tab");
	});
	await dev.step("close immediately after switching to overview", async () => {
		await dev.call(tab, "command", "view", "timeline");
		await dev.wait(900);
		app.view.viewport.set(dev.into(tab, { x: 123, y: 231, k: 0.8 }));
		app.view.viewport.moved = true;
		await dev.call(tab, "command", "overview");
		if (ui.root.hidden) throw Error("Missing overview");
		win.Zotero_Tabs.close(id);
		const reopened = await plugin.openGraph(scope);
		const page = await dev.until(() => {
			const current = dev.tab();
			const display = current?.page?.CitationGraphPage?.app;
			return current?.id === reopened && display?.view && display;
		}, 15000, "reopened Timeline");
		if (page.state.view !== "timeline" || page.nodes.length !== 625) throw Error("Expected Timeline with the full collection");
		if (page.state.timeline.transform?.join() !== "123,231,0.8") throw Error("Lost Timeline camera " + page.state.timeline.transform);
		if (page.state.desk.links.at(-1)?.label !== graphNote) throw Error("Lost saved link");

		// The same on the canvas: its camera and its note are in the file of the board.
		await show(canvas);
		const before = canvas.app;
		before.view.viewport.set(dev.into(canvas, { x: 123, y: 231, k: 0.8 }));
		before.view.viewport.moved = true;
		await dev.call(canvas, "command", "overview");
		if (!before.picker || before.picker.root.hidden) throw Error("Missing overview of the canvas");
		win.Zotero_Tabs.close(canvas.id);
		const again = await plugin.openCanvas(canvas.board, { win });
		const board = await dev.until(() => {
			const current = dev.tab();
			const display = current?.page?.CitationGraphPage?.app;
			return current?.id === again && display?.view && display;
		}, 15000, "reopened canvas");
		if (board.state.view !== "desk" || board.nodes.length !== group.length) throw Error("Expected the canvas with all its papers");
		if (board.state.desk.transform?.join() !== "123,231,0.8") throw Error("Lost canvas camera " + board.state.desk.transform);
		if (board.state.desk.canvas.cards.at(-1)?.text !== canvasNote) throw Error("Lost saved note");
	});
}
