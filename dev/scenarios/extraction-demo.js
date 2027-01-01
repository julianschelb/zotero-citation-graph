/* A fresh, offline library for trying both extraction commands in the
 * packaged plugin. Leave it at the item list so opening the graph starts
 * the first PDF read. Run only through the disposable profile launcher. */
/* global Services, Zotero, PathUtils */
/* exported scenario */
"use strict";

async function scenario(dev) {
	const { plugin, win } = dev;
	Services.io.offline = true;
	Zotero.Prefs.set("recursiveCollections", true);
	const pdfDir = plugin.pref("devPDFs");
	const { collection, items, pdfs, sample } = await dev.seed({
		name: "Two catalogues", limit: 10, pdfDir, cache: false, path: PathUtils.join(pdfDir, "sample.json")
	});
	dev.replayCatalogues(sample, true);

	// Small generated PDFs normally finish before the footer appears.
	// Pace only these attachments, leaving their text and results unchanged.
	const attachments = new Set(items.flatMap(item => item.getAttachments()));
	const getPages = Zotero.FullText.getPages;
	Zotero.FullText.getPages = async function (id, ...args) {
		if (attachments.has(id)) await dev.wait(1000);
		return getPages.call(this, id, ...args);
	};

	await dev.resize(1200, 768);
	await dev.selectCollection(collection);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	await view.itemsView.waitForLoad();
	if (!win.ZoteroPane.itemPane.collapsed) win.ZoteroPane.toggleItemPane();
	await dev.until(() => [...win.document.querySelectorAll("." + plugin.BUTTON_ID)]
		.some(button => button.getBoundingClientRect().width), 5000, "graph toolbar");
	if (items.length !== 10 || pdfs !== 10 || plugin.extraction.current || !Services.io.offline) {
		throw Error("Expected ten unread PDFs in an offline library");
	}
	win.focus();
	await dev.wait(500);
	await dev.shot("demo-ready", { scale: 1 });
	dev.ok("fresh extraction library", { pdfs, semanticMatches: sample.semantic.length });
}
