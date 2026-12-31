/* At the smallest Timeline width, check the text and actions a paper keeps.
 * Exercise the same collection in a narrow tab, then zoom an empty graph. */
/* global Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

// Keep the original citations and authors while making a crowded year and
// topic names that cannot fit in a single line of the sidebar.
async function seed(dev, resolver) {
	const { collection, items } = await dev.seed({ limit: 32 });
	const empty = new Zotero.Collection();
	empty.name = "No papers";
	empty.libraryID = collection.libraryID;
	await empty.saveTx();
	await Zotero.DB.executeTransaction(async () => {
		for (const [index, item] of items.entries()) {
			const title = "Electroencephalographic reproducibility in psychopharmacology. ".repeat(4) + "研究 " + index;
			const year = index < 30 ? 2020 : 2021;
			item.setField("title", title);
			item.setField("abstractNote", "");
			item.setField("date", String(year));
			await item.save();
			const entry = resolver._cache.items[resolver.idOf(item)];
			if (entry) Object.assign(entry, { title, year });
		}
	});
	resolver._stamp++;
	resolver._libraryIndex.clear();
	await resolver.save();
	await dev.until(() => dev.plugin._changes.affected?.size === 0, 5000, "library notifications");
	return { collection, items, empty };
}

function checkShortened(frame, row, full) {
	const text = row.querySelector(".main-text");
	check(text.clientWidth > 0 && text.scrollWidth > text.clientWidth
		&& frame.win.getComputedStyle(text).textOverflow === "ellipsis", "Expected an ellipsis for " + row.className);
	check(row.title.includes(full) && row.scrollWidth <= row.clientWidth + 1, "Missing full tooltip or overflowing row");
	return { width: row.clientWidth, title: full.length };
}

async function choose(dev, control, label) {
	let picked;
	const pick = event => {
		const popup = event.target;
		const items = [...popup.children];
		const item = items.find(row => row.getAttribute("label") === label);
		if (!item || picked) return;
		picked = { popup, labels: items.map(row => row.getAttribute("label")).filter(Boolean) };
		if (item.getAttribute("disabled") !== "true") item.dispatchEvent(new dev.win.Event("command"));
		popup.hidePopup();
	};
	dev.win.addEventListener("popupshown", pick, true);
	try {
		const rect = control.getBoundingClientRect();
		check(rect.width && rect.left >= 0 && rect.right <= control.ownerDocument.documentElement.clientWidth + 1,
			"Control outside the window " + control.id);
		control.click();
		await dev.until(() => picked && !picked.popup.isConnected, 5000, label);
		return picked.labels;
	}
	finally {
		dev.win.removeEventListener("popupshown", pick, true);
	}
}

async function openPanel(dev, collection) {
	await dev.selectCollection(collection);
	const view = dev.win.ZoteroPane.libraryView || dev.win.ZoteroPane;
	const panel = dev.plugin._libraryPanes.get(view);
	panel.open();
	const frame = dev.frame(panel.entry.iframe);
	const app = await dev.until(() => {
		const page = frame.page?.CitationGraphPage?.app;
		return page?.view && page.nodes.length === 32 && panel.entry.activeView && page;
	}, 15000, "library graph");
	panel.layout.setLayout("below");
	Object.assign(panel.layout.root.style, { width: "320px", height: "260px", justifySelf: "start", alignSelf: "start" });
	const find = selector => frame.doc.querySelector(selector);
	await dev.until(() => find("#stage").clientWidth === 320, 5000, "320 px graph");
	return { panel, table: view.itemsView, app, frame, find };
}

async function countedYear(dev, workspace) {
	const { app, find, frame, table } = workspace;
	table.selection.clearSelection();
	await dev.until(() => !app.selected.size, 5000, "clear selection");
	find('.views [data-view="timeline"]').click();
	const chip = await dev.until(() => find('.tl-count[title^="2020: 30 papers"]'), 5000, "thirty papers in 2020");
	chip.click();
	const list = await dev.until(() => find(".tl-list"), 5000, "year list");
	const stage = find("#stage").getBoundingClientRect(), box = list.getBoundingClientRect();
	check(box.left >= stage.left && box.top >= stage.top && box.right <= stage.right && box.bottom <= stage.bottom,
		"Year list leaves Timeline");
	const checkRow = row => checkShortened(frame, row, app.byID.get(row.dataset.item).title);
	const first = checkRow(list.querySelector('[aria-posinset="1"]'));
	list.scrollTop = list.scrollHeight;
	const last = await dev.until(() => list.querySelector('[aria-posinset="30"]'), 5000, "last option");
	const end = checkRow(last);
	last.click();
	await dev.until(() => app.selected.has(last.dataset.item) && String(table.getSelectedItems()[0]?.id) === last.dataset.item,
		5000, "last paper selected in Zotero");
	list.dispatchEvent(new frame.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
	await dev.until(() => !find(".tl-list"), 5000, "closed list");
	return { stage: stage.width, first, end };
}

async function revealGroup(dev, workspace) {
	const { app, table, find } = workspace;
	find('.views [data-view="graph"]').click();
	await dev.until(() => app.state.view === "graph" && app.view.placeable, 5000, "collection graph");
	const paper = app.nodes.find(item => !app.selected.has(item.id));
	const group = app.groups.find(row => row.key === paper.g);
	await choose(dev, find("#tb-colour"), group.name + " (" + group.count + ")");
	await dev.until(() => app.hidden.has(group.key) && !app.view.nodes.includes(paper), 5000, "group hidden");
	await table.selectItem(Number(paper.id));
	const reveal = await dev.until(() => app.selected.has(paper.id) && find("#reveal-group"), 5000, "Show group");
	check(reveal.title.includes(paper.label) && reveal.getBoundingClientRect().width, "Missing group action");
	reveal.click();
	await dev.until(() => !find("#reveal-group") && app.view.nodes.length === 32
		&& find('svg.graph .node.selected[data-item="' + paper.id + '"]'), 5000, "restored paper");
	const coupling = app.links.coupling.length;
	await choose(dev, find("#tb-relations"), "Shared References (" + coupling + ")");
	await dev.until(() => app.state.layers.coupling && find("#stage path.coupling[d]"), 5000, "shared references");
	return { members: group.count, coupling, width: find("#stage").clientWidth };
}

async function openTab(dev, collection, count) {
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id });
	const frame = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "graph tab");
	const app = await dev.until(() => {
		const page = frame.page?.CitationGraphPage?.app;
		return page?.view?.viewport && page.nodes.length === count && page;
	}, 10000, "graph of " + count);
	await frame.doc.fonts.ready;
	return { frame, app, find: selector => frame.doc.querySelector(selector) };
}

async function narrowRows(dev, graph) {
	const { find, frame, app } = graph;
	if (find("#sidebar").hidden) find("#tb-sidebar").click();
	await choose(dev, find("#colour-by"), "Topics");
	await dev.until(() => app.state.colorBy === "topic" && find(".group"), 5000, "topics");
	const group = app.groups.find(row => row.name.length > 35);
	check(group, "Missing long topic");
	const row = find('.group[data-group="' + group.key + '"]');
	row.scrollIntoView({ block: "nearest" });
	const topic = checkShortened(frame, row, group.name);
	const samples = {};
	for (const key of ["citation", "coauthor", "coupling"]) {
		const label = find('input[data-layer="' + key + '"]').closest("label");
		label.scrollIntoView({ block: "nearest" });
		const parts = [...label.children].map(element => element.getBoundingClientRect());
		check(parts.every((box, i) => box.width > 0 && (!i || box.left >= parts[i - 1].right - 1)),
			"Overlapping sample " + key);
		const count = Number(label.querySelector(".n").textContent);
		check(count && count === app.links[key].length && label.scrollWidth <= label.clientWidth + 1, "Clipped count " + key);
		samples[key] = count;
	}
	return { topic, samples, window: frame.doc.documentElement.clientWidth };
}

async function narrowExport(dev, graph) {
	const { frame, find } = graph;
	const names = [];
	const host = frame.iframe._cgHost;
	// Stop at the page boundary before requesting a snapshot or a file dialog.
	host.exportImage = host.exportText = name => { names.push(name); return false; };
	for (const [label, suffix] of [
		["Save the View as an Image…", "-graph.png"],
		["All Items, Including Hidden Groups (CSV)…", "-papers.csv"],
		["All Links, Including Hidden Layers and Groups (CSV)…", "-links.csv"]
	]) {
		const labels = await choose(dev, find("#tb-export"), label);
		check(labels.length === 3, "Missing export option");
		await dev.until(() => names.at(-1)?.endsWith(suffix), 5000, "export " + suffix);
	}
	check(names.length === 3, "Duplicate export");
	return { width: frame.doc.documentElement.clientWidth, names };
}

async function emptyZoom(dev, graph) {
	const { app, find } = graph;
	const camera = app.view.viewport;
	const ready = () => camera._raf == null && camera.t.k > 0 && Object.values(camera.t).every(Number.isFinite);
	await dev.until(() => ready() && !app.view.notice.hidden, 5000, "empty state");
	const start = camera.t.k;
	const scales = [];
	for (const [name, reached] of [
		["in", () => camera.t.k > start],
		["out", () => Math.abs(camera.t.k - start) < .001],
		["in", () => camera.t.k > start],
		["fit", () => Math.abs(camera.t.k - start) < .001]
	]) {
		find("#zoom-" + name).click();
		await dev.until(() => ready() && reached(), 5000, "empty zoom " + name);
		const label = find("#zoom-level").textContent;
		check(label === Math.round(camera.t.k * 100) + "%" && !app.view.notice.hidden && !find("#stage .node"),
			"Lost empty state or wrong scale " + label);
		scales.push(label);
	}
	return scales;
}

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0, workspace;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected request"); };
	try {
		Zotero.Prefs.set("recursiveCollections", true);
		dev.win.resizeTo(1660, 960);
		const { collection, empty } = await seed(dev, resolver);
		workspace = await openPanel(dev, collection);
		await dev.step("long title in a counted year", () => countedYear(dev, workspace));
		await dev.step("show the selected hidden group", () => revealGroup(dev, workspace));
		workspace.panel.close();
		const graph = await openTab(dev, collection, 32);
		// Cap the actual graph area. Zotero's own minimum window width depends
		// on the size of the library tree and the platform.
		graph.frame.iframe.style.maxWidth = "700px";
		await dev.until(() => graph.frame.doc.documentElement.clientWidth === 700, 5000, "narrow tab");
		await dev.step("narrow topic and relation rows", () => narrowRows(dev, graph));
		await dev.step("narrow export menu", () => narrowExport(dev, graph));
		dev.win.Zotero_Tabs.close(graph.frame.id);
		const blank = await openTab(dev, empty, 0);
		await dev.step("empty graph zoom", () => emptyZoom(dev, blank));
		check(!requests, requests + " unexpected requests");
		dev.ok("offline limits", { requests });
	}
	finally {
		if (workspace?.panel.entry) workspace.panel.close();
		for (const id of dev.plugin._tabs.keys()) dev.win.Zotero_Tabs.close(id);
		resolver.getJSON = original;
		Zotero.Prefs.clear("recursiveCollections");
	}
}
