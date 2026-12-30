/* The Desk has one canvas per scope. The page owns selection, navigation
 * and saves. Canvas owns its cards, controls and undo history. */
(function () {
	"use strict";

	class DeskView {
		constructor(app) {
			this.app = app;
			this.pages = new window.CGDeskPages(app.host);
			this.revision = 0;
			this.zoteroNotes = new Map();
		}

		get viewport() {
			return this.canvas?.viewport;
		}

		get root() {
			return this.canvas?.root;
		}

		mount(stage) {
			this.stage = stage;
			if (this.pages.closed) this.pages = new window.CGDeskPages(this.app.host);
			this.canvas ||= new window.CGDeskCanvas(this);
			this.canvas.open();
			this.selection();
		}

		unmount() {
			this.cancelDrag?.();
			this.canvas.close();
			this.pages.destroy();
			this.source = this.stage = null;
		}

		// Zotero sends a new object for each data refresh. One refresh can
		// produce multiple calls to restyle, so read linked notes only once.
		generation() {
			if (this.source !== this.app.data) {
				this.source = this.app.data;
				this.zoteroNotes.clear();
				this.revision++;
			}
			return this.revision;
		}

		setData() {
			// A notification can arrive in the middle of typing. The selected
			// library item can still be the paper picked before the new note.
			this.canvas.refreshPapers(this.generation());
			this.updateControls();
		}

		restyle() {
			this.setData();
		}

		// Newly loaded icons must not interrupt typing or restart PDF rendering.
		refreshIcons() {
			for (const header of this.root.querySelectorAll("[data-item] > header")) {
				const paper = this.app.byID.get(header.parentElement.dataset.item);
				if (paper && !header.querySelector(".ti")) {
					header.insertAdjacentHTML("afterbegin", this.app.typeIcon(paper));
				}
			}
		}

		finishNote() {
			this.canvas?.notes.finish();
		}

		remember() {
			if (this.canvas?.active) this.canvas.save();
		}

		// The same paper may have a full card and several pinned pages.
		// Prefer the card that the user last selected.
		pageOf(id) {
			const paper = this.app.byID.get(String(id));
			if (!paper || !this.canvas?.active) return 0;
			const active = this.canvas.pageOf(paper);
			if (active != null) return active;
			const card = this.canvas.cards.find(card => card.kind === "paper" && card.key === paper.key);
			return card?.page ? card.page - 1 : 0;
		}

		paperMenu(ids) {
			return ids.length === 1 ? this.canvas.paperMenu(this.app.byID.get(ids[0])) : [];
		}

		command(action, { paper } = {}) {
			if (action === "note") return this.canvas.addNote(paper);
			return this.canvas.command(action);
		}

		pinZoteroNote(paper, source, options) {
			return this.canvas.pinZoteroNote(paper, source, options);
		}

		selectedNoteID() {
			const board = this.canvas;
			if (!board?.active || !board.selection) return null;
			const note = board.cards.find(card => card.id === board.selection && card.kind === "note");
			return note ? String(note.id) : null;
		}

		goToNote(id) {
			return this.canvas.goToNote(id);
		}

		pick(id) {
			this.canvas?.pick(id);
		}

		selection() {
			const ids = this.app.selected;
			if (!this.canvas.notes.current && (ids.size === 1 || this.app.settings?.embedded)) {
				this.canvas.selectPaper(ids.size === 1 ? ids.values().next().value : null);
			}
			this.updateControls();
		}

		updateControls() {
			this.canvas.updateTools();
			this.highlightGroup(null);
		}

		// Search and group filters should leave the saved board intact.
		highlightGroup(group) {
			const { app } = this;
			for (const element of this.root.querySelectorAll("[data-item]")) {
				const paper = app.byID.get(element.dataset.item);
				if (!paper) continue;
				const dim = app.hidden.has(paper.g) || (group && group !== paper.g)
					|| (!app.selected.size && app.query && !app.matches(paper, app.query));
				element.classList.toggle("dim", !!dim);
			}
		}

		centre(id) {
			this.canvas.findPaper(id);
		}

		anchor(id) {
			return this.canvas.anchor(id);
		}

		fit(animate) {
			this.canvas.fit(animate);
		}

		zoom(factor) {
			this.viewport.zoomBy(factor);
		}

		resized() {
			this.canvas.resized();
		}

		key(event) {
			return this.canvas.key(event);
		}

		/** A release commits the drag. A cancellation keeps any positions already
		 * changed, without treating a cancelled gesture as a click or a new link. */
		trackDrag(pointerId, move, up) {
			this.cancelDrag?.();
			const moved = event => {
				if (event.pointerId === pointerId) move(event);
			};
			const finish = event => {
				if (event && event.pointerId !== pointerId) return;
				window.removeEventListener("pointermove", moved);
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", cancel);
				window.removeEventListener("blur", cancel);
				this.cancelDrag = null;
				up(event);
			};
			const cancel = event => {
				if (event?.pointerId == null || event.pointerId === pointerId) finish(null);
			};
			this.cancelDrag = cancel;
			window.addEventListener("pointermove", moved);
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", cancel);
			window.addEventListener("blur", cancel);
		}
	}

	window.CGDeskView = DeskView;
})();
