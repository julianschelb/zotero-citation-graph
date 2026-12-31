/* Source cards at the narrowest split in a disposable, offline library.
 * Use the launcher's two-page PDF. Capture note destinations before opening Zotero's editor. */
/* global IOUtils, Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

function key(target, name, shiftKey = false) {
	const win = target.ownerDocument.defaultView;
	target.dispatchEvent(new win.KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true, cancelable: true }));
}

function fits(container, element) {
	const area = container.getBoundingClientRect();
	const box = element.getBoundingClientRect();
	check(box.width && box.height && box.left >= area.left - 1 && box.top >= area.top - 1 &&
		box.right <= area.right + 1 && box.bottom <= area.bottom + 1, "Clipped " + (element.title || element.className || element.localName));
	return box;
}

function reachable(container, element) {
	const box = fits(container, element);
	const hit = element.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
	check(element.contains(hit) && element.title, "Covered or unnamed " + element.outerHTML.slice(0, 100));
}

// A group registered only in the throwaway profile gives a different library
// with real item IDs. Check the list on each switch before trying the drop.
async function setup(dev) {
	const { plugin, win } = dev;
	const group = new Zotero.Group({
		groupID: 690026, name: "Group library", description: "", version: 1, editable: true, filesEditable: true
	});
	await group.saveTx();
	const other = new Zotero.Collection();
	other.libraryID = group.libraryID;
	other.name = "Reports";
	await other.saveTx();
	const book = new Zotero.Item("book");
	book.libraryID = group.libraryID;
	book.setField("title", "Group report");
	book.setCollections([other.id]);
	await book.saveTx();
	const { collection, items: [, paper] } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 2 });
	const source = new Zotero.Item("note");
	source.libraryID = paper.libraryID;
	source.parentID = paper.id;
	source.setNote("<p>Compare the sources</p><p>" + "Check the translation. ".repeat(24) + "Last line.</p>");
	await source.saveTx();
	const shared = await plugin.boards.create(group.libraryID, "Group reading");
	const board = await plugin.boards.create(paper.libraryID, "My reading");
	await dev.resize(1780, 940);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const list = plugin._canvasLists.get(view);
	const panel = plugin._libraryPanes.get(view);
	const wait = (test, label) => dev.until(test, 8000, label);
	const choose = async (target, expected) => {
		await dev.selectCollection(target);
		await wait(() => list.libraryID === target.libraryID && list.root.querySelectorAll(".cg-canvases-row").length === 1 &&
			list.root.querySelector(".cg-canvases-row").dataset.board === expected.id, "only " + expected.name + " in the list");
	};
	await choose(collection, board);
	await choose(other, shared);
	await choose(collection, board);
	panel.open();
	const { frame, app, entry } = await dev.paneCanvas(panel, board);
	panel.layout.beside.click();
	for (let i = 0; i < 80; i++) key(panel.layout.listDivider, "ArrowRight");
	await wait(() => frame.win.innerWidth >= 310 && frame.win.innerWidth <= 330, "minimum Canvas width");
	const find = selector => frame.doc.querySelector(selector);
	const shot = async name => {
		await new Promise(resolve => frame.win.requestAnimationFrame(() => frame.win.requestAnimationFrame(resolve)));
		await dev.shot(name, { element: frame.iframe, scale: 3 });
	};
	return { board, paper, book, source, panel, app, frame, entry, wait, find, shot };
}

async function drop(dev, page) {
	const { frame, find, wait, entry, app, book, paper } = page;
	const send = (...items) => {
		const transfer = new dev.win.DataTransfer();
		transfer.setData("zotero/item", items.map(item => item.id).join(","));
		const event = new dev.win.DragEvent("drop", {
			dataTransfer: transfer, clientX: 160, clientY: 210, bubbles: true, cancelable: true, view: frame.win
		});
		find(".scratch").dispatchEvent(event);
		check(event.defaultPrevented, "Unhandled Zotero drop");
	};
	send(book);
	check(!entry.added.has(book.id) && !app.view.canvas.cards.length, "A foreign drop added a card");
	// The accepted paper in the second drop also marks how far the page
	// has processed the ordered queue. No sleep is needed for an empty drop.
	send(book, paper);
	await wait(() => find(".scratch-paper"), "same-library paper in a mixed drop");
	const cards = app.view.canvas.cards;
	check(cards.length === 1 && cards[0].key === paper.key && !entry.added.has(book.id) &&
		!app.byID.has(String(book.id)), "The board received a paper from another library");
	return { width: frame.win.innerWidth, cards: cards.length, accepted: entry.added.size };
}

async function pdfCard(dev, page) {
	const { find, app, shot } = page;
	const rendered = (kind, number) => dev.until(() => find(".scratch-" + kind + " canvas")
		?.getAttribute("aria-label")?.endsWith("page " + number + " of 2"), 12000, kind + " page " + number);
	await rendered("paper", 1);
	const card = find(".scratch-paper");
	const grip = card.querySelector(".scratch-resize");
	for (let i = 0; i < 2; i++) key(grip, "ArrowLeft", true);
	check(card.offsetWidth === 208, "PDF did not reach minimum width: " + card.offsetWidth);
	app.view.canvas.fit(false);
	const bar = find(".scratch-pages");
	const next = bar.querySelector('[aria-label="Next page"]');
	const previous = bar.querySelector('[aria-label="Previous page"]');
	const pin = bar.querySelector('[aria-label="Pin current page"]');
	next.click();
	await rendered("paper", 2);
	await shot("canvas-source-pdf");
	fits(find(".scratch"), card);
	fits(card, card.querySelector("canvas"));
	for (const control of bar.children) {
		if (control.localName === "span") fits(bar, control);
		else reachable(bar, control);
	}
	const tools = find(".scratch-tools");
	for (const control of tools.querySelectorAll("button, input:enabled:not([hidden])")) reachable(tools, control);
	check(next.disabled && !previous.disabled && !pin.disabled, "Incorrect state on last page");
	pin.click();
	await rendered("page", 2);
	previous.click();
	await rendered("paper", 1);
	const fixed = find(".scratch-page");
	app.view.canvas.fit(false);
	fits(find(".scratch"), fixed);
	fits(fixed, fixed.querySelector("canvas"));
	check(!fixed.querySelector("footer") && fixed.querySelector("header").title.includes("p. 2"), "Pinned page lost its label");
	await rendered("page", 2);
	return { cardWidth: card.offsetWidth, reading: bar.querySelector("input").value, pinned: 2 };
}

async function imageCard(page) {
	const { frame, find, app, wait, shot } = page;
	const sample = frame.doc.createElement("canvas");
	sample.width = 480;
	sample.height = 120;
	const paint = sample.getContext("2d");
	paint.fillStyle = "#3976ba";
	for (const [i, height] of [60, 110, 30, 55].entries()) paint.fillRect(i * 120, 120 - height, 96, height);
	const png = await new Promise(resolve => sample.toBlob(resolve));
	const name = "Translation examples compared across every chapter.png";
	await app.view.canvas.addImage(new frame.win.File([png], name, { type: "image/png" }));
	await wait(() => find(".scratch-image img")?.naturalWidth, "decoded image");
	const card = find(".scratch-image");
	const grip = card.querySelector(".scratch-resize");
	for (let i = 0; i < 2; i++) key(grip, "ArrowLeft", true);
	app.view.canvas.fit(false);
	await shot("canvas-source-image");
	const image = card.querySelector("img");
	const header = card.querySelector("header");
	fits(find(".scratch"), card);
	fits(card, image);
	check(image.alt === name && header.title === name && header.scrollWidth > header.clientWidth &&
		frame.win.getComputedStyle(header).textOverflow === "ellipsis", "Missing full image name or ellipsis");
	check(card.offsetWidth === 152 && image.naturalWidth === 480 && image.naturalHeight === 120 &&
		frame.win.getComputedStyle(image).objectFit === "contain", "Image dimensions changed on resize");
	return { width: card.offsetWidth, filename: name.length };
}

async function linkedNote(dev, page) {
	const { frame, app, source, paper, board, wait, find, shot } = page;
	const host = frame.iframe._cgHost;
	const id = String(paper.id);
	const { notes } = await host.navigation(id, "notes");
	const target = notes.find(note => note.key === source.key);
	check(target?.id === String(source.id), "Missing child note");
	await app.view.pinZoteroNote(app.byID.get(id), dev.into(frame, target));
	await wait(() => find(".note-open:enabled") && app.view.canvas.viewport._raf == null, "linked preview in view");
	const card = find(".scratch-note");
	const open = card.querySelector(".note-open");
	const field = card.querySelector(".note-text");
	const grip = card.querySelector(".scratch-resize");
	for (let i = 0; i < 2; i++) key(grip, "ArrowLeft", true);
	await shot("canvas-source-note");
	fits(find(".scratch"), card);
	// The resize and connection handles straddle the card border by design.
	// Both must fit the viewport, while note actions fit inside the card.
	for (const button of card.querySelectorAll("button")) {
		const handle = button.matches(".port, .scratch-resize");
		reachable(handle ? find(".scratch") : card, button);
	}
	check(card.offsetWidth === 152 && !field.isContentEditable && field.scrollHeight > field.clientHeight &&
		field.textContent.includes("Last line.") && open.title.includes("Compare the sources"), "Clipped or editable source note");
	const destinations = [];
	const navigate = host.navigate;
	host.navigate = (from, kind, to) => {
		destinations.push([from, kind, to].join());
		return true;
	};
	try {
		open.click();
		await wait(() => destinations.length === 1, "source button");
		field.focus();
		key(field, "Enter");
		await wait(() => destinations.length === 2, "source keyboard shortcut");
		check(destinations.every(value => value === [id, "note", source.id].join()) && !field.isContentEditable,
			"Incorrect source note destination " + destinations.join());
	}
	finally {
		host.navigate = navigate;
	}
	await wait(() => app.saved === app.edit && !app.failedSave, "saved source cards");
	const data = await IOUtils.readJSON(dev.plugin.boards.boardFile(board));
	const cards = data.desk.canvas.cards;
	check(cards.some(item => item.zoteroKey === source.key) && !JSON.stringify(cards).includes("Last line."),
		"Note link missing or private text saved on the board");
	return { width: card.offsetWidth, commands: destinations.length, cards: cards.length };
}

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected lookup"); };
	try {
		Zotero.Prefs.set("recursiveCollections", true);
		const page = await setup(dev);
		await dev.step("drop from another library", () => drop(dev, page));
		await dev.step("compact PDF and pinned page", () => pdfCard(dev, page));
		await dev.step("compact image card", () => imageCard(page));
		await dev.step("open a linked note in a narrow panel", () => linkedNote(dev, page));
		page.panel.close();
		check(requests === 0, "Unexpected provider requests");
	}
	finally {
		resolver.getJSON = original;
		Zotero.Prefs.clear("recursiveCollections");
	}
}
