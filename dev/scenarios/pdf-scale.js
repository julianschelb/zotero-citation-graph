/* A fresh native library, indexed by Zotero. Only the plugin's reading time
 * and its main-window timer gaps count toward the responsiveness check. */
/* global Zotero, IOUtils, PathUtils, Services */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

async function prepareLibrary(dev) {
	const libraryID = Zotero.Libraries.userLibraryID;
	check(!(await Zotero.Items.getAll(libraryID)).length, "The benchmark requires an empty library");
	const root = dev.plugin.pref("devPDFs");
	const { items, sample } = await dev.seed({ path: PathUtils.join(root, "library.json"), cache: false });
	const sources = items.slice(0, sample.targets.length);
	check(items.length === 5000 && sources.length === 300, "Unexpected library size");
	const fulltext = Zotero.FullText || Zotero.Fulltext;
	let characters = 0;
	for (const [index, item] of sources.entries()) {
		const file = PathUtils.join(root, index + ".pdf");
		const attachment = await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
		const path = fulltext.getItemCacheFile(attachment).path;
		if (!(await IOUtils.exists(path))) await fulltext.indexItems([attachment.id]);
		const text = await IOUtils.readUTF8(path);
		check(text.length > 10000 && text.includes("References"), "Missing indexed bibliography for PDF " + index);
		characters += text.length;
	}
	const targets = sample.targets.map(indices => indices.map(index => items[index].id));
	dev.ok("index 300 PDFs among 5000 papers", { candidates: items.length, files: sources.length, characters });
	return { libraryID, sources, targets, additional: sample.additional };
}

// Count complete and partial intervals, including a synchronous block before
// the first tick or at the very end. Keep raw gaps, without subtracting 5 ms.
async function measure(win, operation) {
	const started = win.performance.now();
	let last = started, maxGap = 0, ticks = 0;
	const tick = () => {
		const now = win.performance.now();
		maxGap = Math.max(maxGap, now - last);
		last = now;
	};
	const timer = win.setInterval(() => {
		ticks++;
		tick();
	}, 5);
	try {
		const summary = await operation();
		tick();
		return { milliseconds: last - started, maxGap, ticks, summary };
	}
	finally {
		win.clearInterval(timer);
	}
}

// Sample after the layout has settled as well as while the lines change.
function observeProgress(win) {
	let popup;
	const bounds = { width: 0, height: 0, reading: false, done: false, dialog: false };
	function sample() {
		for (const other of Services.wm.getEnumerator(null)) {
			if (other.closed) continue;
			const url = other.location?.href;
			if (url?.includes("commonDialog")) bounds.dialog = true;
			if (!url?.includes("progressWindow")) continue;
			const text = other.document?.documentElement?.textContent || "";
			if (!text.includes("Extracting references") && !text.includes("possible")) continue;
			popup = other;
			if (text.includes("Extracting references")) bounds.reading = true;
			if (text.includes("possible")) bounds.done = true;
			bounds.width = Math.max(bounds.width, other.innerWidth);
			bounds.height = Math.max(bounds.height, other.innerHeight);
		}
	}
	const interval = win.setInterval(sample, 50);
	return () => {
		win.clearInterval(interval);
		sample();
		popup?.close();
		return bounds;
	};
}

async function checkLinks(dev, { libraryID, sources, targets }) {
	const readings = await dev.plugin.pdfs().findings(libraryID);
	for (const [index, item] of sources.entries()) {
		const findings = readings.get(item.id)?.findings || [];
		const drawn = findings.filter(finding => finding.grade !== "possible").map(finding => finding.id);
		const expected = targets[index];
		check(drawn.length === expected.length && expected.every(id => drawn.includes(id)),
			"PDF " + index + ": expected " + expected.join() + ", found " + drawn.join());
	}
}

async function coldRead(dev, fixture, timings) {
	const stopObserving = observeProgress(dev.win);
	let popup;
	try {
		timings.cold = await measure(dev.win, () => dev.plugin.readPDFs(fixture.sources, { win: dev.win }));
		await dev.wait(500);
	}
	finally {
		popup = stopObserving();
	}
	timings.cold.popup = popup;
	await dev.step("read 300 PDFs", async () => {
		const { summary } = timings.cold;
		check(!summary.stopped && summary.scanned === 300 && summary.read === 300, "Expected 300 fresh readings");
		check(summary.searched === 300 * 4999, "Did not search the entire library");
		check(popup.reading && popup.done && !popup.dialog, "Missing progress or result, or unexpected dialog");
		check(popup.width > 0 && popup.height > 0 && popup.width <= 300 && popup.height <= 120,
			"Progress window is " + popup.width + " by " + popup.height);
		await checkLinks(dev, fixture);
		return timings.cold;
	});
}

async function checkIncremental(dev, fixture, timings) {
	const reader = dev.plugin.pdfs();
	const { sources, targets, libraryID, additional } = fixture;
	timings.hot = await measure(dev.win, () => reader.read(sources));
	await dev.step("reuse all readings", async () => {
		const { summary } = timings.hot;
		check(!summary.stopped && summary.cached === 300 && summary.scanned === 0 && summary.searched === 0, "Unchanged files were searched again");
		await checkLinks(dev, fixture);
		return timings.hot;
	});

	// The first article cites this work. It was absent during the cold read.
	const item = new Zotero.Item("journalArticle");
	item.libraryID = libraryID;
	item.setField("title", additional.title);
	item.setField("date", String(additional.year));
	item.setField("DOI", additional.doi);
	const [lastName, firstName] = additional.authors[0].split(", ");
	item.setCreators([{ lastName, firstName, creatorType: "author" }]);
	await item.saveTx();
	targets[0].push(item.id);
	timings.incremental = await measure(dev.win, () => reader.read(sources));
	await dev.step("match one new paper", async () => {
		const { summary } = timings.incremental;
		check(!summary.stopped && summary.searched === 300, "Expected one new candidate per document, compared " + summary.searched);
		await checkLinks(dev, fixture);
		return timings.incremental;
	});
}

async function checkCancellation(dev, fixture, timings) {
	const reader = dev.plugin.pdfs();
	const { sources, libraryID } = fixture;
	await reader.clear();
	let stopped = false;
	timings.partial = await measure(dev.win, () => reader.read(sources, {
		progress: fraction => { if (fraction >= 0.5) stopped = true; },
		stopped: () => stopped
	}));
	const saved = (await reader.findings(libraryID)).size;
	await dev.step("stop during a read", () => {
		const { summary } = timings.partial;
		check(summary.stopped && saved > 0 && saved < sources.length, "Reading did not stop in progress");
		check(summary.scanned === saved, "A completed reading was lost when stopped");
		return { saved, ...timings.partial };
	});
	timings.resumed = await measure(dev.win, () => reader.read(sources));
	await dev.step("finish without repeats", async () => {
		const { summary } = timings.resumed;
		check(!summary.stopped && summary.cached === saved && summary.scanned + saved === sources.length, "Repeated work after stopping");
		await checkLinks(dev, fixture);
		return timings.resumed;
	});
}

async function scenario(dev) {
	const fixture = await prepareLibrary(dev);
	const timings = {};
	try {
		await dev.offline(async () => {
			await dev.wait(500);
			await coldRead(dev, fixture, timings);
			await checkIncremental(dev, fixture, timings);
			await checkCancellation(dev, fixture, timings);
			await dev.step("responsive while reading", () => {
				const longest = Math.max(...Object.values(timings).map(run => run.maxGap));
				check(timings.cold.ticks > 0, "Main window timer never ran");
				check(longest <= 100, "Main window timer gap of " + longest + " ms");
				return { longest };
			});
		});
	}
	finally {
		dev.report.pdfScale = JSON.parse(JSON.stringify(timings));
	}
}
