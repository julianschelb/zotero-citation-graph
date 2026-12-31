/* Shared checks for user actions in the disposable profile. */
/* global Zotero, Services */
/* exported startAudit */
"use strict";

function startAudit(dev) {
	const audit = new Audit(dev);
	dev.action = audit.action.bind(audit);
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
				this.report.errors.push("Unexpected dialog: " + url);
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
			if (panel.win.Zotero_Tabs.selectedID !== (view.tabID || "zotero-pane")) continue;
			const pane = view.getElement ? view.getElement("zotero-item-pane") : panel.win.document.getElementById("zotero-item-pane");
			const rows = view.itemsView?.getSelectedItems() || [];
			const selected = plugin.topLevel(rows).map(item => item.id);
			const sidebar = pane?.mode === "item" ? pane.querySelector("item-details")?.item?.id : null;
			const target = library?.paperBesidePDF(rows)?.id;
			const choice = target ? [target] : selected;
			this.surface(state, panel.activeEntry, library?.reader, choice, sidebar, "list", open);
			if (panel.table) this.controls(state, panel.layout.root, ".cg-reader-bar button");
			if (library?.reader) this.controls(state, library.reader.root, ".cg-reader-bar button");
			if (!panel.table && (panel.entry || panel.canvas || panel.layout.root?.isConnected || panel.removeListeners?.length)) {
				state.issues.push("Panel left resources after closing");
			}
		}
		for (const [id, entry] of plugin?._tabs || []) {
			if (!entry.iframe?.isConnected) state.issues.push("Detached tab");
			if (entry.win.Zotero_Tabs.selectedID !== id) continue;
			const sidebar = entry.deck.selectedPanel === entry.details ? entry.details.item?.id : null;
			this.surface(state, entry, entry.reader, entry.selected.map(Number), sidebar, "tab", open);
		}
		for (const subject of this.busy.keys()) if (!open.has(subject)) this.busy.delete(subject);
		return state;
	}

	surface(state, entry, reader, selected, sidebar, kind, open) {
		const pdf = reader?.displayed ?? null;
		const paper = reader?.paper?.id ?? null;
		const kept = !!reader?.kept;
		const frame = entry && this.dev.frame(entry.iframe);
		const page = frame?.page?.CitationGraphPage?.app;
		state.surfaces.push({ kind, selected, sidebar, pdf, paper, kept, view: page?.state.view });
		if (pdf && paper !== pdf) state.issues.push("Displayed PDF " + pdf + " belongs to another paper than " + paper);
		if (selected.length <= 1 && paper) {
			const wanted = selected[0] || paper;
			if (!kept && wanted !== paper) state.issues.push("Selected " + wanted + " but reading " + paper);
			if (sidebar !== wanted) state.issues.push("Item pane shows " + sidebar + " instead of " + wanted);
		}
		if (!frame?.doc) return;
		this.listen(frame.win, true);
		if (entry.session?.desk?.conflict || frame.doc.body?.textContent.includes("Another window saved this view")) {
			state.issues.push("A saved view has conflicting edits");
		}
		if (frame.doc.querySelector("#status-note[data-tone=busy]:not([hidden]), #statusbar .note-meter:not([hidden]), [aria-busy=true]:not([hidden])")) {
			if (!this.busy.has(entry)) this.busy.set(entry, Date.now());
			state.busy.push(kind);
			open.add(entry);
			if (Date.now() - this.busy.get(entry) > 30000) state.issues.push("Still busy after 30 seconds");
		}
		this.controls(state, frame.doc, "#toolbar button, #statusbar button");
	}

	controls(state, root, selector) {
		const boxes = [];
		for (const element of root.querySelectorAll(selector)) {
			const box = element.getBoundingClientRect();
			if (!box.width || !box.height) continue;
			const title = element.getAttribute("title") || element.getAttribute("tooltiptext");
			const name = element.getAttribute("aria-label") || title || element.textContent.trim();
			if (!name) state.issues.push("Unnamed button " + element.className);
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
