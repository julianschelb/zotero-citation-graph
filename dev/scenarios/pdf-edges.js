/* Offline Desk checks. Only change linked copies made inside the disposable runner's output directory. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ limit: 6 });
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
	const open = async () => {
		const id = await plugin.openGraph({ type: "collection", id: collection.id });
		return dev.until(() => {
			const tab = dev.tab();
			return tab.id === id && tab.page.CitationGraphPage.app.view && tab;
		}, 15000, "interactive tab");
	};
	let tab = await open();
	await dev.call(tab, "command", "view", "desk");
	const card = item => tab.doc.querySelector(`.card[data-item="${item.id}"]`);
	const idle = () => {
		const pages = tab.page.CitationGraphPage.app.view.pages;
		return !pages.running && !pages.queue.length;
	};
	const displayed = (item, page, count, landscape = false) => {
		const image = card(item).querySelector(`.sheet[data-page="${page}"] img`);
		return image?.complete && image.naturalWidth && image.naturalHeight
			&& (image.naturalWidth > image.naturalHeight) === landscape
			&& card(item).querySelector(".pn").textContent === `${page} / ${count}`;
	};
	await dev.step("metadata for missing, damaged and unattached PDFs", async () => {
		for (const item of [missing, damaged, bare]) {
			const node = tab.page.CitationGraphPage.app.byID.get(String(item.id));
			if (node.pdf?.key !== attachments.get(item)) throw Error("Wrong attachment for " + item.key);
			const sheet = await dev.until(() => card(item).querySelector(".typeset"), 15000, "metadata for " + item.key);
			if (sheet.querySelector(".tt").textContent !== item.getField("title") || !sheet.querySelector(".au").textContent
				|| !sheet.querySelector(".ab").textContent || !sheet.querySelector(".nopdf").textContent) throw Error("Incomplete card " + item.key);
			dev.call(tab, "select", [String(item.id)]);
			if (!card(item).classList.contains("selected")) throw Error("Cannot select " + item.key);
		}
	});
	await dev.step("render and turn pages after PDF failures", async () => {
		await dev.until(() => readable.every(item => displayed(item, 1, 2)) && idle(), 15000, "three decoded PDFs and idle queue");
		card(target).querySelector(".next").click();
		await dev.until(() => displayed(target, 2, 2) && idle(), 15000, "decoded second page");
	});
	await dev.step("replace a linked PDF while panning", async () => {
		const host = tab.iframe._cgHost;
		const version = await host.pdfVersion(target.id);
		const old = await dev.until(() => host.thumb(target.id, 1, version), 10000, "old thumbnail");
		const desk = tab.doc.querySelector(".desk");
		const pan = deltaX => desk.dispatchEvent(new tab.win.WheelEvent("wheel", { deltaX, cancelable: true }));
		const distance = desk.clientWidth + 1000;
		pan(distance);
		await dev.until(() => !card(target).querySelector(".sheet img"), 10000, "offscreen image released");
		// Keep the fixture's xref offsets intact. The extra newline changes size even on coarse file clocks.
		const replacement = pdf.replace("[3 0 R 5 0 R] /Count 2", "[3 0 R] /Count 1      ")
			.replace("200 300", "300 200") + "\n";
		await IOUtils.writeUTF8(file(target), replacement);
		pan(-distance);
		await dev.until(() => displayed(target, 1, 1, true) && idle(), 15000, "one landscape page");
		const current = await host.pdfVersion(target.id);
		if (!current || current === version) throw Error("File version unchanged");
		await dev.until(() => host.thumb(target.id, 1, current), 10000, "new thumbnail");
		if (await host.saveThumb(target.id, 1, old, version)) throw Error("Accepted stale render");
	});
	await dev.step("reopen with the replacement thumbnail", async () => {
		win.Zotero_Tabs.close(tab.id);
		tab = await open();
		const node = tab.page.CitationGraphPage.app.byID.get(String(target.id));
		if (node.pdf?.key !== attachments.get(target)) throw Error("Attachment changed");
		await dev.until(() => displayed(target, 1, 1, true) && idle(), 15000, "restored landscape page");
	});
	win.Zotero_Tabs.close(tab.id);
}
