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

		current() {
			const { state, view, selected, el } = this.app;
			const paper = selected.size === 1 ? selected.values().next().value : null;
			if (!paper) return null;
			const viewport = view?.viewport;
			return {
				paper, view: state.view, layout: state.graph.layout,
				colour: state.colorBy, hidden: state.hidden.slice(), query: el.search?.value || "",
				transform: viewport && { ...viewport.t }, moved: viewport?.moved
			};
		}

		exists(entry) {
			return this.app.byID.has(entry.paper);
		}

		remember(next) {
			if (this.moving) return;
			const here = this.current();
			if (next.paper && next.paper === here?.paper) return;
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
				app.goToPaper(target.paper);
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

		bind() {
			const byID = id => document.getElementById(id);
			this.controls = {
				back: byID("paper-back"), forward: byID("paper-forward"), go: byID("paper-go")
			};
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

		/** Native menus receive plain labels, never note HTML or executable commands. */
		destinations(data) {
			const references = items => items.map(item => {
				const name = [item.label, item.title].filter(Boolean).join(" · ");
				const suffix = this.app.byID.has(item.id) ? "" : " (in Library)";
				return { id: "paper:" + item.id, label: menuTitle(name) + suffix, itemType: item.itemType };
			});
			return [
				{ key: "cites", label: "References", items: references(data.cites) },
				{ key: "citedBy", label: "Cited by", items: references(data.citedBy) },
				{ key: "notes", label: "Zotero Notes", items: data.notes.map(note => ({ id: "note:" + note.id, label: menuTitle(note.title) || "Untitled Note" })) },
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
					: { label: group.label + " (0)", disabled: true })
			];
		}

		async itemsFor(paper, section) {
			const data = await this.app.host.navigation(paper.id, section);
			const groups = this.destinations(data);
			if (section) return groups.find(group => group.key === section)?.items || [];
			return this.menuItems(paper, groups);
		}

		async followChoice(choice, paper) {
			const { app } = this;
			const { id } = paper;
			if (choice === "library") await app.host.showInLibrary(id);
			else if (choice === "open") await app.command("open", id);
			else {
				const [kind, target] = choice.split(":");
				await app.navigatePaper(id, kind, target);
			}
		}

		// Native menus can stay open while a tab or its active selection changes.
		isCurrentMenu(request, paper) {
			const { app } = this;
			if (request !== this.menuRequest || request.view !== app.state.view) return false;
			return app.selected.size === 1 && app.selected.has(paper.id) && app.byID.get(paper.id) === paper;
		}

		async chooseDestination(paper, section, rect, active) {
			const items = await this.itemsFor(paper, section);
			if (!active()) return null;
			if (!items.length) {
				this.app.host.showText("Go To", "There are no matching items in your library.");
				return null;
			}
			if (items.length === 1) return items[0].id;
			return this.app.host.menu(items, rect.left, rect.top);
		}

		closeMenu(request) {
			if (this.menuRequest === request) this.menuRequest = null;
			const { button } = request;
			if (!button || this.menuRequest?.button === button) return;
			button.classList.remove("open");
			button.setAttribute("aria-expanded", "false");
		}

		async menu(button = this.controls.go, section = null, point = null) {
			const app = this.app;
			if (app.selected.size !== 1) return;
			const id = app.selected.values().next().value;
			const paper = app.byID.get(id);
			if (!paper) return;
			const request = { button, view: app.state.view };
			this.menuRequest = request;
			const active = () => this.isCurrentMenu(request, paper);
			button?.classList.add("open");
			button?.setAttribute("aria-expanded", "true");
			try {
				const rect = point || button.getBoundingClientRect();
				const choice = await this.chooseDestination(paper, section, rect, active);
				if (!active() || !choice) return;
				await this.followChoice(choice, paper);
			}
			catch (error) {
				if (active()) app.host.showText("Go To", String(error.message || error));
			}
			finally {
				this.closeMenu(request);
			}
		}
	}

	window.CGNavigation = Navigation;
})();
