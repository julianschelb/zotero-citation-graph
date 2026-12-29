/* Note previews and links for one Desk. The saved note stores Zotero keys,
 * while preview text and request identity belong only to the mounted view. */
(function () {
	"use strict";

	class DeskNoteController {
		constructor(view, newID, pageHeight) {
			this.view = view;
			this.newID = newID;
			this.pageHeight = pageHeight;
			this.noteWidth = window.CGDeskLayouts.noteWidth;
			this.previews = new Map();
			this.requests = new WeakMap();
		}

		clear() {
			this.previews.clear();
			this.requests = new WeakMap();
			this.pinRequest = null;
		}

		async followNote(note, button) {
			this.view.finishNote?.();
			const papers = note.paperKeys.map(key => this.view.app.byKey.get(key)).filter(Boolean);
			if (!papers.length) return;
			let id = papers[0].id;
			if (papers.length > 1) {
				const rect = button.getBoundingClientRect();
				const items = papers.map(paper => this.notePaperItem(paper.id, paper));
				id = await this.view.app.host.menu(items, rect.left, rect.bottom);
			}
			if (!id || !button.isConnected || !this.view.app.byID.has(id)) return;
			this.view.pick({ type: "note", id: note.id });
			this.view.app.goToPaper(id);
		}

		notePaperItem(id, paper) {
			if (!paper) return { id, label: "Paper outside this view" };
			const label = `${paper.label} · ${paper.title}`.replace(/\s+/g, " ");
			return { id, itemType: paper.type, label: label.length > 86 ? label.slice(0, 85) + "…" : label };
		}

		/** A pin is a stable reference. The note body always belongs to Zotero. */
		async pinZoteroNote(paper, source, { record = true } = {}) {
			const request = {};
			this.pinRequest = request;
			const data = await this.view.app.host.deskNote(paper.id, source.key);
			// A refresh replaces the selection Set, while a modifier-click can
			// mutate it in place. Check the actual paper before taking focus.
			const selected = this.view.app.selected;
			if (request !== this.pinRequest || this.view.app.view !== this.view || selected.size !== 1 || !selected.has(paper.id) ||
				this.view.app.byID.get(paper.id)?.key !== paper.key) return;
			if (!data || data.key !== source.key) throw new Error("This Zotero note is no longer attached to the paper.");
			let note = this.view.desk.notes.find(n => n.zoteroKey === source.key && n.paperKeys?.[0] === paper.key);
			if (!note) {
				this.view.pushUndo("notes");
				note = {
					id: this.newID(), zoteroKey: source.key, paperKeys: [paper.key],
					...this.view.notePosition(paper, null, this.pageHeight), w: this.noteWidth, colour: "sky"
				};
				this.view.desk.notes.push(note);
				this.view.app.save();
			}
			if (record) this.view.app.navigation.remember({ note: note.id });
			this.requests.delete(note);
			this.previews.set(note.id, data);
			this.render();
			this.view.goToNote(note.id);
			this.view.app.navigation.update();
		}

		setNotePaper(button, paper) {
			button.dataset.paperKey = paper.key;
			button.textContent = paper.label;
			button.insertAdjacentHTML("afterbegin", this.view.app.typeIcon(paper));
			button.title = `Go to ${paper.title}`;
		}

		// Metadata can change while a sticky note is being edited. Refresh
		// its shortcut without replacing the editor or disturbing the caret.
		refreshNoteLinks() {
			for (const [note, element] of this.view.noteElements) {
				const button = element.querySelector(".note-paper[data-paper-key]");
				const paper = button && this.view.app.byKey.get(button.dataset.paperKey);
				if (paper) this.setNotePaper(button, paper);
				if (note.zoteroKey) this.refreshZoteroNote(note);
			}
		}

		// Track the link, since a colour change or another note being added
		// can replace its DOM element while Zotero is reading the note.
		async refreshZoteroNote(note) {
			const paper = this.view.app.byKey.get(note.paperKeys?.[0]);
			const request = {};
			this.requests.set(note, request);
			let data;
			try {
				if (paper) data = await this.view.app.host.deskNote(paper.id, note.zoteroKey);
			}
			catch {
				// A tab, paper or note may have been removed during the lookup.
			}
			if (this.requests.get(note) !== request) return;
			this.requests.delete(note);
			const element = this.view.noteElements.get(note);
			if (!element) return;
			if (data && data.key === note.zoteroKey) this.previews.set(note.id, data);
			else this.previews.delete(note.id);
			this.paintZoteroNote(note, element);
		}

		paintZoteroNote(note, element) {
			const data = this.previews.get(note.id);
			const open = element.querySelector(".note-open");
			open.disabled = !data;
			open.title = data ? "Open in Zotero" : "This note is no longer available for this paper";
			const text = element.querySelector(".note-text");
			text.textContent = data ? data.text || data.title : "Note unavailable";
			const expand = element.querySelector(".note-expand");
			expand.hidden = !data || (!note.expanded && text.scrollHeight <= text.clientHeight);
		}

		async openZoteroNote(note) {
			const data = this.previews.get(note.id);
			const paper = this.view.app.byKey.get(note.paperKeys?.[0]);
			if (!paper || !data) return;
			try {
				await this.view.app.navigatePaper(paper.id, "note", data.id);
			}
			catch {
				if (this.view.noteElements.has(note)) this.refreshZoteroNote(note);
			}
		}

		zoteroNoteControls(note, element) {
			const open = document.createElement("button");
			open.className = "note-open";
			open.textContent = "Zotero note";
			open.onclick = () => this.openZoteroNote(note);
			element.appendChild(open);
			const expand = document.createElement("button");
			expand.className = "note-expand";
			const update = () => {
				element.classList.toggle("expanded", !!note.expanded);
				expand.setAttribute("aria-expanded", !!note.expanded);
				expand.textContent = note.expanded ? "Show less" : "Show more";
			};
			expand.onclick = () => {
				note.expanded = !note.expanded;
				update();
				this.view.app.save();
			};
			update();
			element.appendChild(expand);
		}

		menuItems(note, keys, additions) {
			const items = [
				note.zoteroKey ? { id: "open", label: "Open in Zotero", disabled: !this.previews.has(note.id) }
					: { id: "edit", label: "Edit Note" },
				...window.CGDeskNotes.appearanceMenu(note)
			];
			if (!note.zoteroKey) {
				items.push({ separator: true },
					{ id: "add", label: additions.length > 1 ? `Link to ${additions.length} Selected Papers` : "Link to Selected Paper", disabled: !additions.length });
				if (keys.length === 1) items.push({ id: "clear", label: "Unlink Paper" });
				else if (keys.length) {
					const remove = keys.map(key => this.notePaperItem(key, this.view.app.byKey.get(key)));
					items.push({ label: "Unlink Paper", items: remove }, { id: "clear", label: "Unlink All Papers" });
				}
			}
			items.push({ separator: true }, { id: "remove", label: "Remove from Desk" });
			return items;
		}

		async noteMenu(event, note) {
			event.preventDefault();
			if (event.target.isContentEditable) return;
			this.view.finishNote?.();
			const keys = note.paperKeys || [];
			const attached = new Set(keys);
			const additions = [...this.view.app.selected].map(id => this.view.app.byID.get(id)).filter(n => n && !attached.has(n.key));
			const items = this.menuItems(note, keys, additions);
			const anchor = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
			const choice = await this.view.app.host.menu(items, anchor?.left ?? event.clientX, anchor?.bottom ?? event.clientY);
			if (!choice || this.view.app.view !== this.view || !this.view.noteElements.has(note)) return;
			if (choice === "open") return this.openZoteroNote(note);
			if (choice === "remove") {
				this.view.pick({ type: "note", id: note.id });
				return this.view.removePicked();
			}
			if (choice === "edit") {
				this.view.app.goToNote(note.id);
				this.view.editText(this.view.noteElements.get(note).firstChild, note, "text", { multiline: true });
				return;
			}
			this.changeNote(note, choice, keys, additions);
		}

		changeNote(note, choice, keys, additions) {
			// A menu can outlive a modifier-click or a library refresh.
			if (choice === "add" && additions.some(n => !this.view.app.selected.has(n.id) || !this.view.app.byKey.has(n.key))) return;
			this.view.pushUndo("notes");
			const [field, value] = choice.split(":");
			if (field === "colour" || field === "size") note[field] = value;
			else if (choice === "add") note.paperKeys = keys.concat(additions.map(n => n.key));
			else if (choice === "clear") delete note.paperKeys;
			else note.paperKeys = keys.filter(key => key !== choice);
			this.render();
			this.view.app.renderStatus();
			this.view.app.save();
		}

		render({ refresh = false } = {}) {
			this.view.finishNote?.();
			this.view.elNotes.replaceChildren();
			this.view.noteElements.clear();
			const pinned = new Set(this.view.desk.notes.filter(note => note.zoteroKey).map(note => note.id));
			for (const id of this.previews.keys()) if (!pinned.has(id)) this.previews.delete(id);
			for (const note of this.view.desk.notes) {
				const el = document.createElement("div");
				el.className = "note";
				el.dataset.id = note.id;
				el.dataset.colour = note.colour || "lemon";
				el.dataset.size = note.size || "medium";
				Object.assign(el.style, { left: `${note.x}px`, top: `${note.y}px`, width: `${note.w || this.noteWidth}px` });
				const text = document.createElement("div");
				text.className = "note-text";
				text.dataset.placeholder = "Double-click to write";
				el.appendChild(text);
				if (note.zoteroKey) {
					el.classList.add("zotero-note");
					this.zoteroNoteControls(note, el);
				}
				else window.CGDeskNotes.render(text, note);
				const linked = (note.paperKeys || []).map(key => this.view.app.byKey.get(key)).filter(Boolean);
				if (linked.length) {
					const button = document.createElement("button");
					button.className = "note-paper";
					if (linked.length === 1) this.setNotePaper(button, linked[0]);
					else {
						button.textContent = `${linked.length} papers`;
						button.title = "Go to a linked paper";
						button.setAttribute("aria-haspopup", "menu");
					}
					button.addEventListener("click", () => this.followNote(note, button));
					el.appendChild(button);
				}
				const menu = document.createElement("button");
				menu.className = "note-menu";
				menu.title = "Note Options";
				menu.setAttribute("aria-label", menu.title);
				menu.setAttribute("aria-haspopup", "menu");
				menu.textContent = "⋯";
				menu.onclick = e => this.noteMenu(e, note);
				el.appendChild(menu);
				el.classList.toggle("sel", this.view.selectedNoteID() === note.id);
				el.addEventListener("pointerdown", e => this.view.noteDown(e, note));
				el.addEventListener("contextmenu", e => this.noteMenu(e, note));
				el.addEventListener("dblclick", e => {
					if (e.target.closest("button")) return;
					if (note.zoteroKey) this.openZoteroNote(note);
					else this.view.editText(text, note, "text", { multiline: true });
				});
				this.view.elNotes.appendChild(el);
				this.view.noteElements.set(note, el);
				if (note.zoteroKey) {
					this.paintZoteroNote(note, el);
					if (refresh || (!this.previews.has(note.id) && !this.requests.has(note))) this.refreshZoteroNote(note);
				}
			}
		}

	}

	window.CGDeskNoteController = DeskNoteController;
})();
