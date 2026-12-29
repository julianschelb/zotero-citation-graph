/* Disposable profile with generated PDFs. Verify the native preview, page
 * hand-off and cleanup in Zotero, including changes while a file is loading. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	let requests = 0;
	plugin.resolver().getJSON = async () => { requests++; throw Error("No lookups in this test"); };
	const pdfDir = plugin.pref("devPDFs", "");
	const { collection, items } = await dev.seed({ pdfDir, limit: 32 });
	const find = title => items.find(item => item.getField("title").startsWith(title));
	const a = find("GECToR");
	const b = find("Encode, Tag, Realize");
	const bare = items[6], missing = items.at(-1);
	const file = PathUtils.join(dev.out, "missing.pdf");
	await IOUtils.copy(PathUtils.join(pdfDir, "1.pdf"), file);
	await Zotero.Attachments.linkFromFile({ file, parentItemID: missing.id });
	await IOUtils.move(file, file + ".away");

	await dev.resize(1440, 900);
	await dev.selectCollection(collection);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage.app.view && dev.tab());
	const entry = plugin._tabs.get(id);
	const toggle = tab.doc.getElementById("tb-reader");
	const select = (...papers) => dev.call(tab, "select", papers.map(paper => String(paper.id)));
	const originalWidth = entry.pane.style.width;
	const originalOpen = !entry.pane.collapsed;
	// Gecko moved synthetic mouse events from WindowUtils to Window in Zotero 11.
	const sendMouse = (type, x, y) => {
		const utils = tab.win.windowUtils;
		if (utils.sendMouseEvent) return utils.sendMouseEvent(type, x, y, 0, 1, 0);
		tab.win.synthesizeMouseEvent(type, x, y, {
			identifier: utils.DEFAULT_MOUSE_POINTER_ID, button: 0, clickCount: 1, modifiers: 0,
			inputSource: tab.win.MouseEvent.MOZ_SOURCE_MOUSE
		}, { isDOMEventSynthesized: true });
	};
	const current = () => entry.reader?.preview;
	const ready = item => current()?.hasPreview && current().item?.parentID === item.id
		&& current().style.visibility === "visible" && !entry.reader.open.disabled;
	const page = reader => reader?._internalReader?._state.primaryViewStats?.pageIndex;
	const waitFor = async (label, predicate) => {
		try {
			return await dev.until(predicate, 12000, label);
		}
		catch (error) {
			await dev.shot("failure-" + label.replaceAll(" ", "-"), { scale: 1 });
			throw Error(error.message + " (" + entry.reader?.message.textContent + ", " + current()?.dataset.previewStatus + ")");
		}
	};

	await dev.step("opt in and follow selection", async () => {
		if (entry.reader || toggle.hidden) throw Error("Expected opt-in PDF button");
		toggle.click();
		await waitFor("empty preview", () => entry.reader?.message.textContent.includes("Select one"));
		// Send a mouse press through Gecko so the graph's pointer handlers run.
		await dev.wait(400);
		tab.doc.getElementById("zoom-fit").click();
		await dev.wait(400);
		const dot = tab.doc.querySelector('.node[data-item="' + a.id + '"] .body');
		const rect = dot.getBoundingClientRect();
		for (const type of ["mousemove", "mousedown", "mouseup"]) {
			sendMouse(type, rect.x + rect.width / 2, rect.y + rect.height / 2);
		}
		await waitFor("first PDF", () => ready(a));
		if (!entry.pane.hidden || entry.reader.root.clientWidth < 250 || current().clientHeight < 250) throw Error("Preview layout");
		if (win.Zotero_Tabs.selectedID !== id) throw Error("Preview opened a new tab");
		sendMouse("mousemove", 8, 8);
		await dev.wait(450);
		await dev.shot("graph-reader", { scale: 1 });
		tab.doc.getElementById("tb-sidebar").click();
		tab.doc.getElementById("zoom-fit").click();
		await dev.wait(450);
		await dev.shot("graph-reader-wide", { scale: 1 });
		tab.doc.getElementById("tb-sidebar").click();
	});
	if (!ready(a)) return;
	await dev.step("hand page two to Zotero", async () => {
		current().goto("next");
		await waitFor("preview page two", () => page(current()._reader) === 1);
		entry.reader.open.click();
		await waitFor("reader page two", () => page(Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)) === 1);
		const readerID = win.Zotero_Tabs.selectedID;
		if (readerID === id || Zotero.Reader.getByTabID(readerID).itemID !== current().item.id) throw Error("Unexpected reader");
		win.Zotero_Tabs.select(id);
		win.Zotero_Tabs.close(readerID);
		await waitFor("original graph", () => ready(a) && win.Zotero_Tabs.selectedID === id);
	});
	await dev.step("latest selection wins", async () => {
		select(b);
		await dev.wait(100);
		select(a);
		select(bare);
		select(a);
		select(b);
		await waitFor("last PDF", () => ready(b));
		await dev.wait(300);
		if (!ready(b)) throw Error("Stale PDF: " + entry.reader.message.textContent + " " + current().item?.parentID);
		await dev.call(tab, "command", "view", "timeline");
		select(a);
		await waitFor("timeline selection", () => ready(a));
		await dev.call(tab, "command", "view", "graph");
	});
	await dev.step("unattached missing and multiple papers", async () => {
		for (const [papers, message] of [[[bare], "no PDF"], [[missing], "missing"], [[a, b], "Select one"], [[], "Select one"]]) {
			select(...papers);
			await waitFor(message, () => entry.reader.message.textContent.includes(message) && !entry.reader.request);
			if (!entry.reader.open.disabled || current().style.visibility !== "hidden") throw Error("A stale paper is still accessible");
		}
	});
	await dev.step("resize and return from overview", async () => {
		select(b);
		await waitFor("preview before resizing", () => ready(b));
		await dev.resize(900, 800);
		await waitFor("resized preview", () => ready(b) && tab.iframe.clientWidth > 320 && current().clientWidth > 250);
		await dev.resize(1440, 900);
	await dev.selectCollection(collection);
		const previous = current();
		await dev.call(tab, "command", "overview");
		await waitFor("overview without preview", () => entry.limited && !entry.reader && !previous.isConnected);
		await tab.page.CitationGraphPage.app.refresh("detail");
		await waitFor("detail without preview", () => !entry.limited && !entry.reader && !entry.pane.hidden);
		toggle.click();
		await waitFor("reader after overview", () => !!entry.reader);
	});
	await dev.step("restore item pane and clean up", async () => {
		select(a);
		await waitFor("restored preview", () => ready(a));
		const previous = current();
		entry.reader.root.querySelector(".cg-reader-close").click();
		await waitFor("original item pane", () => !entry.reader && !entry.pane.hidden && entry.details.item?.id === a.id
			&& toggle.getAttribute("aria-pressed") === "false");
		if (previous.isConnected || originalWidth !== entry.pane.style.width || originalOpen === entry.pane.collapsed) {
			throw Error("Item pane changed");
		}
		const info = entry.sidenav.querySelector('.btn[data-pane="info"]');
		if (!info?.getBoundingClientRect().width || info.hasAttribute("disabled")) {
			throw Error("The Info button did not return after closing the PDF");
		}
		toggle.click();
		await waitFor("reopened preview", () => ready(a));
		const last = current();
		select(b);
		win.Zotero_Tabs.close(id);
		await dev.wait(300);
		if (plugin._tabs.has(id) || entry.reader || last.isConnected) throw Error("Leaked a reader");
		if (requests) throw Error("Unexpected catalogue request");
	});
}
