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
	const tab = await dev.until(() => dev.tab()?.page?.CitationGraphPage?.app?.view && dev.tab());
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
	const { pane, sidenav, deck, details } = entry;
	const showsItem = item => deck.selectedPanel === details && details.item?.id === item.id;
	const ready = item => entry.reader?.displayed === item.id && !entry.reader.open.disabled
		&& current()?.isConnected && Zotero.Items.get(native().itemID)?.parentID === item.id
		&& Number.isInteger(page(native())) && showsItem(item);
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
	const layoutFits = collapsed => {
		const graph = tab.iframe.getBoundingClientRect();
		const pdf = entry.reader.root.getBoundingClientRect();
		const item = pane.getBoundingClientRect();
		const rail = sidenav.getBoundingClientRect();
		return !pane.hidden && pane.collapsed === collapsed && graph.width > 0 && pdf.width > 250
			&& graph.right <= pdf.left + 1 && pdf.right <= rail.left + 1
			&& rail.width > 0 && rail.right <= win.innerWidth + 1
			&& (collapsed || (item.width > 0 && pdf.right <= item.left + 1 && item.right <= rail.left + 1));
	};
	// A direct click can bypass Zotero's disabled styling or a pane covering the rail.
	const railButton = selector => {
		const button = sidenav.querySelector(selector);
		if (!button || button.hasAttribute("disabled")) throw Error("Unavailable sidebar button " + selector);
		const rect = button.getBoundingClientRect();
		const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
		if (!rect.width || !button.contains(win.document.elementFromPoint(x, y))) throw Error("Blocked sidebar button " + selector);
		return { x, y };
	};
	const clickRail = selector => {
		const { x, y } = railButton(selector);
		for (const type of ["mousedown", "mouseup"]) sendMouse(type, x, y, win);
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
		await waitFor("graph then PDF then item pane", () => layoutFits(false) && current().clientHeight > 250);
		railButton('[data-pane="info"]');
		railButton('[data-pane="attachments"]');
		if (win.Zotero_Tabs.selectedID !== id) throw Error("Reading a paper opened a new tab");
		sendMouse("mousemove", 8, 8);
		await dev.wait(450);
		// Beside the PDF the status line of a paper takes a row of its own, and only one.
		const bar = tab.doc.querySelector(".statusbar").getBoundingClientRect().height;
		if (!tab.doc.querySelector("#status-msg.paper") || bar > 60) throw Error("The status line beside the PDF wraps: " + Math.round(bar) + " px high");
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
		const original = native();
		clickRail('[data-action="toggle-pane"]');
		await waitFor("collapsed item pane", () => layoutFits(true));
		clickRail('[data-pane="attachments"]');
		await waitFor("open Attachments from the rail", () => {
			const section = details.getEnabledPane("attachments");
			return layoutFits(false) && Math.abs(section.getBoundingClientRect().top - section.parentElement.getBoundingClientRect().top) < 2;
		});
		await dev.wait(250);
		if (native() !== original || page(native()) !== 1 || !ready(a)) throw Error("Sidebar toggles interrupted reading");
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
			await dev.closeReaderTab(separate);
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
	await dev.step("unattached and missing papers, and a PDF kept without one selected paper", async () => {
		// A paper without a file here takes the place of the PDF, under its own
		// title, and the item pane shows the same paper.
		for (const [paper, reason] of [[bare, "no PDF"], [missing, "missing"]]) {
			select(a);
			await waitFor("reader before a paper with " + reason, () => ready(a));
			select(paper);
			const { title, message } = entry.reader;
			await waitFor(reason, () => !message.hidden && message.textContent.includes(reason) && !entry.reader.request && showsItem(paper));
			if (title.textContent !== paper.getField("title")) throw Error("The PDF pane is headed " + title.textContent);
			if (entry.reader.displayed !== null || entry.reader.subject !== paper || !entry.reader.open.disabled || current() || native()) {
				throw Error("The last PDF is still accessible beside a paper with " + reason);
			}
			// Clearing the selection leaves both on that paper, and the message does not flicker.
			select();
			if (!message.textContent.includes(reason)) throw Error("Clearing the selection replaced the message: " + message.textContent);
			await dev.wait(500);
			if (!showsItem(paper) || !message.textContent.includes(reason) || entry.reader.subject !== paper) {
				throw Error("Clearing the selection moved the item pane or the PDF pane away from a paper with " + reason);
			}
		}
		await dev.shot("graph-reader-no-pdf", { scale: 1 });

		// A pane that is opened on such a paper says the same.
		for (const [paper, message] of [[bare, "no PDF"], [missing, "missing"]]) {
			await plugin.setReader(entry, false);
			select(paper);
			await plugin.setReader(entry, true);
			await waitFor(message, () => entry.reader?.message.textContent.includes(message) && !entry.reader.request);
			if (!entry.reader.open.disabled || current() || native()) throw Error("A stale paper is still accessible");
		}
		// Clearing the selection or selecting several papers leaves the PDF being read in place.
		// With nothing selected the item pane stays on its paper. Several papers are counted.
		select(a);
		await waitFor("reader before clearing the selection", () => ready(a));
		const kept = native();
		const shown = () => entry.reader.displayed === a.id && native() === kept && !entry.reader.open.disabled
			&& current()?.isConnected && current().style.visibility !== "hidden" && entry.reader.message.hidden;
		for (const papers of [[], [a, b], []]) {
			select(...papers);
			await waitFor("item pane for " + papers.length + " selected papers",
				() => (papers.length ? deck.selectedPanel === entry.message : showsItem(a)) && !entry.reader.request);
			if (!shown()) throw Error("The PDF did not stay open for " + papers.length + " selected papers");
		}
		// Without the PDF the item pane counts the papers of the view again.
		await plugin.setReader(entry, false);
		await waitFor("item pane without a PDF", () => deck.selectedPanel === entry.message);
		await plugin.setReader(entry, true);
		select(a);
		await waitFor("reader after reopening", () => ready(a));
	});
	await dev.step("resize and return from overview", async () => {
		select(b);
		await waitFor("reader before resizing", () => ready(b));
		const original = native();
		await dev.resize(900, 800);
		await waitFor("resized reader", () => ready(b) && layoutFits(true) && tab.iframe.clientWidth > 320 && current().clientWidth > 250);
		railButton('[data-pane="attachments"]');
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
		clickRail('[data-pane="info"]');
		await dev.wait(600);
		await waitFor("stacked graph and PDF beside Info", () => {
			const graph = tab.iframe.getBoundingClientRect();
			const pdf = entry.reader.root.getBoundingClientRect();
			const item = pane.getBoundingClientRect();
			const rail = sidenav.getBoundingClientRect();
			const info = details.getEnabledPane("info");
			return !pane.collapsed && graph.height > 100 && pdf.height > 200 && graph.bottom <= pdf.top + 1
				&& pdf.right <= item.left + 1 && item.width >= 320 && item.right <= rail.left + 1
				&& Math.abs(info.getBoundingClientRect().top - info.parentElement.getBoundingClientRect().top) < 2
				&& rail.right <= win.innerWidth + 1;
		});
		await dev.wait(450);
		await dev.shot("graph-reader-stacked", { scale: 1 });
		await dev.resize(1440, 900);
		await waitFor("item pane restored on widening", () => layoutFits(false) && ready(b));
		if (native() !== original) throw Error("Resizing replaced the reader");
		await dev.selectCollection(collection);
		const previous = current();
		await dev.call(tab, "command", "overview");
		await waitFor("overview without reader", () => entry.limited && !entry.reader && !previous.isConnected);
		const app = tab.page.CitationGraphPage.app;
		await waitFor("filters ready", () => app.picker && !app.picker.busy && !app.picker.detail.hidden);
		app.picker.detail.click();
		await waitFor("detail without reader", () => app.view && !entry.limited && !entry.reader && !entry.pane.hidden
			&& !toggle.hidden && toggle.getAttribute("aria-pressed") === "false");
		win.Zotero_Tabs.select(id);
		await waitFor("graph visible", () => toggle.getBoundingClientRect().width);
		toggle.click();
		await waitFor("reader after overview", () => ready(b));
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
	await dev.step("close the graph with unsaved comments during selection", async () => {
		// Zotero removes the tab's frame at once. One comment belongs to a stored
		// highlight, the other to a highlight made in the same moment.
		const earlier = annotate("Stored before closing.");
		await waitFor("stored highlight", () => earlier.stored()?.annotationComment === "Stored before closing.");
		const lastWords = "Typed just before closing the tab.";
		earlier.edit(native(), lastWords);
		const fresh = annotate(lastWords);
		const last = current();
		const alerts = [];
		const alert = Zotero.alert;
		Zotero.alert = (...args) => alerts.push(String(args.at(-1)));
		try {
			select(b);
			win.Zotero_Tabs.close(id);
			await waitFor("comments saved after closing", () => [earlier, fresh].every(mark => mark.stored()?.annotationComment === lastWords));
			await dev.wait(300);
		}
		finally {
			Zotero.alert = alert;
		}
		if (alerts.length) throw Error("Closing reported: " + alerts[0]);
		if (plugin._tabs.has(id) || entry.reader || last.isConnected) throw Error("Leaked a reader");
		if (requests) throw Error("Unexpected catalogue request");
	});
}
