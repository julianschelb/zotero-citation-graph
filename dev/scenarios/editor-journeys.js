/* One graph, used in the pane, a full tab and a second main window.
 * Read the file back independently: a page can display edits that it never saved. */
/* global IOUtils, PathUtils, Services, Zotero, atob */
/* exported scenario */
async function captureRestoredRow(dev, tab, row) {
	const owner = tab.win;
	row.scrollIntoView({ block: "nearest" });
	await new Promise(resolve => owner.requestAnimationFrame(() => owner.requestAnimationFrame(resolve)));
	const box = row.getBoundingClientRect();
	const offset = tab.iframe.getBoundingClientRect();
	const rect = new owner.DOMRect(offset.x + box.x, offset.y + box.y, box.width, box.height);
	const bitmap = await owner.browsingContext.currentWindowGlobal.drawSnapshot(rect, 3, "rgb(128,128,128)");
	const canvas = owner.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	canvas.getContext("2d").drawImage(bitmap, 0, 0);
	bitmap.close();
	const data = atob(canvas.toDataURL("image/png").split(",")[1]);
	await IOUtils.write(PathUtils.join(dev.out, "restored-row.png"), Uint8Array.from(data, c => c.charCodeAt(0)));
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const { items, collection } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const paper = items[0];
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 10000, label);
	const tabs = win.Zotero_Tabs;
	const library = tabs.selectedID;
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const panel = plugin._libraryPanes.get(view);
	const panelGraph = () => panel.entry;
	const full = id => () => plugin._tabs.get(id);
	const shared = (id, goal, run) => dev.use(id, "Two windows", goal, run);
	let other, graphTab, secondGraph;

	// After a handover the host may have replaced the frame. Never keep a content
	// object from the previous page or mistake a visible, resting copy for an editor.
	const frame = surface => dev.frame(surface().iframe);
	const app = surface => frame(surface).page?.CitationGraphPage?.app;
	const find = (surface, selector) => frame(surface).doc.querySelector(selector);
	const ownsFile = surface => surface() && !surface().closed && !surface().suspended && plugin.editors.edits(surface());
	const editable = (surface, ready, label) => wait(() => ownsFile(surface) && app(surface)?.view && ready(), label);
	const stored = surface => wait(() => app(surface).edit === app(surface).saved && !app(surface).failedSave, "automatic save");
	async function arrange() {
		await shared("E01", "Open the graph of a selected collection", async act => {
			await act("Select a paper and open the collection graph", async () => {
				await dev.selectCollection(collection);
				await view.itemsView.selectItem(paper.id);
				panel.open();
				await editable(panelGraph, () => panel.entry.activeView && app(panelGraph).nodes.length === items.length, "collection graph");
			});
		});
	}

	async function focus(target) {
		target.focus();
		const name = target === win ? "original window" : "second window";
		try {
			await wait(() => Services.focus.activeWindow === target, name + " in front");
		}
		catch (error) {
			throw Error(error.message + " " + JSON.stringify({
				active: Services.focus.activeWindow?.location?.href || null, doc: target.document.hasFocus(),
				main: Zotero.getMainWindow() === target, focused: Services.focus.focusedWindow?.top === target
			}));
		}
	}

	async function openWindow() {
		const before = new Set(plugin._windows);
		// In Zotero 8 to 10 openMainWindow does not return the new window.
		Zotero.openMainWindow();
		other = await dev.until(() => [...plugin._windows].find(candidate => !before.has(candidate) && !candidate.closed
			&& candidate.Zotero_Tabs && (candidate.ZoteroPane?.libraryView || candidate.ZoteroPane)?.itemsView),
			20000, "second main window");
		await focus(other);
	}

	// All three graph copies have to agree even when focus moves before autosave.
	const graphReady = (surface, layers = {}) => editable(surface, () => {
		const state = app(surface).state;
		return state && app(surface).nodes.length === items.length
			&& Object.entries(layers).every(([name, value]) => state.layers[name] === value);
	}, "graph editor with layers " + JSON.stringify(layers));
	const toggle = (surface, name) => {
		const before = app(surface).state.layers[name];
		if (surface === panelGraph) app(surface).command("layer", name);
		else find(surface, '[data-layer="' + name + '"]').click();
		check(app(surface).state.layers[name] === !before, "The relation did not toggle");
		return !before;
	};

	async function compareGraphs() {
		const expected = {};
		await shared("E02", "Compare two relations across three copies of a graph", async act => {
			await act("Restore the collection graph behind its pane", async () => {
				await graphReady(panelGraph);
				graphTab = full(await plugin.openGraph(panelGraph().scope, { win, select: false }));
				await wait(() => app(graphTab)?.view && app(graphTab).nodes.length === items.length, "background graph tab");
				check(ownsFile(panelGraph) && !ownsFile(graphTab), "The restored tab took over the collection");
			});
			await act("Show shared authors and switch to the graph tab", async () => {
				expected.coauthor = toggle(panelGraph, "coauthor");
				tabs.select(graphTab().tabID);
				await graphReady(graphTab, expected);
			});
			await act("Open the same collection graph in the other window", async () => {
				await openWindow();
				secondGraph = full(await plugin.openGraph(panelGraph().scope, { win: other }));
				await graphReady(secondGraph, expected);
				check(secondGraph().win === other && !ownsFile(graphTab), "The second graph did not take over");
			});
			await act("Choose a paper to keep open in the second graph", async () => {
				find(secondGraph, '#papers [data-item="' + paper.id + '"]').click();
				await wait(() => secondGraph().details.item?.id === paper.id && app(secondGraph).selected.has(String(paper.id)),
					"second graph and sidebar show the chosen paper");
			});
			await act("Add shared references and return to the first window", async () => {
				expected.coupling = toggle(secondGraph, "coupling");
				await focus(win);
				await graphReady(graphTab, expected);
			});
			await act("Inspect both changes in the library pane", async () => {
				tabs.select(library);
				await graphReady(panelGraph, expected);
			});
			await act("Check the settled author labels and icons after switching windows", async () => {
				const result = await dev.inspectLabels(panelGraph().iframe);
				await dev.shot("editor-shared-graph");
				await dev.shot("editor-labels", { element: panelGraph().iframe, scale: 3 });
				check(result.visible > 0 && !result.collisions.length, "Overlapping graph labels: " + JSON.stringify(result));
			});
		});
		await shared("E03", "Keep a final graph change when closing a window", async act => {
			// Seed 7, action 23. Make the other window reload a real edit
			// while the list and the second graph have different selections.
			await act("Clear the first list and change a shared relation", async () => {
				view.itemsView.selection.clearSelection();
				await wait(() => app(panelGraph).selected.size === 0, "empty list selection");
				expected.coauthor = toggle(panelGraph, "coauthor");
				await stored(panelGraph);
			});
			await act("Focus the other graph again", async () => {
				await focus(other);
				await graphReady(secondGraph, expected);
				const tab = secondGraph();
				const row = find(secondGraph, '#papers [data-item="' + paper.id + '"]');
				await captureRestoredRow(dev, tab, row);
				check(row.getAttribute("aria-selected") === "true", "The chosen row is no longer highlighted");
				check([...app(secondGraph).selected].join() === String(paper.id) && tab.selected.join() === String(paper.id)
					&& tab.details.item?.id === paper.id, "The reloaded graph lost its own selection");
			});
			await act("Change citation visibility and immediately close the second window", async () => {
				expected.citation = toggle(secondGraph, "citation");
				other.close();
				await wait(() => !plugin._windows.has(other) && !secondGraph(), "second window released");
				await focus(win);
				await graphReady(panelGraph, expected);
				await stored(panelGraph);
				const file = await IOUtils.readJSON(panelGraph().session.desk.file);
				for (const [name, value] of Object.entries(expected)) check(file.layers[name] === value, "The saved graph lost " + name);
			});
			await act("Check the surviving graph tab", async () => {
				tabs.select(graphTab().tabID);
				await graphReady(graphTab, expected);
				tabs.close(graphTab().tabID);
				await graphReady(panelGraph, expected);
				check(!graphTab(), "A closed tab is still registered");
			});
		});
	}

	try {
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.resize(1660, 940);
		await arrange();
		await compareGraphs();
	}
	finally {
		if (other && !other.closed) other.close();
		win.focus();
		Zotero.Prefs.clear("recursiveCollections");
	}
}
