/* Each seed starts and ends on the same paper in the library graph. Choose the
 * order and targets before the first event. A slow PDF or a delayed tab change
 * cannot consume a random number or change any subsequent choice. Replay
 * one sequence with CG_SEED_START=<seed> CG_SEED_COUNT=1 in zotero-test.mjs. */
/* global IOUtils, Services, Zotero */
/* exported scenario */

function sequencePlan(seed) {
	let state = seed;
	const draw = count => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor(count * state / 4294967296);
	};
	const shuffle = array => {
		for (let end = array.length - 1; end > 0; end--) {
			const index = draw(end + 1);
			[array[end], array[index]] = [array[index], array[end]];
		}
		return array;
	};
	const step = (kind, options) => ({ kind, ...options });
	const row = paper => step("selectList", { paper });
	const move = reset => shuffle(["drag", "resize"]).map(kind => step(kind, {
		dx: reset ? 0 : 20 + draw(36), dy: reset ? 0 : 16 + draw(24)
	}));
	// Fixture indices are stable across profiles, unlike Zotero keys. Use a
	// different target for each selection, including papers without a PDF.
	const papers = shuffle([13, 16, 17, 18]);
	const layer = ["citation", "coupling"][draw(2)];
	const trips = shuffle([
		[step("timeline"), step("selectTimeline", { paper: draw(2) ? 14 : 15 }), step("graph")],
		[step("closePDF"), row(8 + draw(5)), step("openPDF")],
		[row(papers[0]), step("clear"), step("startLookup"), step("cancelLookup"), step("dismissLookup")],
		[step("child"), row(1 + draw(4)), step("parent")],
		[step("closePanel", { toolbar: !!draw(2) }), step("openPanel")],
		[step("canvas"), step("selectCanvas", { paper: 0 }), ...move(false),
			step("openTab"), ...move(true), step("closeTab"), step("returnToGraph")],
		[step("openTab"), step("edit", { layer }), step("closeTab")],
		[step("newWindow"), step("otherTab"), step("edit", { layer }), step("focusFirst"),
			step("focusSecond"), step("closeTab"), step("closeWindow")]
	]);
	// Let layout and theme changes interrupt other work, including a lookup
	// or an edit in a second window. The two layout controls live in the panel.
	const actions = trips.flat();
	const insert = (kind, slots) => actions.splice(slots[draw(slots.length)], 0, step(kind));
	const panelSlots = () => {
		let atPanel = true;
		return actions.flatMap(({ kind }, index) => {
			if (["openTab", "newWindow", "closePanel"].includes(kind)) atPanel = false;
			if (["returnToGraph", "closeWindow", "openPanel"].includes(kind)) atPanel = true;
			return atPanel ? [index + 1] : [];
		});
	};
	for (let turn = 0; turn < 2; turn++) {
		insert("layout", panelSlots());
		insert("theme", actions.map((_, index) => index));
	}
	return [...actions, step("selectGraph", { paper: 7 })];
}

// Keep the real resolver, retry rules and cancellation path. Suspend only its
// transport so the next action can reliably cancel a request in flight.
function holdCatalogueRequests() {
	const request = Zotero.HTTP.request;
	const pending = new Set();
	let cancelled = 0;
	Zotero.HTTP.request = function (method, url, options) {
		if (!/^https?:\/\/api\.(openalex|semanticscholar)\.org\//i.test(String(url))) {
			return request.apply(this, arguments);
		}
		return new Promise((resolve, reject) => {
			const cancel = () => {
				pending.delete(cancel);
				cancelled++;
				reject(new Error("Cancelled"));
			};
			pending.add(cancel);
			options.cancellerReceiver(cancel);
		});
	};
	return {
		get pending() { return pending.size; },
		get cancelled() { return cancelled; },
		restore() {
			for (const stop of pending) stop();
			Zotero.HTTP.request = request;
		}
	};
}

class Sequence {
	constructor(dev, { items, collection }, { view, panel, library }, requests) {
		Object.assign(this, { dev, plugin: dev.plugin, win: dev.win, requests, items, collection, view, panel, library });
		this.table = this.view.itemsView;
		this.home = this.win.Zotero_Tabs.selectedID;
		this.dark = this.win.matchMedia("(prefers-color-scheme: dark)");
		this.childCollection = Zotero.Collections.get(this.items[1].getCollections()[0]);
		this.expectedLayers = {};
	}

	// Wait on the specific transition, including editor handoff. Poll once
	// per frame so even a short-lived busy state can be checked.
	async wait(label, condition, timeout = 10000) {
		const deadline = Date.now() + timeout;
		do {
			const result = await condition();
			if (result) return result;
			await this.dev.wait(16);
		} while (Date.now() < deadline);
		const entry = this.panel.activeEntry;
		const state = {
			row: this.table.getSelectedItems()[0]?.id,
			paper: this.library.reader?.paper?.id,
			pdf: this.library.reader?.displayed,
			panel: entry?.activeView,
			tab: this.tab,
			active: this.win.Zotero_Tabs.selectedID,
			other: this.other?.Zotero_Tabs?.selectedID
		};
		throw Error("Timed out waiting for " + label + ": " + JSON.stringify(state));
	}

	page(entry) {
		return entry?.iframe && this.dev.frame(entry.iframe).page?.CitationGraphPage?.app;
	}

	async ready(source, view, count) {
		return this.wait(view + " editor of " + count + " papers", () => {
			const entry = source();
			if (!entry || entry.closed || entry.suspended || !this.plugin.editors.edits(entry)) return false;
			const app = this.page(entry);
			if (!entry.iframe._cgReady || !app?.view || app.state?.view !== view || app.nodes.length !== count) return false;
			if (entry.libraryPane && entry.activeView !== view) return false;
			if (view === "desk" && !app.view.canvas?.cards.length) return false;
			return entry;
		});
	}

	async graphEditor() {
		const entry = await this.ready(() => this.panel.entry, "graph", this.items.length);
		if (entry.scope.id !== this.collection.id) throw Error("The graph left its collection");
		this.checkLayers(this.page(entry).state);
		return entry;
	}

	checkLayers(state) {
		for (const [layer, expected] of Object.entries(this.expectedLayers)) {
			if (state.layers[layer] !== expected) throw Error("Lost edit of " + layer + ", expected " + expected);
		}
	}

	// One throwaway board for the whole run. Both card edits make the round
	// trip from panel to tab and back to the original geometry in the panel.
	async prepareBoard() {
		const board = await this.plugin.boards.create(this.collection.libraryID, "Reading queue");
		await this.dev.paneCanvas(this.panel, board);
		await this.plugin.addToBoard(board, [this.items[0]], this.win);
		const entry = await this.ready(() => this.panel.canvas, "desk", 1);
		this.initial = this.geometry(entry);
		this.expected = this.initial;
		await this.returnToGraph();
	}

	async run(seed) {
		const actions = sequencePlan(seed);
		if (actions.length !== 40) throw Error("Expected 40 actions per seed");
		const started = Date.now();
		const trace = { seed, actions, completed: 0 };
		this.dev.report.sequence = trace;
		for (const [index, action] of actions.entries()) {
			const label = "seed " + seed + " · " + (index + 1) + "/40 · " + action.kind;
			await this.dev.action(label, async () => {
				await this[action.kind](action);
				// Record only simple values. No page or window is kept alive by the log.
				action.paperID = this.table.getSelectedItems()[0]?.id ?? null;
				action.dark = this.dark.matches;
				action.layout = this.panel.layout.effectiveLayout;
			});
			trace.completed++;
		}
		trace.elapsedMs = Date.now() - started;
		this.dev.ok("seed " + seed, trace);
		delete this.dev.report.sequence;
	}

	async selection(paper) {
		const { id } = this.items[paper];
		await this.wait("selection of sample " + paper, () => {
			const rows = this.table.getSelectedItems();
			if (rows.length !== 1 || rows[0].id !== id) return false;
			const app = this.page(this.panel.activeEntry);
			if (this.panel.table && !(app?.selected.size === 1 && app.selected.has(String(id)))) return false;
			const reader = this.library.reader;
			return !reader || reader.paper?.id === id && (this.items[paper].getAttachments().length
				? reader.displayed === id : !reader.message.hidden && !reader.displayed);
		});
	}

	async selectList({ paper }) {
		await this.table.selectItem(this.items[paper].id);
		await this.selection(paper);
	}

	async clear() {
		this.table.selection.clearSelection();
		await this.wait("empty selection", () => !this.table.getSelectedItems().length
			&& this.page(this.panel.entry)?.selected.size === 0);
	}

	pointer(element, dx = 0, dy = 0) {
		const rect = element.getBoundingClientRect();
		const frame = element.ownerDocument.defaultView;
		const point = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
		const dispatch = type => element.dispatchEvent(new frame.PointerEvent(type, {
			bubbles: true, cancelable: true, button: 0, pointerId: 7, ...point
		}));
		dispatch("pointerdown");
		if (dx || dy) {
			point.clientX += dx;
			point.clientY += dy;
			dispatch("pointermove");
		}
		dispatch("pointerup");
	}

	// Match the actual pixel Gecko receives, both in the outer window and
	// inside the drawing. A label or an overlay can cover a visible dot.
	nodePoint(iframe, id) {
		const doc = iframe.contentDocument;
		const circle = doc.querySelector('.node[data-item="' + id + '"] circle.body');
		const rect = circle?.getBoundingClientRect();
		if (!rect?.width) return null;
		const frame = iframe.getBoundingClientRect();
		const x = Math.round(frame.left + rect.left + rect.width / 2);
		const y = Math.round(frame.top + rect.top + rect.height / 2);
		if (iframe.ownerDocument.elementFromPoint(x, y) !== iframe) return null;
		const hit = doc.elementFromPoint(x - frame.left, y - frame.top);
		return hit?.closest(".node")?.dataset.item === id ? { x, y } : null;
	}

	async targetPaper(id) {
		let previous;
		return this.wait("visible dot for item " + id, () => {
			// Returning from Canvas can restore a different camera or replace
			// the view after the first frame. Follow the live drawing each time.
			const entry = this.panel.entry;
			const view = this.page(entry)?.view;
			const ready = view?.svg?.getBoundingClientRect().width && view.viewport?._raf == null;
			const point = ready && this.nodePoint(entry.iframe, id);
			const stable = point && point.x === previous?.x && point.y === previous?.y;
			previous = point;
			if (stable) return point;
			if (ready && !point) {
				// Timeline only mounts columns near its scroll position.
				if (view.panel) view.panel.reveal(id, false);
				else view.centre(id);
			}
			return false;
		});
	}

	async selectGraph(action) {
		const { id } = this.items[action.paper];
		// Native mouse events create a real pointer that the SVG can capture.
		// A constructed PointerEvent has no corresponding pointer in Gecko.
		action.point = await this.targetPaper(String(id));
		const { x, y } = action.point;
		const win = this.win;
		for (const type of ["mousedown", "mouseup"]) {
			if (win.synthesizeMouseEvent) {
				win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1, inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE }, { isDOMEventSynthesized: true });
			}
			else win.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
		}
		await this.selection(action.paper);
	}

	async selectTimeline(action) {
		await this.selectGraph(action);
	}

	async showView(name) {
		this.panel.entry.iframe.contentDocument.querySelector('.views [data-view="' + name + '"]').click();
		await this.ready(() => this.panel.entry, name, this.items.length);
	}

	timeline() { return this.showView("timeline"); }
	graph() { return this.showView("graph"); }

	async child() {
		await this.view.collectionsView.selectCollection(this.childCollection.id);
		const count = this.items.filter(item => item.getCollections().includes(this.childCollection.id)).length;
		const entry = await this.ready(() => this.panel.entry, "graph", count);
		if (entry.scope.id !== this.childCollection.id) throw Error("Wrong subcollection");
	}

	async parent() {
		await this.view.collectionsView.selectCollection(this.collection.id);
		await this.graphEditor();
	}

	toggle(selector) {
		const toolbar = this.view.getElement?.("zotero-items-toolbar") || this.win.document.getElementById("zotero-items-toolbar");
		toolbar.querySelector(selector).dispatchEvent(new this.win.Event("command", { bubbles: true }));
	}

	async closePanel({ toolbar }) {
		if (toolbar) this.toggle(".citation-graph-tb");
		else this.panel.layout.root.querySelector(".cg-library-close").click();
		await this.wait("panel closed", () => !this.panel.entry && !this.panel.canvas && !this.panel.layout.root);
	}

	async openPanel() {
		this.toggle(".citation-graph-tb");
		await this.graphEditor();
	}

	async closePDF() {
		this.toggle(".citation-graph-tb-pdf");
		await this.wait("PDF closed", () => !this.library.reader);
	}

	async openPDF() {
		const item = this.table.getSelectedItems()[0];
		this.toggle(".citation-graph-tb-pdf");
		await this.wait("PDF open", () => this.library.reader?.displayed === item.id);
	}

	async layout() {
		const layout = this.panel.layout;
		const target = layout.layout === "beside" ? "below" : "beside";
		layout.root.querySelector(".cg-" + target).click();
		await this.wait(target, () => layout.layout === target);
	}

	async theme() {
		const dark = !this.dark.matches;
		for (const pref of ["browser.theme.toolbar-theme", "layout.css.prefers-color-scheme.content-override"]) {
			Services.prefs.setIntPref(pref, dark ? 0 : 1);
		}
		await this.wait("theme change", () => this.dark.matches === dark);
	}

	async startLookup() {
		const doc = this.panel.entry.iframe.contentDocument;
		const button = await this.wait("lookup offered", () => {
			const link = doc.getElementById("status-lookup");
			return link?.getBoundingClientRect().width && link;
		});
		this.beforeCancel = this.requests.cancelled;
		button.click();
		await this.wait("request and progress", () => this.requests.pending && doc.getElementById("status-note").dataset.tone === "busy"
			&& !doc.querySelector(".note-meter").hidden);
	}

	async cancelLookup() {
		const doc = this.panel.entry.iframe.contentDocument;
		doc.getElementById("note-close").click();
		await this.wait("lookup cancelled", () => !this.requests.pending && this.requests.cancelled > this.beforeCancel
			&& doc.getElementById("status-note").dataset.tone === "done" && doc.querySelector(".note-text").textContent === "Lookup cancelled"
			&& doc.querySelector(".note-meter").hidden && !doc.getElementById("tb-lookup").disabled);
	}

	async dismissLookup() {
		const doc = this.panel.entry.iframe.contentDocument;
		doc.getElementById("note-close").click();
		await this.wait("lookup available again", () => doc.getElementById("status-note").hidden
			&& doc.getElementById("status-lookup")?.getBoundingClientRect().width);
	}

	// Check the card on screen and the file the next editor will read.
	card(entry) {
		const cards = this.page(entry).view.canvas.cards;
		if (cards.length !== 1 || cards[0].key !== this.items[0].key) throw Error("Canvas lost its paper");
		return cards[0];
	}

	geometry(entry) {
		const { x, y, w, h } = this.card(entry);
		return { x, y, w, h };
	}

	async checkCanvas(entry) {
		const stored = await IOUtils.readJSON(this.plugin.editors.file(entry));
		const cards = stored.desk.canvas.cards;
		const live = this.geometry(entry);
		if (cards.length !== 1 || cards[0].key !== this.items[0].key) throw Error("Wrong paper on disk");
		for (const [field, expected] of Object.entries(this.expected)) {
			if (live[field] !== expected || cards[0][field] !== expected) {
				throw Error("Lost card " + field + ": expected " + expected + ", got " + live[field] + " on screen and " + cards[0][field] + " on disk");
			}
		}
	}

	async canvas() {
		this.panel.layout.tabs.buttons.canvas.click();
		await this.checkCanvas(await this.ready(() => this.panel.canvas, "desk", 1));
	}

	async returnToGraph() {
		this.panel.layout.tabs.buttons.graph.click();
		await this.graphEditor();
	}

	async selectCanvas({ paper }) {
		const doc = this.panel.canvas.iframe.contentDocument;
		const card = await this.wait("paper card", () => doc.querySelector(".scratch-paper header"));
		this.pointer(card);
		await this.selection(paper);
	}

	changeCard(action, horizontal, vertical, handle) {
		const entry = this.tab ? this.plugin._tabs.get(this.tab) : this.panel.canvas;
		const doc = entry.iframe.contentDocument;
		const before = this.geometry(entry);
		for (const [field, expected] of Object.entries(this.expected)) {
			if (before[field] !== expected) throw Error("The card lost its previous " + field);
		}
		const x = this.initial[horizontal] + action.dx;
		const y = this.initial[vertical] + action.dy;
		const scale = this.page(entry).view.canvas.viewport.t.k;
		this.pointer(doc.querySelector(".scratch-paper " + handle), (x - before[horizontal]) * scale, (y - before[vertical]) * scale);
		// Mouse coordinates are rounded by Gecko before the board converts them to world units.
		const after = this.geometry(entry);
		const tolerance = Math.ceil(1 / scale);
		if (Math.abs(after[horizontal] - x) > tolerance || Math.abs(after[vertical] - y) > tolerance) {
			throw Error("Card did not reach " + [x, y] + ": " + JSON.stringify(after));
		}
		this.expected = { ...this.expected, [horizontal]: after[horizontal], [vertical]: after[vertical] };
		action.geometry = after;
	}

	drag(action) { this.changeCard(action, "x", "y", "header"); }
	resize(action) { this.changeCard(action, "w", "h", ".scratch-resize"); }

	async openTab() {
		const canvas = this.panel.tab === "canvas";
		this.panel.layout.openButton.click();
		const tabs = this.win.Zotero_Tabs;
		this.tab = await this.wait("new tab", () => this.plugin._tabs.has(tabs.selectedID) && tabs.selectedID);
		const source = () => this.plugin._tabs.get(this.tab);
		if (canvas) await this.checkCanvas(await this.ready(source, "desk", 1));
		else await this.ready(source, "graph", this.items.length);
	}

	async edit(action) {
		const entry = this.plugin._tabs.get(this.tab);
		const app = this.page(entry);
		this.checkLayers(app.state);
		const control = entry.iframe.contentDocument.querySelector('[data-layer="' + action.layer + '"]');
		if (!control || control.disabled) throw Error("No checkbox for " + action.layer);
		action.checked = !app.state.layers[action.layer];
		control.click();
		this.expectedLayers[action.layer] = action.checked;
		this.checkLayers(app.state);
	}

	async closeTab() {
		const target = this.other || this.win;
		const entry = this.plugin._tabs.get(this.tab);
		const canvas = !!entry.board;
		target.Zotero_Tabs.close(this.tab);
		await this.wait("tab closed", () => !this.plugin._tabs.has(this.tab) && !entry.iframe.isConnected);
		this.tab = null;
		if (this.other) return;
		await this.wait("library in front", () => target.Zotero_Tabs.selectedID === this.home);
		if (canvas) await this.checkCanvas(await this.ready(() => this.panel.canvas, "desk", 1));
		else await this.checkGraphFile(await this.graphEditor());
	}

	async checkGraphFile(entry) {
		const saved = await IOUtils.readJSON(this.plugin.editors.file(entry));
		this.checkLayers(saved);
	}

	async focus(window) {
		window.focus();
		const manager = Services.focus;
		// During startup Gecko can still be bringing the window to the front.
		// Ask it to raise the actual tree if a plain OS focus request was lost.
		const started = Date.now();
		let raised = false;
		const describe = target => target === this.win ? "first" : target === this.other ? "second" : target?.location?.href || "none";
		try {
			await this.wait("window focus", () => {
				if (manager.activeWindow === window) return true;
				if (!raised && Date.now() - started > 300) {
					const view = window.ZoteroPane.libraryView || window.ZoteroPane;
					const tree = this.plugin._libraryPanes.get(view)?.tree;
					const control = tree?.querySelector(".virtualized-table, [tabindex]");
					if (control && window.Zotero_Tabs.selectedID === (view.tabID || "zotero-pane")) {
						manager.setFocus(control, manager.FLAG_RAISE);
					}
					window.focus();
					raised = true;
				}
				return false;
			});
		}
		catch (error) {
			throw Error(error.message + " " + JSON.stringify({
				target: describe(window), active: describe(manager.activeWindow), focus: describe(manager.focusedWindow),
				main: describe(Zotero.getMainWindow()), focused: window.document.hasFocus()
			}));
		}
	}

	async newWindow() {
		// Only Zotero 11 returns the new window. All four versions register it.
		const before = new Set(this.plugin._windows);
		Zotero.openMainWindow();
		this.other = await this.wait("another library window", () => [...this.plugin._windows].find(candidate => {
			if (before.has(candidate) || candidate.closed || !candidate.Zotero_Tabs) return false;
			return (candidate.ZoteroPane?.libraryView || candidate.ZoteroPane)?.itemsView;
		}), 20000);
		await this.focus(this.other);
	}

	async otherTab() {
		this.tab = await this.plugin.openGraph(this.panel.entry.scope, { win: this.other });
		const entry = await this.ready(() => this.plugin._tabs.get(this.tab), "graph", this.items.length);
		if (entry.win !== this.other || !this.panel.entry.suspended) throw Error("Graph did not transfer to the second window");
		this.checkLayers(this.page(entry).state);
	}

	async focusFirst() {
		await this.focus(this.win);
		await this.checkGraphFile(await this.graphEditor());
	}

	async focusSecond() {
		await this.focus(this.other);
		const source = () => this.plugin._tabs.get(this.tab);
		const entry = await this.ready(source, "graph", this.items.length);
		this.checkLayers(this.page(entry).state);
	}

	async closeWindow() {
		const other = this.other;
		other.close();
		await this.wait("second window closed", () => other.closed && !this.plugin._windows.has(other));
		this.other = null;
		await this.focus(this.win);
		await this.checkGraphFile(await this.graphEditor());
	}
}

async function scenario(dev) {
	const requests = holdCatalogueRequests();
	let sequence;
	try {
		const sample = await dev.seed({ pdfDir: dev.plugin.pref("devPDFs", ""), limit: 19 });
		// Leave exactly one paper unresolved so that the graph has both links
		// and a real Look Up action. Cancelling must leave the action available.
		const resolver = dev.plugin.resolver();
		delete resolver._cache.items[resolver.idOf(sample.items[7])];
		resolver.invalidateIndexes();
		await resolver.save();
		const panes = await dev.openLibraryPane(sample.collection, sample.items[7]);
		sequence = new Sequence(dev, sample, panes, requests);
		await sequence.prepareBoard();
		for (let offset = 0; offset < dev.randomCount; offset++) {
			await sequence.run(dev.randomStart + offset);
		}
	}
	finally {
		if (requests.pending) dev.plugin.resolver().cancelLookups();
		requests.restore();
		if (sequence?.other && !sequence.other.closed) sequence.other.close();
		Zotero.Prefs.clear("recursiveCollections");
	}
}
