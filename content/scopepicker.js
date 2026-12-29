/* A tab can show an overview without constructing any paper nodes or links.
 * Filtering only changes the overview. Subsets have their own tabs and Desks. */
(function () {
	"use strict";

	const PAGE_SIZE = 100;
	const FACET_NAMES = { group: "Collections", type: "Item types", year: "Publication year" };

	function element(tag, text) {
		const node = document.createElement(tag);
		if (text !== undefined) node.textContent = text;
		return node;
	}

	// Start with decades for a long publication history. Selecting one reveals
	// the individual years, including counts for alternatives to the current year.
	function periods(years, selected) {
		if (years.length <= 12) return years;
		if (selected && selected !== "unknown") {
			const start = Math.floor(parseInt(selected, 10) / 10) * 10;
			return years.filter(row => Number(row.value) >= start && Number(row.value) < start + 10);
		}
		const bins = new Map();
		for (const year of years) {
			if (year.value === "unknown") {
				bins.set(year.value, year);
				continue;
			}
			const start = Math.floor(Number(year.value) / 10) * 10;
			if (!bins.has(start)) bins.set(start, { value: start + ".." + (start + 9), label: start + "s", count: 0 });
			bins.get(start).count += year.count;
		}
		return [...bins.values()];
	}

	class ScopePicker {
		constructor(app) {
			this.app = app;
			this.root = document.getElementById("scope-picker");
			this.chosen = new Set();
			this.filters = {};
			this.labels = {};
			this.chartOffsets = {};
			this.serial = 0;
			const el = id => this.root.querySelector("#scope-" + id);
			this.title = el("title");
			this.summary = el("summary");
			this.input = el("query");
			this.find = el("find");
			this.empty = el("empty");
			this.find.oninput = () => {
				this.chartOffsets.group = 0;
				this.renderGroups();
			};
			this.results = el("results");
			this.status = el("status");
			this.open = el("open");
			this.page = el("page");
			this.prev = el("prev");
			this.next = el("next");
			this.reset = el("reset");
			this.clear = el("clear");
			this.detail = el("detail");
			this.matches = el("matches");
			this.active = el("active");
			this.sections = { group: el("group"), type: el("type"), year: el("year") };
			this.bindSearch();
			this.bindSelection();
		}

		bindSearch() {
			this.input.oninput = () => {
				this.serial++;
				clearTimeout(this.timer);
				this.beginSearch();
				this.timer = setTimeout(() => this.search(0), 220);
			};
			this.reset.onclick = () => {
				this.input.value = "";
				this.find.value = "";
				this.filters = {};
				this.chartOffsets = {};
				this.input.focus();
				this.search(0);
			};
			this.prev.onclick = () => this.search(this.offset - PAGE_SIZE);
			this.next.onclick = () => this.search(this.offset + PAGE_SIZE);
		}

		bindSelection() {
			this.page.onclick = () => {
				for (const box of this.results.querySelectorAll("input")) {
					if (this.chosen.size >= this.limit) break;
					this.chosen.add(box.value);
				}
				this.update();
			};
			this.clear.onclick = () => {
				this.chosen.clear();
				this.update();
			};
			this.open.onclick = () => this.openSubset([...this.chosen]);
			this.matches.onclick = () => this.openSubset(this.matchIDs);
			this.detail.onclick = async () => {
				this.detail.disabled = true;
				try {
					await this.app.refresh("detail");
				}
				finally {
					this.detail.disabled = false;
				}
			};
		}

		async openSubset(ids, focus = false) {
			if (this.opening) return;
			this.opening = true;
			this.update();
			try {
				await this.app.host.openSubset(ids, focus);
			}
			catch (error) {
				this.status.textContent = error.message;
			}
			finally {
				this.opening = false;
				this.update();
			}
		}

		show(data) {
			const first = this.root.hidden;
			this.root.hidden = false;
			this.canShowAll = data.reason === "overview";
			this.limit = Math.min(data.subsetLimit, data.total - 1);
			this.title.textContent = data.name;
			const count = data.total.toLocaleString();
			const reason = data.reason === "items" ? " The full view supports up to " + data.limit.toLocaleString() + "."
				: data.reason === "edges" ? " Too many connections to draw together." : "";
			const action = data.total > data.subsetLimit || !this.canShowAll
				? "Filter or select up to " + this.limit + " papers to open in a new tab."
				: "Filter the list or select papers to open a smaller set in a new tab.";
			this.summary.textContent = count + " papers." + reason + " " + action;
			this.detail.hidden = !this.canShowAll;
			this.detail.textContent = data.ranked ? "Return to Graph" : "Show All " + count + " Papers";
			if (first) this.input.focus();
			// Don't restart a long scan on every import burst. Paint this page,
			// then catch up once with changes made during the scan.
			if (this.busy) this.refreshPending = true;
			else this.search(first ? 0 : this.offset, !first);
		}

		hide() {
			this.serial++;
			clearTimeout(this.timer);
			this.busy = this.refreshPending = false;
			this.root.hidden = true;
			this.chosen.clear();
			this.matchIDs = [];
			this.groups = [];
			this.summaryRevision = null;
			this.results.replaceChildren();
			for (const section of Object.values(this.sections)) section.replaceChildren();
			this.update();
		}

		update() {
			const full = this.chosen.size >= this.limit;
			let available = 0;
			for (const box of this.results.querySelectorAll("input")) {
				box.checked = this.chosen.has(box.value);
				box.disabled = !box.checked && full;
				if (!box.checked) available++;
			}
			const remaining = this.limit - this.chosen.size;
			this.page.disabled = full || !available;
			this.page.textContent = !full && available > remaining ? "Select First " + remaining : "Select This Page";
			this.clear.disabled = !this.chosen.size;
			this.open.textContent = this.chosen.size ? "Open Selection (" + this.chosen.size + ")" : "Open Selection";
			this.open.disabled = this.opening || !this.chosen.size || remaining < 0;
			this.matches.hidden = !this.matchIDs?.length || this.matchIDs.length > this.limit;
			this.matches.disabled = this.opening;
			this.matches.textContent = "Open Matches (" + (this.matchIDs?.length || 0) + ")";
			this.open.hidden = !this.chosen.size && !this.matches.hidden;
		}

		filter(key, row) {
			if (!row || this.filters[key] === row.value) delete this.filters[key];
			else {
				this.filters[key] = row.value;
				this.labels[key] = row.label;
			}
			this.search(0);
		}

		// Searching the collection names changes only the list of buttons.
		// The paper counts change once a collection is chosen.
		renderGroups() {
			const query = this.find.value.trim().normalize("NFKC").toLowerCase();
			const rows = query ? this.groups.filter(group => group.label.normalize("NFKC").toLowerCase().includes(query)) : this.groups;
			this.find.hidden = !this.find.value && this.groups.length <= 10 && document.activeElement !== this.find;
			this.empty.hidden = !query || rows.length > 0;
			this.renderChart("group", rows);
		}

		renderFacets({ groups, types, years }) {
			const focus = document.activeElement;
			const focusedFilter = focus?.dataset.filter;
			this.groups = groups;
			this.renderGroups();
			this.renderChart("type", types);
			this.renderChart("year", periods(years, this.filters.year));
			this.active.replaceChildren();
			for (const key of Object.keys(this.filters)) {
				const button = element("button", this.labels[key] + " ×");
				button.className = "tb text";
				button.dataset.filter = key;
				button.title = "Remove filter";
				button.setAttribute("aria-label", "Remove " + FACET_NAMES[key] + " filter " + this.labels[key]);
				button.onclick = () => this.filter(key);
				this.active.append(button);
			}
			this.active.hidden = !Object.keys(this.filters).length;
			if (focusedFilter) {
				const buttons = this.sections[focusedFilter].querySelectorAll(".scope-bar");
				const same = [...buttons].find(button => button.dataset.value === focus.dataset.value);
				(same || buttons[0] || this.input).focus({ preventScroll: true });
			}
		}

		/** Bound the DOM even if each paper is in a different collection. */
		renderChart(key, rows, start = this.chartOffsets[key] || 0) {
			const section = this.sections[key];
			const year = key === "year";
			const size = year ? 12 : 10;
			const current = rows.find(row => row.value === this.filters[key]);
			if (current) this.labels[key] = current.label;
			if (start >= rows.length) start = 0;
			this.chartOffsets[key] = start;
			const heading = element("div");
			heading.className = "scope-actions";
			heading.append(element("h3", FACET_NAMES[key]));
			if (rows.length > size) {
				const prev = element("button", "‹"), next = element("button", "›");
				prev.disabled = start === 0;
				next.disabled = start + size >= rows.length;
				for (const [button, step, name] of [[prev, -size, "Previous"], [next, size, "Next"]]) {
					button.className = "tb";
					button.setAttribute("aria-label", name + " " + FACET_NAMES[key].toLowerCase());
					button.onclick = () => {
						this.renderChart(key, rows, start + step);
						section.querySelector(".scope-bar").focus();
					};
				}
				heading.append(prev, element("span", (start + 1) + "–" + Math.min(rows.length, start + size) + " of " + rows.length), next);
			}
			const bars = element("div");
			bars.className = "scope-bars";
			const peak = rows.reduce((max, row) => Math.max(max, row.count), 1);
			const page = rows.slice(start, start + size);
			if (year) page.reverse();
			for (const row of page) {
				const button = element("button");
				button.className = "scope-bar";
				button.dataset.filter = key;
				button.dataset.value = row.value;
				button.title = row.label + " (" + row.count.toLocaleString() + ")";
				button.setAttribute("aria-pressed", this.filters[key] === row.value);
				button.style.setProperty("--share", (100 * row.count / peak) + "%");
				if (key === "type") button.insertAdjacentHTML("beforeend", this.app.typeIcon(row));
				button.append(element("span", row.label), element("i"), element("b", row.count.toLocaleString()));
				button.onclick = () => this.filter(key, row);
				bars.append(button);
			}
			section.hidden = !rows.length;
			section.replaceChildren(heading, bars);
		}

		beginSearch() {
			this.busy = true;
			this.matchIDs = [];
			this.matches.hidden = true;
			this.results.replaceChildren();
			this.status.textContent = "Searching…";
			this.page.disabled = this.prev.disabled = this.next.disabled = true;
		}

		async search(offset, background = false) {
			clearTimeout(this.timer);
			const request = ++this.serial;
			this.offset = Math.max(0, offset);
			this.refreshPending = false;
			if (background) this.busy = true;
			else this.beginSearch();
			try {
				// Acknowledge only counts already drawn in this picker. A stale
				// response must never suppress a later update to the filter buttons.
				const result = await this.app.host.searchScope(
					this.input.value, this.offset, PAGE_SIZE, this.filters, this.summaryRevision
				);
				if (request !== this.serial || !result) return;
				const { items, matches, facets, matchIDs } = result;
				if (!items.length && this.offset) return this.search(0);
				this.matchIDs = matchIDs;
				if (facets) {
					this.renderFacets(facets);
					this.summaryRevision = result.summaryRevision;
				}
				this.renderRows(items);
				// Type filters also include the types on later result pages.
				this.app.loadIcons((facets?.types || items).map(row => row.type));
				if (!background) this.results.scrollTop = 0;
				this.prev.disabled = !this.offset;
				this.next.disabled = this.offset + items.length >= matches;
				this.status.textContent = matches ? `${this.offset + 1}–${this.offset + items.length} of ${matches.toLocaleString()}` : "No matching papers";
				this.update();
			}
			catch (error) {
				if (request === this.serial) this.status.textContent = error.message;
			}
			finally {
				if (request === this.serial) {
					this.busy = false;
					if (this.refreshPending) this.search(this.offset, true);
				}
			}
		}

		renderRows(items) {
			const rows = document.createDocumentFragment();
			for (const item of items) {
				const row = element("label");
				const box = element("input");
				box.type = "checkbox";
				box.value = item.id;
				box.onchange = () => {
					if (box.checked) this.chosen.add(box.value);
					else this.chosen.delete(box.value);
					this.update();
				};
				const text = element("span");
				text.append(element("strong", item.title || "Untitled"), element("small", item.label || item.key));
				row.append(box);
				row.insertAdjacentHTML("beforeend", this.app.typeIcon(item));
				row.append(text);
				rows.append(row);
			}
			this.results.replaceChildren(rows);
		}
	}

	window.CGScopePicker = ScopePicker;
})();
