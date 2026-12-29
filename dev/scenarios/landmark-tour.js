/* Frame-stepped README showcase. Every frame comes from the real graph tab
 * with the same camera and opacity animations as a normal zoom. Use the
 * landmark-motion scenario for real-time gesture and responsiveness checks. */
/* global IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1344, 832);
	const n = plugin.pref("demoSize", 3000);
	const { collection } = await dev.seedSynthetic({ n, seed: 137, name: "Research library" });
	await dev.wait(900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "graph tab");
	const view = await dev.until(() => tab.page.CitationGraphPage?.app?.view, 35000, "graph view");
	const entry = plugin._tabs.get(id);
	if (!entry.pane.collapsed) await dev.call(tab, "command", "pane");
	await dev.until(() => entry.pane.collapsed && !view._layoutJob && view.density?.current?.links.length &&
		view.viewport._raf == null && !view.density.camera.moving, 70000, "whole collection");
	await tab.doc.fonts.ready;
	await dev.wait(850);

	const home = { ...view.viewport.t };
	const focus = choosePaper(view);
	const clip = await recorder(dev, tab, view);
	const overview = view.density.current.points.length;
	dev.ok("overview", { count: view.nodes.length, links: view.links.length, landmarks: overview, zoom: home.k });
	await dev.shot("overview", { scale: 1 });
	await clip.frame(800);

	// Pause briefly at each useful reading distance. The application
	// decides which papers and labels fit, including at the zoom limits.
	for (const k of [Math.sqrt(home.k * 1.15), 1.15, 3.3, view.viewport.max]) {
		await clip.zoom(focus, k, 1.55);
		await clip.settle();
		await dev.shot("zoom-" + Math.round(100 * k), { scale: 1 });
	}
	const mark = view.density.elements.get(focus.id);
	if (!mark || Math.abs(view.viewport.t.k - view.viewport.max) > .00001) throw Error("Did not reach the chosen paper");
	const centre = mark.element._body.getBoundingClientRect();
	mark.element.dispatchEvent(new tab.win.PointerEvent("pointerenter", {
		clientX: centre.x + centre.width / 2, clientY: centre.y + centre.height / 2
	}));
	await clip.settle();
	await dev.until(() => !view.app.el.tip.hidden, 3000, "title and citation counts");
	await dev.shot("paper", { scale: 1 });
	await clip.frame(1400);
	dev.ok("paper", { title: focus.title, zoom: view.viewport.t.k, links: view.density.camera.visibleLinks });
	mark.element.dispatchEvent(new tab.win.PointerEvent("pointerleave"));
	await clip.settle();

	for (const k of [2.4, .67, home.k]) {
		await clip.zoom(focus, k, 1.55, k === home.k ? home : null);
		await clip.settle();
	}
	if (view.density.current.points.length !== overview || Math.abs(view.viewport.t.k - home.k) > .00001) throw Error("Overview changed");
	await dev.shot("return", { scale: 1 });
	await clip.frame(450);
	dev.ok("return", await clip.finish());
	win.Zotero_Tabs.close(id);
}

function choosePaper(view) {
	const { width, height } = view.svg.getBoundingClientRect();
	const offset = p => Math.hypot(p.x - width / 2, p.y - height / 2);
	const central = view.density.current.points.filter(p => offset(p) < height * .24);
	central.sort((a, b) => b.paper.local - a.paper.local || offset(a) - offset(b));
	return central[0].paper;
}

async function recorder(dev, tab, view) {
	const enabled = dev.plugin.pref("devCapture", false);
	const output = PathUtils.join(dev.out, "tour");
	const rate = enabled ? 60 : 8;
	const times = [];
	let clock = 0;
	if (enabled) await IOUtils.makeDirectory(output);

	async function frame(duration = 1000 / rate) {
		await new Promise(resolve => dev.win.requestAnimationFrame(resolve));
		if (!enabled) return;
		times.push(clock);
		clock += duration;
		const name = await dev.shot(String(times.length).padStart(5, "0"), { scale: 1 });
		await IOUtils.move(PathUtils.join(dev.out, name), PathUtils.join(output, name));
	}

	async function zoom(focus, k, seconds, home) {
		const { width, height } = view.svg.getBoundingClientRect();
		const from = view.viewport.t;
		const anchorX = from.x + from.k * focus.x, anchorY = from.y + from.k * focus.y;
		const targetX = home ? home.x + k * focus.x : width * .46;
		const targetY = home ? home.y + k * focus.y : height * .48;
		const steps = Math.round(seconds * rate);
		for (let i = 1; i <= steps; i++) {
			const phase = i / steps;
			const t = phase * phase * (3 - 2 * phase);
			const scale = i === steps ? k : from.k * Math.pow(k / from.k, t);
			const x = anchorX + (targetX - anchorX) * t - scale * focus.x;
			const y = anchorY + (targetY - anchorY) * t - scale * focus.y;
			const current = view.viewport.t;
			const ratio = scale / current.k;
			// A scalar pivot crosses Zotero's frame boundary without passing a
			// privileged object to the content page.
			view.viewport.zoomAt((x - ratio * current.x) / (1 - ratio), (y - ratio * current.y) / (1 - ratio), ratio);
			if (Math.abs(view.viewport.t.k - scale) > .00001) throw Error("Zoom did not reach " + scale);
			await frame();
		}
	}

	// Sample the browser's own fade at regular intervals, independent
	// of how long it takes to write a PNG on this particular machine.
	async function settle() {
		const start = dev.win.performance.now();
		while (view.density.camera.moving) {
			if (dev.win.performance.now() - start > 4000) throw Error("Detail update did not settle");
			await dev.wait(8);
		}
		const effects = tab.doc.getAnimations().filter(animation => view.world.contains(animation.effect.target));
		if (!enabled || !effects.length) {
			await dev.wait(360);
			return frame(280);
		}
		clock += dev.win.performance.now() - start;
		const duration = Math.max(...effects.map(effect => effect.effect.getTiming().duration));
		for (const animation of effects) animation.pause();
		for (let ms = 0; ms < duration; ms += 1000 / rate) {
			for (const animation of effects) animation.currentTime = Math.min(animation.effect.getTiming().duration, ms);
			await frame();
		}
		for (const animation of effects) animation.finish();
		await frame(180);
	}

	async function finish() {
		if (enabled) await IOUtils.writeJSON(PathUtils.join(output, "timestamps.json"), times);
		return { frames: times.length, duration: Math.round(clock), zoom: view.viewport.t.k };
	}
	return { frame, zoom, settle, finish };
}
