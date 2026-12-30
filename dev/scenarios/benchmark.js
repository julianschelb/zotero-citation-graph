/* Paired offline benchmarks. Uses real Zotero tabs. Never seed an everyday library. */
/* global CitationGraph */
/* exported scenario */
async function scenario(dev) {
	try {
		const count = Number(CitationGraph.pref("benchSize", 49));
		const rounds = Number(CitationGraph.pref("benchRounds", 5));
		const samples = Number(CitationGraph.pref("benchSamples", 20));
		await dev.resize(1440, 900);
		const { items, collection } = count === 49 ? await dev.seed() : await dev.seedSynthetic({ n: count });
		await dev.wait(1000);
		const scope = { type: "collection", id: collection.id };
		const clock = () => dev.win.performance.now();
		const paint = () => new Promise(resolve => dev.win.requestAnimationFrame(() => dev.win.requestAnimationFrame(() => resolve())));
		// The canvas has a page and a tab of its own. Look at it once per frame while it
		// loads: the 150 ms between two looks of dev.until would be most of what is measured.
		const cards = items.slice(0, 12);
		let board = null;
		const openBoard = async () => {
			if (!board) {
				// The first round also makes the board and takes the papers as from Zotero's list.
				const first = await dev.openCanvas(cards, "Benchmark");
				board = first.board;
				return first;
			}
			const id = await dev.plugin.openCanvas(board, { win: dev.win });
			const tab = dev.frame(dev.plugin._tabs.get(id).iframe, id);
			const end = clock() + 60000;
			for (;;) {
				const app = tab.page?.CitationGraphPage?.app;
				if (app?.view?.canvas?.cards.length === cards.length && app.nodes.length === cards.length) return { ...tab, app };
				if (clock() > end) throw Error("timed out waiting for the saved canvas");
				await new Promise(resolve => dev.win.requestAnimationFrame(() => resolve()));
			}
		};
		for (let round = 0; round < rounds; round++) {
			await dev.step("open " + round, async () => {
				const start = clock();
				const id = await dev.plugin.openGraph(scope, { detail: true });
				const tab = await dev.until(() => {
					const tab = dev.tab();
					return tab.id === id && tab.page?.CitationGraphPage?.app?.view && tab;
				}, 60000, "usable graph");
				const app = tab.page.CitationGraphPage.app;
				const select = i => dev.call(tab, "select", [String(items[i % count].id)]);
				select(1);
				await paint();
				const result = { count, open: clock() - start, views: {}, select: [], filter: [], frames: [] };
				if (!app.selected.has(String(items[1].id)) || app.nodes.length !== count) throw Error("selection or count");
				for (let i = 0; i < samples; i++) {
					let time = clock();
					select(i + 2);
					await paint();
					result.select.push(clock() - time);
					const input = tab.doc.getElementById("search");
					time = clock();
					input.value = i % 2 ? "" : count === 49 ? "Neubig" : "study 2";
					input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
					await paint();
					result.filter.push(clock() - time);
				}
				// Include the navigation round trip through the real host, without
				// counting the time a user would spend reading a menu.
				if (app.navigation && app.links.citation.length) {
					const { s, t } = app.links.citation[0];
					result.follow = [];
					result.back = [];
					dev.call(tab, "select", [t]);
					await paint();
					for (let i = 0; i < samples; i++) {
						let time = clock();
						await app.navigatePaper(t, "paper", s);
						await paint();
						result.follow.push(clock() - time);
						if (!app.selected.has(s)) throw Error("wrong cited item");
						time = clock();
						app.navigation.move("back");
						await paint();
						result.back.push(clock() - time);
						if (!app.selected.has(t)) throw Error("wrong return item");
					}
				}
				result.edges = app.links.citation.length;
				const pan = Number(CitationGraph.pref("benchPan", 0));
				if (!round && pan) {
					const vp = app.view.viewport;
					const old = vp.t;
					let last = clock();
					const end = last + pan;
					while (last < end) {
						vp.set(dev.into(tab, { ...old, x: old.x + Math.sin(last / 300) * 50, k: old.k * (1 + 0.1 * Math.cos(last / 500)) }));
						await new Promise(resolve => dev.win.requestAnimationFrame(() => resolve()));
						result.frames.push(clock() - last);
						last = clock();
					}
					vp.set(old);
				}
				const changeView = async (view) => {
					const time = clock();
					await dev.call(tab, "command", "view", view);
					select(2);
					await paint();
					result.views[view] = clock() - time;
					if (app.state.view !== view || !app.selected.has(String(items[2].id))) throw Error("selection missing in " + view);
				};
				await changeView("timeline");
				// What changing to the Desk was is now opening the canvas in its tab: twelve
				// cards, one of them selected. The first round adds the cards, the others load them.
				const time = clock();
				const canvasTab = await openBoard();
				const paperID = String(items[2].id);
				dev.call(canvasTab, "select", [paperID]);
				const canvas = canvasTab.app.view.canvas;
				if (!canvas.cards.length) {
					for (const item of cards) canvas.addPaper(canvasTab.app.byID.get(String(item.id)));
				}
				if (canvas.cards.length !== cards.length || !canvas.paperCard(paperID)) throw Error("Missing benchmark card");
				canvas.fit(false);
				await paint();
				result.canvas = clock() - time;
				if (canvasTab.app.state.view !== "desk" || !canvasTab.app.selected.has(paperID)) throw Error("selection missing on the canvas");
				dev.win.Zotero_Tabs.close(canvasTab.id);
				dev.win.Zotero_Tabs.select(id);
				await paint();
				if (dev.plugin._tabs.size !== 1 || app !== tab.page.CitationGraphPage.app) throw Error("The canvas tab replaced the graph tab");
				await changeView("graph");
				await dev.wait(900);
				dev.win.Zotero_Tabs.close(id);
				await dev.wait(300);
				return result;
			});
		}
	}
	finally {
		if (CitationGraph.pref("devQuit", false)) dev.quit();
	}
}
