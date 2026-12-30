/* One board per Desk. The host checks saved boards before loading them.
 * Keep the original Desk alongside the first import for downgrade recovery. */
(function () {
	"use strict";

	const imageBudget = 4 * 1024 * 1024;
	const raster = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

	// The host validates files. Recheck image sources here as restored tabs
	// can supply state directly, before assigning a value to an image src.
	function validImage(src) {
		return typeof src === "string" && src.length <= imageBudget && raster.test(src);
	}

	function validCamera(transform) {
		if (!Array.isArray(transform) || transform.length !== 3 || !transform.every(Number.isFinite)) return null;
		const [x, y, k] = transform;
		return k > 0 && k <= 4 ? { x, y, k } : null;
	}

	function copyMarks(marks, text) {
		if (!Array.isArray(marks)) return;
		const copies = [];
		let offset = 0;
		for (const mark of marks) {
			if (!mark || typeof mark.style !== "string" || !/^[bius]{1,4}$/.test(mark.style)) continue;
			const { start, end, style } = mark;
			if (!Number.isInteger(start) || !Number.isInteger(end) || start < offset || start >= end || end > text.length) continue;
			copies.push({ start, end, style });
			offset = end;
		}
		return copies.length ? copies : undefined;
	}

	// Zotero notes are references. Fetch their current text from the paper
	// when rendering, without copying private or outdated previews to disk.
	function noteFields(note) {
		const fields = {};
		if (note.legacyNoteID) fields.legacyNoteID = String(note.legacyNoteID);
		if (Array.isArray(note.paperKeys)) fields.paperKeys = note.paperKeys.filter(key => typeof key === "string" && key);
		if (typeof note.colour === "string") fields.colour = note.colour;
		if (typeof note.size === "string") fields.size = note.size;
		if (typeof note.zoteroKey === "string" && note.zoteroKey) fields.zoteroKey = note.zoteroKey;
		else {
			// An older note can have formatting ranges and no text at all.
			fields.text = typeof note.text === "string" ? note.text : "";
			const marks = copyMarks(note.marks, fields.text);
			if (marks) fields.marks = marks;
		}
		return fields;
	}

	function copyCard(card) {
		const { id, kind, x, y, w, h } = card;
		const copy = { id, kind, x, y, w, h };
		if (kind === "note") return Object.assign(copy, noteFields(card));
		if (kind === "paper" || kind === "page") {
			copy.key = card.key;
			if (card.attachment) copy.attachment = card.attachment;
			if (card.page != null) copy.page = card.page;
		}
		else {
			copy.title = card.title || "";
			if (kind === "image") copy.src = card.src;
			if (card.colour) copy.colour = card.colour;
			if (card.auto) copy.auto = true;
		}
		return copy;
	}

	function copyLink({ id, from, to, label }) {
		return label ? { id, from, to, label } : { id, from, to };
	}

	function placement(item, w, h) {
		return {
			x: Number.isFinite(item.x) ? item.x : 0,
			y: Number.isFinite(item.y) ? item.y : 0,
			w: Number.isFinite(item.w) && item.w > 0 ? item.w : w,
			h: Number.isFinite(item.h) && item.h > 0 ? item.h : h
		};
	}

	function importPaper(id, key, item, attachment) {
		const card = { kind: "paper", id, key, ...placement(item, 160, 268) };
		if (attachment) card.attachment = attachment;
		if (Number.isSafeInteger(item.page) && item.page > 0) card.page = item.page;
		else if (attachment) card.page = 1;
		return card;
	}

	function importHeading(id, kind, item) {
		const card = { kind, id, ...placement(item, 240, kind === "label" ? 52 : 200) };
		card.title = typeof item.title === "string" ? item.title : "";
		if (typeof item.colour === "string" && /^--[\w-]+$/.test(item.colour)) card.colour = item.colour;
		if (item.auto) card.auto = true;
		return card;
	}

	function importLegacyDesk(desk, byKey) {
		const cards = [], links = [];
		const papers = new Map();
		let nextID = 1;

		// Keep missing papers in place. They may become available again
		// after a sync or a change to the collection's filters.
		for (const [key, item] of Object.entries(desk.cards || {})) {
			if (!key) continue;
			const card = importPaper(nextID++, key, item, byKey?.get(key)?.pdf?.key);
			papers.set(key, card.id);
			cards.push(card);
		}
		for (const note of desk.notes || []) {
			const card = { kind: "note", id: nextID++, ...placement(note, 180, 157), ...noteFields(note) };
			if (note.id != null) card.legacyNoteID = String(note.id);
			cards.push(card);
		}
		for (const kind of ["frame", "label"]) {
			for (const item of desk[kind + "s"] || []) cards.push(importHeading(nextID++, kind, item));
		}

		// Links use card IDs so a paper and several pins can coexist.
		for (const { a, b, label } of desk.links || []) {
			const from = papers.get(a), to = papers.get(b);
			if (!from || !to || from === to) continue;
			links.push(copyLink({ id: nextID++, from, to, label: typeof label === "string" ? label : "" }));
		}
		return { version: 1, cards, links };
	}

	class CanvasState {
		constructor(app) {
			this.app = app;
		}

		static canAddImage(cards, src) {
			if (!validImage(src)) return false;
			let remaining = imageBudget - src.length;
			for (const card of cards) {
				if (card.kind === "image") remaining -= card.src.length;
			}
			return remaining >= 0;
		}

		canAddImage(cards, src) {
			return CanvasState.canAddImage(cards, src);
		}

		restore() {
			const desk = this.app.state.desk;
			// An empty saved board is intentional. Never repopulate it from
			// the legacy layout after the user removes the last card.
			if (!Object.hasOwn(desk, "canvas")) {
				desk.canvas = importLegacyDesk(desk, this.app.byKey);
				if (desk.canvas.cards.length) this.app.save();
			}
			const { version, cards, links } = desk.canvas;
			if (version !== 1) throw new Error("Unsupported Desk version.");
			let nextID = 1, remaining = imageBudget;
			for (const card of cards) {
				nextID = Math.max(nextID, card.id + 1);
				if (card.kind !== "image") continue;
				if (!validImage(card.src) || card.src.length > remaining) throw new Error("Invalid Desk image.");
				remaining -= card.src.length;
			}
			for (const link of links) nextID = Math.max(nextID, link.id + 1);
			return { cards: cards.map(copyCard), links: links.map(copyLink), nextID, camera: validCamera(desk.transform) };
		}

		save(board) {
			const desk = this.app.state.desk;
			const { t, moved } = board.viewport;
			desk.transform = moved && t ? [t.x, t.y, t.k] : null;
			desk.canvas = { version: 1, cards: board.cards.map(copyCard), links: board.links.map(copyLink) };
			// The page batches writes and also takes a synchronous snapshot on close.
			this.app.save();
		}
	}

	window.CGCanvasState = CanvasState;
})();
