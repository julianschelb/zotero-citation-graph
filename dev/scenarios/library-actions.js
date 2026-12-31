/* Exercise Zotero's own virtual rows and the keyboard dividers beside a PDF.
 * The launcher supplies synthetic attachments in its disposable profile. */
/* global Services, Zotero */
/* exported scenario */
"use strict";

function check(condition, message) {
	if (!condition) throw Error(message);
}

function painted(win) {
	return new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
}

async function closeUp(dev, name, element) {
	const { x, y } = element.getBoundingClientRect();
	const region = { x: x - 30, y: y - 10, width: 120, height: 96 };
	await dev.shot(name, { scale: 3, element: { getBoundingClientRect: () => region } });
}

// Compare the native cells with the groups and CSS tokens in the graph page.
// The host's cache could agree with the column while both lag behind the graph.
function checkCells({ app, frame, panel }) {
	const records = new Map(app.nodes.map(node => [node.id, node]));
	const groups = new Map(app.groups.map(group => [group.key, group]));
	const cells = panel.tree.querySelectorAll(".cg-library-colour[data-item-id]");
	const probe = frame.doc.createElement("span");
	frame.doc.body.append(probe);
	try {
		check(cells.length, "No paper cells");
		for (const cell of cells) {
			const id = cell.dataset.itemId;
			const group = groups.get(records.get(id)?.g);
			const dot = cell.querySelector(".cg-library-dot");
			check(group && cell.title === group.name && cell.getAttribute("aria-label") === group.name,
				"Wrong group on " + id + " (" + cell.title + " instead of " + group?.name + ")");
			probe.style.color = "var(" + group.colour + ")";
			const expected = frame.win.getComputedStyle(probe).color;
			const actual = panel.win.getComputedStyle(dot).backgroundColor;
			check(actual === expected, "Wrong colour on " + id + " (" + actual + " instead of " + expected + ")");
		}
		return cells.length;
	}
	finally {
		probe.remove();
	}
}

async function recycleCells(dev, workspace) {
	const { panel, view, app, frame } = workspace;
	panel.layout.below.click();
	await dev.until(() => panel.layout.effectiveLayout === "below", 4000, "short list");
	await painted(dev.win);
	// Virtual rows can be mounted in any order. Start at the first table
	// record so selecting the last one must cross the whole viewport.
	const row = view.itemsView;
	const firstID = row.getRow(0).ref.id;
	const last = row.getRow(row.rowCount - 1).ref;
	const cellFor = id => panel.tree.querySelector('.cg-library-colour[data-item-id="' + id + '"]');
	await row.selectItem(firstID);
	const first = await dev.until(() => app.selected.has(String(firstID)) && cellFor(firstID), 5000, "first table row");
	check(!cellFor(last.id), "No offscreen row among " + row.rowCount + " items");
	const previous = first.title;
	await row.selectItem(last.id);
	await dev.until(() => {
		dev.report.scroll = {
			firstID, lastID: last.id, selected: [...app.selected],
			firstConnected: first.isConnected, lastMounted: !!cellFor(last.id)
		};
		return !first.isConnected && !cellFor(firstID) && cellFor(last.id) && app.selected.has(String(last.id));
	}, 6000, "first row unmounted");
	// A labelled cell already exists for the old collection. Wait for the
	// topic palette to cross the page boundary before checking every cell.
	dev.call(frame, "command", "colour", "topic");
	await dev.until(() => {
		if (app.state.colorBy !== "topic") return false;
		const topic = app.groups.find(group => group.key === app.byID.get(String(last.id))?.g);
		const cell = cellFor(last.id);
		return topic && cell?.title === topic.name;
	}, 5000, "visible topic colour");
	await painted(dev.win);
	const scrolled = checkCells(workspace);
	await row.selectItem(firstID);
	const cell = await dev.until(() => app.selected.has(String(firstID)) && cellFor(firstID), 5000, "return to original row");
	await painted(dev.win);
	check(cell.title && cell.title !== previous, "Recycled row kept its old collection");
	const returned = checkCells(workspace);
	dev.call(frame, "command", "colour", "group");
	await dev.until(() => cellFor(firstID)?.title === previous, 5000, "collection colours after return");
	return { scrolled, returned, restored: checkCells(workspace) };
}

function stroke(win, handle, key) {
	const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
	handle.dispatchEvent(event);
	check(event.defaultPrevented, "Divider ignored " + key);
}

async function bounds(dev, handle, label) {
	const { win } = dev;
	// Gecko's test mode directs keyboard focus to the throwaway window only.
	if (Services.focus.activeWindow !== win) win.focus();
	Services.focus.setFocus(handle, Services.focus.FLAG_BYKEY);
	await painted(win);
	const { min, max, vertical } = handle.track;
	const keys = vertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
	check(win.document.activeElement === handle, "No keyboard focus on " + label);
	const focus = {
		foreground: Services.focus.activeWindow === win,
		document: win.document.hasFocus(),
		visible: handle.matches(":focus-visible"),
		shadow: win.getComputedStyle(handle).boxShadow
	};
	(dev.report.dividers ??= {})[label] = focus;
	check(focus.visible && focus.shadow !== "none", "No visible ring on " + label + " " + JSON.stringify(focus));
	check(handle.title === handle.getAttribute("aria-label") && handle.title && handle.tabIndex === 0, "Unnamed " + label);
	check(handle.getAttribute("role") === "separator" && min < max, "Unusable range on " + label);
	check(handle.getAttribute("aria-orientation") === (vertical ? "vertical" : "horizontal"), "Wrong divider direction");
	const axis = vertical ? "left" : "top";
	const positions = [];
	for (const [index, limit] of [min, max].entries()) {
		const count = Math.ceil(Math.abs(handle.track.size - limit) / 16) + 1;
		for (let i = 0; i < count; i++) stroke(win, handle, keys[index]);
		check(handle.track.size === limit && Number(handle.getAttribute("aria-valuenow")) === limit,
			label + " did not stop at " + limit);
		const field = index ? "aria-valuemax" : "aria-valuemin";
		check(handle.getAttribute(field) === String(limit), "Wrong announced " + field);
		positions.push(handle.getBoundingClientRect()[axis]);
	}
	check(Math.abs(positions[1] - positions[0] - (max - min)) <= 1, "Divider position differs from announced value");
	stroke(win, handle, keys[0]);
	check(handle.track.size === Math.max(min, max - 16), "Cannot reverse from upper limit");
	await closeUp(dev, label, handle);
	return { min, max, positions };
}

async function resizePanes(dev, workspace, grid) {
	const { layout } = workspace.panel;
	const { reader } = workspace.library;
	if (grid === "narrow") await dev.resize(980, 960);
	else layout[grid].click();
	await dev.until(() => layout.host.dataset.cgGrid === grid, 5000, grid + " layout");
	const pdf = await bounds(dev, layout.pdfDivider, grid + "-pdf");
	const list = await bounds(dev, layout.listDivider, grid + "-list");
	const drawing = layout.root.getBoundingClientRect();
	const file = reader.root.getBoundingClientRect();
	const table = layout.tree.getBoundingClientRect();
	check(grid === "beside" ? table.right <= drawing.left : table.bottom <= drawing.top, "List overlaps graph");
	check(grid === "narrow" ? drawing.bottom <= file.top : drawing.right <= file.left, "Graph overlaps PDF");
	check(reader === workspace.library.reader && file.height > 0 && file.width > 0, "Lost PDF");
	return { grid, width: layout.host.clientWidth, pdf, list, cells: checkCells(workspace) };
}

async function restore(dev, workspace) {
	const { panel, library } = workspace;
	const { layout, tree } = panel;
	const previous = [layout.listDivider, layout.pdfDivider];
	const sizes = previous.map(handle => handle.track.size);
	const reader = library.reader;
	panel.close();
	check(previous.every(handle => !handle.isConnected), "Divider still attached");
	check(!tree.querySelector(".cg-library-colour[aria-label], .cg-library-dot[style*='background-color']"), "Stale colour after close");
	panel.open();
	await dev.until(() => panel.entry?.activeView && tree.querySelector(".cg-library-colour[aria-label]"), 12000, "reopened graph");
	const current = [layout.listDivider, layout.pdfDivider].map(handle => handle.track.size);
	check(current.join() === sizes.join() && reader === library.reader, "Reopening changed sizes or replaced the PDF");
	return { sizes, current };
}

async function closeTarget(dev, collection, paper) {
	const { plugin, win } = dev;
	const back = () => win.document.querySelector(".citation-graph-back");
	check(!back(), "Return button without a target");
	const tab = await plugin.openGraph({ type: "collection", id: collection.id }, { win });
	const entry = plugin._tabs.get(tab);
	await dev.until(() => entry.itemIDs?.has(String(paper.id)), 10000, "paper in independent graph");
	await plugin.showFromGraph(entry, paper.id, paper.id, collection);
	await dev.until(() => back()?.getAttribute("tooltiptext") === "Back to Citation Graph", 5000, "return button");
	const button = back();
	check(button.getAttribute("aria-label") === button.getAttribute("tooltiptext") && button.tabIndex === 0, "Return button name or focus");
	const widths = [];
	for (const width of [980, 1660]) {
		await dev.resize(width, 960);
		const rect = button.getBoundingClientRect();
		check(rect.width && rect.right <= button.nextElementSibling.getBoundingClientRect().left, "Return overlaps toolbar");
		widths.push(rect.width);
	}
	win.Zotero_Tabs.close(tab);
	await dev.until(() => !back() && !plugin._tabs.has(tab), 5000, "return button removed with target");
	check(!plugin._graphReturns.size && !button.isConnected, "Dangling graph return");
	return widths;
}

async function scenario(dev) {
	const { plugin } = dev;
	const resolver = plugin.resolver();
	const getJSON = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected citation request"); };
	Services.prefs.setBoolPref("focusmanager.testmode", true);
	try {
		const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", "") });
		const paper = items[1];
		const group = Zotero.Collections.get(paper.getCollections()[0]);
		group.name = "نماذج البحث 中文 " + "Reading strategies and related studies ".repeat(4).trim();
		await group.saveTx();
		const workspace = await dev.openLibraryPane(collection, paper);
		await dev.step("native graph colours", async () => {
			const cell = workspace.panel.tree.querySelector('.cg-library-colour[data-item-id="' + paper.id + '"]');
			check(cell?.title === group.name, "Long collection name lost");
			const dot = cell.firstElementChild.getBoundingClientRect();
			check(dot.width === 10 && dot.height === 10, "Dot resized by title");
			// Zotero mounts extra rows below the fold. Capture a visible row.
			const tree = workspace.panel.tree;
			const viewport = tree.getBoundingClientRect();
			const visible = [...tree.querySelectorAll(".cg-library-colour[data-item-id]")].find(candidate => {
				const box = candidate.getBoundingClientRect();
				return box.top > viewport.top + 40 && box.bottom + 75 < viewport.bottom;
			});
			await closeUp(dev, "graph-colour", visible);
			return { cells: checkCells(workspace), titleLength: cell.title.length, width: cell.getBoundingClientRect().width };
		});
		await dev.step("recycled colour cells", () => recycleCells(dev, workspace));
		await dev.step("keyboard divider bounds", () => resizePanes(dev, workspace, "beside"));
		await dev.step("stacked reader bounds", async () => [
			await resizePanes(dev, workspace, "below"), await resizePanes(dev, workspace, "narrow")
		]);
		await dev.step("restore pane sizes", () => restore(dev, workspace));
		await dev.step("closed return target", async () => {
			const widths = await closeTarget(dev, collection, paper);
			check(!requests, "Unexpected catalogue requests");
			return { widths, requests };
		});
	}
	finally {
		resolver.getJSON = getJSON;
		Services.prefs.clearUserPref("focusmanager.testmode");
	}
}
