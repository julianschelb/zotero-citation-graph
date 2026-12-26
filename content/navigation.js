/* Paper navigation for a single tab. Keep history in memory, separate from the
 * collection's saved layout. Zotero resolves related library items on demand.
 */
(function () {
	"use strict";

	const compact = value => String(value || "").replace(/\s+/g, " ").trim();
	function menuTitle(title, limit = 86) {
		const text = compact(title);
		return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
	}

	class Navigation {
		constructor(app) {
			this.app = app;
			this.back = [];
			this.forward = [];
			this.moving = false;
			this.menuRequest = null;
		}

		/** A destination is either a single paper or a sticky note on the Desk. */
		current() {
			const { state, view, selected, el } = this.app;
			const note = view?.selectedNoteID?.();
			const paper = selected.size === 1 ? selected.values().next().value : null;
			if (!paper && !note) return null;
			const viewport = view?.viewport;
			return {
				paper, note, view: state.view, layout: state.graph.layout,
				colour: state.colorBy, hidden: state.hidden.slice(), query: el.search?.value || "",
				transform: viewport && { ...viewport.t }, moved: viewport?.moved
			};
		}

		exists(entry) {
			return entry.note ? this.app.state.desk.notes.some(note => note.id === entry.note)
				: this.app.byID.has(entry.paper);
		}

		remember(next) {
			if (this.moving) return;
			const here = this.current();
			if ((next.paper && next.paper === here?.paper) || (next.note && next.note === here?.note)) return;
			this.forward.length = 0;
			if (!here) return;
			this.back.push(here);
			if (this.back.length > 60) this.back.shift();
		}

		move(direction) {
			const app = this.app;
			const [from, to] = direction === "back" ? [this.back, this.forward] : [this.forward, this.back];
			while (from.length && !this.exists(from.at(-1))) from.pop();
			const target = from.pop();
			if (!target) return this.update();
			const here = this.current();
			if (here) to.push(here);
			this.moving = true;
			try {
				app.setView(target.view);
				const sameGrouping = app.state.colorBy === target.colour;
				if (sameGrouping) {
					const hidden = target.hidden.filter(key => app.groups.some(group => group.key === key));
					if (hidden.length !== app.hidden.size || hidden.some(key => !app.hidden.has(key))) app.setHidden(hidden);
				}
				if (app.el.search && target.query !== app.el.search.value) {
					app.el.search.value = target.query;
					app.filterChanged();
				}
				// Restore the framing before revealing the target. It may have moved
				// since the snapshot, or the window may now be smaller.
				if (target.transform && sameGrouping && (target.view !== "graph" || target.layout === app.state.graph.layout)) {
					app.view.viewport.set(target.transform);
					app.view.viewport.moved = target.moved;
				}
				if (target.note) app.goToNote(target.note);
				else app.goToPaper(target.paper);
			}
			finally {
				this.moving = false;
				this.update();
			}
		}

		goToPaper(id) {
			const app = this.app;
			const paper = app.byID.get(String(id));
			if (!paper) return false;
			this.remember({ paper: paper.id });
			if (!app.isVisible(paper)) app.setHidden(app.state.hidden.filter(key => key !== paper.g));
			if (app.query && !app.matches(paper, app.query)) {
				app.el.search.value = "";
				app.filterChanged();
			}
			app.select([paper.id], { centre: true, record: false });
			return true;
		}

		goToNote(id) {
			const app = this.app;
			if (!app.state.desk.notes.some(note => note.id === id)) return false;
			this.remember({ note: id });
			app.setView("desk");
			const shown = app.view.goToNote(id);
			this.update();
			return shown;
		}

		bind() {
			const byID = id => document.getElementById(id);
			this.controls = { back: byID("paper-back"), forward: byID("paper-forward"), go: byID("paper-go") };
			const { back, forward, go } = this.controls;
			back.onclick = () => this.move("back");
			forward.onclick = () => this.move("forward");
			go.onclick = () => this.menu(go);
		}

		update() {
			if (!this.controls) return;
			const { go, back, forward } = this.controls;
			go.hidden = this.app.selected.size !== 1;
			for (const [button, history] of [[back, this.back], [forward, this.forward]]) {
				while (history.length && !this.exists(history.at(-1))) history.pop();
				button.disabled = !history.length;
			}
			back.hidden = forward.hidden = back.disabled && forward.disabled;
		}

		linkedNotes(paper) {
			return this.app.state.desk.notes.filter(note => note.paperKeys?.includes(paper.key));
		}

		deskNoteItems(paper) {
			return this.linkedNotes(paper).map(note => ({
				id: "sticky:" + note.id,
				label: menuTitle(note.text) || "Untitled Note"
			}));
		}

		/** Native menus receive plain labels, never note HTML or executable commands. */
		destinations(paper, data) {
			const references = items => items.map(item => {
				const name = [item.label, item.title].filter(Boolean).join(" · ");
				const suffix = this.app.byID.has(item.id) ? "" : " (in Library)";
				return { id: "paper:" + item.id, label: menuTitle(name) + suffix };
			});
			return [
				{ key: "cites", label: "References", items: references(data.cites) },
				{ key: "citedBy", label: "Cited By", items: references(data.citedBy) },
				{ key: "notes", label: "Zotero Notes", items: data.notes.map(note => ({ id: "note:" + note.id, label: menuTitle(note.title) || "Untitled Note" })) },
				{ key: "sticky", label: "Desk Notes", items: this.deskNoteItems(paper) },
				{ key: "collections", label: "Collections", items: data.collections.map(item => ({ id: "collection:" + item.id, label: compact(item.title) })) }
			];
		}

		menuItems(paper, groups) {
			return [
				{ id: "library", label: "Show in Library" },
				...(paper.pdf ? [{ id: "open", label: "Open PDF" }] : []),
				{ separator: true },
				...groups.map(group => group.items.length
					? { label: group.label + " (" + group.items.length + ")", items: group.items }
					: { label: group.label + " (0)", disabled: true }),
				{ separator: true },
				{ id: "new-note", label: "Add Linked Desk Note" }
			];
		}

		async itemsFor(paper, section) {
			// A Desk note is entirely local. Opening one needs no library lookup.
			if (section === "sticky") return this.deskNoteItems(paper);
			const data = await this.app.host.navigation(paper.id, section);
			const groups = this.destinations(paper, data);
			if (section) return groups.find(group => group.key === section)?.items || [];
			return this.menuItems(paper, groups);
		}

		async menu(button = this.controls.go, section = null) {
			const app = this.app;
			if (app.selected.size !== 1) return;
			const id = app.selected.values().next().value;
			const paper = app.byID.get(id);
			if (!paper) return;
			const request = { button };
			this.menuRequest = request;
			const active = () => request === this.menuRequest && app.selected.size === 1 && app.selected.has(id);
			button.classList.add("open");
			button.setAttribute("aria-expanded", "true");
			try {
				const items = await this.itemsFor(paper, section);
				if (!active()) return;
				if (!items.length) return app.host.showText("Go To", "There are no matching items in your library.");
				const rect = button.getBoundingClientRect();
				const choice = items.length === 1 ? items[0].id : await app.host.menu(items, rect.left, rect.top);
				if (!active() || !choice) return;
				if (choice === "library") await app.host.showInLibrary(id);
				else if (choice === "open") await app.command("open", id);
				else if (choice === "new-note") {
					this.remember({ paper: null });
					app.setView("desk");
					app.view.command("note", { record: false });
				}
				else {
					const [kind, target] = choice.split(":");
					await app.navigatePaper(id, kind, target);
				}
			}
			catch (error) {
				if (active()) app.host.showText("Go To", String(error.message || error));
			}
			finally {
				if (this.menuRequest === request) this.menuRequest = null;
				if (this.menuRequest?.button !== button) {
					button.classList.remove("open");
					button.setAttribute("aria-expanded", "false");
				}
			}
		}
	}

	window.CGNavigation = Navigation;
})();
