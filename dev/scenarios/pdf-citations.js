/* Exercise the installed reader against text Zotero itself extracts.
 * All files, records, preferences and simulated catalogue answers belong
 * to the disposable profile created by scripts/zotero-test.mjs. */
/* global Zotero, Services, IOUtils, PathUtils */
/* exported scenario */
"use strict";

function check(condition, message) {
	if (!condition) throw Error(message);
}

function bibliography({ sample, items }) {
	const targets = new Map(sample.items.map((spec, i) => [spec.openalex.id, items[i].id]));
	const links = [];
	for (const [i, spec] of sample.items.entries()) {
		for (const id of spec.openalex.referenced_works) {
			if (targets.has(id)) links.push(targets.get(id) + ">" + items[i].id);
		}
	}
	check(links.length === 135, "Unexpected sample bibliography");
	return links;
}

function compare(actual, expected) {
	const all = new Set(actual);
	const known = new Set(expected);
	const missing = expected.filter(pair => !all.has(pair));
	const extra = actual.filter(pair => !known.has(pair));
	check(!missing.length && !extra.length && all.size === actual.length,
		"Missing " + missing.join(", ") + ", extra " + extra.join(", ") + ", duplicates " + (actual.length - all.size));
}

function paperLinks(papers, records) {
	const links = [];
	for (const paper of papers) {
		const record = records.get(paper.id);
		if (!record) continue;
		check(record.status === "read", "Sample PDF " + paper.id + " has status " + record.status);
		for (const hit of record.findings) {
			check(hit.grade === "certain" && hit.snippet, "Unexpected finding " + JSON.stringify(hit));
			links.push(hit.id + ">" + paper.id);
		}
	}
	return links;
}

async function openCollection(dev, collection) {
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id });
	const entry = dev.plugin._tabs.get(id);
	const frame = dev.frame(entry.iframe, id);
	const app = await dev.until(() => {
		const page = frame.page?.CitationGraphPage?.app;
		return page?.view && page;
	}, 15000, "citation graph in the tab");
	return { frame, entry, app };
}

async function closeCollection(dev, tab) {
	const id = tab.frame.id;
	dev.win.Zotero_Tabs.close(id);
	await dev.until(() => !dev.plugin._tabs.has(id), 8000, "graph tab closed");
}

function checkLocalGraph(app, expected) {
	const edges = Array.from(app.links.citation);
	check(edges.every(edge => edge.via.join() === "pdf"), "Unexpected catalogue link");
	compare(edges.map(edge => edge.s + ">" + edge.t), expected);
	check(Array.from(app.nodes).every(paper => !paper.resolved && !paper.cited && !paper.refs), "PDF changed a catalogue field");
}

// Observe the installed reader without initiating a command. Count every
// request, including a duplicate queued by a refresh of the same graph.
async function observeReads(reader, run) {
	const read = reader.read;
	const calls = [];
	reader.read = async function (...args) {
		const call = {};
		calls.push(call);
		const before = Date.now();
		call.result = await read.apply(this, args);
		call.elapsed = Date.now() - before;
		return call.result;
	};
	try {
		return await run(calls);
	}
	finally {
		reader.read = read;
	}
}

async function openWithDefaults(dev, collection, expected) {
	return observeReads(dev.plugin.pdfs(), async calls => {
		const tab = await openCollection(dev, collection);
		await dev.until(() => calls[0]?.result && tab.app.links.citation.length === expected.length,
			30000, "automatic PDF links on the first opening");
		checkLocalGraph(tab.app, expected);
		check(!tab.frame.doc.querySelector("#tb-lookup").hidden, "Online refinement unavailable");
		const note = tab.app.note;
		check(note.action.hidden && note.sheet.hidden, "Automatic reading exposed an immediate network action");
		note.more.click();
		const refine = note.sheet.querySelector("button");
		check(!note.sheet.hidden && refine?.textContent === "Look Up References Online" && refine !== note.action,
			"Online refinement should be a separate action in Details");
		note.more.click();
		await dev.wait(1200);
		check(calls.length === 1, "The collection started more than one read");
		await closeCollection(dev, tab);
		return calls[0];
	});
}

async function readSample(dev, sample, expected) {
	const reader = dev.plugin.pdfs();
	const { items, collection } = sample;
	check(sample.pdfs === 49, "Missing sample attachments");
	await Zotero.FullText.indexItems(items.flatMap(item => item.getAttachments()));
	const { result, elapsed } = await openWithDefaults(dev, collection, expected);
	const records = await reader.findings(collection.libraryID);
	check(result.scanned === items.length && result.links === expected.length && !result.possible,
		"Unexpected sample result " + JSON.stringify(result));
	check(items.every(item => records.has(item.id)), "A sample paper has no findings record");
	compare(paperLinks(items, records), expected);
	dev.ok("find the sample bibliography", { automatic: true, elapsed, ...result });

	// Even with automatic reading off, the saved links are available offline.
	dev.plugin.setPref("readOnOpen", false);
	dev.plugin.setPref("sources", "pdf");
	const tab = await openCollection(dev, collection);
	checkLocalGraph(tab.app, expected);
	check(!tab.frame.doc.querySelector("#tb-read").hidden, "Missing local read command");
	check(tab.frame.doc.querySelector("#tb-lookup").hidden, "Online command in PDF-only mode");
	const dashed = () => tab.frame.doc.querySelectorAll(".link.citation[data-pdf-only]");
	await dev.until(() => dashed().length === expected.length, 8000, "one arrow per PDF citation");
	check(tab.frame.win.getComputedStyle(dashed()[0]).strokeDasharray !== "none", "PDF-only arrow has no dashes");
	dev.ok("open the collection offline", { papers: tab.app.nodes.length, links: expected.length });
	await closeCollection(dev, tab);
}

// Hold the automatic read just long enough to inspect the first render.
// Its graph must already contain the links committed before Stop.
async function resume(dev, sample, expected) {
	const { plugin } = dev;
	const reader = plugin.pdfs();
	await reader.clear();
	// With the saved readings gone, this graph needs every PDF again.
	// Wait through two opening delays to catch an unwanted scheduled read.
	await observeReads(reader, async calls => {
		const tab = await openCollection(dev, sample.collection);
		await dev.wait(1200);
		check(!calls.length, "A collection started reading despite the opt-out");
		checkLocalGraph(tab.app, []);
		await closeCollection(dev, tab);
	});

	let stopped = false;
	const partial = await reader.read(sample.items, {
		stopped: () => stopped,
		progress: fraction => { if (fraction >= 0.5) stopped = true; }
	});
	const records = await reader.findings(sample.collection.libraryID);
	const first = paperLinks(sample.items, records);
	check(partial.stopped && partial.scanned > 0 && partial.scanned < sample.items.length && first.length,
		"No partial result " + JSON.stringify(partial));
	check(partial.scanned === records.size, "Stop lost a completed file");

	const read = reader.read;
	let release, result;
	const ready = new Promise(resolve => { release = resolve; });
	reader.read = async function (...args) {
		await ready;
		result = await read.apply(this, args);
		return result;
	};
	try {
		plugin.setPref("readOnOpen", true);
		const tab = await openCollection(dev, sample.collection);
		checkLocalGraph(tab.app, first);
		// In the graph the existing meter opens the same native dialog.
		const meter = tab.frame.doc.querySelector(".note-meter");
		await dev.until(() => !meter.hidden, 5000, "automatic read progress");
		meter.click();
		const window = () => plugin.extraction.views.get(dev.win);
		await dev.until(() => window()?.root, 6000, "open extraction from graph footer");
		check(window().online.disabled && window().local.disabled, "Offered a second run while reading");
		window().dialog.close();
		check(plugin.extraction.current.running, "Closing progress cancelled the automatic read");
		release();
		await dev.until(() => result && tab.app.links.citation.length === expected.length, 30000, "automatic resume");
		check(partial.scanned + result.scanned === sample.items.length && result.cached === partial.scanned,
			"A completed file was read again " + JSON.stringify(result));
		checkLocalGraph(tab.app, expected);
		dev.ok("stop and resume on reopening", { partial, resumed: result });
		return tab;
	}
	finally {
		release();
		reader.read = read;
		plugin.setPref("readOnOpen", false);
	}
}

// Replace the bytes, keeping the attachment ID. Its old full-text cache
// deliberately survives until the reader checks the version of the PDF.
async function replacePDF(dev, sample, tab, pdfDir, expected) {
	const { plugin } = dev;
	const [citing, added, retained] = sample.items;
	const attachment = await citing.getBestAttachment();
	const path = await attachment.getFilePathAsync();
	// The runner has verified that this is the isolated data directory.
	const storage = PathUtils.join(Zotero.DataDirectory.dir, "storage", attachment.key);
	check(PathUtils.parent(path) === storage, "Expected a stored, disposable attachment");
	const replacement = await IOUtils.readUTF8(PathUtils.join(pdfDir, "replacement.pdf"));
	await IOUtils.writeUTF8(path, replacement + "\n");
	const result = await observeReads(plugin.pdfs(), async calls => {
		await dev.until(() => !tab.frame.doc.querySelector("#tb-read").disabled, 8000, "read command ready");
		await dev.call(tab.frame, "command", "read");
		check(calls.length === 1, "Unexpected number of manual reads");
		return calls[0].result;
	});
	check(result?.scanned === 1 && result.cached === sample.items.length - 1,
		"Replacement refreshed the wrong files " + JSON.stringify(result));
	const changed = expected.filter(pair => !pair.endsWith(">" + citing.id));
	changed.push(added.id + ">" + citing.id, retained.id + ">" + citing.id);
	checkLocalGraph(tab.app, changed);
	await dev.until(() => tab.frame.doc.querySelector("#status-note:not([hidden]) .note-text")
		?.textContent.includes("links from PDFs"), 6000, "status in graph");
	dev.ok("read only a replacement file", result);
	await closeCollection(dev, tab);
}

// The citing book belongs to a different collection from its target.
// Zotero's own index has only the first 100 pages and cannot see the link.
async function otherFiles(dev, pdfDir, target) {
	const fixture = PathUtils.join(dev.out, "other-files.json");
	const spec = (title, author = "Pierce") => ({ title, authors: [author + ", Lou"], year: 2024 });
	await IOUtils.writeJSON(fixture, {
		name: "Reading tests", groups: [],
		items: [
			spec("A record without an attachment"), spec("A scan without a text layer"),
			spec("A long history of library catalogues"), spec("An unrelated reference list"),
			spec("Linked papers"), spec("Mapping research exchanges in 2024", "Quinn"),
			spec("A catalogue of overlooked river crossings")
		]
	});
	const { items, collection } = await dev.seed({ path: fixture, cache: false });
	const [missing, scan, book, series, short, otherYear, possible] = items;
	const attach = (item, file) => Zotero.Attachments.importFromFile({
		file: PathUtils.join(pdfDir, file + ".pdf"), parentItemID: item.id
	});
	await attach(scan, "scan");
	await attach(series, "series");
	const file = await attach(book, "book");
	await Zotero.FullText.indexItems([file.id]);
	const pages = await Zotero.FullText.getPages(file.id);
	check(pages?.indexedPages === 100 && pages.total === 408, "Expected a 100-page index of 408 pages");
	const reader = dev.plugin.pdfs();
	const before = Date.now();
	const long = await reader.read([book]);
	const elapsed = Date.now() - before;
	const unread = await reader.read([missing, scan]);
	const records = await reader.findings(collection.libraryID);
	check(records.get(scan.id)?.status === "empty" && records.get(missing.id)?.status === "missing",
		"Missing attachment not distinguished from a scan");
	const hit = records.get(book.id)?.findings.find(match => match.id === target.id);
	check(long.long === 1 && hit?.grade === "certain", "No reference from the last page " + JSON.stringify(long));
	dev.ok("missing PDF, scan and long book", {
		indexed: pages.indexedPages, total: pages.total, milliseconds: elapsed, book: long, unread
	});
	return { collection, missing, scan, series, short, otherYear, possible };
}

async function falseMatches(dev, others) {
	const { series, short, otherYear, possible, collection } = others;
	const reader = dev.plugin.pdfs();
	const summary = await reader.read([series]);
	const records = await reader.findings(collection.libraryID);
	const hits = records.get(series.id)?.findings || [];
	const wrong = hits.filter(hit => [short.id, otherYear.id].includes(hit.id) && hit.grade !== "possible");
	check(!wrong.length && !summary.links, "A phrase or a different edition counted as a citation");
	check(summary.possible === 1 && hits.some(hit => hit.id === possible.id && hit.grade === "possible"),
		"Expected one uncertain title " + JSON.stringify(hits));
	const tab = await openCollection(dev, collection);
	checkLocalGraph(tab.app, []);
	const section = await citationsFor(dev, tab, series);
	const row = section.querySelector(".row[data-kind='possible']");
	check(row?.dataset.item === String(possible.id) && row.querySelector(".cg-source") &&
		!row.querySelector(".box[role], .box[tabindex]"), "Possible match treated as a link");
	for (const [paper, status] of [[others.missing, "missing"], [others.scan, "empty"]]) {
		const pane = await citationsFor(dev, tab, paper);
		check(pane.querySelector(".cg-pdf-status")?.dataset.status === status, "Missing status for " + status);
	}
	dev.ok("short titles and different editions", summary);
	await closeCollection(dev, tab);
}

async function citationsFor(dev, tab, paper) {
	const { entry, frame } = tab;
	const paneID = dev.plugin._paneID;
	if (entry.pane.collapsed) dev.plugin.togglePane(entry, true);
	dev.call(frame, "select", [String(paper.id)]);
	await dev.until(() => entry.details.item?.id === paper.id && entry.details.getBoundingClientRect().width,
		8000, "selection in the native pane");
	await entry.details.scrollToPane(paneID, "instant");
	return dev.until(() => {
		const pane = entry.details.querySelector(".citation-graph-section");
		return pane?._cgSection?.item?.id === paper.id && pane.querySelector(".cg-heading") && pane;
	}, 8000, "paper's own citation section");
}

async function saveCatalogueFixture(resolver, sample) {
	const cache = await resolver.load();
	for (const [index, item] of sample.items.entries()) {
		const { openalex, title, doi, year } = sample.sample.items[index];
		cache.items[resolver.idOf(item)] = {
			title, doi: resolver.normDOI(doi), year, openalex, s2: null, updated: new Date().toISOString()
		};
	}
	resolver._stamp++;
	resolver._libraryIndex.clear();
	await resolver.save();
}

// Exercise the normal button and both sets of results. Only the provider
// response is simulated. A PDF link must not mark a paper as looked up.
async function enableCatalogue(dev, sample, expected) {
	const { plugin } = dev;
	const resolver = plugin.resolver();
	plugin.setPref("sources", "both");
	const tab = await openCollection(dev, sample.collection);
	const resolveItems = resolver.resolveItems;
	let calls = 0;
	try {
		resolver.resolveItems = async items => {
			calls++;
			compare(items.map(item => item.id), sample.items.map(item => item.id));
			await saveCatalogueFixture(resolver, sample);
			return { attempted: items.length, resolved: items.length, incomplete: 0, throttled: [] };
		};
		const button = tab.frame.doc.querySelector("#tb-lookup");
		check(!button.hidden && !button.disabled && button.querySelector(".badge").hidden, "Missing optional online lookup");
		button.click();
		await dev.until(() => tab.app.links.citation.length === expected.length + 1 &&
			tab.app.links.citation.some(edge => edge.via.includes("pdf") && edge.via.includes("openalex")),
			12000, "merged graph after explicit online lookup");
		check(calls === 1, "Expected a single catalogue lookup");
	}
	finally {
		resolver.resolveItems = resolveItems;
	}
	plugin.setPref("sources", "catalogue");
	await dev.until(() => tab.app.data.sources.catalogue && !tab.app.data.sources.pdf, 12000, "catalogue alone");
	const baseline = tab.app.links.citation;
	compare(Array.from(baseline, edge => edge.s + ">" + edge.t), expected);
	check(Array.from(baseline).every(edge => edge.via.join() === "openalex"), "Local links remained enabled");
	const totals = () => JSON.stringify(Array.from(tab.app.nodes, paper => [paper.id, paper.refs, paper.cited]));
	const previous = totals();
	plugin.setPref("sources", "both");
	await dev.until(() => tab.app.links.citation.length === expected.length + 1 &&
		tab.frame.doc.querySelector(".link.citation[data-pdf-only]"), 12000, "PDF-only arrow after enabling both sources");
	check(totals() === previous, "Catalogue totals changed with the local links");
	return tab;
}

async function inspectTheme(dev, tab, items, dark) {
	const { win } = dev;
	const theme = dark ? "dark" : "light";
	for (const pref of ["browser.theme.toolbar-theme", "layout.css.prefers-color-scheme.content-override"]) {
		Services.prefs.setIntPref(pref, dark ? 0 : 1);
	}
	// The media query can change before Zotero repaints its native fields.
	// Wait for the text and surface to settle, even when starting in dark mode.
	const colours = await dev.until(() => {
		const native = dev.plugin.nativeColours.read(win);
		if (native?.scheme !== theme) return false;
		const channel = name => Number(native.colours[name]?.match(/^rgba?\((\d+)/)?.[1]);
		const text = channel("--fill-primary"), background = channel("--color-background");
		return (dark ? text > background : text < background) && native.colours;
	}, 8000, theme + " Zotero colours");
	const body = await citationsFor(dev, tab, items[0]);
	const row = target => body.querySelector(".row[data-kind='cites'][data-item='" + target.id + "']");
	const pdf = row(items[1]), shared = row(items[2]), catalogue = row(items[3]);
	check(pdf?.dataset.sources === "pdf" && shared?.dataset.sources === "openalex pdf" &&
		catalogue?.dataset.sources === "openalex", "Source labels do not match the three kinds of citation");
	check(!body.querySelector(".cg-pdf-status, .cg-snippet, .cg-evidence, .cg-note:not(.cg-outside *)"),
		"Unexpected status, text excerpt or expanded source");
	for (const item of [pdf, shared, catalogue]) {
		check(item.querySelector(".cg-title") && item.querySelector(".icon") &&
			item.querySelectorAll(".cg-meta").length === 1 && item.querySelector(".cg-source[aria-expanded='false']"),
			"Expected a compact citation with one metadata line");
	}
	const inspect = (item, expected) => {
		const button = item.querySelector(".cg-source");
		const key = value => button.dispatchEvent(new win.KeyboardEvent("keydown", {
			key: value, bubbles: true, cancelable: true
		}));
		button.scrollIntoView({ block: "nearest" });
		button.focus();
		check(win.document.activeElement === button && button.getAttribute("aria-label")?.includes("Citation sources"),
			"Missing focus or label on the source control");
		key("Enter");
		const popup = item.querySelector(".cg-evidence");
		check(popup?.id && popup.id === button.getAttribute("aria-describedby") && expected.test(popup.textContent),
			"Wrong or missing source popup: " + popup?.textContent);
		const bounds = popup.getBoundingClientRect(), pane = body.getBoundingClientRect();
		check(bounds.height > 0 && bounds.left >= pane.left - 1 && bounds.right <= pane.right + 1 &&
			popup.scrollWidth <= popup.clientWidth + 1, "Source popup outside the narrow pane");
		return { key, popup };
	};
	inspect(catalogue, /^OpenAlex$/).key("Escape");
	inspect(pdf, /^PDF \((DOI|title)\)$/).key(" ");
	check(!body.querySelector(".cg-evidence"), "Keyboard dismissal left the source popup open");
	const { key, popup } = inspect(shared, /^OpenAlex, PDF \((DOI|title)\)$/);
	check(body.clientWidth > 0 && body.clientWidth <= 322 && body.scrollWidth <= body.clientWidth + 1,
		"Narrow pane overflow " + body.clientWidth + "/" + body.scrollWidth);
	const text = await dev.until(() => {
		const style = win.getComputedStyle(popup);
		return popup.isConnected && style.color === colours["--fill-primary"] &&
			style.backgroundColor === colours["--color-background"] && style.color;
	}, 6000, theme + " source popup matches Zotero");
	await dev.shot("pdf-evidence-" + theme);
	key(" ");
	check(!body.querySelector(".cg-evidence") && tab.entry.details.item.id === items[0].id,
		"Closing citation sources changed the selected paper");
	return { theme, width: body.clientWidth, text };
}

async function scenario(dev) {
	const { plugin } = dev;
	const pdfDir = plugin.pref("devPDFs");
	const defaults = plugin.citationSources();
	check(defaults.pdf && defaults.catalogue && defaults.readOnOpen, "Unexpected source defaults");
	plugin.setPref("paneWidth", 320);
	await dev.resize(1400, 900);
	try {
		await dev.offline(async () => {
			const sample = await dev.seed({ path: PathUtils.join(pdfDir, "sample.json"), cache: false, pdfDir });
			const expected = bibliography(sample);
			await readSample(dev, sample, expected);
			const resumed = await resume(dev, sample, expected);
			await replacePDF(dev, sample, resumed, pdfDir, expected);
			const others = await otherFiles(dev, pdfDir, sample.items[0]);
			await falseMatches(dev, others);
			const mixed = await enableCatalogue(dev, sample, expected);
			// A tab notification from the previously closed graph can leave
			// Zotero deferring the new sidebar's first render on Windows.
			check(dev.win.Zotero_Tabs.selectedID === mixed.entry.tabID, "Mixed graph is not the selected tab");
			mixed.entry.details.skipRender = true;
			const light = await inspectTheme(dev, mixed, sample.items, false);
			const dark = await inspectTheme(dev, mixed, sample.items, true);
			check(light.text !== dark.text, "Evidence kept its old text colour after changing theme");
			dev.ok("inspect evidence by keyboard in both themes", { light, dark });
			await closeCollection(dev, mixed);
		});
	}
	catch (error) {
		await dev.shot("pdf-citations-failed", { scale: 1 }).catch(() => {});
		throw error;
	}
}
