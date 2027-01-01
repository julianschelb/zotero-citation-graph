/* Exercise graph menus, title lookups and the Overview in a disposable library.
 * Keep the real page bridge and menus, intercepting work that leaves the app. */
/* global Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

function sameIDs(actual, expected) {
	return actual.size === expected.length && expected.every(id => actual.has(id));
}

// Observe the native popup before dispatching the command. No external
// destination should be launched even when an expected label is missing.
async function choose(dev, control, label, { context, disabled = [] } = {}) {
	let chosen;
	const pick = event => {
		const popup = event.target;
		const items = [...popup.children];
		const named = text => items.find(entry => entry.getAttribute("label") === text);
		const item = named(label);
		if (!item || chosen) return;
		const unavailable = name => named(name)?.getAttribute("disabled") === "true";
		chosen = { popup, valid: !unavailable(label) && disabled.every(unavailable) };
		if (chosen.valid) item.dispatchEvent(new dev.win.Event("command"));
		popup.hidePopup();
	};
	dev.win.addEventListener("popupshown", pick, true);
	try {
		control.scrollIntoView({ block: "nearest" });
		if (context) dev.mouse(control, "contextmenu", { button: 2 });
		else control.click();
		await dev.until(() => chosen && !chosen.popup.isConnected, 5000, label);
		check(chosen.valid, "Wrong enabled commands in the menu for " + label);
	}
	finally {
		dev.win.removeEventListener("popupshown", pick, true);
	}
}

async function openGraph(dev, collection, count) {
	const id = await dev.plugin.openGraph({ type: "collection", id: collection.id });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab(), 10000, "collection tab");
	const app = await dev.until(() => {
		const page = tab.page?.CitationGraphPage?.app;
		return page?.view && page.nodes.length === count && page;
	}, 15000, "graph of " + count);
	await tab.doc.fonts.ready;
	return { tab, app, host: tab.iframe._cgHost, find: selector => tab.doc.querySelector(selector) };
}

async function outsideTitles(dev, graph) {
	const { app, find } = graph;
	const resolver = dev.plugin.resolver();
	let failFirst, attempts = 0;
	resolver.lookupWorks = async ids => {
		if (++attempts === 1) return new Promise((resolve, reject) => { failFirst = reject; });
		return ids.map((id, index) => ({
			id, title: index ? "Example paper " + index : "A long title about citations, ".repeat(9) + "東京",
			doi: index ? "10.0000/example-" + index : "", itemType: "journalArticle", authors: ["Ada Brown"], year: 2011
		}));
	};
	find('[data-toggle="missing"]').click();
	const button = find("#missing-load");
	check(button.textContent === "Show Them" && button.getBoundingClientRect().width, "Missing Show Them");
	button.click();
	await dev.until(() => failFirst && button.disabled && button.textContent.includes("Looking up"), 5000, "title request");
	button.click();
	failFirst(Error("Offline title fixture"));
	await dev.until(() => !button.disabled && button.textContent === "Retry", 5000, "title retry");
	check(attempts === 1 && find("#missing .hint").textContent.includes("could not be looked up"), "Missing failure hint");
	button.click();
	await dev.until(() => app.suggestions?.length >= 2 && find("#missing .missing"), 5000, "suggestions");
	const row = find("#missing .missing");
	const title = app.suggestions[0].title;
	check(row.title.includes(title) && row.querySelector(".ttl").textContent === title, "Lost part of the title");
	check(row.scrollWidth <= row.clientWidth + 1 && attempts === 2, "Overflow or repeated request");
	return { attempts, rows: app.suggestions.length, rowWidth: row.clientWidth, titleLength: title.length };
}

async function outsideMenus(dev, graph, urls) {
	const { app, find } = graph;
	const [missing, known] = app.suggestions;
	const row = index => find('#missing [data-i="' + index + '"]');
	await choose(dev, row(0), "Open in OpenAlex", { context: true, disabled: ["Add to This Collection"] });
	await dev.until(() => urls[0] === missing.id, 5000, "OpenAlex handoff");
	await choose(dev, row(1), "Open in Browser", { context: true });
	await dev.until(() => urls[1] === "https://doi.org/" + known.doi, 5000, "DOI handoff");
	row(1).click();
	await dev.until(() => sameIDs(app.selected, known.citedBy), 5000, "citing papers by click");
	dev.call(graph.tab, "select", []);
	await choose(dev, row(0), "Select the " + missing.count + " Items That Cite It", { context: true });
	await dev.until(() => sameIDs(app.selected, missing.citedBy), 5000, "citing papers by menu");
	return { withoutDOI: missing.count, withDOI: known.count };
}

async function commands(dev, graph, urls) {
	const { find, app, host } = graph;
	const row = id => find('#papers [data-item="' + id + '"]');
	const display = label => choose(dev, find("#tb-display"), label);
	let shortcuts, settings = 0;
	const lookups = [];
	host.showText = (title, text) => { shortcuts = { title, text }; };
	host.openSettings = () => { settings++; };
	dev.plugin.fetchItems = (items, { force }) => {
		lookups.push({ ids: items.map(item => String(item.id)), force });
		return {};
	};

	const missing = app.nodes.find(item => !item.doi && !item.pdf);
	dev.call(graph.tab, "select", []);
	await choose(dev, row(missing.id), "Look Up References Online", {
		context: true, disabled: ["Open PDF", "Open DOI in Browser"]
	});
	await dev.until(() => lookups.length === 1 && !find("#tb-lookup").disabled, 5000, "single lookup");
	check(lookups[0].ids.join() === missing.id && lookups[0].force, "Wrong paper requested");

	const paper = app.nodes.find(item => item.doi && app.neighbours(item.id).length);
	await choose(dev, row(paper.id), "Open DOI in Browser", { context: true });
	await dev.until(() => urls.at(-1) === "https://doi.org/" + paper.doi, 5000, "paper DOI");
	const connected = [paper.id, ...app.neighbours(paper.id)];
	await choose(dev, row(paper.id), "Select Connected Items", { context: true });
	await dev.until(() => sameIDs(app.selected, connected), 5000, "connected items");
	await display("Look Up All References Online Again");
	await dev.until(() => lookups.length === 2 && !find("#tb-lookup").disabled, 5000, "forced lookup");
	check(lookups[1].force && sameIDs(new Set(lookups[1].ids), app.nodes.map(item => item.id)), "Wrong lookup scope");
	await display("Keyboard Shortcuts");
	await dev.until(() => shortcuts?.title === "Keyboard Shortcuts" && shortcuts.text.includes("Ctrl+F"), 5000, "shortcuts");
	await display("Citation Graph Settings…");
	await dev.until(() => settings === 1, 5000, "settings handoff");

	check(find("#tb-overview").hidden, "Unexpected Overview shortcut for a small collection");
	await display("Overview and Filters");
	await dev.until(() => app.picker && !app.picker.busy && app.picker.results.childElementCount === 32, 5000, "small overview");
	return { connected: connected.length, lookupCounts: lookups.map(row => row.ids.length), smallLimit: app.picker.limit };
}

async function clickAndWait(dev, ui, button) {
	check(button && !button.hidden && !button.disabled, "Unavailable control " + button?.id);
	button.click();
	await dev.until(() => !ui.busy, 6000, button.id || "overview filter");
}

async function queryAndRetry(dev, graph) {
	const { app, tab, host, find } = graph;
	find("#tb-overview").click();
	const ui = await dev.until(() => app.picker && !app.picker.busy && app.picker, 10000, "overview");
	const click = button => clickAndWait(dev, ui, button);
	await click(find("#scope-group .scope-bar"));
	const subset = ui.matchIDs.join();
	await click(find("#scope-type .scope-bar"));
	const remove = find('#scope-active [data-filter="type"]');
	check(remove.title.includes("Remove Item types") && remove.getAttribute("aria-label") === remove.title, "Unnamed chip");
	await click(remove);
	check(ui.active.childElementCount === 1 && ui.filters.group && !ui.filters.type && ui.matchIDs.join() === subset,
		"Removing one filter changed another");
	await click(ui.reset);

	// A failed query must clear the old page and leave the input usable.
	const search = host.searchScope;
	let fail = true;
	host.searchScope = (...args) => {
		if (fail && args[0] === "Study") throw Error("Offline query fixture");
		return search(...args);
	};
	const query = () => {
		ui.input.value = "Study";
		ui.input.dispatchEvent(new tab.win.Event("input", { bubbles: true }));
	};
	query();
	check(ui.busy && ui.page.disabled && ui.next.disabled && ui.prev.disabled && ui.matches.hidden, "Stale page actions");
	await dev.until(() => !ui.busy && ui.status.textContent.includes("Offline query fixture"), 6000, "query failure");
	check(!ui.results.childElementCount && ui.matches.hidden, "Stale results after failure");
	fail = false;
	query();
	await dev.until(() => !ui.busy && ui.results.childElementCount === 100, 6000, "query recovery");
	host.searchScope = search;
	return { width: ui.root.clientWidth, filtersRemoved: 1, rows: ui.results.childElementCount };
}

async function selectionLimit(dev, ui) {
	const click = button => clickAndWait(dev, ui, button);
	check(ui.prev.disabled && ui.clear.disabled && ui.open.disabled && !ui.next.disabled, "Unexpected initial state");
	await click(ui.page);
	check(ui.page.disabled && ui.chosen.size === 100, "Select This Page");
	await click(ui.next);
	check(ui.next.disabled && !ui.prev.disabled && ui.page.textContent === "Select First 21", "Wrong remaining limit");
	await click(ui.page);
	const unchecked = ui.results.querySelectorAll("input:not(:checked)");
	check(ui.limit === 121 && ui.chosen.size === ui.limit && unchecked.length === 1 && unchecked[0].disabled
		&& ui.page.disabled && !ui.open.disabled, "Selection limit not enforced");
	await click(ui.clear);
	check(!ui.chosen.size && ui.clear.disabled && ui.open.disabled && !ui.results.querySelector("input:disabled, input:checked"),
		"Clear Selection did not release all pages");
	await click(ui.prev);
	check(ui.offset === 0 && !ui.results.querySelector("input:checked"), "Selection survived on previous page");
	return { limit: ui.limit, rows: ui.results.childElementCount };
}

async function openSelection(dev, graph) {
	const ui = graph.app.picker;
	const first = () => ui.results.querySelector("input");
	const ids = [first().value];
	first().click();
	await clickAndWait(dev, ui, ui.next);
	ids.push(first().value);
	first().click();
	check(sameIDs(ui.chosen, ids) && ui.open.textContent === "Open Selection (2)", "Selection count across pages");
	await clickAndWait(dev, ui, ui.open);
	const child = await dev.until(() => {
		const page = dev.tab();
		return page && page.id !== graph.tab.id && page.page?.CitationGraphPage?.app?.view && page;
	}, 10000, "selected subset");
	const papers = child.page.CitationGraphPage.app.nodes;
	check(sameIDs(new Set(papers.map(item => item.id)), ids), "Subset included unselected papers");
	dev.win.Zotero_Tabs.close(child.id);
	await dev.until(() => dev.tab()?.id === graph.tab.id && !ui.opening, 5000, "returned to overview");
	check(ui.offset === 100 && sameIDs(ui.chosen, ids) && first().checked, "Return lost the second page");
	return { selected: ids.length, offset: ui.offset };
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const { getJSON, lookupWorks } = resolver;
	const { openURL, fetchItems } = plugin;
	const urls = [];
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected request"); };
	plugin.openURL = url => { urls.push(url); };
	try {
		Zotero.Prefs.set("recursiveCollections", true);
		win.resizeTo(1080, 800);
		const papers = await dev.seed({ limit: 32 });
		const large = await dev.seedSynthetic({ n: 122, collections: 4 });
		// The collection import queues a final refresh. It invalidates suggestions
		// deliberately, so let it finish before requesting the first title.
		await dev.until(() => plugin._changes.affected?.size === 0, 5000, "library notifications");
		const small = await openGraph(dev, papers.collection, 32);
		await dev.step("loading outside titles and retry", () => outsideTitles(dev, small));
		await dev.step("missing DOI and citing items", () => outsideMenus(dev, small, urls));
		await dev.step("paper and display commands", () => commands(dev, small, urls));
		win.Zotero_Tabs.close(small.tab.id);

		const graph = await openGraph(dev, large.collection, 122);
		await dev.step("overview chips and retry", () => queryAndRetry(dev, graph));
		await dev.step("page selection and limit", () => selectionLimit(dev, graph.app.picker));
		await dev.step("open selection across pages", () => openSelection(dev, graph));
		check(!requests, requests + " unexpected requests");
		dev.ok("offline actions", { requests, urls: urls.length });
	}
	finally {
		for (const id of plugin._tabs.keys()) win.Zotero_Tabs.close(id);
		Object.assign(resolver, { getJSON, lookupWorks });
		Object.assign(plugin, { openURL, fetchItems });
		Zotero.Prefs.clear("recursiveCollections");
	}
}
