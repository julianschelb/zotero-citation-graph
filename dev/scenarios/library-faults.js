/* One large collection, an archive without DOIs, damaged files and a real
 * group. All records and linked PDFs stay inside the disposable profile. */
/* global Zotero, IOUtils, PathUtils */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const panel = plugin._libraryPanes.get(view);
	const library = plugin._libraryReaders.get(view);
	const tabs = win.Zotero_Tabs;
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 15000, label);
	const senior = (id, goal, run) => dev.use(id, "Senior researcher", goal, run);
	const scholar = (id, goal, run) => dev.use(id, "Humanities scholar", goal, run);
	const librarian = (id, goal, run) => dev.use(id, "Group librarian", goal, run);

	async function openGraph(collection, count) {
		const id = await plugin.openGraph({ type: "collection", id: collection.id }, { win });
		const entry = plugin._tabs.get(id);
		const frame = dev.frame(entry.iframe, id);
		const app = await wait(() => {
			const page = frame.page?.CitationGraphPage?.app;
			return page?.view && page.nodes.length === count && page;
		}, "collection graph of " + count + " papers");
		return { entry, frame, app };
	}

	// Compare identities against the rows of the virtualised native list.
	async function scale() {
		const { collection, items } = await dev.seedSynthetic({ n: 1500, seed: 137 });
		const table = view.itemsView;
		let app;
		const settled = () => !app.view._layoutJob && app.view.density?.current?.points.length;
		await senior("L01", "Review a collection of 1,500 papers without picking a subset", async act => {
			await act("Select the parent collection with all twelve subcollections", async () => {
				await dev.selectCollection(collection);
				await wait(() => plugin.topLevel(table.getSortedItems()).length === items.length, "all collection rows");
			});
			await act("Open the graph and wait for the overview to settle", async () => {
				panel.open();
				const frame = dev.frame(panel.entry.iframe);
				app = await wait(() => frame.page?.CitationGraphPage?.app?.view && frame.page.CitationGraphPage.app, "large graph");
				// The initial PDF inventory writes even the missing-file records.
				// Let its metadata refresh reach the page before measuring row clicks.
				await wait(() => panel.entry.readOnOpenHandled && !plugin._pdfReads.size && !panel.refreshMetadata,
					"initial PDF inventory");
				await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
				await wait(() => app.lastSequence === panel.entry.session.sequence && settled(), "settled landmarks");
				const ids = new Set(app.nodes.map(node => node.id));
				check(ids.size === items.length && items.every(item => ids.has(String(item.id))), "The graph dropped papers");
				check(app.links.citation.length && !app.picker, "No citations or unexpected preselection");
			});
			const revision = app.lastSequence;
			for (const index of [749, 1499]) {
				await act("Find study " + (index + 1) + " in the list and highlight it in the graph", async () => {
					await table.selectItem(items[index].id);
					await wait(() => app.selected.has(String(items[index].id)), "highlighted study");
					check(app.lastSequence === revision, "Selecting a row rebuilt the collection");
				});
			}
		});
		await senior("L02", "Narrow a broad search and return to the whole collection", async act => {
			await act("Replace the first search before the graph finishes filtering", async () => {
				await table.setFilter("search", "Bayesian");
				await table.setFilter("search", "Music");
				const ids = new Set(plugin.topLevel(table.getSortedItems()).map(item => String(item.id)));
				check(ids.size && ids.size < items.length, "No native search results");
				await wait(() => app.nodes.length === ids.size && app.nodes.every(node => ids.has(node.id)), "latest search results only");
			});
			await act("Clear the search and restore all 1,500 papers", async () => {
				await table.setFilter("search", "");
				await wait(() => app.nodes.length === items.length && settled(), "full graph after filtering");
			});
		});
		panel.close();
	}

	async function makeCollection(name, libraryID = Zotero.Libraries.userLibraryID) {
		const collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = name;
		await collection.saveTx();
		return collection;
	}

	async function addBook(collection, title, author, year) {
		const book = new Zotero.Item("book");
		book.libraryID = collection.libraryID;
		book.setField("title", title);
		book.setCreators([{ creatorType: "author", lastName: author }]);
		if (year) book.setField("date", String(year));
		book.setCollections([collection.id]);
		await book.saveTx();
		return book;
	}

	async function archive() {
		const collection = await makeCollection("Archive / أرشيف");
		const arabic = await addBook(collection, "تاريخ الكتابة في المدن العربية", "الحسن", 1894);
		const japanese = await addBook(collection, "雪と氷の歴史", "田中");
		const longTitle = "Sources et archives " + "les lettres des voyageurs à Kyoto, ".repeat(18) + "volume trois";
		const long = await addBook(collection, longTitle, "Du Pré", 1904);
		let graph;
		const row = book => graph.frame.doc.querySelector('.paper[data-item="' + book.id + '"]');
		const filter = async (term, book) => {
			await dev.type(graph.frame, "#search", term);
			await wait(() => graph.app.matchCount === 1 && row(book), "one result for " + term);
			const button = row(book);
			check(button.title.includes(book.getField("title")), "The full title was lost");
			button.click();
			await wait(() => graph.entry.details.item?.id === book.id && graph.app.selected.has(String(book.id)), "selected book");
		};
		await scholar("L03", "Find books without identifiers in two scripts", async act => {
			await act("Open a small archive and browse without sending titles", async () => {
				graph = await openGraph(collection, 3);
				check(graph.app.settings.sources.readOnOpen, "Automatic reading is not enabled");
				check(graph.app.view.notice.hidden && graph.app.nodes.every(node => !node.doi), "Missing DOI prevented browsing");
			});
			await act("Find an Arabic title and open its metadata", () => filter("الكتابة", arabic));
			await act("Find an undated Japanese book", () => filter("氷の歴史", japanese));
		});
		await scholar("L04", "Identify a long catalogue entry in a narrow list", async act => {
			await act("Search for the end of the long title", () => filter("volume trois", long));
			await act("Read the complete title despite the shortened row", async () => {
				const primary = row(long).querySelector(".primary");
				const style = graph.frame.win.getComputedStyle(primary);
				check(primary.scrollWidth > primary.clientWidth && style.textOverflow === "ellipsis", "The long title is not elided");
				check(row(long).title.includes(longTitle) && graph.entry.details.item.id === long.id, "Incomplete tooltip or wrong metadata");
				await dev.shot("archive-title", { element: graph.entry.iframe, scale: 3 });
			});
		});
		await senior("L05", "Remove an obsolete item while reviewing its metadata", async act => {
			await act("Clear search and keep the obsolete edition selected", async () => {
				await dev.click(graph.frame, "#search-clear");
				if (!graph.app.selected.has(String(long.id))) row(long).click();
				await wait(() => graph.app.matchCount === 3 && graph.entry.details.item?.id === long.id, "obsolete book selected");
			});
			await act("Move the selected book to the trash", async () => {
				const id = String(long.id);
				await Zotero.Items.trashTx([long.id]);
				await wait(() => graph.app.nodes.length === 2 && !graph.app.byID.has(id) && !row(long), "the deleted paper disappears");
				check(!graph.app.selected.has(id) && !graph.entry.selected.map(String).includes(id), "The deleted paper stayed selected");
			});
			await act("Inspect a remaining book", async () => {
				row(arabic).click();
				await wait(() => graph.entry.details.item?.id === arabic.id, "another title after deletion");
			});
		});
		await senior("L06", "Remove the open collection without removing the books", async act => {
			await act("Trash the source collection and verify that its graph closes", async () => {
				collection.deleted = true;
				await collection.saveTx();
				await wait(() => !plugin._tabs.has(graph.frame.id) && !graph.entry.iframe.isConnected, "removed collection tab");
				check(!plugin.editors.edits(graph.entry), "A removed graph still owns the file");
				check(!arabic.deleted && !japanese.deleted, "Deleting the collection trashed its books");
			});
		});
	}

	async function files() {
		const collection = await makeCollection("Manuscripts");
		const lost = await addBook(collection, "Collected letters", "Vega", 1819);
		const damaged = await addBook(collection, "Collected journals", "Vega", 1821);
		const healthy = await addBook(collection, "Collected notes", "Vega", 1823);
		const source = PathUtils.join(plugin.pref("devPDFs", ""), "1.pdf");
		const path = item => PathUtils.join(dev.out, item.key + ".pdf");
		for (const item of [lost, damaged, healthy]) {
			await IOUtils.copy(source, path(item));
			await Zotero.Attachments.linkFromFile({ file: path(item), parentItemID: item.id });
		}
		await IOUtils.move(path(lost), path(lost) + ".away");
		await IOUtils.writeUTF8(path(damaged), "%PDF-1.4\ntruncated\n");
		const shows = item => library.reader?.displayed === item.id &&
			Number.isInteger(library.reader.native?._internalReader?._state.primaryViewStats?.pageIndex);
		await scholar("L07", "Recover a linked PDF that moved outside Zotero", async act => {
			await act("Open the PDF pane on the missing source", async () => {
				await dev.selectCollection(collection);
				await view.itemsView.selectItem(lost.id);
				await library.toggle();
				await wait(() => library.reader?.explained === lost.id && !library.reader.message.hidden, "missing linked file message");
				check(library.reader.message.textContent.includes("missing") && !library.reader.displayed, "Unclear missing file message");
				await dev.shot("missing-linked-pdf", { element: library.reader.root, scale: 3 });
			});
			await act("Select another paper with a readable file", async () => {
				await view.itemsView.selectItem(healthy.id);
				await wait(() => shows(healthy), "readable paper after missing file");
			});
			await act("Put the file back and return to the original paper", async () => {
				await IOUtils.move(path(lost) + ".away", path(lost));
				await view.itemsView.selectItem(lost.id);
				await wait(() => shows(lost) && library.reader.message.hidden, "restored PDF without reopening the pane");
			});
		});
		await library.toggle();

		const tab = await dev.openCanvas([damaged, healthy], "Manuscript evidence");
		const card = item => tab.doc.querySelector('.scratch-paper[data-item="' + item.id + '"]');
		const add = item => tab.app.view.canvas.addPaper(tab.app.byID.get(String(item.id)));
		const displayed = item => !!card(item)?.querySelector("canvas")?.width;
		await scholar("L08", "Keep arranging the board when a file is unreadable", async act => {
			await act("Add the damaged file to a board and inspect its fallback", async () => {
				add(damaged);
				await wait(() => card(damaged)?.querySelector(".scratch-body")?.textContent.includes("unavailable"), "damaged PDF explanation");
				check(card(damaged).textContent.includes(damaged.getField("title")) && !displayed(damaged), "Damaged file has no title");
				check(card(damaged).querySelector(".scratch-pages input").disabled, "Page controls active on an unreadable document");
			});
			await act("Add an intact document alongside it", async () => {
				add(healthy);
				await wait(() => displayed(healthy), "next document despite broken file");
				await dev.shot("damaged-source", { element: tab.iframe, scale: 3 });
			});
			await act("Replace the damaged file and refresh the board", async () => {
				await IOUtils.copy(source, path(damaged), { noOverwrite: false });
				await tab.app.refresh();
				await wait(() => displayed(damaged) && displayed(healthy), "both documents after replacement");
				check(tab.app.view.canvas.cards.length === 2, "Repair duplicated a card");
			});
		});
		tabs.close(tab.id);
	}

	// Let the native popup finish painting, then capture its full bounds at
	// three times the size. Save the command states independently of pixels.
	async function captureMenu(menu) {
		await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
		const rect = menu.getBoundingClientRect();
		dev.report.collectionMenu = {
			commands: [...menu.querySelectorAll("menuitem")].map(item => ({
				label: item.getAttribute("label"), disabled: item.getAttribute("disabled") === "true"
			})),
			width: rect.width, height: rect.height, x: rect.x, y: rect.y
		};
		// Native popup widgets are outside the window snapshot. Capture Gecko's
		// live image of the XUL menu on its system background, without rebuilding it.
		if (!rect.width || !rect.height) return;
		const mirror = win.document.createElementNS("http://www.w3.org/1999/xhtml", "div");
		const previous = menu.id;
		try {
			menu.id = "audit-topic-menu";
			Object.assign(mirror.style, {
				position: "fixed", left: "10px", top: "10px", zIndex: "2147483647",
				width: rect.width + "px", height: rect.height + "px", pointerEvents: "none",
				backgroundColor: "Menu", backgroundImage: "-moz-element(#audit-topic-menu)",
				colorScheme: win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
			});
			win.document.documentElement.append(mirror);
			await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
			await dev.shot("collection-menu", { element: mirror, scale: 3 });
		}
		finally {
			mirror.remove();
			if (previous) menu.id = previous;
			else menu.removeAttribute("id");
		}
	}

	async function readOnly() {
		// Seed a group as an editor, then remove edit access in Zotero's own
		// registry before opening it. Membership and selection stay real.
		const group = new Zotero.Group({
			groupID: 690014, name: "Library reading room", description: "", version: 1,
			editable: true, filesEditable: true
		});
		await group.saveTx();
		const collection = await makeCollection("Rare books", group.libraryID);
		const first = await addBook(collection, "Furniture in Paris", "Roux", 1890);
		const second = await addBook(collection, "Furniture in London", "Roux", 1892);
		group.editable = group.filesEditable = false;
		await group.saveTx();
		let graph;
		const status = () => graph.frame.doc.getElementById("status-msg");
		await librarian("L09", "Identify a read-only group before making edits", async act => {
			await act("Open the reading room collection and select a book", async () => {
				check(!Zotero.Libraries.get(group.libraryID).editable && !first.isEditable(), "Group fixture stayed editable");
				graph = await openGraph(collection, 2);
				check(graph.app.view.notice.hidden, "A lookup prompt blocked the read-only collection");
				await dev.call(graph.frame, "select", [String(first.id)]);
				await wait(() => graph.entry.details.item?.id === first.id && status().textContent.includes("Read-only"), "read-only book");
				check(!graph.entry.details.editable && graph.app.nodes.every(book => !book.editable), "A group book became editable");
			});
			await act("Select both editions and check the permission reminder", async () => {
				await dev.call(graph.frame, "select", [String(first.id), String(second.id)]);
				await wait(() => graph.app.selected.size === 2 && status().textContent.includes("Read-only"), "read-only pair");
				await dev.inspectLabels(graph.entry.iframe);
				await dev.shot("local-link", { element: graph.entry.iframe, scale: 3 });
				const link = status().querySelector("#link-pair");
				check(link && /view|local/i.test(link.title) && /view|local/i.test(link.textContent), "Link Papers looks like a group edit");
			});
			await act("Link the two editions in this view and remove the link", async () => {
				const unchanged = () => !first.relatedItems.length && !second.relatedItems.length;
				await dev.click(graph.frame, "#link-pair");
				await wait(() => graph.app.state.desk.links.length === 1 && status().querySelector("#unlink-pair"), "view link");
				check(unchanged() && !first.isEditable(), "A view link changed library items");
				await dev.click(graph.frame, "#unlink-pair");
				await wait(() => !graph.app.state.desk.links.length && status().querySelector("#link-pair"), "link removed");
				check(unchanged(), "Removing a view link changed the group");
			});
		});
		await librarian("L10", "Inspect a cluster without trying to write to the group", async act => {
			await act("Check the collection command in the topic menu", async () => {
				await dev.call(graph.frame, "command", "colour", "topic");
				const topic = await wait(() => graph.frame.doc.querySelector(".group[data-group]"), "topic row");
				let menu, disabled;
				const inspect = event => {
					const command = event.target.querySelector('menuitem[label="New Subcollection from These Items"]');
					if (!command) return;
					menu = event.target;
					disabled = command.getAttribute("disabled") === "true";
				};
				win.document.addEventListener("popupshown", inspect, true);
				try {
					dev.mouse(topic, "contextmenu", { button: 2 });
					await wait(() => menu, "topic's native menu");
					await captureMenu(menu);
					check(disabled, "A read-only group offers to create a subcollection");
				}
				finally {
					win.document.removeEventListener("popupshown", inspect, true);
					if (menu?.isConnected) menu.hidePopup();
				}
			});
			await act("Confirm that stale requests cannot change the collection", async () => {
				let refused = false;
				try {
					await graph.frame.iframe._cgHost.makeCollection("Private notes", [String(first.id)]);
				}
				catch (error) {
					refused = /read-only/i.test(error.message);
				}
				check(refused && !collection.getChildCollections().length, "The group accepted a write");
				check(graph.app.nodes.length === 2 && !graph.app.failedSave, "The group stopped being readable");
			});
		});
		tabs.close(graph.frame.id);
	}

	try {
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.resize(1550, 920);
		await scale();
		await archive();
		await files();
		await readOnly();
	}
	finally {
		Zotero.Prefs.clear("recursiveCollections");
	}
}
