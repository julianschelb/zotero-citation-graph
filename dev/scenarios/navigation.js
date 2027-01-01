/* Offline navigation checks for a throwaway profile. Creates a collection and
 * a child note, then follows links in a graph tab and in Zotero's
 * own library. */
/* global Zotero, CitationGraph */
/* exported scenario */

async function scenario(dev) {
	try {
		await checkNavigation(dev);
	}
	finally {
		if (CitationGraph.pref("devQuit", false)) dev.quit();
	}
}

async function checkNavigation(dev) {
	const { plugin, win } = dev;
	await dev.resize(1440, 900);
	const { collection, items } = await dev.seed();
	const source = items.find(it => it.getField("title").startsWith("GECToR"));
	const reference = items.find(it => it.getField("title").startsWith("Encode, Tag, Realize"));
	const sourceID = String(source.id);
	const referenceID = String(reference.id);
	const collectionID = String(source.getCollections()[0]);
	const note = new Zotero.Item("note");
	note.libraryID = source.libraryID;
	note.parentID = source.id;
	note.setNote("<p>Check the tagging vocabulary</p>");
	await note.saveTx();

	await dev.selectCollection(collection);
	await plugin.openGraph({ type: "collection", id: collection.id }, { win });
	const tab = await dev.until(() => dev.tab(), 8000, "collection tab");
	await dev.until(() => tab.doc.querySelectorAll("svg.graph .node").length === items.length, 15000, "graph");
	const driver = (tab) => {
		const app = tab.page.CitationGraphPage.app;
		const command = (...args) => dev.call(tab, "command", ...args);
		const select = id => dev.call(tab, "select", [id], { centre: true });
		const selected = id => app.selected.size === 1 && app.selected.has(id);
		const checkPaperIcon = (id, label) => {
			const row = tab.doc.querySelector(`.paper[data-item="${id}"] img.ti`);
			const icon = label.parentElement.querySelector(".ti");
			const image = icon?.localName === "use" ? tab.doc.querySelector(icon.getAttribute("href")) : icon;
			const url = image?.localName === "image" ? image.getAttribute("href") : image?.src;
			if (!row?.naturalWidth || row.dataset.type !== Zotero.Items.get(Number(id)).itemType || url !== row.src) {
				throw new Error("Paper icon differs from its Items row");
			}
			const rect = icon.getBoundingClientRect();
			if (!rect.width || !rect.height) throw new Error("Paper icon has no area");
			// SVG client rectangles include the label's outline and expand on
			// rotated spokes. Compare the artwork and text in local coordinates.
			const text = tab.doc.createRange();
			text.selectNodeContents(label);
			const gap = icon.localName === "use"
				? label.getBBox().x - icon.x.baseVal.value - image.width.baseVal.value
				: [...text.getClientRects()].find(box => box.left > rect.left)?.left - rect.right;
			if (!Number.isFinite(gap) || gap < 1) throw new Error("Paper icon has too little space beside its label (" + gap + ")");
			return rect;
		};
		return { tab, app, command, select, selected, checkPaperIcon };
	};
	const graph = driver(tab);
	const { app, command, select, selected, checkPaperIcon } = graph;
	const show = async (page) => {
		win.Zotero_Tabs.select(page.tab.id);
		await dev.until(() => win.Zotero_Tabs.selectedID === page.tab.id && page.tab.iframe.getBoundingClientRect().width, 5000, "visible tab");
		await dev.wait(300);
	};
	const inLibrary = id => dev.until(() => {
		const tabs = win.Zotero_Tabs;
		const active = tabs.selectedIsLibrary ?? tabs.selectedID === "zotero-pane";
		return active && win.ZoteroPane.getSelectedItems(true).includes(Number(id));
	}, 6000, `library selection ${id}`);

	await dev.step("paper destinations", async () => {
		const targets = await tab.iframe._cgHost.navigation(sourceID);
		if (!targets.cites.some(item => item.id === referenceID) || targets.citedBy.length !== 6) {
			throw new Error("Missing citation destinations");
		}
		if (!targets.notes.some(item => item.id === String(note.id) && item.title.includes("tagging vocabulary"))) {
			throw new Error("Missing child note");
		}
		if (!targets.collections.some(item => item.id === collectionID)) throw new Error("Missing collection");
		return { references: targets.cites.length, citedBy: targets.citedBy.length };
	});

	const followAndReturn = async (view, { tab, app, select, selected, checkPaperIcon }) => {
		select(sourceID);
		await dev.wait(350);
		// A stationary pointer can land on a different paper after switching
		// views. Its hover highlight hides unrelated captions on purpose.
		const toolbar = tab.doc.getElementById("toolbar").getBoundingClientRect();
		sendMouse(tab.win, "mousemove", toolbar.left + 5, toolbar.top + 5);
		// Clear first. The selected title and wrapped status bar can move
		// a label, so never click coordinates from the previous layout.
		dev.call(tab, "select", []);
		await dev.wait(450);
		const selector = "svg.graph .node .lab .main";
		const findCaption = () => [...tab.doc.querySelectorAll(selector)].find(label =>
			label.closest("[data-item]")?.dataset.item === sourceID && label.getBoundingClientRect().width);
		if (view === "graph" && !findCaption()) {
			const paper = app.view.nodes.find(n => n.id === sourceID);
			app.view.viewport.centre(paper.x, paper.y, { minZoom: 2 });
			await dev.wait(500);
		}
		const caption = await dev.until(findCaption, 3000, "visible paper caption");
		const icon = checkPaperIcon(sourceID, caption);
		const rect = caption.getBoundingClientRect();
		// Exercise the label and the new symbol as separate hit targets.
		const targetRect = view === "graph" ? icon : rect;
		const x = targetRect.x + targetRect.width / 2, y = targetRect.y + targetRect.height / 2;
		const hit = tab.doc.elementFromPoint(x, y);
		if (hit?.closest("[data-item]")?.dataset.item !== sourceID) throw new Error("Paper label cannot be clicked");
		sendMouse(tab.win, "mousedown", x, y);
		sendMouse(tab.win, "mouseup", x, y);
		await dev.until(() => selected(sourceID), 2000, "selection by paper caption");
		await dev.wait(500);
		if (tab.doc.querySelector("#status-msg img.ti")?.dataset.type !== source.itemType) throw new Error("Wrong selected paper icon");
		if (!tab.doc.getElementById("paper-go")?.getBoundingClientRect().width) throw new Error("Missing navigation button");
		await dev.shot(`navigation-${view}`);
		if (view === "graph") await chooseReference(dev, tab);
		else await chooseCitationRow(dev, tab, referenceID);
		const target = ".node";
		await dev.until(() => selected(referenceID) && tab.doc.querySelector(`${target}.selected[data-item="${referenceID}"]`), 4000, "reference in graph");
		await dev.click(tab, "#paper-back");
		if (!selected(sourceID)) throw new Error("Back did not restore the source");
		await dev.click(tab, "#paper-forward");
		if (!selected(referenceID)) throw new Error("Forward did not restore the destination");

		// Use the same zoom controls in both views. A camera change
		// must retain the selected paper and the navigation destination.
		const camera = app.view.viewport;
		await dev.until(() => camera._raf == null, 3000, "stationary viewport");
		const before = camera.t.k;
		await dev.click(tab, before * 1.25 <= camera.max ? "#zoom-in" : "#zoom-out");
		await dev.until(() => camera._raf == null && camera.t.k !== before, 3000, view + " zoom");
		if (!selected(referenceID)) throw Error("Zoom changed the selected paper");
		await dev.click(tab, "#zoom-fit");
		await dev.until(() => camera._raf == null && Number.isFinite(camera.t.k) && camera.t.k > 0, 3000, view + " fit");
	};
	for (const view of ["graph", "timeline"]) {
		await dev.step(`${view} navigation and history`, async () => {
			await command("view", view);
			await followAndReturn(view, graph);
		});
	}
	await dev.step("follow citing papers in all alternative graph layouts", async () => {
		await show(graph);
		await command("view", "graph");
		select(referenceID);
		for (const layout of ["neighborhoods", "wheel", "pathways"]) {
			await command("layout", layout);
			await dev.wait(250);
			checkPaperIcon(referenceID, tab.doc.querySelector(`.node[data-item="${referenceID}"] .lab .main`));
			await chooseDestination(dev, tab, 'menuitem[label*="GECToR"]', '[data-go="citedBy"]');
			await dev.until(() => selected(sourceID), 4000, "citing paper");
			await dev.click(tab, "#paper-back");
			if (app.state.graph.layout !== layout || !selected(referenceID)) throw new Error(`Lost selection or layout in ${layout}`);
		}
		await command("layout", "force");
	});

	await dev.step("reveal a hidden paper", async () => {
		await dev.type(tab, "#search", "EnCoDe");
		const key = app.byID.get(sourceID).g;
		await command("group", key);
		if (!app.hidden.has(key)) throw new Error("Group was not hidden");
		await app.goToPaper(sourceID);
		if (app.query || app.hidden.has(key) || !selected(sourceID)) throw new Error("Linked paper remained hidden");
		await dev.click(tab, "#paper-back");
		if (app.el.search.value !== "EnCoDe" || !selected(referenceID)) throw new Error("Search or reference was lost");
		await dev.click(tab, "#paper-forward");
		if (app.query || !selected(sourceID)) throw new Error("Forward did not reveal the paper");
	});

	for (const [kind, id, returnFrom] of [["note", String(note.id), note], ["collection", collectionID, source]]) {
		await dev.step(`open Zotero ${kind} and reuse the originating tab`, async () => {
			win.Zotero_Tabs.select(tab.id);
			select(sourceID);
			if (kind === "note") await dev.click(tab, '[data-go="notes"]');
			else {
				const name = Zotero.Collections.get(Number(id)).name;
				await chooseDestination(dev, tab, `menuitem[label$="${win.CSS.escape(name)}"]`);
			}
			await inLibrary(kind === "note" ? id : sourceID);
			if (kind === "collection" && String(dev.selectedCollectionID()) !== collectionID) {
				throw new Error("Wrong collection selected");
			}
			await plugin.openGraphForItem(returnFrom, win);
			await dev.until(() => win.Zotero_Tabs.selectedID === tab.id && selected(sourceID), 6000, "original tab and source paper");
			if (plugin._tabs.size !== 1) throw new Error("Opened a duplicate graph tab");
		});
	}

	await dev.step("reference outside the current graph", async () => {
		const smallID = await plugin.openGraph(plugin.scopeForItems([source]), { win });
		const small = await dev.until(() => {
			const frame = dev.tab();
			return frame.id === smallID && frame.doc.querySelector("svg.graph .node") && frame;
		}, 8000, "single-paper tab");
		const page = small.page.CitationGraphPage.app;
		dev.call(small, "select", [sourceID]);
		const references = small.doc.querySelector('[data-go="cites"]');
		if (!references?.textContent.includes("0 here")) throw Error("Local count is ambiguous");
		await chooseDestination(dev, small, 'menuitem[label*="Malmi"]', '[data-go="cites"]');
		await inLibrary(referenceID);
		if (!page.selected.has(sourceID)) throw new Error("Left the original graph without its selection");
		const pane = win.ZoteroPane;
		const toolbar = pane.libraryView ? pane.libraryView.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
		const back = await dev.until(() => toolbar.querySelector(".citation-graph-back:not([hidden])"), 4000, "return button in the library");
		back.dispatchEvent(new win.Event("command"));
		await dev.until(() => win.Zotero_Tabs.selectedID === small.id && page.selected.has(sourceID), 4000, "single-paper tab again");
		await chooseCitationRow(dev, small, referenceID);
		await inLibrary(referenceID);
	});
}

function sendMouse(win, type, x, y) {
	const clickCount = type === "mousemove" ? 0 : 1;
	if (win.synthesizeMouseEvent) {
		win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount, inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE }, { isDOMEventSynthesized: true });
	}
	else win.windowUtils.sendMouseEvent(type, x, y, 0, clickCount, 0);
}

async function chooseCitationRow(dev, tab, id) {
	const { details } = dev.plugin._tabs.get(tab.id);
	const row = await dev.until(() => details.querySelector(`.citation-graph-section .row[data-item="${id}"] .box`), 6000, "Citations row in the item pane");
	dev.mouse(row);
}

/** Drive the real native popup, including its command and popuphidden events. */
async function chooseReference(dev, tab) {
	await chooseDestination(dev, tab, 'menuitem[label*="Malmi"], menuitem[label*="Encode, Tag, Realize"]');
}

async function chooseDestination(dev, tab, selector, button = "#paper-go") {
	const control = await dev.until(() => tab.doc.querySelector(button), 8000, button);
	// A native popup may close between polling intervals as Zotero moves
	// focus into the item pane. Choose from the menu as soon as it opens.
	let chosen;
	const choose = event => {
		const popup = event.target;
		const item = popup.querySelector(selector);
		if (!item || chosen) return;
		chosen = popup;
		item.dispatchEvent(new dev.win.Event("command"));
		popup.hidePopup();
	};
	dev.win.addEventListener("popupshown", choose, true);
	try {
		dev.mouse(control);
		await dev.until(() => chosen, 5000, "navigation menu for " + selector);
		await dev.until(() => !chosen.isConnected, 4000, "dismissed navigation menu");
	}
	finally {
		dev.win.removeEventListener("popupshown", choose, true);
	}
}
