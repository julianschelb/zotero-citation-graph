/* The papers of a year that the library Timeline shows as a count. The list
 * opens beside the count, and the arrow keys walk it like Zotero's item list. */
(function () {
	"use strict";

	function html(name, className, parent) {
		const element = document.createElement(name);
		element.className = className;
		parent?.appendChild(element);
		return element;
	}

	class YearList {
		/**
		 * @param {Object} panel - the Timeline panel: its view, its row height, and closeList()
		 * @param {Object} span - the year, with its papers in the order of the Timeline
		 * @param {Element} chip - the count that opened the list and takes the focus back
		 */
		constructor(panel, span, chip) {
			this.panel = panel;
			this.app = panel.view.app;
			this.span = span;
			this.chip = chip;
			this.papers = span.papers;
			this.rowHeight = panel.size.row;
			this.active = this.papers.findIndex(paper => this.app.selected.has(paper.id));
			this.build();
			chip.setAttribute("aria-expanded", "true");
			this.show(Math.max(0, this.active));
			this.root.focus({ preventScroll: true });
		}

		build() {
			const count = this.papers.length, app = this.app;
			const root = this.root = html("div", "tl-list");
			root.tabIndex = 0;
			root.setAttribute("role", "listbox");
			root.setAttribute("aria-multiselectable", "true");
			root.setAttribute("aria-label", `${this.span.label}: ${count === 1 ? "1 paper" : count + " papers"}`);
			this.rows = html("div", "tl-list-rows", root);
			this.rows.style.height = count * this.rowHeight + "px";
			root.addEventListener("scroll", () => this.render());
			root.addEventListener("keydown", event => this.key(event));
			root.addEventListener("focusout", event => this.blurred(event));
			root.addEventListener("click", (event) => {
				const index = this.indexOf(event);
				if (index >= 0) this.choose(index, event.shiftKey || event.metaKey || event.ctrlKey);
			});
			root.addEventListener("dblclick", event => this.act(event, id => app.command("open", id)));
			root.addEventListener("contextmenu", event => this.act(event, id => app.paperMenu(event, id)));
			this.panel.view.stage.appendChild(root);
			this.position();
		}

		/** Beside the count where there is room, else over it. Never outside the pane. */
		position() {
			const stage = this.panel.view.stage.getBoundingClientRect(), chip = this.chip.getBoundingClientRect();
			// A low pane has no height to spare for the axis above the list.
			const top = stage.height < 8 * this.rowHeight ? 2 : this.rowHeight + 2;
			const width = Math.min(320, stage.width - 8);
			let left = chip.right - stage.left + 4;
			if (left + width > stage.width - 4) left = chip.left - stage.left - width - 4;
			const style = this.root.style;
			style.width = width + "px";
			style.left = Math.max(4, Math.min(stage.width - width - 4, left)) + "px";
			style.top = top + "px";
			style.maxHeight = stage.height - top - 4 + "px";
		}

		/** Only the rows in view exist. The scrollbar still spans the whole year. */
		render() {
			const { root, rowHeight, papers } = this;
			const first = Math.max(0, Math.floor(root.scrollTop / rowHeight) - 3);
			const last = Math.min(papers.length, Math.ceil((root.scrollTop + root.clientHeight) / rowHeight) + 3);
			if (first !== this.first || last !== this.last) {
				this.first = first;
				this.last = last;
				this.rows.replaceChildren();
				for (let index = first; index < last; index++) this.rows.appendChild(this.option(index));
			}
			this.sync();
		}

		option(index) {
			const paper = this.papers[index], app = this.app;
			const row = html("div", "r tl-option");
			row.id = "tl-option-" + paper.id;
			row.dataset.item = paper.id;
			row.setAttribute("role", "option");
			row.setAttribute("aria-posinset", index + 1);
			row.setAttribute("aria-setsize", this.papers.length);
			row.style.top = index * this.rowHeight + "px";
			const byline = [(paper.authors || []).join("; "), paper.year].filter(Boolean).join(" ");
			row.title = [paper.title, byline].filter(Boolean).join("\n");
			html("span", paper.resolved ? "dot" : "dot hollow", row).style.setProperty("--c", paper.c);
			if (paper.type) {
				// refreshIcons() fills in the address once Zotero has supplied it.
				const image = html("img", "ti", row), url = app.iconURL(paper);
				image.dataset.type = paper.type;
				image.alt = "";
				image.draggable = false;
				if (url) image.src = url;
				else image.hidden = true;
			}
			const text = html("span", "main-text", row);
			text.textContent = paper._label;
			if (app.state.labels !== "title") html("span", "sub", text).textContent = " " + (paper.title || "");
			return row;
		}

		/** Mirror the selection, wherever it was made. */
		sync() {
			const selected = this.app.selected;
			for (const row of this.rows.children) {
				const chosen = String(selected.has(row.dataset.item));
				if (row.getAttribute("aria-selected") !== chosen) row.setAttribute("aria-selected", chosen);
			}
			const active = this.papers[this.active];
			if (active) this.root.setAttribute("aria-activedescendant", "tl-option-" + active.id);
			else this.root.removeAttribute("aria-activedescendant");
		}

		show(index) {
			const { root, rowHeight } = this;
			const top = index * rowHeight;
			if (top < root.scrollTop) root.scrollTop = top;
			else if (top + rowHeight > root.scrollTop + root.clientHeight) root.scrollTop = top + rowHeight - root.clientHeight;
			this.render();
		}

		/** Selecting a row selects the paper, as in Zotero's item list. */
		choose(index, add = false) {
			this.active = index;
			// Zotero's list follows this selection. Where it takes the focus with
			// it, the list keeps the keyboard: the user is still moving through it.
			clearTimeout(this.choosing);
			this.choosing = setTimeout(() => { this.choosing = null; }, 300);
			this.app.select([this.papers[index].id], { add });
			this.show(index);
		}

		indexOf(event) {
			const row = event.target.closest?.(".tl-option");
			return row ? Number(row.getAttribute("aria-posinset")) - 1 : -1;
		}

		act(event, action) {
			const index = this.indexOf(event);
			if (index >= 0) action(this.papers[index].id);
		}

		key(event) {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const last = this.papers.length - 1, at = this.active;
			const page = Math.max(1, Math.floor(this.root.clientHeight / this.rowHeight) - 1);
			const moves = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: last };
			if (event.key === "Escape") this.panel.closeList(true);
			else if (Object.hasOwn(moves, event.key)) this.choose(Math.max(0, Math.min(last, moves[event.key])));
			else return;
			// The page's own shortcuts would clear the selection or scroll the years.
			event.preventDefault();
			event.stopPropagation();
		}

		/** The list closes when the focus moves on, except to its own count. */
		blurred(event) {
			const next = event.relatedTarget;
			if (next === this.chip || (next && this.root.contains(next))) return;
			if (this.choosing && this.root.isConnected) {
				requestAnimationFrame(() => this.root.isConnected && this.root.focus({ preventScroll: true }));
				return;
			}
			this.panel.closeList();
		}

		close(returnFocus) {
			clearTimeout(this.choosing);
			this.choosing = null;
			this.root.remove();
			this.chip.setAttribute("aria-expanded", "false");
			if (returnFocus && this.chip.isConnected) this.chip.focus({ preventScroll: true });
		}
	}

	window.CGTimelineYearList = YearList;
})();
