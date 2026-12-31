/* One board and one graph, used in the pane, a full tab and a second main window.
 * Read the files back independently: a page can display edits that it never saved. */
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
	const panelBoard = () => panel.canvas;
	const panelGraph = () => panel.entry;
	const full = id => () => plugin._tabs.get(id);
	const spatial = (id, goal, run) => dev.use(id, "Spatial thinker", goal, run);
	const shared = (id, goal, run) => dev.use(id, "Two windows", goal, run);
	let board, file, other, canvasTab, graphTab, secondBoard, secondGraph;

	// After a handover the host may have replaced the frame. Never keep a content
	// object from the previous page or mistake a visible, resting copy for an editor.
	const frame = surface => dev.frame(surface().iframe);
	const app = surface => frame(surface).page?.CitationGraphPage?.app;
	const canvas = surface => app(surface)?.view?.canvas;
	const find = (surface, selector) => frame(surface).doc.querySelector(selector);
	const controls = selector => find(panelBoard, selector);
	const tool = id => controls('[data-tool="' + id + '"]').click();
	const card = (surface, kind) => canvas(surface)?.cards.find(piece => piece.kind === kind);
	const ownsFile = surface => surface() && !surface().closed && !surface().suspended && plugin.editors.edits(surface());
	const editable = (surface, ready, label) => wait(() => ownsFile(surface) && app(surface)?.view && ready(), label);
	const stored = surface => wait(() => app(surface).edit === app(surface).saved && !app(surface).failedSave, "automatic save");
	const disk = async () => (await IOUtils.readJSON(file)).desk.canvas;
	const memo = state => state.cards.find(piece => piece.kind === "note");
	const boardReady = (surface, text) => editable(surface, () => {
		return card(surface, "note")?.text === text && find(surface, ".scratch-note .note-text")?.textContent === text;
	}, "the editor shows " + text);

	// Compare geometry and connections as well as text across each save or reload.
	const arrangement = state => JSON.stringify({
		cards: state.cards.map(({ id, kind, key, page, x, y, w, h }) => [id, kind, key, page, x, y, w, h]),
		links: state.links.map(({ from, to }) => [from, to])
	});
	let layout;
	async function verifyBoard(surface, expected) {
		await boardReady(surface, expected);
		// Ctrl+Enter uses the normal save RPC. A focus change sends its final
		// snapshot synchronously and never receives that RPC's acknowledgement.
		// Check the host's committed revision, then independently read the file.
		await wait(() => {
			const desk = surface().session.desk;
			const state = desk.lastSaved && JSON.parse(desk.lastSaved).desk.canvas;
			return !app(surface).failedSave && !desk.conflict && memo(state)?.text === expected && arrangement(state) === layout;
		}, "the committed board with " + expected);
		const saved = await disk();
		check(memo(saved).text === expected, "The file lost the latest note");
		check(arrangement(saved) === layout && arrangement(canvas(surface)) === layout, "A card, pin or link changed");
		await wait(() => find(surface, ".scratch-page canvas") && find(surface, ".scratch-paper canvas")
			&& find(surface, ".links g path")?.getAttribute("d"), "restored pages and connection");
	}

	function drag(selector, dx, dy) {
		const handle = controls(selector);
		const rect = handle.getBoundingClientRect();
		const scale = canvas(panelBoard).viewport.t.k;
		const pointer = (type, x, y) => handle.dispatchEvent(new (frame(panelBoard).win.PointerEvent)(type, {
			bubbles: true, cancelable: true, pointerId: 7, button: 0,
			clientX: rect.left + rect.width / 2 + x * scale, clientY: rect.top + rect.height / 2 + y * scale
		}));
		pointer("pointerdown", 0, 0);
		pointer("pointermove", dx, dy);
		pointer("pointerup", dx, dy);
	}

	const readPage = page => dev.until(() => controls(".scratch-paper canvas")?.getAttribute("aria-label")
		?.endsWith("page " + page + " of 2"), 12000, "paper displays page " + page);
	const type = (surface, text) => {
		const { win } = frame(surface);
		const field = find(surface, ".scratch-note .note-text");
		if (!field.isContentEditable) field.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true }));
		check(field.isContentEditable, "The note is not editable");
		field.textContent = text;
		field.dispatchEvent(new win.Event("input", { bubbles: true }));
		check(card(surface, "note").text === text, "Typing did not change the note");
		return field;
	};
	const finish = async (surface, key = "Enter") => {
		const { win } = frame(surface);
		const field = find(surface, ".scratch-note .note-text");
		const enter = key === "Enter";
		const event = new win.KeyboardEvent("keydown", {
			bubbles: true, cancelable: true, key, metaKey: enter && Zotero.isMac, ctrlKey: enter && !Zotero.isMac
		});
		field.dispatchEvent(event);
		await dev.until(() => !field.isContentEditable && !find(surface, ".note-tools"), 2000, "end editing via " +
			[event.key, event.metaKey, event.ctrlKey, event.defaultPrevented, field.contentEditable].join(", "));
	};

	const question = "Which edits need a second pass?";
	const revision = "Compare the examples on page two.";
	async function arrange() {
		await spatial("E01", "Start a reading board from a collection", async act => {
			await act("Select a paper and open the collection graph", async () => {
				await dev.selectCollection(collection);
				await view.itemsView.selectItem(paper.id);
				panel.open();
				await editable(panelGraph, () => panel.entry.activeView && app(panelGraph).nodes.length === items.length, "collection graph");
			});
			await act("Create an empty board in the pane", async () => {
				board = await plugin.boards.create(paper.libraryID, "Reading together");
				file = plugin.boards.boardFile(board);
				await dev.paneCanvas(panel, board);
				check(!canvas(panelBoard).cards.length && controls(".scratch-hint").textContent, "Missing empty board prompt");
			});
			await act("Add the selected paper from Zotero", async () => {
				await plugin.addToBoard(board, [paper], win);
				await readPage(1);
				check(card(panelBoard, "paper").key === paper.key, "The card belongs to a different paper");
			});
		});
		await spatial("E02", "Keep a page in sight while reading another", async act => {
			await act("Read the second page", async () => {
				controls('.scratch-pages [aria-label="Next page"]').click();
				await readPage(2);
			});
			await act("Pin the current page", async () => {
				controls('[aria-label="Pin current page"]').click();
				await wait(() => controls(".scratch-page canvas") && card(panelBoard, "page").page === 2, "pinned second page");
			});
			await act("Return to the first page without turning the pin", async () => {
				controls('.scratch-pages [aria-label="Previous page"]').click();
				await readPage(1);
				check(card(panelBoard, "page").page === 2, "The pin followed the paper");
			});
		});
		await spatial("E03", "Make room beside the original paper", async act => {
			await act("Drag the pin independently of the paper", async () => {
				const { x, y } = card(panelBoard, "page");
				const start = card(panelBoard, "paper").x;
				drag(".scratch-page header", 40, 35);
				const pin = card(panelBoard, "page");
				check(Math.abs(pin.x - x - 40) <= 2 && Math.abs(pin.y - y - 35) <= 2, "Pin did not follow the pointer");
				check(start === card(panelBoard, "paper").x, "Moving the pin moved the paper too");
			});
		});
		await spatial("E04", "Try a larger reading size without losing the page", async act => {
			const original = card(panelBoard, "paper").w;
			let wider;
			await act("Resize the paper with its corner handle", async () => {
				drag(".scratch-paper .scratch-resize", 52, 70);
				wider = card(panelBoard, "paper").w;
				check(Math.abs(wider - original - 52) < 3, "The width changed by the wrong amount");
			});
			for (const [command, width] of [["undo", original], ["redo", wider]]) {
				await act(command === "undo" ? "Undo the resize" : "Restore the larger size", async () => {
					tool(command);
					await readPage(1);
					check(card(panelBoard, "paper").w === width && card(panelBoard, "page").page === 2, "Undo history lost size or page");
				});
			}
		});
		await spatial("E05", "Connect a paper to its evidence", async act => {
			await act("Join the two handles from the paper to its pin", async () => {
				controls(".scratch-paper .port").click();
				controls(".scratch-page .port").click();
				await wait(() => controls(".links g path")?.getAttribute("d"), "drawn link");
				const [link] = canvas(panelBoard).links;
				check(link.from === card(panelBoard, "paper").id && link.to === card(panelBoard, "page").id, "Reversed connection");
			});
		});
	}

	async function notes() {
		await spatial("E06", "Write and emphasise a reading question", async act => {
			await act("Create a note and type a question", async () => {
				tool("note");
				type(panelBoard, question);
			});
			await act("Bold the opening words and finish with the keyboard", async () => {
				const text = controls(".note-text").firstChild;
				frame(panelBoard).doc.getSelection().setBaseAndExtent(text, 0, text, 11);
				controls('.note-tools [data-format="bold"]').click();
				await wait(() => card(panelBoard, "note").marks?.[0]?.style === "b", "bold selection");
				await finish(panelBoard);
				await stored(panelBoard);
				check(memo(await disk()).marks?.[0]?.style === "b", "The emphasis was not saved");
				layout = arrangement(canvas(panelBoard));
			});
		});
		await spatial("E07", "Cancel a rewrite of the saved question", async act => {
			await act("Replace the text and wait for autosave", async () => {
				type(panelBoard, "Discard this change");
				await stored(panelBoard);
				check(memo(await disk()).text === "Discard this change", "The live edit was not saved");
			});
			await act("Press Escape after autosave and recover the original formatting", async () => {
				await finish(panelBoard, "Escape");
				await verifyBoard(panelBoard, question);
				check(controls(".note-text b")?.textContent === "Which edits" && memo(await disk()).marks?.length, "Escape lost formatting");
				await dev.shot("editor-reading-board");
			});
		});
		await spatial("E08", "Keep working when the disk fills up", async act => {
			const reason = "The disk is full.";
			const write = plugin.boards.writeState;
			await act("Edit while storage is unavailable and read the save warning", async () => {
				plugin.boards.writeState = function (path, json) {
					if (path === file) throw Error(reason);
					return write.call(this, path, json);
				};
				try {
					type(panelBoard, revision);
					await finish(panelBoard);
					await wait(() => app(panelBoard).failedSave && controls("#save-alert:not([hidden])"), "failed save warning");
					check(controls("#save-alert span").textContent.includes(reason), "The warning omitted the reason");
					check(!controls("#save-retry").hidden && memo(await disk()).text === question, "No retry or previous file lost");
					await dev.shot("editor-save-warning", { element: panel.canvas.iframe, scale: 3 });
					const tools = controls(".scratch-tools").getBoundingClientRect();
					const warning = controls("#save-alert").getBoundingClientRect();
					check(warning.top >= tools.bottom || warning.bottom <= tools.top, "Save warning covers Canvas tools");
					for (const command of controls(".scratch-tools").querySelectorAll("button:enabled")) {
						const box = command.getBoundingClientRect();
						const hit = frame(panelBoard).doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
						check(command.contains(hit), "Hidden by warning: " + command.dataset.tool);
					}
				}
				finally {
					plugin.boards.writeState = write;
				}
			}, { expectedError: reason });
			await act("Free space and retry without typing again", async () => {
				controls("#save-retry").click();
				await stored(panelBoard);
				await verifyBoard(panelBoard, revision);
				check(controls("#save-alert").hidden, "The warning remained after Retry");
			});
		});
	}

	// Hold only the actual board write. Let the host continue to handle focus,
	// further input and the final synchronous snapshot of a closing page.
	async function duringSave(surface, first, final, leave) {
		const write = plugin.boards.writeState;
		let release;
		plugin.boards.writeState = async function (path, json) {
			if (path === file && !release && memo(JSON.parse(json).desk.canvas)?.text === first) {
				await new Promise(resolve => { release = resolve; });
			}
			return write.call(this, path, json);
		};
		try {
			type(surface, first);
			await wait(() => !!release, "the first edit is writing to disk");
			type(surface, final);
			leave();
		}
		finally {
			plugin.boards.writeState = write;
			release?.();
		}
	}

	const summary = "Page two uses a shorter sentence.";
	const correction = "Page two uses a longer sentence.";
	const conclusion = "The change preserves the meaning.";
	async function handovers() {
		await shared("E09", "Continue a pane edit in an existing canvas tab", async act => {
			await act("Open the board behind the library", async () => {
				canvasTab = full(await plugin.openCanvas(board, { win, select: false }));
				await wait(() => card(canvasTab, "note")?.text === revision, "restored board");
				check(tabs.selectedID === library && ownsFile(panelBoard) && !ownsFile(canvasTab), "A background tab took the board");
			});
			await act("Switch tabs while typing in the pane", async () => {
				type(panelBoard, summary);
				tabs.select(canvasTab().tabID);
				await verifyBoard(canvasTab, summary);
				check(!ownsFile(panelBoard), "The library pane still owns the board");
			});
		});
		await shared("E10", "Correct a note while an older edit is still saving", async act => {
			await act("Return to the pane immediately after correcting the sentence", async () => {
				await duringSave(canvasTab, "Check the length.", correction, () => tabs.select(library));
				await verifyBoard(panelBoard, correction);
			});
		});
		await shared("E11", "Close a tab mid-save and reopen it safely", async act => {
			await act("Resume the corrected board in the tab", async () => {
				tabs.select(canvasTab().tabID);
				await verifyBoard(canvasTab, correction);
			});
			await act("Close the tab while replacing the note", async () => {
				const id = canvasTab().tabID;
				await duringSave(canvasTab, "Check the meaning.", conclusion, () => tabs.close(id));
				await wait(() => !plugin._tabs.has(id) && tabs.selectedID === library, "closed canvas tab");
				await verifyBoard(panelBoard, conclusion);
			});
			await act("Open the board again and inspect both pages", async () => {
				canvasTab = full(await plugin.openCanvas(board, { win }));
				await verifyBoard(canvasTab, conclusion);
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

	const translation = "Compare the translation with the source.";
	const answer = "Both translations keep the original tense.";
	async function compareBoards() {
		await shared("E12", "Compare the same board in two Zotero windows", async act => {
			await act("Open a second main window and focus it", openWindow);
			await act("Open the same board alongside the original", async () => {
				secondBoard = full(await plugin.openCanvas(board, { win: other }));
				await verifyBoard(secondBoard, conclusion);
				check(secondBoard().win === other && !ownsFile(canvasTab) && !ownsFile(panelBoard), "Two windows can write the same board");
			});
			await act("Check the count for a paper with a separate page pin", async () => {
				await dev.call(frame(secondBoard), "select", []);
				const { text, deck, message } = secondBoard();
				await wait(() => deck.selectedPanel === message && text.textContent, "one-paper board count");
				await dev.shot("one-paper-count", { element: text, scale: 3 });
				check(text.textContent.trim() === "1 item in this view", "Unexpected one-paper count: " + text.textContent);
			});
		});
		await shared("E13", "Follow a revision without clicking the other window", async act => {
			await act("Edit the saved note in the second window and watch the resting tab", async () => {
				type(secondBoard, translation);
				await finish(secondBoard);
				await verifyBoard(secondBoard, translation);
				await wait(() => find(canvasTab, ".scratch-note .note-text")?.textContent === translation, "resting tab follows the edit");
				check(Services.focus.activeWindow === other && ownsFile(secondBoard), "Refreshing a resting tab stole focus");
			});
		});
		await shared("E14", "Finish a thought in the first window before autosave", async act => {
			await act("Type in the second window and immediately focus the first", async () => {
				type(secondBoard, answer);
				await focus(win);
				await verifyBoard(canvasTab, answer);
				check(!ownsFile(secondBoard), "The window behind still edits the note");
			});
			await act("Return to the original library pane and inspect the saved arrangement", async () => {
				tabs.select(library);
				await verifyBoard(panelBoard, answer);
				await dev.shot("editor-shared-board");
			});
		});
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
		await shared("E15", "Compare two relations across three copies of a graph", async act => {
			await act("Restore the collection graph behind its pane", async () => {
				panel.layout.tabs.buttons.graph.click();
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
				await focus(other);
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
		await shared("E16", "Keep a final graph change when closing a window", async act => {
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
				await wait(() => !plugin._windows.has(other) && !secondGraph() && !secondBoard(), "second window released");
				await focus(win);
				await graphReady(panelGraph, expected);
				await stored(panelGraph);
				const file = await IOUtils.readJSON(panelGraph().session.desk.file);
				for (const [name, value] of Object.entries(expected)) check(file.layers[name] === value, "The saved graph lost " + name);
			});
			await act("Check the surviving graph and board tabs", async () => {
				tabs.select(graphTab().tabID);
				await graphReady(graphTab, expected);
				tabs.select(canvasTab().tabID);
				await verifyBoard(canvasTab, answer);
				tabs.close(graphTab().tabID);
				tabs.close(canvasTab().tabID);
				await graphReady(panelGraph, expected);
				check(!graphTab() && !canvasTab(), "A closed tab is still registered");
			});
		});
	}

	try {
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.resize(1660, 940);
		await arrange();
		await notes();
		await handovers();
		await compareBoards();
		await compareGraphs();
	}
	finally {
		if (other && !other.closed) other.close();
		win.focus();
		Zotero.Prefs.clear("recursiveCollections");
	}
}
