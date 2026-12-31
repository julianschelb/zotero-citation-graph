/* Narrow controls, keyboard access and source notes on two disposable canvases.
 * The first is embedded next to the library. The second opens in its own tab. */
/* global Services, Zotero, IOUtils */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

function press(element, key, options = {}) {
	const win = element.ownerDocument.defaultView;
	element.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
}

function checkTools(container, controls) {
	const bounds = container.getBoundingClientRect();
	const measured = [];
	for (const control of controls) {
		const box = control.getBoundingClientRect();
		check(box.width && box.height && control.title, "Missing control or tooltip for " + control.outerHTML.slice(0, 120));
		check(box.left >= bounds.left - 1 && box.right <= bounds.right + 1 &&
			box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1, "Clipped " + control.title);
		for (const other of measured) {
			const width = Math.min(box.right, other.right) - Math.max(box.left, other.left);
			const height = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
			check(width <= 1 || height <= 1, "Overlapping controls at " + control.title);
		}
		measured.push(box);
	}
	return measured.length;
}

// Wait for the native parent popup, including when the item belongs to a submenu.
async function choose(dev, trigger, label) {
	const { win } = dev;
	let popup;
	const shown = event => {
		const choice = event.target.querySelector('menuitem[label="' + label + '"]');
		if (!choice) return;
		popup = event.target;
		choice.dispatchEvent(new win.Event("command"));
	};
	win.document.addEventListener("popupshown", shown, true);
	try {
		trigger();
		await dev.until(() => popup, 5000, label);
		if (popup.isConnected) popup.hidePopup();
		await dev.until(() => !popup.isConnected, 3000, "dismissed " + label);
	}
	finally {
		win.document.removeEventListener("popupshown", shown, true);
	}
}

async function checkList(dev, view, collection) {
	const { plugin, win } = dev;
	const { libraryID } = collection;
	const list = plugin._canvasLists.get(view);
	const panel = plugin._libraryPanes.get(view);
	const rows = () => [...list.root.querySelectorAll(".cg-canvases-row")];
	const wait = (test, label) => dev.until(test, 8000, label);

	await dev.step("focus after deleting a canvas", async () => {
		const first = await plugin.boards.create(libraryID, "First");
		const last = await plugin.boards.create(libraryID, "Last");
		await wait(() => rows().length === 2, "two boards");
		rows()[0].focus();
		press(rows()[0], "End");
		check(win.document.activeElement === rows()[1], "End did not reach the second board");
		// Stop at the rename prompt boundary. Both routes must name the same
		// board, and backing out must keep the original row.
		const rename = plugin.renameBoard;
		const targets = [];
		plugin.renameBoard = async ({ board }) => {
			targets.push(board.id);
			return false;
		};
		try {
			press(rows()[1], "F2");
			await wait(() => targets.length === 1, "rename with F2");
			await choose(dev, () => dev.mouse(rows()[1], "contextmenu", { button: 2 }), "Rename Canvas…");
			await wait(() => targets.length === 2, "rename from the context menu");
			check(targets.every(id => id === last.id) && rows()[1].title === last.name, "Wrong canvas or cancelled name changed");
		}
		finally {
			plugin.renameBoard = rename;
		}
		rows()[1].focus();
		// A second view can delete the focused row without moving focus first.
		await plugin.boards.remove(libraryID, last.id);
		await wait(() => rows().length === 1, "remaining row");
		const [remaining] = rows();
		check(remaining.dataset.board === first.id && remaining.tabIndex === 0 &&
			win.document.activeElement === remaining, "Deleting the focused board lost the only tab stop");
		await plugin.boards.remove(libraryID, first.id);
		await wait(() => !rows().length, "empty list");
		check(win.document.activeElement === list.toggle && list.toggle.title, "Focus did not return to Canvases");
	});

	await dev.step("long board names in both layouts", async () => {
		const name = "比較 دراسة · " + "Reference collection ".repeat(4).trim();
		const board = await plugin.boards.create(libraryID, name);
		const row = await wait(() => rows().find(item => item.dataset.board === board.id), "long board title");
		check(row.title === name && row.tabIndex === 0, "The board row lost its name or tab stop");
		row.focus();
		press(row, "Enter");
		await wait(() => panel.canvas?.activeView && panel.canvas.board.id === board.id, "open a canvas by keyboard");
		const widths = [];
		for (const layout of ["beside", "below"]) {
			panel.layout[layout].click();
			await wait(() => panel.layout.effectiveLayout === layout, "canvas " + layout);
			const { doc, win: frame } = dev.frame(panel.canvas.iframe);
			await new Promise(resolve => frame.requestAnimationFrame(() => frame.requestAnimationFrame(resolve)));
			const button = doc.querySelector("#tb-board");
			const label = button.querySelector(".board-name");
			check(button.title.includes(name) && button.getAttribute("aria-label").includes(name), "Incomplete board title");
			check(label.textContent === name && frame.getComputedStyle(label).textOverflow === "ellipsis", "Missing name or ellipsis");
			const controls = checkTools(doc.querySelector(".scratch"), doc.querySelectorAll(".scratch-tools [data-tool]"));
			check(controls === 7, "Missing Canvas tools");
			widths.push({ layout, width: frame.innerWidth, controls, clippedName: label.scrollWidth > label.clientWidth });
		}
		return widths;
	});

	await dev.step("blank canvas tools", async () => {
		view.itemsView.selection.clearSelection();
		await wait(() => !view.itemsView.getSelectedItems().length, "clear Zotero selection");
		const { doc } = dev.frame(panel.canvas.iframe);
		const tool = id => doc.querySelector('[data-tool="' + id + '"]');
		for (const id of ["page", "remove", "undo", "redo"]) check(tool(id).disabled, "Unexpectedly available " + id);
		check(!doc.querySelector(".scratch-hint").hidden, "No hint on a blank board");
		tool("paper").click();
		const feedback = doc.querySelector(".scratch-feedback");
		await wait(() => feedback.textContent.includes("Select a paper"), "explanation for an empty selection");
		check(feedback.title === feedback.textContent && !doc.querySelector(".scratch-card"), "Misleading Add Paper result");
		return feedback.title;
	});
	panel.close();
}

async function checkCards(dev, items) {
	const tab = await dev.openCanvas(items, "Reading comparisons");
	const { app, doc } = tab;
	const canvas = () => app.view.canvas;
	const tool = id => doc.querySelector('[data-tool="' + id + '"]');
	const wait = (test, label) => dev.until(test, 8000, label);
	const saved = async () => {
		const edit = app.edit;
		await wait(() => app.saved >= edit || app.failedSave, "saved comparison board");
		check(!app.failedSave, "Canvas reported a save failure");
		const data = await IOUtils.readJSON(dev.plugin.boards.boardFile(tab.board));
		return data.desk.canvas;
	};

	await dev.step("keyboard connection without a caption", async () => {
		dev.call(tab, "select", []);
		check(tool("paper").disabled && tool("undo").disabled && tool("redo").disabled, "Empty tab has an active selection or history");
		for (const paper of items) {
			dev.call(tab, "select", [String(paper.id)]);
			tool("paper").click();
			await wait(() => canvas().cards.some(card => card.key === paper.key), "paper card");
		}
		canvas().fit(false);
		const handles = doc.querySelectorAll(".port");
		check(handles.length === 2, "Expected two connect handles");
		handles[0].click();
		handles[1].click();
		const link = doc.querySelector("path[data-connection]");
		const label = link.getAttribute("aria-label");
		check(link.tabIndex === 0 && link.querySelector("title").textContent === label, "Connection has no accessible title");
		for (const item of items) check(label.includes(app.byID.get(String(item.id)).label), "Endpoint missing from " + label);
		for (const key of ["Enter", " "]) {
			canvas().pick(null);
			link.focus();
			check(doc.activeElement === link && link.getAttribute("aria-pressed") === "false", "Connection cannot take focus");
			press(link, key);
			check(link.getAttribute("aria-pressed") === "true" && canvas().selection === canvas().links[0].id, "Key did not select the connection");
		}
		tool("remove").click();
		check(!canvas().links.length && canvas().cards.length === 2, "Remove affected the wrong object");
		tool("undo").click();
		check((await saved()).links.length === 1, "Undo lost the connection");
		return label;
	});

	await dev.step("note formatting and clearing", async () => {
		tool("note").click();
		const field = doc.querySelector(".note-text[contenteditable=true]");
		const card = canvas().cards.at(-1);
		const text = "Compare the two readings";
		field.textContent = text;
		field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		doc.getSelection().selectAllChildren(field);
		const format = id => doc.querySelector('[data-format="' + id + '"]');
		const controls = checkTools(canvas().root, doc.querySelectorAll(".note-tools button"));
		check(controls === 5, "Formatting command missing");
		format("underline").click();
		format("strikeThrough").click();
		await wait(() => card.marks?.[0]?.style === "su", "underline and strikethrough");
		press(field, "Enter", { ctrlKey: true });
		check((await saved()).cards.at(-1).marks[0].style === "su", "Missing saved styles");
		await choose(dev, () => field.parentElement.querySelector(".note-menu").click(), "Large");
		await wait(() => field.parentElement.dataset.size === "large", "large text");
		press(field, "F2");
		format("removeFormat").click();
		await wait(() => !card.marks, "clear inline formatting");
		press(field, "Enter", { ctrlKey: true });
		const restored = (await saved()).cards.at(-1);
		check(restored.text === text && restored.size === "large" && !restored.marks, "Clearing marks changed the note");
		return { controls, size: restored.size };
	});

	await dev.step("deleted Zotero note", async () => {
		const paper = items[0];
		const id = String(paper.id);
		const source = new Zotero.Item("note");
		source.libraryID = paper.libraryID;
		source.parentID = paper.id;
		source.setNote("<p>Check this definition</p>");
		await source.saveTx();
		await wait(() => app.byID.get(id)?.notes === 1, "source note in the library");
		dev.call(tab, "select", [id]);
		await choose(dev, () => {
			app.navigation.menu(null, "choose-note", dev.into(tab, { left: 20, top: 100 }));
		}, "Check this definition");
		const button = () => doc.querySelector(".note-open");
		await wait(() => button() && !button().disabled, "attached note preview");
		check(button().title.includes("Check this definition"), "Missing source title");
		const key = source.key;
		await saved();
		source.deleted = true;
		await source.saveTx();
		await wait(() => button()?.disabled && button().title === "Note unavailable", "deleted note feedback");
		const preview = button().closest(".scratch-note").querySelector(".note-text");
		check(preview.textContent === "Note unavailable" && !preview.isContentEditable, "Stale or editable note preview");
		const board = await saved();
		check(board.cards.some(card => card.zoteroKey === key) && !JSON.stringify(board).includes("Check this definition"),
			"Deleted note was copied or the source link was discarded");
		return preview.textContent;
	});
}

async function scenario(dev) {
	const { win, plugin } = dev;
	const resolver = plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected lookup"); };
	try {
		Services.prefs.setBoolPref("focusmanager.testmode", true);
		if (Services.focus.activeWindow !== win) win.focus();
		const { items, collection } = await dev.seed({ limit: 8 });
		await dev.resize(1780, 940);
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.selectCollection(collection);
		await checkList(dev, win.ZoteroPane.libraryView || win.ZoteroPane, collection);
		await checkCards(dev, items.slice(0, 2));
		check(requests === 0, "Unexpected provider requests");
	}
	finally {
		resolver.getJSON = original;
		Services.prefs.clearUserPref("focusmanager.testmode");
		Zotero.Prefs.clear("recursiveCollections");
	}
}
