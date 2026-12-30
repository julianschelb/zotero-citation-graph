/* Offline end-to-end checks for the hand-checked library in READINESS-TEST-MATRIX.md.
 * Only run in an isolated profile. No sample files or catalogue access required. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const requests = [];
	const offline = async () => {
		requests.push("catalogue request");
		throw new Error("Unexpected catalogue request");
	};
	try {
		await temporarily(resolver, "getJSON", offline, async () => {
			await dev.resize(1440, 900);
			const fixture = await seedEdgeCases(dev, resolver);
			await checkSmallScopes(dev, fixture);
			await checkCollection(dev, fixture);
			await checkOfflineBrowsing(dev);
		});
	}
	finally {
		await dev.step("no catalogue requests", () => equal(requests.length, 0, "requests"));
		if (dev.plugin.pref("devQuit", false)) dev.quit();
	}
}

function equal(actual, expected, what) {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) {
		throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
	}
}

function members(actual, expected, what) {
	equal([...actual].sort(), [...expected].sort(), what);
}

async function temporarily(object, key, value, run) {
	const original = Object.getOwnPropertyDescriptor(object, key);
	Object.defineProperty(object, key, { configurable: true, value });
	try {
		return await run();
	}
	finally {
		if (original) Object.defineProperty(object, key, original);
		else delete object[key];
	}
}

// A small ASCII PDF with two different pages, so the attachment test is self-contained.
function makePDF() {
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>"];
	for (const x of [30, 120]) {
		const stream = `${x} 80 50 50 re f\n`;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents ${objects.length + 2} 0 R >>`,
			`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
	}
	let pdf = "%PDF-1.4\n";
	const entries = ["0000000000 65535 f \n"];
	for (const object of objects) {
		entries.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
		pdf += `${entries.length - 1} 0 obj\n${object}\nendobj\n`;
	}
	return pdf + `xref\n0 ${entries.length}\n${entries.join("")}trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

async function seedEdgeCases(dev, resolver) {
	const libraryID = Zotero.Libraries.userLibraryID;
	async function collection(name, parent) {
		const c = new Zotero.Collection();
		c.libraryID = libraryID;
		c.name = name;
		if (parent) c.parentID = parent.id;
		await c.saveTx();
		return c;
	}
	const root = await collection("Review");
	const late = await collection("10 Methods", root);
	const early = await collection("2 Evidence", root);
	const leaf = await collection("Studies", late);
	const other = await collection("Other");
	const empty = await collection("Empty");
	await collection("Empty child", empty);
	const books = await collection("Books");
	const papers = {};
	const cache = await resolver.load();
	const oa = code => `https://openalex.org/W9000${code.charCodeAt(0)}`;
	const doi = code => `10.5555/fixture-${code.toLowerCase()}`;
	async function add(code, title, author, year, collections, refs, type = "journalArticle") {
		const item = new Zotero.Item(type);
		item.libraryID = libraryID;
		item.setField("title", title);
		if (year) item.setField("date", String(year));
		if (refs) item.setField("DOI", doi(code));
		item.setCreators([{ creatorType: "author", lastName: author }]);
		item.setCollections(collections.map(c => c.id));
		item.addTag(`keep-${code}`);
		if (code === "B") item.addTag("region:north");
		// Commit the generated item and its mock provider identity together. Otherwise
		// Zotero can notify the graph before the fixture has supplied the OpenAlex ID.
		await Zotero.DB.executeTransaction(async () => {
			await item.save();
			if (refs) seedReferences(item, code, title, year, refs);
		});
		papers[code] = item;
		return item;
	}
	function seedReferences(item, code, title, year, refs) {
		const s2 = code === "A" || code === "B" ? {
			id: `s2-${code}`, references: code === "B" ? [{ paperId: "s2-A", doi: doi("A") }] : []
		} : null;
		cache.items[resolver.idOf(item)] = {
			title, doi: doi(code), year, updated: "2025-01-01T00:00:00Z", s2,
			openalex: { id: oa(code), ids: [oa(code)], doi: doi(code), referenced_works: refs.map(oa), cited_by_count: 7 }
		};
	}
	// Deliberately create C before A, and the later-numbered branch before the earlier branch.
	const C = await add("C", "River ice, revisited", "Chen", 2021, [leaf], ["A", "B", "E"]);
	await add("D", "Outside the review", "Khan", 2018, [other], []);
	const B = await add("B", "=2+3", "Smith", 2021, [late, early], ["A", "D", "E"]);
	const A = await add("A", 'River ice, "origins" <draft>', "Chen", 2021, [root], []);
	await add("F", "雪と氷の歴史 / تاريخ الثلج", "田中", null, [books], null, "bookSection");
	A.addRelatedItem(C);
	C.addRelatedItem(A);
	await A.saveTx();
	await C.saveTx();
	const note = new Zotero.Item("note");
	note.libraryID = libraryID;
	note.parentID = B.id;
	note.setNote("<p>Private note for B</p>");
	await note.saveTx();
	const file = PathUtils.join(dev.out, "fixture.pdf");
	await IOUtils.writeUTF8(file, makePDF());
	const pdf = await Zotero.Attachments.importFromFile({ file, parentItemID: B.id });
	const missing = { title: "Winter archive", year: 2017, doi: doi("E"), authors: ["Kim"] };
	(cache.works ||= {})[oa("E")] = missing;
	async function saveCache() {
		resolver._stamp++;
		resolver._libraryIndex.clear();
		await resolver.save();
	}
	await saveCache();
	const identities = () => Object.fromEntries(Object.entries(papers).map(([code, item]) =>
		[code, { id: item.id, key: item.key, collections: item.getCollections() }]));
	const edges = ["A>B:openalex+semanticscholar", "A>C:openalex", "B>C:openalex"];
	dev.ok("hand-checked fixture", { libraryID, papers: identities(), edges, missing: oa("E"), note: note.id, pdf: pdf.id });
	async function importE(identifier, library, destination) {
		equal([identifier, library, destination], [missing.doi, libraryID, root.id], "import destination");
		await add("E", missing.title, "Kim", missing.year, [root], []);
		await saveCache();
		return 1;
	}
	return { papers, root, early, late, empty, books, note, pdf, edges, identities, importE, missingID: oa("E"), missing };
}

async function openCollection(dev, collection) {
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id }, { win: dev.win });
	return dev.until(() => {
		const tab = dev.tab();
		return tab.id === id && tab.page.CitationGraphPage.app.view && tab;
	}, 12000, collection.name);
}

// A canvas has a tab of its own. This one starts without papers, which
// dev.openCanvas cannot make: it takes the library from the papers it is given.
async function openEmptyCanvas(dev, name) {
	const board = await dev.plugin.boards.create(Zotero.Libraries.userLibraryID, name);
	const id = await dev.plugin.openCanvas(board, { win: dev.win });
	return dev.until(() => {
		const tab = dev.tab();
		return tab.id === id && tab.page?.CitationGraphPage?.app?.view?.canvas && tab;
	}, 12000, name);
}

// Only the selected Zotero tab is laid out and painted.
async function showTab(dev, tab) {
	dev.win.Zotero_Tabs.select(tab.id);
	await dev.wait(300);
}

function shown(tab, selector) {
	return [...tab.doc.querySelectorAll(selector)].map(row => row.dataset.item);
}

async function checkSmallScopes(dev, { empty, books, papers, pdf, note }) {
	await dev.step("empty collection with empty child", async () => {
		const tab = await openCollection(dev, empty);
		const app = tab.page.CitationGraphPage.app;
		equal([app.nodes.length, app.groups.length, app.view.notice.hidden], [0, 0, false], "empty state");
		for (const view of ["graph", "timeline"]) {
			await dev.call(tab, "command", "view", view);
			equal(app.state.view, view, "view of the graph tab");
			equal(shown(tab, ".node, .scratch-card, #papers .paper"), [], view);
			equal(/NaN|Infinity/.test(tab.doc.querySelector("#stage").innerHTML), false, "finite coordinates");
		}
		dev.win.Zotero_Tabs.close(tab.id);
		// An empty collection has no paper to give to a canvas. A canvas without cards is as empty.
		const canvas = await openEmptyCanvas(dev, "Empty canvas");
		const page = canvas.page.CitationGraphPage.app;
		equal([page.state.view, page.nodes.length, page.view.canvas.cards.length], ["desk", 0, 0], "empty canvas");
		equal(shown(canvas, ".node, .scratch-card, #papers .paper"), [], "canvas");
		equal(canvas.doc.querySelector(".scratch-hint").hidden, false, "hint on an empty canvas");
		equal(/NaN|Infinity/.test(canvas.doc.querySelector("#stage").innerHTML), false, "finite coordinates");
		dev.win.Zotero_Tabs.close(canvas.id);
	});
	await dev.step("undated chapter without DOI or citation evidence", async () => {
		const tab = await openCollection(dev, books);
		const app = tab.page.CitationGraphPage.app;
		const id = String(papers.F.id);
		const n = app.byID.get(id);
		equal([n.key, n.doi, n.year, n.resolved, n.notFound, app.data.unresolved], [papers.F.key, "", null, false, false, 1], "unknown evidence");
		equal(app.links.citation.length, 0, "no invented edges");
		equal(app.view.notice.hidden, false, "lookup notice");
		await dev.click(tab, "#skip-lookup");
		equal(app.view.notice.hidden, true, "browse without fetching citations");
		equal(tab.doc.activeElement?.localName, "svg", "keyboard focus returns to graph");
		for (const term of ["absent", "田中", "雪と氷", "تاريخ"]) {
			await dev.type(tab, "#search", term);
			equal(shown(tab, "#papers .paper"), term === "absent" ? [] : [id], term);
		}
		await dev.click(tab, "#papers .paper");
		equal(tab.doc.querySelector("#papers .paper .n").textContent, "–", "unknown citation count");
		equal(tab.doc.querySelector("#status-msg").textContent.includes("not looked up"), true, "status");
		for (const view of ["graph", "timeline"]) {
			await dev.call(tab, "command", "view", view);
			equal(app.state.view, view, "view of the graph tab");
			equal(shown(tab, ".node.selected, .scratch-card.selected"), [id], view);
			equal(app.view.notice.hidden, true, "notice stays dismissed");
		}
		dev.win.Zotero_Tabs.close(tab.id);
		// The same paper on a canvas: select it in the list of the canvas tab and add its card.
		const canvas = await dev.openCanvas([papers.F], "Books");
		equal(shown(canvas, "#papers .paper"), [id], "paper list of the canvas");
		await dev.click(canvas, "#papers .paper");
		canvas.doc.querySelector('[data-tool="paper"]').click();
		equal(shown(canvas, ".node.selected, .scratch-card.selected"), [id], "canvas");
		dev.win.Zotero_Tabs.close(canvas.id);
	});
	await dev.step("note, PDF and mixed selection resolve to B once", () => {
		for (const list of [[note], [pdf], [pdf, papers.B, note], [note, pdf]]) {
			equal(dev.plugin.scopeForItems(list).itemIDs, [papers.B.id], "parent selection");
		}
	});
}

async function checkOfflineBrowsing(dev) {
	await dev.step("dismiss lookup and reopen an uncached collection", async () => {
		const collection = new Zotero.Collection();
		collection.name = "Browse offline";
		await collection.saveTx();
		for (let i = 1; i <= 3; i++) {
			const item = new Zotero.Item("journalArticle");
			item.setField("title", "Test article " + i);
			item.addToCollection(collection.id);
			await item.saveTx();
		}
		const tab = await openCollection(dev, collection);
		const app = tab.page.CitationGraphPage.app;
		equal(app.nodes.length, 3, "uncached papers");
		await dev.call(tab, "command", "view", "timeline");
		equal(app.view.notice.hidden, false, "independent lookup prompt for another collection");
		const id = app.nodes[0].id;
		dev.call(tab, "select", [id]);
		tab.doc.querySelector("#skip-lookup").dispatchEvent(new tab.win.KeyboardEvent("keydown", {
			key: "Escape", bubbles: true, cancelable: true
		}));
		equal(app.view.notice.hidden, true, "Escape hides the prompt");
		equal(app.selected.has(id), true, "Escape keeps the selection");
		dev.win.Zotero_Tabs.close(tab.id);
		const reopened = await openCollection(dev, collection);
		await dev.call(reopened, "command", "view", "graph");
		equal(reopened.page.CitationGraphPage.app.view.notice.hidden, true, "dismissal survives immediate close");
		equal(reopened.doc.querySelector("#tb-lookup").hidden, false, "toolbar still offers lookup");
		dev.win.Zotero_Tabs.close(reopened.id);
	});
}

async function checkCollection(dev, fixture) {
	const { root, papers, early, late, note, pdf, edges, identities, missing, missingID, importE } = fixture;
	const tab = await openCollection(dev, root);
	const app = tab.page.CitationGraphPage.app;
	const host = tab.iframe._cgHost;
	const command = (...args) => dev.call(tab, "command", ...args);
	const ids = letters => [...letters].map(code => String(papers[code].id));
	const select = letters => dev.call(tab, "select", ids(letters));
	const [A, B, C] = ids("ABC");
	const [a, b, c] = ids("ABC").map(id => app.byID.get(id));
	const code = id => Object.keys(papers).find(k => String(papers[k].id) === id);
	const citations = () => [...app.links.citation].map(l => `${code(l.s)}>${code(l.t)}:${[...l.via].sort().join("+")}`);
	const counts = () => [...app.nodes].map(n => `${code(n.id)}:${n.local}/${n.builds}`);
	const originalCounts = ["A:2/0", "B:1/1", "C:0/2"];
	// The canvas of these papers, in a tab of its own beside the graph tab.
	let canvas = null;
	await dev.step("three items, nested branch and dual membership", () => {
		members(shown(tab, "#papers .paper"), ids("ABC"), "sidebar IDs");
		members(app.data.groups, [root.name, early.name, late.name], "groups");
		equal([a.group, b.group, c.group], [root.name, early.name, late.name], "first matching branch");
		equal([a.label, c.label], ["Chen 2021", "Chen 2021"], "same labels");
		equal([b.notes, b.pdf?.key], [1, pdf.key], "children");
		for (const n of app.nodes) {
			const paper = papers[code(n.id)];
			equal([n.key, n.title, n.doi], [paper.key, paper.getField("title"), paper.getField("DOI")], "item identity");
		}
		members(citations(), edges, "direction and provenance");
		members(counts(), originalCounts, "local counts");
		return { citations: citations(), counts: counts() };
	});

	await dev.step("B in the Citations pane and navigation menu", async () => {
		select("B");
		const details = dev.plugin._tabs.get(tab.id).details;
		const section = await dev.until(() => {
			const body = details.querySelector(".citation-graph-section");
			return details.item?.id === papers.B.id && body?.querySelector(".cg-more") && body;
		}, 6000, "Citations and reference outside the library");
		const expected = [
			dev.plugin.string("citation-graph-section-cites", { count: 2 }), ...ids("DA"),
			dev.plugin.string("citation-graph-section-cited-by", { count: 1 }), C
		];
		equal([...section.querySelectorAll(".cg-subhead, .row[data-item]")].map(e => e.dataset.item || e.textContent),
			expected, "ordered pane headings and item IDs");
		const targets = await host.navigation(B);
		equal(targets.cites.map(item => item.id), ids("DA"), "B cites D and A in the library");
		equal(targets.citedBy.map(item => item.id), [C], "C cites B");
		equal(targets.notes.map(item => item.id), [String(note.id)], "B child note");
		members(targets.collections.map(item => `${item.id}:${item.title}`),
			[early, late].map(c => `${c.id}:${root.name} › ${c.name}`), "membership paths");
		equal(tab.doc.querySelector('[data-go="cites"]').textContent, "References (1 here)", "references in this view");
		equal(tab.doc.querySelector('[data-go="citedBy"]').textContent, "Cited by (1 here)", "citing papers in this view");
		return expected;
	});

	await dev.step("two-page Canvas attachment and manual link", async () => {
		canvas = await dev.openCanvas([papers.A, papers.B, papers.C], "Review notes");
		const board = canvas.app.view.canvas;
		members(shown(canvas, "#papers .paper"), ids("ABC"), "paper list of the canvas");
		for (const id of ids("ABC")) board.addPaper(canvas.app.byID.get(id));
		const card = canvas.doc.querySelector(`.scratch-paper[data-item="${B}"]`);
		const page = () => card.querySelector("canvas")?.getAttribute("aria-label");
		await dev.until(() => page()?.includes("page 1 of 2"), 12000, "PDF page count");
		card.querySelector('[aria-label="Next page"]').click();
		await dev.until(() => page()?.includes("page 2 of 2"), 6000, "page two");
		board.connect(board.cards[0].id, board.cards[1].id);
		equal(canvas.doc.querySelectorAll(".scratch .links g path").length, 1, "manual line");
		// The graph tab knows nothing of the canvas and keeps its own view.
		equal([app.state.view, app.links.manual.length], ["graph", 0], "graph tab beside the canvas");
	});
	await showTab(dev, tab);
	await dev.step("non-citation layers leave citation totals unchanged", async () => {
		app.addLink(A, B, "Compare");
		await command("layer", "coauthor");
		for (const layer of ["related", "coauthor", "manual"]) {
			const ends = [...app.links[layer]].map(l => [code(l.s), code(l.t)].sort().join(""));
			equal(ends, [layer === "manual" ? "AB" : "AC"], layer);
		}
		equal(app.links.coupling.length, 0, "two shared references below threshold");
		for (const [layer, n] of Object.entries({ citation: 3, related: 1, coauthor: 1, manual: 1 })) {
			equal(tab.doc.querySelector(`[data-layer="${layer}"]`).closest("label").querySelector(".n").textContent, String(n), layer);
			equal(tab.doc.querySelectorAll(`svg.graph .link.${layer}`).length, n, layer);
		}
		members(citations(), edges, "citations");
		members(counts(), originalCounts, "counts");
	});

	select("C");
	// A and C have the same label. Each page must tell them apart by their IDs.
	const keepsC = (page, selector) => {
		members(shown(page, selector), ids("ABC"), "displayed IDs");
		equal(shown(page, `${selector}.selected`), [C], "canvas selection");
		equal(shown(page, '#papers .paper[aria-selected="true"]'), [C], "sidebar selection");
		equal([...page.page.CitationGraphPage.app.state.selected], [papers.C.key], "selected key");
		equal(/NaN|Infinity/.test(page.doc.querySelector("#stage").innerHTML), false, "finite coordinates");
	};
	for (const layout of ["force", "neighborhoods", "wheel", "pathways", "timeline"]) {
		await dev.step(`${layout} keeps C selected despite matching labels`, async () => {
			const graph = layout !== "timeline";
			await command(graph ? "layout" : "view", layout);
			keepsC(tab, graph ? `svg.graph[data-layout="${layout}"] .node` : "svg.timeline .node");
		});
	}
	await dev.step("canvas keeps C selected despite matching labels", async () => {
		await showTab(dev, canvas);
		dev.call(canvas, "select", [C]);
		keepsC(canvas, ".scratch-paper");
	});
	await showTab(dev, tab);

	await command("view", "graph");
	await dev.step("reject a subcollection containing an out-of-scope item", async () => {
		await rejects(() => host.makeCollection("Outside scope", ids("AD")), /no longer in this view/);
		members(Zotero.Collections.getByParent(root.id).map(c => c.id), [early.id, late.id], "unchanged branches");
	});
	await dev.step("reject subcollection creation in a read-only library", async () => {
		const library = Zotero.Libraries.get(root.libraryID);
		await temporarily(library, "editable", false, async () => {
			await rejects(() => host.makeCollection("Read-only", ids("ABC")), /read-only/);
		});
		members(Zotero.Collections.getByParent(root.id).map(c => c.id), [early.id, late.id], "unchanged branches");
	});
	await dev.step("combine a Zotero tag and author in search", async () => {
		try {
			await dev.type(tab, "#search", "REGION:north Smith");
			equal(shown(tab, "#papers .paper"), [B], "matching tag and author");
			await dev.type(tab, "#search", "region:north Chen");
			equal(shown(tab, "#papers .paper"), [], "mismatched tag and author");
		}
		finally {
			await dev.type(tab, "#search", "");
		}
	});
	await dev.step("keep three papers selected across views", async () => {
		select("CAB");
		for (const view of ["timeline", "graph"]) {
			await command("view", view);
			equal(app.state.view, view, "view of the graph tab");
			members(app.selected, ids("ABC"), "selection in " + view);
			members(shown(tab, '.paper[aria-selected="true"]'), ids("ABC"), "sidebar in " + view);
		}
		// The canvas is another tab with a selection of its own. Each keeps
		// its three papers while the other tab is shown.
		const held = (page, where) => {
			members(page.page.CitationGraphPage.app.selected, ids("ABC"), "selection " + where);
			members(shown(page, '.paper[aria-selected="true"]'), ids("ABC"), "sidebar " + where);
		};
		await showTab(dev, canvas);
		dev.call(canvas, "select", ids("CAB"));
		held(canvas, "on the canvas");
		await showTab(dev, tab);
		held(tab, "in the graph tab after the canvas");
		await showTab(dev, canvas);
		held(canvas, "on the canvas after the graph tab");
		await showTab(dev, tab);
	});
	await dev.step("preserve Zotero tags in memory and on disk", async () => {
		for (const [letter, item] of Object.entries(papers)) {
			const expected = [`keep-${letter}`];
			if (letter === "B") expected.push("region:north");
			const stored = await Zotero.DB.columnQueryAsync("SELECT name FROM itemTags JOIN tags USING (tagID) WHERE itemID = ?", [item.id]);
			members(item.getTags().map(tag => tag.tag), expected, `tags of ${letter}`);
			members(stored, expected, `stored tags of ${letter}`);
		}
	});
	await dev.step("hidden group and full-scope paper and link CSVs", async () => {
		select("");
		await command("group", b.g);
		try {
			members(shown(tab, "#papers .paper"), ids("AC"), "sidebar");
			members(shown(tab, "svg.graph .node"), ids("AC"), "canvas");
			return await checkExports(host, command, papers);
		}
		finally {
			await command("group", b.g);
		}
	});
	await dev.step("cached missing work E, read-only refusal and refresh after import", async () => {
		equal(app.data.missing, 1, "suggestions");
		const suggestions = JSON.parse(await host.suggestions());
		equal(suggestions.map(w => [w.id, w.count, w.doi]), [[missingID, 2, missing.doi]], "missing E");
		members(suggestions[0].citedBy, ids("BC"), "citing papers");
		await temporarily(dev.plugin, "addByDOI", importE, async () => {
			const library = Zotero.Libraries.get(root.libraryID);
			await temporarily(library, "editable", false, async () => {
				await rejects(() => host.addWork(missing.doi), /read-only/);
				equal(!!papers.E, false, "no import");
			});
			equal(await host.addWork(missing.doi), 1, "import count");
		});
		await dev.until(() => app.byKey.has(papers.E.key), 6000, "notifier refresh");
		equal(app.data.missing, 0, "missing work removed");
		equal(JSON.parse(await host.suggestions()), [], "no remaining suggestions");
		members(citations(), [...edges, "E>B:openalex", "E>C:openalex"], "updated edges");
		members(counts(), ["A:2/0", "B:1/2", "C:0/3", "E:2/0"], "updated counts");
		members((await host.navigation(B)).cites.map(n => n.id), ids("ADE"), "B after import");
		return { imported: identities().E, citations: citations() };
	});
	if (canvas) dev.win.Zotero_Tabs.close(canvas.id);
	dev.win.Zotero_Tabs.close(tab.id);
}

async function rejects(run, expected) {
	try {
		await run();
	}
	catch (error) {
		if (expected.test(error.message)) return;
		throw error;
	}
	throw new Error(`Expected rejection matching ${expected}`);
}

async function checkExports(host, command, papers) {
	const output = {};
	await temporarily(host, "exportText", (name, text) => {
		output[name] = text;
		return true;
	}, async () => {
		for (const what of ["papers", "links"]) await command("export", what);
	});
	// These fixtures have one physical line per row, including quoted commas and quotes.
	function rows(name) {
		const text = output[`Review-${name}.csv`];
		equal(text.includes("Private note for B"), false, "private note in export");
		equal(text.includes("region:north"), false, "private tag in export");
		return text.trimEnd().split("\n").slice(1).map(line =>
			[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m => m[1].replace(/""/g, '"')));
	}
	const data = rows("papers");
	members(data.map(row => row[0]), [papers.A.key, papers.B.key, papers.C.key], "paper keys");
	for (const [code, cited, builds] of [["A", "2", "0"], ["B", "1", "1"], ["C", "0", "2"]]) {
		const item = papers[code];
		const row = data.find(r => r[0] === item.key);
		const title = code === "B" ? "'=2+3" : item.getField("title");
		equal([row[1], row[7], row[8]], [title, cited, builds], code);
	}
	const codeFor = key => Object.keys(papers).find(k => papers[k].key === key);
	const links = rows("links").map(([kind, from, , to]) => {
		const pair = [codeFor(from), codeFor(to)];
		return kind + " " + (kind === "Citations" ? pair.join(">") : pair.sort().join("-"));
	});
	members(links, ["Citations A>B", "Citations A>C", "Citations B>C", "Shared Authors A-C", "Related in Zotero A-C", "My Links A-B"], "link keys and directions");
	return { papers: data.map(row => row[0]), links };
}
