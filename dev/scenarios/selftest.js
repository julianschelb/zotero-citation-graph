/* End-to-end self-test, offline: the sample library of dev/sample-library.json is created with its
 * citation data, then the plugin is used the way a person would use it — the tab, Zotero's item
 * pane beside it, the three views, the desk with links, notes and groups, what is kept between
 * sessions, the item-pane section, a status tag. Report: <data dir>/citation-graph/dev/report.json
 *
 * Optional pref extensions.zotero.citationgraph.devPDFs: a folder with "<index>.pdf" files to attach
 * to the sample items, so that the desk has real pages to show.
 */

/* global Zotero, CitationGraph, CitationGraphModel, CitationGraphDesk */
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
			{ label: "Status", items: [{ id: "reading", label: "Reading", type: "radio", checked: true }] },
			{ separator: true },
			{ id: "disabled", label: "Disabled", disabled: true }
		], "top", id => { selected = id; });
		let choice = popup.querySelector("menuitem[label='Reading']");
		let disabled = popup.querySelector("menuitem[label='Disabled']");
		if (!choice || choice.getAttribute("checked") !== "true" || disabled.getAttribute("disabled") !== "true") {
			throw new Error("native menu entries are incomplete");
		}
		choice.dispatchEvent(new dev.win.Event("command"));
		if (selected !== "reading") throw new Error("native menu command was not delivered");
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
		await dev.until(() => tab.doc.querySelectorAll(".card").length === 49, 6000, "49 cards");
		let frames = tab.doc.querySelectorAll(".frame").length;
		if (frames !== 9) throw new Error(`${frames} groups on a new desk, expected the 9 subcollections`);
		let pages = 0;
		if (pdfs) {
			await dev.until(() => tab.doc.querySelectorAll(".card img").length >= Math.min(pdfs, 10), 30000, "page images");
			pages = tab.doc.querySelectorAll(".card img").length;
		}
		await dev.wait(600);
		await dev.shot("selftest-desk");
		return { frames, pages };
	});

	if (pdfs) {
		await dev.step("turning pages", async () => {
			let withPDF = items.find(it => tab.doc.querySelector(`.card[data-item="${it.id}"] img`));
			let card = tab.doc.querySelector(`.card[data-item="${withPDF.id}"]`);
			let first = card.querySelector("img").src;
			card.querySelector(".next").click();
			await dev.until(() => card.querySelector("img") && card.querySelector("img").src !== first && /^2 \/ \d+/.test(card.querySelector(".pn").textContent), 20000, "page 2");
			return card.querySelector(".pn").textContent;
		});
	}

	await dev.step("desk: link, note, group, arrange, undo", async () => {
		let desk = app.views.desk;
		let id = desk.addLink(String(gector.id), String(malmi.id), dev.into(tab, { label: "extends" }));
		if (!id || tab.doc.querySelectorAll(".world .link.manual").length !== 1) throw new Error("the link was not drawn");
		if (tab.doc.querySelector(".linklabel").textContent !== "extends") throw new Error("the link has no label");
		await dev.call(tab, "command", "desk", "note");
		tab.doc.activeElement.blur();
		if (tab.doc.querySelectorAll(".note").length !== 1) throw new Error("no note");
		const origin = app.state.desk.cards[gector.key];
		const start = [origin.x, origin.y];
		await dev.call(tab, "command", "arrange", "topic");
		if (!app.state.desk.own) throw new Error("Missing initial arrangement");
		await dev.wait(700);
		let topicFrames = tab.doc.querySelectorAll(".frame").length;
		await dev.shot("selftest-desk-topics");
		await dev.call(tab, "command", "arrange", "own");
		const card = app.state.desk.cards[gector.key];
		if (card.x !== start[0] || card.y !== start[1]) throw new Error("Incorrect restored position");
		await dev.call(tab, "command", "desk", "undo");
		await dev.call(tab, "command", "desk", "undo");
		await dev.wait(600);
		let back = tab.doc.querySelectorAll(".frame").length;
		if (back !== 9) throw new Error(`undo left ${back} groups`);
		return { topicFrames, links: app.state.desk.links.length, notes: app.state.desk.notes.length };
	});

	await dev.step("kept between sessions", async () => {
		await dev.wait(900);                                   // the state is written half a second after the last change
		let stored = JSON.parse(await CitationGraphDesk.load(CitationGraphModel.scopeKey(scope)));
		if (stored.view !== "desk" || stored.desk.links.length !== 1 || stored.desk.notes.length !== 1) throw new Error("the stored state is incomplete");
		let before = JSON.stringify(stored.desk.cards[gector.key]);
		plugin._tabs.values().next().value.win.Zotero_Tabs.close(tab.id);
		await dev.wait(400);
		if (plugin._tabs.size) throw new Error("the tab did not close");
		if (String(plugin.pref("openTabs", "")) !== "[]") throw new Error("a closed tab is still remembered");
		await plugin.openGraph(scope);
		tab = await dev.until(() => dev.tab(), 8000, "the tab again");
		await dev.until(() => tab.doc.querySelectorAll(".card").length === 49, 10000, "the desk again");
		app = tab.page.CitationGraphPage.app;
		if (JSON.stringify(app.state.desk.cards[gector.key]) !== before) throw new Error("a card moved");
		if (tab.doc.querySelectorAll(".world .link.manual").length !== 1) throw new Error("the link is gone");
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

	await dev.step("a status tag reaches the open view without moving anything", async () => {
		let layouts = tab.page.CitationGraphPage.stats().layouts;
		await plugin.setStatus(gector.id, "reading");
		await dev.until(() => app.byID.get(String(gector.id)).status === "reading", 6000, "the status in the page");
		if (plugin.statusOf(Zotero.Items.get(gector.id)) !== "reading") throw new Error("the tag was not set");
		let offered = [...app.data.statuses];
		if (!offered.includes("to read") || !offered.includes("adopted")) throw new Error(`status words offered: ${offered.join(", ")}`);
		if (tab.page.CitationGraphPage.stats().layouts !== layouts) throw new Error("the view was laid out again");
	});

	if (CitationGraph.pref("devQuit", false)) dev.quit();
}
