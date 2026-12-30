/* Test both library arrangements in a disposable Zotero profile. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));
	const other = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize"));
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 6500, label);
	try {
		const { view, panel, frame, app, library } = await dev.openLibraryPane(collection, paper);
		const table = view.itemsView;
		const reader = library.reader;
		const tab = win.Zotero_Tabs.selectedID;
		const row = () => table.getSelectedItems()[0];
		const page = () => dev.frame(panel.entry.iframe).page?.CitationGraphPage?.app;
		const selected = item => app.selected.size === 1 && app.selected.has(String(item.id));
		const cell = panel.tree.querySelector(".cg-library-colour[data-item-id]");
		check(app.nodes.length === items.length && selected(paper), "Native list and graph differ at startup");
		check(cell?.title && cell.firstElementChild.style.backgroundColor, "Missing colour marker");
		check(!frame.doc.getElementById("sidebar")?.clientWidth, "Duplicate list");
		dev.ok("library graph", { size: app.nodes.length, count: panel.entry.resultIDs.size });

		// The collection graph and PDF stay open when the paper sidebar clears.
		const pane = view.itemPane || view.getElement?.("zotero-item-pane") || win.document.getElementById("zotero-item-pane");
		table.selection.clearSelection();
		await wait(() => !app.selected.size && pane.mode === "message", "Cleared library selection");
		await dev.wait(350);
		check(!pane.querySelector(".cg-collection-preview"), "Unexpected graph under the native item count");
		check(page() === app && app.nodes.length === items.length && library.reader === reader, "Clearing replaced the workspace");
		await dev.shot("library-empty-selection", { scale: 1 });

		await table.selectItem(paper.id);
		const details = await wait(() => {
			const current = pane.querySelector("item-details");
			return selected(paper) && current?.item?.id === paper.id && current;
		}, "Restored paper selection");
		await details.scrollToPane(plugin._previewPaneID, "instant");
		const section = await wait(() => {
			const preview = details.getEnabledPane(plugin._previewPaneID);
			const focus = preview?.querySelector(".cg-mini-node.focus");
			return focus?.dataset.item === String(paper.id) && focus.getBoundingClientRect().width && preview;
		}, "Paper preview beside the collection graph");
		await dev.shot("paper-preview", { element: section });
		await dev.shot("library-selected-paper", { scale: 1 });
		dev.ok("independent paper preview");

		// Neither divider may move the Reader or replace the original item tree.
		for (const layout of ["beside", "below"]) {
			panel.layout.root.querySelector(".cg-" + layout).click();
			await dev.wait(300);
			const divider = panel.layout.listDivider;
			const before = divider.track.size;
			const key = layout === "beside" ? "ArrowRight" : "ArrowDown";
			divider.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, key }));
			check(divider.track.size !== before, "Keyboard divider did not move");
			for (const name of ["graph", "timeline", "desk"]) {
				await dev.click(frame, '.views [data-view="' + name + '"]');
				check(panel.entry.activeView === name && panel.layout.effectiveLayout === layout, "Expected " + name + " " + layout);
				const list = panel.tree.getBoundingClientRect();
				const drawing = panel.layout.root.getBoundingClientRect();
				const pdf = reader.root.getBoundingClientRect();
				check(layout === "beside" ? list.right <= drawing.left : list.bottom <= drawing.top, "Pane overlaps list");
				check(drawing.width > 240 && drawing.height > 180 && drawing.right <= pdf.left && pdf.width > 260, "Hidden pane or PDF");
				check(library.reader === reader && table === view.itemsView, "Native view was replaced");
				await dev.shot(name + "-" + layout, { scale: 1 });
			}
		}
		dev.ok("views and layouts");

		for (const name of ["graph", "timeline", "desk"]) {
			await dev.click(frame, '.views [data-view="' + name + '"]');
			const generation = app.lastSequence;
			await table.selectItem(other.id);
			await wait(() => selected(other), name + " did not follow row selection");
			if (name === "desk") dev.call(frame, "select", [String(paper.id)]);
			else {
				const node = frame.doc.querySelector('.node[data-item="' + paper.id + '"]');
				for (const type of ["pointerdown", "pointerup"]) {
					node.dispatchEvent(new frame.win.PointerEvent(type, { bubbles: true, button: 0, pointerId: 7 }));
				}
			}
			await wait(() => row()?.id === paper.id, "Native selection did not follow " + name);
			// The PDF follows the paper chosen in the drawing as it follows the list.
			await wait(() => reader.displayed === paper.id, "PDF did not follow " + name);
			check(generation === app.lastSequence, "Selection rebuilt the view");
		}
		await table.selectItem((await paper.getBestAttachment()).id);
		await wait(() => selected(paper) && row()?.parentID === paper.id, "Attachment lost its selection");
		await table.selectItems([paper.id, other.id]);
		await wait(() => app.selected.size === 2, "Native multiple selection");
		// An explicit page from the Desk should open in the current Reader.
		const pdfPage = () => reader.native?._internalReader?._state.primaryViewStats?.pageIndex;
		await panel.entry.iframe._cgHost.openPDF(String(paper.id), 1);
		await wait(() => pdfPage() === 1, "Second page of the paper");
		await panel.entry.iframe._cgHost.openPDF(String(paper.id), 0);
		await wait(() => pdfPage() === 0, "First page of the paper");
		dev.ok("linked selection");

		// Capture Zotero's own drag flavour on the in-process browser boundary.
		const transfer = new win.DataTransfer();
		transfer.setData("zotero/item", paper.id + "," + other.id);
		frame.doc.querySelector(".scratch").dispatchEvent(new win.DragEvent("drop", {
			dataTransfer: transfer, clientX: 180, clientY: 180,
			bubbles: true, cancelable: true, view: frame.win
		}));
		await wait(() => app.view.canvas.cards.length === 2, "Desk drop");
		await table.selectItem(other.id);
		await wait(() => selected(other), "Desk selection");
		await dev.wait(350);
		await dev.shot("desk-cards", { scale: 1 });
		panel.layout.root.querySelector(".cg-library-open").click();
		const full = await wait(() => dev.tab()?.page.CitationGraphPage?.app?.view?.canvas && dev.tab(), "Desk in full tab");
		const canvas = full.page.CitationGraphPage.app.view.canvas;
		check(canvas.cards.length === 2 && full.page.CitationGraphPage.app.selected.has(String(other.id)), "Lost cards or selection");
		canvas.addNote();
		await wait(() => canvas.cards.length === 3, "Full tab note");
		const editor = full.doc.querySelector('[contenteditable="true"]');
		editor.textContent = "Compare these edits";
		editor.dispatchEvent(new full.win.Event("input", { bubbles: true }));
		win.Zotero_Tabs.select(tab);
		await wait(() => page()?.view?.canvas?.cards.some(card => card.text === "Compare these edits"), "Full tab edits missing");
		check(library.reader === reader, "Open in Tab discarded the PDF");
		dev.ok("Desk transfer");

		await table.setFilter("search", "GECToR");
		await wait(() => page()?.nodes.length > 0 && page().nodes.length < items.length, "Filtered graph");
		check(page().nodes.length === plugin.topLevel(table.getSortedItems()).length, "Filter result mismatch");
		const expand = async (target, count) => {
			await table.selectItem(target.id);
			await wait(() => page().selected.has(String(target.id)), "Selection before expanding");
			panel.layout.root.querySelector(".cg-library-open").click();
			await wait(() => {
				const active = dev.tab()?.page?.CitationGraphPage?.app;
				return win.Zotero_Tabs.selectedID === full.id && active?.nodes.length === count
					&& active.selected.has(String(target.id)) && !!active.view?.canvas;
			}, "Reusing full tab with " + count + " matching items");
			await dev.wait(400);
			win.Zotero_Tabs.select(tab);
			await dev.wait(450);
			await wait(() => page()?.view?.canvas && page().nodes.length === count, "Returning to the native results");
		};
		await expand(paper, page().nodes.length);
		await table.setFilter("search", "");
		await wait(() => page()?.nodes.length === items.length, "Restoring unfiltered graph");
		await expand(other, items.length);
		await table.setFilter("search", "Unmatched search 98765432");
		await wait(() => page()?.nodes.length === 0 && panel.entry.resultIDs.size === 0, "Empty results");
		await table.setFilter("search", "");
		await wait(() => page()?.nodes.length === items.length, "Clearing empty search");
		// Expanding either diagram must retain its settings and stay in the
		// original full tab, even after the library filters have changed.
		for (const name of ["graph", "timeline"]) {
			const source = dev.frame(panel.entry.iframe);
			await dev.click(source, '.views [data-view="' + name + '"]');
			if (name === "graph") {
				dev.call(source, "command", "layout", "wheel");
				dev.call(source, "command", "colour", "topic");
				dev.call(source, "command", "layer", "coauthor");
			}
			panel.layout.root.querySelector(".cg-library-open").click();
			await wait(() => {
				const state = full.page?.CitationGraphPage?.app?.state;
				const entry = plugin._tabs.get(full.id);
				return win.Zotero_Tabs.selectedID === full.id && !entry?.suspended &&
					state?.view === name && state.graph.layout === "wheel" && state.colorBy === "topic" && state.layers.coauthor;
			}, "Preserving settings in " + name);
			win.Zotero_Tabs.select(tab);
			await dev.wait(550);
			await wait(() => page()?.state?.view === name && panel.entry.activeView === name, "Return from " + name);
		}
		await dev.click(dev.frame(panel.entry.iframe), '.views [data-view="desk"]');
		await dev.selectCollection(Zotero.Collections.get(paper.getCollections()[0]));
		await wait(() => page()?.nodes.length > 0 && page().nodes.length < items.length, "Subcollection");
		check(page().view.canvas.cards.length === 0, "Desk data leaked across collections");
		await dev.selectCollection(collection);
		await wait(() => page()?.view?.canvas?.cards.length === 3, "Restoring collection Desk");
		dev.ok("collection change");

		panel.layout.setLayout("beside");
		await dev.resize(1200, 850);
		await wait(() => panel.layout.effectiveLayout === "below", "Stacked fallback");
		await dev.shot("narrow", { scale: 1 });
		await dev.resize(1800, 960);
		await wait(() => panel.layout.effectiveLayout === "beside", "Restoring preferred layout");
		panel.layout.setLayout("below");
		panel.layout.root.querySelector(".cg-library-close").click();
		await wait(() => !panel.entry && !panel.layout.root, "Close library pane");
		check(!panel.tree.querySelector(".cg-library-colour[aria-label]") && reader.root.isConnected, "Close left colours or removed PDF");
		panel.button.dispatchEvent(new win.Event("command", { bubbles: true }));
		await wait(() => panel.entry && page()?.view?.canvas?.cards.length === 3, "Reopen Desk from toolbar");
		check(panel.layout.effectiveLayout === "below", "Layout lost on reopen");
		library.close();
		await wait(() => !reader.root.isConnected, "Finishing the PDF save");
		check(panel.entry.iframe.isConnected, "Closing PDF removed the Desk");
		panel.close();
		if (dev.restartPlugin) {
			panel.open();
			await wait(() => page()?.view?.canvas, "Desk before plugin restart");
			dev.report.restarted = true;
			const updated = await dev.restartPlugin();
			await wait(() => updated._libraryPanes.has(view), "Re-register library controls");
			check(!panel.layout.root && !panel.tree.closest(".cg-library-grid"), "Pane survived restart");
		}
		dev.ok("close and reopen");
	}
	catch (error) {
		await dev.shot("failure", { scale: 1 });
		throw Error(error.message + " " + error.stack);
	}
}
