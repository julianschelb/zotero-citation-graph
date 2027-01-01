/* Run the native dialog against sample PDFs. Hold just the first read so
 * even a fast machine must exercise close, background progress and reopen. */
/* global PathUtils, IOUtils, atob */
/* exported scenario */
"use strict";

function check(condition, message) {
	if (!condition) throw Error(message);
}

async function capture(dev, win) {
	await dev.wait(160);
	const canvas = dev.win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
	canvas.width = win.innerWidth;
	canvas.height = win.innerHeight;
	const image = await win.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, "rgb(128,128,128)");
	canvas.getContext("2d").drawImage(image, 0, 0);
	image.close();
	const data = atob(canvas.toDataURL("image/png").split(",")[1]);
	await IOUtils.write(PathUtils.join(dev.out, "extraction.png"), Uint8Array.from(data, c => c.charCodeAt(0)));
}

async function inspect(dev, items) {
	const { plugin, win } = dev;
	const manager = plugin.extraction;
	const reader = plugin.pdfs();
	const read = reader.read;
	const view = () => manager.views.get(win);
	const footer = () => win.document.getElementById("cg-extraction-progress");
	let resume;
	const held = new Promise(resolve => { resume = resolve; });
	reader.read = async (papers, options) => {
		options.progress(0.25, "Reading PDFs");
		await held;
		return read.call(reader, papers, options);
	};
	const waitForRows = () => dev.until(() => view()?.root && view().tree.querySelector(".row [data-source=pdf]"), 8000, "source cells");
	try {
		const [local] = plugin.citationMenu("item");
		const run = local.onCommand({ target: win.document.documentElement }, { items });
		await waitForRows();
		check(manager.current.running, "Task stopped before closing");
		const dialog = view().dialog;
		dialog.document.getElementById("close-button").doCommand();
		await dev.until(() => dialog.closed && footer()?.getBoundingClientRect().width, 5000, "closed window and visible footer");
		check(manager.current.running && manager.active.size === 1, "Close stopped the reader");
		dev.ok("open from a menu and continue after closing");

		footer().click();
		await waitForRows();
		check(view().dialog !== dialog && view().progress.value === 25 && footer().lastElementChild.value === 0.25,
			"Window and footer do not share progress");
		resume();
		await run;
		await dev.until(() => !footer() && !view().local.disabled && view().progress.value === 100, 5000, "completed read");
		check(manager.current.rows.length === items.length, "Lost a paper");
		check(manager.current.rows.some(row => row.pdf === "done"), "No local result");
		dev.ok("reopen from the footer");
	}
	finally {
		resume();
		reader.read = read;
	}
}

async function verifyResults(dev, items, sample) {
	const { plugin, win } = dev;
	const manager = plugin.extraction;
	const view = manager.views.get(win);
	const resolver = plugin.resolver();
	const { getJSON, sleep } = resolver;
	const local = manager.current.rows.filter(row => row.pdf === "done");
	check(local.length > 1, "Need two local papers with references");
	const index = items.findIndex(item => item.id === local[0].id);
	const paper = sample.items[index];
	const answer = { ...paper.openalex, title: paper.title, doi: "https://doi.org/" + paper.doi, publication_year: paper.year };
	// Return a usable list for just one paper. The remaining papers must
	// retain their PDF results even though this is an explicit API rerun.
	resolver.getJSON = async (url, options) => {
		if (url.includes("openalex.org")) return { results: url.includes("filter=") ? [answer] : [] };
		return options?.body ? JSON.parse(options.body).ids.map(() => null) : { data: [] };
	};
	resolver.sleep = async () => {};
	const repeat = async button => {
		const before = manager.current;
		button.doCommand();
		await dev.until(() => manager.current !== before && !manager.current.running, 10000, "rerun");
	};
	try {
		check(view.local.label === "Run Local Reference Extraction" && view.online.label === "Run Reference Extraction with APIs",
			"Unexpected command labels");
		await repeat(view.online);
		await capture(dev, view.dialog);
		const verified = manager.current.byID.get(local[0].id);
		check(verified.pdf === "replaced" && verified.openalex === "done", JSON.stringify(verified));
		check(manager.current.byID.get(local[1].id).pdf === "done", "Lost unverified matches");
		await repeat(view.local);
		check(manager.current.byID.get(local[0].id).pdf === "done", "Rerun did not restore the PDF evidence");
		dev.ok("run with APIs and reread PDFs");
	}
	finally {
		Object.assign(resolver, { getJSON, sleep });
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	try {
		await dev.offline(async () => {
			const pdfDir = plugin.pref("devPDFs");
			const { items, sample } = await dev.seed({ pdfDir, cache: false, limit: 12, path: PathUtils.join(pdfDir, "sample.json") });
			await inspect(dev, items);
			await verifyResults(dev, items, sample);
		});
	}
	finally {
		plugin.extraction.views.get(win)?.close();
	}
}
