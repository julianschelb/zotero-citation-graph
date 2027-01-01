/* Incomplete bibliographies in the real Citations section. All links and
 * provider actions stop at the host boundary in this disposable profile. */
/* global Services, Zotero */
/* exported scenario */
"use strict";

function check(test, message) {
	if (!test) throw Error(message);
}

async function preparePapers(dev) {
	const resolver = dev.plugin.resolver();
	const { items, collection } = await dev.seed({ limit: 8, cache: false });
	const [older, newer, missing, empty, unknown, incomplete, source] = items;
	missing.setField("title", "");
	missing.setField("date", "");
	missing.setCreators([]);
	await missing.saveTx();

	// Choose exact edges so a paper with zero totals cannot acquire an
	// incidental incoming citation from another fixture.
	const longTitle = "شرح النصوص " + "翻訳と編集の比較 ".repeat(24) + "Appendix B";
	newer.setField("title", longTitle + " (local edition)");
	await newer.saveTx();
	const destination = new Zotero.Collection();
	destination.libraryID = collection.libraryID;
	destination.name = "Research archives " + "研究資料 ".repeat(30) + "December";
	await destination.saveTx();
	const child = new Zotero.Collection();
	child.libraryID = collection.libraryID;
	child.parentID = destination.id;
	child.name = "Reviewed";
	await child.saveTx();

	const cache = await resolver.load();
	const workID = index => "https://openalex.org/W940091" + index;
	const external = [workID(20), workID(21), workID(22)];
	const published = { title: longTitle, year: 2011, authors: ["Dara Park"], itemType: "book" };
	cache.works ||= {};
	cache.works[external[0]] = published;
	cache.works[external[1]] = { title: "", year: null, authors: [] };
	cache.works[external[2]] = { title: "" };
	for (const [index, item] of items.entries()) {
		if (item === unknown) continue;
		const references = item === source ? [workID(0), workID(1), workID(2), ...external] : [];
		const result = item === incomplete ? { failed: { openalex: true } }
			: { openalex: { id: workID(index), referenced_works: references, cited_by_count: 0 } };
		cache.items[resolver.idOf(item)] = { ...resolver.meta(item), ...result, updated: new Date().toISOString() };
	}
	resolver.invalidateIndexes();
	await resolver.save();
	return { older, newer, missing, empty, unknown, incomplete, source, collection, destination, longTitle, url: external[0] };
}

async function choose(dev, control, command, key) {
	const { win } = dev;
	const labels = Array.isArray(command) ? command : [command];
	control.scrollIntoView({ block: "nearest" });
	if (key) press(win, control, key);
	else control.click();
	const menu = await dev.until(() => [...win.document.querySelectorAll("menupopup")]
		.find(popup => popup.state === "open" && popup.querySelector('[label="' + labels[0] + '"]')), 4500, labels[0]);
	try {
		let branch = menu;
		for (const label of labels) {
			const item = await dev.until(() => [...branch.children].find(node => node.getAttribute("label") === label), 3000, label);
			check(item.getAttribute("tooltiptext") === label, "Missing full menu tooltip " + label);
			if (item.localName === "menu") {
				branch = item.querySelector("menupopup");
				item.open = true;
				await dev.until(() => branch.state === "open", 2500, "submenu for " + label);
			}
			else item.dispatchEvent(new win.Event("command"));
		}
	}
	finally {
		menu.hidePopup();
	}
	await dev.until(() => !menu.isConnected, 4000, "dismissed " + labels[0]);
}

function press(win, control, key) {
	Services.focus.setFocus(control, Services.focus.FLAG_BYKEY);
	check(control.ownerDocument.activeElement === control, "Cannot focus " + control.title);
	const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
	check(!control.dispatchEvent(event), "Unhandled " + key + " on " + control.title);
}

// Change the width of the live item pane so the graph shares the same space
// it would have after moving Zotero's own splitter.
async function checkWidths(dev, entry, body, papers, capture) {
	const { longTitle, newer } = papers;
	const previous = entry.pane.style.width;
	const sizes = [];
	try {
		for (const width of [320, 480]) {
			entry.pane.style.width = width + "px";
			await dev.until(() => Math.abs(entry.pane.getBoundingClientRect().width - width) <= 1, 4000, "pane width " + width);
			await capture("sidebar-title-" + width);
			const box = body().querySelector(".row[data-work] .box");
			const title = box.querySelector(".cg-title");
			const add = box.parentNode.querySelector(".cg-add");
			const style = dev.win.getComputedStyle(title);
			check(box.title === longTitle && add.getAttribute("aria-label").includes(longTitle), "Lost the long title");
			check(style.getPropertyValue("-webkit-line-clamp") === "2" && style.overflow === "hidden", "Long title is not clamped");
			const bounds = box.getBoundingClientRect(), plus = add.getBoundingClientRect();
			check(bounds.width && plus.width && bounds.right <= plus.left + 1, "The citation covers Add");
			check(plus.right <= body().getBoundingClientRect().right + 1, "Add extends beyond the section");
			for (const element of body().querySelectorAll(".cg-heading, .cg-footer")) {
				check(element.scrollWidth <= element.clientWidth + 1, "Heading or citation totals extend beyond the pane");
			}
			const local = body().querySelector('.row[data-item="' + newer.id + '"] .box');
			const localTitle = local.querySelector(".cg-title");
			const localStyle = dev.win.getComputedStyle(localTitle);
			const localBounds = local.getBoundingClientRect(), section = body().getBoundingClientRect();
			check(localBounds.width && localBounds.left >= section.left - 1 && localBounds.right <= section.right + 1,
				"Local citation extends beyond the section");
			check(local.title === newer.getField("title") && localTitle.textContent === local.title, "Incomplete local tooltip");
			check(localStyle.getPropertyValue("-webkit-line-clamp") === "2" && localStyle.overflow === "hidden"
				&& localTitle.getBoundingClientRect().bottom <= local.querySelector(".cg-meta").getBoundingClientRect().top + 1,
				"Long local title covers the author");
			sizes.push({ width, rowWidth: bounds.width, localWidth: localBounds.width, gap: plus.left - bounds.right });
		}
		check(sizes[1].rowWidth > sizes[0].rowWidth, "Citation rows did not grow with the pane");
		return sizes;
	}
	finally {
		entry.pane.style.width = previous;
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const original = {
		openURL: plugin.openURL, readPDFs: plugin.readPDFs, fetchItems: plugin.fetchItems, openGraphForItem: plugin.openGraphForItem
	};
	const getJSON = resolver.getJSON;
	const links = [], reads = [], lookups = [], graphs = [];
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected citation request"); };
	plugin.openURL = url => links.push(url);
	plugin.readPDFs = async papers => reads.push(papers.map(paper => paper.id));
	plugin.fetchItems = async papers => lookups.push(papers.map(paper => paper.id));
	plugin.openGraphForItem = async item => graphs.push(item.id);
	try {
		Services.prefs.setBoolPref("focusmanager.testmode", true);
		if (Services.focus.activeWindow !== win) win.focus();
		const papers = await preparePapers(dev);
		await dev.resize(1280, 900);
		const id = await plugin.openGraph({ type: "collection", id: papers.collection.id });
		const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage?.app.view && dev.tab());
		const entry = plugin._tabs.get(id);
		const body = () => entry.details.querySelector(".citation-graph-section");
		const find = selector => body().querySelector(selector);
		const all = selector => [...body().querySelectorAll(selector)];
		const wait = (test, name) => dev.until(test, 8000, name);
		const select = async item => {
			dev.call(tab, "select", [String(item.id)]);
			await wait(() => entry.selected.join() === String(item.id) && entry.details.item?.id === item.id
				&& body()?._cgSection?.item?.id === item.id && body().children.length, "Citations of item " + item.id);
		};
		const capture = async name => {
			body().scrollIntoView({ block: "nearest" });
			await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
			await dev.shot(name, { element: body(), scale: 3 });
		};
		await dev.step("unknown and incomplete citations", async () => {
			const messages = [];
			for (const [item, expected] of [[papers.unknown, "No citation data yet."],
				[papers.incomplete, "The last lookup was incomplete. Try again."]]) {
				await select(item);
				const message = find(".cg-note")?.textContent;
				const actions = all(".cg-lookup");
				check(message === expected && actions.map(button => button.title).join() === "Extract References,Look Up References Online"
					&& actions.every(button => !button.disabled), "Unexpected lookup state " + message);
				messages.push(message);
			}
			await capture("sidebar-incomplete");
			return messages;
		});
		await dev.step("empty citation lists", async () => {
			await select(papers.empty);
			const totals = all(".cg-footer dd").slice(0, 2).map(node => node.textContent);
			check(totals.join() === "0,0" && all(".cg-subhead").length === 2, "Incorrect zero totals " + totals);
			check(!find(".cg-outside, .cg-lookup, .row"), "Empty section has stale rows or controls");
			await capture("sidebar-empty");
			return totals;
		});
		await dev.step("sort incomplete records", async () => {
			await select(papers.source);
			const rows = () => all(".row[data-item]").map(node => Number(node.dataset.item));
			const { older, newer, missing } = papers;
			const untitled = find('.row[data-item="' + missing.id + '"] .box');
			check(untitled?.title === "Untitled" && !untitled.querySelector(".cg-meta"), "Missing fallback or invented metadata");
			const orders = {};
			for (const [name, first] of [["Oldest first", older], ["Newest first", newer], ["Author", older]]) {
				if (find(".cg-sort").textContent !== name) await choose(dev, find(".cg-sort"), name);
				await wait(() => find(".cg-sort").textContent === name, name);
				const ids = orders[name] = rows();
				check(ids.length === 3 && ids[0] === first.id && ids[2] === missing.id, name + " order " + ids);
			}
			return orders;
		});
		await dev.step("outside titles and unavailable works", async () => {
			const toggle = () => find(".cg-outside .cg-more");
			const rows = () => all(".row[data-work]");
			toggle().click();
			await wait(() => rows().length === 1 && find(".cg-outside .cg-note"), "one title and unavailable count");
			const note = find(".cg-outside .cg-note").textContent;
			check(note.includes("no titles for 2 references") && !find(".cg-next"), "Missing titles counted incorrectly " + note);
			const sizes = await checkWidths(dev, entry, body, papers, capture);
			toggle().click();
			check(toggle().getAttribute("aria-expanded") === "false" && !rows().length, "Hide left visible rows");
			toggle().click();
			check(rows().length === 1 && toggle().getAttribute("aria-expanded") === "true", "Cannot restore outside rows");
			return { note, titleLength: papers.longTitle.length, sizes };
		});
		await dev.step("links without a DOI", async () => {
			const link = find(".row[data-work] .box");
			check(link.getAttribute("role") === "link", "Missing link role");
			for (const key of ["Enter", " "]) press(win, link, key);
			await choose(dev, link, "Open in Browser", "ContextMenu");
			await wait(() => links.length === 3, "three browser handoffs");
			check(links.every(url => url === papers.url), "A reference without a DOI opened the wrong destination");
			// A collection with children has its own destination above the child list.
			const { destination } = papers;
			await choose(dev, find(".cg-add"), ["Add to Collection", destination.name, "Add to This Collection"]);
			const saved = await wait(() => destination.getChildItems()[0], "saved reference in the parent collection");
			check(saved.getCollections().join() === String(destination.id) && saved.getField("title") === papers.longTitle,
				"Wrong collection or title after import");
			await wait(() => find('.row[data-item="' + saved.id + '"]') && !find(".row[data-work]"), "local citation after import");
			return links;
		});
		await dev.step("keyboard navigation", async () => {
			// Zotero's own header buttons receive native commands. Keep their
			// handlers and capture each destination without opening it.
			const header = body().closest("collapsible-section");
			for (const selector of [".cg-open", ".cg-read", ".cg-fetch"]) {
				const button = header.querySelector(selector);
				await wait(() => button.getAttribute("tooltiptext"), "header tooltip " + selector);
				check(button.getAttribute("tabindex") === "0" && !button.disabled, "Header is unreachable " + selector);
				Services.focus.setFocus(button, Services.focus.FLAG_BYKEY);
				check(button.ownerDocument.activeElement === button, "Lost header focus " + selector);
				button.dispatchEvent(new win.Event("command"));
			}
			await wait(() => graphs.length === 1 && reads.length === 1 && lookups.length === 1, "all three header commands");
			check(graphs[0] === papers.source.id && [reads, lookups].every(calls => calls[0].join() === String(papers.source.id)),
				"Incorrect header targets");
			const link = find('.row[data-item="' + papers.newer.id + '"] .box');
			press(win, link, "Enter");
			await wait(() => entry.selected.join() === String(papers.newer.id) && entry.details.item?.id === papers.newer.id,
				"selected reference in the same graph");
			check(win.Zotero_Tabs.selectedID === id && !requests, "Extra tab or catalogue request");
			return { graphs, reads, lookups, requests, selected: papers.newer.id };
		});
	}
	finally {
		Object.assign(plugin, original);
		resolver.getJSON = getJSON;
		Services.prefs.clearUserPref("focusmanager.testmode");
	}
}
