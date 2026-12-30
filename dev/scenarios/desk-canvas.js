/* global IOUtils, PathUtils */
/* Offline integration checks of a canvas in a tab of its own, with the demo library and a generated image. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	await dev.resize(1440, 900);
	const scope = { type: "collection", id: collection.id };
	// The canvas may show every seeded paper. Its board has a file of its own.
	const tab = await dev.openCanvas(items, "Reading notes");
	const { app, board: named } = tab;
	const saved = plugin.boards.boardFile(named);
	const graphFile = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
	const find = selector => tab.doc.querySelector(selector);
	const click = selector => find(selector).click();
	const tool = id => click('[data-tool="' + id + '"]');
	const pageOf = (id, label) => dev.until(() => {
		const open = dev.tab();
		return open?.id === id && open.page?.CitationGraphPage?.app?.view && open;
	}, 15000, label);
	const check = (condition, name) => {
		if (!condition) throw Error(name);
	};
	const point = el => {
		const r = el.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	};
	const drag = (handle, to) => {
		const pointer = (type, where) => handle.dispatchEvent(new tab.win.PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: where.x, clientY: where.y
		}));
		pointer("pointerdown", point(handle));
		pointer("pointermove", to);
		pointer("pointerup", to);
	};
	const desk = app.view;
	const source = app.nodes.find(n => n.pdf && n.label.includes("Malmi")) || app.nodes.find(n => n.pdf);
	await dev.call(tab, "select", [source.id]);
	const board = desk.canvas;
	check(!board.cards.length && !find("#tb-canvas") && !find('[data-tool="close"]'), "Expected a new blank canvas");
	const page = find(".scratch-pin input");
	page.value = 0;
	tool("page");
	check(!board.cards.length && find(".scratch-feedback").textContent.includes("between"), "An invalid page was accepted");
	for (const number of [1, 2]) {
		page.value = number;
		tool("page");
		await dev.until(() => tab.doc.querySelectorAll(".scratch-page canvas").length === number, 12000, "page " + number);
	}
	check(board.cards.map(c => c.page).join() === "1,2", "Independent pins used the wrong pages");
	dev.ok("independent page pins");

	const row = find('.paper[data-item="' + source.id + '"]');
	check(row.draggable, "Items cannot be dragged onto the canvas");
	tool("paper");
	const paperCanvas = () => find(".scratch-paper canvas");
	const read = page => dev.until(() => paperCanvas()?.getAttribute("aria-label")?.includes("page " + page + " of 2"),
		12000, "paper card page " + page);
	await read(1);
	const controls = () => find(".scratch-pages");
	const previous = () => controls().querySelector('[aria-label="Previous page"]');
	const next = () => controls().querySelector('[aria-label="Next page"]');
	check(previous().disabled && !next().disabled, "First page button state");
	next().click();
	await read(2);
	check(next().disabled && !previous().disabled, "Final page button state");
	previous().click();
	next().click();
	previous().click();
	await read(1);
	check(page.value === "1" && board.cards[1].page === 2, "Page crossed into a different card");
	const jump = controls().querySelector("input");
	jump.value = 99;
	jump.dispatchEvent(new tab.win.Event("change"));
	check(jump.value === "1", "Accepted out-of-range page");
	jump.value = 2;
	jump.dispatchEvent(new tab.win.Event("change"));
	await read(2);
	controls().querySelector('[aria-label="Pin current page"]').click();
	await dev.until(() => tab.doc.querySelectorAll(".scratch-page canvas").length === 3);
	check(board.cards.at(-1).page === 2, "Pin did not use the current page");
	tool("remove");
	board.pick(board.cards[2].id);
	board.root.focus();
	board.root.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
	await read(1);
	dev.ok("turn, jump and pin pages independently");

	tool("note");
	const field = find(".scratch-note .note-text");
	const note = "Which edits need a second pass? Compare the examples with the original sentence.";
	check(field.isContentEditable && find(".scratch .note-tools"), "Missing note toolbar");
	field.textContent = note;
	field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	tab.doc.getSelection().setBaseAndExtent(field.firstChild, 0, field.firstChild, 11);
	click('.scratch .note-tools [data-format="bold"]');
	await dev.until(() => board.cards.at(-1).marks?.[0]?.style === "b", 3000, "bold text");
	board.notes.finish();
	check(field.querySelector("b")?.textContent === "Which edits" && !find(".scratch .note-tools"), "Lost formatting");
	let popup;
	const choose = event => {
		const item = event.target.querySelector('menuitem[label="Green"]');
		if (!item) return;
		popup = event.target;
		item.dispatchEvent(new dev.win.Event("command"));
	};
	dev.win.document.addEventListener("popupshown", choose, true);
	try {
		click(".scratch-note .note-menu");
		await dev.until(() => popup, 5000, "note colour menu");
		if (popup.isConnected) popup.hidePopup();
		await dev.until(() => field.parentElement.dataset.colour === "sage", 3000, "green note");
	}
	finally {
		dev.win.document.removeEventListener("popupshown", choose, true);
	}
	field.dispatchEvent(new tab.win.MouseEvent("dblclick", { bubbles: true }));
	field.textContent = "Discard this change";
	field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	field.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
	check(field.textContent === note && field.querySelector("b"), "Escape lost prior text or formatting");
	dev.ok("format, recolour and cancel a note");
	await board.addImage(new tab.win.File(["bad"], "skip.svg", { type: "image/svg+xml" }));
	check(board.cards.length === 4 && find(".scratch-feedback").textContent.includes("PNG"), "Unexpected image type");
	const image = tab.doc.createElement("canvas");
	image.width = 400;
	image.height = 280;
	const ctx = image.getContext("2d");
	ctx.fillStyle = "#eef3fc";
	ctx.fillRect(0, 0, 400, 280);
	ctx.fillStyle = "#244f8f";
	ctx.font = "600 21px sans-serif";
	ctx.fillText("Sample edits per pass", 32, 48);
	for (const [i, h] of [144, 88, 52, 16].entries()) {
		ctx.fillStyle = ["#4072e5", "#4890d4", "#52a1c8", "#65b2b2"][i];
		ctx.fillRect(40 + i * 86, 230 - h, 54, h);
		ctx.fillStyle = "#244f8f";
		ctx.fillText(i + 1, 60 + i * 86, 260);
	}
	const png = await new Promise(resolve => image.toBlob(resolve));
	await board.addImage(new tab.win.File([png], "Iterations.png", { type: "image/png" }));
	check(board.cards.length === 5 && find(".scratch-image img"), "Image failed " + find(".scratch-feedback").textContent);
	dev.ok("paper, note and local image");

	// Move the five cards into two rows using actual pointer handlers.
	const [page1, page2, paper, text, figure] = board.cards;
	const locate = card => find('[data-piece="' + card.id + '"]');
	const place = (card, x, y) => {
		const p = point(locate(card).querySelector("header"));
		drag(locate(card).querySelector("header"), {
			x: p.x + (x - card.x) * board.viewport.t.k,
			y: p.y + (y - card.y) * board.viewport.t.k
		});
		check(Math.abs(card.x - x) <= 2 && Math.abs(card.y - y) <= 2, "Card position mismatch " + [card.kind, card.x, card.y, x, y].join(","));
	};
	place(page1, 0, 0);
	place(page2, 0, 362);
	place(paper, 320, 0);
	place(text, 350, 510);
	place(figure, 700, 230);
	board.fit(false);
	const link = (a, b) => drag(locate(a).querySelector(".port"), point(locate(b)));
	link(paper, page1);
	link(page1, page2);
	link(page2, text);
	link(text, figure);
	locate(paper).querySelector(".port").click();
	locate(figure).querySelector(".port").click();
	link(figure, figure);
	link(paper, figure);
	check(board.links.length === 5, "Expected five arrows, found " + board.links.length);
	await dev.wait(300);
	await dev.shot("desk-canvas");
	dev.ok("move and connect");

	const line = () => find(".scratch .links g path").getAttribute("d");
	const before = line();
	const grip = locate(paper).querySelector(".scratch-resize");
	const start = point(grip);
	const width = paper.w, height = paper.h;
	drag(grip, { x: start.x + 42 * board.viewport.t.k, y: start.y + 55 * board.viewport.t.k });
	check(Math.abs(paper.w - width - 42) < 3 && Math.abs(paper.h - height - 55) < 3, "Wrong dimensions after scaling");
	check(line() !== before && paperCanvas(), "Arrow did not follow resized paper");
	const size = paper.w;
	tool("undo");
	check(board.cards[2].w === width && line() === before, "Resize undo failed");
	tool("redo");
	check(board.cards[2].w === size && board.cards[2].page === 1, "Resize redo changed page");
	const noteGrip = locate(text).querySelector(".scratch-resize");
	noteGrip.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
	check(board.cards[3].w === text.w + 8, "Arrow key resize");
	await read(1);
	dev.ok("resize and redo at canvas zoom");

	drag(locate(text).querySelector("header"), point(locate(text).querySelector("header")));
	tool("remove");
	check(board.cards.length === 4 && board.links.length === 3, "Dangling links");
	tool("undo");
	check(board.cards.length === 5 && board.links.length === 5 && find(".scratch-note .note-text").textContent === note && find(".scratch-note b"), "Undo lost an edit");
	dev.ok("remove and undo");

	// Serialize expectations before closing. A Firefox content-window array
	// becomes a dead object as soon as its tab is torn down.
	const geometry = cards => JSON.stringify(cards.map(({ id, kind, x, y, w, h, page }) => [id, kind, x, y, w, h, page]));
	const endpoints = links => JSON.stringify(links.map(({ from, to }) => [from, to]));
	const expected = geometry(board.cards);
	const connections = endpoints(board.links);
	const verify = canvas => {
		check(canvas.version === 1 && canvas.cards.length === 5, "Incorrect saved card count");
		check(geometry(canvas.cards) === expected, "Geometry or page changed on save");
		check(endpoints(canvas.links) === connections, "Lost connections");
		const memo = canvas.cards.find(card => card.kind === "note");
		check(memo.text === note && memo.marks?.[0]?.style === "b" && memo.colour === "sage", "Lost formatted note");
		const image = canvas.cards.find(card => card.kind === "image");
		check(image.src.startsWith("data:image/") && image.title === "Iterations.png", "Lost image");
	};
	await dev.until(() => app.saved === app.edit || app.failedSave, 15000, "automatic canvas save");
	check(!app.failedSave, "Failed to write the canvas");
	verify((await IOUtils.readJSON(saved)).desk.canvas);
	// The graph of the collection opens beside the canvas. It has no canvas
	// tools and saves to another file. Returning finds the canvas as it was.
	const graph = await pageOf(await plugin.openGraph(scope), "graph beside the canvas");
	check(plugin._tabs.size === 2 && plugin._tabs.has(tab.id), "The graph replaced the canvas tab");
	check(!graph.doc.querySelector(".scratch") && graph.doc.querySelectorAll(".views [data-view]").length === 2, "Canvas controls leaked into Graph");
	await dev.call(graph, "command", "view", "timeline");
	const graphApp = graph.page.CitationGraphPage.app;
	await dev.until(() => graphApp.saved === graphApp.edit || graphApp.failedSave, 15000, "saved graph view");
	const graphState = await IOUtils.readJSON(graphFile);
	check(graphState.view === "timeline" && !graphState.desk?.canvas?.cards?.length, "The graph saved a canvas");
	dev.win.Zotero_Tabs.select(tab.id);
	dev.win.Zotero_Tabs.close(graph.id);
	await dev.until(() => plugin._tabs.size === 1 && dev.win.Zotero_Tabs.selectedID === tab.id, 5000, "canvas tab alone");
	verify((await IOUtils.readJSON(saved)).desk.canvas);
	check(find(".scratch-note .note-text")?.textContent === note && find(".scratch-note b"), "Leaving the canvas tab cleared notes");
	await read(1);

	// Change the camera and close before the regular autosave timer runs.
	const viewport = app.view.viewport;
	viewport.set(dev.into(tab, { x: 91, y: 128, k: 0.85 }));
	viewport.moved = true;
	dev.win.Zotero_Tabs.close(tab.id);
	const restored = await pageOf(await plugin.openCanvas(named), "restored canvas");
	const pageApp = restored.page.CitationGraphPage.app;
	check(pageApp.view.canvas && pageApp.state.view === "desk", "The canvas tab did not return to its board");
	verify(pageApp.state.desk.canvas);
	const { x, y, k } = pageApp.view.viewport.t;
	check(x === 91 && y === 128 && k === 0.85, "Saved zoom or pan changed");
	await dev.until(() => restored.doc.querySelectorAll(".scratch-page canvas").length === 2 &&
		restored.doc.querySelector(".scratch-paper canvas") && restored.doc.querySelector(".scratch-image img")?.naturalWidth,
		15000, "restored image, paper and both PDF pins");
	check(restored.doc.querySelector(".scratch-note b")?.textContent === "Which edits", "Bold text not restored");
	check(restored.doc.querySelectorAll(".scratch .links g path").length === 5, "Connections missing on reopen");
	dev.ok("autosave and reopen the complete canvas");

	// The seventh sample paper is a scan: one bitonal image, black in its middle third.
	// pdf.js decodes it with a file that only the host can read. The reopened canvas
	// knows only the paper on its board, so the scan comes from Zotero's Add to Canvas.
	check(pageApp.nodes.length === 1 && !pageApp.byKey.has(items[6].key), "The canvas knows papers that are not on its board");
	await plugin.addToBoard(named, [items[6]], dev.win);
	await dev.until(() => pageApp.view.canvas.cards.some(card => card.kind === "paper" && card.key === items[6].key), 10000, "the scan on the canvas");
	const blackShare = () => {
		const page = [...restored.doc.querySelectorAll(".scratch-paper canvas")]
			.find(canvas => canvas.getAttribute("aria-label")?.endsWith("page 1 of 1"));
		const pixels = page.getContext("2d").getImageData(0, 0, page.width, page.height).data;
		let black = 0;
		for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 128) black++;
		return black / (pixels.length / 4);
	};
	await dev.until(() => blackShare() > 0.25 && blackShare() < 0.4, 15000, "a decoded scanned page");
	dev.ok("scanned page");
}
