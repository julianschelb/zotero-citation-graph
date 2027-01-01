/* Runs a Citation Graph scenario in a disposable Zotero profile.
 *
 * Loaded by the plugin only from a checkout (the released .xpi has no dev/ folder) and only when
 * one of two prefs is set:
 *   extensions.zotero.citationgraph.selfTest     = true         runs dev/scenarios/selftest.js
 *   extensions.zotero.citationgraph.devScenario  = /path/to.js  runs that file
 * A scenario that is still running after extensions.zotero.citationgraph.devTimeout milliseconds
 * (ten minutes unless set) is reported as failed.
 *
 * A scenario file defines `async function scenario(dev) { … }`. `dev` offers a seeded test library,
 * screenshots of the main window, access to the plugin's pages, and a report: everything is written
 * to <data dir>/citation-graph/dev/. NEVER run this against a profile with a real library: scenarios
 * create collections and items.
 */

/* global Zotero, Services, IOUtils, PathUtils, Components, CitationGraph, CitationGraphResolver */

"use strict";

var CitationGraphDev = {
	plugin: null,
	report: null,

	get win() {
		return Zotero.getMainWindow();
	},

	get out() {
		return PathUtils.join(CitationGraphResolver.dir, "dev");
	},

	async run(plugin, scenarioPath) {
		this.plugin = plugin;
		const canonical = path => path.replace(/^\/private\/tmp\//, "/tmp/");
		const expected = String(plugin.pref("devDataDir", ""));
		if (!expected || canonical(expected) !== canonical(Zotero.DataDirectory.dir) ||
			canonical(PathUtils.profileDir) !== canonical(PathUtils.join(PathUtils.parent(expected), "profile")) ||
			PathUtils.filename(expected) !== "data" || Zotero.Prefs.get("sync.autoSync") !== false) {
			throw new Error("Scenarios require isolated sibling profile and data folders, devDataDir and sync disabled.");
		}
		this.report = { scenario: scenarioPath || "selftest", started: new Date().toISOString(), steps: [] };
		await IOUtils.makeDirectory(this.out, { ignoreExisting: true });
		let scope = { Zotero, Services, IOUtils, PathUtils, CitationGraph, CitationGraphResolver };
		let url = scenarioPath ? Services.io.newFileURI(Zotero.File.pathToFile(scenarioPath)).spec : plugin.rootURI + "dev/scenarios/selftest.js";
		try {
			Services.scriptloader.loadSubScriptWithOptions(url, { target: scope, allowUnsafeURL: true });
			await this.wait(2500);
			await this.until(() => this.win?.ZoteroPane && this.win.Zotero_Tabs, 20000, "main window");
			if (/\/(workspace-checks|library-faults|reading-journeys|graph-details|settings-journeys|sequences|first-steps|editor-journeys|upgrade)\.js$/.test(url)) {
				const audit = { Zotero, Services };
				const auditURL = url.replace(/scenarios\/[^/]+$/, "audit.js");
				Services.scriptloader.loadSubScriptWithOptions(auditURL, { target: audit, allowUnsafeURL: true });
				this.audit = audit.startAudit(this);
				this.randomStart = Number(plugin.pref("devSeedStart", 1));
				this.randomCount = Number(plugin.pref("devSeedCount", 1));
			}
			const limit = Number(plugin.pref("devTimeout", 0));
			await this.finishWithin(limit > 0 ? limit : 600000, scope.scenario(this));
		}
		catch (e) {
			this.fail("scenario", e);
			if (this.audit) {
				this.report.stack = String(e.stack || "");
				await this.shot("failure-audit", { scale: 1 }).catch(() => {});
			}
			Zotero.logError(e);
		}
		finally {
			this.audit?.stop();
		}
		this.report.finished = new Date().toISOString();
		// The Windows launcher can return early. Only expose the completed report.
		const report = PathUtils.join(this.out, "report.json");
		await IOUtils.writeJSON(report, this.report, { tmpPath: report + ".tmp" });
		plugin.log(`dev scenario finished with ${this.report.steps.length} steps`);
		if (this.quitRequested || plugin.pref("devQuit", false)) Services.startup.quit(Services.startup.eForceQuit);
	},

	/**
	 * Stops waiting for a scenario that hangs. The launcher would otherwise end Zotero
	 * without a report, and nothing would show which step was underway.
	 */
	async finishWithin(limit, scenario) {
		let timer;
		const hung = new Promise((resolve, reject) => {
			timer = setTimeout(async () => {
				try {
					await this.shot("failure-hung", { scale: 1 });
				}
				catch {
					// The window may be gone. The report matters more than the picture.
				}
				reject(new Error(`still running after ${Math.round(limit / 60000)} minutes`));
			}, limit);
		});
		try {
			return await Promise.race([scenario, hung]);
		}
		finally {
			clearTimeout(timer);
		}
	},

	// ------------------------------------------------------------------ report
	// A detail read from the page belongs to another compartment and cannot be
	// written with the report. The run would then never end. Keep a plain copy.
	ok(name, detail) {
		let plain = null;
		try {
			plain = detail === undefined ? undefined : JSON.parse(JSON.stringify(detail));
		}
		catch (error) {
			plain = "detail could not be copied: " + error.message;
		}
		this.report.steps.push({ name, ok: true, detail: plain });
	},

	fail(name, error) {
		this.report.steps.push({ name, ok: false, error: String((error && error.message) || error) });
	},

	/** Runs one step; a throw is recorded, not propagated, so the remaining steps still run. */
	async step(name, fn) {
		try {
			let detail = await fn();
			this.ok(name, detail === undefined ? null : detail);
			return detail;
		}
		catch (e) {
			this.fail(name, e);
			Zotero.logError(e);
			return undefined;
		}
	},

	// Replay the same catalogue records in the interactive demo and the XPI
	// test. Keep all matching, status updates and persistence in the plugin.
	replayCatalogues(sample, paced = false) {
		const resolver = this.plugin.resolver();
		const openAlex = new Map();
		for (const paper of sample.items) {
			if (!paper.doi || !paper.openalex.id.includes("/W")) continue;
			openAlex.set(resolver.normDOI(paper.doi), {
				...paper.openalex, title: paper.title, doi: "https://doi.org/" + paper.doi, publication_year: paper.year
			});
		}

		// The recorded batch contains seven DOI matches. Keep null lists
		// distinct from missing papers. Title searches have no recorded hits.
		const semantic = new Map();
		for (const { doi, paperId, year, citationCount, references } of sample.semantic) {
			const key = resolver.normDOI(doi);
			semantic.set("DOI:" + key, {
				paperId, year, citationCount, title: openAlex.get(key)?.title, externalIds: { DOI: doi },
				references: references?.map(id => ({ paperId: id })) ?? null
			});
		}
		resolver.sleep = async () => {};
		resolver.getJSON = async (url, options) => {
			if (paced) await this.wait(180);
			const request = new this.win.URL(url);
			if (request.origin === "https://api.openalex.org") {
				const filter = request.searchParams.get("filter");
				const ids = filter?.startsWith("doi:") ? filter.slice(4).split("|") : [];
				return { results: ids.map(id => openAlex.get(id)).filter(Boolean) };
			}
			if (request.origin !== "https://api.semanticscholar.org") throw Error("Unexpected catalogue");
			if (request.pathname.endsWith("/paper/search")) return { data: [] };
			if (!request.pathname.endsWith("/paper/batch")) throw Error("Unexpected catalogue request");
			return JSON.parse(options.body).ids.map(id => semantic.get(id) || null);
		};
	},

	// Count attempts at both plugin and HTTP boundaries. Gecko is also offline
	// in case a request takes an unexpected route around the catalogue client.
	async offline(run) {
		const resolver = this.plugin.resolver();
		const original = resolver.getJSON;
		const request = Zotero.HTTP.request;
		const wasOffline = Services.io.offline;
		const requests = { catalogue: 0, http: 0, channels: 0 };
		const observer = channel => {
			requests.channels++;
			if (channel) {
				const subject = channel.QueryInterface(Components.interfaces.nsIHttpChannel);
				(requests.origins ||= []).push(subject.URI.prePath);
			}
		};
		Services.io.offline = true;
		Services.obs.addObserver(observer, "http-on-modify-request");
		try {
			resolver.getJSON = async () => {
				requests.catalogue++;
				throw Error("Unexpected catalogue request");
			};
			Zotero.HTTP.request = async function (method, url, ...rest) {
				if (!/^https?:/i.test(String(url?.spec || url))) return request.call(this, method, url, ...rest);
				requests.http++;
				const origin = String(url?.spec || url).split("/")[2];
				(requests.attempts ||= []).push({ origin, stack: Error().stack.slice(0, 330) });
				throw Error("Unexpected HTTP request");
			};
			const result = await run(requests);
			if (!Services.io.offline) throw Error("Network came back during the read");
			if (Object.values(requests).some(Boolean)) throw Error("Network attempts " + JSON.stringify(requests));
			this.ok("no requests while reading", requests);
			return result;
		}
		finally {
			Services.obs.removeObserver(observer, "http-on-modify-request");
			resolver.getJSON = original;
			Zotero.HTTP.request = request;
			Services.io.offline = wasOffline;
		}
	},

	wait(ms) {
		return new Promise(resolve => setTimeout(resolve, ms));
	},

	/** Waits until fn() is truthy (polling), returns its value; throws after the timeout. */
	async until(fn, timeout = 15000, what = "condition") {
		let end = Date.now() + timeout;
		// A page that is still loading makes fn() throw. Only an error of the
		// last attempt explains why the condition never held.
		let thrown = null;
		while (Date.now() < end) {
			try {
				let value = await fn();
				if (value) return value;
				thrown = null;
			}
			catch (e) {
				thrown = e;
			}
			await this.wait(150);
		}
		throw new Error(`timed out waiting for ${what}` + (thrown ? `: ${thrown.message || thrown}` : ""));
	},

	// Zotero 9 queues tab-close notifications during a write, but removes
	// the browser on the next tick. Its reader then cannot detach the observer.
	// Keep the transaction check and native close in the same event-loop turn.
	async closeReaderTab(reader) {
		const deadline = Date.now() + 15000;
		while (Zotero.DB.inTransaction()) {
			if (Date.now() >= deadline) throw Error("Library still writing before PDF tab close");
			await this.wait(100);
		}
		reader.close();
	},

	quit() {
		this.quitRequested = true;
	},

	// ------------------------------------------------------------------ window and pages
	async resize(width, height) {
		this.win.resizeTo(width, height);
		await this.wait(600);
	},

	/** Capture the main window or a visible section of it, in window coordinates. */
	async shot(name, { scale = 2, element = null } = {}) {
		let win = this.win;
		let canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		const { x = 0, y = 0, width: w = win.innerWidth, height: h = win.innerHeight } =
			element?.getBoundingClientRect() || {};
		canvas.width = Math.round(w * scale);
		canvas.height = Math.round(h * scale);
		let ctx = canvas.getContext("2d");
		ctx.scale(scale, scale);
		ctx.drawWindow(win, x, y, w, h, "rgb(255,255,255)", ctx.DRAWWINDOW_DRAW_VIEW | ctx.DRAWWINDOW_USE_WIDGET_LAYERS);
		let bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
		let arr = new Uint8Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
		let file = name.endsWith(".png") ? name : `${name}.png`;
		await IOUtils.write(PathUtils.join(this.out, file), arr);
		return file;
	},

	/** The newest graph tab: { id, iframe, win (content window), doc, page (its unwrapped window) }. */
	tab() {
		let entry = [...this.plugin._tabs.entries()].pop();
		if (!entry) return null;
		let [id, tab] = entry;
		return this.frame(tab.iframe, id);
	},

	frame(iframe, id = null) {
		return {
			id,
			iframe,
			// Read on every use: the frame shows about:blank until the page has loaded
			get win() {
				return iframe.contentWindow;
			},
			get doc() {
				return iframe.contentDocument;
			},
			get page() {
				let win = iframe.contentWindow;
				return win && (win.wrappedJSObject || win);
			}
		};
	},

	/** The item-pane sections that are in the window right now. */
	sections() {
		return [...this.win.document.querySelectorAll("browser.citation-graph-ego")].map(f => this.frame(f));
	},

	/** An object as the page can read it: a page has no access to objects of the privileged side. */
	into(frame, value) {
		return value && typeof value === "object" ? Components.utils.cloneInto(value, frame.win) : value;
	},

	/** Calls CitationGraphPage.<name>(…) of a page; objects are cloned into the page's compartment first. */
	call(frame, name, ...args) {
		return frame.page.CitationGraphPage[name](...args.map(a => this.into(frame, a)));
	},

	/** Synthesised mouse event on an element of a page. */
	mouse(element, type = "click", init = {}) {
		let win = element.documentGlobal || element.ownerGlobal || element.ownerDocument.defaultView;
		let rect = element.getBoundingClientRect();
		let options = Object.assign({ bubbles: !/enter|leave/.test(type), cancelable: true, view: win, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }, init);
		element.dispatchEvent(new win.MouseEvent(type, options));
	},

	async click(frame, selector) {
		let element = await this.until(() => frame.doc.querySelector(selector), 8000, selector);
		this.mouse(element, "click");
		await this.wait(350);
		return element;
	},

	async type(frame, selector, text) {
		let input = await this.until(() => frame.doc.querySelector(selector), 8000, selector);
		input.focus();
		input.value = text;
		input.dispatchEvent(new frame.win.Event("input", { bubbles: true }));
		await this.wait(350);
	},

	async selectCollection(collection) {
		let pane = this.win.ZoteroPane;
		let libraryView = pane.libraryView;
		this.win.Zotero_Tabs.select(libraryView ? libraryView.tabID : "zotero-pane");
		await (libraryView ? libraryView.collectionsView : pane.collectionsView).selectCollection(collection.id);
		await this.wait(600);
	},

	// Set up an isolated library with Zotero's own column picker and tree.
	/** A canvas in a tab of its own that shows these papers, as after adding them from
	 * Zotero. A graph tab has no canvas, so scenarios that need cards start here.
	 * Returns what tab() returns, with the page's app. */
	async openCanvas(items, name = "Test canvas") {
		const { plugin, win } = this;
		const papers = plugin.topLevel(items);
		const board = await plugin.boards.create(papers[0].libraryID, name);
		const tabID = await plugin.openCanvas(board, { win });
		const entry = plugin._tabs.get(tabID);
		const frame = this.frame(entry.iframe, tabID);
		const app = await this.until(() => {
			const page = frame.page?.CitationGraphPage?.app;
			return page?.view?.canvas && page;
		}, 15000, "canvas tab");
		plugin.allowPapers(entry, papers);
		await app.refresh("detail");
		await this.until(() => app.nodes.length === papers.length, 15000, "papers of the canvas");
		return { ...frame, app, board, entry };
	},

	/** The page of the Canvas tab in the library pane, once a board is shown there. */
	async paneCanvas(panel, board = null) {
		if (board) await panel.showBoard(board);
		else panel.layout.tabs.buttons.canvas.click();
		const entry = await this.until(() => panel.canvas?.activeView && panel.canvas, 15000, "canvas in the library pane");
		const frame = this.frame(entry.iframe);
		const app = await this.until(() => {
			const page = frame.page?.CitationGraphPage?.app;
			return page?.view?.canvas && page;
		}, 15000, "canvas page in the library pane");
		return { frame, app, entry };
	},

	// Zotero 10 removed the getter for one selected collection.
	selectedCollectionID() {
		const pane = this.win.ZoteroPane;
		return pane.getSelectedCollections ? pane.getSelectedCollections(true)[0] : pane.getSelectedCollection(true);
	},

	async openLibraryPane(collection, paper) {
		Zotero.Prefs.set("recursiveCollections", true);
		await this.resize(1800, 960);
		await this.selectCollection(collection);
		const view = this.win.ZoteroPane.libraryView || this.win.ZoteroPane;
		const panel = this.plugin._libraryPanes.get(view);
		if (!panel) throw Error("No library pane registered");
		const columns = view.itemsView.tree._columns;
		const all = columns.getAsArray();
		const at = all.findIndex(column => column.dataKey === this.plugin.libraryColours.key);
		if (at < 0) throw Error("Graph colour column not registered");
		if (all[at].hidden) columns.toggleHidden(at);
		if (at > 1) columns.setOrder(at, 1);
		// Changing columns can reload the native rows. Zotero 9 can discard
		// a selection made before its row map exists. Finish setup before the
		// graph is open so the test still catches a lost selection on opening.
		const table = view.itemsView;
		await table.waitForLoad();
		await this.until(() => table.getSortedItems().some(row => row.id === paper.id), 8000, "native paper row");
		await table.selectItem(paper.id);
		await this.until(() => table.getSelectedItems()[0]?.id === paper.id, 8000, "native paper selection");
		panel.open();
		if (!panel.entry) throw Error("Missing library graph");
		const frame = this.frame(panel.entry.iframe);
		const app = await this.until(() => {
			const page = frame.page?.CitationGraphPage?.app;
			return page?.view && panel.entry.activeView && page;
		}, 15000, "library graph");
		const library = this.plugin._libraryReaders.get(view);
		await library.openPaper(paper);
		await this.until(() => {
			const reader = library.reader;
			return reader?.displayed === paper.id && Number.isInteger(reader.native?._internalReader?._state.primaryViewStats?.pageIndex);
		}, 15000, "library PDF");
		await this.wait(500);
		return { view, panel, frame, app, library };
	},

	async selectItem(item) {
		await this.plugin.selectItem(item.id);
		await this.wait(1200);
		for (let details of this.win.document.querySelectorAll("item-details")) {
			try {
				if (details.scrollToPane) await details.scrollToPane(this.plugin._paneID, "instant");   // a section renders once it is in view
			}
			catch {
				// not every item-details is visible
			}
		}
		await this.wait(1500);
	},

	// ------------------------------------------------------------------ test libraries
	/**
	 * Creates the sample collection of dev/sample-library.json (or another file of that shape):
	 * a collection with one subcollection per group, the items, their tags, the cache entries
	 * (so no lookup is needed) and, from pdfDir, "<index>.pdf" as the attachment of item <index>.
	 * @returns {{ collection: Zotero.Collection, items: Zotero.Item[], sample: object, pdfs: number }}
	 */
	async seed({ path = null, pdfDir = null, cache = true, name = null, limit = 0 } = {}) {
		let sample = path ? await IOUtils.readJSON(path) : JSON.parse(await Zotero.File.getContentsFromURLAsync(this.plugin.rootURI + "dev/sample-library.json"));
		let specs = limit ? sample.items.slice(0, limit) : sample.items;
		let libraryID = Zotero.Libraries.userLibraryID;
		let collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = name || sample.name;
		await collection.saveTx();
		let sub = new Map();
		for (let group of sample.groups) {
			if (!specs.some(s => s.group === group)) continue;
			let c = new Zotero.Collection();
			c.libraryID = libraryID;
			c.name = group;
			c.parentID = collection.id;
			await c.saveTx();
			sub.set(group, c);
		}
		let items = [];
		await Zotero.DB.executeTransaction(async () => {
			for (let spec of specs) {
				let type = /proceedings|conference|workshop|findings|\b(acl|emnlp|naacl|coling|iclr|neurips)\b/i.test(spec.venue || "") ? "conferencePaper"
					: /arxiv/i.test(spec.doi || "") ? "preprint" : spec.type || "journalArticle";
				let item = new Zotero.Item(type);
				item.libraryID = libraryID;
				let set = (field, value) => {
					try {
						if (value) item.setField(field, value);
					}
					catch {
						// not a field of this item type
					}
				};
				set("title", spec.title);
				set("date", spec.year ? String(spec.year) : "");
				set("DOI", spec.doi);
				set("abstractNote", spec.abstract);
				set(type === "conferencePaper" ? "proceedingsTitle" : type === "preprint" ? "repository" : type === "book" ? "publisher" : "publicationTitle", spec.venue);
				item.setCreators((spec.authors || []).map((a) => {
					let [last, first] = a.split(", ");
					return { lastName: last, firstName: first || "", creatorType: "author" };
				}));
				for (let tag of spec.tags || []) item.addTag(tag);
				item.setCollections([(sub.get(spec.group) || collection).id]);
				await item.save();
				items.push(item);
			}
		});
		if (cache) {
			await CitationGraphResolver.load();
			items.forEach((item, i) => {
				let spec = specs[i];
				if (!spec.openalex) return;
				CitationGraphResolver._cache.items[CitationGraphResolver.idOf(item)] = {
					title: spec.title, doi: CitationGraphResolver.normDOI(spec.doi), year: spec.year || null,
					openalex: spec.openalex, s2: null, updated: new Date().toISOString()
				};
			});
			CitationGraphResolver._stamp++;
			CitationGraphResolver._libraryIndex.clear();
			await CitationGraphResolver.save();
		}
		let pdfs = 0;
		if (pdfDir) {
			for (let i = 0; i < items.length; i++) {
				let file = PathUtils.join(pdfDir, `${i}.pdf`);
				if (!(await IOUtils.exists(file))) continue;
				await Zotero.Attachments.importFromFile({ file, parentItemID: items[i].id });
				pdfs++;
			}
		}
		return { collection, items, sample, pdfs };
	},

	/**
	 * A large synthetic library for scale tests: n items in `collections` top-level collections,
	 * with a citation structure (each item cites a few older ones, mostly of its own collection).
	 */
	async seedSynthetic({ n = 1500, collections = 12, name = "Scale test", seed = 42 } = {}) {
		let libraryID = Zotero.Libraries.userLibraryID;
		let rand = (() => {
			let s = seed;
			return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
		})();
		let topics = ["Graph", "Neural", "Bayesian", "Latin", "Medieval", "Quantum", "Urban", "Marine", "Protein", "Climate", "Legal", "Music"];
		let nouns = ["Models", "Inference", "Corpora", "Networks", "Annotation", "Dynamics", "Retrieval", "Alignment", "Estimation", "Editions"];
		let names = ["Meyer", "Okafor", "Tanaka", "Rossi", "Novak", "Silva", "Haddad", "Larsen", "Kowalski", "Nguyen", "Fischer", "Dubois", "Ivanov", "Costa"];
		let root = new Zotero.Collection();
		root.libraryID = libraryID;
		root.name = name;
		await root.saveTx();
		let colls = [];
		for (let i = 0; i < collections; i++) {
			let c = new Zotero.Collection();
			c.libraryID = libraryID;
			c.name = `${String(i + 1).padStart(2, "0")} ${topics[i % topics.length]} ${nouns[i % nouns.length]}`;
			c.parentID = root.id;
			await c.saveTx();
			colls.push(c);
		}
		let items = [], groupOf = [];
		await Zotero.DB.executeTransaction(async () => {
			for (let i = 0; i < n; i++) {
				let g = Math.floor(rand() * collections);
				let item = new Zotero.Item("journalArticle");
				item.libraryID = libraryID;
				item.setField("title", `${topics[g % topics.length]} ${nouns[Math.floor(rand() * nouns.length)]} for ${nouns[Math.floor(rand() * nouns.length)]}: Study ${i + 1}`);
				item.setField("date", String(1985 + Math.floor(40 * (i / n)) + Math.floor(rand() * 2)));
				item.setCreators([{ lastName: names[Math.floor(rand() * names.length)], firstName: "A.", creatorType: "author" }, { lastName: names[Math.floor(rand() * names.length)], firstName: "B.", creatorType: "author" }]);
				item.setCollections([colls[g].id]);
				await item.save();
				items.push(item);
				groupOf.push(g);
			}
		});
		await CitationGraphResolver.load();
		items.forEach((item, i) => {
			let refs = new Set();
			let k = Math.floor(rand() * 5);
			for (let tries = 0; refs.size < k && tries < 40 && i > 0; tries++) {
				let j = Math.floor(rand() * i);
				if (groupOf[j] === groupOf[i] || rand() < 0.12) refs.add(`https://openalex.org/T${j}`);
			}
			for (let x = 0; x < 6; x++) refs.add(`https://openalex.org/X${groupOf[i]}_${Math.floor(rand() * 30)}`);
			CitationGraphResolver._cache.items[CitationGraphResolver.idOf(item)] = {
				title: item.getField("title"), doi: "", year: null,
				openalex: { id: `https://openalex.org/T${i}`, ids: [`https://openalex.org/T${i}`], doi: "", referenced_works: [...refs], cited_by_count: Math.floor(rand() * 400) },
				s2: null, updated: new Date().toISOString()
			};
		});
		CitationGraphResolver._stamp++;
		CitationGraphResolver._libraryIndex.clear();
		await CitationGraphResolver.save();
		return { collection: root, items };
	}
};
