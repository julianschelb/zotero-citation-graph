/* Offline L04/L05. Use an empty disposable library. Grow it between measurements,
 * retaining the IDs, keys and membership of the first twenty journal articles. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const request = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => {
		requests++;
		throw Error("Unexpected catalogue request");
	};
	try {
		await measureLibrary(dev);
	}
	finally {
		resolver.getJSON = request;
		if (requests) dev.fail("offline", requests + " unexpected requests");
		else dev.ok("offline", { requests });
		for (const id of plugin._tabs.keys()) win.Zotero_Tabs.close(id);
		if (plugin.pref("devQuit", false)) dev.quit();
	}
}

async function measureLibrary(dev) {
	const { plugin, win } = dev;
	const { classes, interfaces } = win.Components;
	const memory = classes["@mozilla.org/memory-reporter-manager;1"].getService(interfaces.nsIMemoryReporterManager);
	const ceiling = 2200000000;
	const sizes = [20, 1500, 5000, 10000, 25000, 50000, 100000];
	const clock = () => win.performance.now();
	const start = clock();
	const paint = () => new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
	const libraryID = Zotero.Libraries.userLibraryID;
	const library = { type: "library", libraryID };
	const resolver = plugin.resolver();
	const cache = await resolver.load();
	if ((await Zotero.Items.getAll(libraryID)).length || Object.keys(cache.items).length || plugin._tabs.size) {
		throw Error("Library scale test requires an empty library, empty cache and no open graphs");
	}
	const log = PathUtils.join(dev.out, "library-scale.json");
	let n = 0, peak = 0, last;
	async function checkpoint(stage) {
		const resident = memory.resident;
		peak = Math.max(peak, resident);
		const elapsed = clock() - start;
		await IOUtils.writeJSON(log, { stage, n, resident, peak, elapsed, steps: dev.report.steps }, { tmpPath: log + ".tmp" });
		if (!(resident > 0 && resident < ceiling) || elapsed > 720000) {
			throw Error(`Stopped at ${n} papers (${stage}), resident ${resident} bytes after ${Math.round(elapsed)} ms`);
		}
	}
	await dev.resize(1440, 900);
	const root = new Zotero.Collection();
	root.libraryID = libraryID;
	root.name = "Fixed twenty";
	await root.saveTx();
	await dev.selectCollection(root);
	const collection = { type: "collection", id: root.id };
	// A chain of 20 cached papers, plus one unfiled paper citing the first paper.
	// The remaining unfiled records have no cached citation data.
	const core = [];
	const work = i => "https://openalex.org/W90000" + i;
	// Random keys collided during a 100,000-paper fixture import. Use stable
	// keys only on these generated items, leaving Zotero's own generator alone.
	function fixtureKey(number) {
		const digits = String(number).padStart(6, "0").replaceAll("0", "A").replaceAll("1", "B");
		return ["CG", "CX", "CY"].map(prefix => prefix + digits)
			.find(key => key !== note?.key && key !== pdf?.key);
	}
	async function grow(target) {
		while (n < target) {
			const end = Math.min(target, n + 500);
			await Zotero.DB.executeTransaction(async () => {
				for (let i = n + 1; i <= end; i++) {
					const item = new Zotero.Item("journalArticle");
					item.libraryID = libraryID;
					item._generateKey = () => fixtureKey(i);
					const title = "Scale paper " + String(i).padStart(6, "0");
					item.setField("title", title);
					if (i <= 20) item.setCollections([root.id]);
					await item.save({ skipSelect: true });
					if (item.key !== fixtureKey(i)) throw Error("Unexpected fixture key");
					if (i <= 21) {
						core.push(item);
						const refs = i === 1 ? [] : [work(i === 21 ? 1 : i - 1)];
						cache.items[resolver.idOf(item)] = {
							title, updated: "2025-01-01T00:00:00Z",
							openalex: { id: work(i), ids: [work(i)], referenced_works: refs }
						};
					}
					last = item;
				}
			});
			n = end;
			await checkpoint("import");
		}
		resolver._stamp++;
		resolver._libraryIndex.clear();
		await resolver.save();
	}

	// Poll more frequently than the runner's 150 ms default for first interaction.
	async function ready(test, label) {
		const deadline = clock() + 15000;
		while (clock() < deadline) {
			const result = test();
			if (result) return result;
			await dev.wait(12);
		}
		throw Error(`Timed out at ${n}: ${label}`);
	}
	async function close(id) {
		win.Zotero_Tabs.close(id);
		await ready(() => !plugin._tabs.has(id), "close");
	}
	async function graph(scope, count, pane = false) {
		const before = clock();
		const id = await plugin.openGraph(scope, { detail: true });
		const first = core[0], row = `#papers .paper[data-item="${first.id}"]`;
		const tab = await ready(() => {
			const t = dev.tab();
			return t?.id === id && t.doc?.querySelector(row) && t;
		}, "paper list");
		const app = tab.page.CitationGraphPage.app;
		const clicked = clock();
		tab.doc.querySelector(row).click();
		await paint();
		const open = clock() - before;
		if (app.nodes.length !== count || app.byID.get(String(first.id))?.key !== first.key ||
			!app.selected.has(String(first.id)) || !tab.doc.querySelector(row + '[aria-selected="true"]') ||
			!tab.doc.querySelector(`svg.graph .selected[data-item="${first.id}"]`)) throw Error(`Wrong selection or count for ${count} at ${n}`);
		let citations;
		if (pane) {
			const entry = plugin._tabs.get(id);
			const expected = [core[1], core[20]].filter(Boolean).map(it => it.key).sort();
			const rows = await ready(() => {
				const found = entry.details.querySelectorAll(".citation-graph-section .row[data-item]");
				return entry.details.item?.key === first.key && entry.deck.selectedPanel === entry.details &&
					found.length === expected.length && found[0].getBoundingClientRect().width && found;
			}, "library citations in the graph tab");
			await paint();
			const keys = [...rows].map(r => Zotero.Items.get(Number(r.dataset.item)).key).sort();
			if (keys.join() !== expected.join()) throw Error("Wrong library citations at " + n);
			citations = { afterClick: clock() - clicked, keys };
		}
		const items = core.slice(0, count);
		const links = app.data.relations.citation;
		const expected = items.slice(1).map((paper, i) => (i === 19 ? first : items[i]).key + ">" + paper.key);
		const actual = links.map(edge => app.byID.get(edge.s).key + ">" + app.byID.get(edge.t).key);
		if (items.some(it => app.byID.get(String(it.id))?.key !== it.key) || actual.sort().join() !== expected.sort().join()) {
			throw Error("Incorrect membership or citation direction at " + n);
		}
		// Avoid restoring the selection on the next open.
		const edges = links.length;
		dev.call(tab, "select", []);
		await close(id);
		return { open, count, edges, citations };
	}
	async function openLibrary() {
		const id = await plugin.openGraph(library);
		const graph = await ready(() => {
			const t = dev.tab();
			return t?.id === id && t.page?.CitationGraphPage?.app?.view && t;
		}, "direct library graph");
		const app = graph.page.CitationGraphPage.app;
		if (app.picker || !app.data.citationOnly || app.nodes.length !== Math.min(n, 10000) || app.data.total !== n) {
			throw Error("Wrong automatic selection at " + n);
		}
		if (n > 10000 && !graph.doc.getElementById("status-overview")) throw Error("Missing subset notice");
		return graph;
	}
	async function picker() {
		const before = clock();
		const graph = await openLibrary();
		const id = graph.id;
		graph.doc.getElementById("tb-overview").click();
		const tab = await ready(() => {
			const t = dev.tab();
			return t?.id === id && t.doc?.querySelectorAll("#scope-results input").length === 100 && t;
		}, "first page");
		const ui = tab.page.CitationGraphPage.app.picker;
		const count = selector => Number(tab.doc.querySelector(selector + " b").textContent.replace(/\D/g, ""));
		const unfiled = '#scope-group [data-value="direct"]';
		if (ui.detail.hidden || (n > 10000 && ui.detail.textContent !== "Return to Graph") || count(unfiled) !== n - 20 || count('#scope-year [data-value="unknown"]') !== n) {
			throw Error("Wrong overview counts at " + n);
		}
		const first = ui.results.querySelector("input");
		first.click();
		await paint();
		const open = clock() - before;
		if (!first.checked || ui.open.disabled || !ui.summary.textContent.includes(n.toLocaleString()) ||
			!ui.status.textContent.endsWith(n.toLocaleString())) throw Error("Wrong picker size or selection at " + n);
		ui.root.querySelector("#scope-clear").click();
		const filter = clock();
		tab.doc.querySelector(unfiled).click();
		await ready(() => !ui.busy && ui.status.textContent.endsWith((n - 20).toLocaleString()), "unfiled filter");
		const filtered = clock() - filter;
		const page = clock();
		ui.next.click();
		await ready(() => !ui.busy && ui.status.textContent.startsWith("101"), "next page");
		await paint();
		const next = clock() - page;
		const typed = clock();
		ui.input.value = last.key;
		ui.input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
		await ready(() => ui.results.childElementCount === 1, "key search");
		await paint();
		const search = clock() - typed;
		const box = ui.results.querySelector("input");
		if (box.value !== String(last.id)) throw Error("Search returned wrong item at " + n);
		box.click();
		const narrow = clock();
		ui.open.click();
		const one = await ready(() => {
			const t = dev.tab();
			return t && t.id !== id && t.doc?.querySelector("#papers .paper") && t;
		}, "narrowed graph");
		one.doc.querySelector("#papers .paper").click();
		await paint();
		const subset = clock() - narrow;
		const app = one.page.CitationGraphPage.app;
		if (app.nodes.length !== 1 || app.nodes[0].key !== last.key || !app.selected.has(String(last.id)) ||
			!one.doc.querySelector(`svg.graph .selected[data-item="${last.id}"]`)) throw Error("Subset lost identity at " + n);
		await close(one.id);
		await close(id);
		return { open, filtered, next, search, subset, key: last.key };
	}

	let note, pdf;
	for (const target of sizes) {
		const begin = clock();
		await grow(target);
		const imported = clock() - begin;
		if (n === 20) {
			note = new Zotero.Item("note");
			note.libraryID = libraryID;
			note.parentID = core[0].id;
			note.setNote("<p>Scale note</p>");
			await note.saveTx({ skipSelect: true });
			const dir = plugin.pref("devPDFs", "");
			if (dir) pdf = await Zotero.Attachments.importFromFile({ file: PathUtils.join(dir, "1.pdf"), parentItemID: core[0].id });
		}
		await dev.wait(1000);
		dev.ok("fixture " + n, { libraryID, imported, keys: core.map(it => it.key), note: note.key, pdf: pdf?.key, resident: memory.resident });
		await checkpoint("fixture");
		for (let round = 1; round <= 5; round++) {
			const single = await graph(plugin.scopeForItems([core[0]]), 1, true);
			const twenty = await graph(collection, 20);
			await checkpoint("small scopes");
			const full = n > 2500 ? await picker() : await graph(library, n);
			dev.ok(`library ${n} round ${round}`, { single, twenty, full, resident: memory.resident, peak });
			await checkpoint("library");
		}
		for (const child of [note, pdf].filter(Boolean)) await graph(plugin.scopeForItems([child]), 1);
		await graph(plugin.scopeForItems([core[1], note, core[0], pdf].filter(Boolean)), 2);
		dev.ok("child and mixed selection " + n, { note: true, pdf: !!pdf, mixed: true });
		await checkpoint("complete");
	}

	// Measure feedback separately so a cancelled search does not warm a timed round.
	const graphTab = await openLibrary();
	const id = graphTab.id;
	const started = clock();
	graphTab.doc.getElementById("tb-overview").click();
	const tab = await ready(() => {
		const active = dev.tab();
		const status = active?.doc?.querySelector("#scope-status");
		return active?.id === id && status?.textContent && status.getBoundingClientRect().width && active;
	}, "visible overview status");
	await paint();
	const progress = clock() - started;
	const pickerView = tab.page.CitationGraphPage.app.picker;
	await ready(() => !pickerView.busy && pickerView.results.childElementCount === 100, "first hundred papers");

	// Observe the actual host response. Closing the tab must stop work, even
	// when there is no page left to notice a late result.
	const host = plugin._tabs.get(id).iframe._cgHost;
	const search = host.searchScope;
	let pending;
	host.searchScope = (...args) => {
		pending = search(...args);
		return pending;
	};
	const typed = clock();
	pickerView.input.value = last.key;
	pickerView.input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	await paint();
	const feedback = clock() - typed;
	if (!pickerView.busy || !pickerView.status.textContent || pickerView.results.childElementCount) {
		throw Error("Search must replace stale rows with progress");
	}
	await ready(() => !!pending, "search started");
	const closing = clock();
	await close(id);
	if (await pending !== null) throw Error("Closed tab completed a full search");
	const cancelled = clock() - closing;
	if (Math.max(progress, feedback, cancelled) > 1000) {
		throw Error(`Slow feedback in ms: overview ${progress}, typing ${feedback}, cancellation ${cancelled}`);
	}
	dev.ok("progress and cancellation", { progress, feedback, cancelled });
}
