/* One tab owns the requests it sends across the unprivileged page boundary.
 * Only messages from this page's host should resolve a pending request. */
(function () {
	"use strict";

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
			switch (message.cg) {
				case "start": app.start(); break;
				case "refresh": app.refresh(); break;
				case "colours": app.setNativeColours(message); break;
				case "board": app.setBoardName(message.name); break;
				case "librarySelection": app.applyLibrarySelection(message.ids, message.heard); break;
				case "libraryDrop": return app.dropLibraryPapers(message.ids, message.x, message.y);
				case "libraryView": return app.openLibraryView(message.view, message.ids, message.refresh);
				case "expandGraph": app.expandGraph(message.focus); break;
				case "notice": this.host.showText("Citation Graph", message.message); break;
				case "reader":
					app.settings.readerOpen = !!message.open;
					app.fitSidebar();
					document.querySelector("#tb-reader")?.setAttribute("aria-pressed", String(!!message.open));
					break;
				case "select":
					if (message.centre && message.ids?.length === 1) app.revealPaper(message.ids[0]);
					else if (app.view) app.select(message.ids || [], { centre: !!message.centre });
					break;
			}
		}
	};
})();
