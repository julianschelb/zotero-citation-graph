/* L04-L07. Real collection memberships in a disposable, offline Zotero library. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { items, collection } = await dev.seed();
	const { libraryID } = collection;
	const addBranch = async (parent, name) => {
		const branch = new Zotero.Collection();
		branch.libraryID = libraryID;
		branch.name = name;
		if (parent) branch.parentID = parent.id;
		await branch.save();
		return branch;
	};
	const addBook = async (title, memberships = []) => {
		const book = new Zotero.Item("book");
		book.libraryID = libraryID;
		book.setField("title", title);
		book.setCollections(memberships.map(branch => branch.id));
		await book.save();
		return book;
	};
	const source = items.find(it => it.getField("title").startsWith("GECToR"));
	const target = items.find(it => it.getField("title").startsWith("Encode, Tag, Realize"));
	const branches = [];
	let root, stem, shared, direct;
	await Zotero.DB.executeTransaction(async () => {
		root = await addBranch(null, "Unfiled");
		for (let i = 0; i < 1000; i++) {
			const branch = await addBranch(root, i === 1 ? root.name : "Shelf " + (i + 1));
			branches.push(branch);
			if (i % 2 === 0) await addBook("Book " + i, [branch]);
		}
		direct = await addBook("Direct book", [root]);
		stem = await addBranch(branches[0], "Reading");
		let tip = stem;
		for (let depth = 3; depth <= 200; depth++) {
			tip = await addBranch(tip, "Level " + depth);
			if (depth === 10 || depth === 50) await addBook("Intermediate " + depth, [tip]);
		}
		shared = await addBook("Shared edition", [tip, ...branches.slice(1, 20)]);
		collection.parentID = tip.id;
		await collection.save();
	});
	const count = items.length + 504;
	const id = await plugin.openGraph({ type: "collection", id: root.id });
	const tab = await dev.until(() => dev.tab()?.id === id && dev.tab().page?.CitationGraphPage?.app?.view && dev.tab(), 30000, "nested graph");
	const app = tab.page.CitationGraphPage.app;
	if (app.nodes.length !== count) throw Error("Wrong nested scope size");
	tab.doc.getElementById("tb-overview").click();
	await dev.until(() => tab.doc.querySelector("#scope-group .scope-bar"), 30000, "nested overview");
	const picker = app.picker;
	if (picker.find.hidden || picker.groups.length !== 501) throw Error("Missing branches");
	await dev.type(tab, "#scope-find", "Shelf 999");
	const visible = tab.doc.querySelectorAll("#scope-group .scope-bar");
	if (visible.length !== 1 || visible[0].dataset.value !== String(branches[998].id)) throw Error("Collection filter");
	visible[0].click();
	await dev.until(() => !picker.busy && picker.matchIDs.length === 1);
	picker.detail.click();
	await dev.until(() => app.nodes.length === count, 30000, "nested graph");
	const node = item => app.byID.get(String(item.id));
	const exact = () => {
		if (app.nodes.length !== count || new Set(app.nodes.map(n => n.id)).size !== count) throw Error("Duplicate or missing book");
	};
	await dev.step("deep and broad tree", async () => {
		exact();
		if (node(source).group !== branches[0].name || node(shared).group !== branches[0].name) throw Error("Wrong top branch");
		const destinations = await tab.iframe._cgHost.navigation(String(shared.id));
		if (new Set(destinations.collections.map(c => c.id)).size !== 20) throw Error("Lost memberships");
		return { count, depth: 200, siblings: branches.length, memberships: destinations.collections.length };
	});
	dev.call(tab, "select", [String(source.id)]);
	await dev.step("rename and move a branch while selected", async () => {
		stem.name = "Reading 研究";
		stem.parentID = branches[1].id;
		await stem.saveTx();
		await dev.until(() => node(source)?.group === branches[1].name, 15000, "updated grouping");
		exact();
		if (node(direct).group === node(source).group) throw Error("Direct item merged with identically named branch");
		if (!app.selected.has(String(source.id))) throw Error("Lost selection while moving a branch");
		const destinations = await tab.iframe._cgHost.navigation(String(source.id));
		if (!destinations.collections.some(c => c.title.includes(stem.name))) throw Error("Stale path");
	});
	await dev.step("follow citations during imports", async () => {
		const graph = await plugin.openGraph(plugin.scopeForItems([source, target]));
		const small = await dev.until(() => dev.tab()?.id === graph && dev.tab().page?.CitationGraphPage?.app?.nodes?.length === 2 && dev.tab());
		const page = small.page.CitationGraphPage.app;
		dev.call(small, "select", [String(source.id)]);
		for (let batch = 0; batch < 5; batch++) {
			const writing = Zotero.DB.executeTransaction(async () => {
				for (let i = 0; i < 200; i++) await addBook("Import " + batch + " / " + i);
			});
			await page.navigatePaper(String(source.id), "paper", String(target.id));
			await writing;
			if (!page.selected.has(String(target.id))) throw Error("Wrong reference during import " + batch);
			await dev.click(small, "#paper-back");
			if (!page.selected.has(String(source.id))) throw Error("Wrong return during import " + batch);
		}
		await dev.wait(1250);
		exact();
		if (page.nodes.length !== 2 || !page.selected.has(String(source.id))) throw Error("Import changed selection scope");
		win.Zotero_Tabs.close(graph);
		return { imports: 1000, roundTrips: 5 };
	});
	win.Zotero_Tabs.close(id);
}
