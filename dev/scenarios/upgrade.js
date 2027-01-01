/* global CitationGraph, IOUtils, PathUtils, Zotero */
/* exported scenario */
// The old installer saves two different scopes. Edit one after upgrading,
// roll back and upgrade again. All four launches use the same test profile.
async function scenario(dev) {
	const path = PathUtils.join(dev.out, "expected.json");
	const { plugin } = dev;
	const expected = (await IOUtils.exists(path)) ? await IOUtils.readJSON(path) : null;
	const phase = !expected ? "seed" : expected.version === plugin.version ? "back" : expected.returned ? "reopen" : "upgrade";
	if (phase === "upgrade" || phase === "reopen") dev.report.upgrade = { from: expected.version, to: plugin.version };
	if (phase === "back" && !expected.upgraded) throw Error("A different release must open the work in between");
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
	const saved = expected || await seed(dev);
	const [tabs, contents] = {
		seed: ["seed both tabs", "graph, tags and attachments"],
		upgrade: ["restore both tabs", "graph, tags and attachments"],
		back: ["tabs of the earlier version", "work of the earlier version"],
		reopen: ["restore tabs after rollback", "recover the newer edit"]
	}[phase];
	await dev.step(tabs, async () => {
		await dev.until(() => plugin._tabs.size === 2, 15000, "two graph tabs");
		const scopes = [...plugin._tabs.values()].map(entry => JSON.stringify(entry.scope));
		for (const scope of saved.scopes) {
			if (!scopes.includes(JSON.stringify(scope))) throw Error("Missing scope " + JSON.stringify(scope));
		}
		return plugin.version;
	});
	await dev.step(contents, async () => {
		const { frame, app } = await page(dev, entry => entry.scope.type === "collection", "collection");
		dev.win.Zotero_Tabs.select(frame.id);
		const paper = Zotero.Items.get(saved.ids[0]);
		if (!paper.hasTag("project:translation")) throw Error("Missing Zotero tag");
		const pdfs = app.nodes.filter(node => node.pdf).length;
		if (phase === "seed") {
			saved.pdfs = pdfs;
			saved.items = app.nodes.length;
		}
		if (!pdfs || saved.pdfs !== pdfs || app.nodes.length !== saved.items) throw Error("Collection contents changed");
		const view = saved.upgraded ? "timeline" : "graph";
		await dev.until(() => app.state.view === view, 8000, "collection in " + view);
		if (phase === "upgrade") {
			await dev.call(frame, "command", "view", "timeline");
			await dev.until(() => app.state.view === "timeline" && app.edit === app.saved && !app.failedSave, 10000, "edited collection");
			saved.upgraded = true;
		}
		if (phase === "back") saved.returned = true;
		await dev.shot("collection-" + phase + "-" + plugin.version);
		return { view: app.state.view, tagged: paper.key, items: app.nodes.length, pdfs };
	});
	if (dev.report.steps.some(step => !step.ok)) return;
	await checkGraphView(dev, phase);
	await dev.shot("upgrade-" + phase + "-" + plugin.version);
	await IOUtils.writeJSON(path, saved);
}

async function seed(dev) {
	const { plugin } = dev;
	const { items, collection, pdfs } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", "") });
	if (!pdfs) throw Error("Need a PDF fixture");
	items[0].addTag("project:translation");
	await items[0].saveTx();
	const papers = items.slice(0, 2);
	const scopes = [{ type: "collection", id: collection.id }, plugin.scopeForItems(papers)];
	for (const scope of scopes) await plugin.openGraph(scope);
	return { version: plugin.version, scopes, ids: papers.map(item => item.id) };
}

// The selection stays on Timeline throughout the collection edit and rollback.
async function checkGraphView(dev, phase) {
	await dev.action(phase === "seed" ? "Leave the selection on Timeline" : "Reopen the saved Timeline", async () => {
		const { frame, app } = await page(dev, entry => entry.scope.type === "items", "selection");
		dev.win.Zotero_Tabs.select(frame.id);
		if (phase === "seed") await dev.call(frame, "command", "view", "timeline");
		await dev.until(() => app.state.view === "timeline" && app.edit === app.saved && !app.failedSave, 10000, "saved Timeline");
		dev.report.selectionView = app.state.view;
	});
}

/** The frame and app of the tab that shows a scope. */
async function page(dev, match, label) {
	return dev.until(() => {
		const open = [...dev.plugin._tabs].find(([, entry]) => match(entry));
		const frame = open && dev.frame(open[1].iframe, open[0]);
		const app = frame?.page?.CitationGraphPage?.app;
		return app?.view && { frame, app, entry: open[1] };
	}, 15000, label);
}
