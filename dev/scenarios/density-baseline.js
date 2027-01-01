/* Measure Constellation in the packaged app, using a fresh offline profile.
 * These are visual crowding and hit-test measurements, not user timings. */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const counts = [1, 4, 50, 100, 150, 250, 350, 500, 700, 999, 1250];
	const { items } = await dev.seedSynthetic({ n: 1250, seed: 137 });
	// The stock fixture gives every second author the same initial, enough
	// to hit the hidden coauthor edge limit at 700. Vary those initials
	// only, keeping citation links, titles and displayed surnames intact.
	await Zotero.DB.executeTransaction(async () => {
		for (const [index, item] of items.entries()) {
			if (index % 4 === 0) continue;
			const authors = item.getCreators();
			authors[1].firstName = "BCDE"[index % 4] + ".";
			item.setCreators(authors);
			await item.save();
		}
	});
	const windows = [[1440, 900], [980, 720]];
	await dev.resize(...windows[0]);
	await dev.wait(800);
	for (const count of counts) {
		const id = await plugin.openGraph(plugin.scopeForItems(items.slice(0, count)), { detail: true });
		await dev.step("density " + count, async () => {
			const tab = await dev.until(() => {
				const frame = dev.tab();
				const app = frame?.page?.CitationGraphPage?.app;
				return frame?.id === id && (app?.view || app?.picker) && frame;
			}, 45000, "graph tab");
			const app = tab.page.CitationGraphPage.app;
			if (!app.view) {
				await dev.shot("limited-" + count, { scale: 1 });
				throw Error("Detail mode unavailable at " + count + ": " + app.picker.scope?.reason);
			}
			const view = app.view;
			if (view.layoutName !== "force") throw Error("Expected Constellation");
			const results = [];
			for (const [width, height] of windows) {
				await dev.resize(width, height);
				await dev.until(() => !view._layoutJob && view._zoom == null && view.viewport._raf == null &&
					view.nodes?.length === count && !view.density?.camera.moving, 15000, "layout");
				// Outgoing marks remain in the DOM while the previous level fades.
				await dev.until(() => !view.density?.camera.fading.size, 5000, "last fade");
				await dev.wait(300);
				await dev.shot("baseline-" + count + "-" + width, { scale: 1 });
				const result = measure(tab.doc, view, count);
				results.push({ width, height, ...result });
			}
			return results;
		});
		win.Zotero_Tabs.close(id);
		windows.reverse();
		await dev.wait(700);
	}
}

function measure(doc, view, count) {
	const svg = doc.querySelector('svg.graph[data-layout="force"]');
	const box = svg.getBoundingClientRect();
	const dots = Array.from(svg.querySelectorAll(".node .body"), body => {
		const rect = body.getBoundingClientRect();
		return {
			id: body.parentElement.dataset.item, radius: rect.width / 2,
			x: rect.left + rect.width / 2, y: rect.top + rect.height / 2
		};
	});
	if (view.density) {
		// Landmarks draws one backdrop dot per paper and individual controls
		// for the current detail level. Verify both before measuring targets.
		const paths = Array.from(svg.querySelectorAll(".detail-dots"), path => path.getAttribute("d"));
		const drawn = paths.join("").split("M").slice(1).sort();
		const expected = Array.from(view.nodes, paper => paper.x + "," + paper.y + "h0").sort();
		if (drawn.length !== count || expected.some((dot, i) => drawn[i] !== dot)) throw Error("Missing backdrop dot at " + count);
		const ids = new Set(dots.map(dot => dot.id));
		const points = view.density.current.points;
		if (!dots.length || dots.length !== points.length || points.some(point => !ids.has(point.id))) {
			throw Error("Interactive landmarks at " + count + ": " + dots.length + " targets for " + points.length + " papers");
		}
	}
	else if (dots.length !== count) throw Error("Missing dots at " + count);
	const labels = Array.from(svg.querySelectorAll(".node:not(.nolabel) .lab text.main"), text => text.getBoundingClientRect());
	const visible = labels.filter(rect => rect.width && rect.left >= box.left && rect.right <= box.right &&
		rect.top >= box.top && rect.bottom <= box.bottom);
	return {
		pane: [box.width, box.height], papers: count, targets: dots.length, labels: visible.length,
		...measureTargets(doc, dots), ...measureEdges(view, dots, box)
	};
}

function measureTargets(doc, dots) {
	const miss = (dot, dx, dy) => doc.elementFromPoint(dot.x + dx, dot.y + dy)?.closest(".node")?.dataset.item !== dot.id;
	let overlap = 0, crowded = 0, blocked = 0, offsetMisses = 0, offsetProbes = 0;
	const nearest = [];
	for (const [index, dot] of dots.entries()) {
		let distance = Infinity, touches = false;
		for (const other of dots) {
			if (dot === other) continue;
			const gap = Math.hypot(dot.x - other.x, dot.y - other.y);
			distance = Math.min(distance, gap);
			if (gap < dot.radius + other.radius) touches = true;
		}
		nearest.push(distance);
		if (touches) overlap++;
		if (distance < 12) crowded++;
		if (miss(dot, 0, 0)) blocked++;

		// Probe small pointer errors on an evenly spaced sample of papers.
		if (index % Math.ceil(dots.length / 120)) continue;
		for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
			offsetProbes++;
			if (miss(dot, dx, dy)) offsetMisses++;
		}
	}
	nearest.sort((a, b) => a - b);
	const median = dots.length === 1 ? null : Math.round(nearest[Math.floor(dots.length / 2)] * 10) / 10;
	return { overlap, crowded, blocked, median, offsetMisses, offsetProbes };
}

// Approximate the actual trimmed quadratic curves with six segments each.
// Count unrelated edge pairs only once and exclude common endpoints.
function measureEdges(view, dots, box) {
	const links = Array.from(view.links).filter(link => link.kind === "citation");
	const edges = [];
	const { x, y } = view.viewport.t;
	const drawn = view.density ? Array.from(view.density.camera.paths.values()).filter(edge => edge.kind === "citation") : links;
	for (const link of drawn) {
		const path = link._p.getAttribute("d");
		if (!path) continue;
		const [ax, ay, bx, by, cx, cy] = path.slice(1).split(/[ ,Q]+/).map(Number);
		if (!Number.isFinite(cy)) throw Error("Unexpected citation curve " + path);
		const points = [];
		for (let i = 0; i <= 6; i++) {
			const t = i / 6, u = 1 - t;
			points.push({
				x: box.left + x + u * u * ax + 2 * t * u * bx + t * t * cx,
				y: box.top + y + u * u * ay + 2 * t * u * by + t * t * cy
			});
		}
		const xs = points.map(p => p.x), ys = points.map(p => p.y);
		edges.push({ a: link.source.id, b: link.target.id, points,
			left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) });
	}
	let crossings = 0;
	const cut = new Set();
	edges.sort((a, b) => a.left - b.left);
	for (const [index, edge] of edges.entries()) {
		for (let j = index + 1; j < edges.length; j++) {
			const other = edges[j];
			if (other.left > edge.right) break;
			if (other.bottom < edge.top || other.top > edge.bottom) continue;
			if (edge.a === other.a || edge.a === other.b || edge.b === other.a || edge.b === other.b) continue;
			if (cross(edge.points, other.points)) crossings++;
		}
		for (const dot of dots) {
			if (edge.a === dot.id || edge.b === dot.id || cut.has(dot.id)) continue;
			if (dot.x + dot.radius < edge.left || dot.x - dot.radius > edge.right ||
				dot.y + dot.radius < edge.top || dot.y - dot.radius > edge.bottom) continue;
			if (cutsDot(edge.points, dot)) cut.add(dot.id);
		}
	}
	return { citations: links.length, drawn: edges.length, crossings, cutPapers: cut.size };
}

function side(a, b, point) {
	return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
}

function cross(first, second) {
	for (let i = 1; i < first.length; i++) {
		const a = first[i - 1], b = first[i];
		for (let j = 1; j < second.length; j++) {
			const c = second[j - 1], d = second[j];
			if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
		}
	}
	return false;
}

function cutsDot(points, dot) {
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1], b = points[i];
		const dx = b.x - a.x, dy = b.y - a.y;
		const ratio = ((dot.x - a.x) * dx + (dot.y - a.y) * dy) / (dx * dx + dy * dy);
		const t = Math.max(0, Math.min(1, ratio));
		if (Math.hypot(dot.x - a.x - t * dx, dot.y - a.y - t * dy) < dot.radius) return true;
	}
	return false;
}
