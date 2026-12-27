/* global CitationGraph, IOUtils, PathUtils, Zotero */
/* exported scenario */
// Real key events, native reader and item pane. Clearing data is confined to the test profile.
async function scenario(dev) {
	const { plugin, win } = dev;
	const { items, collection } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	await dev.resize(1440, 900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage.app.view && dev.tab());
	const app = tab.page.CitationGraphPage.app;
	const entry = plugin._tabs.get(id);
	const select = item => dev.call(tab, "select", [String(item.id)]);
	const press = (key, options = {}) => tab.doc.activeElement.dispatchEvent(new tab.win.KeyboardEvent("keydown", {
		bubbles: true, cancelable: true, key, ...options
	}));
	const saved = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
	const command = (...args) => dev.call(tab, "command", ...args);

	// Opening the destination repeatedly can block file replacement on Windows.
	// Wait for the normal autosave acknowledgement, then check the file itself.
	const readSaved = async label => {
		const edit = app.edit;
		await dev.until(() => app.saved >= edit || app.failedSave, 15000, "autosave of " + label);
		if (app.failedSave) throw Error(label + ": " + tab.doc.querySelector("#save-alert span").textContent);
		return IOUtils.readJSON(saved);
	};

	const resizeAndCheckPane = async (width, height) => {
		await dev.resize(width, height);
		// Native resize events and splitter layout can follow the width change.
		await dev.until(() => entry.pane.collapsed === (win.innerWidth < 1100),
			6000, "sidebar layout at " + win.innerWidth + "px");
	};

	// Record short-lived native popups too. A handled key alone doesn't prove
	// that the user saw the menu.
	const checkMenu = async (open, choice = null) => {
		let popup;
		const events = [];
		const types = ["popupshowing", "popupshown", "popuphidden"];
		const observe = event => {
			const item = event.target.querySelector(`menuitem[label="${choice || "Select Connected Items"}"]`);
			if (!item) return;
			events.push(event.type);
			if (event.type === "popupshown") {
				popup = event.target;
				if (choice) item.dispatchEvent(new win.Event("command"));
			}
		};
		for (const type of types) win.document.addEventListener(type, observe, true);
		try {
			if (open()) throw Error("Menu event went unhandled");
			await dev.until(() => popup, 5000, choice || "native paper menu");
			if (popup.isConnected) popup.hidePopup();
			await dev.until(() => !popup.isConnected, 3000, "dismissed paper menu");
		}
		catch (error) {
			const target = tab.doc.activeElement;
			throw Error(`${error.message} (focus ${target?.id || target?.tagName}, popup events ${events.join(", ") || "none"})`);
		}
		finally {
			for (const type of types) win.document.removeEventListener(type, observe, true);
		}
	};
	await dev.step("keyboard filter and selection", async () => {
		await dev.resize(690, 790);
		press("f", { ctrlKey: true });
		if (tab.doc.activeElement.id !== "search") throw Error("No search focus");
		await dev.type(tab, "#search", "Neubig");
		if (app.matchCount !== 3) throw Error("Expected three papers");
		press("ArrowDown");
		const first = tab.doc.activeElement.dataset.item;
		if (!first || !app.selected.has(first)) throw Error("Incorrect filter focus");
		await checkMenu(() => press("m"));
		await dev.shot("keyboard");

		const paper = app.byID.get(first);
		const list = () => [...tab.doc.querySelectorAll("#papers .paper")].map(row => row.dataset.item).join(",");
		const order = list();
		const selected = () => tab.doc.querySelector('#papers .paper[aria-selected="true"]');
		const author = selected().querySelector(".sub").textContent;
		if (selected().querySelector(".primary").textContent !== paper.title ||
			!author.includes(paper.first_author) || !author.includes(paper.year)) throw Error("Expected title above author and year");
		const display = tab.doc.getElementById("item-display");
		if (!display.getBoundingClientRect().width) throw Error("Missing item display menu");
		await checkMenu(() => display.click(), "Author First");
		await dev.until(() => selected()?.querySelector(".primary")?.textContent === author, 3000, "author above title");
		if (selected().querySelector(".sub").textContent !== paper.title || selected().dataset.item !== first ||
			tab.doc.getElementById("search").value !== "Neubig" || list() !== order) throw Error("Display changed the filtered list");
		const stored = await readSaved("item display");
		if (stored.sidebar.itemDisplay !== "authorFirst") throw Error("Item display missing from saved view");
		await command("item-display", "titleFirst");
		await dev.type(tab, "#search", "");
		await command("sort", "oldest");
		await dev.wait(150);
		const rows = tab.doc.getElementById("papers");
		if (rows.parentElement.scrollTop || !rows.firstElementChild.textContent.includes("1955")) throw Error("Sort hid the first result");
		if (!app.selected.has(first)) throw Error("Sort changed selection");
	});
	const checkDeskIcon = async (label, paper) => {
		await dev.until(() => {
			const icon = label.querySelector("img.ti");
			return icon?.naturalWidth && icon.dataset.type === paper.type && icon.getBoundingClientRect().width > 0;
		}, 3000, `Visible ${paper.type} icon on the Desk`);
	};
	const checkCardDetails = async () => {
		const button = tab.doc.getElementById("tb-card-details");
		if (!button?.getBoundingClientRect().width || button.getAttribute("aria-label") !== "Card Details") {
			throw Error("Missing Card Details menu");
		}
		const paper = app.nodes.find(n => n.pdf && n.venue && n.cited && n.first_author);
		const card = tab.doc.querySelector(`.card[data-item="${paper.id}"]`);
		const pos = () => app.state.desk.cards[paper.key];
		const { x, y } = pos();
		const sidebar = JSON.stringify(app.state.sidebar);
		app.view.viewport.centre(x + 80, y + 100, { minZoom: 1 });
		await dev.until(() => card.querySelector(".sheet img") && pos().n, 15000, "PDF on the Desk");
		await checkDeskIcon(card.querySelector(".cap .who"), paper);
		if (tab.doc.querySelector(".card .bar") || !card.querySelector(".lbl").textContent.includes(paper.first_author)) {
			throw Error("Unexpected preview strip or default caption");
		}
		if (pos().n > 1) {
			card.querySelector(".next").click();
			await dev.until(() => card.querySelector(".sheet").dataset.page === "2", 15000, "second PDF page");
		}
		const page = pos().page;
		await checkMenu(() => button.click(), "Show Publication");
		await dev.until(() => card.querySelector(".cap .venue")?.textContent.includes(paper.venue), 3000, "publication below PDF");
		await command("card-detail", "titleFirst");
		await command("card-detail", "showCitations");
		if (card.querySelector(".cap .lbl").textContent !== paper.title ||
			!card.querySelector(".cap .stats")?.textContent.includes(paper.cited.toLocaleString())) throw Error("Missing title or citations");
		await command("card-detail", "showReferences");
		await command("card-detail", "showNotes");
		const stats = card.querySelector(".cap .stats");
		if (!stats.textContent.includes(paper.refs.toLocaleString() + " ref") ||
			!stats.textContent.includes(paper.notes + " note")) throw Error("Missing references or Zotero notes");
		if (card.offsetHeight > 268 || stats.scrollWidth > stats.clientWidth) throw Error("Caption no longer fits the card");
		await checkDeskIcon(card.querySelector(".cap .who"), paper);
		if (pos().page !== page || pos().x !== x || pos().y !== y) throw Error("Card details changed page or position");
		if (JSON.stringify(app.state.sidebar) !== sidebar) throw Error("Card details changed Items preferences");
		const stored = await readSaved("card details");
		const fields = stored.cardDetails;
		if (fields?.order !== "titleFirst" || !fields.showVenue || !fields.showCitations || !fields.showNotes || !fields.showReferences) {
			throw Error("Card details missing from saved view");
		}
		const restored = app.restoreState(dev.into(tab, stored)).cardDetails;
		if (restored.order !== "titleFirst" || !restored.showVenue || !restored.showCitations) throw Error("Card details lost on restore");
		await command("card-detail", "authorFirst");
		for (const field of ["showVenue", "showCitations", "showReferences", "showNotes"]) {
			await command("card-detail", field);
		}
		app.view.fit(false);
	};
	const checkPaperNotes = async () => {
		const paper = items[0];
		const addNote = async html => {
			const note = new Zotero.Item("note");
			note.libraryID = paper.libraryID;
			note.parentID = paper.id;
			note.setNote(html);
			await note.saveTx();
			return note;
		};
		await addNote("<p>Keep this note in Zotero</p>");
		const source = await addNote("<p>Compare examples</p><p><strong>A &amp; B</strong><br>Literal &lt;img&gt;</p>");
		const paperID = String(paper.id);
		await dev.until(() => app.byID.get(paperID)?.notes === 2, 8000, "new Zotero notes in the graph");
		const { notes } = await tab.iframe._cgHost.navigation(paperID, "notes");
		const target = notes.find(n => n.key === source.key);
		if (!target || target.id !== String(source.id)) throw Error("Missing Zotero note in the picker");
		const pins = () => app.state.desk.notes.filter(n => n.zoteroKey);
		const choose = async () => {
			select(paper);
			const button = tab.doc.getElementById("tb-choose-note");
			if (!button?.getBoundingClientRect().width) throw Error("Missing Zotero note picker");
			await checkMenu(() => button.click(), target.title.replace(/\s+/g, " ").trim());
		};
		if (pins().length) throw Error("Paper notes appeared without a selection");
		await choose();
		const pin = await dev.until(() => pins().find(n => n.zoteroKey === source.key), 4000, "chosen note on Desk");
		const card = () => tab.doc.querySelector(`.note[data-id="${pin.id}"]`);
		const preview = await dev.until(() => {
			const body = card()?.querySelector(".note-text");
			return body?.textContent.includes("Literal") && body;
		}, 4000, "Zotero note preview");
		if (!/A & B\s*\n\s*Literal <img>/.test(preview.textContent) || preview.querySelector("img, strong") ||
			preview.isContentEditable || !card().querySelector(".note-open")) throw Error("Expected read-only, multiline plain text");
		if (pins().length !== 1 || pin.paperKeys?.[0] !== paper.key || app.view.selectedNoteID() !== pin.id) {
			throw Error("Wrong paper note placed or selected");
		}
		await checkDeskIcon(card().querySelector(".note-paper"), app.byID.get(paperID));
		const stored = (await readSaved("Zotero note link")).desk.notes.find(n => n.id === pin.id);
		if (stored?.zoteroKey !== source.key || JSON.stringify(stored).includes("Literal")) throw Error("Expected only a link to the note");
		await choose();
		await dev.until(() => app.view.selectedNoteID() === pin.id, 4000, "existing note revealed");
		if (pins().length !== 1) throw Error("Duplicate Zotero note on Desk");
		source.setNote("<p>Updated in Zotero</p><p>" + "Long paragraph. ".repeat(30) + "</p>");
		await source.saveTx();
		const original = source.getNote();
		await dev.until(() => card()?.querySelector(".note-text").textContent.startsWith("Updated in Zotero"),
			8000, "pinned note follows Zotero edits");
		const more = card().querySelector(".note-expand");
		if (!more.getBoundingClientRect().width) throw Error("Long note needs a Show more button");
		more.click();
		if (more.getAttribute("aria-expanded") !== "true") throw Error("Cannot expand pinned note");
		more.click();
		await command("view", "graph");
		await command("view", "desk");
		await dev.until(() => card()?.querySelector(".note-text").textContent.startsWith("Updated in Zotero"),
			4000, "Zotero note on Desk after returning");
		app.view.goToNote(pin.id);
		press("Delete");
		if (pins().length || card() || source.deleted || !paper.getNotes().includes(source.id) || source.getNote() !== original) {
			throw Error("Removing a note should only remove its Desk preview");
		}
	};
	await dev.step("resize while editing", async () => {
		await command("view", "desk");
		await checkCardDetails();
		await checkPaperNotes();
		const row = tab.doc.querySelector("#papers .paper");
		const rect = row.getBoundingClientRect();
		await checkMenu(() => row.dispatchEvent(new tab.win.PointerEvent("contextmenu", {
			bubbles: true, cancelable: true, button: 2, pointerType: "mouse",
			clientX: rect.left + 5, clientY: rect.top + 5
		})));
		dev.call(tab, "select", []);
		await command("desk", "note");
		const field = tab.doc.querySelector('[contenteditable="true"]');
		const text = "Private note Ѧ العربية";
		field.textContent = text;
		field.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		const widths = [];
		for (const width of [690, 900, 1099, 1100, 1101, 1440]) {
			await resizeAndCheckPane(width, 850);
			widths.push(win.innerWidth);
			if (app.state.desk.notes.at(-1)?.text !== text) throw Error("Note lost on resize");
		}
		const before = await readSaved("note after resize");
		if (before.desk.notes.at(-1)?.text !== text) throw Error("Saved note lost text after resize");
		const note = app.state.desk.notes.at(-1);
		const selection = tab.doc.getSelection();
		selection.setBaseAndExtent(field.firstChild, 0, field.firstChild, 7);
		const tools = tab.doc.querySelector(".note-tools");
		if (!tools?.getBoundingClientRect().width) throw Error("No note formatting toolbar");
		tools.querySelector('[data-format="bold"]').click();
		tools.querySelector('[data-format="italic"]').click();
		await dev.until(() => note.marks?.[0]?.style === "bi", 3000, "selected text styles");
		app.view.finishNote();
		if (note.text !== text || note.marks[0].end !== 7 || tab.doc.querySelector(".note-tools")) throw Error("Note edit changed text");
		app.view.renderNotes();
		const editor = () => tab.doc.querySelector(`.note[data-id="${note.id}"] .note-text`);
		if (editor().querySelector("b i")?.textContent !== "Private") throw Error("Missing styled text after redraw");
		await checkMenu(() => editor().parentElement.querySelector(".note-menu").click(), "Green");
		await dev.until(() => note.colour === "sage", 3000, "new note colour");
		const stored = (await readSaved("note formatting")).desk.notes.find(n => n.id === note.id);
		if (stored?.marks?.[0]?.style !== "bi" || stored.colour !== "sage" || stored.text !== text) {
			throw Error("Saved note lost its text, colour or formatting");
		}
		editor().dispatchEvent(new tab.win.MouseEvent("dblclick", { bubbles: true }));
		const key = (name, options) => editor().dispatchEvent(new tab.win.KeyboardEvent("keydown", {
			key: name, bubbles: true, cancelable: true, ...options
		}));
		const style = () => note.marks?.[0]?.style;
		key("u", { ctrlKey: true });
		await dev.until(() => style()?.includes("u"), 2000, "underline shortcut");
		key("X", { ctrlKey: true, shiftKey: true });
		await dev.until(() => style()?.includes("s"), 2000, "strikethrough shortcut");
		tab.doc.querySelector('[data-format="removeFormat"]').click();
		await dev.until(() => !note.marks, 2000, "clear formatting");
		key("Escape");
		if (note.text !== text || style() !== "bi") throw Error("Escape lost the original note or formatting");
		app.view.undo();
		const previous = app.state.desk.notes.at(-1);
		if (previous.colour === "sage" || previous.marks?.[0]?.style !== "bi") throw Error("Undo changed note text styles");
		return widths;
	});
	await dev.step("open PDF and return", async () => {
		await command("view", "timeline");
		const pdf = items.find(item => app.byID.get(String(item.id)).pdf);
		select(pdf);
		await command("open", String(pdf.id));
		const attachmentID = Number(app.byID.get(String(pdf.id)).pdf.id);
		const readerID = await dev.until(() => {
			const current = win.Zotero_Tabs.selectedID;
			return Zotero.Reader.getByTabID(current)?.itemID === attachmentID && current;
		}, 10000, "the selected paper's PDF");
		// The native tab is registered before the PDF has finished loading.
		const reader = Zotero.Reader.getByTabID(readerID);
		const view = await dev.until(() => reader._internalReader?._primaryView, 10000, "PDF view");
		const loaded = await Promise.race([view.initializedPromise.then(() => true), dev.wait(15000)]);
		if (!loaded) throw Error("PDF initialization timed out");
		await resizeAndCheckPane(900, 800);
		win.Zotero_Tabs.select(id);
		await dev.until(() => win.Zotero_Tabs.selectedID === id && !entry.details.skipRender, 6000, "active graph tab");
		if (!app.selected.has(String(pdf.id))) throw Error("Paper changed on return");
		win.Zotero_Tabs.close(readerID);
		await dev.until(() => win.Zotero_Tabs.selectedID === id && !Zotero.Reader.getByTabID(readerID), 6000, "closed reader");
		await resizeAndCheckPane(1440, 900);
	});
	await dev.step("cache clear synchronizes pane and graph", async () => {
		await command("view", "graph");
		const paper = items.find(item => item.getField("title").startsWith("GECToR"));
		// Zotero only renders visible sections. A desktop may constrain the
		// requested window width, and the reader can leave another section in view.
		if (entry.pane.collapsed) plugin.togglePane(entry);
		select(paper);
		await dev.until(() => entry.details.item?.id === paper.id, 6000, "selected paper in item details");
		await dev.until(() => entry.details.getBoundingClientRect().width, 6000, "visible item details");
		await dev.until(() => entry.details.pinnedPane === plugin._paneID, 6000, "Citations pinned");
		await entry.details.scrollToPane(plugin._paneID, "instant");
		const section = () => entry.details.querySelector(".citation-graph-section");
		const rows = () => section()?.querySelectorAll(".row[data-item]") || [];
		await dev.until(() => section()?._cgItemID === paper.id && section().getBoundingClientRect().width,
			6000, "visible Citations for the selected paper");
		await dev.until(() => rows().length === 9, 8000, "nine citations");
		const old = rows()[0].querySelector(".box");
		await plugin.resolver().clear();
		plugin.refreshViews();
		await dev.until(() => !app.links.citation.length && section()?._cgItemID === paper.id &&
			section().querySelector(".cg-note") && rows().length === 0, 6000, "fresh pane");
		dev.mouse(old);
		await dev.wait(300);
		if (!app.selected.has(String(paper.id))) throw Error("Stale row selected another paper");
		const menu = await tab.iframe._cgHost.navigation(String(paper.id));
		if (menu.cites.length || menu.citedBy.length) throw Error("Stale navigation");
	});
	await dev.step("save final wheel camera immediately", async () => {
		await command("layout", "wheel");
		await dev.wait(1100);
		const viewport = app.view.viewport;
		viewport.moved = true;
		viewport.set(dev.into(tab, { ...viewport.t, x: 123 }));
		win.Zotero_Tabs.close(id);
		await dev.until(async () => (await IOUtils.readJSON(saved)).graph.transforms.wheel[0] === 123, 3500, "camera");
	});
}
