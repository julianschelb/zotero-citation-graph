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
				+ ", sidebar " + details?.item?.id + ", " + panel()?.message.textContent + ")");
		}
	};
	const selectRow = async (item, libraryView = view) => {
		const list = libraryView === view ? tree : libraryView.getElement("zotero-items-tree");
		const itemPane = libraryView === view ? details : libraryView.getElement("zotero-item-pane").querySelector("item-details");
		const table = libraryView.itemsView;
		await table.selectItem(item.id);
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
	};
	const returnFromTab = async (fileID, expectedPage) => {
		await waitFor("separate reader for " + fileID, () => {
			const reader = Zotero.Reader.getByTabID(tabs.selectedID);
			return reader?.itemID === fileID && Number.isInteger(page(reader))
				&& (expectedPage === undefined || page(reader) === expectedPage);
		});
		const tabID = tabs.selectedID;
		if (tabID === libraryID || tabs.numTabs !== tabCount + 1) throw Error("Expected one new reader tab");
		tabs.select(libraryID);
		tabs.close(tabID);
		await waitFor("original library tab", () => tabs.selectedID === libraryID && tabs.numTabs === tabCount);
	};

	const firstPDF = paper.getAttachments()[0];
	await doubleClick(paper);
	await checkPanel(paper, firstPDF);
	await dev.shot("library-reader", { scale: 1 });
	dev.ok("double-click a paper in the library");

	const reader = panel().native;
	await reader.navigate({ pageIndex: 1 });
	await waitFor("second page inline", () => page(reader) === 1);
	panel().root.querySelector(".cg-reader-open").click();
	await returnFromTab(firstPDF, 1);
	await waitFor("same library PDF and page", () => panel()?.native === reader && page(reader) === 1);
	dev.ok("open page two in a tab and return");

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
	await closePanel(other);
	dev.ok("switch papers and close the library reader");

	// Choose the non-default child. A parent-only lookup would show the wrong PDF.
	await Zotero.Attachments.importFromFile({ file: PathUtils.join(pdfDir, "8.pdf"), parentItemID: paper.id });
	const best = await paper.getBestAttachment();
	const child = Zotero.Items.get(paper.getAttachments().find(id => id !== best.id));
	await doubleClick(child);
	await checkPanel(child, child.id);
	await closePanel(child);
	dev.ok("double-click a specific PDF attachment");

	const row = await selectRow(other);
	row.dispatchEvent(new win.KeyboardEvent("keydown", {
		key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true
	}));
	await returnFromTab(other.getAttachments()[0]);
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
