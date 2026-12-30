/* global CitationGraph, IOUtils, PathUtils, Zotero */
/* exported scenario */
// External XPI driver. Reuse only the isolated test fixture between launches.
async function scenario(dev) {
	const path = PathUtils.join(dev.out, "expected.json");
	const first = !(await IOUtils.exists(path));
	const { plugin } = dev;
	let expected;
	if (first) {
		const { items, collection, pdfs } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
		if (!pdfs) throw Error("Need a PDF fixture");
		items[0].addTag("project:translation");
		await items[0].saveTx();
		const scopes = [{ type: "collection", id: collection.id }, plugin.scopeForItems(items.slice(0, 2))];
		expected = { version: plugin.version, scopes, ids: items.slice(0, 2).map(item => item.id), text: "Before upgrade 研究", pdfs };
		for (const scope of scopes) await plugin.openGraph(scope);
	}
	else {
		expected = await IOUtils.readJSON(path);
		if (!expected.version || expected.version === plugin.version) throw Error("A different release must create the Desk");
		dev.report.upgrade = { from: expected.version, to: plugin.version };
	}

	await dev.step(first ? "seed both scopes" : "restore both scopes", async () => {
		await dev.until(() => plugin._tabs.size === 2, 12000, "two open tabs");
		for (const scope of expected.scopes) {
			if (![...plugin._tabs.values()].some(entry => JSON.stringify(entry.scope) === JSON.stringify(scope))) throw Error("Missing scope");
		}
		return plugin.version;
	});

	const tab = await dev.until(() => {
		const [id, entry] = [...plugin._tabs].find(([, entry]) => entry.scope.type === "collection");
		const frame = dev.frame(entry.iframe, id);
		return frame.page?.CitationGraphPage?.app?.view && frame;
	}, 12000, "collection");
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(600);
	const app = tab.page.CitationGraphPage.app;
	const [a, b] = expected.ids.map(String);
	// The old release saves on a timer that can be delayed in an inactive
	// window. Verify the fixture on disk before quitting or installing an update.
	const collection = Zotero.Collections.get(expected.scopes[0].id);
	const saved = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
	// Releases from 0.9 on save the Desk as a canvas. Earlier ones are imported once.
	const canvasEra = () => expected.format === "canvas";
	const board = stored => {
		const cards = stored.desk?.canvas?.cards || [];
		const paper = cards.find(card => card.kind === "paper" && card.key === Zotero.Items.get(Number(a)).key);
		const link = stored.desk.canvas.links.find(entry => entry.label === "Verify statement");
		return { paper, link, note: cards.find(card => card.id === expected.noteID) };
	};
	const durable = async () => {
		const stored = await IOUtils.readJSON(saved);
		if (canvasEra()) {
			const { paper, link, note } = board(stored);
			return stored.view === "desk" && paper?.x === expected.x && !!link && note?.text === (expected.updated || expected.text);
		}
		if (!first) {
			const canvas = stored.desk.canvas;
			if (canvas?.version !== 1 || canvas.cards.find(card => card.legacyNoteID === expected.noteID)?.text !== expected.updated) return false;
		}
		return stored.view === "desk" && stored.desk.notes.at(-1)?.text === expected.text
			&& stored.desk.links[0]?.label === "Verify statement"
			&& stored.desk.cards[Zotero.Items.get(Number(a)).key]?.x === expected.x;
	};
	if (first) await dev.call(tab, "command", "view", "desk");
	if (first && app.view?.canvas) {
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
		await dev.until(durable, 20000, "saved Desk canvas");
	}
	else if (first) {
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
		await dev.until(durable, 20000, "saved legacy Desk");
	}
	const checkCanvas = () => {
		const canvas = app.view?.canvas;
		const left = Zotero.Items.get(Number(a)), right = Zotero.Items.get(Number(b));
		if (app.state.view !== "desk" || !canvas) throw Error("The tab did not return to its Desk");
		const paper = key => canvas.cards.find(card => card.kind === "paper" && card.key === key);
		const one = paper(left.key), two = paper(right.key);
		if (!one || !two || one.x !== expected.x || canvas.cards.length !== 3) throw Error("A card moved or went missing");
		const link = canvas.links.find(entry => entry.from === one.id && entry.to === two.id);
		if (link?.label !== "Verify statement") throw Error("The connection lost its endpoints or label");
		if (canvas.cards.find(card => card.id === expected.noteID)?.text !== expected.text) throw Error("The note lost its text");
		if (!left.hasTag("project:translation")) throw Error("Missing Zotero tag");
		if (app.nodes.filter(n => n.pdf).length !== expected.pdfs) throw Error("Wrong PDF count");
		return { items: app.nodes.length, pdfs: expected.pdfs, cards: canvas.cards.length };
	};
	await dev.step("desk, tags and attachments", async () => {
		if (canvasEra()) return checkCanvas();
		const desk = app.state.desk;
		if (app.state.view !== "desk" || desk.notes.at(-1)?.text !== expected.text) throw Error("Desk or note lost");
		const left = Zotero.Items.get(Number(a));
		if (desk.cards[left.key].x !== expected.x) throw Error("Position lost");
		if (!left.hasTag("project:translation")) throw Error("Missing Zotero tag");
		if (desk.links[0]?.a !== left.key || desk.links[0].b !== Zotero.Items.get(Number(b)).key || desk.links[0].label !== "Verify statement") throw Error("Wrong manual link");
		if (app.nodes.filter(n => n.pdf).length !== expected.pdfs) throw Error("Wrong PDF count");
		if (!first) {
			const board = app.view.canvas;
			const paper = key => board.cards.find(card => card.kind === "paper" && card.key === key);
			const one = paper(left.key), two = paper(Zotero.Items.get(Number(b)).key);
			if (!one || !two || one.x !== expected.x) throw Error("Migrated paper moved");
			if (board.cards.filter(card => card.kind === "paper").length !== Object.keys(desk.cards).length) throw Error("Lost a paper during migration");
			const link = board.links.find(link => link.from === one.id && link.to === two.id);
			if (link?.label !== "Verify statement") throw Error("Migrated connection lost its endpoints or label");
			const note = board.cards.find(card => card.legacyNoteID === expected.noteID);
			if (note?.text !== expected.text || !board.goToNote(expected.noteID) || board.selection !== note.id) {
				throw Error("Legacy note or its original destination missing");
			}
		}
		return { items: app.nodes.length, pdfs: expected.pdfs, notes: desk.notes.length };
	});
	if (dev.report.steps.some(step => !step.ok)) return;
	if (!first && canvasEra()) {
		// An edit in the new version reaches the file that the old one wrote.
		expected.updated = expected.text + " ✓";
		const canvas = app.view.canvas;
		canvas.cards.find(card => card.id === expected.noteID).text = expected.updated;
		canvas.save({ cardsChanged: true });
		await dev.until(durable, 20000, "saved upgrade edit");
	}
	else if (!first) {
		// Editing the migrated note must leave the original legacy data intact.
		expected.updated = expected.text + " ✓";
		const editor = tab.doc.querySelector(".scratch-note.picked .note-text");
		editor.dispatchEvent(new tab.win.MouseEvent("dblclick", { bubbles: true }));
		if (!editor.isContentEditable) throw Error("Migrated note is not editable");
		editor.textContent = expected.updated;
		editor.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		editor.blur();
		await dev.until(durable, 20000, "saved upgrade edit");
	}
	if (!await durable()) throw Error("Desk not on disk");
	await IOUtils.writeJSON(path, expected);
	await dev.shot("upgrade-" + plugin.version);
}
