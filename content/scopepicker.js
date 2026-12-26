/* The full scope stays intact. Only an explicit selection opens a smaller graph. */
(function () {
	"use strict";

	const PAGE_SIZE = 100;
	class ScopePicker {
		constructor(app) {
			this.app = app;
			this.root = document.getElementById("scope-picker");
			this.chosen = new Set();
			this.serial = 0;
			const el = id => this.root.querySelector("#scope-" + id);
			this.title = el("title");
			this.summary = el("summary");
			this.input = el("query");
			this.results = el("results");
			this.status = el("status");
			this.open = el("open");
			this.page = el("page");
			this.prev = el("prev");
			this.next = el("next");
			this.input.oninput = () => {
				this.serial++;
				clearTimeout(this.timer);
				this.beginSearch();
				this.timer = setTimeout(() => this.search(0), 220);
			};
			this.prev.onclick = () => this.search(this.offset - PAGE_SIZE);
			this.next.onclick = () => this.search(this.offset + PAGE_SIZE);
			this.page.onclick = () => {
				for (const box of this.results.querySelectorAll("input")) {
					if (this.chosen.size === this.limit) break;
					this.chosen.add(box.value);
				}
				this.update();
			};
			el("clear").onclick = () => {
				this.chosen.clear();
				this.update();
			};
			this.open.onclick = async () => {
				this.open.disabled = true;
				try {
					await app.host.openSubset([...this.chosen]);
				}
				catch (error) {
					this.status.textContent = error.message;
				}
				finally {
					this.update();
				}
			};
		}

		show(data) {
			const first = this.root.hidden;
			this.root.hidden = false;
			this.limit = Math.min(500, data.limit);
			this.title.textContent = data.name;
			const reason = data.reason === "items" ? "too many papers" : "too many potential connections";
			this.summary.textContent = `This scope has ${data.total.toLocaleString()} papers and ${reason} to draw at once. Choose up to ${this.limit} papers to open in a separate tab. Your saved layout stays here.`;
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
			this.update();
		}

		update() {
			for (const box of this.results.querySelectorAll("input")) {
				box.checked = this.chosen.has(box.value);
				box.disabled = !box.checked && this.chosen.size >= this.limit;
			}
			this.open.textContent = this.chosen.size ? `Open Selection (${this.chosen.size})` : "Open Selection";
			this.open.disabled = !this.chosen.size;
		}

		beginSearch() {
			this.busy = true;
			this.results.replaceChildren();
			this.status.textContent = "Searching…";
			this.page.disabled = this.prev.disabled = this.next.disabled = true;
		}

		async search(offset, background = false) {
			const request = ++this.serial;
			this.offset = Math.max(0, offset);
			this.refreshPending = false;
			if (background) this.busy = true;
			else this.beginSearch();
			try {
				const result = await this.app.host.searchScope(this.input.value, this.offset, PAGE_SIZE);
				if (request !== this.serial || !result) return;
				const { items, matches } = result;
				if (!items.length && this.offset) return this.search(0);
				const rows = document.createDocumentFragment();
				for (const item of items) {
					const row = document.createElement("label");
					const box = document.createElement("input");
					box.type = "checkbox";
					box.value = item.id;
					box.onchange = () => {
						if (box.checked) this.chosen.add(box.value);
						else this.chosen.delete(box.value);
						this.update();
					};
					const text = document.createElement("span");
					text.textContent = [item.label, item.title].filter(Boolean).join(" · ") || "Untitled";
					row.append(box, text);
					rows.append(row);
				}
				this.results.replaceChildren(rows);
				if (!background) this.results.scrollTop = 0;
				this.prev.disabled = !this.offset;
				this.next.disabled = this.offset + items.length >= matches;
				this.page.disabled = !items.length;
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
	}

	window.CGScopePicker = ScopePicker;
})();
