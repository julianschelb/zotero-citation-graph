/* Exercise the same collection as landmark-comparison using real wheel events.
 * CG_CAPTURE also saves timestamped frames of the isolated Zotero window. */
/* global IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	await dev.resize(1400, 900);
	const { collection } = await dev.seedSynthetic({
		n: 300, seed: 137, collections: 8, name: "Interdisciplinary research"
	});
	await dev.wait(900);
	const id = await plugin.openGraph({ type: "collection", id: collection.id }, { detail: true });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "collection tab");
	const view = await dev.until(() => tab.page.CitationGraphPage?.app?.view, 20000, "graph view");
	const entry = plugin._tabs.get(id);
	if (!entry.pane.collapsed) await dev.call(tab, "command", "pane");
	await dev.until(() => entry.pane.collapsed && !view._layoutJob && view.density?.current?.links.length &&
		view.viewport._raf == null, 20000, "full layout");
	await tab.doc.fonts.ready;
	await dev.wait(850);
	if (view.svg.getAttribute("data-detail") !== "landmarks") throw Error("Expected Landmarks");

	const home = { ...view.viewport.t };
	const focus = centralLandmark(view);
	const clip = await recorder(dev);
	await clip.hold(800);
	await gesture(dev, tab, view, focus.paper, clip, "zoom in", 2240, step => ({
		ctrlKey: true, clientX: focus.x, clientY: focus.y, deltaY: -100 * Math.log(3) * step
	}));
	await gesture(dev, tab, view, focus.paper, clip, "pan", 1540, step => ({
		deltaX: 180 * step, deltaY: -56 * step
	}));

	// Offset the return pivot by the pan divided by (magnification - 1).
	// This undoes both gestures without snapping to a preset camera.
	await gesture(dev, tab, view, focus.paper, clip, "zoom out", 2400, step => ({
		ctrlKey: true, clientX: focus.x + 90, clientY: focus.y - 28, deltaY: 100 * Math.log(3) * step
	}), home);
	await clip.finish();
	win.Zotero_Tabs.close(id);
}

function centralLandmark(view) {
	const { left, top, width, height } = view.svg.getBoundingClientRect();
	const distance = point => Math.hypot(point.x - width / 2, point.y - height / 2);
	const nearby = view.density.current.points.filter(point => distance(point) < Math.min(width, height) * .2);
	nearby.sort((a, b) => b.paper.local - a.paper.local || distance(a) - distance(b));
	const focus = nearby[0];
	if (!focus?.paper.local) throw Error("No connected landmark near the centre");
	return { paper: focus.paper, x: Math.round(left + focus.x), y: Math.round(top + focus.y) };
}

// Check the rendered circle before yielding to a frame. Updating the camera
// value alone would miss a lag between the gesture and the visible graph.
function projectionError(view, paper) {
	const { x, y, k } = view.viewport.t;
	const graph = view.svg.getBoundingClientRect();
	const body = view.gNodes.querySelector('.node[data-item="' + paper.id + '"] .body');
	if (!body) throw Error("The central landmark disappeared");
	const rect = body.getBoundingClientRect();
	const dx = rect.left + rect.width / 2 - graph.left - (x + k * paper.x);
	const dy = rect.top + rect.height / 2 - graph.top - (y + k * paper.y);
	const error = Math.hypot(dx, dy);
	if (!Number.isFinite(error) || error > .1) throw Error("Paper missed its projection by " + error + " px");
	return error;
}

function sendWheel(tab, view, input) {
	const before = view.viewport.t;
	const wheel = new tab.win.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaMode: 0, ...input });
	view.svg.dispatchEvent(wheel);
	const after = view.viewport.t;
	if (after.x === before.x && after.y === before.y && after.k === before.k) throw Error("Wheel input had no effect");
}

function checkHome(view, home) {
	const { x, y, k } = view.viewport.t;
	if (Math.hypot(x - home.x, y - home.y) > .1 || Math.abs(k - home.k) > .0001) {
		throw Error("The camera did not return to its starting point");
	}
}

async function gesture(dev, tab, view, paper, clip, name, duration, input, home) {
	const edges = Array.from(view.gLinks.children);
	if (!edges.length) throw Error("Missing links before " + name);
	// A stalled animation frame can put a pause between two wheel events.
	// Keep the identity check strict and report which side of input changed.
	const sameLinks = () => view.gLinks.childElementCount === edges.length &&
		edges.every(edge => edge.parentNode === view.gLinks);
	let error = 0, events = 0, previous, maxGapMs = 0;
	await clip.record(duration, step => {
		const now = tab.win.performance.now();
		const gap = events ? now - previous : 0;
		maxGapMs = Math.max(maxGapMs, gap);
		previous = now;
		const moving = view.density.camera.moving;
		const before = sameLinks();
		sendWheel(tab, view, input(step));
		if (!before || !sameLinks() || (events && !moving)) {
			const phase = before ? "on" : "before";
			throw Error("Interrupted links during " + name + " " + phase + " wheel " + (events + 1)
				+ ", gap " + gap + " ms, camera moving " + moving);
		}
		error = Math.max(error, projectionError(view, paper));
		events++;
	});
	const fades = await observeTransition(tab, view, clip);
	await clip.hold(580);
	const settled = projectionError(view, paper);
	if (home) checkHome(view, home);
	const result = { events, maxGapMs, maxErrorPx: error, settledErrorPx: settled, zoom: view.viewport.t.k,
		links: view.density.current.links.length, fades };
	if (home && !clip.enabled) result.reversal = await reverseDuringFade(tab, view, paper, clip, home);
	dev.ok(name, result);
}

// Sample a real intermediate opacity. Keyframes alone would also pass for
// an animation that jumped from the first value straight to the last.
function intermediateOpacity(tab, animations, start) {
	const animation = animations?.find(({ effect }) => Number(effect.getKeyframes()[0].opacity) === start);
	if (!animation) return;
	const opacity = Number(tab.win.getComputedStyle(animation.effect.target).opacity);
	if (opacity > 0 && opacity < 1) return opacity;
}

async function observeTransition(tab, view, clip, reverse) {
	const reduced = tab.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const samples = {};
	await clip.transition(() => {
		if (view.density.camera.moving) return false;
		const retiring = view.world.querySelector(".retiring");
		// In the chrome test harness, getAnimations on an SVG group only
		// sees the group itself. Inspect descendants through the document.
		const effects = tab.doc.getAnimations();
		const links = effects.filter(animation => view.gLinks.contains(animation.effect.target));
		const marks = effects.filter(animation => view.gNodes.contains(animation.effect.target));
		if (reduced && (retiring || links.length || marks.length)) throw Error("Unexpected animation with reduced motion");
		samples.link ??= intermediateOpacity(tab, links, 0);
		samples.mark ??= intermediateOpacity(tab, marks, 0);
		samples.outgoing ??= intermediateOpacity(tab, retiring?.getAnimations(), 1);
		if (reverse && (reduced || samples.outgoing)) {
			reverse();
			reverse = null;
			return false;
		}
		return !retiring && !links.length && !marks.length && !view.density.camera.fading.size;
	});
	if (!reduced && !(samples.link && samples.mark && samples.outgoing)) {
		throw Error("Missing intermediate opacity in " + JSON.stringify(samples));
	}
	return reduced ? "reduced motion" : samples;
}

// Reverse when the exiting layer first becomes translucent. Both generations
// must finish even though the second gesture starts before the first fade ends.
async function reverseDuringFade(tab, view, paper, clip, home) {
	const { x, y } = centralLandmark(view);
	const zoom = factor => sendWheel(tab, view, { ctrlKey: true, clientX: x, clientY: y, deltaY: -100 * Math.log(factor) });
	// In contrast to continuous input, a pause must let the graph add
	// detail before another wheel event reverses the unfinished fade.
	const initial = view.density.current;
	const start = tab.win.performance.now();
	let pauseMs, addedLinks;
	zoom(3);
	if (view.density.current !== initial) throw Error("Detail changed on the first wheel event");
	const fades = await observeTransition(tab, view, clip, () => {
		pauseMs = tab.win.performance.now() - start;
		addedLinks = view.density.current.links.length - initial.links.length;
		if (view.density.current === initial || addedLinks <= 0) throw Error("No new links after pausing");
		zoom(1 / 3);
		projectionError(view, paper);
	});
	checkHome(view, home);
	if (view.gNodes.childElementCount !== view.density.current.points.length) throw Error("Obsolete paper after reversal");
	return { fades, pauseMs, addedLinks, errorPx: projectionError(view, paper) };
}

async function recorder(dev) {
	const enabled = dev.plugin.pref("devCapture", false);
	const output = PathUtils.join(dev.out, "landmarks");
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
		if (!enabled) return;
		await frame();
		await dev.wait(ms);
		await frame();
	}
	// The camera and animation state determine when the test can continue.
	// Keep enough footage around the transition to inspect it in the clip.
	async function transition(settled) {
		const start = now();
		do {
			await new Promise(resolve => dev.win.requestAnimationFrame(resolve));
			const done = settled();
			await frame();
			if (done && (!enabled || now() - start >= 660)) return;
		} while (now() - start < 5000);
		throw Error("The graph still has pending detail or retiring marks");
	}
	// A background window can wait hundreds of milliseconds for a frame.
	// Drive the continuous gesture independently of paint, with the next
	// event queued before rendering can consume the camera’s rest interval.
	async function continuous(action) {
		let previous = 0;
		const events = 18;
		for (let index = 1; index <= events; index++) {
			const next = index < events ? dev.wait(16) : null;
			const phase = index / events;
			const progress = phase * phase * (3 - 2 * phase);
			action(progress - previous);
			previous = progress;
			if (next) await next;
		}
	}
	async function record(ms, action) {
		if (!enabled) return continuous(action);
		const start = now();
		const duration = ms;
		let previous = 0;
		while (previous < 1) {
			await new Promise(resolve => dev.win.requestAnimationFrame(resolve));
			const phase = Math.min(1, (now() - start) / duration);
			const progress = phase > .99999 ? 1 : phase * phase * (3 - 2 * phase);
			if (progress > previous) action(progress - previous);
			previous = progress;
			await frame();
		}
	}
	async function finish() {
		if (enabled) await IOUtils.writeJSON(PathUtils.join(output, "timestamps.json"), times);
	}
	return { enabled, hold, record, transition, finish };
}
