/* global CitationGraph, IOUtils, PathUtils */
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

	// Record short-lived native popups too. A handled key alone doesn't prove
	// that the user saw the menu.
	const checkMenu = async open => {
		let popup;
		const events = [];
		const types = ["popupshowing", "popupshown", "popuphidden"];
		const observe = event => {
			if (!event.target.querySelector('menuitem[label="Select Connected Items"]')) return;
			events.push(event.type);
			if (event.type === "popupshown") popup = event.target;
		};
		for (const type of types) win.document.addEventListener(type, observe, true);
		try {
			if (open()) throw Error("Paper menu event went unhandled");
			await dev.until(() => popup, 5000, "native paper menu");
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
		await dev.type(tab, "#search", "");
		await command("sort", "oldest");
		await dev.wait(150);
		const rows = tab.doc.getElementById("papers");
		if (rows.parentElement.scrollTop || !rows.firstElementChild.textContent.includes("1955")) throw Error("Sort hid the first result");
		if (!app.selected.has(first)) throw Error("Sort changed selection");
	});
	await dev.step("resize while editing", async () => {
		await command("view", "desk");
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
			await dev.resize(width, 850);
			widths.push(win.innerWidth);
			if (entry.pane.collapsed !== (win.innerWidth < 1100)) throw Error("Pane at " + win.innerWidth);
			if (app.state.desk.notes.at(-1)?.text !== text) throw Error("Note lost on resize");
		}
		await dev.until(async () => (await IOUtils.readJSON(saved)).desk.notes.at(-1)?.text === text);
		return widths;
	});
	await dev.step("open PDF and return", async () => {
		await command("view", "timeline");
		const pdf = items.find(item => app.byID.get(String(item.id)).pdf);
		select(pdf);
		await command("open", String(pdf.id));
		await dev.until(() => win.Zotero_Tabs.selectedID !== id, 10000, "reader");
		const readerID = win.Zotero_Tabs.selectedID;
		await dev.resize(900, 800);
		win.Zotero_Tabs.select(id);
		if (!app.selected.has(String(pdf.id))) throw Error("Paper changed on return");
		win.Zotero_Tabs.close(readerID);
		await dev.resize(1440, 900);
	});
	await dev.step("cache clear synchronizes pane and graph", async () => {
		await command("view", "graph");
		const paper = items.find(item => item.getField("title").startsWith("GECToR"));
		select(paper);
		const rows = () => entry.details.querySelectorAll(".citation-graph-section .row[data-item]");
		await dev.until(() => rows().length === 9, 8000, "nine citations");
		const old = rows()[0].querySelector(".box");
		await plugin.resolver().clear();
		plugin.refreshViews();
		await dev.until(() => !app.links.citation.length && rows().length === 0, 6000, "fresh pane");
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
