/* A disposable library to explore interactively. The runner checks the profile
 * and data paths before invoking this scenario. Only the demo process changes. */
/* exported scenario */
async function scenario(dev) {
	const { plugin } = dev;
	plugin.resolver().getJSON = async () => { throw Error("Catalogue lookups are disabled in this demo."); };
	const size = plugin.pref("demoSize", 0);
	const name = "Canvas · Reading board";
	const { collection, items, pdfs } = size
		? await dev.seedSynthetic({ n: size, name })
		: await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32, name });
	if (items.length !== (size || 32) || (!size && pdfs !== 12)) throw Error("Incomplete demo library");
	if (!size) {
		await dev.resize(1400, 880);
		const note = new Zotero.Item("note");
		note.libraryID = collection.libraryID;
		note.parentID = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize")).id;
		note.setNote("<p>Compare the editing tags in Malmi (2019) and GECToR (2020).</p>");
		await note.saveTx();
	}
	dev.ok("sample library", { items: items.length, pdfs: pdfs || 0 });

	await dev.selectCollection(collection);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	await dev.until(() => {
		const tab = dev.tab();
		const app = tab?.page.CitationGraphPage?.app;
		return tab?.id === id && (app?.view || (app?.picker && !app.picker.busy));
	}, 60000, "demo collection");
	if (!size) await showCanvas(dev, dev.tab());
	dev.ok("open collection");
}

// Seed the same editable objects as a manual board, keeping Undo for the
// reader's first edit. The links illustrate a reading plan, not citations.
async function showCanvas(dev, tab) {
	const app = tab.page.CitationGraphPage.app;
	const malmi = app.nodes.find(n => n.pdf && n.title.startsWith("Encode, Tag, Realize"));
	const gector = app.nodes.find(n => n.pdf && n.title.startsWith("GECToR"));
	if (!malmi || !gector) throw Error("The comparison needs both sample papers");
	await dev.call(tab, "command", "view", "desk");
	if (app.settings.paneOpen) await dev.call(tab, "command", "pane");
	await dev.call(tab, "select", [gector.id]);
	await dev.call(tab, "command", "desk", "canvas");
	const board = app.view.canvas;
	const at = (x, y) => dev.into(tab, { x, y });
	const pin = page => dev.into(tab, { key: malmi.key, attachment: malmi.pdf.key, page });
	board.add("page", pin(1), at(106, 152));
	board.add("page", pin(2), at(106, 514));
	board.add("paper", dev.into(tab, {
		key: gector.key, attachment: gector.pdf.key, page: 1, w: 354, h: 530
	}), at(466, 330));
	board.add("note", dev.into(tab, {
		text: "Compare the edits\n\nWhich edits can GECToR make in one pass? Which ones need a second look?",
		marks: [{ start: 0, end: 17, style: "b" }], size: "large", w: 254, h: 216
	}), at(850, 466));
	await board.addImage(await sampleChart(tab), at(850, 177));
	if (board.cards.length !== 5) throw Error("Failed to load the sample image");
	const [page1, page2, paper, note, figure] = board.cards;
	board.connect(paper.id, page1.id);
	board.connect(page1.id, page2.id);
	board.connect(page2.id, paper.id);
	board.connect(paper.id, note.id);
	board.connect(note.id, figure.id);
	board.history.length = 0;
	board.pick(paper.id);
	board.fit(false);
	await dev.until(() => tab.doc.querySelectorAll(".scratch-page canvas").length === 2 &&
		tab.doc.querySelector(".scratch-paper canvas") && tab.doc.querySelector(".scratch-note b") &&
		tab.doc.querySelector(".scratch-image img")?.naturalWidth && board.links.length === 5,
		20000, "both Malmi pages and the sample chart");
	await dev.wait(450);
	board.fit(false);
	await dev.wait(150);
	await dev.shot("desk-canvas", { scale: 1.5 });
}

async function sampleChart(tab) {
	const image = tab.doc.createElement("canvas");
	image.width = 400;
	image.height = 280;
	const ctx = image.getContext("2d");
	ctx.fillStyle = "#eef3fc";
	ctx.fillRect(0, 0, 400, 280);
	ctx.fillStyle = "#244f8f";
	ctx.font = "600 21px sans-serif";
	ctx.fillText("Sample edits per pass", 32, 48);
	for (const [i, h] of [144, 88, 52, 16].entries()) {
		ctx.fillStyle = ["#4072e5", "#4890d4", "#52a1c8", "#65b2b2"][i];
		ctx.fillRect(40 + i * 86, 230 - h, 54, h);
		ctx.fillStyle = "#244f8f";
		ctx.fillText(i + 1, 60 + i * 86, 260);
	}
	const png = await new Promise(resolve => image.toBlob(resolve));
	return new tab.win.File([png], "Iterations.png", { type: "image/png" });
}
