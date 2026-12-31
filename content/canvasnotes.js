/* Canvas notes use the Desk's plain text, formatting ranges and native menu.
 * The board owns layout and history. Browser undo handles a live edit. */
(function () {
	"use strict";

	const notes = window.CGDeskNotes;

	function applyText(card, draft) {
		card.text = draft.text;
		if (draft.marks) card.marks = draft.marks;
		else delete card.marks;
	}

	function appearance(element, card) {
		element.dataset.colour = card.colour || "lemon";
		element.dataset.size = card.size || "medium";
	}

	class CanvasNotes {
		constructor(board) {
			this.board = board;
		}

		render(el, card) {
			appearance(el, card);
			const header = el.querySelector("header");
			header.setAttribute("aria-label", "Note");
			header.title = "Drag to move this note";

			const text = document.createElement("div");
			text.className = "note-text";
			text.tabIndex = 0;
			text.dataset.placeholder = "Double-click to write";
			text.title = card.zoteroKey ? "Zotero note" : "Press Enter or F2 to edit";
			text.setAttribute("role", "textbox");
			text.setAttribute("aria-label", "Note text");
			text.setAttribute("aria-multiline", "true");
			text.setAttribute("aria-readonly", "true");
			text.setAttribute("aria-keyshortcuts", "Enter F2");
			notes.render(text, card);
			el.append(text);
			this.paperButtons(el, card);
			if (card.zoteroKey) this.preview(el, card);

			const menu = document.createElement("button");
			menu.className = "note-menu";
			menu.title = "Note Options";
			menu.setAttribute("aria-label", menu.title);
			menu.setAttribute("aria-haspopup", "menu");
			menu.textContent = "⋯";
			menu.onclick = e => this.menu(e, el, card);
			el.append(menu);

			el.addEventListener("contextmenu", e => {
				if (!text.isContentEditable) this.menu(e, el, card);
			});
			el.addEventListener("dblclick", e => {
				if (!e.target.closest("button")) this.edit(el, card);
			});
			text.addEventListener("keydown", e => {
				if (text.isContentEditable || !["Enter", "F2"].includes(e.key)) return;
				e.preventDefault();
				e.stopPropagation();
				this.edit(el, card);
			});
			text.addEventListener("pointerdown", e => {
				if (text.isContentEditable) e.stopPropagation();
			});
			text.addEventListener("wheel", e => {
				if (e.ctrlKey || e.metaKey || text.scrollHeight <= text.clientHeight) return;
				e.stopPropagation();
			});
			// The shared toolbar inserts plain text only. Keep the same paste or
			// drop from also creating an image or paper on the surrounding board.
			for (const type of ["paste", "drop"]) {
				text.addEventListener(type, e => {
					if (text.isContentEditable) e.stopPropagation();
				});
			}
		}

		paperButtons(el, card) {
			if (!card.paperKeys?.length) return;
			const links = document.createElement("div");
			links.className = "scratch-sources";
			for (const key of card.paperKeys) {
				const paper = this.board.app.byKey.get(key);
				if (!paper) continue;
				const button = document.createElement("button");
				button.className = "note-paper";
				button.dataset.paperKey = key;
				button.title = paper.title;
				button.textContent = paper.label;
				button.insertAdjacentHTML("afterbegin", this.board.app.typeIcon(paper));
				button.onclick = () => this.board.app.goToPaper(paper.id);
				links.append(button);
			}
			// A paper that left the collection leaves no empty row behind.
			if (links.firstElementChild) el.append(links);
		}

		// The saved card only holds the source keys. Fetch a fresh read-only
		// preview when the paper changes and discard results after unmount.
		async preview(el, card) {
			const { app } = this.board;
			const paper = app.byKey.get(card.paperKeys?.[0]);
			const open = document.createElement("button");
			open.className = "note-open";
			open.textContent = "Zotero note";
			open.title = open.textContent;
			open.disabled = true;
			el.querySelector("header").append(open);
			const text = el.querySelector(".note-text");
			text.textContent = "Loading note…";
			text.setAttribute("aria-keyshortcuts", "Enter");
			const data = paper && await app.host.deskNote(paper.id, card.zoteroKey).catch(() => null);
			if (!el.isConnected || !this.board.cards.includes(card)) return;
			if (!data || data.key !== card.zoteroKey) {
				text.title = open.title = text.textContent = "Note unavailable";
				return;
			}
			this.board.desk.zoteroNotes.set(card.id, { title: data.title });
			text.textContent = data.text || data.title;
			text.title = open.title = data.title ? "Open in Zotero: " + data.title : "Open in Zotero";
			open.disabled = false;
			open.onclick = () => app.navigatePaper(paper.id, "note", data.id).catch(() => {
				if (el.isConnected) this.board.message("Could not open this note in Zotero.");
			});
		}

		async menu(event, el, card) {
			event.preventDefault();
			this.finish();
			this.board.pick(card.id);
			const anchor = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
			const action = card.zoteroKey ? { id: "edit", label: "Open in Zotero", disabled: el.querySelector(".note-open").disabled }
				: { id: "edit", label: "Edit Note" };
			const items = [action, ...notes.appearanceMenu(card)];
			const choice = await this.board.app.host.menu(items, anchor?.left ?? event.clientX, anchor?.bottom ?? event.clientY)
				.catch(error => {
					if (el.isConnected) this.board.message(error.message);
				});
			// A tab switch, undo or deletion can detach the original card while
			// the native menu is still open.
			if (!choice || !el.isConnected || !this.board.cards.includes(card)) return;
			if (choice === "edit") return this.edit(el, card);
			if (!items.some(group => group.items?.some(option => option.id === choice))) return;
			const [field, value] = choice.split(":");
			if (el.dataset[field] === value) return;
			this.board.checkpoint();
			card[field] = value;
			appearance(el, card);
			this.board.save();
		}

		edit(el, card) {
			if (card.zoteroKey) return el.querySelector(".note-open").click();
			const text = el.querySelector(".note-text");
			if (!text || text.isContentEditable || !el.isConnected) return;
			this.finish();
			this.board.pick(card.id);
			const before = { text: card.text || "", marks: card.marks };
			text.contentEditable = "true";
			text.title = "Press Escape to cancel";
			text.setAttribute("aria-readonly", "false");
			text.focus({ preventScroll: true });
			document.getSelection().selectAllChildren(text);
			const toolbar = notes.toolbar(this.board.root, text);
			this.current = { text, card, before, toolbar };
			text.onblur = () => this.finish();
			text.oninput = () => {
				applyText(card, notes.read(text));
				this.board.save();
				toolbar.place();
			};
			text.onkeydown = e => {
				e.stopPropagation();
				if (e.isComposing) return;
				toolbar.key(e);
				if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
					e.preventDefault();
					this.finish(e.key !== "Escape");
					this.board.root.focus({ preventScroll: true });
				}
			};
		}

		finish(keep = true) {
			if (!this.current) return;
			const { text, card, before, toolbar } = this.current;
			this.current = null;
			toolbar.close();
			text.onblur = text.oninput = text.onkeydown = null;
			const after = keep ? notes.read(text, card) : before;
			text.contentEditable = "false";
			text.title = "Press Enter or F2 to edit";
			text.setAttribute("aria-readonly", "true");
			// Checkpoint the unedited value once, even after many input events.
			applyText(card, before);
			if (after.text !== before.text || JSON.stringify(after.marks) !== JSON.stringify(before.marks)) {
				this.board.checkpoint();
				applyText(card, after);
			}
			notes.render(text, card);
			this.board.save();
		}

		place() {
			this.current?.toolbar.place();
		}
	}

	window.CGCanvasNotes = CanvasNotes;
})();
