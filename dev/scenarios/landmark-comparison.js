/* Capture the same full Constellation in two packaged builds. Coordinates
 * come from Zotero after the normal layout and camera have settled. */
/* global IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1400, 900);
	const { collection, items } = await dev.seedSynthetic({
		n: 300, seed: 137, collections: 8, name: "Interdisciplinary research"
	});
	await dev.wait(900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id }, { detail: true });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "collection tab");
	const view = await dev.until(() => tab.page.CitationGraphPage?.app?.view, 20000, "graph view");
	if (view.layoutName !== "force") throw Error("Expected Constellation");
	const entry = plugin._tabs.get(id);
	if (!entry.pane.collapsed) await dev.call(tab, "command", "pane");
	await dev.until(() => entry.pane.collapsed && !view._layoutJob && view._zoom == null &&
		view.viewport._raf == null && view.density?.frame == null && view.density?.motion == null &&
		view.nodes.length === items.length, 20000, "full layout");
	await tab.doc.fonts.ready;
	await dev.wait(850);

	const report = snapshot(tab, view);
	if (new Set(report.nodes.map(node => node.title)).size !== items.length) throw Error("Missing or repeated paper title");
	if (!report.counts.citations || !report.counts.dots || !report.counts.labels) throw Error("Incomplete graph");
	await dev.shot("constellation", { scale: 1 });
	await IOUtils.writeJSON(PathUtils.join(dev.out, "positions.json"), report);
	dev.ok("constellation", report.counts);
	win.Zotero_Tabs.close(id);
}

function snapshot(tab, view) {
	const svg = tab.doc.querySelector("svg.graph");
	const graph = svg.getBoundingClientRect();
	const iframe = tab.iframe.getBoundingClientRect();
	const { x, y, k } = view.viewport.t;
	const viewport = { left: iframe.left + graph.left, top: iframe.top + graph.top, width: graph.width, height: graph.height };

	// Compare actual SVG centres where a circle is drawn. Keep projections for
	// every other paper as well, even when drawn as an unlabelled background dot.
	const centres = new Map();
	for (const body of svg.querySelectorAll(".node[data-item] .body")) {
		const rect = body.getBoundingClientRect();
		if (rect.width) centres.set(body.closest(".node").dataset.item, {
			x: iframe.left + rect.left + rect.width / 2, y: iframe.top + rect.top + rect.height / 2
		});
	}
	const nodes = Array.from(view.nodes, paper => {
		const screenX = viewport.left + x + paper.x * k, screenY = viewport.top + y + paper.y * k;
		if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) throw Error("Missing projection for " + paper.title);
		return { title: paper.title, group: paper.group, x: paper.x, y: paper.y, screenX, screenY, drawn: centres.get(paper.id) };
	});
	const citations = Array.from(view.links).filter(link => link.kind === "citation")
		.map(link => [link.source.title, link.target.title]);
	const labels = Array.from(svg.querySelectorAll(".node .lab text.main")).filter(text => text.getBoundingClientRect().width);
	const lines = Array.from(svg.querySelectorAll(".link.citation")).filter(link => link.getAttribute("d"));
	const counts = { papers: nodes.length, citations: citations.length, dots: centres.size, labels: labels.length, lines: lines.length };
	const { x0, y0, x1, y1 } = view.bounds();
	return { counts, viewport, camera: { x, y, k }, bounds: { x0, y0, x1, y1 }, nodes, citations };
}
