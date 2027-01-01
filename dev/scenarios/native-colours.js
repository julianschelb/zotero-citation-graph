/* Compare the colours of the graph page with Zotero's own in a
 * disposable profile, beside the item list and in full tabs, and change the theme under
 * the open pages. Run it once with CG_TEST_THEME=light and once with CG_TEST_THEME=dark. */
/* global Services */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 8000, label);
	const dark = win.matchMedia("(prefers-color-scheme: dark)");
	// Elements of the window and of a page alike. A page's element has no ownerGlobal in Zotero 11.
	const computed = (element, property) => element.ownerDocument.defaultView.getComputedStyle(element)[property];
	// What an expression such as var(--fill-primary) computes to in a document.
	const resolve = (doc, expression) => {
		const probe = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
		probe.style.cssText = "display:none;background-color:" + expression;
		doc.documentElement.appendChild(probe);
		const colour = computed(probe, "backgroundColor");
		probe.remove();
		return colour;
	};
	// Zotero's fields can change colour with a transition, and the host reads them once more after it.
	const settle = () => dev.wait(800);

	// The launcher applies CG_TEST_THEME with these two preferences: 0 is dark, 1 is light.
	const themePrefs = ["browser.theme.toolbar-theme", "layout.css.prefers-color-scheme.content-override"];
	const setTheme = async (toDark) => {
		for (const name of themePrefs) Services.prefs.setIntPref(name, toDark ? 0 : 1);
		await wait(() => dark.matches === toDark, "Zotero in the " + (toDark ? "dark" : "light") + " theme");
	};

	const { view, panel, frame, library } = await dev.openLibraryPane(collection, paper);
	const tree = panel.tree;
	const libraryTab = win.Zotero_Tabs.selectedID;
	// A library tab of Zotero 11 finds its own elements. Some belong to the window in every version.
	const find = id => (view !== win.ZoteroPane && view.getElement?.(id)) || win.document.getElementById(id);
	const embedded = () => dev.frame(panel.entry.iframe);
	const appOf = page => page.page?.CitationGraphPage?.app;
	const fullTab = (id, label) => wait(() => {
		const page = dev.frame(plugin._tabs.get(id).iframe, id);
		return win.Zotero_Tabs.selectedID === id && appOf(page)?.view && !plugin._tabs.get(id).suspended && page;
	}, label);

	// Zotero 8 and 9 draw no rule under the header of the list. Their divider colour is read by its name.
	const nativeDivider = () => {
		const header = tree.querySelector(".virtualized-table-header");
		const style = header && win.getComputedStyle(header);
		const ruled = style && parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle !== "none";
		return ruled ? style.borderBottomColor : resolve(win.document, "var(--color-panedivider)");
	};
	// Zotero's own elements beside the page, read again after every theme change.
	const zotero = () => ({
		list: computed(tree, "backgroundColor"),
		divider: nativeDivider(),
		sidepane: computed(find("zotero-collections-pane"), "backgroundColor"),
		toolbar: resolve(win.document, "var(--material-toolbar)"),
		text: resolve(win.document, "var(--fill-primary)"),
		searchField: find("zotero-tb-search-textbox")
	});

	// The stylesheet's own copies, for a page that has not heard from Zotero yet.
	const copies = (page) => {
		const style = page.doc.documentElement.style;
		const names = [...page.page.CGPageTools.NATIVE_COLOURS];
		const sent = names.map(name => style.getPropertyValue(name));
		for (const name of names) style.removeProperty(name);
		const values = names.map(name => resolve(page.doc, `var(${name})`));
		names.forEach((name, index) => sent[index] && style.setProperty(name, sent[index]));
		return Object.fromEntries(names.map((name, index) => [name, values[index]]));
	};

	// Every listed colour is set on the page as Zotero has it, and the surfaces that
	// border on Zotero's own panes compute to the same colours as those panes.
	const compare = (page, where) => {
		const doc = page.doc;
		const native = plugin.nativeColours.read(win);
		const expected = zotero();
		const names = [...page.page.CGPageTools.NATIVE_COLOURS];
		check(native.scheme === (dark.matches ? "dark" : "light") && names.length === 13, "Unexpected colour list");
		const drift = {};
		const stylesheet = copies(page);
		const sent = names.filter(name => name in native.colours);
		check(sent.length >= 10, where + ": Zotero resolved only " + sent.join(", "));
		// The search field of Windows is transparent in some states of the window and
		// coloured in others. What the page holds is then what Zotero showed when it last
		// sent its colours, which a later reading here need not repeat.
		const stateful = ["--color-search-background", "--color-search-border"];
		const matched = new Set();
		for (const name of names) {
			const value = doc.documentElement.style.getPropertyValue(name);
			if (stateful.includes(name) && value !== (native.colours[name] || "")) {
				check(!value || /^rgba?\([\d., ]+\)$/.test(value), where + ": " + name + " is not a plain colour: " + value);
				continue;
			}
			matched.add(name);
			// A colour that this platform leaves transparent is not sent. The page keeps its own copy.
			if (!sent.includes(name)) {
				check(!value, where + ": " + name + " is set without a value from Zotero");
				continue;
			}
			check(/^rgba?\([\d., ]+\)$/.test(value), where + ": " + name + " is not a plain colour: " + value);
			check(value === native.colours[name], where + ": " + name + " is " + value + ", Zotero has " + native.colours[name]);
			if (stylesheet[name] !== value) drift[name] = [stylesheet[name], value];
		}
		const same = (actual, wanted, what) => check(actual === wanted, where + ": " + what + " is " + actual + ", Zotero has " + wanted);
		const part = selector => doc.querySelector(selector);
		same(computed(doc.body, "backgroundColor"), expected.list, "page background");
		same(computed(part("#stage"), "backgroundColor"), expected.list, "view background");
		same(computed(doc.body, "color"), expected.text, "text");
		same(computed(part("#toolbar"), "backgroundColor"), expected.toolbar, "toolbar");
		same(computed(part("#toolbar"), "borderBottomColor"), expected.divider, "toolbar divider");
		same(computed(part("#statusbar"), "borderTopColor"), expected.divider, "status bar divider");
		const image = computed(part("#stage"), "backgroundImage");
		check(image === "none", where + ": unexpected background image " + image);
		if (!part("#sidebar").hidden) {
			same(computed(part("#sidebar"), "backgroundColor"), expected.sidepane, "sidebar");
			same(computed(part("#sidebar"), "borderInlineEndColor"), expected.divider, "sidebar divider");
			const field = expected.searchField;
			if (field && sent.includes("--color-search-background") && matched.has("--color-search-background")) {
				same(computed(part("#search"), "backgroundColor"), computed(field, "backgroundColor"), "search field");
			}
			if (field && sent.includes("--color-search-border") && matched.has("--color-search-border") && computed(field, "borderTopStyle") !== "none") {
				same(computed(part("#search"), "borderTopColor"), computed(field, "borderTopColor"), "search field border");
			}
		}
		return { scheme: native.scheme, colours: native.colours, differsFromStylesheet: drift };
	};

	// What must be the same object or value after a theme change.
	const remember = (page) => {
		const app = appOf(page);
		const camera = app.view.viewport.t;
		page.page.cgThemeMark = 1;
		return {
			page, app, doc: page.doc, view: app.view, sequence: app.lastSequence,
			camera: [camera.x, camera.y, camera.k].join(), selected: [...app.selected].join(),
			background: computed(page.doc.body, "backgroundColor")
		};
	};
	const unchanged = (before, where) => {
		const { page } = before;
		const app = appOf(page);
		check(page.doc === before.doc && page.page.cgThemeMark === 1, where + ": the page was reloaded");
		check(app === before.app && app.view === before.view && app.lastSequence === before.sequence, where + ": the view was rebuilt");
		const camera = app.view.viewport.t;
		check([camera.x, camera.y, camera.k].join() === before.camera, where + ": the viewport moved");
		check([...app.selected].join() === before.selected, where + ": the selection changed");
		check(computed(page.doc.body, "backgroundColor") !== before.background, where + ": the background did not change");
	};
	const repainted = (page, to) => wait(() =>
		page.doc.documentElement.style.getPropertyValue("--color-background") === plugin.nativeColours.read(win).colours["--color-background"]
		&& page.win.matchMedia("(prefers-color-scheme: dark)").matches === to, "new colours in the page");

	try {
		const startDark = dark.matches;
		const report = {};
		await settle();
		report[startDark ? "dark" : "light"] = compare(frame, "embedded Graph");
		dev.ok("embedded page has Zotero's colours", { ...report });

		const embeddedViews = async (suffix, inspect) => {
			for (const name of ["graph", "timeline"]) {
				await dev.click(frame, '.views [data-view="' + name + '"]');
				await settle();
				inspect?.(frame, "embedded " + name + " " + suffix);
				await dev.shot("embedded-" + name + "-" + suffix, { scale: 1 });
			}
		};
		for (const layout of ["beside", "below"]) {
			panel.layout.setLayout(layout);
			await embeddedViews(layout, compare);
		}
		// Without the PDF the pane is wide enough for its full toolbar.
		const reader = library.reader;
		library.close();
		await wait(() => !reader.root.isConnected, "closing the PDF");
		await embeddedViews("wide");
		check(appOf(embedded()) === appOf(frame), "Changing layouts replaced the embedded page");
		dev.ok("embedded views beside and below the list");

		await dev.click(frame, '.views [data-view="graph"]');
		await view.itemsView.selectItem(paper.id);
		await wait(() => appOf(frame).selected.has(String(paper.id)), "paper selected beside the list");
		await panel.openTab();
		const tab = await wait(() => {
			const full = dev.tab();
			return win.Zotero_Tabs.selectedID === full?.id && appOf(full)?.view && !plugin._tabs.get(full.id).suspended && full;
		}, "graph in a full tab");
		const full = appOf(tab);
		await settle();
		compare(tab, "full-tab Graph");
		// The item pane beside the page draws the same divider.
		const sidenav = plugin._tabs.get(tab.id).sidenav;
		check(computed(tab.doc.querySelector("#sidebar"), "borderInlineEndColor") === computed(sidenav, "borderInlineStartColor"),
			"Sidebar divider differs from the item pane beside it");
		dev.ok("full tab has Zotero's colours");

		for (const name of ["graph", "timeline"]) {
			dev.call(tab, "command", "view", name);
			await wait(() => full.state.view === name && full.view, name + " in the full tab");
			await settle();
			compare(tab, "full-tab " + name);
			await dev.shot("tab-" + name, { scale: 1 });
		}
		// Without a selection every line is drawn at rest, which is what the contrast test measures.
		dev.call(tab, "select", []);
		for (const name of ["timeline", "graph"]) {
			dev.call(tab, "command", "view", name);
			await settle();
			await dev.shot("tab-" + name + "-resting", { scale: 1 });
		}
		await dev.type(tab, "#search", "tag");
		await dev.shot("tab-search", { scale: 1 });
		await dev.type(tab, "#search", "");
		dev.call(tab, "select", [String(paper.id)]);
		dev.ok("full-tab views");

		// Change the theme under the open tab. Zoom first, so that a reset would show.
		full.view.zoom(1.25);
		await settle();
		await settle();
		let before = remember(tab);
		check(before.selected === String(paper.id), "The full tab lost the selection of the library: " + before.selected);
		await setTheme(!startDark);
		await repainted(tab, !startDark);
		unchanged(before, "full tab");
		report[startDark ? "light" : "dark"] = compare(tab, "full tab after the change");
		await settle();
		await dev.shot("switched-tab-graph", { scale: 1 });
		dev.ok("theme change repaints the full tab in place", { ...report });

		win.Zotero_Tabs.select(libraryTab);
		const beside = await wait(() => {
			const page = embedded();
			return appOf(page)?.view && !panel.entry.suspended && page;
		}, "library pane after the full tab");
		await repainted(beside, !startDark);
		await settle();
		compare(beside, "embedded graph after theme change");
		before = remember(beside);
		await setTheme(startDark);
		await repainted(beside, startDark);
		await settle();
		unchanged(before, "embedded graph");
		compare(beside, "embedded " + appOf(beside).state.view + " after changing back");
		dev.ok("theme change repaints the embedded page in place");

		win.Zotero_Tabs.select(tab.id);
		const again = await fullTab(tab.id, "full tab after the library");
		await repainted(again, startDark);
		await settle();
		compare(again, "full tab after changing back");
		dev.ok("a hidden tab follows the theme");
	}
	catch (error) {
		await dev.shot("failure", { scale: 1 });
		throw Error(error.message + " " + error.stack);
	}
}
