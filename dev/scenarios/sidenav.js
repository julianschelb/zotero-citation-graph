/* Exercise Zotero's own sidebar buttons in a disposable profile. */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1440, 900);
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	await plugin.openGraph({ type: "collection", id: collection.id });
	const graph = await dev.until(() => dev.tab()?.page.CitationGraphPage?.app.view && dev.tab());
	const paper = items.find(it => it.getField("title").startsWith("GECToR"));
	const other = items.find(it => it.id !== paper.id);

	// A graph tab and a canvas tab each have an item pane and section icons of their own.
	const sidebar = (tab) => {
		const entry = plugin._tabs.get(tab.id);
		const { deck, details, message, pane, sidenav } = entry;
		const select = async (...papers) => {
			const ids = papers.map(it => String(it.id));
			dev.call(tab, "select", ids);
			await dev.until(() => entry.selected.join() === ids.join() && (ids.length === 1
				? deck.selectedPanel === details && details.item.id === papers[0].id
				: deck.selectedPanel === message), 5000, "selection in sidebar");
		};
		const button = id => [...sidenav.querySelectorAll(".btn[data-pane]")].find(el => el.dataset.pane === id);
		// Dispatch at the actual screen position. A direct DOM click bypasses
		// Zotero's pointer-events rule for disabled buttons.
		const position = id => {
			const icon = button(id);
			if (!icon || icon.hasAttribute("disabled")) throw Error("Missing or disabled icon for " + id);
			const rect = icon.getBoundingClientRect();
			const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
			if (win.document.elementFromPoint(x, y) !== icon) throw Error("Cannot click " + id);
			return { x, y };
		};
		const click = async id => {
			const { x, y } = position(id);
			for (const type of ["mousedown", "mouseup"]) {
				if (win.synthesizeMouseEvent) {
					win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1, inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE }, { isDOMEventSynthesized: true });
				}
				else win.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
			}
			await dev.until(() => {
				const section = details.getEnabledPane(id);
				const box = section.getBoundingClientRect();
				return !pane.collapsed && box.height && Math.abs(box.top - section.parentElement.getBoundingClientRect().top) < 2;
			}, 4000, "scroll to " + id);
			// Let Zotero finish the smooth scroll before the next click.
			await dev.wait(250);
		};
		// Every section of the paper has an icon that can be clicked.
		const icons = () => {
			for (const section of details.getEnabledPanes()) position(section.dataset.pane);
		};
		// The pane starts collapsed and opens at the section whose icon is clicked.
		const openFromAttachments = async () => {
			if (!pane.collapsed) await dev.call(tab, "command", "pane");
			await select(paper);
			await click("attachments");
			if (details.pinnedPane === plugin._paneID) throw Error("Citations overrode an explicit section choice");
		};
		return { deck, details, select, button, click, icons, openFromAttachments };
	};

	const side = sidebar(graph);
	await side.openFromAttachments();
	dev.ok("open a collapsed sidebar from Attachments");
	for (const [view, target] of [["graph", "libraries-collections"], ["timeline", "tags"]]) {
		await dev.call(graph, "command", "view", view);
		side.icons();
		await side.click("info");
		await side.click(target);
		dev.ok(view + " section icons");
	}

	// The canvas opens in a tab of its own. Its pane starts as the graph's did.
	const canvas = await dev.openCanvas(items, "Sidebar");
	const board = sidebar(canvas);
	await board.openFromAttachments();
	await board.select(other);
	canvas.app.view.canvas.addPaper(canvas.app.byID.get(String(paper.id)));
	const card = canvas.doc.querySelector(".scratch-paper header");
	card.dispatchEvent(new canvas.win.PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 7 }));
	card.dispatchEvent(new canvas.win.PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 7 }));
	await dev.until(() => board.details.item?.id === paper.id && board.deck.selectedPanel === board.details, 5000, "canvas selection in item pane");
	board.icons();
	await board.click("info");
	await board.click(plugin._paneID);
	dev.ok("canvas section icons");
	// Citations showed this paper before another one passed while the section was out of view.
	await dev.until(() => board.details.querySelector(".citation-graph-section .row"), 4000, "citations of the paper");
	dev.ok("citations after returning to a paper");
	await dev.shot("sidebar-citations");

	// First in the canvas tab, then in the graph tab that was left on Timeline.
	for (const [tab, pane] of [[canvas, board], [graph, side]]) {
		win.Zotero_Tabs.select(tab.id);
		await dev.until(() => win.Zotero_Tabs.selectedID === tab.id && tab.iframe.getBoundingClientRect().width, 5000, "visible tab");
		for (const selection of [[], [paper, other]]) {
			await pane.select(...selection);
			if (!pane.button("info").hasAttribute("disabled")) throw Error("Active item icon without a single paper");
			await pane.select(paper);
			await pane.click("info");
			await pane.click("related");
		}
	}
	dev.ok("clear, select several and reselect");
}
