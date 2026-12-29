/* Disposable profile with generated PDFs. Exercise Zotero's own annotation
 * tools, switching papers, handing off to another tab and releasing readers. */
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
	const sendMouse = (type, x, y, target = tab.win) => {
		const utils = target.windowUtils;
		if (utils.sendMouseEvent) return utils.sendMouseEvent(type, x, y, 0, 1, 0);
		target.synthesizeMouseEvent(type, x, y, {
			identifier: utils.DEFAULT_MOUSE_POINTER_ID, button: 0, clickCount: 1, modifiers: 0,
			inputSource: target.MouseEvent.MOZ_SOURCE_MOUSE
		}, { isDOMEventSynthesized: true });
	};
	const current = () => entry.reader?.browser;
	const native = () => entry.reader?.native;
	const ready = item => entry.reader?.displayed === item.id && !entry.reader.open.disabled
		&& current()?.isConnected && Zotero.Items.get(native().itemID)?.parentID === item.id
		&& Number.isInteger(page(native()));
	const page = reader => reader?._internalReader?._state.primaryViewStats?.pageIndex;
	const waitFor = async (label, predicate) => {
		try {
			return await dev.until(predicate, 12000, label);
		}
		catch (error) {
			await dev.shot("failure-" + label.replaceAll(" ", "-"), { scale: 1 });
			throw Error(error.message + " (" + entry.reader?.message.textContent + ", attachment " + native()?.itemID + ")");
		}
	};

	await dev.step("opt in and follow selection", async () => {
		if (entry.reader || toggle.hidden) throw Error("Expected opt-in PDF button");
		toggle.click();
		await waitFor("empty reader", () => entry.reader?.message.textContent.includes("Select one"));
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
		if (!entry.pane.hidden || entry.reader.root.clientWidth < 250 || current().clientHeight < 250) throw Error("Reader layout");
		if (win.Zotero_Tabs.selectedID !== id) throw Error("Reading a paper opened a new tab");
		sendMouse("mousemove", 8, 8);
		await dev.wait(450);
		await dev.shot("graph-reader", { scale: 1 });
		if (!tab.doc.getElementById("sidebar").hidden) tab.doc.getElementById("tb-sidebar").click();
		tab.doc.getElementById("zoom-fit").click();
		await dev.wait(450);
		await dev.shot("graph-reader-wide", { scale: 1 });
	});
	if (!ready(a)) return;
	// Pass changes through the same manager as the reader UI. Reading back
	// from Zotero and the other reader checks both saving and notifications.
	const attachmentID = native().itemID;
	const into = (reader, value) => dev.into({ win: reader._iframeWindow }, value);
	const manager = reader => reader._internalReader._annotationManager;
	await dev.step("place a note with the native PDF tool", async () => {
		const doc = current().contentDocument;
		const tool = doc.querySelector(".toolbar-button.note");
		tool.click();
		await waitFor("active note tool", () => tool.classList.contains("active"));
		const pdf = doc.querySelector("#split-view iframe").contentWindow;
		const rect = pdf.document.querySelector(".page").getBoundingClientRect();
		for (const type of ["mousemove", "mousedown", "mouseup"]) {
			sendMouse(type, rect.left + rect.width * 0.6, rect.top + 180, pdf);
		}
		const attachment = Zotero.Items.get(attachmentID);
		const note = await waitFor("stored PDF note", () => attachment.getAnnotations().find(item => item.annotationType === "note"));
		if (!note.isAnnotation() || JSON.parse(note.annotationPosition).pageIndex !== 0) throw Error("Unexpected note position");
		manager(native()).deleteAnnotations(into(native(), [note.key]));
		await waitFor("removed PDF note", () => attachment.getAnnotations().length === 0);
	});
	const annotate = comment => {
		const reader = native();
		// The second line of the GECToR title in makeReadingSheet.
		const { id: key } = manager(reader).addAnnotation(into(reader, {
			type: "highlight", text: "Tag, Not Rewrite", color: "#ffd400",
			pageLabel: "1", sortIndex: "00000|000079|00120",
			position: { pageIndex: 0, rects: [[48, 651, 206, 671]] }
		}));
		const edit = (target, text) => manager(target).updateAnnotations(into(target, [{ id: key, comment: text }]));
		edit(reader, comment);
		return {
			key, edit,
			stored: () => Zotero.Items.getByLibraryAndKey(a.libraryID, key),
			inReader: target => target._internalReader._state.annotations.find(item => item.id === key)
		};
	};
	const comment = "Compare these edits with Malmi et al. (2019).";
	let mark;
	await dev.step("annotate and immediately change papers", async () => {
		const doc = current().contentDocument;
		for (const type of ["highlight", "underline", "note", "text", "area", "ink"]) {
			const button = doc.querySelector(".toolbar-button." + type);
			if (!button?.getBoundingClientRect().width || button.disabled) throw Error("Unavailable tool: " + type);
		}
		const button = doc.querySelector(".toolbar-button.highlight");
		button.click();
		await waitFor("active highlighter", () => button.classList.contains("active"));
		const previous = current();
		mark = annotate(comment);
		select(b);
		await waitFor("second paper", () => ready(b) && !previous.isConnected);
		await waitFor("saved highlight", () => mark.stored()?.parentID === attachmentID
			&& mark.stored().annotationText === "Tag, Not Rewrite" && mark.stored().annotationComment === comment);
		if (mark.inReader(native())) throw Error("Highlight appeared on a different paper");
		select(a);
		await waitFor("restored highlight", () => ready(a) && mark.inReader(native())?.comment === comment);
		const reopened = current().contentDocument;
		if (!native()._internalReader._state.sidebarOpen) reopened.getElementById("sidebarToggle").click();
		const annotationsButton = await waitFor("sidebar toggle", () => reopened.getElementById("viewAnnotations"));
		annotationsButton.click();
		await waitFor("annotation sidebar", () => reopened.querySelector('[data-sidebar-annotation-id="' + mark.key + '"]')
			?.getBoundingClientRect().width);
		await dev.wait(450);
		await dev.shot("graph-annotations", { scale: 1 });
		reopened.getElementById("sidebarToggle").click();
		await dev.wait(450);
	});
	await dev.step("hand page two to Zotero and sync annotations both ways", async () => {
		await native().navigate({ pageIndex: 1 });
		await waitFor("inline page two", () => page(native()) === 1);
		entry.reader.open.click();
		await waitFor("reader page two", () => page(Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)) === 1);
		const readerID = win.Zotero_Tabs.selectedID;
		const separate = Zotero.Reader.getByTabID(readerID);
		if (readerID === id || separate.itemID !== attachmentID || separate === native()) throw Error("Unexpected reader");
		try {
			await waitFor("highlight in separate tab", () => mark.inReader(separate)?.comment === comment);
			mark.edit(separate, "Which tags change word order?");
			await waitFor("tab edit in graph", () => mark.inReader(native())?.comment === "Which tags change word order?");
			win.Zotero_Tabs.select(id);
			mark.edit(native(), "Compare insertion and replacement tags.");
			await waitFor("graph edit in tab", () => mark.inReader(separate)?.comment === "Compare insertion and replacement tags.");
			manager(separate).deleteAnnotations(into(separate, [mark.key]));
			await waitFor("deletion in both readers", () => !mark.stored() && !mark.inReader(native()) && !mark.inReader(separate));
		}
		finally {
			win.Zotero_Tabs.select(id);
			win.Zotero_Tabs.close(readerID);
		}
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
		if (!ready(b)) throw Error("Stale PDF: " + entry.reader.message.textContent + " " + native()?.itemID);
		await dev.call(tab, "command", "view", "timeline");
		select(a);
		await waitFor("timeline selection", () => ready(a));
		await dev.call(tab, "command", "view", "graph");
	});
	await dev.step("unattached missing and multiple papers", async () => {
		for (const [papers, message] of [[[bare], "no PDF"], [[missing], "missing"], [[a, b], "Select one"], [[], "Select one"]]) {
			select(...papers);
			await waitFor(message, () => entry.reader.message.textContent.includes(message) && !entry.reader.request);
			if (!entry.reader.open.disabled || current() || native()) throw Error("A stale paper is still accessible");
		}
	});
	await dev.step("resize and return from overview", async () => {
		select(b);
		await waitFor("reader before resizing", () => ready(b));
		await dev.resize(900, 800);
		await waitFor("resized reader", () => ready(b) && tab.iframe.clientWidth > 320 && current().clientWidth > 250);
		await dev.wait(450);
		const doc = current().contentDocument;
		const toolbar = doc.querySelector(".toolbar");
		const pageTop = doc.getElementById("split-view").getBoundingClientRect().top;
		for (const button of toolbar.querySelectorAll(".toolbar-button")) {
			const rect = button.getBoundingClientRect();
			if (rect.right > current().clientWidth || rect.left < 0 || rect.bottom > pageTop) {
				throw Error("Clipped control in the narrow reader: " + button.id);
			}
		}
		await dev.shot("graph-reader-narrow", { scale: 1 });
		await dev.resize(1440, 900);
		await dev.selectCollection(collection);
		const previous = current();
		await dev.call(tab, "command", "overview");
		await waitFor("overview without reader", () => entry.limited && !entry.reader && !previous.isConnected);
		await tab.page.CitationGraphPage.app.refresh("detail");
		await waitFor("detail without reader", () => !entry.limited && !entry.reader && !entry.pane.hidden);
		toggle.click();
		await waitFor("reader after overview", () => !!entry.reader);
	});
	await dev.step("save a pending comment and restore the item pane on close", async () => {
		select(a);
		await waitFor("restored reader", () => ready(a));
		const previous = current();
		const lastComment = "Check how substitutions are tagged.";
		const pending = annotate(lastComment);
		entry.reader.root.querySelector(".cg-reader-close").click();
		await waitFor("original item pane", () => !entry.reader && !entry.pane.hidden && entry.details.item?.id === a.id
			&& toggle.getAttribute("aria-pressed") === "false");
		await waitFor("last comment saved", () => !previous.isConnected && pending.stored()?.annotationComment === lastComment);
		if (originalWidth !== entry.pane.style.width || originalOpen === entry.pane.collapsed) {
			throw Error("Item pane changed");
		}
		const info = entry.sidenav.querySelector('.btn[data-pane="info"]');
		if (!info?.getBoundingClientRect().width || info.hasAttribute("disabled")) {
			throw Error("The Info button did not return after closing the PDF");
		}
		toggle.click();
		await waitFor("reopened reader", () => ready(a) && pending.inReader(native())?.comment === lastComment);
	});
	await dev.step("close the graph during selection", async () => {
		const last = current();
		select(b);
		win.Zotero_Tabs.close(id);
		await dev.wait(300);
		if (plugin._tabs.has(id) || entry.reader || last.isConnected) throw Error("Leaked a reader");
		if (requests) throw Error("Unexpected catalogue request");
	});
}
