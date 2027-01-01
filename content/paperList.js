/* Paper list ordering, captions, icons and keyboard movement in a window of rows. */
(function () {
	"use strict";

	const { findElement, strings, escapeHTML } = window.CGPageTools;

	// The list is a single tab stop, and the arrow keys move within it. The stop is
	// the row with focus, else the first selected row, else the first row.
	function markTabStop(rows) {
		const list = [...rows];
		const stop = list.find(row => row === document.activeElement)
			|| list.find(row => row.getAttribute("aria-selected") === "true") || list[0];
		for (const row of list) {
			const tabIndex = row === stop ? 0 : -1;
			if (row.tabIndex !== tabIndex) row.tabIndex = tabIndex;
		}
	}
	// One shared listener: registering it again when a list is redrawn adds nothing.
	const followFocus = event => markTabStop(event.currentTarget.querySelectorAll(".paper"));

	window.CGPaperList = {
		sorted(list) {
			const by = {
				cited: (a, b) => b.local - a.local || b.cited - a.cited,
				total: (a, b) => b.cited - a.cited,
				newest: (a, b) => (b.year || 0) - (a.year || 0),
				oldest: (a, b) => (a.year || 9999) - (b.year || 9999),
				author: (a, b) => a.label.localeCompare(b.label),
				title: (a, b) => a.title.localeCompare(b.title)
			}[this.state.sort] || (() => 0);
			return list.slice().sort((a, b) => by(a, b) || a.label.localeCompare(b.label));
		},

		detailMenu(command, order, settings, fields) {
			const modes = Object.entries(strings.itemDisplays).map(([key, label]) => ({
				id: command + ":" + key, label, type: "radio", checked: key === order
			}));
			const toggles = Object.entries(fields).map(([key, label]) => {
				const disabled = key === "showYear" && order === "titleOnly";
				return { id: command + ":" + key, label, type: "checkbox", checked: !disabled && settings[key], disabled };
			});
			return [...modes, { separator: true }, ...toggles];
		},

		itemDisplayMenu() {
			const sidebar = this.state.sidebar;
			return this.detailMenu("item-display", sidebar.itemDisplay, sidebar, {
				showYear: "Show Year", showCounts: "Show Citation Counts"
			});
		},

		setItemDisplay(choice) {
			const sidebar = this.state.sidebar;
			if (Object.hasOwn(strings.itemDisplays, choice)) sidebar.itemDisplay = choice;
			else if (choice === "showYear" || choice === "showCounts") sidebar[choice] = !sidebar[choice];
			else return;
			if (this.data) this.drawPaperList();
			this.save();
		},

		itemLines(paper) {
			const { showYear, itemDisplay } = this.state.sidebar;
			const author = paper.creator || paper.first_author;
			const year = showYear && paper.year ? String(paper.year) : "";
			const byline = [author, year].filter(Boolean).join(" ");
			const title = paper.title || "Untitled";
			if (itemDisplay === "titleOnly") return [title];
			if (itemDisplay === "authorOnly") return [author ? byline : title];
			if (itemDisplay === "authorFirst" && author) return [byline, title];
			return [title, byline];
		},

		renderPapers() {
			const query = this.query;
			const list = this.sorted(this.visibleNodes().filter(paper => this.matches(paper, query)));
			findElement("#paper-count").textContent = query || this.hidden.size ? `${list.length} of ${this.nodes.length}` : this.nodes.length;
			this.matchCount = list.length;
			this.paperList = list;
			this.drawPaperList();
		},

		// Share the exact row height with the virtual scroller. Changing the
		// number of lines should keep the same paper at the top of the list.
		drawPaperList() {
			if (this.settings?.embedded) return;
			const rows = findElement("#papers");
			const scroller = rows.parentElement;
			const style = getComputedStyle(rows);
			const single = ["titleOnly", "authorOnly"].includes(this.state.sidebar.itemDisplay);
			const base = parseFloat(style.getPropertyValue("--row"));
			const line = parseFloat(style.lineHeight);
			const height = Math.ceil(Math.max(base + (single ? 4 : 18), line * (single ? 1 : 2) + 4));
			const top = scroller.scrollTop / (this.paperRowHeight || height);
			this.paperRowHeight = height;
			rows.style.setProperty("--paper-height", height + "px");
			this.rowStart = -1;
			this.rowHeight = this.paperList.length > 250 ? height : 0;
			scroller.onscroll = this.rowHeight ? () => this.renderRows() : null;
			rows.addEventListener("focusin", followFocus);
			this.renderRows(Math.floor(top));
			scroller.scrollTop = top * height;
		},

		paperRow(paper, position, total) {
			const [primary, secondary] = this.itemLines(paper);
			const subtitle = secondary ? `<span class="sub">${escapeHTML(secondary)}</span>` : "";
			const authors = paper.authors.join("; ");
			const tooltip = [paper.title, [authors, paper.year].filter(Boolean).join(" ")].filter(Boolean).join("\n");
			return `<button class="r paper" role="option" tabindex="-1" aria-setsize="${total}" aria-posinset="${position}"
				data-item="${paper.id}" aria-selected="${this.selected.has(paper.id)}" title="${escapeHTML(tooltip)}">
				<span class="dot${paper.resolved || paper.hasPDFLink ? "" : " hollow"}" style="--c:${paper.c}"></span>${this.typeIcon(paper)}
				<span class="main-text"><span class="primary">${escapeHTML(primary)}</span>${subtitle}</span>
				${this.paperCount(paper)}
			</button>`;
		},

		paperCount(paper) {
			if (!this.state.sidebar.showCounts) return "";
			const overall = this.state.sort === "total";
			if (!paper.resolved && (overall || !paper.hasPDFLink)) {
				const reason = this.data?.sources?.pdf
					? (overall ? "No catalogue total available" : "No PDF links in this view")
					: (paper.notFound ? "Not found in the catalogues" : "Not looked up yet");
				return `<span class="n" title="${reason}">–</span>`;
			}
			const count = overall ? paper.cited : paper.local;
			if (!overall && !count) return "";
			const source = paper.citedBySources ? " from " + paper.citedBySources : "";
			const label = overall ? "citations overall" : "citations in this view" + source;
			const description = count.toLocaleString() + " " + label;
			return `<span class="n" title="${description}" aria-label="${description}">${count.toLocaleString()}</span>`;
		},

		// Leave ordinary clicking and keyboard selection alone. Drag the
		// paper from its list row so the node itself can still be repositioned.
		paperDrag(button) {
			button.draggable = !!this.settings?.companion;
			button.ondragstart = button.draggable ? event => {
				event.dataTransfer.setData("application/x-zotero-paper-v1", button.dataset.item);
				event.dataTransfer.effectAllowed = "copy";
			} : null;
		},

		// Only materialize the visible rows and a margin on each side. Keep the
		// native scrollbar and expose the position in the full list to readers.
		renderRows(index = null) {
			const rows = findElement("#papers");
			const scroller = rows.parentElement;
			const height = this.rowHeight;
			const total = this.paperList.length;
			const at = index ?? (height ? Math.floor(scroller.scrollTop / height) : 0);
			const size = height ? Math.max(64, Math.ceil(scroller.clientHeight / height) + 40) : total;
			const start = Math.max(0, Math.min(total - size, Math.floor(at / 16) * 16 - 16));
			if (this.rowStart === start) return;
			this.rowStart = start;
			const list = this.paperList.slice(start, start + size);
			const focused = rows.contains(document.activeElement) && document.activeElement.dataset.item;
			rows.style.paddingTop = start * height + "px";
			rows.style.paddingBottom = (total - start - list.length) * height + "px";
			rows.innerHTML = list.length
				? list.map((paper, i) => this.paperRow(paper, start + i + 1, total)).join("")
				: `<div class="hint">${this.query ? "No item matches “" + escapeHTML(this.query) + "”." : "No visible items."}</div>`;
			const buttons = rows.querySelectorAll(".paper");
			for (const button of buttons) {
				if (button.dataset.item === focused) button.focus({ preventScroll: true });
				button.onclick = event => this.select([button.dataset.item], { centre: true, add: event.metaKey || event.ctrlKey || event.shiftKey });
				button.ondblclick = () => this.command("open", button.dataset.item);
				this.paperDrag(button);
				button.oncontextmenu = event => this.paperMenu(event, button.dataset.item);
				button.onkeydown = (event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						this.command("open", button.dataset.item);
						return;
					}
					if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
					event.preventDefault();
					const current = Number(button.getAttribute("aria-posinset")) - 1;
					const target = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: total - 1 }[event.key];
					if (target < 0) return this.el.search.focus();
					if (target < total) {
						this.select([this.paperList[target].id], { centre: true });
						rows.children[target - this.rowStart]?.focus();
					}
				};
			}
			markTabStop(buttons);
		},

		/** Reuse the same native artwork in HTML rows, paper cards and SVG labels. */
		iconURL({ type }) {
			const set = this.icons.get(type);
			return (this.iconTheme?.matches ? set?.dark : set?.light) || "";
		},

		typeIcon(paper) {
			if (!paper.type) return "";
			const url = this.iconURL(paper);
			return `<img class="ti" data-type="${escapeHTML(paper.type)}" alt="" draggable="false" ${url ? `src="${escapeHTML(url)}"` : "hidden"}>`;
		},

		// A tab can pick up new item types after an edit or a change of scope.
		// Reserve each type before awaiting the host so overlapping requests share it.
		async loadIcons(types) {
			const missing = [...new Set(types)].filter(type => type && !this.icons.has(type));
			if (!missing.length) return;
			for (const type of missing) this.icons.set(type, null);
			try {
				const sets = await this.host.itemIcons(missing);
				for (const type of missing) this.icons.set(type, sets[type] || null);
			}
			catch {
				for (const type of missing) this.icons.delete(type);
				return;
			}
			this.refreshIcons();
		},

		// Update only the images. Keep list focus, text editing and the camera intact.
		refreshIcons() {
			for (const image of document.querySelectorAll("img.ti[data-type]")) {
				const url = this.iconURL(image.dataset);
				if (url && image.src !== url) image.src = url;
				image.hidden = !url;
			}
			this.view?.refreshIcons?.();
		},

		paintList() {
			if (this.settings?.embedded) return;
			if (this.rowHeight && this.selected.size) {
				const index = this.paperList.findIndex(n => this.selected.has(n.id));
				if (index >= 0 && (index < this.rowStart || index >= this.rowStart + findElement("#papers").childElementCount)) this.renderRows(index);
			}
			const rows = this.el.sections.querySelectorAll(".paper");
			for (const b of rows) {
				const selected = String(this.selected.has(b.dataset.item));
				if (b.getAttribute("aria-selected") !== selected) b.setAttribute("aria-selected", selected);
			}
			const first = this.el.sections.querySelector(".paper[aria-selected='true']");
			if (first && document.activeElement !== first) first.scrollIntoView({ block: "nearest" });
			markTabStop(rows);
		},

		filterChanged() {
			findElement("#search-clear").hidden = !this.el.search.value;
			findElement("#papers").parentElement.scrollTop = 0;
			this.renderPapers();
			this.renderStatus();
			if (this.view) this.view.selection();
		}
	};
})();
