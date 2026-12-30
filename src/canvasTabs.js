/* Named canvases as pages: a full tab of their own, the frame in the library pane,
 * and the commands of the page's chooser. A canvas shows the papers on its board.
 * Papers get onto a board only through an action on the Zotero side, so the page
 * can never name a paper that it was not given.
 */
/* global CitationGraphBoards, CitationGraphEditors, CitationGraphModel, Services, Zotero */
"use strict";

var CitationGraphCanvases = {
	boardKey(board) {
		return `board:${board.libraryID}:${board.id}`;
	},

	/** What makes a page entry a canvas. The paper list is filled before each build. */
	canvasFields(board) {
		return {
			board, key: this.boardKey(board), detail: true, added: new Set(),
			scope: { type: "items", libraryID: board.libraryID, itemIDs: [] }
		};
	},

	// The papers on the saved board, and those added since the last save.
	async boardPapers(entry) {
		const { board, added } = entry;
		const keys = await CitationGraphBoards.paperKeys(board);
		const ids = new Set(added);
		for (const key of keys) {
			const id = Zotero.Items.getIDFromLibraryAndKey(board.libraryID, key);
			if (id) ids.add(id);
		}
		const papers = CitationGraphModel.topLevel(Zotero.Items.get([...ids]).filter(Boolean))
			.filter(item => item.libraryID === board.libraryID);
		entry.scope.itemIDs = papers.map(item => item.id).sort((a, b) => a - b);
	},

	/** Every open page of a board: full tabs and the frames of library panes. */
	canvasEntries(board = null) {
		const panes = Array.from(this._libraryPanes.values(), pane => pane.canvas);
		return [...this._tabs.values(), ...panes].filter(entry => entry?.board && !entry.closed
			&& (!board || (entry.board.libraryID === board.libraryID && entry.board.id === board.id)));
	},

	/** Opens the board in a tab of its own, or selects the tab that already shows it. */
	async openCanvas(board, { win = null, select = true } = {}) {
		if (!board || this._shuttingDown) return null;
		const key = this.boardKey(board);
		if (this._opening.has(key)) {
			await this._opening.get(key);
			return this.openCanvas(board, { win, select });
		}
		for (const [tabID, open] of this._tabs) {
			if (open.key !== key || (win && open.win !== win)) continue;
			if (select) {
				open.win.Zotero_Tabs.select(tabID);
				open.win.focus();
			}
			return tabID;
		}
		const opening = this.createGraphTab(null, key, { select, win, board });
		this._opening.set(key, opening);
		try {
			return await opening;
		}
		finally {
			this._opening.delete(key);
		}
	},

	rememberCanvases() {
		const boards = [...this._tabs.values()].filter(entry => entry.board).map(({ board }) => [board.libraryID, board.id]);
		this.setPref("openCanvasTabs", JSON.stringify(boards));
	},

	// Until the first session of this version has ended, the list was never written.
	firstCanvasSession() {
		return this.pref("openCanvasTabs", null) === null;
	},

	/** The canvases that were open, read before any tab is restored: opening a
	 * tab writes the list of open tabs again. */
	savedCanvases() {
		try {
			const saved = JSON.parse(String(this.pref("openCanvasTabs", "[]")));
			return Array.isArray(saved) ? saved.filter(Array.isArray) : [];
		}
		catch {
			this.log("Ignored invalid canvas tab preference");
			return [];
		}
	},

	async restoreCanvases(saved) {
		for (const [libraryID, id] of saved) {
			const board = await CitationGraphBoards.get(Number(libraryID), String(id));
			if (board && !await this.openCanvas(board, { select: false })) return;
		}
	},

	// ------------------------------------------------------------------ after the list of boards changed
	async boardsChanged() {
		if (this._shuttingDown) return;
		for (const entry of this.canvasEntries()) {
			const board = await CitationGraphBoards.get(entry.board.libraryID, entry.board.id);
			if (!board) this.closeCanvas(entry);
			else if (board.name !== entry.board.name) this.renameCanvas(entry, board.name);
		}
		for (const pane of this._libraryPanes.values()) pane.boardsChanged?.();
		for (const list of this._canvasLists.values()) list.refresh();
	},

	renameCanvas(entry, name) {
		entry.board.name = name;
		if (entry.tabID) {
			entry.title = name;
			entry.win.Zotero_Tabs.rename?.(entry.tabID, name);
		}
		else entry.libraryPane?.canvasRenamed(entry);
		if (entry.iframe?._cgReady) this.post(entry.iframe, { cg: "board", name });
	},

	closeCanvas(entry) {
		// The board is gone. Whatever the page still holds must not bring it back.
		entry.suspended = true;
		if (entry.tabID) entry.win.Zotero_Tabs.close(entry.tabID);
		else entry.libraryPane?.closeCanvas(entry);
	},

	// ------------------------------------------------------------------ commands of the page's chooser
	async boardList(entry) {
		const boards = await CitationGraphBoards.list(entry.board.libraryID);
		return JSON.stringify({ current: entry.board.id, boards: boards.map(({ id, name }) => ({ id, name })) });
	},

	/** Shows another board where this one is: in the pane's frame or in its own tab. */
	async chooseBoard(entry, id) {
		const board = await CitationGraphBoards.get(entry.board.libraryID, String(id));
		if (!board) throw new Error("This canvas no longer exists.");
		if (entry.libraryPane) return entry.libraryPane.showBoard(board);
		return this.openCanvas(board, { win: entry.win });
	},

	promptName(win, title, value) {
		const input = { value };
		const accepted = Services.prompt.prompt(win, title, "Name:", input, null, {});
		return accepted ? input.value : null;
	},

	/** Asks for a name, as Zotero does for a new collection. Null when cancelled. */
	async newBoard(win, libraryID) {
		const { boards } = await CitationGraphBoards.index();
		const name = this.promptName(win, "New Canvas", CitationGraphBoards.freeName(boards, libraryID, "Canvas"));
		if (name === null) return null;
		try {
			return await CitationGraphBoards.create(libraryID, name);
		}
		catch (error) {
			Zotero.alert(win, "New Canvas", error.message);
			return null;
		}
	},

	async newBoardFor(entry) {
		const board = await this.newBoard(entry.win, entry.board.libraryID);
		if (!board) return false;
		if (entry.libraryPane) await entry.libraryPane.showBoard(board);
		else await this.openCanvas(board, { win: entry.win });
		return true;
	},

	async renameBoard(entry) {
		const { libraryID, id, name } = entry.board;
		const next = this.promptName(entry.win, "Rename Canvas", name);
		if (next === null) return false;
		try {
			await CitationGraphBoards.rename(libraryID, id, next);
			return true;
		}
		catch (error) {
			Zotero.alert(entry.win, "Rename Canvas", error.message);
			return false;
		}
	},

	async deleteBoard(entry) {
		const { libraryID, id, name } = entry.board;
		const text = `Delete the canvas “${name}”? Its papers stay in your library. A copy of the canvas is kept in the citation-graph folder of your Zotero data directory.`;
		if (!Services.prompt.confirm(entry.win, "Delete Canvas", text)) return false;
		return CitationGraphBoards.remove(libraryID, id);
	},

	// ------------------------------------------------------------------ adding papers
	/** Lets the board show these papers. Returns the ones it accepted. */
	allowPapers(entry, items) {
		const papers = CitationGraphModel.topLevel(items.filter(Boolean))
			.filter(item => item.libraryID === entry.board.libraryID && !item.deleted);
		for (const paper of papers) entry.added.add(paper.id);
		return papers.map(paper => String(paper.id));
	},

	/** Add to Canvas in Zotero's item menu: choose a board of the papers' library
	 * from a second menu at the selected row, or make a new one. */
	async chooseBoardFor(items, win) {
		const papers = CitationGraphModel.topLevel(items.filter(Boolean)).filter(item => !item.deleted);
		if (!papers.length || !win?.ZoteroPane) return;
		const libraryID = papers[0].libraryID;
		const boards = await CitationGraphBoards.list(libraryID);
		const choices = boards.map(board => ({ id: "board:" + board.id, label: board.name }));
		if (choices.length) choices.push({ separator: true });
		choices.push({ id: "new", label: "New Canvas…" });
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const tree = view.getElement ? view.getElement("zotero-items-tree") : win.document.getElementById("zotero-items-tree");
		const anchor = tree?.querySelector('[aria-selected="true"]') || tree || win.document.documentElement;
		const choice = await this.showMenu(anchor, choices, 28, 6);
		if (!choice) return;
		const board = choice === "new" ? await this.newBoard(win, libraryID) : await CitationGraphBoards.get(libraryID, choice.slice(6));
		if (board) await this.addToBoard(board, papers.filter(paper => paper.libraryID === libraryID), win);
	},

	/** Hands papers of the library to the page of a board. A page that is loading
	 * or that rests takes them once it shows its canvas and is the one that edits. */
	dropOnBoard(entry, ids, x, y) {
		const drop = Number.isFinite(x) && Number.isFinite(y) ? { ids, x, y } : { ids };
		(entry.pendingDrops ||= []).push(drop);
		this.deliverDrops(entry);
	},

	deliverDrops(entry) {
		if (!entry.pendingDrops?.length || !entry.canvasShown || entry.suspended || entry.closed) return;
		for (const drop of entry.pendingDrops.splice(0)) this.post(entry.iframe, { cg: "libraryDrop", ...drop });
	},

	/** The page of a board shows its canvas, also after it was loaded again. */
	canvasReady(entry) {
		if (!entry.board) return;
		entry.canvasShown = true;
		this.deliverDrops(entry);
	},

	/** The menu command: put the selected papers on a board and show it. */
	async addToBoard(board, items, win) {
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const pane = this._libraryPanes.get(view);
		// The page in front takes the papers, then the page that edits the board.
		const open = this.canvasEntries(board).filter(page => page.win === win);
		const shown = CitationGraphEditors.selectedPage(this, win);
		let entry = open.find(page => page === shown) || open.find(page => CitationGraphEditors.edits(page)) || open[0];
		// As from the list of canvases: the panel opens for it where the list allows one.
		if (!entry && pane && !pane.table) pane.open();
		if (!entry && pane?.libraryID === board.libraryID) entry = await pane.showBoard(board);
		if (!entry) {
			const tabID = await this.openCanvas(board, { win });
			entry = this._tabs.get(tabID);
		}
		else if (entry.tabID) win.Zotero_Tabs.select(entry.tabID);
		// The pane may show its graph, or another library tab may be in front.
		else if (entry.libraryPane) entry = await entry.libraryPane.showBoard(board) || entry;
		if (!entry) return;
		const ids = this.allowPapers(entry, items);
		if (!ids.length) return;
		this.dropOnBoard(entry, ids);
	}
};
