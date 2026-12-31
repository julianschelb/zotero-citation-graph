/* Toolbar, panel and reader journeys using a real Zotero item tree. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { items, collection } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	await dev.resize(1660, 960);
	Zotero.Prefs.set("recursiveCollections", true);
	await dev.selectCollection(collection);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const panel = plugin._libraryPanes.get(view);
	const layout = panel.layout;
	const library = plugin._libraryReaders.get(view);
	const table = view.itemsView;
	const reader = () => library.reader;
	const [paper, other, next] = items.filter(item => item.getAttachments().length);
	const bare = items.find(item => !item.getAttachments().length);
	const toolbar = view.getElement ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
	const graph = toolbar.querySelector(".citation-graph-tb");
	const pdf = toolbar.querySelector(".citation-graph-tb-pdf");
	const command = button => button.dispatchEvent(new win.Event("command"));
	const check = (condition, reason) => { if (!condition) throw Error(reason); };
	const use = (id, goal, run) => dev.use(id, "Keyboard and small-screen user", goal, run);
	const wait = (fn, goal) => dev.until(fn, 10000, goal);
	const capture = async name => {
		const left = graph.getBoundingClientRect(), right = pdf.getBoundingClientRect();
		const region = { x: left.x - 6, y: left.y - 3, width: right.right - left.x + 12, height: left.height + 6 };
		await dev.shot(name, { element: { getBoundingClientRect: () => region }, scale: 3 });
		return [graph, pdf].map(button => {
			const style = win.getComputedStyle(button);
			return { pressed: button.getAttribute("aria-pressed"), background: style.backgroundColor, fill: style.fill, focus: button.tabIndex };
		});
	};
	const stroke = (button, key) => button.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
	const state = dev.report.toolbar = {};
	await use("W01", "Identify which panes are open without moving the pointer", async act => {
		await act("Choose a paper and find both toolbar buttons", async () => {
			await table.selectItem(paper.id);
			for (const button of [graph, pdf]) check(button.getAttribute("aria-label") && button.getAttribute("tooltiptext"), "Missing name or tooltip");
			state.closed = await capture("toolbar-closed");
		});
		await act("Open the graph from the library toolbar", async () => {
			command(graph);
			await wait(() => panel.entry?.activeView, "library graph");
			state.graph = await capture("toolbar-graph");
		});
		await act("Open a PDF beside the graph and check the two buttons", async () => {
			command(pdf);
			await wait(() => reader()?.displayed === paper.id, "PDF of the selected paper");
			state.both = await capture("toolbar-both");
			check(state.both[0].fill === state.both[1].fill, "The pressed buttons use different colours");
			for (const [index, closed] of state.closed.entries()) {
				const active = state.both[index];
				check(closed.background !== active.background && closed.fill !== active.fill, "No visible pressed state for button " + index);
				check(closed.pressed === "false" && active.pressed === "true", "No accessible pressed state for button " + index);
			}
		});
	});
	await use("W02", "Compare papers while keeping one PDF in place", async act => {
		await act("Keep the open PDF", async () => {
			reader().keep.click();
			check(reader().keep.getAttribute("aria-pressed") === "true", "Keep This PDF has no pressed state");
		});
		await act("Compare a different record", async () => {
			await table.selectItem(other.id);
			check(reader().displayed === paper.id, "The kept PDF changed");
		});
		await act("Resume following the current record", async () => {
			reader().keep.click();
			await wait(() => reader().displayed === other.id, "current PDF after unpinning");
		});
	});
	await use("W03", "Skim quickly and stop at the right PDF", async act => {
		await act("Move rapidly through the list", async () => {
			for (const item of [paper, next, other, bare, next]) await table.selectItem(item.id);
			await wait(() => reader().displayed === next.id, "last selection");
		});
		await act("Clear selection without losing the reading position", async () => {
			table.selection.clearSelection();
			await wait(() => !table.getSelectedItems().length && reader().displayed === next.id, "last PDF");
		});
	});
	await use("W04", "Recognise an unavailable file and resume reading", async act => {
		await act("Select a record without a PDF", async () => {
			await table.selectItem(bare.id);
			await wait(() => reader().paper?.id === bare.id && !reader().message.hidden && reader().message.textContent.includes("no PDF"), "reason");
			check(reader().keep.disabled && reader().open.disabled, "Actions for a missing PDF are enabled");
		});
		await act("Choose a record with a file", async () => {
			await table.selectItem(other.id);
			await wait(() => reader().displayed === other.id && !reader().open.disabled, "normal reader");
		});
	});
	await use("W05", "Make more room for the graph using the keyboard", async act => {
		await act("Choose the layout beside the list", async () => {
			layout.beside.click();
			await wait(() => layout.effectiveLayout === "beside", "beside");
		});
		await act("Narrow the item list with the left arrow", async () => {
			const handle = layout.listDivider, width = handle.track.size;
			handle.focus();
			stroke(handle, "ArrowLeft");
			check(handle.track.size < width && handle.getAttribute("aria-valuenow") === String(handle.track.size), "List did not narrow");
		});
	});
	await use("W06", "Read above the panel instead of beside it", async act => {
		await act("Place the panel below the list", async () => {
			layout.below.click();
			await wait(() => layout.effectiveLayout === "below", "below");
		});
		await act("Give the list more rows", async () => {
			const handle = layout.listDivider, height = handle.track.size;
			stroke(handle, "ArrowDown");
			check(handle.track.size > height, "List did not grow");
		});
	});
	await use("W07", "Keep reading as space runs out", async act => {
		await act("Choose the side layout again", async () => {
			layout.beside.click();
			await wait(() => layout.effectiveLayout === "beside", "beside");
		});
		await act("Shrink the window and find out why the layout changed", async () => {
			await dev.resize(1040, 780);
			check(layout.effectiveLayout === "below" && layout.beside.disabled && layout.beside.title.includes("Widen"), "Missing explanation");
			await dev.shot("narrow-panel", { element: layout.root, scale: 3 });
		});
	});
	await use("W08", "Switch between the graph and an empty Canvas without a mouse", async act => {
		await act("Go to the last panel tab", async () => {
			layout.tabs.buttons.graph.focus();
			stroke(layout.tabs.buttons.graph, "End");
			await wait(() => layout.tab === "canvas" && !layout.empty.hidden, "empty Canvas");
			check(layout.openButton.disabled && layout.tabs.buttons.canvas.tabIndex === 0, "Invalid empty Canvas controls");
		});
		await act("Return to the first panel tab", async () => {
			stroke(layout.tabs.buttons.canvas, "Home");
			await wait(() => layout.tab === "graph" && !layout.openButton.disabled, "graph controls");
		});
	});
	await use("W09", "Return to full width and close only the reader", async act => {
		await act("Widen the window", async () => {
			await dev.resize(1660, 960);
			check(layout.effectiveLayout === "beside" && reader().displayed === other.id, "Lost layout or PDF");
		});
		await act("Close the PDF from its own header", async () => {
			reader().closeButton.click();
			await wait(() => !reader(), "PDF closed");
			check(pdf.getAttribute("aria-pressed") === "false" && graph.getAttribute("aria-pressed") === "true", "Wrong toolbar state");
		});
	});
	await use("W10", "Return to a plain list with the same selection", async act => {
		await act("Close the panel", async () => {
			layout.root.querySelector(".cg-library-close").click();
			await wait(() => !layout.root, "panel closed");
			check(graph.getAttribute("aria-pressed") === "false" && table.getSelectedItems()[0].id === other.id, "Lost selection or toggle");
		});
		await act("Refocus the two toggles", async () => {
			for (const button of [pdf, graph]) {
				button.focus();
				check(button.tabIndex >= 0 && win.document.activeElement === button, "Toolbar button outside keyboard order");
			}
		});
	});
}
