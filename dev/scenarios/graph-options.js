/* Run the three designs against the same collection in the real Zotero tab. */
/* global IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1400, 900);
	const count = plugin.pref("demoSize", 3000);
	const { collection, items } = await dev.seedSynthetic({ n: count, seed: 137, name: "Research library" });
	await dev.wait(900);
	const start = Date.now();
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "native tab");
	const page = await dev.until(() => tab.page.CitationGraphPage?.app?.view && tab.page.CitationGraphPage.app, 25000, "Graph view");
	const view = page.view;
	const svg = tab.doc.querySelector("svg.graph");
	const control = tab.doc.querySelector("#graph-density");
	await dev.until(() => !view._layoutJob && view.density?.current?.points.length, 60000, "paper layout");
	if (!svg || page.picker || page.nodes.length !== items.length || !page.links.citation.length) throw Error("Incomplete graph");
	dev.ok("native graph", { elapsed: Date.now() - start, count: items.length, links: page.links.citation.length });
	for (const mode of ["landmarks", "communities", "lens"]) {
		tab.doc.querySelector("#papers").scrollTop = 0;
		control.value = mode;
		control.dispatchEvent(new tab.win.Event("change", { bubbles: true }));
		await dev.wait(650);
		if (view.density.mode !== mode || tab.doc.querySelector("svg.graph") !== svg || page.view !== view) throw Error("Graph was replaced in " + mode + " (" + view.density.mode + ")");
		const { points, links } = view.density.current;
		if (!points.length) throw Error("No marks");
		await dev.shot(mode, { scale: 1 });
		const camera = view.viewport;
		const recording = await demonstrate(dev, tab, view, mode);
		if (view.viewport !== camera || tab.doc.querySelector("svg.graph") !== svg) throw Error("Zoom replaced the canvas");
		if (view.gNodes.children.length !== view.density.current.points.length) throw Error("Obsolete marks in " + mode);
		dev.ok(mode, { marks: points.length, links: links.length, ...recording });
	}
	win.Zotero_Tabs.close(id);
	for (const size of [1, 4, 50, 100]) {
		const small = await plugin.openGraph(plugin.scopeForItems(items.slice(0, size)));
		const graph = await dev.until(() => {
			const frame = dev.tab();
			return frame?.id === small && frame.page.CitationGraphPage?.app?.view;
		}, 15000, "small graph");
		if (graph.density || graph.nodes.length !== size) throw Error("Small graph changed");
		win.Zotero_Tabs.close(small);
	}
	dev.ok("small graph");
}


// Capture the live application window only. Timing comes from the same
// monotonic clock as the gestures, including pauses and slower frames.
async function recorder(dev, mode) {
	const enabled = dev.plugin.pref("devCapture", false);
	const output = PathUtils.join(dev.out, mode);
	const times = [];
	if (enabled) await IOUtils.makeDirectory(output);
	const now = () => dev.win.performance.now();
	async function frame() {
		if (!enabled) return;
		times.push(now());
		const name = await dev.shot(String(times.length).padStart(5, "0"), { scale: 1 });
		await IOUtils.move(PathUtils.join(dev.out, name), PathUtils.join(output, name));
	}
	async function hold(ms) {
		await frame();
		await dev.wait(enabled ? ms : Math.min(ms, 450));
		await frame();
	}
	async function record(ms, action) {
		const start = now();
		let previous = 0;
		while (previous < 1) {
			const phase = Math.min(1, (now() - start) / ms);
			const progress = phase * phase * (3 - 2 * phase);
			if (action) action(progress - previous);
			previous = progress;
			await dev.wait(19);
			await frame();
		}
	}
	async function finish() {
		if (enabled) await IOUtils.writeJSON(PathUtils.join(output, "timestamps.json"), times);
		return { frames: times.length, duration: Math.round(times.length ? times.at(-1) - times[0] : 0) };
	}
	return { frame, hold, record, finish };
}

async function demonstrate(dev, tab, view, mode) {
	const capture = await recorder(dev, mode);
	const { doc, win } = tab;
	const svg = doc.querySelector("svg.graph");
	const graph = view.density;
	const bounds = svg.getBoundingClientRect();
	const centre = { x: bounds.width / 2, y: bounds.height / 2 };
	const gap = p => Math.hypot(p.x - centre.x, p.y - centre.y);
	const nearest = test => graph.current.points.filter(test).sort((a, b) => gap(a) - gap(b))[0];
	const wheel = async (target, factor, duration) => {
		const x = bounds.left + target.x, y = bounds.top + target.y;
		await capture.record(duration, amount => {
			svg.dispatchEvent(new win.WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true,
				clientX: x, clientY: y, deltaY: -100 * Math.log(factor) * amount }));
		});
	};
	await capture.hold(1400);
	if (mode !== "lens") {
		const target = nearest(point => mode === "landmarks" || point.region);
		await wheel(target, mode === "landmarks" ? 2.45 : 2.75, 1560);
		await capture.hold(1050);
		await dev.shot(mode + "-closer", { scale: 1 });
		const child = nearest(p => mode === "landmarks" || p.region) || target;
		await wheel(child, mode === "landmarks" ? 2.05 : 3.4, 1770);
		await capture.hold(850);
		if (mode === "communities") {
			const closest = nearest(p => p.region);
			if (closest) await wheel(closest, 2.45, 1220);
			await capture.hold(850);
		}
	}
	else {
		const list = doc.querySelector("#papers");
		list.scrollTop = 0;
		await dev.wait(160);
		const first = doc.querySelectorAll("#papers [data-item]")[1];
		first.click();
		await capture.record(620);
		await capture.hold(950);
	}
	// Prefer a connected point in the middle so direction can be verified
	// against the native Citations section during playback.
	const linked = new Set(graph.current.links.flatMap(link => [link.a.id, link.b.id]));
	const candidate = mode === "lens" ? graph.current.points.filter(p => p.paper && !p.context && !p.focus)
		.sort((a, b) => b.paper.local - a.paper.local)[0] : nearest(p => p.paper && linked.has(p.id)) || nearest(p => p.paper);
	if (!candidate) throw Error("No individual paper after zooming " + mode);
	await dev.call(tab, "select", [candidate.id]);
	await capture.record(650);
	const entry = dev.plugin._tabs.get(tab.id);
	await dev.until(() => String(entry.details.item?.id) === candidate.id && !entry.pane.hidden, 6000, "native details");
	await capture.hold(1350);
	await dev.shot(mode + "-paper", { scale: 1 });
	if (mode === "lens") {
		const rows = doc.querySelectorAll("#papers [data-item]");
		rows[2].click();
		await capture.record(720);
		await capture.hold(1400);
	}
	if (mode === "landmarks") {
		await wheel(centre, 1 / graph.geometry().ratio, 1700);
		await capture.hold(1250);
	}
	await dev.call(tab, "select", []);
	if (mode === "communities") {
		const box = svg.getBoundingClientRect();
		const focus = { x: box.width / 2, y: box.height / 2 };
		await wheel(focus, 1 / graph.geometry().ratio, 1720);
	}
	doc.querySelector("#zoom-fit").click();
	await capture.record(520);
	await capture.hold(700);
	return capture.finish();
}
