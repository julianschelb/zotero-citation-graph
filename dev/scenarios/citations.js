/* Test the Citations pane and its native menus in a disposable profile. */
/* global Zotero, CitationGraph */
/* exported scenario */
// The tab ID and page number can arrive before the first view is ready.
// Use the native reader close path between writes so its close notification
// can remove the reader before Zotero detaches the browser.
async function checkAndCloseReader(dev, id, attachmentID) {
	const started = Date.now();
	// A tab can outlive a failed assertion. Keep the last observed file,
	// reader and page state even if the following steps switch tabs.
	const timing = { attachmentID };
	(dev.report.pdfTabs ??= []).push(timing);
	const reader = await dev.until(() => {
		const tab = Zotero.Reader.getByTabID(id);
		const internal = tab?._internalReader;
		const index = internal?._state?.primaryViewStats?.pageIndex;
		const elapsed = Date.now() - started;
		timing.selected = dev.win.Zotero_Tabs.selectedID === id;
		timing.itemID = tab?.itemID;
		if (tab) timing.registeredMs ??= elapsed;
		if (internal?._primaryView) timing.viewMs ??= elapsed;
		if (Number.isInteger(index)) timing.pageMs ??= elapsed;
		return tab?.itemID === attachmentID && internal?._primaryView && Number.isInteger(index) && tab;
	}, 8000, "expected PDF");
	try {
		const view = reader._internalReader._primaryView;
		const remaining = Math.max(0, 8000 - (Date.now() - started));
		const ready = await Promise.race([view.initializedPromise.then(() => true), dev.wait(remaining)]);
		if (!ready) throw Error("The separate PDF did not initialise");
		timing.readyMs = Date.now() - started;
	}
	finally {
		await dev.closeReaderTab(reader);
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const { collection, items } = await dev.seed({ pdfDir: CitationGraph.pref("devPDFs", ""), limit: 32 });
	const source = items[7];
	const pdf = items[9];
	const metadata = items[15];
	const cache = await resolver.load();
	const record = resolver.entry(source).openalex;
	const refs = items.map(item => resolver.entry(item)?.openalex?.id);
	const missing = [
		{ title: "Working with translation archives", year: 2011, authors: ["Anna Boyd"], itemType: "book" },
		{ title: "A study of editing patterns", year: 2024, authors: ["Eli Park"], itemType: "journalArticle", doi: "10.5555/cg-example" },
		{ title: "Style and syntax", year: 2018, authors: ["María Santos"], itemType: "conferencePaper" }
	];
	record.referenced_works = record.referenced_works.filter(id => refs.includes(id));
	for (const [index, work] of missing.entries()) {
		const id = "https://openalex.org/W990089" + index;
		record.referenced_works.push(id);
		(cache.works ||= {})[id] = work;
	}
	resolver._stamp++;
	resolver._libraryIndex.clear();
	await resolver.save();
	const child = new Zotero.Collection();
	child.name = "Notes to review";
	child.libraryID = collection.libraryID;
	child.parentID = source.getCollections()[0];
	await child.saveTx();

	const assert = (ok, message) => { if (!ok) throw Error(message); };
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected network request"); };
	try {
		await dev.resize(1280, 900);
		const id = await plugin.openGraph({ type: "collection", id: collection.id });
		const tab = await dev.until(() => dev.tab()?.page.CitationGraphPage.app.view && dev.tab());
		const entry = plugin._tabs.get(id);
		const select = paper => dev.call(tab, "select", [String(paper.id)]);
		select(source);
		const body = await dev.until(() => {
			const section = entry.details.querySelector(".citation-graph-section");
			return section?.querySelector(".cg-more") && section;
		}, 9000, "Citations section");
		const rows = selector => [...body.querySelectorAll(selector)];
		const local = paper => body.querySelector('.row[data-item="' + paper.id + '"] .box');
		const external = () => rows(".row[data-work]");
		const choose = async (control, labels, context = false, afterCommand) => {
			control.scrollIntoView({ block: "nearest" });
			if (context) dev.mouse(control, "contextmenu", { button: 2 });
			else control.click();
			const popup = await dev.until(() => [...win.document.querySelectorAll("menupopup")]
				.find(menu => menu.state === "open" && menu.querySelector('[label="' + labels[0] + '"]')), 4500, "menu for " + labels[0]);
			let menu = popup;
			try {
				for (const label of labels) {
					const item = await dev.until(() => [...menu.children].find(el => el.getAttribute("label") === label), 3000, label);
					if (item.localName === "menu") {
						menu = item.querySelector("menupopup");
						item.open = true;
						await dev.until(() => menu.state === "open", 2500, "submenu for " + label);
					}
					else {
						item.dispatchEvent(new win.Event("command"));
						afterCommand?.();
					}
				}
			}
			finally {
				popup.hidePopup();
			}
			await dev.until(() => !popup.isConnected, 4000, "dismissed menu");
		};

		await dev.step("headings, icons and totals", async () => {
			const heads = rows(".cg-subhead").map(e => e.textContent);
			assert(heads[0].startsWith("References") && heads[1].startsWith("Cited by"), heads.join());
			const keys = rows(".cg-footer dt");
			const values = rows(".cg-footer dd");
			assert(keys.map(key => key.textContent).join("|") === "Total References|Total Citations|Source|Last Checked", "Missing citation fields");
			assert(values[0].textContent === record.referenced_works.length.toLocaleString(), "Unexpected reference total");
			assert(values[2].textContent.includes("OpenAlex") && values[3].textContent, "Missing source or date");
			const column = values[0].getBoundingClientRect().left;
			assert(values.every(value => value.getBoundingClientRect().left === column), "Citation fields are misaligned");
			const footer = body.querySelector(".cg-footer");
			assert(footer.scrollWidth <= footer.clientWidth, "Citation fields overflow the pane");
			body.querySelector(".cg-more").click();
			await dev.until(() => external().length === 3);
			for (const row of external()) {
				assert(row.querySelector(".icon-item-type").dataset.itemType && row.querySelector(".cg-add"), "Missing controls");
			}
			const links = [];
			const openURL = plugin.openURL;
			plugin.openURL = url => links.push(url);
			try {
				const box = external()[0].querySelector(".box");
				for (const key of ["Enter", " "]) {
					box.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
				}
				assert(links.length === 2, "Each keystroke must open the link once");
			}
			finally {
				plugin.openURL = openURL;
			}
			await dev.wait(400);
			await dev.shot("citation-rows");
		});
		await dev.step("sort all groups without another lookup", async () => {
			const first = () => external()[0].querySelector(".cg-title").textContent;
			assert(first() === missing[0].title, "Expected oldest first");
			await choose(body.querySelector(".cg-sort"), ["Newest first"]);
			await dev.until(() => first() === missing[1].title);
			assert(rows(".row[data-item]")[0].dataset.item !== String(metadata.id), "Local order unchanged");
			await choose(body.querySelector(".cg-sort"), ["Author"]);
			await dev.until(() => first() === missing[0].title);
			await choose(body.querySelector(".cg-sort"), ["Title"]);
			await dev.until(() => first() === missing[1].title);
			assert(plugin.pref("sectionSort") === "title", "Sort was not saved");
			await choose(body.querySelector(".cg-sort"), ["Oldest first"]);
			await dev.until(() => first() === missing[0].title);
			// Exercise paging in the real pane with the small offline fixture.
			const section = body._cgSection;
			const batchSize = section.constructor.batchSize;
			const localIDs = () => rows(".row[data-item]").map(row => row.dataset.item);
			const expected = localIDs();
			try {
				section.constructor.batchSize = 2;
				section.render(section.info);
				const next = () => rows(".cg-next");
				assert(localIDs().length === 4 && next().length === 2, "Unbounded local lists");
				next()[0].click();
				assert(localIDs().length === 5 && next().length === 1, "Wrong initial page");
				next()[0].click();
				next()[0].click();
				assert(!next().length && localIDs().join() === expected.join(), "Missing or reordered citations after paging");
				assert(external().length === 3, "Local paging lost external references");
			}
			finally {
				section.constructor.batchSize = batchSize;
				section.visibleRows.clear();
				section.render(section.info);
			}
		});
		await dev.step("file in nested collection and library", async () => {
			const parent = Zotero.Collections.get(child.parentID);
			await choose(external()[0].querySelector(".cg-add"), ["Add to Collection", collection.name, parent.name, child.name]);
			const saved = await dev.until(() => child.getChildItems()[0], 8000, "new collection member");
			assert(saved.getField("title") === missing[0].title && saved.itemType === "book", "Incorrect imported book");
			await dev.until(() => local(saved) && external().length === 2, 8000, "reference moved into library group");
			const same = await plugin.addReference({ ...missing[0], id: "https://openalex.org/W9900890" }, collection.libraryID, child.id);
			assert(same.id === saved.id && child.getChildItems().length === 1, "Duplicate import");
			// A notification for the first import can redraw the list while
			// Zotero is still dismissing the menu for the second import.
			await choose(external()[1].querySelector(".box"), ["Add to Library"], true, () => {
				body._cgSection.render(body._cgSection.info);
			});
			await dev.until(() => external().length === 1 && rows(".row[data-item]").length === 11, 8000, "library reference");
			const imported = rows(".row[data-item]").find(row => row.querySelector(".cg-title").textContent === missing[1].title);
			assert(imported && Zotero.Items.get(Number(imported.dataset.item)).getCollections().length === 0, "Wrong destination");
			assert(Zotero.Items.get(Number(imported.dataset.item)).getField("DOI") === missing[1].doi, "Missing DOI");
		});
		await dev.step("open a PDF in a separate tab", async () => {
			const count = win.Zotero_Tabs.numTabs;
			await choose(local(pdf), ["Open in New Tab"], true);
			const readerID = await dev.until(() => win.Zotero_Tabs.selectedID !== id && win.Zotero_Tabs.selectedID, 9000, "reader tab");
			await checkAndCloseReader(dev, readerID, pdf.getAttachments()[0]);
			await dev.until(() => win.Zotero_Tabs.selectedID === id && win.Zotero_Tabs.numTabs === count
				&& !Zotero.Reader.getByTabID(readerID), 4500, "reader closed and original graph selected");
			assert(entry.selected[0] === String(source.id), "Source selection changed");
		});
		await dev.step("open metadata in a separate tab", async () => {
			// Require a real pointer target in the restored section, even if a
			// tab change replaced the row since the last menu.
			const row = await dev.until(() => {
				const target = local(metadata);
				if (!target?.isConnected || !body._cgSection?.active()) return false;
				target.scrollIntoView({ block: "nearest" });
				const box = target.getBoundingClientRect();
				const hit = win.document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
				return target.contains(hit) && target;
			}, 4500, "visible metadata row");
			await choose(row, ["Open in New Tab"], true);
			const newID = await dev.until(() => win.Zotero_Tabs.selectedID !== id && win.Zotero_Tabs.selectedID, 9000, "metadata tab");
			if (win.Zotero_Tabs.addLibraryTab) {
				const view = await win.ZoteroPane.waitForLibraryView(newID);
				await dev.until(() => view.itemsView.getSelectedItems(true).includes(metadata.id), 8000, "new library selection");
			}
			else {
				await dev.until(() => plugin._tabs.get(newID)?.selected.includes(String(metadata.id)), 8000, "new graph selection");
			}
			win.Zotero_Tabs.close(newID);
			win.Zotero_Tabs.select(id);
			assert(entry.selected[0] === String(source.id), "Source selection changed");
		});
		const checkPreview = container => {
			const nodes = container.querySelectorAll(".cg-mini-node");
			assert(nodes.length, "Empty preview");
			const plot = container.querySelector(".cg-mini-plot").getBoundingClientRect();
			const path = container.querySelector(".cg-mini-plot path");
			assert(parseFloat(win.getComputedStyle(path).strokeWidth) >= 2, "Thin preview connector");
			for (const node of nodes) {
				const item = Zotero.Items.get(Number(node.dataset.item));
				const icon = node.querySelector(".icon-item-type");
				assert(icon?.dataset.itemType === item.itemType, "Unexpected icon for " + item.itemType);
				const bounds = node.getBoundingClientRect();
				assert(bounds.left >= plot.left - 1 && bounds.right <= plot.right + 1 &&
					bounds.top >= plot.top - 1 && bounds.bottom <= plot.bottom + 1, "Button outside preview");
				const title = node.querySelector(".cg-mini-title");
				assert(title?.textContent === item.getField("title") && node.title.includes(title.textContent),
					"Missing title or tooltip for " + item.id);
				const label = title.getBoundingClientRect();
				// The first word stays in one piece, also when it is wider than its column.
				const word = title.querySelector(".cg-mini-word")?.getBoundingClientRect();
				assert(word && word.right <= label.right + 1 && word.height <= parseFloat(win.getComputedStyle(title).lineHeight) + 2,
					"First word of a title is cut in two for " + item.id);
				assert(label.width && label.height && label.left >= bounds.left - 1 && label.right <= bounds.right + 1 &&
					label.top >= bounds.top - 1 && label.bottom <= bounds.bottom + 1, "Title outside preview button");
				const rect = icon.getBoundingClientRect();
				assert(rect.width && rect.height && win.getComputedStyle(icon).backgroundImage !== "none", "Invisible preview icon");
				assert(rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
					rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1,
					"Icon outside preview button for " + node.textContent);
			}
		};
		const previewFor = async paperID => {
			await dev.until(() => entry.selected[0] === paperID && entry.details.item?.id === Number(paperID),
				5000, "selected paper in item pane");
			await entry.details.scrollToPane(plugin._previewPaneID, "instant");
			const body = await dev.until(() => {
				const section = entry.details.querySelector(".citation-graph-preview");
				return section?._cgItemID === Number(paperID) && section.querySelector(".cg-mini")?.getBoundingClientRect().height && section;
			}, 8000, "local graph for " + paperID);
			const { cites, citedBy } = await tab.iframe._cgHost.navigation(paperID);
			const neighbours = new Set([...cites, ...citedBy].map(paper => paper.id));
			const buttons = [...body.querySelectorAll(".cg-mini button[data-item]")].filter(button => button.dataset.item !== paperID);
			assert(buttons.length && buttons.length <= 10, "Missing or unbounded graph preview");
			assert(buttons.every(button => neighbours.has(button.dataset.item)), "Preview includes another paper’s citations");
			assert(body.scrollWidth <= body.clientWidth + 1, "Graph preview overflows the pane");
			for (const [side, papers] of [["references", cites], ["citing", citedBy]]) {
				const visible = body.querySelectorAll(".cg-mini-node." + side).length;
				const more = body.querySelector(".cg-mini-more." + side);
				assert(visible === Math.min(5, papers.length), "Incorrect sample on " + side);
				assert(papers.length > visible ? more?.textContent.replace(/\D/g, "") === String(papers.length - visible) : !more,
					"Incorrect hidden count on " + side);
			}
			checkPreview(body);
			return { body, buttons, neighbours };
		};
		await dev.step("follow citation in the current tab", async () => {
			dev.mouse(local(pdf));
			await dev.until(() => entry.selected[0] === String(pdf.id), 5000, "paper in existing graph");
			assert(win.Zotero_Tabs.selectedID === id, "Original tab lost");

			// A neighbour in the collection stays in the same graph. Expanding
			// includes all local neighbours, even the library-only import above.
			await previewFor(String(pdf.id));
			select(source);
			const first = await previewFor(String(source.id));
			const target = first.buttons.find(button => entry.itemIDs.has(button.dataset.item));
			assert(target, "Expected a clickable neighbour from this collection");
			dev.mouse(target.querySelector(".icon-item-type"));
			await previewFor(target.dataset.item);
			assert(win.Zotero_Tabs.selectedID === id, "Preview left the collection tab");
			select(source);
			const preview = await previewFor(String(source.id));
			const resized = preview.body.querySelector(".cg-mini").cloneNode(true);
			preview.body.append(resized);
			try {
				for (const [width, fontSize] of [[260, 16], [480, 12]]) {
					resized.style.cssText = `position:absolute; visibility:hidden; width:${width}px; font-size:${fontSize}px`;
					checkPreview(resized);
				}
			}
			finally {
				resized.remove();
			}
			const expected = new Set([String(source.id), ...preview.neighbours]);
			assert([...expected].some(itemID => !entry.itemIDs.has(itemID)), "Expected a citation outside the collection");
			await dev.shot("citation-preview");
			const open = preview.body.querySelector(".cg-mini-open");
			assert(open?.getBoundingClientRect().width, "Missing full graph button");
			dev.mouse(preview.body.querySelector(".cg-mini-more") || open);
			const expanded = await dev.until(() => {
				const frame = dev.tab();
				if (!frame || frame.id === id || frame.id !== win.Zotero_Tabs.selectedID) return false;
				const app = frame.page.CitationGraphPage?.app;
				return app?.state?.view === "graph" && app.selected.has(String(source.id)) &&
					frame.doc.querySelector("svg.graph .node.selected") && frame;
			}, 10000, "expanded graph focused on the same paper");
			const scope = plugin._tabs.get(expanded.id).scope;
			assert(scope.type === "items" && scope.itemIDs.length === expected.size &&
				[...expected].every(itemID => scope.itemIDs.includes(Number(itemID))), "Expanded graph lost or duplicated papers");
			win.Zotero_Tabs.close(expanded.id);
			win.Zotero_Tabs.select(id);
		});
		await dev.step("keep the active collection tab", async () => {
			const folder = Zotero.Collections.get(source.getCollections()[0]);
			await dev.selectCollection(folder);
			await dev.selectItem(source);
			const libraryID = win.Zotero_Tabs.selectedID;
			const row = await dev.until(() => {
				const section = [...plugin._sections.keys()].find(body =>
					body.isConnected && body.classList.contains("citation-graph-section") && !plugin.tabOf(body) && body._cgItemID === source.id);
				return section?.querySelector('.row[data-item="' + pdf.id + '"] .box');
			}, 8000, "Citations in library");
			await choose(row, ["Open in New Tab"], true);
			const readerID = await dev.until(() => win.Zotero_Tabs.selectedID !== libraryID && win.Zotero_Tabs.selectedID);
			await checkAndCloseReader(dev, readerID, pdf.getAttachments()[0]);
			win.Zotero_Tabs.select(libraryID);
			await dev.until(() => win.Zotero_Tabs.selectedID === libraryID && !Zotero.Reader.getByTabID(readerID),
				4500, "reader closed and original library selected");
			assert(win.ZoteroPane.getSelectedItems(true).includes(source.id), "Library selection changed");
			dev.mouse(row);
			await dev.until(() => win.ZoteroPane.getSelectedItems(true).includes(pdf.id), 6000, "neighbour in the library");
			assert(win.Zotero_Tabs.selectedID === libraryID, "Switched library tabs");
			const pane = win.ZoteroPane;
			const active = pane.getCollectionTreeRows?.()[0]?.ref || pane.getSelectedCollection();
			assert(active.id === folder.id, "Changed collection");
		});
		// Keep the native count and, where supported, the batch editor.
		// A previously selected paper may still have its hidden details mounted.
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const table = view.itemsView;
		const pane = view.itemPane || view.getElement?.("zotero-item-pane") || win.document.getElementById("zotero-item-pane");
		const visible = node => {
			const bounds = node?.getBoundingClientRect();
			return bounds?.width && bounds.height && win.getComputedStyle(node).visibility === "visible";
		};
		const checkNativeCount = async selected => {
			// Zotero 8 and 9 count the rows of the list. Later versions count its objects.
			const count = selected || (table.objectRowCount ?? table.rowCount);
			await dev.until(() => {
				if (table.getSelectedItems(true).length !== selected) return false;
				const message = selected && pane.mode === "batch-edit-prompt"
					? pane.querySelector("#batch-edit-prompt-message")
					: pane.querySelector("#zotero-item-pane-message-box > description");
				if (!visible(message) || !message.textContent.trim()) return false;
				const args = message.getAttribute("data-l10n-args");
				return !args || JSON.parse(args).count === count;
			}, 6000, "native item count for " + selected + " selected");
			// Wait past the old delayed preview render before checking for stale UI.
			await dev.wait(350);
			assert(!pane.querySelector(".cg-collection-preview"), "Unexpected collection preview");
			assert(![...pane.querySelectorAll(".cg-mini")].some(visible), "Paper graph visible without a single selection");
		};
		await dev.step("native counts without a paper preview", async () => {
			table.selection.clearSelection();
			await checkNativeCount(0);
			await dev.shot("citation-no-selection");
			await table.selectItems([source.id, pdf.id]);
			await checkNativeCount(2);
			await dev.shot("citation-multiple-selection");
		});
		await dev.step("restore the selected paper graph", async () => {
			await table.selectItem(source.id);
			const details = await dev.until(() => {
				const current = pane.querySelector("item-details");
				return current?.item?.id === source.id && visible(current) && current;
			}, 6000, "single paper in the library sidebar");
			await details.scrollToPane(plugin._previewPaneID, "instant");
			const section = await dev.until(() => {
				const preview = details.querySelector(".citation-graph-preview");
				const focus = preview?.querySelector(".cg-mini-node.focus");
				return preview?._cgItemID === source.id && focus?.dataset.item === String(source.id) && visible(focus) && preview;
			}, 8000, "selected paper citation graph");
			checkPreview(section);
			await dev.shot("citation-selected-paper");
		});
	}
	finally {
		resolver.getJSON = original;
		if (requests) dev.fail("offline", requests + " unexpected requests");
		else dev.ok("offline");
	}
}
