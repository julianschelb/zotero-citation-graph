/* Offline checks of PDFs on a canvas. Only change linked copies made inside the disposable runner's output directory. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { items } = await dev.seed({ limit: 6 });
	const [missing, damaged, bare, ...readable] = items;
	const [target] = readable;
	const pdf = await IOUtils.readUTF8(PathUtils.join(plugin.pref("devPDFs", ""), "1.pdf"));
	const file = item => PathUtils.join(dev.out, item.key + ".pdf");
	const attachments = new Map();
	for (const item of [missing, damaged, ...readable]) {
		await IOUtils.writeUTF8(file(item), pdf);
		const attachment = await Zotero.Attachments.linkFromFile({ file: file(item), parentItemID: item.id });
		attachments.set(item, attachment.key);
	}
	await IOUtils.move(file(missing), file(missing) + ".away");
	await IOUtils.writeUTF8(file(damaged), "%PDF-1.4\ntruncated\n");

	await dev.resize(1440, 900);
	// All six papers go onto one canvas, so reopening its tab shows them again.
	let tab = await dev.openCanvas(items, "PDF edges");
	const { board } = tab;
	const reopen = async () => {
		const id = await plugin.openCanvas(board, { win });
		return dev.until(() => {
			const open = dev.tab();
			return open.id === id && open.page?.CitationGraphPage?.app?.view?.canvas && open;
		}, 15000, "canvas tab again");
	};
	const app = () => tab.page.CitationGraphPage.app;
	for (const item of items) app().view.canvas.addPaper(app().byID.get(String(item.id)));
	app().view.fit(false);
	const card = item => tab.doc.querySelector(`.scratch-paper[data-item="${item.id}"]`);
	const idle = () => {
		const pages = tab.page.CitationGraphPage.app.view.pages;
		return !pages.running && !pages.queue.length;
	};
	const displayed = (item, page, count, landscape = false) => {
		const image = card(item)?.querySelector("canvas");
		return image?.width && image.height && (image.width > image.height) === landscape
			&& image.getAttribute("aria-label")?.includes(`page ${page} of ${count}`);
	};
	await dev.step("metadata for missing, damaged and unattached PDFs", async () => {
		for (const item of [missing, damaged, bare]) {
			const node = tab.page.CitationGraphPage.app.byID.get(String(item.id));
			if (node.pdf?.key !== attachments.get(item)) throw Error("Wrong attachment for " + item.key);
			await dev.until(() => card(item)?.querySelector(".scratch-body")?.textContent.includes(item.getField("title")),
				15000, "title fallback for " + item.key);
			if (!card(item).querySelector("header").textContent.includes(node.label) || card(item).querySelector("canvas")) {
				throw Error("Incomplete card " + item.key);
			}
			if (item !== bare && !card(item).querySelector(".scratch-pages input").disabled) throw Error("Broken PDF controls enabled");
			dev.call(tab, "select", [String(item.id)]);
			if (!card(item).classList.contains("selected")) throw Error("Cannot select " + item.key);
		}
	});
	await dev.step("render and turn pages after PDF failures", async () => {
		await dev.until(() => readable.every(item => displayed(item, 1, 2)) && idle(), 15000, "three decoded PDFs and idle queue");
		card(target).querySelector('[aria-label="Next page"]').click();
		await dev.until(() => displayed(target, 2, 2) && idle(), 15000, "decoded second page");
	});
	await dev.step("replace a linked PDF while panning", async () => {
		const host = tab.iframe._cgHost;
		const version = await host.pdfVersion(target.id);
		// Exercise the thumbnail boundary independently of the canvas, which
		// displays decoded pages directly instead of generating cached JPEGs.
		const thumbnail = async () => {
			const image = card(target).querySelector("canvas");
			const blob = await new Promise(resolve => image.toBlob(resolve, "image/jpeg", 0.6));
			return new Uint8Array(await blob.arrayBuffer());
		};
		const old = await thumbnail();
		if (!await host.saveThumb(target.id, 2, old, version) || !await host.thumb(target.id, 2, version)) {
			throw Error("Original thumbnail not accepted");
		}
		const board = app().view.canvas;
		const camera = board.viewport.t;
		board.viewport.set(dev.into(tab, { ...camera, x: camera.x - board.root.clientWidth - 1000 }));
		const original = card(target).querySelector("canvas");
		// Keep the fixture's xref offsets intact. The extra newline changes size even on coarse file clocks.
		const replacement = pdf.replace("[3 0 R 5 0 R] /Count 2", "[3 0 R] /Count 1      ")
			.replace("200 300", "300 200") + "\n";
		await IOUtils.writeUTF8(file(target), replacement);
		board.viewport.set(camera);
		await app().refresh();
		await dev.until(() => !original.isConnected && displayed(target, 1, 1, true) && idle(), 15000, "one landscape page");
		const current = await host.pdfVersion(target.id);
		if (!current || current === version) throw Error("File version unchanged");
		if (await host.thumb(target.id, 2, version)) throw Error("Stale thumbnail returned after replacement");
		if (!await host.saveThumb(target.id, 1, await thumbnail(), current) || !await host.thumb(target.id, 1, current)) {
			throw Error("Replacement thumbnail lost");
		}
		if (await host.saveThumb(target.id, 1, old, version)) throw Error("Accepted stale render");
	});
	await dev.step("reopen with the replacement thumbnail", async () => {
		win.Zotero_Tabs.close(tab.id);
		tab = await reopen();
		if (app().nodes.length !== items.length) throw Error("The canvas lost papers of its cards");
		const node = tab.page.CitationGraphPage.app.byID.get(String(target.id));
		if (node.pdf?.key !== attachments.get(target)) throw Error("Attachment changed");
		await dev.until(() => displayed(target, 1, 1, true) && idle(), 15000, "restored landscape page");
		const host = tab.iframe._cgHost;
		if (!await host.thumb(target.id, 1, await host.pdfVersion(target.id))) throw Error("Lost current thumbnail");
	});
	win.Zotero_Tabs.close(tab.id);
}
