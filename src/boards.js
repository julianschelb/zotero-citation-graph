/* Named canvases. Each board has a file of its own in <data dir>/citation-graph/boards,
 * so that a graph tab and a canvas never write the same file. Earlier versions kept one
 * Desk inside the saved view of each collection, library or selection. Such a board is
 * read from that file until its first save here. The original is never changed, and a
 * previous version still opens it.
 */
/* global IOUtils, PathUtils, Zotero, CitationGraphDesk, CitationGraphDeskSession, CitationGraphResolver */
"use strict";

var CitationGraphBoards = {
	MAX_NAME: 100,
	_index: null,                       // { version, boards: [{ libraryID, id, name, legacy?, hidden? }], scanned: { file name: modified } }
	_loading: null,
	_scan: null,
	onChange: null,                     // called after the list of boards changed

	folder: "boards",

	get dir() {
		return PathUtils.join(CitationGraphResolver.dir, this.folder);
	},

	// Disk access, validation, the save queue and the revisions are those of the
	// saved views, so that one flush and one conflict check cover both folders.
	get MAX_STATE() {
		return CitationGraphDesk.MAX_STATE;
	},

	get _revisions() {
		return CitationGraphDesk._revisions;
	},

	get _recoveries() {
		return CitationGraphDesk._recoveries;
	},

	enqueue(file, operation) {
		return CitationGraphDesk.enqueue(file, operation);
	},

	checkState(json, allowOversize) {
		return CitationGraphDesk.checkState(json, allowOversize);
	},

	copyName(file, reason) {
		return CitationGraphDesk.copyName(file, reason);
	},

	readState(file, session) {
		return CitationGraphDesk.readState.call(this, file, session);
	},

	writeState(file, json) {
		return CitationGraphDesk.writeState.call(this, file, json);
	},

	get indexFile() {
		return PathUtils.join(this.dir, "index.json");
	},

	boardFile(board) {
		const id = String(board.id).replace(/[^\w.-]/g, "_");
		return PathUtils.join(this.dir, `${Number(board.libraryID)}-${id}.json`);
	},

	legacyFile(board) {
		return CitationGraphDesk.file(board.legacy);
	},

	session(board) {
		return new CitationGraphBoardSession(this, board);
	},

	// ------------------------------------------------------------------ the list of boards
	async index() {
		if (this._index) return this._index;
		this._loading ||= this.readIndex().finally(() => { this._loading = null; });
		return this._loading;
	},

	async readIndex() {
		let saved = null;
		try {
			if (await IOUtils.exists(this.indexFile)) saved = JSON.parse(await IOUtils.readUTF8(this.indexFile));
		}
		catch (error) {
			// The files of the boards are intact. Find the earlier ones again.
			Zotero.logError(error);
		}
		const boards = Array.isArray(saved?.boards) ? saved.boards.filter(board => this.isEntry(board)) : [];
		const scanned = saved?.scanned && typeof saved.scanned === "object" && !Array.isArray(saved.scanned) ? saved.scanned : {};
		this._index = { version: 1, boards, scanned: saved ? scanned : {} };
		return this._index;
	},

	isEntry(board) {
		return !!board && Number.isSafeInteger(board.libraryID) && typeof board.id === "string" && /^[\w.-]+$/.test(board.id)
			&& typeof board.name === "string" && (board.legacy === undefined || typeof board.legacy === "string");
	},

	writeIndex() {
		const json = JSON.stringify(this._index);
		return this.enqueue(this.indexFile, () => this.writeState(this.indexFile, json));
	},

	changed() {
		try {
			this.onChange?.();
		}
		catch (error) {
			Zotero.logError(error);
		}
	},

	/** The boards of one library by name, without those the user deleted. */
	async list(libraryID) {
		const { boards } = await this.index();
		return boards.filter(board => board.libraryID === libraryID && !board.hidden)
			.map(({ id, name, legacy }) => ({ libraryID, id, name, legacy }))
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
	},

	async get(libraryID, id) {
		const { boards } = await this.index();
		const board = boards.find(entry => entry.libraryID === libraryID && entry.id === id && !entry.hidden);
		return board ? { libraryID, id, name: board.name, legacy: board.legacy } : null;
	},

	// Names are unique within a library, ignoring case, so that the list and
	// the tab titles tell two boards apart.
	checkName(boards, libraryID, name, except = null) {
		const trimmed = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
		if (!trimmed) throw new Error("Give the canvas a name.");
		if (trimmed.length > this.MAX_NAME) throw new Error(`A canvas name can have up to ${this.MAX_NAME} characters.`);
		const same = boards.some(board => board.libraryID === libraryID && board.id !== except && !board.hidden
			&& board.name.localeCompare(trimmed, undefined, { sensitivity: "base" }) === 0);
		if (same) throw new Error(`This library already has a canvas named “${trimmed}”.`);
		return trimmed;
	},

	// A name that is taken gets a number, as Zotero does for a second "New Collection".
	freeName(boards, libraryID, name) {
		const base = (name.trim().replace(/\s+/g, " ") || "Canvas").slice(0, this.MAX_NAME - 6);
		for (let count = 1; ; count++) {
			const candidate = count === 1 ? base : `${base} ${count}`;
			try {
				return this.checkName(boards, libraryID, candidate);
			}
			catch {
				// Try the next number.
			}
		}
	},

	newID(boards, libraryID) {
		for (;;) {
			const id = "B" + Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, "0");
			if (!boards.some(board => board.libraryID === libraryID && board.id === id)) return id;
		}
	},

	async create(libraryID, name) {
		if (!Number.isSafeInteger(libraryID)) throw new Error("Unknown library.");
		const index = await this.index();
		const board = { libraryID, id: this.newID(index.boards, libraryID), name: this.checkName(index.boards, libraryID, name) };
		index.boards.push(board);
		await this.writeIndex();
		this.changed();
		return { ...board };
	},

	async rename(libraryID, id, name) {
		const index = await this.index();
		const board = index.boards.find(entry => entry.libraryID === libraryID && entry.id === id && !entry.hidden);
		if (!board) throw new Error("This canvas no longer exists.");
		board.name = this.checkName(index.boards, libraryID, name, id);
		await this.writeIndex();
		this.changed();
		return { libraryID, id, name: board.name, legacy: board.legacy };
	},

	/** Takes the board off the list. Its file stays in the folder as a dated copy. An
	 * earlier board that was never saved here keeps its original file untouched. */
	async remove(libraryID, id) {
		const index = await this.index();
		const board = index.boards.find(entry => entry.libraryID === libraryID && entry.id === id && !entry.hidden);
		if (!board) return false;
		const file = this.boardFile(board);
		await this.enqueue(file, async () => {
			if (await IOUtils.exists(file)) await IOUtils.move(file, this.copyName(file, "deleted"));
			if (await IOUtils.exists(file + ".bak")) await IOUtils.remove(file + ".bak");
		});
		this._revisions.delete(file);
		// The earlier file is still there. Do not offer it again after the next scan.
		if (board.legacy) board.hidden = true;
		else index.boards.splice(index.boards.indexOf(board), 1);
		await this.writeIndex();
		this.changed();
		return true;
	},

	// ------------------------------------------------------------------ contents
	hasContent(state) {
		const desk = state?.desk;
		if (!desk || typeof desk !== "object") return false;
		if (desk.canvas) return Array.isArray(desk.canvas.cards) && desk.canvas.cards.length > 0;
		// Before 0.9 the Desk was a set of lists. The page imports them on first opening.
		return ["notes", "frames", "labels", "links"].some(key => Array.isArray(desk[key]) && desk[key].length > 0)
			|| (!!desk.cards && typeof desk.cards === "object" && Object.keys(desk.cards).length > 0);
	},

	/** The keys of the papers that the saved state shows or links to. */
	paperKeysOf(state) {
		const desk = state?.desk;
		if (!desk || typeof desk !== "object") return new Set();
		const list = value => Array.isArray(value) ? value : [];
		const keys = desk.canvas ? this.canvasKeys(list(desk.canvas.cards)) : this.listKeys(desk, list);
		return new Set(keys.filter(key => typeof key === "string" && key));
	},

	canvasKeys(cards) {
		return cards.flatMap(card => {
			const shown = card?.kind === "paper" || card?.kind === "page" ? [card.key] : [];
			return shown.concat(Array.isArray(card?.paperKeys) ? card.paperKeys : []);
		});
	},

	// Before 0.9: papers by key, notes with shortcuts to papers, links between two keys.
	listKeys(desk, list) {
		const cards = desk.cards && typeof desk.cards === "object" ? Object.keys(desk.cards) : [];
		const notes = list(desk.notes).flatMap(note => list(note?.paperKeys));
		const links = list(desk.links).flatMap(link => [link?.a, link?.b]);
		return [...cards, ...notes, ...links];
	},

	// Only the board travels. Positions in the graph, the Timeline and the
	// selection belong to the collection it was drawn for.
	boardSlice(json) {
		const state = JSON.parse(json);
		for (const key of ["graph", "timeline", "sidebar", "selected", "hidden"]) delete state[key];
		state.view = "desk";
		return JSON.stringify(state);
	},

	/** The earlier Desk of a board that has not been saved here yet. */
	legacyState(board) {
		const file = this.legacyFile(board);
		return CitationGraphDesk.enqueue(file, async () => {
			const saved = await CitationGraphDesk.readState(file, {});
			return saved ? this.boardSlice(saved.restored) : null;
		});
	},

	/** The board of a saved view that an earlier version left on its Desk. Such a
	 * tab comes back as the canvas of that board. An empty Desk has no board. */
	async leftOnDesk(scopeKey) {
		const { boards } = await this.index();
		const board = boards.find(entry => entry.legacy === scopeKey && !entry.hidden);
		if (!board) return null;
		try {
			const file = this.legacyFile(board);
			const saved = await CitationGraphDesk.enqueue(file, () => CitationGraphDesk.readState(file, {}));
			return saved && JSON.parse(saved.restored).view === "desk" ? this.get(board.libraryID, board.id) : null;
		}
		catch (error) {
			Zotero.logError(error);
			return null;
		}
	},

	/** What is on the board right now, after every pending save. */
	async currentState(board) {
		const file = this.boardFile(board);
		const own = await this.enqueue(file, async () => (await IOUtils.exists(file)) ? IOUtils.readUTF8(file) : null);
		return own ?? (board.legacy ? this.legacyState(board) : null);
	},

	async paperKeys(board) {
		try {
			const json = await this.currentState(board);
			return json ? this.paperKeysOf(JSON.parse(json)) : new Set();
		}
		catch (error) {
			// The page reports a damaged board when it loads it. No paper is shown until then.
			Zotero.logError(error);
			return new Set();
		}
	},

	// ------------------------------------------------------------------ boards of earlier versions
	/** Finds the Desks of earlier versions that hold something. Runs in the background
	 * and reads only the files that changed since the last run: a saved view can be large. */
	scanLegacy() {
		this._scan ||= this.readLegacy().catch(error => Zotero.logError(error)).finally(() => { this._scan = null; });
		return this._scan;
	},

	/** Forget the list once a running scan has ended. The next start reads it from disk. */
	async reset() {
		await this._scan;
		await this._loading?.catch(() => {});
		this._index = null;
	},

	async readLegacy() {
		const index = await this.index();
		const folder = CitationGraphDesk.dir;
		if (!await IOUtils.exists(folder)) return;
		let changed = false;
		const present = new Set();
		for (const path of await IOUtils.getChildren(folder)) {
			const name = PathUtils.filename(path);
			const key = this.legacyKey(name);
			if (!key) continue;
			present.add(name);
			const modified = Math.trunc((await IOUtils.stat(path)).lastModified);
			if (index.scanned[name] === modified) continue;
			index.scanned[name] = modified;
			changed = true;
			if (await this.addLegacy(index, key, path)) this.changed();
		}
		for (const name of Object.keys(index.scanned)) {
			if (present.has(name)) continue;
			delete index.scanned[name];
			changed = true;
		}
		if (changed) await this.writeIndex();
	},

	// "1-CABCD1234.json", "1-library.json" and "1-S0123456789ab.json". Copies that the
	// plugin set aside after a conflict or damage have a second dot in their name.
	legacyKey(name) {
		const match = /^(\d+-(?:C[A-Z0-9]+|library|S[0-9a-f]{12}))\.json$/.exec(name);
		return match ? match[1] : null;
	},

	async addLegacy(index, key, path) {
		if (index.boards.some(board => board.legacy === key)) return false;
		let state;
		try {
			state = JSON.parse(await IOUtils.readUTF8(path));
		}
		catch {
			// The collection's own tab reports a file it cannot read.
			return false;
		}
		if (!this.hasContent(state)) return false;
		const libraryID = Number(key.split("-")[0]);
		const name = this.freeName(index.boards, libraryID, this.legacyName(libraryID, key, state));
		index.boards.push({ libraryID, id: "L" + key.slice(key.indexOf("-") + 1), name, legacy: key });
		return true;
	},

	legacyName(libraryID, key, state) {
		const kind = key.slice(key.indexOf("-") + 1);
		if (kind === "library") return Zotero.Libraries.get(libraryID)?.name || "Library";
		if (kind.startsWith("C")) {
			const collection = Zotero.Collections.getByLibraryAndKey(libraryID, kind.slice(1));
			return collection && !collection.deleted ? collection.name : "From a removed collection";
		}
		// A selection has no name of its own. Its first paper identifies it.
		const keys = [...this.paperKeysOf(state)];
		const title = keys.map(paperKey => Zotero.Items.getByLibraryAndKey(libraryID, paperKey)?.getField("title")).find(Boolean);
		if (!title) return "Selected papers";
		const first = title.length > 60 ? title.slice(0, 59).trimEnd() + "…" : title;
		return keys.length === 1 ? first : `${first} and ${keys.length - 1} more`;
	}
};

var CitationGraphBoardSession = class extends CitationGraphDeskSession {
	constructor(store, board) {
		super(store, store.boardFile(board));
		this.board = board;
	}

	// An earlier board stays in the file of its collection until the first
	// save here. That save goes to the board's own file.
	async load() {
		const own = await super.load();
		if (own !== null || !this.board.legacy) return own;
		return this.store.legacyState(this.board);
	}
};
