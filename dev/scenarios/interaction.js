/* global CitationGraph, IOUtils, PathUtils, Zotero */
/* exported scenario */
// Real key events, native reader and item pane. Clearing data is confined to the test profile.
async function scenario(dev) {
	const { plugin, win } = dev;
	const { items, collection } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	await dev.resize(1440, 900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.view && dev.tab());
	const app = tab.page.CitationGraphPage.app;
	const entry = plugin._tabs.get(id);
	const saved = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");

	const driver = (page) => {
		const select = item => dev.call(page.tab, "select", [String(item.id)]);
		const press = (key, options = {}) => page.tab.doc.activeElement.dispatchEvent(new page.tab.win.KeyboardEvent("keydown", {
			bubbles: true, cancelable: true, key, ...options
		}));
		const command = (...args) => dev.call(page.tab, "command", ...args);

		// Opening the destination repeatedly can block file replacement on Windows.
		// Wait for the normal autosave acknowledgement, then check the file itself.
		const readSaved = async label => {
			const { app, tab, saved } = page;
			const edit = app.edit;
			await dev.until(() => app.saved >= edit || app.failedSave, 15000, "autosave of " + label);
			if (app.failedSave) throw Error(label + ": " + tab.doc.querySelector("#save-alert span").textContent);
			return IOUtils.readJSON(saved);
		};

		const resizeAndCheckPane = async (width, height) => {
			await dev.resize(width, height);
			// Native resize events and splitter layout can follow the width change.
			await dev.until(() => page.entry.pane.collapsed === (win.innerWidth < 1100),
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
				const target = page.tab.doc.activeElement;
				throw Error(`${error.message} (focus ${target?.id || target?.tagName}, popup events ${events.join(", ") || "none"})`);
			}
			finally {
				for (const type of types) win.document.removeEventListener(type, observe, true);
			}
		};
		return { select, press, command, readSaved, resizeAndCheckPane, checkMenu };
	};
	const { select, press, command, readSaved, resizeAndCheckPane, checkMenu } = driver({ tab, app, entry, saved });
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
	await dev.step("resize while editing", async () => {
		const page = tab;
		const row = page.doc.querySelector("#papers .paper");
		const rect = row.getBoundingClientRect();
		await checkMenu(() => row.dispatchEvent(new page.win.PointerEvent("contextmenu", {
			bubbles: true, cancelable: true, button: 2, pointerType: "mouse",
			clientX: rect.left + 5, clientY: rect.top + 5
		})));
		dev.call(page, "select", []);
		const [first, second] = items;
		app.addLink(first.id, second.id, "Compare 研究 العربية");
		const widths = [];
		for (const width of [690, 900, 1099, 1100, 1101, 1440]) {
			await resizeAndCheckPane(width, 850);
			widths.push(win.innerWidth);
			if (app.manualLink(first.id, second.id)?.label !== "Compare 研究 العربية") throw Error("Manual link lost on resize");
		}
		app.removeLink(first.id, second.id);
		return widths;
	});
	await dev.step("open PDF and return", async () => {
		await command("view", "timeline");
		const pdf = items.find(item => app.byID.get(String(item.id)).pdf);
		select(pdf);
		const tabs = win.Zotero_Tabs.numTabs;
		await command("open", String(pdf.id));
		const attachmentID = Number(app.byID.get(String(pdf.id)).pdf.id);
		const readerID = await dev.until(() => {
			const current = win.Zotero_Tabs.selectedID;
			return Zotero.Reader.getByTabID(current)?.itemID === attachmentID && current;
		}, 10000, "the selected paper's PDF");
		// The native tab is registered before the PDF has finished loading.
		const reader = Zotero.Reader.getByTabID(readerID);
		try {
			const view = await dev.until(() => reader._internalReader?._primaryView, 10000, "PDF view");
			const loaded = await Promise.race([view.initializedPromise.then(() => true), dev.wait(15000)]);
			if (!loaded || win.Zotero_Tabs.numTabs !== tabs + 1) throw Error("PDF tab did not finish opening");
			await resizeAndCheckPane(900, 800);
		}
		finally {
			await dev.closeReaderTab(reader);
		}
		await dev.until(() => win.Zotero_Tabs.selectedID === id && win.Zotero_Tabs.numTabs === tabs &&
			!entry.details.skipRender, 10000, "active graph tab");
		if (!app.selected.has(String(pdf.id))) throw Error("Paper changed on return");
		await dev.until(() => !Zotero.Reader.getByTabID(readerID), 10000, "closed reader");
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
