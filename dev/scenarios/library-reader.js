/* Exercise Zotero's own library tree in a disposable profile. */
/* global Zotero, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const pdfDir = plugin.pref("devPDFs", "");
	const { items } = await dev.seed({ pdfDir, limit: 13 });
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));
	const other = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize"));
	await dev.resize(1600, 950);
	await dev.selectCollection(Zotero.Collections.get(paper.getCollections()[0]));
	const tabs = win.Zotero_Tabs;
	const libraryID = tabs.selectedID;
	const tabCount = tabs.numTabs;
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const element = id => win.ZoteroPane.libraryView ? view.getElement(id) : win.document.getElementById(id);
	const tree = element("zotero-items-tree");
	const pane = element("zotero-item-pane");
	const toolbar = element("zotero-toolbar-item-tree");
	const dark = win.matchMedia("(prefers-color-scheme: dark)").matches;
	const background = node => win.getComputedStyle(node).backgroundColor;
	const originalBackground = background(toolbar.parentElement);
	const details = pane.querySelector("item-details");
	const panel = () => plugin._libraryReaders.get(view)?.reader;
	const page = reader => reader?._internalReader?._state.primaryViewStats?.pageIndex;
	const waitFor = async (label, predicate) => {
		try {
			return await dev.until(predicate, 12000, label);
		}
		catch (error) {
			await dev.shot("failure-library-reader", { scale: 1 });
			throw Error(error.message + " (tab " + tabs.selectedID + ", PDF " + panel()?.native?.itemID
				+ ", tabs " + tabs.numTabs + ", sidebar " + details?.item?.id + ", " + panel()?.message.textContent + ")");
		}
	};
	const selectRow = async (item, libraryView = view) => {
		const list = libraryView === view ? tree : libraryView.getElement("zotero-items-tree");
		const itemPane = libraryView === view ? details : libraryView.getElement("zotero-item-pane").querySelector("item-details");
		const table = libraryView.itemsView;
		await table.selectItem(item.id);
		// Scroll and layout can replace a virtualized row after selection.
		// Let the tree paint before resolving the target of the next input.
		await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
		return waitFor("selected row for " + item.id, () => {
			if (itemPane.item?.id !== item.id || !table.getSelectedItems(true).includes(item.id)) return false;
			const row = list.querySelector('[aria-selected="true"]');
			const index = Number(row?.id.split("-").pop());
			return row?.getBoundingClientRect().width && table.getRow(index)?.ref.id === item.id && row;
		});
	};
	// Generate both mouse presses through Gecko. Calling onItemTreeActivate
	// directly would miss a broken event handler or a pane covering the list.
	const doubleClick = async (item, libraryView = view) => {
		const row = await selectRow(item, libraryView);
		const rect = (row.querySelector(".cell.title") || row).getBoundingClientRect();
		const x = rect.left + rect.width * 0.65, y = rect.top + rect.height / 2;
		if (!row.contains(win.document.elementFromPoint(x, y))) throw Error("Library row is covered");
		const utils = win.windowUtils;
		for (const clickCount of [1, 2]) {
			for (const type of ["mousedown", "mouseup"]) {
				if (utils.sendMouseEvent) utils.sendMouseEvent(type, x, y, 0, clickCount, 0);
				else win.synthesizeMouseEvent(type, x, y, {
					identifier: utils.DEFAULT_MOUSE_POINTER_ID, button: 0, clickCount, modifiers: 0,
					inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE
				}, { isDOMEventSynthesized: true });
			}
		}
	};
	const checkPanel = async (item, fileID) => {
		await waitFor("inline PDF " + fileID, () => panel()?.native?.itemID === fileID
			&& !panel().open.disabled && Number.isInteger(page(panel().native)));
		await dev.wait(350);
		if (tabs.selectedID !== libraryID || tabs.numTabs !== tabCount) throw Error("Double-click opened a tab");
		if (win.document.querySelectorAll(".cg-reader").length !== 1) throw Error("Expected one library reader");
		const list = tree.getBoundingClientRect();
		const pdf = panel().root.getBoundingClientRect();
		const sidebar = pane.getBoundingClientRect();
		if (list.width <= 0 || pdf.width < 250 || sidebar.width <= 0 || list.right > pdf.left + 1
			|| pdf.right > sidebar.left + 1 || sidebar.right > win.innerWidth + 1
			|| details.item?.id !== item.id || !details.getBoundingClientRect().width) {
			throw Error("Expected item list, PDF and the selected item's details in that order");
		}
		const doc = panel().browser.contentDocument;
		if (dark && (background(toolbar.parentElement) !== background(toolbar)
			|| background(toolbar) !== background(panel().root.querySelector(".cg-reader-bar")))) {
			throw Error("The inactive search toolbar needs the same dark backing as the reader");
		}
		for (const type of ["highlight", "note", "ink"]) {
			const button = doc.querySelector(".toolbar-button." + type);
			if (!button?.getBoundingClientRect().width || button.disabled) throw Error("Unavailable tool: " + type);
		}
	};
	const closePanel = async item => {
		const { root, browser } = panel();
		root.querySelector(".cg-reader-close").click();
		await waitFor("library restored", () => !root.isConnected && !browser.isConnected
			&& !win.document.querySelector(".cg-reader") && pane.getBoundingClientRect().width
			&& details.item?.id === item.id && tabs.selectedID === libraryID);
		if (background(toolbar.parentElement) !== originalBackground) throw Error("Library toolbar style leaked");
	};
	const returnFromTab = async (fileID, expectedPage, visit) => {
		await waitFor("separate reader for " + fileID, () => {
			const reader = Zotero.Reader.getByTabID(tabs.selectedID);
			return reader?.itemID === fileID && Number.isInteger(page(reader))
				&& (expectedPage === undefined || page(reader) === expectedPage);
		});
		const tabID = tabs.selectedID;
		if (tabID === libraryID || tabs.numTabs !== tabCount + 1) throw Error("Expected one new reader tab");
		try {
			if (visit) await visit(Zotero.Reader.getByTabID(tabID));
		}
		finally {
			tabs.select(libraryID);
			// Complete the native tab switch before asking Zotero to tear down
			// the old reader. Reopening its attachment must create a new tab.
			await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
			tabs.close(tabID);
		}
		// Removing a tab and unregistering its native reader are separate steps.
		// The next activation may immediately open the same attachment.
		await waitFor("original library tab", () => tabs.selectedID === libraryID
			&& tabs.numTabs === tabCount && !Zotero.Reader.getByTabID(tabID));
	};
	// Use the reader's editor, then inspect Zotero's stored copy independently.
	// Both fixture PDFs have the same heading on their second page.
	const highlight = (reader, comment) => {
		const manager = target => target._internalReader._annotationManager;
		const into = (target, value) => dev.into({ win: target._iframeWindow }, value);
		const { id } = manager(reader).addAnnotation(into(reader, {
			type: "highlight", text: "Reading notes", color: "#ffd400",
			pageLabel: "2", sortIndex: "00001|000168|00280",
			position: { pageIndex: 1, rects: [[48, 495, 145, 510]] }
		}));
		const edit = (target, text) => manager(target).updateAnnotations(into(target, [{ id, comment: text }]));
		edit(reader, comment);
		return {
			edit,
			remove: target => manager(target).deleteAnnotations(into(target, [id])),
			stored: () => Zotero.Items.getByLibraryAndKey(paper.libraryID, id),
			inReader: target => target._internalReader._state.annotations.find(item => item.id === id)
		};
	};

	const firstPDF = paper.getAttachments()[0];
	await doubleClick(paper);
	await checkPanel(paper, firstPDF);
	await dev.shot("library-reader", { scale: 1 });
	dev.ok("double-click a paper in the library");

	const reader = panel().native;
	// Native focus callbacks normally refer to a standalone reader tab.
	// Both must lead out of the PDF document in the library.
	reader._internalReader._onToolbarShiftTab();
	if (win.document.activeElement !== panel().closeButton) throw Error("Shift+Tab did not exit the PDF toolbar");
	reader._internalReader._onIframeTab();
	if (win.document.activeElement !== panel().open) throw Error("Tab did not exit the PDF document");
	await reader.navigate({ pageIndex: 1 });
	await waitFor("second page inline", () => page(reader) === 1);
	const firstComment = "Compare these edits with Malmi et al.";
	const mark = highlight(reader, firstComment);
	panel().root.querySelector(".cg-reader-open").click();
	await returnFromTab(firstPDF, 1, async separate => {
		await waitFor("highlight handed to the reader tab", () => mark.inReader(separate)?.comment === firstComment
			&& mark.stored()?.parentID === firstPDF && mark.stored().annotationText === "Reading notes");
		mark.edit(separate, "Does the tagger allow insertions?");
		await waitFor("tab comment in library", () => mark.inReader(reader)?.comment === "Does the tagger allow insertions?");
		tabs.select(libraryID);
		mark.edit(reader, "Look at the insertion tags.");
		await waitFor("library comment in tab", () => mark.inReader(separate)?.comment === "Look at the insertion tags.");
	});
	await waitFor("same library PDF and page", () => panel()?.native === reader && page(reader) === 1);
	dev.ok("open page two in a tab and sync comments both ways");

	const graphID = await plugin.openGraph({ type: "collection", id: paper.getCollections()[0] });
	try {
		const graph = await waitFor("graph tab", () => dev.tab()?.page.CitationGraphPage?.app.view && dev.tab());
		graph.doc.getElementById("tb-reader").click();
		dev.call(graph, "select", [String(paper.id)]);
		const graphReader = await waitFor("library comment in graph", () => {
			const target = plugin._tabs.get(graphID)?.reader?.native;
			return target?.itemID === firstPDF && Number.isInteger(page(target))
				&& mark.inReader(target)?.comment === "Look at the insertion tags." && target;
		});
		if (graphReader === reader) throw Error("The graph took over the library reader");
		mark.edit(graphReader, "Check the deletion tags too.");
		await waitFor("graph comment in library", () => mark.inReader(reader)?.comment === "Check the deletion tags too.");
		tabs.select(libraryID);
		mark.remove(reader);
		await waitFor("removed in both panels", () => !mark.stored() && !mark.inReader(graphReader) && !mark.inReader(reader));
	}
	finally {
		tabs.select(libraryID);
		tabs.close(graphID);
	}
	await waitFor("independent library panel", () => !plugin._tabs.has(graphID) && panel()?.native === reader && page(reader) === 1);
	dev.ok("share annotations with an independent graph reader");

	await dev.resize(1100, 900);
	await waitFor("reader below a narrow list", () => {
		const list = tree.getBoundingClientRect();
		const pdf = panel().root.getBoundingClientRect();
		return pdf.height > 200 && list.height > 100 && list.bottom <= pdf.top + 1 && pdf.width > 300;
	});
	await dev.wait(450);
	await dev.shot("library-reader-narrow", { scale: 1 });
	if (page(reader) !== 1) throw Error("Narrow layout changed the current page");
	await dev.resize(1600, 950);
	await checkPanel(paper, firstPDF);
	if (panel().native !== reader || page(reader) !== 1) throw Error("Resize replaced the library reader or page");
	dev.ok("resize the library without replacing the PDF");

	const firstBrowser = panel().browser;
	await selectRow(other);
	await dev.wait(200);
	if (panel()?.native !== reader || page(reader) !== 1) throw Error("Selecting another row changed the PDF");
	await doubleClick(other);
	await checkPanel(other, other.getAttachments()[0]);
	if (firstBrowser.isConnected) throw Error("The previous PDF is still attached");
	await panel().native.navigate({ pageIndex: 1 });
	await waitFor("second paper page two", () => page(panel().native) === 1);
	const finalComment = "Compare the two editing systems.";
	const pending = highlight(panel().native, finalComment);
	await closePanel(other);
	await waitFor("last library comment saved", () => pending.stored()?.parentID === other.getAttachments()[0]
		&& pending.stored().annotationComment === finalComment);
	dev.ok("switch papers and close with a pending comment");

	// Choose the non-default child. A parent-only lookup would show the wrong PDF.
	await Zotero.Attachments.importFromFile({ file: PathUtils.join(pdfDir, "8.pdf"), parentItemID: paper.id });
	const best = await paper.getBestAttachment();
	const child = Zotero.Items.get(paper.getAttachments().find(id => id !== best.id));
	await doubleClick(child);
	await checkPanel(child, child.id);
	if (pending.inReader(panel().native)) throw Error("Previous paper's highlight leaked into the selected attachment");
	await closePanel(child);
	dev.ok("double-click a specific PDF attachment");

	const row = await selectRow(other);
	row.dispatchEvent(new win.KeyboardEvent("keydown", {
		key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true
	}));
	await returnFromTab(other.getAttachments()[0], undefined, async separate => {
		await waitFor("saved comment after Enter", () => pending.inReader(separate)?.comment === finalComment);
		// Erasing an annotation removes it from the item cache before Zotero
		// notifies open tabs. Wait for this exact deletion before closing.
		const deletedID = pending.stored().id;
		let notified = false;
		const observer = Zotero.Notifier.registerObserver({
			notify(event, type, ids) {
				if (event === "delete" && ids.includes(deletedID)) notified = true;
			}
		}, ["item"], "citation-graph-reader-test");
		try {
			pending.remove(separate);
			await waitFor("annotation cleanup", () => notified && !pending.stored() && !pending.inReader(separate));
		}
		finally {
			Zotero.Notifier.unregisterObserver(observer);
		}
	});
	if (win.document.querySelector(".cg-reader")) throw Error("Enter also opened a side reader");
	dev.ok("keep Zotero's Enter shortcut");

	plugin.setPref("libraryReader", false);
	try {
		await doubleClick(other);
		await returnFromTab(other.getAttachments()[0]);
		if (panel()) throw Error("Disabled library reader was opened");
	}
	finally {
		plugin.setPref("libraryReader", true);
	}
	dev.ok("respect the library reader preference");

	// Zotero 11 can host a separate item tree in each library tab.
	if (win.ZoteroPane.libraryView) {
		const id = tabs.addLibraryTab({ select: true });
		const second = await waitFor("additional library tab", () => {
			const target = win.ZoteroPane.getLibraryView(id);
			return target?.loaded && plugin._libraryReaders.has(target) && target;
		});
		await win.ZoteroPane.waitForLibraryView(id);
		await second.collectionsView.selectCollection(other.getCollections()[0]);
		const library = plugin._libraryReaders.get(second);
		await doubleClick(other, second);
		await waitFor("PDF in the second library", () => Number.isInteger(page(library.reader?.native)));
		if (panel() || library.reader.displayed !== other.id) throw Error("Reader opened in the wrong library tab");
		tabs.select(libraryID);
		tabs.close(id);
		await waitFor("closed library reader", () => !plugin._libraryReaders.has(second) && !library.reader);
	}
}
