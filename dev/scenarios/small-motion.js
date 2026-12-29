/* Keep the ordinary Constellation interactive while labels and links fade. */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1400, 900);
	const { collection } = await dev.seed({ limit: 32 });
	await dev.wait(900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "collection tab");
	const view = await dev.until(() => tab.page.CitationGraphPage?.app?.view, 15000, "graph");
	await tab.doc.fonts.ready;
	await dev.wait(800);
	const papers = Array.from(view.nodes, paper => ({ paper, group: paper._g, x: paper.x, y: paper.y }));
	const links = Array.from(view.links, link => ({ link, path: link._p }));
	const reduced = tab.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
	checkDrawing(view, papers, links);
	dev.ok("small graph", { papers: papers.length, links: links.length, reduced });

	// Force collisions even on wide displays. Follow the same hidden labels
	// as the wheel opens space for them in the centre of the screen.
	const home = view.viewport.t.k;
	zoom(tab, view, .18);
	await dev.wait(550);
	const hidden = Array.from(view.gNodes.querySelectorAll(".node.nolabel .lab"));
	if (!hidden.length) throw Error("No crowded labels to test");
	zoom(tab, view, home);
	dev.ok("label fade", await measure(tab, hidden, reduced, true));
	checkDrawing(view, papers, links);

	const paper = view.gNodes.querySelector(".node:not(.nolabel)");
	paper.dispatchEvent(new tab.win.PointerEvent("pointerenter"));
	const dim = Array.from(view.gLinks.querySelectorAll(".link.dim"));
	if (!dim.length) throw Error("Hover did not dim unrelated links");
	dev.ok("link fade", await measure(tab, dim, reduced, false));
	paper.dispatchEvent(new tab.win.PointerEvent("pointerleave"));
	await dev.wait(550);
	checkDrawing(view, papers, links);
	if (view.gLinks.querySelector(".dim")) throw Error("Hover left links dimmed");
	dev.ok("same layout", await checkSideChange(dev, tab, view, reduced));
	win.Zotero_Tabs.close(id);
}

// Constrain one real label to the space above its dot without moving the graph.
async function checkSideChange(dev, tab, view, reduced) {
	const paper = view.nodes.find(node => node._where === "below" && !node._g.classList.contains("nolabel"));
	if (!paper) throw Error("No visible label below a dot");
	const index = view.nodes.indexOf(paper);
	const papers = view.nodes.slice(index, index + 1);
	const options = dev.into(tab, { selected: new Set(), stableSides: true, animateMoves: !reduced });
	const group = paper._g;
	const main = group.querySelector("text.main");
	const width = paper._labelWidth + 16, height = 200, scale = view._z;
	function arrange(centerY) {
		const screen = { x: width / 2 - paper.x, y: centerY - paper.y, k: 1, scale, width, height };
		view.labels.arrange(papers, papers, dev.into(tab, screen), options);
	}

	// Read the rendered title, since the destination transform can change before it moves.
	function offset() {
		if (!group.contains(main) || group.querySelectorAll("text.main").length !== 1 || group.classList.contains("nolabel")) {
			throw Error("Title replaced, duplicated or hidden while changing sides");
		}
		const title = main.getBoundingClientRect(), dot = group._body.getBoundingClientRect();
		return title.top + title.height / 2 - (dot.top + dot.height / 2);
	}
	const before = offset();
	arrange(height - paper._r * scale - 4);
	const samples = [offset()];
	const start = tab.win.performance.now();
	do {
		await new Promise(resolve => tab.win.requestAnimationFrame(resolve));
		samples.push(offset());
	} while (tab.win.performance.now() - start < 550);
	const after = samples.at(-1);
	if (!(before > 0 && after < 0)) throw Error("Title did not move above the dot");
	const intermediate = samples.find(value => value > after + 1 && value < before - 1);
	if (reduced && samples.some(value => Math.abs(value - after) > 1)) throw Error("Title animated with reduced motion");
	if (!reduced && intermediate === undefined) throw Error("Title jumped to the opposite side");

	arrange(height / 2);
	if (paper._where !== "above" || Math.abs(offset() - after) > 1) throw Error("Title switched back when space returned");
	return { before, intermediate: intermediate ?? null, after };
}

function zoom(tab, view, target) {
	const bounds = view.svg.getBoundingClientRect();
	view.svg.dispatchEvent(new tab.win.WheelEvent("wheel", {
		bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 * Math.log(target / view.viewport.t.k),
		clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2
	}));
	if (Math.abs(view.viewport.t.k - target) > .0001) throw Error("Wheel zoom missed " + target);
}

// Check rendered opacity between the two endpoints. The final dimmed link
// opacity varies with the colour scheme, so read it from the settled graph.
async function measure(tab, elements, reduced, appearing) {
	const samples = elements.map(() => []);
	const start = tab.win.performance.now();
	do {
		await new Promise(resolve => tab.win.requestAnimationFrame(resolve));
		elements.forEach((element, index) => {
			const style = tab.win.getComputedStyle(element);
			samples[index].push(style.display === "none" ? 0 : Number(style.opacity));
		});
	} while (tab.win.performance.now() - start < 550);
	const changed = samples.filter(values => appearing ? values.at(-1) === 1 : values.at(-1) < 1);
	if (!changed.length) throw Error("Expected an opacity change");
	const middle = changed.flatMap(values => values.filter(value => value > (appearing ? 0 : values.at(-1)) && value < 1));
	if (reduced && middle.length) throw Error("Unexpected fade with reduced motion");
	if (!reduced && !middle.length) throw Error("Opacity jumped directly to its final value");
	return { changed: changed.length, intermediate: middle[0] ?? null };
}

function checkDrawing(view, papers, links) {
	if (view.density || view.layoutName !== "force") throw Error("Expected the ordinary Constellation");
	if (papers.length !== 32 || links.length !== 70 || view.gNodes.childElementCount !== 32 ||
		view.gLinks.childElementCount !== 70) throw Error("Incomplete small collection");
	for (const { paper, group, x, y } of papers) {
		if (paper._g !== group || group.parentNode !== view.gNodes || x !== paper.x || y !== paper.y) {
			throw Error("Paper moved or was replaced: " + paper.title);
		}
	}
	for (const { link, path } of links) {
		if (link.kind !== "citation" || link._p !== path || path.parentNode !== view.gLinks) throw Error("Citation replaced");
	}
}
