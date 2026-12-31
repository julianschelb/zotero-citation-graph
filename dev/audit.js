/* Shared checks for user actions in the disposable profile. */
/* global Zotero, Services */
/* exported startAudit */
"use strict";

function startAudit(dev) {
	const audit = new Audit(dev);
	dev.action = audit.action.bind(audit);
	dev.inspectLabels = iframe => inspectLabels(dev, iframe);
	dev.measureLabels = measureLabels;
	dev.use = audit.use.bind(audit);
	audit.start();
	return audit;
}

class Audit {
	constructor(dev) {
		this.dev = dev;
		this.report = Object.assign(dev.report, { actions: [], errors: [], windows: [] });
		this.scopes = new Map();
		this.busy = new Map();
		this.windows = new WeakMap();
		this.painted = new WeakSet();
		this.logError = Zotero.logError;
		this.console = { observe: message => {
			if (message.errorMessage && !(message.flags & 1)) this.error(message.errorMessage, message.sourceName);
		} };
	}

	start() {
		const audit = this;
		Zotero.logError = function (error, ...args) {
			audit.error(error, error?.stack);
			return audit.logError.call(this, error, ...args);
		};
		Services.console.registerListener(this.console);
		Services.ww.registerNotification(this);
		Services.obs.addObserver(this, "http-on-modify-request");
		for (const win of Services.wm.getEnumerator(null)) this.listen(win);
	}

	stop() {
		Zotero.logError = this.logError;
		Services.console.unregisterListener(this.console);
		Services.ww.unregisterNotification(this);
		Services.obs.removeObserver(this, "http-on-modify-request");
		for (const remove of this.scopes.values()) remove();
		if (this.busy.size) this.report.errors.push("Still busy when the scenario ended");
		if (this.report.errors.length) this.dev.fail("action audit", this.report.errors.join("\n"));
	}

	listen(win, page = false) {
		if (!win || this.scopes.has(win)) return;
		const record = event => this.error(event.reason || event.error || event.message, page ? "citationgraph/" : "");
		const events = ["unhandledrejection", "error"];
		const remove = () => {
			for (const name of events) win.removeEventListener(name, record);
			win.removeEventListener("unload", remove);
			this.scopes.delete(win);
		};
		for (const name of events) win.addEventListener(name, record);
		win.addEventListener("unload", remove);
		this.scopes.set(win, remove);
	}

	error(error, source = "") {
		const text = String(error) + " " + (source || error?.stack || "");
		if (this.options?.expectedError && text.includes(this.options.expectedError)) return;
		if (/(?:citation[-_]?graph@|resource:\/\/citationgraph|citation-graph\.xpi|\/citation-graph\/(?:src|content)\/|\[Citation Graph\])/i.test(text) || /^citationgraph\//.test(source)) this.report.errors.push(text.slice(0, 900));
	}

	// Watch native dialogs from creation, including ones that close before
	// the action returns. Network traffic to providers is never allowed.
	observe(subject, topic) {
		if (topic === "http-on-modify-request") {
			if (/(^|\.)(openalex\.org|semanticscholar\.org)$/i.test(subject.URI.host)) {
				subject.cancel(0x804b0002);
				this.report.errors.push("Unstubbed provider request");
			}
			return;
		}
		if (topic !== "domwindowopened") return;
		subject.addEventListener("load", () => {
			this.listen(subject);
			const url = subject.location.href;
			if (/commonDialog|selectDialog/.test(url) && !this.options?.dialog) {
				// Closing a prompt loses its contents. Keep the fixture message and size
				// so a host prompt can be distinguished from a plugin alert on replay.
				const doc = subject.document;
				const message = doc.getElementById("infoBody")?.textContent || doc.getElementById("infoBody")?.value;
				this.measure(subject);
				this.report.errors.push("Unexpected dialog: " + [url, doc.title, message?.slice(0, 360)].filter(Boolean).join(" "));
				subject.close();
			}
			const measure = () => this.measure(subject);
			if (/progressWindow/.test(url)) {
				subject.addEventListener("resize", measure);
				subject.addEventListener("unload", () => subject.removeEventListener("resize", measure), { once: true });
			}
			subject.requestAnimationFrame(measure);
		}, { once: true });
	}

	measure(win) {
		if (win.closed || !win.innerWidth || !win.innerHeight) return;
		const url = win.location.href.split("/").pop();
		const [width, height] = [win.innerWidth, win.innerHeight];
		const size = width + "x" + height;
		if (this.windows.get(win) === size) return;
		this.windows.set(win, size);
		this.report.windows.push({ action: this.report.actions.length, url, width, height });
		if (url.includes("progressWindow") && (width !== 300 || height > 120)) this.report.errors.push("Lookup progress window is " + size);
	}

	async use(id, persona, goal, run) {
		this.goal = id;
		const start = this.report.actions.length;
		await run(this.dev.action);
		if (this.report.actions.length === start) throw Error(id + " did not perform any actions");
		const shot = await this.dev.shot(id, { scale: 1 });
		this.dev.ok(id, { persona, goal, shot, actions: this.report.actions.length - start });
		this.goal = null;
	}

	async action(label, run, options = {}) {
		const started = Date.now();
		const entry = { label, goal: this.goal, ok: false };
		this.report.actions.push(entry);
		this.options = options;
		try {
			const result = await this.dev.finishWithin(30000, run());
			await this.dev.wait(0);
			// A selection can reach the reader and the item pane in different ticks.
			await this.dev.until(() => {
				entry.state = this.inspect();
				return !entry.state.issues.length;
			}, 5000, label + " to settle");
			if (this.report.errors.length) throw Error(this.report.errors.join("\n"));
			entry.ok = true;
			return result;
		}
		catch (error) {
			throw Error(label + ": " + error + " " + (entry.state?.issues.join(", ") || "") + "\n" + (error.stack || ""));
		}
		finally {
			this.options = null;
			entry.elapsedMs = Date.now() - started;
		}
	}

	inspect() {
		const plugin = Zotero.CitationGraph;
		const state = { surfaces: [], controls: 0, issues: [], busy: [] };
		for (const win of Services.wm.getEnumerator(null)) {
			if (win.location.href.includes("progressWindow")) this.measure(win);
		}
		const open = new Set();
		for (const [view, panel] of plugin?._libraryPanes || []) {
			const library = plugin._libraryReaders.get(view);
			if (!panel.tree.isConnected || panel.win.closed) state.issues.push("Detached library view");
			const visible = panel.win.Zotero_Tabs.selectedID === (view.tabID || "zotero-pane");
			for (const entry of [panel.entry, panel.canvas]) {
				if (!entry || entry.closed || !entry.iframe?.isConnected || (visible && entry === panel.activeEntry)) continue;
				this.checkPage(state, entry, this.dev.frame(entry.iframe), "hidden pane", open);
			}
			if (!visible) continue;
			const pane = view.getElement ? view.getElement("zotero-item-pane") : panel.win.document.getElementById("zotero-item-pane");
			const rows = view.itemsView?.getSelectedItems() || [];
			const selected = plugin.topLevel(rows).map(item => item.id);
			const sidebar = pane?.mode === "item" ? pane.querySelector("item-details")?.item?.id : null;
			// The previous release used in a real upgrade has no retained selection.
			const target = library?.paperBesidePDF?.(rows)?.id;
			this.surface(state, panel.activeEntry, library?.reader, selected, sidebar, "list", open, target);
			if (panel.table) this.checkHeader(state, panel.layout.root);
			if (library?.reader) this.checkHeader(state, library.reader.root);
			if (panel.table) this.controls(state, panel.layout.root, ".cg-reader-bar button");
			if (library?.reader) this.controls(state, library.reader.root, ".cg-reader-bar button");
			if (!panel.table && (panel.entry || panel.canvas || panel.layout.root?.isConnected || panel.removeListeners?.length)) {
				state.issues.push("Panel left resources after closing");
			}
		}
		for (const [id, entry] of plugin?._tabs || []) {
			if (!entry.iframe?.isConnected) state.issues.push("Detached tab");
			if (entry.win.Zotero_Tabs.selectedID !== id) {
				if (entry.iframe?.isConnected) this.checkPage(state, entry, this.dev.frame(entry.iframe), "background tab", open);
				continue;
			}
			const sidebar = entry.deck.selectedPanel === entry.details ? entry.details.item?.id : null;
			this.surface(state, entry, entry.reader, entry.selected.map(Number), sidebar, "tab", open);
		}
		for (const subject of this.busy.keys()) if (!open.has(subject)) this.busy.delete(subject);
		return state;
	}

	// A reader can publish the attachment and even a page number while
	// PDF.js still shows a blank frame. All our test sheets have ink.
	paintedPage(reader) {
		const index = reader.native?._internalReader?._state.primaryViewStats?.pageIndex;
		const inner = reader.browser?.contentDocument?.querySelector("iframe");
		const page = inner?.contentDocument?.querySelector('.page[data-page-number="' + (index + 1) + '"] canvas');
		if (!page?.width || !page.height || !page.getBoundingClientRect().width) return false;
		if (this.painted.has(page)) return true;
		const sample = reader.win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		sample.width = sample.height = 64;
		const context = sample.getContext("2d");
		context.drawImage(page, 0, 0, 64, 64);
		const pixels = context.getImageData(0, 0, 64, 64).data;
		let low = 255, high = 0;
		for (let i = 0; i < pixels.length; i += 4) {
			const grey = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
			low = Math.min(low, grey);
			high = Math.max(high, grey);
		}
		if (high - low <= 24) return false;
		this.painted.add(page);
		return true;
	}

	checkHeader(state, root) {
		const bar = root.querySelector(".cg-reader-bar");
		const area = bar.getBoundingClientRect();
		for (const item of bar.querySelectorAll("button, .cg-reader-title")) {
			const box = item.getBoundingClientRect();
			if (!box.width) continue;
			if (box.left < area.left - 1 || box.right > area.right + 1) state.issues.push("Header clipping: " + item.className);
			if (!item.title && item.scrollWidth > item.clientWidth + 1) state.issues.push("Missing tooltip: " + item.className);
		}
	}

	surface(state, entry, reader, selected, sidebar, kind, open, retained) {
		const pdf = reader?.displayed ?? null;
		const paper = reader?.paper?.id ?? null;
		const kept = !!reader?.kept;
		const frame = entry && this.dev.frame(entry.iframe);
		const page = frame?.page?.CitationGraphPage?.app;
		const message = reader && !reader.message.hidden ? reader.message.textContent : "";
		const snapshot = { kind, selected, sidebar, pdf, paper, kept, retained, message, view: page?.state.view };
		state.surfaces.push(snapshot);
		if (pdf) {
			snapshot.attachment = reader.native?.itemID;
			const file = snapshot.attachment && Zotero.Items.get(snapshot.attachment);
			if (file?.parentID !== pdf || file?.id !== reader.attachment?.id) {
				state.issues.push("Wrong native file for " + pdf + " (" + snapshot.attachment + ")");
			}
			snapshot.painted = this.paintedPage(reader);
			if (!snapshot.painted) state.issues.push("No drawn PDF page for " + pdf);
		}
		if (reader && paper && !pdf && (!message || message.startsWith("Loading"))) {
			state.issues.push("No PDF or explanation for " + paper);
		}
		if (pdf && paper !== pdf) state.issues.push("Displayed PDF " + pdf + " belongs to another paper than " + paper);
		if (selected.length <= 1 && paper) {
			const wanted = retained || selected[0] || paper;
			if (!kept && wanted !== paper) state.issues.push("Selected " + wanted + " but reading " + paper);
			if (sidebar !== wanted) state.issues.push("Item pane shows " + sidebar + " instead of " + wanted);
		}
		if (!paper && selected.length === 1 && selected[0] !== sidebar) {
			state.issues.push("Selected " + selected[0] + " but metadata is for " + sidebar);
		}
		if (!frame?.doc) return;
		if (page?.byID && page?.selected && !entry.suspended && selected.length === 1 && page.byID.has(String(selected[0]))) {
			snapshot.pageSelection = [...page.selected];
			const canvas = page.view?.canvas;
			// A newly added card and a pinned page are selected by card ID.
			// A note or connection can be selected independently of the paper.
			if (canvas?.active) {
				const card = canvas.cards.find(item => item.id === canvas.selection);
				snapshot.cardPaper = card?.key && page.byKey.get(card.key)?.id;
				if (snapshot.cardPaper && Number(snapshot.cardPaper) !== selected[0]) state.issues.push("Canvas card and library disagree");
			}
			else if (snapshot.pageSelection.join() !== String(selected[0])) state.issues.push("The page did not follow " + selected[0]);
		}
		this.checkPage(state, entry, frame, kind, open);
		this.controls(state, frame.doc, "#toolbar button, #statusbar button, .scratch-tools button, #save-alert button, .note-details button");
	}

	checkPage(state, entry, frame, kind, open) {
		if (!frame?.doc) return;
		this.listen(frame.win, true);
		if (frame.page?.CitationGraphPage?.app?.failedSave && !this.options?.expectedError) {
			state.issues.push("Unexpected save failure in " + kind);
		}
		if (entry.session?.desk?.conflict || frame.doc.body?.textContent.includes("Another window saved this view")) {
			state.issues.push("A saved view has conflicting edits");
		}
		if (frame.doc.querySelector("#status-note[data-tone=busy]:not([hidden]), #statusbar .note-meter:not([hidden]), [aria-busy=true]:not([hidden])")) {
			if (!this.busy.has(entry)) this.busy.set(entry, Date.now());
			state.busy.push(kind);
			open.add(entry);
			if (Date.now() - this.busy.get(entry) > 30000) state.issues.push("Still busy after 30 seconds");
		}
	}

	controls(state, root, selector) {
		const boxes = [];
		for (const element of root.querySelectorAll(selector)) {
			const box = element.getBoundingClientRect();
			if (!box.width || !box.height) continue;
			const title = element.getAttribute("title") || element.getAttribute("tooltiptext");
			const name = element.getAttribute("aria-label") || title || element.textContent.trim();
			if (!name) state.issues.push("Unnamed button " + element.className);
			if (!this.previousRelease && !title) state.issues.push("Missing tooltip on " + (element.id || name));
			if (element.scrollWidth > element.clientWidth + 1 && element.textContent.trim() && !title) {
				state.issues.push("Clipped control without a tooltip: " + name);
			}
			if (element.tabIndex < 0 && !element.closest("[role=tablist], [role=toolbar], [role=radiogroup]")) {
				state.issues.push("Unreachable button: " + name);
			}
			for (const previous of boxes) {
				const width = Math.min(previous.right, box.right) - Math.max(previous.left, box.left);
				const height = Math.min(previous.bottom, box.bottom) - Math.max(previous.top, box.top);
				if (width > 1 && height > 1) state.issues.push("Overlap at " + name);
			}
			boxes.push(box);
			state.controls++;
		}
	}
}

// A tab can be visible a frame before its labels are measured.
// Wait through the delayed placement and the resulting fade.
async function inspectLabels(dev, iframe) {
	const { doc, page } = dev.frame(iframe);
	const view = page.CitationGraphPage.app.view;
	let quietSince = null;
	await dev.until(() => {
		const moving = doc.getAnimations().some(animation => animation.playState === "running");
		if (!view.labelsReady || view.viewport._raf != null || view._labelFrame != null || moving) {
			quietSince = null;
			return false;
		}
		quietSince ??= Date.now();
		return Date.now() - quietSince > 150;
	}, 5000, "stationary labels");
	return dev.report.graphLabels = measureLabels(doc);
}

// Use the painted SVG geometry rather than the layout's width estimates.
// Hidden groups may still have size while their captions fade out.
function measureLabels(doc) {
	const labels = [], dots = [], collisions = [];
	for (const node of doc.querySelectorAll("svg.graph .node")) {
		const name = node.dataset.item + " " + node.querySelector(".lab .main").textContent;
		const dot = node.querySelector("circle.body").getBoundingClientRect();
		dots.push({ name, x: dot.x + dot.width / 2, y: dot.y + dot.height / 2, radius: dot.width / 2 });
		const caption = node.querySelector(".lab");
		const style = doc.defaultView.getComputedStyle(caption);
		if (style.visibility !== "visible" || Number(style.opacity) === 0) continue;
		for (const part of caption.children) {
			const box = part.getBoundingClientRect();
			if (box.width && box.height) labels.push({ name, box, kind: part.localName });
		}
	}
	for (const [index, { name, box, kind }] of labels.entries()) {
		for (const other of labels.slice(index + 1)) {
			if (name === other.name) continue;
			const width = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
			const height = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
			if (width > 1 && height > 1) collisions.push({ name, kind, other: other.name, width, height });
		}
		for (const dot of dots) {
			if (dot.name === name) continue;
			const dx = Math.max(box.left - dot.x, 0, dot.x - box.right);
			const dy = Math.max(box.top - dot.y, 0, dot.y - box.bottom);
			const overlap = dot.radius - Math.hypot(dx, dy);
			if (overlap > 1) collisions.push({ name, kind, dot: dot.name, overlap });
		}
	}
	return { visible: labels.length, dots: dots.length, collisions };
}
