/* global CitationGraph, IOUtils, PathUtils, Zotero */
/* exported scenario */
// Four launches on one profile. An earlier release saves its work, this version
// edits it, the earlier release comes back, then this version reopens its edit. Reuse only the
// isolated test fixture between launches.
//
// A release before 0.10 makes a Desk. This version opens it as a canvas with a file of its
// own, and the earlier release finds its own files as it left them. A release from 0.10 on
// makes a canvas. Both versions then read and write the same file, so the earlier release
// must open what this version saved.
async function scenario(dev) {
	const path = PathUtils.join(dev.out, "expected.json");
	const { plugin } = dev;
	const expected = (await IOUtils.exists(path)) ? await IOUtils.readJSON(path) : null;
	const phase = !expected ? "seed" : expected.version === plugin.version ? "back" : expected.returned ? "reopen" : "upgrade";
	if (phase === "upgrade" || phase === "reopen") dev.report.upgrade = { from: expected.version, to: plugin.version };
	if (phase === "back" && !expected.upgraded) throw Error("A different release must open the work in between");
	const boards = expected ? expected.format === "boards" : !!plugin.boards;
	const run = (boards ? { seed: seedBoard, upgrade: upgradeBoard, back: backBoard } : { seed, upgrade, back })[phase];
	// Preserve non-default settings independently of the files and tab list.
	dev.audit.goal = "Upgrade " + phase;
	// Older installers lack some tooltips. Check the original layout on those
	// launches, and require the improved labels every time the candidate opens.
	dev.audit.previousRelease = phase === "seed" || phase === "back";
	await dev.action(phase === "seed" ? "Change sort order and relation settings" : "Check personal settings", () => {
		const settings = { sectionSort: "title", includeRelated: false };
		for (const [name, value] of Object.entries(settings)) {
			if (phase === "seed") plugin.setPref(name, value);
			if (plugin.pref(name) !== value) throw Error("The " + name + " setting changed");
		}
		if (phase === "upgrade" || phase === "reopen") {
			const sources = plugin.citationSources();
			if (!sources.pdf || !sources.catalogue || !sources.readOnOpen) {
				throw Error("Expected automatic PDF reading with optional online lookup after upgrade");
			}
		}
		dev.report.settings = settings;
	});
	const step = dev.step.bind(dev);
	dev.step = (name, action) => step(name, () => dev.action(name, action));
	if (phase === "reopen") await reopen(dev, expected);
	else await run(dev, path, expected);
	if (dev.report.steps.some(step => !step.ok)) return;
	// The first upgrade takes its picture before it edits the note.
	if (phase !== "upgrade") await inspectBoard(dev, phase, expected || await IOUtils.readJSON(path));
	await checkGraphView(dev, phase);
	await dev.shot("upgrade-" + phase + "-" + plugin.version);
}

// Check the mounted note as well as the saved object. On a rollback to 0.9
// the original Desk remains unedited. Only a separate canvas holds the edit.
async function inspectBoard(dev, phase, expected) {
	const oldDesk = expected.format !== "boards" && (phase === "back" || phase === "seed");
	const edited = phase === "reopen" || phase === "back" && !oldDesk;
	const text = edited ? expected.updated : expected.text;
	await dev.action("Inspect the restored board and its note", async () => {
		const { frame, app } = await page(dev, entry => oldDesk ? entry.scope?.type === "collection" : entry.board, "board");
		dev.win.Zotero_Tabs.select(frame.id);
		const left = Zotero.Items.get(expected.ids[0]);
		if (!left.hasTag("project:translation")) throw Error("Missing Zotero tag");
		const pdfs = app.nodes.filter(node => node.pdf).length;
		if (pdfs !== (oldDesk ? expected.collectionPDFs : expected.cardPDFs)) throw Error("Missing PDF after " + phase);
		const canvas = app.view.canvas;
		if (canvas) {
			await dev.until(() => canvas.root?.clientWidth, 8000, "visible board");
			canvas.fit(false);
			const { note } = canvasParts(canvas, expected, expected.ids[0]);
			const selector = '[data-piece="' + note.id + '"] .note-text';
			await dev.until(() => {
				const label = canvas.root.querySelector(selector);
				return label?.getBoundingClientRect().width && label.textContent === text;
			}, 8000, "visible note " + text);
		}
		dev.report.board = { text, pdfs, tagged: left.key, cards: canvas?.cards.length };
		await dev.shot("board-" + phase + "-" + dev.plugin.version, { scale: 3 });
		if (phase === "reopen" && canvas) {
			const label = canvas.arrows.find(arrow => arrow.label)?.label?.getBoundingClientRect();
			if (!label?.width) throw Error("The connection lost its label");
			for (const card of canvas.root.querySelectorAll(".scratch-card")) {
				const box = card.getBoundingClientRect();
				if (label.left < box.right && label.right > box.left && label.top < box.bottom && label.bottom > box.top) {
					throw Error("The label of a saved connection is underneath a card");
				}
			}
		}
	});
}

// Both upgrade paths include a graph of two selected papers in a second tab.
// Save a non-default view in the old release, then read it in both later launches.
async function checkGraphView(dev, phase) {
	await dev.action(phase === "seed" ? "Leave the selection on Timeline" : "Reopen the saved Timeline", async () => {
		const { frame, app } = await page(dev, entry => !entry.board && entry.scope.type === "items", "selection");
		dev.win.Zotero_Tabs.select(frame.id);
		if (phase === "seed") await dev.call(frame, "command", "view", "timeline");
		await dev.until(() => app.state.view === "timeline" && app.edit === app.saved && !app.failedSave, 10000, "saved Timeline");
		dev.report.selectionView = app.state.view;
	});
}

/** The frame and app of the tab that shows a scope or a board. */
async function page(dev, match, label) {
	return dev.until(() => {
		const open = [...dev.plugin._tabs].find(([, entry]) => match(entry));
		const frame = open && dev.frame(open[1].iframe, open[0]);
		const app = frame?.page?.CitationGraphPage?.app;
		return app?.view && { frame, app, entry: open[1] };
	}, 15000, label);
}

function deskFile(dev, scope) {
	const collection = Zotero.Collections.get(scope.id);
	return PathUtils.join(dev.plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
}

// Releases from 0.9 on save the Desk as a canvas. Earlier ones kept lists, which
// the page imports once.
function canvasParts(canvas, expected, a) {
	const paper = canvas.cards.find(card => card.kind === "paper" && card.key === Zotero.Items.get(Number(a)).key);
	const link = canvas.links.find(entry => entry.label === "Verify statement");
	const note = canvas.cards.find(card => card.id === expected.noteID || card.legacyNoteID === String(expected.noteID));
	return { paper, link, note };
}

async function seed(dev, path) {
	const { plugin } = dev;
	const { items, collection, pdfs } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	if (!pdfs) throw Error("Need a PDF fixture");
	items[0].addTag("project:translation");
	await items[0].saveTx();
	const scopes = [{ type: "collection", id: collection.id }, plugin.scopeForItems(items.slice(0, 2))];
	const expected = { version: plugin.version, scopes, ids: items.slice(0, 2).map(item => item.id), text: "Before upgrade 研究" };
	for (const scope of scopes) await plugin.openGraph(scope);
	await dev.step("seed both tabs", async () => {
		await dev.until(() => plugin._tabs.size === 2, 12000, "two open tabs");
		return plugin.version;
	});
	const { frame: tab, app } = await page(dev, entry => entry.scope.type === "collection", "collection");
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(600);
	const [a, b] = expected.ids.map(String);
	const saved = deskFile(dev, scopes[0]);
	await dev.call(tab, "command", "view", "desk");
	if (app.view?.canvas) {
		expected.format = "canvas";
		const canvas = app.view.canvas;
		const point = (x, y) => dev.into(tab, { x, y });
		canvas.addPaper(app.byID.get(a), false, point(0, 0));
		canvas.addPaper(app.byID.get(b), false, point(350, 0));
		canvas.add("note", dev.into(tab, { text: expected.text, w: 300 }), point(170, 320));
		const [one, two, note] = canvas.cards;
		canvas.connect(one.id, two.id);
		canvas.links.at(-1).label = "Verify statement";
		one.x += 101;
		expected.x = one.x;
		expected.noteID = note.id;
		canvas.save({ cardsChanged: true });
	}
	else {
		expected.format = "lists";
		dev.call(tab, "select", []);
		await dev.call(tab, "command", "desk", "note");
		// A background window may not dispatch blur. Enter the text through
		// the active editor so it can't overwrite the fixture on the next save.
		const editor = tab.doc.querySelector('.note [contenteditable="true"]');
		if (!editor) throw Error("Missing note editor in the original version");
		editor.textContent = expected.text;
		editor.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		app.views.desk.finishNote();
		expected.noteID = String(app.state.desk.notes.at(-1).id);
		app.addLink(a, b, "Verify statement");
		const card = app.views.desk.pos(app.byID.get(a));
		card.x += 101;
		expected.x = card.x;
		app.save();
	}
	// The old release saves on a timer that can be delayed in an inactive
	// window. Verify the fixture on disk before quitting or installing an update.
	const durable = async () => {
		const stored = await IOUtils.readJSON(saved);
		if (stored.view !== "desk") return false;
		if (expected.format === "canvas") {
			const { paper, link, note } = canvasParts(stored.desk.canvas, expected, a);
			return paper?.x === expected.x && !!link && note?.text === expected.text;
		}
		return stored.desk.notes.at(-1)?.text === expected.text && stored.desk.links[0]?.label === "Verify statement"
			&& stored.desk.cards[Zotero.Items.get(Number(a)).key]?.x === expected.x;
	};
	await dev.until(durable, 20000, "saved Desk of the original version");
	await dev.step("board, tags and attachments", async () => {
		if (app.state.view !== "desk") throw Error("The tab is not on its Desk");
		if (!Zotero.Items.get(Number(a)).hasTag("project:translation")) throw Error("Missing Zotero tag");
		if (app.nodes.filter(n => n.pdf).length !== pdfs) throw Error("Wrong PDF count");
		// What the two papers of the Desk hold, for the canvas that shows only them.
		expected.collectionPDFs = pdfs;
		expected.cardPDFs = expected.format === "lists" ? pdfs : [a, b].filter(id => app.byID.get(id).pdf).length;
		return { items: app.nodes.length, pdfs, format: expected.format };
	});
	if (dev.report.steps.some(step => !step.ok)) return;
	await IOUtils.writeJSON(path, expected);
}

async function upgrade(dev, path, expected) {
	const { plugin } = dev;
	const [a, b] = expected.ids.map(String);
	const [collectionScope, selection] = expected.scopes;
	const collection = Zotero.Collections.get(collectionScope.id);
	const key = collection.libraryID + "-C" + collection.key;
	const saved = deskFile(dev, collectionScope);
	const original = await IOUtils.readUTF8(saved);
	// The tab that was left on its Desk comes back as the canvas of that board.
	// The other one is still a graph, and each is listed for its own kind.
	await dev.step("restore both tabs", async () => {
		await dev.until(() => plugin._tabs.size === 2, 12000, "two open tabs");
		const entries = [...plugin._tabs.values()];
		const canvas = entries.find(entry => entry.board);
		if (canvas?.board.legacy !== key || canvas.board.name !== collection.name) throw Error("The Desk did not return as a named canvas");
		if (!entries.some(entry => !entry.board && JSON.stringify(entry.scope) === JSON.stringify(selection))) throw Error("Missing graph tab");
		const graphs = JSON.parse(plugin.pref("openTabs", "[]")), canvases = JSON.parse(plugin.pref("openCanvasTabs", "[]"));
		if (graphs.length !== 1 || graphs[0].type !== "items" || canvases.length !== 1 || canvases[0][1] !== canvas.board.id) {
			throw Error("Tabs are not listed by kind: " + JSON.stringify([graphs, canvases]));
		}
		return { version: plugin.version, canvas: canvas.board.name };
	});
	const { frame: tab, app, entry } = await page(dev, open => open.board, "canvas of the earlier Desk");
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(600);
	const own = plugin.boards.boardFile(entry.board);
	expected.board = { id: entry.board.id, name: entry.board.name };
	await dev.step("board, tags and attachments", async () => {
		const canvas = app.view?.canvas;
		const left = Zotero.Items.get(Number(a)), right = Zotero.Items.get(Number(b));
		if (app.state.view !== "desk" || !canvas) throw Error("The tab did not return to its canvas");
		const paper = paperKey => canvas.cards.find(card => card.kind === "paper" && card.key === paperKey);
		const one = paper(left.key), two = paper(right.key);
		if (!one || !two || one.x !== expected.x) throw Error("A card moved or went missing");
		const link = canvas.links.find(candidate => candidate.from === one.id && candidate.to === two.id);
		if (link?.label !== "Verify statement") throw Error("The connection lost its endpoints or label");
		const { note } = canvasParts(canvas, expected, a);
		if (note?.text !== expected.text) throw Error("The note lost its text");
		if (expected.format === "lists" && (!canvas.goToNote(expected.noteID) || canvas.selection !== note.id)) {
			throw Error("The original destination of the note is missing");
		}
		if (!left.hasTag("project:translation")) throw Error("Missing Zotero tag");
		// A canvas shows the papers on it, not the collection it was drawn for.
		// Before 0.9 the Desk held a card for every paper of the collection.
		const shown = new Set(canvas.cards.filter(card => card.kind === "paper" || card.kind === "page").map(card => card.key));
		if (app.nodes.length !== shown.size || app.nodes.some(node => !shown.has(node.key))) throw Error("The canvas shows other papers than its cards");
		if (expected.format === "canvas" && (shown.size !== 2 || app.nodes.filter(n => n.pdf).length !== expected.cardPDFs)) {
			throw Error("Wrong papers on the canvas");
		}
		return { items: app.nodes.length, cards: canvas.cards.length };
	});
	if (dev.report.steps.some(step => !step.ok)) return;

	// The first edit goes to the board's own file. The file of the earlier
	// version stays byte for byte as it was.
	await inspectBoard(dev, "upgrade", expected);
	expected.updated = expected.text + " ✓";
	const canvas = app.view.canvas;
	canvasParts(canvas, expected, a).note.text = expected.updated;
	canvas.save({ cardsChanged: true });
	await dev.until(async () => {
		if (!await IOUtils.exists(own)) return false;
		const { note } = canvasParts((await IOUtils.readJSON(own)).desk.canvas, expected, a);
		return note?.text === expected.updated;
	}, 20000, "saved upgrade edit");
	if (await IOUtils.readUTF8(saved) !== original) throw Error("The file of the earlier version was changed");
	expected.upgraded = true;
	await IOUtils.writeJSON(path, expected);
}

async function back(dev, path, expected) {
	const { plugin } = dev;
	const [a] = expected.ids.map(String);
	const [collectionScope, selection] = expected.scopes;
	// The earlier release restores the graph it can read and ignores the canvas.
	await dev.step("tabs of the earlier version", async () => {
		await dev.until(() => plugin._tabs.size === 1, 12000, "one restored graph tab");
		const [entry] = plugin._tabs.values();
		if (JSON.stringify(entry.scope) !== JSON.stringify(selection)) throw Error("Restored another tab");
		return plugin.version;
	});
	await plugin.openGraph(collectionScope);
	const { app } = await page(dev, entry => entry.scope.type === "collection", "collection in the earlier version");
	await dev.step("work of the earlier version", async () => {
		await dev.until(() => app.state.view === "desk", 8000, "Desk of the earlier version");
		if (expected.format === "canvas") {
			const board = await dev.until(() => app.view?.canvas, 8000, "canvas of the earlier version");
			const { paper, link, note } = canvasParts(board, expected, a);
			if (paper?.x !== expected.x || !link || note?.text !== expected.text) throw Error("The Desk is not as the earlier version left it");
		}
		else {
			const desk = app.state.desk;
			const left = Zotero.Items.get(Number(a));
			if (desk.notes.at(-1)?.text !== expected.text || desk.cards[left.key]?.x !== expected.x || desk.links[0]?.label !== "Verify statement") {
				throw Error("The Desk is not as the earlier version left it");
			}
		}
		return { text: expected.text };
	});
	expected.returned = true;
	await IOUtils.writeJSON(path, expected);
}

// ---------------------------------------------------------------- from a release with canvases
/** Two papers, a note and a labelled connection on the canvas of a tab. */
function fillBoard(dev, tab, expected) {
	const canvas = tab.app.view.canvas, [a, b] = expected.ids.map(String);
	const point = (x, y) => dev.into(tab, { x, y });
	canvas.addPaper(tab.app.byID.get(a), false, point(0, 0));
	canvas.addPaper(tab.app.byID.get(b), false, point(350, 0));
	canvas.add("note", dev.into(tab, { text: expected.text, w: 300 }), point(170, 320));
	const [one, two, note] = canvas.cards;
	canvas.connect(one.id, two.id);
	canvas.links.at(-1).label = "Verify statement";
	one.x += 101;
	expected.x = one.x;
	expected.noteID = note.id;
	canvas.save({ cardsChanged: true });
}

/** What a canvas must hold, on screen or in its file. */
function boardHolds(canvas, expected, text) {
	const { paper, link, note } = canvasParts(canvas, expected, expected.ids[0]);
	return paper?.x === expected.x && !!link && note?.text === text;
}

/** One graph tab and one canvas tab, each listed for its kind and for the right work. */
async function boardTabs(dev, expected) {
	const { plugin } = dev;
	// The rollback to 0.9 also reopened the original collection.
	const graphsExpected = expected.scopes.filter(Boolean);
	await dev.until(() => plugin._tabs.size === graphsExpected.length + 1, 12000, "restored graph and canvas tabs");
	const entries = [...plugin._tabs.values()];
	const canvas = entries.find(entry => entry.board);
	if (canvas?.board.id !== expected.board.id || canvas.board.name !== expected.board.name) throw Error("The canvas did not return");
	for (const scope of graphsExpected) {
		if (!entries.some(entry => !entry.board && JSON.stringify(entry.scope) === JSON.stringify(scope))) throw Error("Missing graph tab");
	}
	const graphs = JSON.parse(plugin.pref("openTabs", "[]")), canvases = JSON.parse(plugin.pref("openCanvasTabs", "[]"));
	if (graphs.length !== graphsExpected.length || canvases.length !== 1 || canvases[0][1] !== expected.board.id) {
		throw Error("Tabs are not listed by kind: " + JSON.stringify([graphs, canvases]));
	}
	return { version: plugin.version, canvas: canvas.board.name };
}

async function seedBoard(dev, path) {
	const { plugin } = dev;
	const { items, pdfs } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	if (!pdfs) throw Error("Need a PDF fixture");
	const papers = items.slice(0, 2);
	papers[0].addTag("project:translation");
	await papers[0].saveTx();
	const expected = {
		version: plugin.version, format: "boards", scopes: [null, plugin.scopeForItems(papers)],
		ids: papers.map(item => item.id), text: "Before upgrade 研究"
	};
	await plugin.openGraph(expected.scopes[1]);
	const tab = await dev.openCanvas(papers, "Upgrade board");
	expected.board = { id: tab.board.id, name: tab.board.name };
	await dev.step("seed both tabs", () => boardTabs(dev, expected));
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(600);
	fillBoard(dev, tab, expected);
	// Verify the canvas on disk before quitting or installing an update.
	const file = plugin.boards.boardFile(tab.board);
	await dev.until(async () => await IOUtils.exists(file) && boardHolds((await IOUtils.readJSON(file)).desk.canvas, expected, expected.text),
		20000, "saved canvas of the original version");
	await dev.step("board, tags and attachments", async () => {
		if (!papers[0].hasTag("project:translation")) throw Error("Missing Zotero tag");
		expected.cardPDFs = tab.app.nodes.filter(node => node.pdf).length;
		if (tab.app.nodes.length !== 2 || !expected.cardPDFs) throw Error("Wrong papers or no PDF on the canvas");
		return { items: tab.app.nodes.length, pdfs: expected.cardPDFs, format: expected.format };
	});
	if (dev.report.steps.some(step => !step.ok)) return;
	await IOUtils.writeJSON(path, expected);
}

async function upgradeBoard(dev, path, expected) {
	const { plugin } = dev;
	await dev.step("restore both tabs", () => boardTabs(dev, expected));
	const { frame: tab, app, entry } = await page(dev, open => open.board, "canvas of the earlier release");
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(600);
	await dev.step("board, tags and attachments", async () => {
		const canvas = app.view?.canvas;
		if (app.state.view !== "desk" || !canvas) throw Error("The tab did not return to its canvas");
		if (!boardHolds(canvas, expected, expected.text)) throw Error("A card moved, or the connection or the note is not as it was saved");
		if (!Zotero.Items.get(expected.ids[0]).hasTag("project:translation")) throw Error("Missing Zotero tag");
		if (app.nodes.length !== 2 || app.nodes.filter(node => node.pdf).length !== expected.cardPDFs) throw Error("Wrong papers on the canvas");
		return { items: app.nodes.length, cards: canvas.cards.length };
	});
	if (dev.report.steps.some(step => !step.ok)) return;

	// This version saves to the file that the earlier release reads.
	await inspectBoard(dev, "upgrade", expected);
	expected.updated = expected.text + " ✓";
	const canvas = app.view.canvas, file = plugin.boards.boardFile(entry.board);
	canvasParts(canvas, expected, expected.ids[0]).note.text = expected.updated;
	canvas.save({ cardsChanged: true });
	await dev.until(async () => boardHolds((await IOUtils.readJSON(file)).desk.canvas, expected, expected.updated), 20000, "saved upgrade edit");
	expected.upgraded = true;
	await IOUtils.writeJSON(path, expected);
}

async function backBoard(dev, path, expected) {
	await dev.step("tabs of the earlier version", () => boardTabs(dev, expected));
	const { app } = await page(dev, open => open.board, "canvas in the earlier version");
	await dev.step("work of the earlier version", async () => {
		const canvas = await dev.until(() => app.view?.canvas, 8000, "canvas of the earlier version");
		if (!boardHolds(canvas, expected, expected.updated)) throw Error("The earlier version does not show what the newer one saved");
		return { text: expected.updated };
	});
	expected.returned = true;
	await IOUtils.writeJSON(path, expected);
}

// The rollback must not shadow or replace the board written by the upgrade.
async function reopen(dev, expected) {
	await dev.step("restore tabs after rollback", () => boardTabs(dev, expected));
	await dev.step("recover the newer edit", async () => {
		const { app, entry } = await page(dev, open => open.board, "restored canvas");
		const file = dev.plugin.boards.boardFile(entry.board);
		const stored = (await IOUtils.readJSON(file)).desk.canvas;
		if (!boardHolds(stored, expected, expected.updated)) throw Error("Rollback replaced the board file");
		const canvas = await dev.until(() => app.view.canvas, 8000, "reopened board");
		if (!boardHolds(canvas, expected, expected.updated)) throw Error("The new tab did not restore the newer edit");
		return { text: expected.updated };
	});
}
