/* One tab owns the requests it sends across the unprivileged page boundary.
 * Only messages from this page's host should resolve a pending request. */
(function () {
	"use strict";

	// What the host tells the page. Each command is one message with the fields named here.
	const commands = {
		start: app => { app.start(); },
		refresh: app => { app.refresh(); },
		colours: (app, message) => { app.setNativeColours(message); },
		librarySelection: (app, message) => { app.applyLibrarySelection(message.ids, message.heard); },
		libraryView: (app, message) => app.openLibraryView(message.view, message.ids, message.refresh),
		expandGraph: (app, message) => { app.expandGraph(message.focus); },
		notice: (app, message) => { app.note?.show({ text: String(message.message), tone: "warning" }); },
		lookup: (app, message) => { app.note?.lookup(message); },
		companion(app, message) {
			if (!app.settings) return;
			app.settings.companion = !!message.available;
			for (const row of document.querySelectorAll("#papers .paper")) app.paperDrag(row);
		},
		lookupServices: (app, message) => { app.setLookupServices(message.enabled); },
		reader(app, message) {
			app.settings.readerOpen = !!message.open;
			app.fitSidebar();
			document.querySelector("#tb-reader")?.setAttribute("aria-pressed", String(!!message.open));
		},
		select(app, message) {
			if (message.centre && message.ids?.length === 1) app.revealPaper(message.ids[0]);
			else if (app.view) app.select(message.ids || [], { centre: !!message.centre });
		}
	};

	window.CGPageBridge = class PageBridge {
		constructor() {
			this.pending = new Map();
			this.nextID = 0;
			this.host = new Proxy({}, {
				get: (_, method) => (...args) => this.request(method, args)
			});
		}

		request(method, args) {
			const id = ++this.nextID;
			return new Promise((resolve, reject) => {
				this.pending.set(id, { resolve, reject });
				try {
					window.postMessage({ cg: "call", id, method, args }, "*");
				}
				catch (error) {
					this.pending.delete(id);
					reject(error);
				}
			});
		}

		receiveReply(message) {
			const request = this.pending.get(message.cgReply);
			if (!request) return;
			this.pending.delete(message.cgReply);
			if (message.ok) request.resolve(message.result);
			else request.reject(new Error(message.error || "host call failed"));
		}

		connect(app) {
			window.addEventListener("message", event => {
				const message = event.data;
				if (!message || typeof message !== "object") return;
				if (message.cgReply !== undefined) this.receiveReply(message);
				else this.handleCommand(app, message);
			});
			window.postMessage({ cg: "ready" }, "*");
		}

		handleCommand(app, message) {
			const run = Object.hasOwn(commands, message.cg) ? commands[message.cg] : null;
			return run?.(app, message);
		}
	};
})();
