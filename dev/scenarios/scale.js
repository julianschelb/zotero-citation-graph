/* global CitationGraph */
/* exported scenario */
async function scenario(dev) {
	const n = Number(CitationGraph.pref("benchSize", 10000));
	const seed = Number(CitationGraph.pref("benchSeed", 137));
	const { items, collection } = await dev.seedSynthetic({ n, seed });
	const { plugin, win } = dev;
	const open = async (scope, limited = false) => {
		const id = await plugin.openGraph(scope);
		const tab = await dev.until(() => {
			const active = dev.tab();
			return active?.id === id && active.page?.CitationGraphPage?.app?.view && active;
		}, 30000, "direct graph");
		if (limited) {
			const app = tab.page.CitationGraphPage.app;
			if (app.picker || app.nodes.length !== Math.min(n, 10000)) throw Error("Not a direct graph");
			tab.doc.getElementById("tb-overview").click();
			await dev.until(() => app.picker && !app.picker.root.hidden, 10000, "filters");
		}
		return tab;
	};
	const scope = { type: "collection", id: collection.id };
	await dev.step("narrow a large scope", async () => {
		const start = Date.now();
		const tab = await open(scope, true);
		const picker = tab.page.CitationGraphPage.app.picker;
		const elapsed = Date.now() - start;
		await dev.until(() => picker.results.childElementCount === 100);
		if (!picker.summary.textContent.includes(n.toLocaleString())) throw Error("Incorrect scope size");
		await dev.shot("scope-picker");
		picker.page.click();
		picker.next.click();
		await dev.until(() => picker.status.textContent.startsWith("101"));
		picker.page.click();
		picker.input.value = "study 2";
		picker.input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		picker.input.value = "study " + n;
		picker.input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		await dev.until(() => picker.results.childElementCount === 1);
		const box = picker.results.querySelector("input");
		if (box.value !== String(items.at(-1).id)) throw Error("Wrong search result");
		picker.root.querySelector("#scope-clear").click();
		box.click();
		picker.open.click();
		const one = await dev.until(() => {
			const active = dev.tab();
			return active && active.id !== tab.id && active.page?.CitationGraphPage?.app?.nodes?.length === 1 && active;
		});
		if (one.page.CitationGraphPage.app.nodes[0].id !== box.value) throw Error("Wrong subset");
		win.Zotero_Tabs.close(one.id);
		win.Zotero_Tabs.close(tab.id);
		return { elapsed, n, seed };
	});
	await dev.step("limited scope reopens safely", async () => {
		const tab = await open(scope, true);
		win.Zotero_Tabs.close(tab.id);
	});
	await dev.step("navigate a windowed list", async () => {
		const tab = await open(plugin.scopeForItems(items.slice(0, 1500)));
		const app = tab.page.CitationGraphPage.app;
		await dev.wait(400);
		await dev.until(() => tab.doc.querySelector("svg.graph defs image[href]"), 5000, "native article icon");
		await dev.until(() => !app.view._layoutJob && tab.doc.querySelector(".node .lab use.ti"), 30000, "visible paper icons");
		const icons = tab.doc.querySelectorAll(".node .lab use.ti");
		if (tab.doc.querySelectorAll("svg.graph defs image").length !== 1 ||
			icons.length !== tab.doc.querySelectorAll("svg.graph .node").length) throw Error("Graph icons are not shared by type");
		let rows = tab.doc.querySelector("#papers");
		if (rows.childElementCount >= 1500 || app.paperList.length !== 1500) throw Error("row count");
		for (const key of ["End", "ArrowUp", "Home", "ArrowDown"]) {
			const row = rows.querySelector('[aria-selected="true"]') || rows.firstElementChild;
			row.focus();
			row.dispatchEvent(new tab.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
			await dev.wait(160);
			const expected = { End: 1499, ArrowUp: 1498, Home: 0, ArrowDown: 1 }[key];
			const id = app.paperList[expected].id;
			if (!app.selected.has(id) || tab.doc.activeElement.dataset.item !== id) throw Error("Bad keyboard selection " + key);
			const icon = tab.doc.activeElement.querySelector("img.ti");
			if (icon?.dataset.type !== app.byID.get(id).type || !icon.naturalWidth) throw Error("Wrong icon after " + key);
			// Switching to single-line rows at the end must keep the last
			// paper visible and the next ArrowUp on the same virtual page.
			if (key === "End") {
				const lastVisible = () => {
					const current = rows.querySelector('[aria-selected="true"]');
					if (current?.dataset.item !== id || current.querySelector(".sub")) return false;
					const bounds = current.getBoundingClientRect();
					const viewport = rows.parentElement.getBoundingClientRect();
					return bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1;
				};
				await dev.call(tab, "command", "item-display", "titleOnly");
				await dev.until(lastVisible, 3000, "last item visible after changing the display");
				// Rebuilding the sidebar in a new view must reveal the same paper.
				await dev.call(tab, "command", "view", "timeline");
				rows = tab.doc.querySelector("#papers");
				await dev.until(lastVisible, 3000, "last item visible in Timeline");
			}
		}
		await dev.call(tab, "command", "item-display", "titleFirst");
		await dev.call(tab, "command", "view", "graph");
		for (const layout of ["wheel", "neighborhoods", "pathways", "force"]) {
			await dev.call(tab, "command", "layout", layout);
			if (app.state.graph.layout !== layout || app.nodes.length !== 1500) throw Error(layout);
		}
		win.Zotero_Tabs.close(tab.id);
		return rows.childElementCount;
	});
}
