/* Replay the public catalogue snapshot through the plugin’s resolver without HTTP. */
/* global IOUtils, PathUtils */
/* exported scenario */

async function importPaper(record) {
	const item = new Zotero.Item("journalArticle");
	item.setField("title", record.title);
	item.setField("DOI", record.doi);
	item.setField("date", String(record.year));
	item.setCreators(record.authors.map(author => ({ ...author, creatorType: "author" })));
	await item.saveTx();
	const file = Zotero.File.pathToFile(record.path);
	const attachment = await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
	return { item, attachment };
}

async function lookup(papers, resolver, BrowserURL, rows) {
	// No title enrichment, email, key, or fallback service in this comparison.
	const get = resolver.getJSON;
	const titles = resolver.searchOpenAlexTitles;
	const allowed = new Set(papers.map(({ item }) => resolver.meta(item).doi));
	const calls = [];
	const snapshot = new Map(rows.map(row => [resolver.normDOI(row.doi), {
		id: "https://openalex.org/" + row.openalex, doi: row.doi, title: row.title, publication_year: row.year,
		referenced_works: row.refs.map(id => "https://openalex.org/" + id)
	}]));
	resolver.getJSON = function (url) {
		const request = new BrowserURL(url);
		const dois = request.searchParams.get("filter")?.match(/^doi:(.+)$/)?.[1].split("|");
		if (request.origin + request.pathname !== "https://api.openalex.org/works" ||
			[...request.searchParams.keys()].some(key => !["filter", "per-page", "select"].includes(key)) ||
			!dois?.every(doi => allowed.has(doi))) throw Error("Unexpected request");
		calls.push(dois.length);
		return { results: dois.map(doi => snapshot.get(doi)) };
	};
	resolver.searchOpenAlexTitles = async () => {};
	try {
		const result = await resolver.resolveItems(papers.map(paper => paper.item));
		if (result.resolved !== papers.length || result.incomplete) throw Error("DOI lookup incomplete " + JSON.stringify({ calls, result }));
		return { calls, ...result };
	}
	finally {
		resolver.getJSON = get;
		resolver.searchOpenAlexTitles = titles;
	}
}

async function localReading(dev, papers, counters) {
	const items = papers.map(paper => paper.item);
	const start = Date.now();
	let last = start, gap = 0;
	const tick = () => {
		const now = Date.now();
		gap = Math.max(gap, now - last);
		last = now;
	};
	const timer = dev.win.setInterval(tick, 10);
	try {
		const summary = await dev.plugin.pdfs().read(items);
		const results = await dev.plugin.pdfs().findings(items[0].libraryID);
		tick();
		if (results.size !== papers.length) throw Error("Incomplete local read");
		const requests = counters.catalogue + counters.http + counters.channels;
		return { results, timing: { milliseconds: last - start, gap, requests, summary } };
	}
	finally {
		dev.win.clearInterval(timer);
	}
}

async function scenario(dev) {
	const source = PathUtils.join(dev.plugin.pref("devPDFs"), "public.json");
	const { papers: rows, baseline } = await IOUtils.readJSON(source);
	const papers = [];
	const checkpoint = text => IOUtils.writeUTF8(PathUtils.join(dev.out, "stage.txt"), text);
	for (const row of rows) {
		if (papers.length % 10 === 0) await checkpoint("Importing " + papers.length);
		papers.push(await importPaper(row));
	}
	dev.ok("import public PDFs", papers.length);

	let indexed = 0;
	for (const { attachment } of papers) {
		if (indexed % 10 === 0) await checkpoint("Indexing " + indexed);
		if (!await Zotero.FullText.getPages(attachment.id)) await Zotero.FullText.indexItems([attachment.id]);
		const cache = Zotero.FullText.getItemCacheFile(attachment).path;
		if (await IOUtils.exists(cache)) indexed++;
	}
	dev.ok("index public PDFs", indexed);
	await checkpoint("Looking up DOIs");
	const resolver = dev.plugin.resolver();
	dev.ok("look up public DOIs", await lookup(papers, resolver, dev.win.URL, rows));

	await checkpoint("Reading citations");
	const texts = new Map();
	const { results, timing } = await dev.offline(async counters => {
		if (!baseline) return localReading(dev, papers, counters);
		for (const { attachment } of papers) {
			const path = Zotero.FullText.getItemCacheFile(attachment).path;
			texts.set(attachment.id, await IOUtils.exists(path) ? await IOUtils.readUTF8(path) : "");
		}
		return { timing: {} };
	});
	const dois = new Map(papers.map(({ item }, i) => [item.id, rows[i].doi]));
	const output = [];
	for (const [index, { item, attachment }] of papers.entries()) {
		const { doi, title, year, authors } = rows[index];
		const work = resolver.entry(item).openalex;
		const short = id => id.split("/").pop();
		const data = { doi, title, year, authors, openalex: short(work.id), refs: work.referenced_works.map(short) };
		if (baseline) data.text = texts.get(attachment.id);
		else {
			const { status, findings } = results.get(item.id);
			data.status = status;
			data.findings = findings.map(({ id, grade, snippet, how }) => ({ doi: dois.get(id), grade, snippet, how }));
		}
		output.push(data);
	}
	await IOUtils.writeJSON(PathUtils.join(dev.out, "results.json"), { papers: output, timing });
	dev.ok("measure local links", timing);
}
