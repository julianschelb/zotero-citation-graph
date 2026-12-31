/* The canvases of the selected library, listed below Zotero's collection tree.
 * The section is the plugin's own element. Zotero has no interface for rows inside
 * its tree, and a row there would replace the paper list when it is selected. A
 * canvas must leave the list alone. Removing the element restores Zotero's pane.
 */
/* global CitationGraphBoards, Zotero */
"use strict";

var CitationGraphCanvasList = class {
	constructor(plugin, win, view) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.boards = [];
		this.libraryID = null;
		this.onSelect = () => this.refresh();
		const doc = win.document;
		this.tree = view === win.ZoteroPane ? doc.getElementById("zotero-collections-tree") : view.getElement?.("zotero-collections-tree");
		if (!this.tree?.parentElement) return;
		this.build(doc);
		this.follow();
		this.refresh();
	}

	element(name, className, text = "") {
		const element = this.win.document.createElementNS("http://www.w3.org/1999/xhtml", name);
		element.className = className;
		element.textContent = text;
		return element;
	}

	build() {
		const root = this.root = this.element("section", "cg-canvases");
		root.setAttribute("aria-label", "Canvases");
		const head = this.element("div", "cg-canvases-head");
		this.toggle = this.element("button", "cg-canvases-toggle");
		this.toggle.type = "button";
		this.toggle.append(this.element("span", "cg-canvases-twisty"), this.element("span", "cg-canvases-title", "Canvases"));
		this.toggle.addEventListener("click", () => this.setOpen(!this.open));
		const add = this.element("button", "cg-canvases-new");
		add.type = "button";
		add.title = "New Canvas";
		add.setAttribute("aria-label", "New Canvas");
		add.addEventListener("click", () => this.run(() => this.create()));
		head.append(this.toggle, add);
		this.list = this.element("div", "cg-canvases-list");
		this.list.setAttribute("role", "list");
		this.list.addEventListener("keydown", event => this.handleKey(event));
		root.append(head, this.list);
		this.tree.after(root);
		this.setOpen(this.plugin.pref("canvasList", "open") !== "closed", false);
	}

	run(action) {
		Promise.resolve().then(action).catch(error => Zotero.logError(error));
	}

	setOpen(open, remember = true) {
		this.open = open;
		this.toggle.title = open ? "Collapse Canvases" : "Expand Canvases";
		this.toggle.setAttribute("aria-expanded", String(open));
		this.list.hidden = !open;
		if (remember) this.plugin.setPref("canvasList", open ? "open" : "closed");
	}

	// The collection tree tells when another library may have been selected.
	// Newer trees expose event bindings. The older tree uses addListener.
	follow() {
		const tree = this.view.collectionsView;
		const binding = tree?.onSelect;
		if (binding?.addListener) {
			binding.addListener(this.onSelect);
			this.unfollow = () => binding.removeListener(this.onSelect);
		}
		else if (tree?.addListener) {
			tree.addListener("select", this.onSelect);
			this.unfollow = () => tree.removeListener("select", this.onSelect);
		}
	}

	// Several rows of one library still name that library. Rows of several
	// libraries, or none, leave the list as it is.
	selectedLibrary() {
		const rows = this.view.getCollectionTreeRows?.() || [this.view.getCollectionTreeRow?.()].filter(Boolean);
		const libraries = new Set(rows.map(row => row.ref?.libraryID).filter(Number.isSafeInteger));
		return libraries.size === 1 ? [...libraries][0] : this.libraryID;
	}

	async refresh() {
		if (!this.root) return;
		const libraryID = this.selectedLibrary();
		const request = this.request = (this.request || 0) + 1;
		const boards = libraryID ? await CitationGraphBoards.list(libraryID) : [];
		if (request !== this.request || !this.root) return;
		this.libraryID = libraryID;
		this.boards = boards;
		this.render();
	}

	/** The board that this library tab shows in its panel, if any. */
	current() {
		const pane = this.plugin._libraryPanes.get(this.view);
		return pane?.tab === "canvas" ? pane.canvas?.board.id : null;
	}

	render() {
		if (!this.root) return;
		const focused = this.list.contains(this.win.document.activeElement) ? this.win.document.activeElement.dataset.board : null;
		// Deleting the focused board must leave a reachable row in the list.
		const tabStop = focused && this.boards.some(board => board.id === focused) ? focused : this.boards[0]?.id;
		const current = this.current();
		const rows = this.boards.map(board => {
			const row = this.element("div", "cg-canvases-row");
			row.setAttribute("role", "listitem");
			row.dataset.board = board.id;
			row.tabIndex = board.id === tabStop ? 0 : -1;
			row.title = board.name;
			if (board.id === current) row.setAttribute("aria-current", "true");
			row.append(this.element("span", "cg-canvases-icon"), this.element("span", "cg-canvases-name", board.name));
			row.addEventListener("click", () => this.run(() => this.show(board)));
			row.addEventListener("contextmenu", event => {
				event.preventDefault();
				this.run(() => this.menu(board, row));
			});
			return row;
		});
		if (!rows.length) {
			const empty = this.element("div", "cg-canvases-empty", this.libraryID ? "No canvas yet" : "");
			rows.push(empty);
		}
		this.list.replaceChildren(...rows);
		if (focused) (this.list.querySelector('[tabindex="0"]') || this.toggle).focus();
	}

	// One tab stop for the list. Arrow keys move, Enter opens, the Menu key acts on the row.
	handleKey(event) {
		const rows = [...this.list.querySelectorAll(".cg-canvases-row")];
		const at = rows.indexOf(event.target);
		if (at < 0) return;
		const board = this.boards.find(entry => entry.id === event.target.dataset.board);
		const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
		if (move !== undefined) {
			const next = rows[Math.max(0, Math.min(rows.length - 1, move))];
			for (const row of rows) row.tabIndex = row === next ? 0 : -1;
			next.focus();
		}
		else if (event.key === "Enter" || event.key === " ") this.run(() => this.show(board));
		else if (event.key === "F2") this.run(() => this.rename(board));
		else return;
		event.preventDefault();
		event.stopPropagation();
	}

	/** Shows the board in the panel of this library tab. Where the list cannot
	 * have a panel, as in the trash, the canvas opens in a tab of its own. */
	async show(board) {
		if (!board) return;
		const pane = this.plugin._libraryPanes.get(this.view);
		if (pane && !pane.table) pane.open();
		const shown = pane?.table && pane.libraryID === board.libraryID && await pane.showBoard(board);
		if (!shown) await this.plugin.openCanvas(board, { win: this.win });
		this.render();
	}

	async create() {
		if (!this.libraryID) return;
		const board = await this.plugin.newBoard(this.win, this.libraryID);
		if (board) await this.show(board);
	}

	async menu(board, row) {
		const choice = await this.plugin.showMenu(row, [
			{ id: "show", label: "Show Canvas" },
			{ id: "tab", label: "Open in New Tab" },
			{ separator: true },
			{ id: "rename", label: "Rename Canvas…" },
			{ id: "delete", label: "Delete Canvas…" }
		], 24, 14);
		if (choice === "show") await this.show(board);
		else if (choice === "tab") await this.plugin.openCanvas(board, { win: this.win });
		else if (choice === "rename") await this.rename(board);
		else if (choice === "delete") await this.plugin.deleteBoard({ win: this.win, board });
	}

	rename(board) {
		return board ? this.plugin.renameBoard({ win: this.win, board }) : false;
	}

	destroy() {
		this.unfollow?.();
		this.unfollow = null;
		this.root?.remove();
		this.root = this.list = this.toggle = null;
	}
};
