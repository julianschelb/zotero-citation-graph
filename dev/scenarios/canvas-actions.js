/* The smallest Canvas beside the list, including edits made while saving fails.
 * Stop recovery copies at the file picker boundary in the test profile. */
/* global Services, IOUtils, Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

function key(element, name, options = {}) {
	const win = element.ownerDocument.defaultView;
	const event = new win.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
	element.dispatchEvent(event);
	return event;
}

const shortcut = { metaKey: Zotero.isMac, ctrlKey: !Zotero.isMac };

function inside(parent, child) {
	const area = parent.getBoundingClientRect();
	const box = child.getBoundingClientRect();
	check(box.width && box.height && box.left >= area.left - 1 && box.top >= area.top - 1 &&
		box.right <= area.right + 1 && box.bottom <= area.bottom + 1, "Clipped " + (child.title || child.className));
	return box;
}

// Geometry alone misses buttons that another layer covers.
function buttons(container, selector, count) {
	const targets = [...container.querySelectorAll(selector)];
	check(targets.length === count, "Found " + targets.length + " buttons in " + container.className);
	for (const target of targets) {
		const box = inside(container, target);
		const hit = target.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
		check(target.contains(hit) && target.title && (target.getAttribute("aria-label") || target.textContent.trim()),
			"Covered or unnamed button " + target.outerHTML.slice(0, 120));
	}
}

async function openBoard(dev) {
	const { plugin, win } = dev;
	const { collection, items: [paper] } = await dev.seed({ limit: 3 });
	paper.setField("title", "Linguistic variation in multilingual collections. " + "比較と注釈の方法 ".repeat(24).trim());
	paper.setCreators([{ creatorType: "author", lastName: "Multilingual Literature Research Consortium" }]);
	const venue = paper.itemType === "conferencePaper" ? "proceedingsTitle" : "publicationTitle";
	paper.setField(venue, "Proceedings of the annual meeting on the study of multilingual collections");
	await paper.saveTx();
	await dev.resize(1780, 940);
	await dev.selectCollection(collection);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	await view.itemsView.selectItem(paper.id);
	const panel = plugin._libraryPanes.get(view);
	const board = await plugin.boards.create(collection.libraryID, "Reading notes");
	panel.open();
	const { frame, app } = await dev.paneCanvas(panel, board);
	panel.layout.beside.click();
	for (let i = 0; i < 80; i++) key(panel.layout.listDivider, "ArrowRight");
	const wait = (test, label) => dev.until(test, 8000, label);
	await wait(() => frame.win.innerWidth >= 310 && frame.win.innerWidth <= 330, "minimum Canvas width");
	const find = selector => frame.doc.querySelector(selector);
	const tool = id => find('[data-tool="' + id + '"]').click();
	const settle = () => new Promise(resolve => frame.win.requestAnimationFrame(() => frame.win.requestAnimationFrame(resolve)));
	const shot = async name => {
		await settle();
		await dev.shot(name, { element: frame.iframe, scale: 3 });
	};
	return { board, paper, panel, app, frame, wait, find, tool, shot, settle };
}

// A clamped box can still show the top of the following line in Gecko.
// Compare in unscaled card units, including after a keyboard resize.
function titleLines(page) {
	const title = page.find(".scratch-paper .scratch-body");
	const style = page.frame.win.getComputedStyle(title);
	const lines = Number(style.webkitLineClamp);
	const height = lines * parseFloat(style.lineHeight);
	check(lines >= 2 && title.clientHeight <= height + 1, "Extra line visible below ellipsis: " + title.clientHeight + "/" + height);
	return lines;
}

async function paperActions(dev, page) {
	const { app, paper, frame, find, wait, tool, shot } = page;
	await dev.step("compact paper and tools", async () => {
		tool("paper");
		await wait(() => find(".scratch-paper footer"), "paper without a PDF");
		const card = find(".scratch-paper");
		const width = frame.win.innerWidth;
		await shot("canvas-compact-paper");
		inside(find(".scratch"), find(".scratch-tools"));
		buttons(find(".scratch-tools"), "button", 7);
		check(card.dataset.item === String(paper.id) && card.title === paper.getField("title"), "Wrong or truncated paper title");
		const missing = [];
		for (const field of card.querySelectorAll("header, footer")) {
			if (!field.title.includes(field.textContent) || frame.win.getComputedStyle(field).textOverflow !== "ellipsis" ||
				(field.localName === "header" && !field.title.includes(card.title))) {
				missing.push(field.localName + " " + field.scrollWidth + "/" + field.clientWidth);
			}
		}
		const body = card.querySelector(".scratch-body");
		const style = frame.win.getComputedStyle(body);
		if (body.title !== card.title || !(Number(style.webkitLineClamp) >= 2)) {
			missing.push("title " + body.scrollHeight + "/" + body.clientHeight);
		}
		check(!missing.length, "Missing ellipsis or full tooltip at " + width + " px: " + missing.join(", "));
		return { width, title: card.title.length, lines: titleLines(page) };
	});

	await dev.step("narrow handles and cancelled connection", async () => {
		const canvas = app.view.canvas;
		const grip = find(".scratch-resize");
		const port = find(".port");
		grip.focus();
		const before = canvas.cards[0].w;
		key(grip, "ArrowLeft", { shiftKey: true });
		check(canvas.cards[0].w === before - 40 && frame.doc.activeElement === grip, "Keyboard resize missed the card");
		buttons(find(".scratch"), ".port, .scratch-resize", 2);
		for (const control of [grip, port]) check(Number(frame.win.getComputedStyle(control).opacity) > 0, "Hidden handle");
		port.focus();
		port.click();
		const feedback = find(".scratch-feedback");
		await shot("canvas-compact-connector");
		const box = inside(find(".scratch"), feedback);
		check(feedback.title === feedback.textContent && feedback.title.includes("Escape"), "No instruction to cancel");
		check(box.bottom <= find(".scratch-tools").getBoundingClientRect().top, "Feedback covers the Canvas tools");
		key(port, "Escape");
		check(!canvas.keyboardSource && !canvas.links.length && !feedback.textContent, "Escape left an unfinished connection");
		tool("undo");
		check(canvas.cards[0].w === before, "Undo missed resize");
		tool("redo");
		check(canvas.cards[0].w === before - 40 && !canvas.links.length, "Redo restored a cancelled link or missed resize");
		const lines = titleLines(page);
		key(find(".scratch-resize"), "ArrowUp", { shiftKey: true });
		check(titleLines(page) < lines, "A shorter paper kept the same number of title lines");
		return { feedbackHeight: box.height, cardWidth: canvas.cards[0].w };
	});
}

function edit(page, text) {
	const field = page.find(".note-text");
	if (!field.isContentEditable) key(field, "F2");
	check(field.isContentEditable, "Note did not enter edit mode");
	field.textContent = text;
	field.dispatchEvent(new page.frame.win.Event("input", { bubbles: true }));
	return field;
}

async function noteActions(page) {
	const { frame, find, tool, settle, shot, app } = page;
	tool("note");
	const field = edit(page, "Compare these examples");
	const canvas = find(".scratch");
	const card = field.closest(".scratch-note");
	const corners = [];
	// Pan by trackpad deltas to each corner, keeping the card fully visible.
	for (const right of [false, true]) {
		for (const bottom of [false, true]) {
			const bounds = canvas.getBoundingClientRect();
			const rect = card.getBoundingClientRect();
			canvas.dispatchEvent(new frame.win.WheelEvent("wheel", {
				bubbles: true, cancelable: true,
				deltaX: right ? rect.right - bounds.right + 12 : rect.left - bounds.left - 12,
				deltaY: bottom ? rect.bottom - bounds.bottom + 60 : rect.top - bounds.top - 6
			}));
			await settle();
			const strip = inside(canvas, find(".note-tools"));
			const note = inside(canvas, card);
			check(strip.bottom <= note.top || strip.top >= note.bottom, "Formatting strip covers the note");
			check(strip.bottom <= find(".scratch-tools").getBoundingClientRect().top, "Formatting strip covers Canvas tools");
			buttons(find(".note-tools"), "button", 5);
			check(frame.doc.activeElement === field, "Panning left the editor");
			corners.push([Math.round(strip.x), Math.round(strip.y)]);
			if (!bottom && right) await shot("canvas-compact-note");
		}
	}
	const selection = frame.doc.getSelection();
	selection.setBaseAndExtent(field.firstChild, 0, field.firstChild, field.textContent.length);
	check(selection.toString() === field.textContent, "The note is not selected for formatting");
	key(field, "b", shortcut);
	check(find('[data-format="bold"]').getAttribute("aria-pressed") === "true", "No visible bold state");
	check(app.view.canvas.cards.at(-1).marks?.[0]?.style === "b", "No bold mark after keyboard shortcut: " + field.innerHTML);
	const event = key(field, "Enter", shortcut);
	check(event.defaultPrevented && !field.isContentEditable, "Finish note: " + [event.key, event.defaultPrevented, event.metaKey, event.ctrlKey, field.contentEditable].join(", "));
	await page.wait(() => app.saved === app.edit && !app.failedSave, "saved note before disk fills");
	check(!find(".note-tools") && find(".note-text b"), "Lost formatting after moving the note: " + find(".note-text").outerHTML);
	return corners;
}

async function saveActions(dev, page) {
	const { frame, find, board, wait, shot, app } = page;
	const file = dev.plugin.boards.boardFile(board);
	const read = async () => (await IOUtils.readJSON(file)).desk.canvas.cards.at(-1).text;
	const before = await read();
	const revision = "Check the translations again";
	const boards = dev.plugin.boards;
	const write = boards.writeState;
	const host = frame.iframe._cgHost;
	const exportText = host.exportText;
	const reason = "The disk is full. Free some space to save this canvas.";
	let copy;
	function fullDisk(path, json) {
		if (path === file) throw Error(reason);
		return write.call(this, path, json);
	}
	boards.writeState = fullDisk;
	host.exportText = (name, json) => {
		copy = { name, json };
		return true;
	};
	try {
		await dev.step("dismiss and copy a failed save", async () => {
			const alert = find("#save-alert");
			for (const text of ["First draft", revision]) {
				key(edit(page, text), "Enter", shortcut);
				await wait(() => app.failedSave && !alert.hidden, "failed save warning after " + text);
				check(find("#save-alert span").textContent.includes(reason), "Save warning lost the reason");
				check(await read() === before, "Failed write damaged the previous note");
				if (text !== revision) {
					find("#save-dismiss").click();
					check(alert.hidden && app.saved < app.edit && find(".note-text").textContent === text, "Dismiss discarded the draft");
				}
			}
			await shot("canvas-compact-save");
			buttons(alert, "button", 3);
			buttons(find(".scratch-tools"), "button", 7);
			const box = inside(frame.doc.body, alert);
			check(box.top >= find(".scratch-tools").getBoundingClientRect().bottom, "Warning covered Canvas tools");
			check(alert.scrollWidth <= alert.clientWidth, "Recovery actions require sideways scrolling");
			find("#save-copy").click();
			await wait(() => copy, "recovery file at picker boundary");
			const cards = JSON.parse(copy.json).desk.canvas.cards;
			check(copy.name === "citation-graph-recovery.json" && cards.at(-1).text === revision, "Recovery copy lost the latest edit");
			check(!alert.hidden && await read() === before, "Save a Copy changed the original");
			return { width: box.width, height: box.height, cards: cards.length };
		});
	}
	finally {
		host.exportText = exportText;
		boards.writeState = write;
	}
	await dev.step("retry from a narrow canvas", async () => {
		find("#save-retry").click();
		await wait(() => app.edit === app.saved && !app.failedSave, "retry after freeing space");
		check(await read() === revision && find("#save-alert").hidden, "Retry lost the last edit or warning stayed visible");
		await page.settle();
		buttons(find(".scratch-tools"), "button", 7);
	});
	await dev.step("recover a draft after closing the panel", () =>
		recoverClosedDraft(dev, page, { fullDisk, reason, revision, read }));
}

async function recoverClosedDraft(dev, page, { fullDisk, reason, revision, read }) {
	const { board, wait } = page;
	const boards = dev.plugin.boards;
	const file = boards.boardFile(board);
	const write = boards.writeState;
	// Close with the cursor still in the note. Decline the separate copy
	// at the prompt boundary and recover from the new page instead.
	const draft = "Keep this last change";
	const offer = dev.plugin.offerRecovery;
	let offered;
	try {
		boards.writeState = fullDisk;
		dev.plugin.offerRecovery = async (json, error) => { offered = { json, error }; };
		edit(page, draft);
		page.panel.close();
		await wait(() => offered, "recovery offer after closing");
		check(offered.error.message === reason && JSON.parse(offered.json).desk.canvas.cards.at(-1).text === draft,
			"Close missed the unsaved note or the disk error");
	}
	finally {
		dev.plugin.offerRecovery = offer;
		boards.writeState = write;
	}
	page.panel.open();
	const reopened = await dev.paneCanvas(page.panel, board);
	const alert = reopened.frame.doc.querySelector("#save-alert");
	await wait(() => reopened.app.failedSave && !alert.hidden, "recovery warning on reopening");
	check(alert.textContent.includes("edits are in memory") && reopened.frame.doc.querySelector(".note-text").textContent === draft,
		"Missing recovery message or draft");
	check(await read() === revision, "Failed close replaced the previous note");
	buttons(alert, "button", 3);
	alert.querySelector("#save-retry").click();
	await wait(() => alert.hidden && !reopened.app.failedSave, "retried draft");
	check(await read() === draft && !boards._recoveries.has(file), "Retry left a stale draft or saved the wrong note");
	return { recovered: draft };
}

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected lookup"); };
	try {
		Services.prefs.setBoolPref("focusmanager.testmode", true);
		Zotero.Prefs.set("recursiveCollections", true);
		const page = await openBoard(dev);
		await paperActions(dev, page);
		await dev.step("format notes at the edges", () => noteActions(page));
		await saveActions(dev, page);
		page.panel.close();
		check(requests === 0, "Unexpected provider requests");
	}
	finally {
		resolver.getJSON = original;
		Services.prefs.clearUserPref("focusmanager.testmode");
		Zotero.Prefs.clear("recursiveCollections");
	}
}
