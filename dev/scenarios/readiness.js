/* Offline, disposable profile only. Exercise real input and the close-before-save window. */
/* global CitationGraph, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	try {
		await runReadiness(dev);
	}
	finally {
		if (CitationGraph.pref("devQuit", false)) dev.quit();
	}
}

async function runReadiness(dev) {
	const { collection, items } = await dev.seed();
	const plugin = dev.plugin;
	const load = async () => {
		const saved = PathUtils.join(plugin.resolver().dir, "desks", collection.libraryID + "-C" + collection.key + ".json");
		return await IOUtils.exists(saved) ? IOUtils.readJSON(saved) : null;
	};
	const open = async () => {
		const id = await plugin.openGraph({ type: "collection", id: collection.id });
		return dev.until(() => {
			const tab = dev.tab();
			return tab.id === id && tab.page?.CitationGraphPage?.app?.view && tab;
		}, 12000, "interactive graph tab");
	};
	for (const delay of [0, 250, 499, 501, 900]) {
		await dev.step("close after " + delay + " ms", async () => {
			const tab = await open();
			const app = tab.page.CitationGraphPage.app;
			const first = items[0], next = items[app.links.manual.length + 1];
			dev.call(tab, "select", [String(first.id), String(next.id)]);
			const target = tab.doc.querySelector("svg.graph");
			target.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key: "l", bubbles: true, cancelable: true }));
			if (!app.manualLink(first.id, next.id)) throw Error("Manual link did not apply");
			if (delay) await dev.wait(delay);
			dev.win.Zotero_Tabs.close(tab.id);
			// Keep the close timing exact, but let the asynchronous final write finish.
			await dev.until(async () => {
				const state = await load();
				return !plugin._tabs.size && state?.desk.links.some(link => link.a === first.key && link.b === next.key);
			}, 5000, "saved link and closed tab after " + delay + " ms");
		});
	}
	await dev.step("reopen graph", async () => {
		const tab = await open();
		const links = tab.page.CitationGraphPage.app.links.manual;
		if (links.length !== 5) throw Error("restored " + links.length + " of 5 links");
		dev.win.Zotero_Tabs.close(tab.id);
	});
}
