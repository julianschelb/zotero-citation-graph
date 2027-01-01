/* Host transport for the unprivileged graph page. Validate its messages
 * before invoking graphHost, then perform native menu and export operations.
 */
/* global CitationGraphHost, Zotero, ChromeUtils, IOUtils, Services */
"use strict";

var CitationGraphBridge = {
	/** A content <browser> showing our page, like Zotero's reader: in-process content without privileges. */
	createFrame(doc) {
		const browser = doc.createXULElement("browser");
		browser.setAttribute("type", "content");
		browser.setAttribute("transparent", "true");
		browser.setAttribute("tooltip", "html-tooltip");     // native tooltips for title attributes of the page
		browser.setAttribute("src", this.PAGE);
		// What the page posts to its own window passes through its <browser> on the way down (capture
		// phase). Listening here instead of on the content window survives every reload of the page.
		browser.addEventListener("message", event => this.handleMessage(event, browser), true);
		return browser;
	},

	/** Gives a page the API it talks to and (re)starts it when it is ready.
	 * The session stays on this side and takes the page's final snapshot. */
	attachHost(frame, host, session) {
		frame._cgHost = host;
		frame._cgSession = session;
		if (frame._cgReady) this.post(frame, { cg: "start" });
	},

	/**
	 * RPC endpoint for the pages. A page posts {cg:"ready"} once its script has run and
	 * {cg:"call", id, method, args} for every host call; the answer is {cgReply:id, ok, result|error}.
	 */
	async handleMessage(event, frame) {
		const message = event.data;
		if (!message || typeof message !== "object" || (message.cg !== "call" && message.cg !== "ready")) {
			return;
		}
		const document = frame.contentDocument;
		if (!document || document.documentURI !== this.PAGE || event.source !== frame.contentWindow) {
			return;
		}
		if (message.cg === "ready") {
			this.connectPage(frame, document);
			return;
		}

		// Calls can outlive a page reload. Only the requesting document may
		// receive a reply, and only explicit commands can be invoked.
		const host = frame._cgHost;
		// The message belongs to the page. A close during a save invalidates it.
		const reply = { cgReply: message.id, ok: false };
		try {
			const method = String(message.method);
			if (!host || !Object.hasOwn(host, method) || typeof host[method] !== "function") {
				throw new Error(`unknown host method ${method}`);
			}
			if (!Array.isArray(message.args)) throw new Error("Invalid host call");
			const result = await host[method](...message.args);
			reply.ok = true;
			reply.result = result === undefined ? null : result;
		}
		catch (e) {
			reply.error = String((e && e.message) || e);
			Zotero.logError(e);
		}
		if (frame.contentDocument === document) this.sendReply(frame, reply);
	},

	/** Nothing here reads a PDF again once it is sent, and it can be 80 MB: move
	 * its buffer to the page. Every other reply is small enough to copy. */
	sendReply(frame, reply) {
		const buffer = reply.result?.bytes?.buffer;
		if (buffer) {
			try {
				frame.contentWindow.postMessage(reply, "*", [buffer]);
				return;
			}
			catch (error) {
				Zotero.logError(error);
			}
		}
		this.post(frame, reply);
	},

	connectPage(frame, document) {
		const page = frame.contentWindow;
		// Ignore duplicate ready messages from the same document. Register
		// exactly one synchronous snapshot listener after each real reload.
		if (frame._cgDocuments?.has(document)) return;
		(frame._cgDocuments ||= new WeakSet()).add(document);
		page.addEventListener("citation-graph-snapshot", event => {
			if (event.target !== page || typeof event.detail !== "string") return;
			try {
				const { state, edit } = JSON.parse(event.detail);
				const json = JSON.stringify(state);
				// The page can send this event at any time. Only for a tab the host is
				// closing may the save exceed the size limit and leave a draft in memory.
				const session = frame._cgSession;
				session.saveState(json, edit, session.closed).catch(error => {
					this.offerRecovery(json, error).catch(failure => Zotero.logError(failure));
				});
			}
			catch (error) {
				Zotero.logError(error);
			}
		}, true, true);
		frame._cgReady = true;
		if (frame._cgHost) this.post(frame, { cg: "start" });
	},

	post(iframe, message) {
		try {
			iframe.contentWindow.postMessage(message, "*");
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** Add menu entries and their nested submenus to a native popup. */
	buildMenuItems(doc, parent, items, group, onChoose) {
		let theme;
		for (const item of items || []) {
			if (item.separator) {
				parent.appendChild(doc.createXULElement("menuseparator"));
				continue;
			}
			if (item.items) {
				const menu = doc.createXULElement("menu");
				menu.setAttribute("label", String(item.label));
				menu.setAttribute("tooltiptext", String(item.label));
				const submenu = doc.createXULElement("menupopup");
				if (typeof item.items === "function") {
					// Build only the branches the user opens, even in a deeply nested library.
					// An empty native submenu may be disabled before popupshowing fires.
					const placeholder = doc.createXULElement("menuitem");
					placeholder.setAttribute("disabled", "true");
					submenu.appendChild(placeholder);
					submenu.addEventListener("popupshowing", () => {
						placeholder.remove();
						this.buildMenuItems(doc, submenu, item.items(), String(item.label), onChoose);
					}, { once: true });
				}
				else this.buildMenuItems(doc, submenu, item.items, String(item.label), onChoose);
				menu.appendChild(submenu);
				parent.appendChild(menu);
				continue;
			}
			const entry = doc.createXULElement("menuitem");
			entry.setAttribute("label", String(item.label));
			entry.setAttribute("tooltiptext", String(item.label));
			if (item.itemType) {
				theme ??= doc.defaultView.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
				const icon = this.itemIconURI(item.itemType, theme);
				if (icon) {
					entry.setAttribute("class", "menuitem-iconic");
					entry.setAttribute("image", icon);
				}
			}
			if (item.type === "checkbox" || item.type === "radio") {
				entry.setAttribute("type", item.type);
				if (item.type === "radio") entry.setAttribute("name", String(item.group || group || "g"));
				if (item.checked) entry.setAttribute("checked", "true");
			}
			if (item.disabled) entry.setAttribute("disabled", "true");
			entry.addEventListener("command", () => onChoose(String(item.id)));
			parent.appendChild(entry);
		}
	},

	// Popups live in the window's popup set, outside the view that opened them.
	_openMenus: new Set(),

	closeMenus(win) {
		for (const menu of this._openMenus) {
			if (!win || menu.win === win) menu.cancel();
		}
	},

	/**
	 * Opens a native menu over a page and resolves with the id of the chosen entry, or null.
	 * items: [{ id, label, type: "checkbox"|"radio", checked, disabled } | { separator: true } | { label, items: […] }]
	 */
	showMenu(frame, items, x, y, owner = frame) {
		const doc = frame.ownerDocument;
		const win = doc.defaultView;
		if (this._shuttingDown || !frame.isConnected || !win || win.closed) return Promise.resolve(null);
		return new Promise(resolve => {
			const popup = doc.createXULElement("menupopup");
			let chosen = null, timer;
			this.buildMenuItems(doc, popup, items, "top", id => { chosen = id; });
			const menu = { win, cancel: () => finish(null) };
			const observer = new win.MutationObserver(() => {
				// A refreshed citation list can replace the anchor row between
				// command and popuphidden. Its section still owns the choice.
				if (!owner.isConnected || !popup.isConnected) menu.cancel();
			});
			const hidden = event => {
				if (event.target !== popup || timer !== undefined) return;
				// On some platforms the command arrives after the popup has gone.
				timer = win.setTimeout(() => finish(chosen), 60);
			};
			const cleanup = () => {
				this._openMenus.delete(menu);
				observer.disconnect();
				win.clearTimeout(timer);
				popup.removeEventListener("popuphidden", hidden);
				popup.remove();
			};
			const finish = choice => {
				cleanup();
				resolve(choice);
			};

			this._openMenus.add(menu);
			try {
				popup.addEventListener("popuphidden", hidden);
				(doc.getElementById("mainPopupSet") || doc.documentElement).appendChild(popup);
				observer.observe(doc.documentElement, { childList: true, subtree: true });
				popup.openPopup(frame, "overlap", Math.round(Number(x) || 0), Math.round(Number(y) || 0), false, false);
			}
			catch (error) {
				cleanup();
				throw error;
			}
		});
	},

	/** Menus and the tab both use local artwork. Only accept Zotero type names from the page. */
	itemIconURI(type, theme) {
		if (typeof type !== "string" || !/^[a-zA-Z]+$/.test(type)) return "";
		const name = type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
		return `chrome://zotero/skin/item-type/16/${theme}/${name}.svg`;
	},

	/** The tab can't access chrome resources directly. Send both themes in one request. */
	async itemIcons(types) {
		const out = {};
		for (const type of [...new Set(types)].slice(0, 60)) {
			const light = this.itemIconURI(type, "light");
			if (!light) continue;
			try {
				const load = async uri => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await Zotero.File.getContentsFromURLAsync(uri))}`;
				const [day, night] = await Promise.all([load(light), load(this.itemIconURI(type, "dark"))]);
				out[type] = { light: day, dark: night };
			}
			catch {
				// Older releases may lack an icon. Keep the text label usable.
			}
		}
		return out;
	},

	/** A close-time write can fail after the page with the retry button is gone. */
	async offerRecovery(json, error) {
		Zotero.logError(error);
		const win = Zotero.getMainWindow();
		if (!win || win.closed) return;
		const message = error.message + "\n\nSave a separate copy of the changes now?";
		if (Services.prompt.confirm(win, "Citation Graph", message)) {
			await this.saveFile(win, "citation-graph-recovery.json", json);
		}
	},

	/** Return the selected path, or null if the user cancelled the export. */
	async saveFile(win, name, bytesOrText) {
		const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
		const picker = new FilePicker();
		picker.init(win, this.string("citation-graph-export-title"), picker.modeSave);
		picker.defaultString = name;
		const extension = name.split(".").pop();
		picker.appendFilter(extension.toUpperCase(), `*.${extension}`);
		picker.defaultExtension = extension;
		if ((await picker.show()) === picker.returnCancel) return null;
		const path = picker.file;
		if (typeof bytesOrText === "string") await IOUtils.writeUTF8(path, bytesOrText);
		else await IOUtils.write(path, bytesOrText);
		return path;
	},

	/** A PNG of what a page shows right now. */
	snapshot(frame, scale = 2) {
		const win = frame.contentWindow;
		const canvas = frame.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		const width = win.innerWidth, height = win.innerHeight;
		canvas.width = Math.round(width * scale);
		canvas.height = Math.round(height * scale);
		const context = canvas.getContext("2d");
		context.scale(scale, scale);
		context.drawWindow(win, 0, 0, width, height, "rgb(255,255,255)");
		const bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
		const result = new Uint8Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) result[i] = bytes.charCodeAt(i);
		return result;
	},

	/** Only expose the named commands in graphHost.js to an unprivileged page. */
	makeHost(tabID, entry) {
		return CitationGraphHost.create(this, entry);
	}
};
