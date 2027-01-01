/* Only the lookup results are synthetic. Exercise the installed status bar,
 * the native progress window and its unmodified close timer. */
/* global Services, Zotero */
/* exported scenario */
"use strict";

function check(test, why) {
	if (!test) throw Error(why);
}

// A button can have a nonzero box beyond the edge of a clipped label.
// Check the button at its actual position inside the graph's document.
function checkButton(node, box, name) {
	const middle = node.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
	check(node.contains(middle), name + " cannot reach " + node.id);
	check(node.title && node.scrollWidth <= node.clientWidth + 1, name + " clipped " + node.id);
}

// Use the same dialog, provider and error guards as the installer journeys.
function watch(dev) {
	const scope = { Services, Zotero };
	const path = Services.io.newFileURI(Zotero.File.pathToFile(dev.report.scenario)).spec;
	const url = path.replace(/scenarios\/lookup-actions\.js$/, "audit.js");
	check(url !== path, "Cannot locate the scenario checks");
	Services.scriptloader.loadSubScriptWithOptions(url, { target: scope, allowUnsafeURL: true });
	return scope.startAudit(dev);
}

async function openPanel(dev, collection, count) {
	const { plugin, win } = dev;
	await dev.resize(1500, 900);
	Zotero.Prefs.set("recursiveCollections", true);
	await dev.selectCollection(collection);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	view.itemsView.selection.clearSelection();
	const panel = plugin._libraryPanes.get(view);
	panel.open();
	const frame = dev.frame(panel.entry.iframe);
	const find = selector => frame.doc.querySelector(selector);
	await dev.until(() => frame.page.CitationGraphPage.app.nodes.length === count
		&& panel.entry.activeView && find("#status-lookup"), 15000, "uncached collection");

	// Stop at the divider's own limit without overriding the panel's CSS.
	const divider = panel.layout.listDivider;
	check(divider.track.vertical, "Expected the graph beside the list");
	const countRight = Math.ceil((divider.track.max - divider.track.size) / 16);
	for (let i = 0; i < countRight; i++) {
		divider.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
	}
	await dev.until(() => frame.win.innerWidth === 320, 5000, "320 px graph");
	return { panel, frame, find, table: view.itemsView };
}

function checkTargets(frame, bar, name, buttons) {
	const boxes = [];
	for (const node of frame.doc.querySelectorAll("#statusbar button, #zoom-level, #status-note .note-text")) {
		const box = node.getBoundingClientRect();
		if (!box.width && !box.height) continue;
		check(box.width > 0 && box.left >= bar.left && box.right <= bar.right + 1
			&& box.top >= bar.top && box.bottom <= bar.bottom + 1, name + " overflow at " + (node.id || node.className));
		if (node.localName === "button") {
			checkButton(node, box, name);
			buttons.push(node.id);
		}
		for (const prior of boxes) {
			const x = Math.min(prior.right, box.right) - Math.max(prior.left, box.left);
			const y = Math.min(prior.bottom, box.bottom) - Math.max(prior.top, box.top);
			check(x <= 1 || y <= 1, name + " overlap at " + node.id + " (" + x + " × " + y + ")");
		}
		boxes.push(box);
	}
}

// A narrow bar can wrap above its zoom controls. The message and each
// visible action still have to fit, remain reachable and occupy distinct boxes.
async function measure(dev, page, name) {
	const { frame, find, panel } = page;
	await new Promise(resolve => dev.win.requestAnimationFrame(() => dev.win.requestAnimationFrame(resolve)));
	const bar = find("#statusbar").getBoundingClientRect();
	const note = find("#status-note");
	const details = find("#note-details");
	const sheet = details.getBoundingClientRect();
	const line = find("#status-note .note-text");
	const result = { width: bar.width, height: bar.height, buttons: [], line: line.clientWidth };
	const { x, y, width, height } = panel.entry.iframe.getBoundingClientRect();
	const crop = { x, y: y + height - 220, width, height: 220 };
	await dev.shot("minimum-" + name, { scale: 3, element: { getBoundingClientRect: () => crop } });
	check(bar.width === 320 && bar.height <= 60, name + " bar " + bar.width + " × " + bar.height);
	checkTargets(frame, bar, name, result.buttons);
	if (!note.hidden) {
		const hint = note.dataset.tone === "busy" ? " · Show reference extraction" : "";
		check(line.title === line.textContent + hint && line.clientWidth > 0 && line.getBoundingClientRect().height <= 22,
			name + " unreadable status");
		if (line.scrollWidth > line.clientWidth) check(frame.win.getComputedStyle(line).textOverflow === "ellipsis", "Missing ellipsis");
	}
	if (!details.hidden) {
		check(sheet.left >= 0 && sheet.right <= bar.right && sheet.bottom <= bar.top && sheet.height <= 160
			&& details.scrollWidth <= details.clientWidth + 1, name + " details leave the panel");
		result.sheet = [sheet.width, sheet.height];
	}
	return result;
}

// Enlarged type needs room for both actions. A selection must not resize the
// Timeline, which would interrupt navigation through its year columns.
async function checkTimelineTextSize(dev, page, item) {
	const style = page.frame.doc.documentElement.style;
	const previous = style.getPropertyValue("--font-size");
	try {
		style.setProperty("--font-size", "16px");
		const bar = await measure(dev, page, "timeline-large-text");
		check(bar.buttons.includes("status-read") && bar.buttons.includes("status-lookup"), "Missing action at larger text size");
		await page.table.selectItem(item.id);
		await dev.until(() => !page.find("#status-lookup"), 3000, "selection in Timeline");
		check(Math.abs(page.find("#statusbar").getBoundingClientRect().height - bar.height) < 1, "Timeline jumped on selection");
		page.table.selection.clearSelection();
		await dev.until(() => page.find("#status-lookup"), 3000, "Timeline commands after clearing selection");
	}
	finally {
		style.setProperty("--font-size", previous);
	}
}

async function cancel(dev, page, resolver) {
	const { find } = page;
	let pending;
	resolver.resolveItems = async (papers, { progress, job }) => {
		pending = job;
		progress(.5, "OpenAlex · 6 of " + papers.length + " DOIs");
		await new Promise(resolve => job.requests.add(resolve));
		resolver.checkLookup(job);
	};
	try {
		find("#status-lookup").click();
		const meter = find(".note-meter");
		await dev.until(() => pending && !meter.hidden && Math.abs(meter.getBoundingClientRect().width - 160) < 1,
			5000, "half-width meter");
		const button = find("#note-close");
		check(button.textContent === "Cancel" && button.title === "Cancel lookup", "No visible Cancel");
		const busy = await measure(dev, page, "busy");
		busy.meter = meter.getBoundingClientRect().width;
		check(meter.getBoundingClientRect().height === 2, "Progress strip is not visible");
		button.click();
		await dev.until(() => pending.cancelled && !pending.requests.size && meter.hidden && !find("#tb-lookup").disabled
			&& find(".note-text").textContent === "Lookup cancelled", 5000, "cancelled lookup");
		const stopped = await measure(dev, page, "cancelled");
		button.click();
		await dev.until(() => find("#status-lookup")?.clientWidth, 3000, "restored lookup link");
		return { busy, stopped };
	}
	finally {
		if (pending && !pending.cancelled) resolver.cancelLookup(pending);
	}
}

function success(papers) {
	return { attempted: papers.length, resolved: papers.length, incomplete: 0, throttled: [] };
}

async function retry(dev, page, resolver, failure, item) {
	const { find } = page;
	let attempts = 0;
	resolver.resolveItems = async papers => {
		if (++attempts === 1) throw Error(failure);
		return success(papers);
	};
	find("#status-lookup").click();
	await dev.until(() => find("#status-note").dataset.tone === "error" && !find("#note-action").hidden, 5000, "page retry");
	const retryButton = find("#note-action");
	check(retryButton.textContent === "Try Again" && !find("#note-more").hidden, "Missing recovery controls");
	find("#note-more").click();
	check(find("#note-details").textContent.includes(failure) && !find("#note-details").hidden, "Missing error details");
	const failed = await measure(dev, page, "failure");
	retryButton.click();
	await dev.until(() => attempts === 2 && !find("#tb-lookup").disabled && find("#note-details").hidden
		&& find(".note-text").textContent === "12 of 12 items found", 5000, "successful retry");
	const done = await measure(dev, page, "retry");
	// Choosing a paper reveals Go To while the result is still on screen.
	await page.table.selectItem(item.id);
	await dev.until(() => !find("#paper-go").hidden, 4000, "navigation beside lookup result");
	check(!find("#status-note").hidden, "Selection discarded the lookup result");
	return { attempts, failed, done, selected: await measure(dev, page, "selected") };
}

async function automaticClose(dev, panel, items) {
	const { plugin, win } = dev;
	panel.close();
	const popups = () => [...Services.wm.getEnumerator(null)].filter(other => !other.closed && other.location.href.includes("progressWindow"));
	check(!popups().length && !dev.report.windows.some(record => record.url.includes("progressWindow")), "Extra progress window in panel");
	plugin.resolver().resolveItems = async papers => success(papers);
	await plugin.fetchItems(items, { force: true, win });
	const start = Date.now();
	const popup = await dev.until(() => popups().find(other => other.innerWidth === 300 && other.innerHeight
		&& other.document.documentElement.textContent.includes("12 of 12 items found")), 5000, "successful native progress");
	const width = popup.innerWidth, height = popup.innerHeight;
	check(height <= 120 && popups().length === 1, "Oversized or duplicated progress window");
	await dev.until(() => popup.closed && !popups().length && !plugin._lookupWindows?.size, 8000, "automatic progress close");
	const elapsed = Date.now() - start;
	check(elapsed >= 4500 && !dev.report.errors.length, "Early dismissal or unexpected dialog");
	return { width, height, elapsed };
}

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const original = { resolveItems: resolver.resolveItems, getJSON: resolver.getJSON };
	const audit = watch(dev);
	const step = async (name, run, options) => dev.step(name, () => dev.action(name, run, options));
	const blocked = async () => { throw Error("Unexpected catalogue request"); };
	resolver.resolveItems = resolver.getJSON = blocked;
	try {
		const { collection, items } = await dev.seed({ limit: 12, cache: false });
		const page = await openPanel(dev, collection, items.length);
		await step("minimum width lookup", async () => {
			const lookup = page.find("#status-lookup");
			check(lookup.title.includes("titles and DOIs") && lookup.clientWidth, "No disclosure on Look Up");
			const graph = await measure(dev, page, "idle");
			await dev.click(page.frame, '.views [data-view="timeline"]');
			const timeline = await measure(dev, page, "timeline");
			for (const bar of [graph, timeline]) {
				check(bar.buttons.includes("status-read") && bar.buttons.includes("status-lookup"), "Missing reference action");
			}
			await checkTimelineTextSize(dev, page, items[0]);
			await dev.click(page.frame, '.views [data-view="graph"]');
			return graph;
		});
		await step("cancel at minimum width", () => cancel(dev, page, resolver));
		const failure = "Fixture volume is read-only. Citation data could not be saved.";
		await step("details and retry at minimum width", () => retry(dev, page, resolver, failure, items[0]), { expectedError: failure });
		await step("native success closes automatically", () => automaticClose(dev, page.panel, items));
	}
	finally {
		Object.assign(resolver, original);
		Zotero.Prefs.clear("recursiveCollections");
		audit.stop();
	}
}
