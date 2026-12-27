/* Offline integration checks with the demo library and a generated image. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	const { collection } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	await dev.resize(1440, 900);
	await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage.app.view && dev.tab());
	const app = tab.page.CitationGraphPage.app;
	const find = selector => tab.doc.querySelector(selector);
	const click = selector => find(selector).click();
	const tool = id => click('[data-tool="' + id + '"]');
	const changeView = name => dev.call(tab, "command", "view", name);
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
	await changeView("desk");
	const desk = app.view;
	const source = app.nodes.find(n => n.pdf && n.label.includes("Malmi")) || app.nodes.find(n => n.pdf);
	await dev.call(tab, "select", [source.id]);
	const position = app.state.desk.cards[source.key];
	const sourceCard = find('.card[data-item="' + source.id + '"]');
	desk.viewport.centre(position.x + 80, position.y + 110, { minZoom: 1 });
	await dev.until(() => sourceCard.querySelector(".sheet img") && position.n === 2, 15000, "a two-page PDF");
	const savedItems = () => JSON.stringify([desk.desk.notes, desk.desk.links, desk.desk.frames]);
	const initial = savedItems();
	click("#tb-canvas");
	const board = desk.canvas;
	const page = find('.scratch input[type="number"]');
	page.value = 3;
	tool("page");
	check(!board.cards.length && find(".scratch-feedback").textContent.includes("between"), "An invalid page was accepted");
	page.value = 1;
	tool("page");
	await dev.until(() => find(".scratch-page canvas"), 12000, "page one");
	tool("close");
	sourceCard.querySelector(".next").click();
	await dev.until(() => sourceCard.querySelector(".sheet").dataset.page === "2", 15000, "turn the Desk page");
	await dev.call(tab, "command", "desk", "pinpage");
	await dev.until(() => tab.doc.querySelectorAll(".scratch-page canvas").length === 2, 12000, "page two");
	check(board.cards.map(c => c.page).join() === "1,2", "Page number changed with the Desk");
	dev.ok("independent page pins");

	const row = find('.paper[data-item="' + source.id + '"]');
	check(row.draggable, "Items cannot be dragged onto the canvas");
	tool("paper");
	tool("note");
	const textarea = find(".scratch textarea");
	const note = "Which edits need a second pass? Compare the examples with the original sentence.";
	textarea.value = note;
	textarea.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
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
	place(paper, 350, 60);
	place(text, 350, 416);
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

	drag(locate(text).querySelector("header"), point(locate(text).querySelector("header")));
	tool("remove");
	check(board.cards.length === 4 && board.links.length === 3, "Dangling links");
	tool("undo");
	check(board.cards.length === 5 && board.links.length === 5 && find(".scratch textarea").value === note, "Undo lost an edit");
	dev.ok("remove and undo");

	await changeView("graph");
	check(!find(".scratch") && !tab.doc.documentElement.classList.contains("canvas-open"), "Board controls leaked into Graph");
	await changeView("desk");
	click("#tb-canvas");
	check(find(".scratch textarea")?.value === note, "View switch cleared notes");
	tool("close");
	check(savedItems() === initial && !JSON.stringify(app.state).includes(note) && desk.pageOf(source.id) === 1,
		"Temporary items changed the saved Desk");
	dev.ok("keep canvas separate from Desk");
}
