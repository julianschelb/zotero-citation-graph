/* What a citation lookup shows while it runs and when it ends. With a graph in
 * front it reports in the status bar of that page: one line, its sentences on
 * request, and never a dialog. Without one it uses Zotero's small progress
 * window, which stays small whatever there is to say. No request leaves the computer. */
/* global Zotero, IOUtils, PathUtils, Services, atob */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ limit: 12, cache: false });
	const resolver = plugin.resolver();
	const original = { getJSON: resolver.getJSON, resolveItems: resolver.resolveItems, sleep: resolver.sleep };
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const windows = part => {
		const found = [];
		for (const other of Services.wm.getEnumerator(null)) {
			if (other.location?.href?.includes(part)) found.push(other);
		}
		return found;
	};
	const popups = () => windows("progressWindow"), dialogs = () => windows("commonDialog");
	// A picture of another window of Zotero, such as its progress window.
	const shoot = async (name, target, scale = 3) => {
		const canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		canvas.width = Math.round(target.innerWidth * scale);
		canvas.height = Math.round(target.innerHeight * scale);
		const bitmap = await target.browsingContext.currentWindowGlobal.drawSnapshot(null, scale, "rgb(128,128,128)");
		canvas.getContext("2d").drawImage(bitmap, 0, 0);
		const bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
		const data = new Uint8Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i);
		await IOUtils.write(PathUtils.join(dev.out, name + ".png"), data);
	};
	// What the catalogues answer: nothing yet, an unknown paper, too many requests, or an error of the lookup itself.
	let open = null;
	const hold = () => new Promise(resolve => { open = resolve; });
	// A catalogue that knows none of the papers answers every question with an empty list.
	const nothing = (url, options) => {
		if (!/semanticscholar/.test(url)) return { results: [] };
		return options?.method === "POST" ? JSON.parse(options.body).ids.map(() => null) : { data: [] };
	};
	const answers = {
		unknown: async (url, options) => nothing(url, options),
		limited: async () => { throw Object.assign(new Error("HTTP 429 for https://api.openalex.org/works"), { status: 429 }); }
	};
	const broken = "Could not write the citation cache to /Users/reader/Zotero/citation-graph/cache.json: the disk is full (NS_ERROR_FILE_NO_DEVICE_SPACE)";
	try {
		await dev.resize(1500, 900);
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.selectCollection(collection);
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const panel = plugin._libraryPanes.get(view);
		panel.open();
		const frame = () => dev.frame(panel.entry.iframe);
		const app = () => frame().page?.CitationGraphPage?.app;
		const doc = () => frame().doc;
		await dev.until(() => app()?.view && app().nodes?.length === items.length && panel.entry.activeView, 15000, "graph in the pane");
		const bar = () => doc().getElementById("statusbar"), note = () => doc().getElementById("status-note");
		const text = () => note().hidden ? "" : note().querySelector(".note-text").textContent;
		const tone = () => note().hidden ? "" : note().dataset.tone;
		const sheet = () => doc().getElementById("note-details");
		const sentences = () => [...sheet().querySelectorAll("p")].map(line => line.textContent.trim());
		const noted = (label, wanted, tones) => dev.until(() => tone() === tones
			&& (tones === "warning" ? text() === wanted : text().includes(wanted)), 10000, label)
			.catch(error => { throw Error(error.message + ": the note says “" + text() + "” (" + tone() + ")"); });
		// The note is one line inside the status bar, and nothing opens beside the page.
		const quiet = where => {
			const outer = bar().getBoundingClientRect(), inner = note().getBoundingClientRect();
			const line = note().querySelector(".note-text").getBoundingClientRect();
			check(inner.left >= outer.left && inner.right <= outer.right + 1 && inner.top >= outer.top && inner.bottom <= outer.bottom + 1,
				where + ": the note leaves the status bar");
			check(line.height <= 22 && outer.height <= 60, where + ": the note takes " + Math.round(line.height) + " px in a bar of " + Math.round(outer.height));
			check(doc().getElementById("zoom-fit").getBoundingClientRect().right <= outer.right + 1, where + ": the note pushes the zoom controls out");
			check(!popups().length, where + ": Zotero's progress window opened beside a graph that reports");
			check(!dialogs().length, where + ": a dialog opened");
		};
		// The sentences open above the bar, inside the page, a few lines high.
		const unfolded = where => {
			const page = doc().documentElement.getBoundingClientRect(), box = sheet().getBoundingClientRect();
			check(!sheet().hidden && box.width > 120, where + ": no sentences");
			check(box.left >= 0 && box.right <= page.width && box.width <= 420 && box.height <= 160, where + ": the sentences take " + Math.round(box.width) + " × " + Math.round(box.height));
			check(box.bottom <= bar().getBoundingClientRect().top, where + ": the sentences cover the status bar");
		};
		const details = () => {
			doc().getElementById("note-more").click();
			return sentences();
		};

		// ------------------------------------------------------------ asked for in the panel
		const link = doc().getElementById("status-lookup");
		check(link && bar().textContent.includes("12 need a lookup"), "The panel does not offer a lookup: " + bar().textContent);
		const idle = bar().getBoundingClientRect().height;
		resolver.sleep = async () => {};
		resolver.getJSON = async (url, options) => { await hold(); return nothing(url, options); };
		link.click();
		await noted("a lookup that has started", "Looking up", "busy");
		check(!doc().querySelector(".note-meter").hidden && doc().querySelector(".note-meter").getBoundingClientRect().width > 0, "No progress is drawn");
		check(doc().getElementById("note-more").hidden && doc().getElementById("note-action").hidden, "A running lookup offers details");
		quiet("while the lookup runs");
		await dev.wait(500);
		await dev.shot("lookup-running", { scale: 2, element: panel.entry.iframe });
		resolver.getJSON = answers.unknown;
		open();
		await noted("papers that no catalogue knows", "0 of 12 items found", "done");
		check(doc().querySelector(".note-meter").hidden, "The progress stayed after the lookup");
		check(details().join() === "12 items are in neither OpenAlex nor Semantic Scholar. They stay in the view, without links of their own.", "Unknown papers are explained as: " + sentences().join(" | "));
		unfolded("unknown papers");
		quiet("after a lookup without results");
		await dev.shot("lookup-unknown", { scale: 2, element: panel.entry.iframe });
		doc().getElementById("note-close").click();
		check(note().hidden && sheet().hidden && doc().querySelector(".note-meter").hidden,
			"Dismissing left something of the note");
		const after = bar().getBoundingClientRect();
		check(after.height === idle, "Dismissing changed the " + after.width + "px status bar from " + idle + " to " + after.height);
		dev.ok("a lookup asked for in the panel", { bar: idle });

		// ------------------------------------------------------------ a command of Zotero while the panel is in front
		resolver.getJSON = answers.limited;
		await plugin.fetchItems(items, { force: true, win });
		await noted("services that limit requests", "Request limit reached · 12 to retry", "warning");
		const limited = details();
		check(limited.length === 2 && limited[0] === "OpenAlex and Semantic Scholar limited the number of requests. 12 items are incomplete and will be looked up again next time."
			&& limited[1].startsWith("An API key raises the limit."), "Limited requests are explained as: " + limited.join(" | "));
		check(sheet().querySelector("button")?.textContent === "Open Settings", "The sentences do not lead to the settings");
		unfolded("limited requests");
		quiet("after limited requests");
		await dev.shot("lookup-limited", { scale: 2, element: panel.entry.iframe });
		resolver.getJSON = async () => { throw new Error("NetworkError when attempting to fetch resource."); };
		await plugin.fetchItems(items, { force: true, win });
		await noted("services that do not answer", "Service unavailable · 12 to retry", "warning");
		check(details().join() === "A service did not answer. 12 items are incomplete and will be looked up again next time.", "Silence is explained as: " + sentences().join(" | "));
		quiet("after services that do not answer");
		dev.ok("a command of Zotero reports in the graph in front");

		// ------------------------------------------------------------ a failure
		resolver.resolveItems = async () => { throw new Error(broken); };
		await plugin.fetchItems(items, { force: true, win }).catch(() => {});
		await noted("a failed command of Zotero", "Could not look up references online", "error");
		check(details().join() === "Could not write the citation cache to …/cache.json: the disk is full (NS_ERROR_FILE_NO_DEVICE_SPACE)",
			"The failure is explained as: " + sentences().join(" | "));
		check(doc().getElementById("note-action").hidden, "A command of Zotero cannot be tried again from the page");
		unfolded("a failure");
		quiet("after a failed command");
		await dev.shot("lookup-failed", { scale: 2, element: panel.entry.iframe });
		// The page that asks gets the failure as its answer, and offers to try again.
		let tries = 0;
		resolver.resolveItems = async () => { tries++; throw new Error(broken); };
		await app().lookup(null, true);
		await noted("a failed lookup of the page", "Could not look up references online", "error");
		const again = doc().getElementById("note-action");
		check(!again.hidden && again.textContent === "Try Again" && tries === 1, "A failed lookup cannot be tried again");
		quiet("after a failed lookup of the page");
		await dev.wait(6000);
		check(tone() === "error", "A failure left by itself");
		resolver.resolveItems = original.resolveItems;
		resolver.getJSON = answers.unknown;
		again.click();
		await noted("the second try", "0 of 12 items found", "done");
		quiet("after the second try");
		dev.ok("a failure is one line, not a dialog", { tries });

		// ------------------------------------------------------------ no graph in front: Zotero's small window
		panel.close();
		const sizes = {};
		const shown = async (name, run, wanted) => {
			// A window that was closed takes a moment to leave the list.
			const earlier = new Set(popups());
			for (const other of earlier) other.close();
			const done = run().catch(error => error);
			const popup = await dev.until(() => popups().find(other => !earlier.has(other) && !other.closed), 8000, "Zotero's window for " + name);
			const said = () => popup.document.documentElement.textContent.trim().replace(/\s+/g, " ");
			await dev.until(() => wanted.every(part => said().includes(part)), 8000, name).catch(error => { throw Error(error.message + ": the window says “" + said() + "”"); });
			await dev.wait(500);
			sizes[name] = [popup.innerWidth, popup.innerHeight];
			// The window is 300 px wide on a Mac. Before, a result with something left made it up to 1,100 px wide.
			check(popup.innerWidth === 300 && popup.innerHeight > 0 && popup.innerHeight <= 120, name + ": Zotero's window is " + popup.innerWidth + " × " + popup.innerHeight);
			check(!dialogs().length, name + ": a dialog opened");
			await shoot("lookup-window-" + name, popup);
			if (["failed", "long"].includes(name)) {
				check(said().includes("✕ The lookup failed"), "Missing failure mark in " + name);
				check(!popup.document.querySelector('[style*="cross.png"]'), "Broken error image in " + name);
			}
			return { done, popup };
		};
		resolver.getJSON = async (url, options) => { await hold(); return nothing(url, options); };
		const { done } = await shown("start", () => plugin.fetchItems(items, { force: true, win }), ["Looking up references for 12 items"]);
		resolver.getJSON = answers.unknown;
		open();
		await done;
		await shown("unknown", () => plugin.fetchItems(items, { force: true, win }), ["0 of 12 items found", "12 items are in neither OpenAlex nor Semantic Scholar."]);
		resolver.getJSON = answers.limited;
		await shown("limited", () => plugin.fetchItems(items, { force: true, win }), ["0 of 12 items found", "limited requests. 12 items will be looked up again next time."]);
		resolver.resolveItems = async () => ({ attempted: 12, resolved: 2, incomplete: 3, throttled: ["OpenAlex", "Semantic Scholar"] });
		await shown("mixed", () => plugin.fetchItems(items, { force: true, win }), ["2 of 12 items found", "Request limit reached", "Retry 3", "No match for 7"]);
		resolver.resolveItems = async () => { throw new Error("Cannot write " + "研究".repeat(90)); };
		await shown("long", () => plugin.fetchItems(items, { force: true, win }), ["The lookup failed", "Cannot write"]);
		resolver.resolveItems = async () => { throw new Error(broken); };
		await shown("failed", () => plugin.fetchItems(items, { force: true, win }), ["The lookup failed", "…/cache.json: the disk is full"]);
		for (const other of popups()) other.close();
		dev.ok("Zotero's small window without a graph in front", sizes);
	}
	finally {
		Object.assign(resolver, original);
		for (const other of [...popups(), ...dialogs()]) other.close();
		Zotero.Prefs.clear("recursiveCollections");
	}
}
