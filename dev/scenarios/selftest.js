/* The offline self-test loads dev/sample-library.json with its citation data.
 * It checks the three views, Zotero's item pane, Desk links, notes, paper cards,
 * saved state and Zotero tag updates. Results go to <data dir>/citation-graph/dev/report.json.
 *
 * Optional pref extensions.zotero.citationgraph.devPDFs: a folder with "<index>.pdf" files to attach
 * to the sample items, so that the desk has real pages to show.
 */

/* global CitationGraph, CitationGraphModel, CitationGraphDesk */
/* exported scenario */

async function scenario(dev) {
	let plugin = dev.plugin;
	let pdfDir = String(CitationGraph.pref("devPDFs", "")) || null;
	await dev.resize(1440, 900);
	let { collection, items, pdfs } = await dev.seed({ pdfDir });
	dev.ok("seed", { items: items.length, pdfs });
	let scope = { type: "collection", id: collection.id };
	let gector = items.find(it => /GECToR/.test(it.getField("title")));
	let malmi = items.find(it => /Encode, Tag, Realize/.test(it.getField("title")));
	let tab, app;
	let entry = () => [...plugin._tabs.values()].pop();

	await dev.step("model", async () => {
		let graph = await CitationGraphModel.build(scope);
		let r = graph.relations;
		if (graph.nodes.length !== 49 || r.citation.length < 100) throw new Error(`${graph.nodes.length} papers, ${r.citation.length} citations`);
		if (!r.coauthor.length || !r.coupling.length || !graph.missing) throw new Error("a relation is empty");
		return { citations: r.citation.length, coauthor: r.coauthor.length, coupling: r.coupling.length, missing: graph.missing };
	});

	await dev.step("tab", async () => {
		await plugin.openGraph(scope);
		tab = await dev.until(() => dev.tab(), 8000, "the tab");
		await dev.until(() => tab.doc.querySelectorAll("svg.graph [data-item]").length === 49, 15000, "49 papers in the graph");
		app = tab.page.CitationGraphPage.app;
		await plugin.openGraph(scope);
		if (plugin._tabs.size !== 1) throw new Error(`${plugin._tabs.size} tabs for one collection`);
		if (tab.doc.querySelectorAll("#papers .paper").length !== 49) throw new Error("the paper list is incomplete");
		await dev.shot("selftest-graph");
		return { uri: tab.doc.documentURI, principal: tab.doc.nodePrincipal.origin };
	});

	await dev.step("native menu entries", async () => {
		let doc = dev.win.document;
		let popup = doc.createXULElement("menupopup");
		let selected = null;
		plugin.buildMenuItems(doc, popup, [
			{ label: "Sort", items: [{ id: "title", label: "Title", type: "radio", checked: true }] },
			{ separator: true },
			{ id: "disabled", label: "Disabled", disabled: true }
		], "top", id => { selected = id; });
		let choice = popup.querySelector("menuitem[label='Title']");
		let disabled = popup.querySelector("menuitem[label='Disabled']");
		if (!choice || choice.getAttribute("checked") !== "true" || disabled.getAttribute("disabled") !== "true") {
			throw new Error("native menu entries are incomplete");
		}
		choice.dispatchEvent(new dev.win.Event("command"));
		if (selected !== "title") throw new Error("native menu command was not delivered");
	});

	await dev.step("selection shows in Zotero's item pane", async () => {
		dev.call(tab, "select", [String(gector.id)], { centre: true });
		await dev.until(() => entry().details.item && entry().details.item.id === gector.id && entry().deck.selectedPanel === entry().details, 6000, "the item pane");
		await dev.wait(800);
		let section = await dev.until(() => entry().details.querySelector(".citation-graph-section .row[data-item]"), 8000, "the Citations section in the tab's item pane");
		if (!section) throw new Error("no Citations section in the tab");
		if (!tab.doc.querySelector(`svg.graph [data-item="${gector.id}"].selected`)) throw new Error("the paper is not marked in the graph");
		let lit = tab.doc.querySelectorAll("svg.graph .link.in, svg.graph .link.out").length;
		if (lit !== 9) throw new Error(`${lit} links of the selected paper are highlighted, expected 9`);
		await dev.shot("selftest-selected");
		return { highlighted: lit };
	});

	await dev.step("filter", async () => {
		await dev.type(tab, "#search", "neubig");
		let shown = tab.doc.querySelectorAll("#papers .paper").length;
		if (shown !== 3) throw new Error(`${shown} papers match "neubig", expected 3`);
		await dev.type(tab, "#search", "");
		return { matches: shown };
	});

	await dev.step("colour by topic", async () => {
		await dev.call(tab, "command", "colour", "topic");
		await dev.wait(400);
		let topics = tab.doc.querySelectorAll(".sec.colour .group").length;
		if (topics < 3) throw new Error(`${topics} topics`);
		let names = [...tab.doc.querySelectorAll(".sec.colour .group .main-text")].map(e => e.textContent);
		await dev.call(tab, "command", "colour", "group");
		return names;
	});

	await dev.step("graph layouts and focal paper", async () => {
		const positions = JSON.stringify(app.state.graph.positions);
		const layoutButton = tab.doc.getElementById("tb-layout");
		if (!layoutButton.getBoundingClientRect().width) throw new Error("Layout menu is hidden");
		for (const [layout, guide] of [["neighborhoods", "ellipse"], ["wheel", "path"], ["pathways", "circle"]]) {
			await dev.call(tab, "command", "layout", layout);
			await dev.wait(250);
			const graph = tab.doc.querySelector(`svg.graph[data-layout="${layout}"]`);
			if (!graph || graph.querySelectorAll(".node").length !== items.length || !graph.querySelector(`.guides ${guide}`)) {
				throw new Error(`Incomplete ${layout} layout`);
			}
			if (graph.querySelectorAll(".link.in, .link.out").length !== 9) throw new Error(`Lost selection in ${layout}`);
			if (graph.innerHTML.includes("NaN")) throw new Error(`Invalid coordinates in ${layout}`);
		}
		if (app.state.graph.anchor !== gector.key) throw new Error("Pathways ignored the selected paper");
		await dev.call(tab, "command", "layout", "force");
		if (JSON.stringify(app.state.graph.positions) !== positions) throw new Error("Switching layouts moved a paper");
	});

	await dev.step("timeline", async () => {
		await dev.call(tab, "command", "view", "timeline");
		await dev.until(() => tab.doc.querySelectorAll("svg.graph.timeline [data-item]").length === 49, 6000, "the timeline");
		if (tab.doc.getElementById("tb-layout").getBoundingClientRect().width) throw new Error("Graph menu shown on timeline");
		await dev.wait(500);
		await dev.shot("selftest-timeline");
		return { lanes: tab.doc.querySelectorAll(".lane").length };
	});

	await dev.step("desk", async () => {
		await dev.call(tab, "command", "view", "desk");
		const board = app.view.canvas;
		if (board.cards.length || tab.doc.querySelector(".scratch-card")) throw Error("A new Desk must start empty");
		const papers = [...new Set([app.byID.get(String(gector.id)), app.byID.get(String(malmi.id)), ...app.nodes.filter(n => n.pdf)])];
		for (const [i, paper] of papers.entries()) {
			const spot = { x: (i % 5) * 318, y: Math.floor(i / 5) * 455 };
			board.addPaper(paper, false, dev.into(tab, spot));
		}
		if (tab.doc.querySelectorAll(".scratch-paper").length !== papers.length) throw Error("Missing paper cards");
		board.fit(false);
		if (pdfs) await dev.until(() => tab.doc.querySelectorAll(".scratch-paper canvas").length === pdfs, 30000, "PDFs on Desk");
		await dev.wait(600);
		await dev.shot("selftest-desk");
		return { cards: board.cards.length, pages: pdfs };
	});

	if (pdfs) {
		await dev.step("turning pages", async () => {
			const card = tab.doc.querySelector(".scratch-paper.scratch-pdf");
			const first = card.querySelector("canvas");
			card.querySelector('[aria-label="Next page"]').click();
			await dev.until(() => card.querySelector("canvas")?.getAttribute("aria-label")?.includes("page 2 of") &&
				!first.isConnected, 20000, "page two");
			return card.querySelector("canvas").getAttribute("aria-label");
		});
	}

	await dev.step("desk: connect, edit, remove and undo", async () => {
		const board = app.view.canvas;
		const [source, target] = board.cards;
		board.connect(source.id, target.id);
		if (tab.doc.querySelectorAll(".scratch .links g path").length !== 1) throw Error("The link was not drawn");
		await dev.call(tab, "command", "desk", "note");
		const editor = tab.doc.querySelector('.scratch-note [contenteditable="true"]');
		editor.textContent = "Compare these methods";
		editor.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		editor.blur();
		board.connect(target.id, board.cards.at(-1).id);
		board.pick(target.id);
		board.remove();
		if (board.links.length) throw Error("Dangling connections");
		await dev.call(tab, "command", "desk", "undo");
		if (board.links.length !== 2 || board.cards.at(-1).text !== "Compare these methods") throw Error("Undo lost connections or text");
		return { links: board.links.length, cards: board.cards.length };
	});

	await dev.step("kept between sessions", async () => {
		await dev.until(() => app.saved === app.edit, 15000, "saved Desk");
		const stored = JSON.parse(await CitationGraphDesk.load(CitationGraphModel.scopeKey(scope)));
		const canvas = stored.desk.canvas;
		if (stored.view !== "desk" || canvas.links.length !== 2 || canvas.cards.at(-1).text !== "Compare these methods") throw new Error("The stored state is incomplete");
		const before = canvas.cards.map(card => [card.id, card.x, card.y, card.page]);
		plugin._tabs.values().next().value.win.Zotero_Tabs.close(tab.id);
		await dev.wait(400);
		if (plugin._tabs.size) throw new Error("the tab did not close");
		if (String(plugin.pref("openTabs", "")) !== "[]") throw new Error("a closed tab is still remembered");
		await plugin.openGraph(scope);
		tab = await dev.until(() => dev.tab(), 8000, "the tab again");
		await dev.until(() => tab.doc.querySelectorAll(".scratch-card").length === before.length, 10000, "the Desk again");
		app = tab.page.CitationGraphPage.app;
		const after = app.view.canvas.cards.map(card => [card.id, card.x, card.y, card.page]);
		if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("A card moved");
		if (tab.doc.querySelectorAll(".scratch .links g path").length !== 2) throw new Error("The links are gone");
		return { view: app.state.view, remembered: String(plugin.pref("openTabs", "")) };
	});

	await dev.step("section in the library", async () => {
		await dev.selectCollection(collection);
		await dev.selectItem(gector);
		let body = await dev.until(() => {
			let b = dev.win.document.querySelector("#zotero-item-pane .citation-graph-section");
			return b && b.querySelectorAll(".row[data-item]").length ? b : null;
		}, 10000, "the Citations section");
		let rows = body.querySelectorAll(".row[data-item]").length;
		if (rows !== 9) throw new Error(`${rows} rows, expected 3 + 6`);
		if (!body.querySelector(".cg-more")) throw new Error("the references outside the library are not offered");
		await dev.shot("selftest-section");
		return { rows, heads: [...body.querySelectorAll(".cg-subhead")].map(e => e.textContent) };
	});

	await dev.step("a Zotero tag becomes searchable without moving papers", async () => {
		const layouts = tab.page.CitationGraphPage.stats().layouts;
		const tag = "method:seq2labels";
		const matches = () => app.matches(app.byID.get(String(gector.id)), tag);
		if (matches()) throw new Error("the sample already matches the new tag");
		gector.addTag(tag);
		await gector.saveTx();
		await dev.until(matches, 6000, "updated tag in the search index");
		if (tab.page.CitationGraphPage.stats().layouts !== layouts) throw new Error("the view was laid out again");
	});

	if (CitationGraph.pref("devQuit", false)) dev.quit();
}
