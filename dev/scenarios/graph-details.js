/* Exercise the native menus and the graph behind them with a local collection.
 * Pan one paper into each corner to check the tooltip where it changes sides. */
/* global Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

// Listen before opening the popup. Waiting for the result of the command
// separately catches a label that is present but wired to the wrong action.
async function choose(dev, control, label, { context = false, disabled = false } = {}) {
	let chosen;
	const pick = event => {
		const popup = event.target;
		const item = [...popup.children].find(entry => entry.getAttribute("label") === label);
		if (!item || chosen) return;
		chosen = { popup, disabled: item.getAttribute("disabled") === "true" };
		if (!chosen.disabled && !disabled) item.dispatchEvent(new dev.win.Event("command"));
		popup.hidePopup();
	};
	dev.win.addEventListener("popupshown", pick, true);
	try {
		control.scrollIntoView({ block: "nearest" });
		if (context) dev.mouse(control, "contextmenu", { button: 2 });
		else control.click();
		await dev.until(() => chosen && !chosen.popup.isConnected, 5000, label);
		check(chosen.disabled === disabled, "Unexpected availability of " + label);
	}
	finally {
		dev.win.removeEventListener("popupshown", pick, true);
	}
}

async function checkList(dev, tab, app) {
	const { doc } = tab;
	const rows = () => [...doc.querySelectorAll("#papers .paper")];
	const results = {};
	for (const [label, order, field] of [
		["Newest First", "newest", "year"], ["Author", "author", "label"], ["Title", "title", "title"]
	]) {
		await choose(dev, doc.querySelector("#sort"), label);
		await dev.until(() => app.state.sort === order && rows().length === 32, 5000, label + " rows");
		const values = rows().map(row => app.byID.get(row.dataset.item)[field]);
		check(values.every((value, i) => !i || (field === "year"
			? (value || 0) <= (values[i - 1] || 0)
			: value.localeCompare(values[i - 1]) >= 0)), "Unexpected order for " + label);
		results[order] = values.length;
	}

	const display = label => choose(dev, doc.querySelector("#item-display"), label);
	await display("Title Only");
	await dev.until(() => !doc.querySelector("#papers .sub"), 5000, "title only");
	await choose(dev, doc.querySelector("#item-display"), "Show Year", { disabled: true });
	await display("Title First");
	await dev.until(() => doc.querySelector("#papers .sub"), 5000, "two lines restored");

	const search = doc.querySelector("#search");
	search.value = "an unmatched search 915748";
	search.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	await dev.until(() => !rows().length && doc.querySelector("#paper-count").textContent === "0 of 32", 5000, "empty list");
	doc.querySelector("#search-clear").click();
	await dev.until(() => rows().length === 32 && !app.query, 5000, "all items restored");
	return results;
}

async function checkGroups(dev, tab, app) {
	const { doc } = tab;
	const group = () => doc.querySelector(".colour .group");
	const key = group().dataset.group;
	const members = app.nodes.filter(paper => paper.g === key).map(paper => paper.id);
	check(members.length > 0 && members.length < 32, "No separate group to compare");
	group().dispatchEvent(new tab.win.MouseEvent("mouseenter"));
	const dimmed = [...doc.querySelectorAll("svg.graph .node.dim")];
	check(dimmed.length === 32 - members.length && dimmed.every(node => !members.includes(node.dataset.item)),
		"Highlighting obscured a member or left an unrelated paper bright");
	group().dispatchEvent(new tab.win.MouseEvent("mouseleave"));
	check(!doc.querySelector("svg.graph .node.dim"), "Group highlight stayed after leaving");

	await choose(dev, group(), "Show Only This Group", { context: true });
	await dev.until(() => app.view.nodes.length === members.length && app.paperList.length === members.length, 5000, "one group");
	check(app.paperList.every(paper => members.includes(paper.id)), "A paper from another group remained visible");
	await choose(dev, group(), "Show All Groups", { context: true });
	await dev.until(() => app.view.nodes.length === 32 && app.paperList.length === 32, 5000, "all groups");
	await choose(dev, group(), "Select These " + members.length + " Items", { context: true });
	await dev.until(() => app.selected.size === members.length && members.every(id => app.selected.has(id)), 5000, "selected group");
	dev.call(tab, "select", []);
	await dev.until(() => !app.selected.size, 5000, "cleared group selection");

	const samples = {};
	for (const row of doc.querySelectorAll(".relations .layer")) {
		const key = row.querySelector("input").dataset.layer;
		const line = row.querySelector("path.link");
		const style = tab.win.getComputedStyle(line);
		const count = Number(row.querySelector(".n").textContent);
		check(count === app.links[key].length, "Wrong relation total " + key);
		check(line.getBoundingClientRect().width > 0 && style.stroke !== "none" && parseFloat(style.strokeWidth) > 0,
			"Missing line sample " + key);
		samples[key] = { count, dash: style.strokeDasharray };
	}
	check(samples.citation?.dash === "none" && samples.coauthor && samples.coupling
		&& new Set(Object.values(samples).map(sample => sample.dash)).size >= 3, "Indistinguishable relation samples");
	return { members: members.length, samples };
}

async function checkSize(dev, tab, app) {
	const button = tab.doc.querySelector("#tb-display");
	const sizes = () => [...tab.doc.querySelectorAll("svg.graph .node circle.body")].map(dot => Number(dot.getAttribute("r")));
	const local = sizes();
	await choose(dev, button, "Size: Citations Overall");
	await dev.until(() => app.state.sizeBy === "global" && sizes().some((size, i) => size !== local[i]), 5000, "changed dot sizes");
	const overall = sizes();
	check(overall.length === 32 && overall.every(size => size > 0), "Some papers disappeared");
	await choose(dev, button, "Size: Cited by Items Here");
	await dev.until(() => app.state.sizeBy === "local" && sizes().join() === local.join(), 5000, "original dot sizes");

	const scale = () => app.view.viewport.t.k;
	const start = scale();
	for (const [control, reached] of [
		["zoom-in", () => scale() > start],
		["zoom-out", () => Math.abs(scale() - start) < .001]
	]) {
		tab.doc.getElementById(control).click();
		await dev.until(() => app.view.viewport._raf == null && reached(), 5000, control);
	}
	return { dotsChanged: overall.filter((size, i) => size !== local[i]).length, start, end: scale() };
}

function centre(element) {
	const box = element.getBoundingClientRect();
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function hover(dev, tab, app, paper, right, bottom) {
	const stage = tab.doc.querySelector("#stage").getBoundingClientRect();
	const group = tab.doc.querySelector('svg.graph .node[data-item="' + paper.id + '"]');
	const dot = group.querySelector("circle.body");
	const start = centre(dot);
	const x = right ? stage.right - 32 : stage.left + 32;
	const y = bottom ? stage.bottom - 42 : stage.top + 42;
	// Wheel deltas in both axes pan the camera without moving a saved paper.
	app.view.svg.dispatchEvent(new tab.win.WheelEvent("wheel", {
		bubbles: true, cancelable: true, deltaX: start.x - x, deltaY: start.y - y
	}));
	await dev.until(() => Math.hypot(centre(dot).x - x, centre(dot).y - y) < 2, 4000, "pan to corner");
	group.dispatchEvent(new tab.win.PointerEvent("pointerenter", { clientX: x, clientY: y }));
	const tip = tab.doc.querySelector(".tip");
	try {
		await dev.until(() => !tip.hidden && tip.querySelector(".t")?.textContent === paper.title, 4000, "paper tooltip");
		const box = tip.getBoundingClientRect();
		const data = { width: box.width, height: box.height, left: box.left - stage.left, top: box.top - stage.top };
		check(box.width > 0 && box.height > 0 && box.left >= stage.left && box.top >= stage.top
			&& box.right <= stage.right + 1 && box.bottom <= stage.bottom + 1, "Tooltip outside " + JSON.stringify({ stage, data }));
		check(tip.scrollWidth <= tip.clientWidth + 1 && tip.scrollHeight <= tip.clientHeight + 1, "Clipped tooltip");
		check(tip.querySelector(".ti") && tip.textContent.includes("References (") && tip.textContent.includes("Cited by ("),
			"Missing type icon or counts");
		check(!tip.textContent.match(/undefined|null/), "Missing field shown as text");
		if (paper.abstract) {
			check(tip.querySelector(".ab")?.textContent === paper.abstract.slice(0, 260) + "…", "Missing abstract preview");
			check(tip.querySelector(".a").textContent.includes(paper.authors[0])
				&& tip.querySelector(".m").textContent.includes(paper.venue), "Missing author or venue");
		}
		else check(!tip.querySelector(".ab") && !tip.querySelector(".a").textContent, "Previous paper leaked into hover");
		return data;
	}
	finally {
		group.dispatchEvent(new tab.win.PointerEvent("pointerleave"));
		check(tip.hidden, "Tooltip visible after pointer left");
	}
}

async function checkCorners(dev, tab, app, paper) {
	const bounds = tab.doc.getElementById("stage").getBoundingClientRect();
	const corners = [];
	for (const bottom of [false, true]) {
		for (const right of [false, true]) corners.push(await hover(dev, tab, app, paper, right, bottom));
	}
	return { width: bounds.width, height: bounds.height, corners };
}

// A metadata refresh with no change to the layout can land between the
// pointer's move and release. Keep its capture, position and final save.
async function refreshDuringDrag(dev, tab, app, paper) {
	const dot = tab.doc.querySelector('.node[data-item="' + paper.id + '"] circle.body');
	const start = centre(dot);
	const frame = tab.iframe.getBoundingClientRect();
	const { win } = dev;
	const mouse = (type, dx, dy) => {
		const x = Math.round(frame.left + start.x + dx), y = Math.round(frame.top + start.y + dy);
		if (win.synthesizeMouseEvent) {
			win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1, inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE }, { isDOMEventSynthesized: true });
		}
		else win.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
	};
	mouse("mousedown", 0, 0);
	try {
		check(app.view.pressed?.id === paper.id, "Wrong paper under pointer");
		mouse("mousemove", 34, 24);
		const previous = app.lastSequence;
		await app.refresh();
		check(app.lastSequence > previous && app.view.pressed?.id === paper.id, "Refresh lost the drag");
		mouse("mousemove", 68, 48);
	}
	finally {
		mouse("mouseup", 68, 48);
	}
	const end = centre(dot);
	check(!app.view.pressed && Math.hypot(end.x - start.x - 68, end.y - start.y - 48) < 2, "Paper jumped after refresh");
	await dev.until(() => app.saved === app.edit && !app.failedSave, 5000, "position after refresh");
	const position = app.state.graph.positions[paper.key];
	check(position?.join() === [Math.round(paper.x), Math.round(paper.y)].join(), "Saved the wrong position");
	return { start, end, position };
}

// Thinning the labels must not conceal overlapping papers beneath them.
function checkPathwayBounds(tab) {
	const stage = tab.doc.querySelector("svg.graph").getBoundingClientRect();
	const fits = box => box.left >= stage.left - 1 && box.top >= stage.top - 1
		&& box.right <= stage.right + 1 && box.bottom <= stage.bottom + 1;
	const dots = [];
	let minimumGap = Infinity, pair;
	for (const node of tab.doc.querySelectorAll("svg.graph .node")) {
		const dot = node.querySelector("circle.body");
		const bounds = dot.getBoundingClientRect();
		check(bounds.width > 0 && fits(bounds), "Paper outside fitted Pathways");
		const { x, y } = centre(dot);
		const radius = bounds.width / 2;
		const current = { id: node.dataset.item, x, y, radius };
		for (const other of dots) {
			const gap = Math.hypot(x - other.x, y - other.y) - radius - other.radius;
			if (gap < minimumGap) {
				minimumGap = gap;
				pair = [current, other];
			}
		}
		dots.push(current);
		const label = node.querySelector(".lab");
		const style = tab.win.getComputedStyle(label);
		// Hidden captions have an empty rectangle at the document origin.
		if (style.display !== "none" && style.visibility === "visible" && Number(style.opacity) > 0) {
			const box = label.getBoundingClientRect();
			check(box.width && fits(box), "Clipped caption on " + node.dataset.item + " " + JSON.stringify({ box, stage }));
		}
	}
	check(minimumGap >= 0, "Overlapping Pathways dots by " + (-minimumGap) + " px " + JSON.stringify(pair));
	return { width: stage.width, height: stage.height, minimumGap };
}

// Exceed the largest Constellation threshold, then switch to an individual
// Pathways drawing. It should still show the chosen paper and legible labels.
async function crowdedPathways(dev) {
	const { collection, items } = await dev.seedSynthetic({ n: 320, seed: 137 });
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id });
	try {
		const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "crowded tab");
		const app = await dev.until(() => {
			const model = tab.page.CitationGraphPage?.app;
			return model?.view?.density && model.nodes.length === items.length && model;
		}, 15000, "landmarks");
		const focal = items[0];
		dev.call(tab, "select", [String(focal.id)]);
		await dev.until(() => app.selected.has(String(focal.id)), 5000, "crowded selection");
		await choose(dev, tab.doc.querySelector("#tb-layout"), "Citation Pathways");
		await dev.until(() => app.view.layoutName === "pathways" && !app.view.density, 5000, "individual papers");
		const labels = await dev.inspectLabels(tab.iframe);
		dev.report.crowded = { hover: app.view.hover?.id, selection: [...app.selected], labels };
		check(labels.dots === items.length && labels.visible && !labels.collisions.length, "Crowded labels " + JSON.stringify(dev.report.crowded));
		const selected = tab.doc.querySelector('.node[data-item="' + focal.id + '"] .lab');
		const style = tab.win.getComputedStyle(selected);
		check(app.state.graph.anchor === focal.key && selected.getBoundingClientRect().width
			&& style.visibility === "visible" && Number(style.opacity) > 0, "Missing focal paper");
		await dev.shot("crowded-pathways", { element: tab.iframe, scale: 3 });
		const bounds = checkPathwayBounds(tab);
		// Redrawing the same sizes must not restore a subtitle that the
		// label layout hid. Check the first paint, before delayed placement.
		dev.call(tab, "command", "size", app.state.sizeBy);
		const redrawn = dev.measureLabels(tab.doc);
		dev.report.crowded.redrawn = redrawn;
		await dev.shot("crowded-redraw", { element: tab.iframe, scale: 3 });
		check(!redrawn.collisions.length, "Redraw collisions " + JSON.stringify(redrawn));
		return { labels, ...bounds, zoom: app.view.viewport.t.k };
	}
	finally {
		dev.win.Zotero_Tabs.close(id);
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected citation request"); };
	try {
		Zotero.Prefs.set("recursiveCollections", true);
		win.resizeTo(1660, 960);
		const { collection, items } = await dev.seed({ limit: 32 });
		// Keep the citation identity intact while removing optional fields.
		items[1].setCreators([]);
		items[1].setField("abstractNote", "");
		await items[1].saveTx();
		const id = await plugin.openGraph({ type: "collection", id: collection.id });
		const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "collection tab");
		const app = await dev.until(() => {
			const model = tab.page.CitationGraphPage?.app;
			return model?.view?.nodes?.length === 32 && model.view.placeable && model;
		}, 15000, "all papers positioned");
		await tab.doc.fonts.ready;
		const long = app.byID.get(String(items[0].id)), sparse = app.byID.get(String(items[1].id));
		check(long.abstract?.length > 260 && !sparse.abstract && !sparse.authors.length, "Unexpected sample metadata");
		await dev.step("sort and item fields", () => checkList(dev, tab, app));
		await dev.step("group actions and relation samples", () => checkGroups(dev, tab, app));
		await dev.step("dot size and display", () => checkSize(dev, tab, app));
		const stage = () => tab.doc.getElementById("stage").getBoundingClientRect();
		const wide = stage().width;
		await dev.step("hover at four corners", () => checkCorners(dev, tab, app, long));
		await dev.step("narrow hover and missing metadata", async () => {
			win.resizeTo(1100, 760);
			await dev.until(() => stage().width < wide - 120 && app.view.viewport._raf == null && app.view.placeable, 6000, "narrow graph");
			const narrow = await checkCorners(dev, tab, app, long);
			narrow.sparse = await hover(dev, tab, app, sparse, false, false);
			narrow.drag = await dev.action("Refresh while moving the paper", () => refreshDuringDrag(dev, tab, app, sparse));
			return narrow;
		});
		win.Zotero_Tabs.close(id);
		const pathways = await crowdedPathways(dev);
		check(!requests, "Offline checks attempted " + requests + " lookups");
		dev.ok("offline graph", { requests, pathways });
	}
	finally {
		resolver.getJSON = original;
		Zotero.Prefs.clear("recursiveCollections");
	}
}
