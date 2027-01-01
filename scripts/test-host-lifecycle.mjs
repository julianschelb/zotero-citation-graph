// Exercise host failures without starting a Zotero window or writing real files.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { fixture, library } from "./model-fixture.mjs";

// What the host logged during the running scenario. A scenario that expects
// errors takes them out, and the runner fails any scenario that leaves one behind.
const errors = [];

function createHost() {
	const data = fixture();
	const { zotero, resolver, model } = data;
	zotero.logError = error => errors.push(error);
	zotero.Prefs.set = () => {};
	const context = vm.createContext({
		Zotero: zotero, CitationGraphResolver: resolver, CitationGraphModel: model,
		CitationGraphReader: { async flush() {} }, CitationGraphDesk: { async flush() {} },
		setTimeout, clearTimeout
	});
	loadScript(context, "src/plugin.js");
	// The windows below have no styles to resolve. test-native-colours.mjs has one that does.
	context.CitationGraphNativeColours.read = () => null;
	// These hosts have no folder of boards. test-boards.mjs reads and writes one.
	Object.assign(context.CitationGraphBoards, { async scanLegacy() {}, async reset() {}, async index() { return { boards: [] }; } });
	return { ...data, plugin: context.CitationGraph, context, errors };
}

function deferred() {
	let resolve;
	const promise = new Promise(finish => { resolve = finish; });
	return { promise, resolve };
}

// Native popup commands can arrive after popuphidden. Keep the clock explicit
// so teardown can be tested both before and after the popup has hidden.
function menuWindow(plugin) {
	const timers = new Set(), observers = new Set(), popups = [];
	const win = {
		removeEventListener() {},
		setTimeout(task) { timers.add(task); return task; },
		clearTimeout(task) { timers.delete(task); },
		MutationObserver: class {
			constructor(callback) { this.callback = callback; }
			observe() { observers.add(this.callback); }
			disconnect() { observers.delete(this.callback); }
		}
	};
	win.document = {
		defaultView: win, getElementById() {}, querySelector() {},
		documentElement: { appendChild(popup) { popups.push(popup); } },
		createXULElement() {
			return Object.assign(new EventTarget(), {
				isConnected: true, children: [], setAttribute() {}, openPopup() {},
				appendChild(child) { this.children.push(child); },
				remove() {
					this.isConnected = false;
					popups.splice(popups.indexOf(this), 1);
				}
			});
		}
	};
	plugin._windows.add(win);
	const frame = { isConnected: true, ownerDocument: win.document };
	return {
		win, frame, timers, popups, observers,
		open: owner => plugin.showMenu(frame, [{ id: "add", label: "Add" }], 10, 5, owner),
		checkClosed() {
			assert.equal(popups.length, 0, "native popup removed");
			assert.equal(timers.size, 0, "no delayed menu callback");
			assert.equal(observers.size, 0, "no anchor observer");
		}
	};
}

const scenarios = {
	async "window close and plugin disable each dismiss their own menus"() {
		const { plugin } = createHost();
		const first = menuWindow(plugin), second = menuWindow(plugin);
		const open = first.open(), hiding = second.open();
		second.popups[0].dispatchEvent(new Event("popuphidden"));
		second.popups[0].children[0].dispatchEvent(new Event("command"));
		plugin.onMainWindowUnload(first.win);
		first.checkClosed();
		assert.equal(await open, null);
		assert.equal(second.timers.size, 1, "other window stays active");
		await plugin.shutdown();
		second.checkClosed();
		assert.equal(await hiding, null, "pending choice cancelled");
		assert.equal(await second.open(), null, "a late request cannot reopen the menu");
		second.checkClosed();
	},

	async "a late native command is accepted once while the view is alive"() {
		const menu = menuWindow(createHost().plugin);
		const result = menu.open();
		const [popup] = menu.popups;
		popup.dispatchEvent(new Event("popuphidden"));
		popup.dispatchEvent(new Event("popuphidden"));
		assert.equal(menu.timers.size, 1);
		popup.children[0].dispatchEvent(new Event("command"));
		for (const task of [...menu.timers]) {
			menu.timers.delete(task);
			task();
		}
		assert.equal(await result, "add");
		menu.checkClosed();
	},

	async "a refreshed citation row keeps the choice until its section closes"() {
		for (const sectionOpen of [true, false]) {
			const menu = menuWindow(createHost().plugin);
			const section = { isConnected: true };
			const result = menu.open(section);
			const [popup] = menu.popups;
			popup.children[0].dispatchEvent(new Event("command"));
			popup.dispatchEvent(new Event("popuphidden"));
			menu.frame.isConnected = false;
			section.isConnected = sectionOpen;
			for (const notify of menu.observers) notify();
			for (const finish of [...menu.timers]) finish();
			assert.equal(await result, sectionOpen ? "add" : null);
			menu.checkClosed();
		}
	},

	async "removing a menu anchor cancels the choice before a late command"() {
		const menu = menuWindow(createHost().plugin);
		const result = menu.open();
		const [popup] = menu.popups;
		menu.frame.isConnected = false;
		for (const notify of menu.observers) notify();
		popup.dispatchEvent(new Event("popuphidden"));
		menu.checkClosed();
		assert.equal(await result, null);
	},

	async "a failed popup open leaves no menu behind"() {
		const menu = menuWindow(createHost().plugin);
		const create = menu.win.document.createXULElement;
		menu.win.document.createXULElement = () => Object.assign(create(), {
			openPopup() { throw Error("cannot open popup"); }
		});
		await assert.rejects(menu.open(), /cannot open popup/);
		menu.checkClosed();
	},

	async "shutdown drains admitted cache writes"() {
		const { resolver, plugin } = createHost();
		const write = deferred();
		resolver.flush = () => write.promise;
		let finished = false;
		const pending = plugin.shutdown().then(() => { finished = true; });
		await new Promise(setImmediate);
		assert.equal(finished, false);
		write.resolve();
		await pending;
		assert.equal(finished, true);
	},

	async "startup records each registration that fails"() {
		const { plugin, context, zotero, resolver } = createHost();
		let status;
		context.PathUtils = { join: (...parts) => parts.join("/") };
		context.IOUtils = { async makeDirectory() {}, async writeJSON(path, value) { status = value; } };
		resolver.load = async () => {};
		Object.assign(zotero, {
			debug() {},
			initializationPromise: Promise.resolve(),
			uiReadyPromise: new Promise(() => {}),
			getMainWindows: () => [],
			MenuManager: { registerMenu: options => options.menuID, unregisterMenu() {} },
			ItemPaneManager: { registerSection: options => options.paneID, unregisterSection() {} },
			PreferencePanes: { async register() { throw new Error("The settings pane was rejected."); } },
			Notifier: { registerObserver: () => "observer", unregisterObserver() {} }
		});
		await plugin.startup({ version: "test", rootURI: "resource://test/" });
		assert.deepEqual([...status.errors], ["preferences: The settings pane was rejected."]);
		assert.equal(status.preferencePane, null);
		assert.equal(status.menus, 3, "the other controls are registered all the same");
		assert.deepEqual(errors.splice(0).map(error => error.message), ["The settings pane was rejected."]);
		await plugin.shutdown();
	},

	async "cleanup failures leave other subscriptions and writes independent"() {
		const { plugin, context, zotero, errors } = createHost();
		const closed = [];
		plugin._notifierID = "observer";
		plugin._menuIDs.push("one", "two");
		plugin._paneID = "section";
		plugin._previewPaneID = "preview";
		plugin._prefPaneID = "settings";
		zotero.Notifier = { unregisterObserver() { throw Error("observer failed"); } };
		zotero.MenuManager = { unregisterMenu(id) {
			if (id === "one") throw Error("menu failed");
			closed.push(id);
		} };
		zotero.ItemPaneManager = { unregisterSection(id) { closed.push(id); } };
		zotero.PreferencePanes = { unregister(id) { closed.push(id); } };
		context.CitationGraphReader.flush = async () => { throw Error("reader failed"); };
		context.CitationGraphDesk.flush = async () => { closed.push("desk"); };
		await plugin.shutdown();
		assert.deepEqual(closed.sort(), ["desk", "preview", "section", "settings", "two"]);
		assert.deepEqual(errors.splice(0).map(error => error.message).sort(), ["menu failed", "observer failed", "reader failed"]);
		assert.equal(plugin._notifierID, null);
		assert.equal(plugin._menuIDs.length, 0);
	},

	async "a malformed camera cannot displace saved edits"() {
		const { context } = createHost();
		const files = new Map();
		context.PathUtils = { join: (...parts) => parts.join("/") };
		context.Zotero.DataDirectory = { dir: "/virtual" };
		context.IOUtils = {
			exists: async path => files.has(path),
			readUTF8: async path => files.get(path),
			async makeDirectory() {},
			writeUTF8: async (path, text) => files.set(path, text)
		};
		loadScript(context, "src/desk.js");
		const desk = context.CitationGraphDesk;
		const original = {
			graph: { layout: "wheel", transforms: "invalid" },
			timeline: { transform: [1, 1, 0] },
			desk: { notes: [{ text: "keep me" }] }
		};
		const file = desk.file("camera");
		files.set(file, JSON.stringify(original));
		const session = desk.session("camera");
		const state = JSON.parse(await session.load());
		assert.ok(!state.graph.transforms || typeof state.graph.transforms === "object");
		assert.ok(!state.timeline.transform);
		assert.equal(state.desk.notes[0].text, "keep me");
		assert.equal(files.get(file), JSON.stringify(original), "repair only in memory");
		state.desk.notes[0].text = "final edit";
		await session.save(JSON.stringify(state), true);
		assert.equal(JSON.parse(await desk.load("camera")).desk.notes[0].text, "final edit");
		assert.equal(files.get(file + ".bak"), JSON.stringify(original), "keep the untouched original");

		// Isolate a bad camera without discarding other layout settings.
		const camera = [10, 15, 0.5];
		const transforms = { wheel: camera, pathways: ["invalid", 15, 0.5] };
		files.set(file, JSON.stringify({ graph: { transforms } }));
		assert.deepEqual(JSON.parse(await desk.load("camera")).graph.transforms, { wheel: camera });
	},

	async "only a tab the host is closing may save past the size limit"() {
		const { plugin, context, zotero } = createHost();
		const files = new Map();
		context.PathUtils = { join: (...parts) => parts.join("/") };
		zotero.DataDirectory = { dir: "/virtual" };
		zotero.getMainWindow = () => null;
		context.IOUtils = {
			exists: async path => files.has(path),
			readUTF8: async path => files.get(path),
			async makeDirectory() {},
			writeUTF8: async (path, text) => files.set(path, text)
		};
		loadScript(context, "src/desk.js");
		const desk = context.CitationGraphDesk;
		desk.MAX_STATE = 400;
		const stateWith = text => ({ desk: { notes: [{ text }] } });
		const small = stateWith("kept"), oversize = stateWith("x".repeat(desk.MAX_STATE));

		const page = Object.assign(new EventTarget(), { Event, postMessage() {} });
		const iframe = { contentWindow: page, contentDocument: { documentURI: plugin.PAGE } };
		let onClose;
		const win = { removeEventListener() {}, Zotero_Tabs: {
			add(options) { onClose = options.onClose; return { id: "graph" }; },
			close() { onClose(); }
		} };
		plugin.buildTab = () => ({ win, iframe, scope: library });
		await plugin.openGraph(library, { win });
		await plugin.handleMessage({ source: page, data: { cg: "ready" } }, iframe);
		const host = iframe._cgHost;
		await host.getState();
		const handOver = async (edit, state) => {
			page.dispatchEvent(new CustomEvent("citation-graph-snapshot", { detail: JSON.stringify({ edit, state }) }));
			await desk.flush();
			await new Promise(setImmediate);
		};
		const refused = () => errors.splice(0).map(error => error.message).join();

		// Neither a third argument nor a snapshot of its own gives an open page the exemption.
		await assert.rejects(host.saveState(JSON.stringify(oversize), 1, true), /too large/);
		assert.equal(host.recoveryWarning().retry, false, "nothing oversized is kept in memory");
		await handOver(2, oversize);
		assert.match(refused(), /too large/);
		assert.equal(host.recoveryWarning().retry, false);

		// A page that unloads without its tab closing still saves its last edits.
		await handOver(3, small);
		assert.equal(JSON.parse(await desk.load("1-library")).desk.notes[0].text, "kept");

		// The host asks a closing tab for its last snapshot and keeps even an oversized one.
		page.addEventListener("citation-graph-flush", () => handOver(4, oversize));
		win.Zotero_Tabs.close("graph");
		await desk.flush();
		await new Promise(setImmediate);
		assert.match(refused(), /too large/);
		const reopened = plugin.makeHost("reopened", { scope: library });
		assert.equal(JSON.parse(await reopened.getState()).desk.notes[0].text, oversize.desk.notes[0].text);
		assert.equal(reopened.recoveryWarning().retry, true, "the draft waits for a retry");
	},

	async "stopping a lookup or choosing PDFs only releases the page for a later lookup"() {
		const { plugin, zotero, resolver, Paper } = createHost();
		const except = { _cgReady: true }, paper = new Paper(1);
		const observers = new Map(), phases = [];
		let mode = "both";
		zotero.Prefs.get = name => name === "citationgraph.sources" ? mode : undefined;
		zotero.Prefs.registerObserver = (name, callback) => observers.set(name, callback);
		plugin.watchCitationSources();
		plugin.post = (page, message) => phases.push(message.phase);
		resolver.resolveItems = async (items, { job }) => {
			await Promise.resolve();
			resolver.checkLookup(job);
			return { attempted: 1, resolved: 1, incomplete: 0, throttled: [] };
		};
		const lookup = () => plugin.fetchItems([paper], { except });
		const stopped = lookup();
		plugin.cancelLookup(except);
		await stopped;

		const switched = lookup();
		mode = "pdf";
		observers.get("citationgraph.sources")();
		await switched;
		await assert.rejects(lookup(), /Enable catalogues/);

		mode = "both";
		observers.get("citationgraph.sources")();
		await lookup();
		assert.deepEqual(phases, ["start", "cancelled", "start", "cancelled", "start", "done"]);
		assert.equal(plugin._pageLookups.get(except), undefined);
	},

	async "collection commands stay in the selected collection on every supported version"() {
		const { plugin, zotero } = createHost();
		let commands;
		zotero.MenuManager = { registerMenu(options) {
			if (options.target === "main/library/collection") commands = options.menus;
			return options.menuID;
		} };
		plugin.rootURI = "resource://test/";
		plugin.registerMenus();
		const scopes = [];
		plugin.openGraph = plugin.readPDFScope = plugin.fetchScope = async scope => scopes.push(scope && { ...scope });
		const event = { target: { ownerDocument: { defaultView: {} } } };
		const row = { isCollection: () => true, ref: { id: 27, libraryID: 5 } };
		const legacy = { collectionTreeRow: row };
		const current = {
			collectionTreeRows: [row],
			get collectionTreeRow() { throw Error("The new host forbids the deprecated getter"); }
		};
		for (const command of commands) {
			for (const context of [legacy, current, { collectionTreeRows: [] }, {}]) {
				await command.onCommand(event, context);
			}
			const wanted = { type: "collection", id: 27 };
			assert.deepEqual(scopes.splice(0), [wanted, wanted, null, null], command.l10nID);
		}
	},

	async "a command that cannot open its graph is logged"() {
		const { plugin, zotero, Paper } = createHost();
		const paper = new Paper(1);
		const commands = new Map();
		const collect = menus => {
			for (const menu of menus) {
				if (menu.onCommand) commands.set(menu.l10nID, menu.onCommand);
				collect(menu.menus || []);
			}
		};
		zotero.MenuManager = { registerMenu(options) {
			collect(options.menus);
			return options.menuID;
		} };
		zotero.ItemPaneManager = { registerSection(options) {
			commands.set("section", () => options.sectionButtons[0].onClick({ item: paper, doc: null }));
			return options.paneID;
		} };
		plugin.rootURI = "resource://test/";
		plugin.registerMenus();
		plugin.registerSection();
		plugin.openGraph = async () => { throw new Error("The collection no longer exists."); };
		plugin.clearCache = async () => { throw new Error("The cache could not be cleared."); };
		const event = { target: { ownerDocument: { defaultView: { ZoteroPane: { getCollectionTreeRows: () => [] } } } } };
		const context = { items: [paper], collectionTreeRows: [] };
		const started = [
			"citation-graph-menu-open-selection", "citation-graph-menu-open-items", "citation-graph-collection-open",
			"citation-graph-item-focus", "citation-graph-item-open", "section", "citation-graph-menu-clear-cache"
		];
		// Zotero drops the promise of a command, so a rejection would go unreported.
		for (const id of started) assert.equal(await commands.get(id)(event, context), undefined, id);
		assert.deepEqual(errors.splice(0).map(error => error.message), [
			...Array(6).fill("The collection no longer exists."), "The cache could not be cleared."
		]);
	},

	async "a PDF is handed to the page without a second copy"() {
		const { plugin } = createHost();
		const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
		const sent = [];
		const page = { postMessage: (message, origin, transfer) => sent.push({ message, transfer }) };
		const host = { pdf: async () => ({ bytes, version: "v1" }), thumb: async () => bytes, pdfVersion: async () => "v1" };
		const frame = { contentWindow: page, contentDocument: { documentURI: plugin.PAGE }, _cgHost: host };
		const call = method => plugin.handleMessage({ source: page, data: { cg: "call", id: method, method, args: [] } }, frame);
		for (const method of ["pdf", "thumb", "pdfVersion"]) await call(method);
		const [pdf, thumb, version] = sent;
		assert.equal(pdf.message.result.bytes, bytes);
		assert.equal(pdf.transfer.length, 1);
		assert.equal(pdf.transfer[0], bytes.buffer, "the buffer moves with the reply");
		assert.ok(!thumb.transfer?.length && !version.transfer?.length, "small replies are copied");

		// A window that cannot take the buffer over still gets its answer.
		page.postMessage = (message, origin, transfer) => {
			if (transfer?.length) throw new Error("The buffer could not be transferred.");
			sent.push({ message });
		};
		await call("pdf");
		assert.equal(sent[3].message.result.bytes, bytes);
		assert.deepEqual(errors.splice(0).map(error => error.message), ["The buffer could not be transferred."]);
	},

	async "the page cannot choose what kind of file it exports"() {
		const { plugin } = createHost();
		const saved = [];
		plugin.saveFile = async (win, name) => saved.push(name);
		plugin.snapshot = () => new Uint8Array();
		const host = plugin.makeHost("tab", { scope: library, iframe: { ownerDocument: { defaultView: {} } } });
		for (const name of ["Methods-papers.csv", "citation-graph-recovery.json", "Links.CSV", "run.command", "page.html", ""]) {
			await host.exportText(name, "text");
		}
		for (const name of ["Methods-graph.png", "Methods-graph.svg", undefined]) await host.exportImage(name);
		assert.deepEqual(saved, [
			"Methods-papers.csv", "citation-graph-recovery.json", "Links.CSV", "run.command.csv", "page.html.csv", "citation-graph.csv",
			"Methods-graph.png", "Methods-graph.svg.png", "citation-graph.png"
		]);
	},

	async "a later selection cancels navigation before switching libraries"() {
		const { plugin, model, Paper } = createHost();
		new Paper(1);
		const destination = new Paper(2);
		const entry = { itemIDs: new Set(["1"]), selected: ["1"], selectionToken: 1 };
		const host = plugin.makeHost("first", entry);
		const request = deferred();
		model.neighbours = () => request.promise;
		let opened = 0;
		plugin.showFromGraph = () => { opened++; return true; };
		const pending = host.navigate("1", "paper", "2", true);
		entry.selected = ["3"];
		entry.selectionToken++;
		request.resolve({ cites: [destination], citedBy: [] });
		assert.equal(await pending, false);
		assert.equal(opened, 0);
		entry.selected = ["1"];
		assert.equal(await host.navigate("1", "paper", "2", true), true);
		assert.equal(opened, 1);
	},

	async "switching tabs during a citation scan cannot steal focus back"() {
		const { plugin, model, Paper } = createHost();
		new Paper(1);
		const destination = new Paper(2);
		const tabs = { selectedID: "graph" };
		const entry = { tabID: "graph", win: { Zotero_Tabs: tabs }, itemIDs: new Set(["1"]), selected: ["1"] };
		const host = plugin.makeHost("graph", entry);
		const request = deferred();
		model.neighbours = () => request.promise;
		plugin.showFromGraph = () => { throw Error("opened a different library tab"); };
		const pending = host.navigate("1", "paper", "2", true);
		tabs.selectedID = "another-tab";
		request.resolve({ cites: [destination], citedBy: [] });
		assert.equal(await pending, false);
	},

	async "a second request from the same paper supersedes the first"() {
		const { plugin, model, Paper } = createHost();
		new Paper(1);
		const destinations = [new Paper(2), new Paper(3)];
		const entry = { itemIDs: new Set(["1"]), selected: ["1"], selectionToken: 1 };
		const host = plugin.makeHost("first", entry);
		const slow = deferred();
		const links = { cites: destinations, citedBy: [] };
		model.neighbours = () => slow.promise;
		const opened = [];
		plugin.showFromGraph = (tab, sourceID, itemID) => { opened.push(itemID); return true; };
		const older = host.navigate("1", "paper", "2", true);
		model.neighbours = async () => links;
		assert.equal(await host.navigate("1", "paper", "3", true), true);
		slow.resolve(links);
		assert.equal(await older, false);
		assert.deepEqual(opened, [3]);
	},

	async "a queued collection write rechecks membership before saving"() {
		const { plugin, zotero, Paper, collection } = createHost();
		const parent = collection("Methods");
		parent.isEditable = () => true;
		new Paper(1, [parent]);
		zotero.Libraries.get = () => ({ editable: true });
		const host = plugin.makeHost("first", { scope: { type: "collection", id: parent.id } });
		await host.getGraph();

		// Another writer removes the paper before the graph gets its turn.
		const saved = [];
		zotero.DB = { executeTransaction(write) {
			parent.items.pop();
			return write();
		} };
		zotero.Collection = class {
			async save() { saved.push(this.name); }
			async addItems(ids) { saved.push(...ids); }
		};
		await assert.rejects(host.makeCollection("Selection", ["1"]), /collection changed/);
		assert.deepEqual(saved, []);

		// A fresh attempt can succeed once the parent includes the paper again.
		parent.items.push(1);
		zotero.DB.executeTransaction = write => write();
		await host.makeCollection("Selection", ["1"]);
		assert.deepEqual(saved, ["Selection", 1]);
	},

	async "notifications are coalesced within their originating libraries"() {
		const { context, plugin, zotero, Paper } = createHost();
		new Paper(1);
		new Paper(2, [], { libraryID: 2 });
		const refreshed = [];
		const addTab = libraryID => {
			const iframe = { contentWindow: { postMessage() { refreshed.push(libraryID); } }, _cgHost: {} };
			const entry = { libraryID, iframe, overviewIndex: {} };
			plugin._tabs.set(libraryID, entry);
			return entry;
		};
		const first = addTab(1), other = addTab(2);
		let notify, runTimer;
		zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
		context.setTimeout = fn => { runTimer = fn; };
		plugin.registerNotifier();
		notify("modify", "item", [1]);
		assert.equal(first.overviewIndex, null);
		assert.ok(other.overviewIndex);
		notify("add", "item-tag", ["1-9"]);
		runTimer();
		assert.deepEqual(refreshed, [1]);
		refreshed.length = 0;
		notify("modify", "item", [1]);
		notify("modify", "item", [2]);
		runTimer();
		assert.deepEqual(refreshed, [1, 2]);
		refreshed.length = 0;
		notify("delete", "item", [99]);
		runTimer();
		assert.deepEqual(refreshed, [1, 2], "unknown sources need a full refresh");
	},

	async "annotation edits and indexed PDFs leave the graphs alone"() {
		const { context, plugin, zotero, items, Paper } = createHost();
		new Paper(1, [], { isAnnotation: () => false });
		const addChild = (id, annotation) => items.set(id, { id, libraryID: 1, isAnnotation: () => annotation });
		const attachment = 20, note = 21, highlight = 30, comment = 31, erased = 32, unloaded = 33;
		for (const id of [attachment, note]) addChild(id, false);
		for (const id of [highlight, comment]) addChild(id, true);
		items.set(unloaded, { id: unloaded, libraryID: 1, isAnnotation() { throw Error("not yet loaded"); } });
		let refreshes = 0;
		const forwarded = [];
		const reader = { async notify(event, ids) { forwarded.push([event, ...ids].join(" ")); } };
		const iframe = { contentWindow: { postMessage() { refreshes++; } }, _cgHost: {} };
		const entry = { scope: library, libraryID: 1, iframe, reader };
		plugin._tabs.set("tab", entry);
		let notify, timer;
		zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
		context.setTimeout = fn => (timer = fn);
		context.clearTimeout = fn => { if (timer === fn) timer = null; };
		plugin.registerNotifier();
		const refreshesAfter = (...notification) => {
			refreshes = 0;
			timer = null;
			entry.overviewIndex = {};
			notify(...notification);
			timer?.();
			// A search page in flight is cancelled only when a refresh follows to request it again.
			assert.equal(entry.overviewIndex === null, refreshes === 1, notification.join(" "));
			return refreshes;
		};

		const quiet = [
			["modify", "item", [highlight]], ["add", "item", [highlight, comment]],
			["index", "item", [attachment]], ["refresh", "item", [attachment]], ["refresh", "item", [1]],
			["refresh", "collection", [7]]
		];
		for (const notification of quiet) assert.equal(refreshesAfter(...notification), 0, notification.join(" "));

		// Whatever can change a paper, its counts, its PDF or its place in a collection.
		const visible = [
			["add", "item", [1]], ["modify", "item", [1]], ["modify", "item", [highlight, 1]], ["modify", "item", [unloaded]],
			["add", "item", [note]], ["modify", "item", [note]], ["add", "item", [attachment]], ["modify", "item", [attachment]],
			["trash", "item", [1]], ["trash", "item", [highlight]], ["delete", "item", [erased]], ["delete", "item", [1]],
			// All Zotero sends when a download has put a PDF on disk, where the Desk reads it.
			["redraw", "item", [attachment]], ["redraw", "item", [1]], ["redraw", "item", []],
			["add", "collection-item", ["7-1"]], ["remove", "collection-item", ["7-1"]],
			["add", "item-tag", ["1-9"]], ["modify", "item-tag", ["1-9"]], ["remove", "item-tag", ["1-9"]],
			["add", "collection", [7]], ["modify", "collection", [7]]
		];
		for (const notification of visible) assert.equal(refreshesAfter(...notification), 1, notification.join(" "));

		// The Reader still hears about every item, in order.
		const itemEvents = [...quiet, ...visible].filter(([, type]) => type === "item");
		assert.deepEqual(forwarded, itemEvents.map(([event, , ids]) => [event, ...ids].join(" ")));

		// Zotero saves an attachment each time its PDF is read. Views take from an
		// attachment whose it is, whether it is there and its file, nothing else.
		const pdf = {
			id: 40, libraryID: 1, parentID: 1, deleted: false, attachmentContentType: "application/pdf",
			attachmentLinkMode: 0, attachmentPath: "storage:paper.pdf", isAnnotation: () => false, isAttachment: () => true
		};
		items.set(pdf.id, pdf);
		assert.equal(refreshesAfter("modify", "item", [pdf.id]), 1, "an attachment seen for the first time");
		pdf.attachmentLastRead = 1798632000;
		assert.equal(refreshesAfter("modify", "item", [pdf.id]), 0, "read again");
		assert.equal(refreshesAfter("modify", "item", [pdf.id, highlight]), 0, "read and annotated");
		assert.equal(refreshesAfter("modify", "item", [pdf.id, 1]), 1, "read while its paper changed");
		for (const [field, value] of [["parentID", 2], ["deleted", true], ["attachmentPath", "storage:other.pdf"], ["attachmentLinkMode", 2]]) {
			pdf[field] = value;
			assert.equal(refreshesAfter("modify", "item", [pdf.id]), 1, field + " changed");
			assert.equal(refreshesAfter("modify", "item", [pdf.id]), 0, field + " settled");
		}
		assert.equal(refreshesAfter("add", "item", [pdf.id]), 1, "a new attachment always counts");
		// The plugin's own reader says which file it is about to report as read.
		const other = { ...pdf, id: 41 };
		items.set(other.id, other);
		plugin.attachmentRead(other);
		assert.equal(refreshesAfter("modify", "item", [other.id]), 0, "marked as read by the pane");
		forwarded.length = 0;

		// A quiet notification neither cancels nor postpones a refresh that is already due.
		refreshes = 0;
		notify("modify", "item", [1]);
		const due = timer;
		notify("modify", "item", [comment]);
		notify("index", "item", [attachment]);
		assert.equal(timer, due);
		timer();
		assert.equal(refreshes, 1);
	},

	async "a jump to a paper reaches a tab whose page is still loading"() {
		const { plugin } = createHost();
		const posted = [];
		const style = { fontSize: "13px", fontFamily: "sans-serif" };
		const ownerDocument = { documentElement: { getAttribute: () => null }, defaultView: { getComputedStyle: () => style } };
		// Messages are built in the plugin's realm. Compare them as the page receives them.
		const iframe = { ownerDocument, contentWindow: { postMessage: message => posted.push(JSON.stringify(message)) } };
		const entry = { key: JSON.stringify(library), scope: library, iframe, pane: {} };
		plugin._tabs.set("restored", entry);
		const host = plugin.makeHost("restored", entry);

		// Until the page reports ready it has no listener, so a message would be lost.
		assert.equal(await plugin.openGraph(library, { focus: "7", select: false }), "restored");
		assert.deepEqual(posted, []);
		assert.equal(host.getSettings().focus, "7", "the page's first request carries the jump");
		assert.equal(entry.detail, true, "and opens the graph that shows the paper");

		iframe._cgReady = true;
		await plugin.openGraph(library, { focus: "8", select: false });
		assert.deepEqual(posted.map(JSON.parse), [{ cg: "select", ids: ["8"], centre: true }]);
	},

	async "a tab follows the name of its collection"() {
		const { plugin, collection, Paper } = createHost();
		const methods = collection("Methods");
		new Paper(1, [methods]);
		const renamed = [];
		const win = { Zotero_Tabs: { rename: (id, title) => renamed.push([id, title]) } };
		const entry = { tabID: "tab", title: "Methods", win, scope: { type: "collection", id: methods.id } };
		const host = plugin.makeHost("tab", entry);
		await host.getGraph();
		assert.deepEqual(renamed, [], "an unchanged name leaves the tab alone");
		methods.name = "Methods and data";
		await host.getGraph();
		await host.getGraph("overview");
		assert.deepEqual(renamed, [["tab", "Methods and data"]]);

		// A Zotero without Zotero_Tabs.rename keeps the title the tab opened with.
		delete win.Zotero_Tabs.rename;
		methods.name = "Results";
		assert.equal(JSON.parse(await host.getGraph("detail")).name, "Results");
	},

	async "a tab closes when its own collection is deleted or moved to the trash"() {
		const { plugin, zotero, collection, Paper } = createHost();
		const prefs = new Map();
		zotero.Prefs = { get: name => prefs.get(name), set: (name, value) => prefs.set(name, value) };
		const parent = collection("Methods"), child = collection("Surveys", parent), kept = collection("Kept");
		const erased = collection("Erased");
		new Paper(1, [child]);
		new Paper(2, [kept, erased]);

		const closers = new Map();
		const win = { removeEventListener() {}, Zotero_Tabs: {
			add({ onClose }) {
				const tab = { id: "tab-" + (closers.size + 1) };
				closers.set(tab.id, onClose);
				return tab;
			},
			close(id) {
				const onClose = closers.get(id);
				closers.delete(id);
				onClose();
			}
		} };
		plugin.buildTab = (owner, tab, scope) => ({ tabID: tab.id, win: owner, scope, iframe: {} });
		plugin.attachHost = () => {};
		const ofCollection = ({ id }) => ({ type: "collection", id });
		const selection = { type: "items", libraryID: 1, itemIDs: [1] };
		const scopes = [ofCollection(parent), ofCollection(child), ofCollection(kept), ofCollection(erased), library, selection];
		for (const scope of scopes) await plugin.openGraph(scope, { win, select: false });
		const open = () => Array.from(plugin._tabs.values(), entry => entry.scope);
		const remembered = () => JSON.parse(prefs.get("citationgraph.openTabs"));
		let notify;
		zotero.Notifier = { registerObserver(observer) { notify = observer.notify; } };
		plugin.registerNotifier();

		// Zotero moves the subcollections to the trash too, and names only the parent.
		const [parentTab, childTab] = plugin._tabs.values();
		parent.deleted = child.deleted = true;
		notify("trash", "collection", [parent.id]);
		assert.deepEqual(open(), scopes.slice(2), "a selection, a library and other collections stay");
		assert.ok(parentTab.closed && childTab.closed, "closed tabs give up their papers");
		assert.equal(closers.size, 4);
		assert.deepEqual(remembered(), scopes.slice(2), "the next session does not reopen them");

		const collections = zotero.Collections.get;
		zotero.Collections.get = id => id !== erased.id && collections(id);
		notify("delete", "collection", [erased.id]);
		assert.deepEqual(open(), [scopes[2], library, selection]);
		assert.deepEqual(remembered(), open());

		// The papers of a deleted selection are gone as well, but that tab keeps its Desk.
		notify("delete", "item", [1]);
		notify("modify", "collection", [kept.id]);
		assert.equal(plugin._tabs.size, 3);
		clearTimeout(plugin._refreshTimer);
	},

	async "closing a tab stops outstanding attachment requests"() {
		const { plugin, Paper, counters } = createHost();
		const entry = { scope: library };
		// The tab closes while the first batch of sixteen papers asks for its PDFs.
		const withPDF = { numAttachments: () => 1 };
		new Paper(1, [], { ...withPDF, async getBestAttachment() {
			counters.attachments++;
			entry.closed = true;
			return null;
		} });
		for (let id = 2; id <= 100; id++) new Paper(id, [], withPDF);
		const host = plugin.makeHost("first", entry);
		assert.equal(JSON.parse(await host.getGraph("detail")), null);
		assert.equal(counters.attachments, 16, "later batches are never requested");
	}
};

for (const [description, test] of Object.entries(scenarios)) {
	errors.length = 0;
	try {
		await test();
		assert.deepEqual(errors.map(String), [], "the host logged an error nobody expected");
		console.log("ok - " + description);
	}
	catch (error) {
		console.error("failed - " + description, String(error).slice(0, 300));
		process.exitCode = 1;
	}
}
