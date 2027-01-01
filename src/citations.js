/* Citations in Zotero's library, reader and graph item panes. */
/* global Zotero, Services, CitationGraphResolver, CitationGraphModel */
"use strict";

var CitationGraphSection = class {
	static orders = ["oldest", "newest", "author", "title"];
	static batchSize = 150;
	static sourceID = 0;
	static collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

	constructor(plugin, body, item) {
		this.plugin = plugin;
		this.body = body;
		this.item = item;
		// A detached row must never keep a closed tab's browser or Desk alive.
		this.tabID = plugin.tabOf(body)?.tabID;
		this.epoch = CitationGraphResolver._lookupEpoch;
		this.works = new Map();
		this.adding = new Set();
		this.visibleRows = new Map();
	}

	active() {
		if (this.plugin._shuttingDown) return false;
		const tab = this.plugin._tabs.get(this.tabID);
		return this.epoch === CitationGraphResolver._lookupEpoch &&
			this.body.isConnected && this.body._cgSection === this && !this.item.deleted &&
			(!this.tabID || (tab && !tab.closed &&
				tab.selected.length === 1 && tab.selected[0] === String(this.item.id)));
	}

	text(key, args) {
		return this.plugin.string("citation-graph-section-" + key, args);
	}

	element(tag, className, text) {
		const node = this.body.ownerDocument.createElement(tag);
		node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	button(className, label, action) {
		const button = this.element("button", "cg-button " + className, label);
		button.type = "button";
		button.title = label;
		button.addEventListener("click", () => this.run(() => action(button)));
		return button;
	}

	async run(action) {
		if (!this.active()) return;
		try {
			await action();
		}
		catch (error) {
			Zotero.logError(error);
			if (this.active()) {
				Services.prompt.alert(this.body.ownerDocument.defaultView, "Citation Graph", error.message || String(error));
			}
		}
	}

	// Reading and looking up are separate actions even when both sources are visible.
	lookupButtons() {
		const { pdf, catalogue } = this.plugin.citationSources();
		const win = this.body.ownerDocument.defaultView?.top;
		const add = (name, action) => {
			const button = this.element("button", "cg-lookup", this.text(name));
			button.type = "button";
			button.title = button.textContent;
			button.addEventListener("click", async () => {
				if (!this.active()) return;
				button.disabled = true;
				await this.plugin.runFetchCommand(action);
				button.disabled = false;
			});
			this.body.append(button);
		};
		if (pdf) add("read", () => this.plugin.readPDFs([this.item], { win }));
		if (catalogue && !this.info.resolved) add("lookup", () => this.plugin.fetchItems([this.item], { force: true, win }));
	}

	render(info) {
		this.info = info;
		const order = this.plugin.pref("sectionSort", "oldest");
		this.order = CitationGraphSection.orders.includes(order) ? order : "oldest";
		this.body.replaceChildren();
		this.showWarnings(info);
		if (info.resolved || info.pdfStatus || info.cites.length || info.citedBy.length) {
			this.list("cites", info.cites, true);
			this.list("cited-by", info.citedBy);
		}
		if (info.possible?.length) this.list("possible", info.possible);
		// A catalogue answer does not repair an unreadable or partial PDF.
		if (!info.resolved || info.pdfStatus === "error" || info.pdfStatus === "truncated") this.lookupButtons();
		if (info.outside.length) {
			this.outside = this.element("div", "cg-outside");
			this.body.append(this.outside);
			this.renderOutside();
		}
		if (info.resolved) this.body.append(this.metadata(info));
	}

	// Only explain a missing result. A successful read speaks through its links.
	showWarnings(info) {
		if (info.pdfStatus && info.pdfStatus !== "read") {
			const note = this.element("div", "cg-note cg-pdf-status", this.text("pdf-" + info.pdfStatus));
			note.dataset.status = info.pdfStatus;
			this.body.append(note);
		}
		else if (!info.cites.length && !info.citedBy.length && !info.resolved && !info.pdfStatus) {
			this.body.append(this.element("div", "cg-note", this.text(info.incomplete ? "incomplete" : "unknown")));
		}
	}

	// Catalogue totals can exceed the number of matches in this library.
	metadata(info) {
		const fields = this.element("dl", "cg-footer");
		const add = (key, value) => fields.append(
			this.element("dt", "cg-key", this.text(key)),
			this.element("dd", "cg-value", value)
		);
		add("total-references", info.references.toLocaleString());
		add("total-citations", info.citations.toLocaleString());
		if (info.sources.length) add("source", info.sources.join(", "));
		const date = info.lookedUp && new Date(info.lookedUp);
		if (date && Number.isFinite(date.getTime())) add("last-checked", date.toLocaleDateString());
		return fields;
	}

	// Sort the lists independently. Leave unknown dates and authors at the end.
	sorted(rows) {
		const compare = CitationGraphSection.collator.compare;
		return rows.sort((a, b) => {
			if (this.order === "oldest" || this.order === "newest") {
				if (Boolean(a.year) !== Boolean(b.year)) return a.year ? -1 : 1;
				if (a.year !== b.year) return this.order === "oldest" ? a.year - b.year : b.year - a.year;
			}
			if (this.order === "author") {
				if (Boolean(a.author) !== Boolean(b.author)) return a.author ? -1 : 1;
				const byAuthor = compare(a.author, b.author);
				if (byAuthor) return byAuthor;
			}
			return compare(a.title, b.title) || compare(a.author, b.author);
		});
	}

	async sortMenu(button) {
		const options = CitationGraphSection.orders.map(id => ({
			id, label: this.text("sort-" + id), type: "radio", checked: id === this.order
		}));
		const choice = await this.plugin.showMenu(button, options, 0, button.offsetHeight, this.body);
		if (!this.active() || !CitationGraphSection.orders.includes(choice) || choice === this.order) return;
		this.plugin.setPref("sectionSort", choice);
		this.render(this.info);
		this.body.querySelector(".cg-sort")?.focus({ preventScroll: true });
	}

	list(key, items, withSort = false) {
		const heading = this.element("div", "cg-heading");
		heading.append(this.element("span", "cg-subhead", this.text(key, { count: items.length })));
		if (withSort) {
			const sort = this.button("cg-sort", this.text("sort-" + this.order), button => this.sortMenu(button));
			sort.title = this.text("sort");
			sort.setAttribute("aria-label", sort.title + ", " + sort.textContent);
			sort.setAttribute("aria-haspopup", "menu");
			heading.append(sort);
		}
		this.body.append(heading);
		const links = this.info?.links[key === "cited-by" ? "citedBy" : key];
		const rows = items.map(item => {
			const { title, year } = CitationGraphResolver.meta(item);
			return {
				item, title, year, author: item.getField("firstCreator") || "", itemType: item.itemType,
				kind: key, link: links?.get(item.id)
			};
		});
		this.sorted(rows);
		// A frequently cited paper can have thousands of neighbours. Sort the
		// whole list but create buttons and event handlers in batches.
		const size = CitationGraphSection.batchSize;
		let shown = Math.min(rows.length, this.visibleRows.get(key) || size);
		for (let i = 0; i < shown; i++) this.body.append(this.localRow(rows[i]));
		if (shown === rows.length) return;
		const label = () => this.text("next", { count: Math.min(size, rows.length - shown) });
		const next = this.button("cg-more cg-next", label(), button => {
			if (!button.isConnected) return;
			const end = Math.min(rows.length, shown + size);
			let first;
			for (; shown < end; shown++) {
				const row = this.localRow(rows[shown]);
				first ||= row;
				button.before(row);
			}
			this.visibleRows.set(key, shown);
			if (shown === rows.length) button.remove();
			else button.title = button.textContent = label();
			first.querySelector(".box[role], .cg-source").focus({ preventScroll: true });
		});
		this.body.append(next);
	}

	// Only known methods and providers become labels, including for old PDF caches.
	sourceNames(via, pdfMethod) {
		const methods = { doi: "doi", title: "title", "shortened title": "short", "near title": "near" };
		const pdf = Object.hasOwn(methods, pdfMethod) ? this.text("match-" + methods[pdfMethod]) : "PDF";
		const labels = { openalex: "OpenAlex", semanticscholar: "Semantic Scholar", pdf };
		return via.filter(key => Object.hasOwn(labels, key)).map(key => labels[key]).join(", ");
	}

	// Keep the disclosure beside the navigation target. Build its contents only
	// when requested, so a long bibliography needs no hidden popup per item.
	sourceButton(paper) {
		const title = paper.title || this.text("untitled");
		const { via, pdfMethod } = paper.link;
		const button = this.element("button", "cg-button cg-source");
		button.type = "button";
		button.title = this.text("evidence");
		button.setAttribute("aria-label", this.text("evidence-for", { title }));
		button.setAttribute("aria-expanded", "false");
		let popup;
		const close = () => {
			if (!popup) return;
			popup.remove();
			popup = null;
			button.removeAttribute("aria-controls");
			button.removeAttribute("aria-describedby");
			button.setAttribute("aria-expanded", "false");
		};
		button.addEventListener("click", () => {
			if (popup) return close();
			button.focus({ preventScroll: true });
			popup = this.element("span", "cg-evidence", this.sourceNames(via, pdfMethod));
			popup.id = "cg-evidence-" + ++CitationGraphSection.sourceID;
			popup.setAttribute("role", "note");
			button.after(popup);
			button.setAttribute("aria-controls", popup.id);
			button.setAttribute("aria-describedby", popup.id);
			button.setAttribute("aria-expanded", "true");
		});
		button.addEventListener("blur", close);
		button.addEventListener("keydown", event => {
			const dismiss = event.key === "Escape" && popup;
			if (!dismiss && event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			event.stopPropagation();
			if (dismiss) close();
			else if (!event.repeat) button.click();
		});
		return button;
	}

	localRow(paper) {
		// An uncertain match is for inspection only. It cannot grant access
		// through navigation, which accepts only confirmed library links.
		const menu = async (button, x, y) => {
			const action = await this.plugin.showMenu(button, [{ id: "new", label: this.text("new-tab") }], x, y, this.body);
			if (action === "new") await this.go(paper.item, true);
		};
		const row = paper.kind === "possible" ? this.paperRow(paper) : this.paperRow(paper, () => this.go(paper.item), menu);
		row.dataset.item = String(paper.item.id);
		row.dataset.kind = paper.kind;
		if (paper.link) {
			row.dataset.sources = paper.link.via.join(" ");
			row.append(this.sourceButton(paper));
		}
		return row;
	}

	itemIcon(paper) {
		const icon = this.element("span", "icon icon-css icon-item-type");
		icon.dataset.itemType = paper.itemType || "journalArticle";
		icon.setAttribute("aria-hidden", "true");
		return icon;
	}

	paperRow(paper, open, menu) {
		const row = this.element("div", "row");
		const box = this.element("div", "box");
		const label = this.element("span", "label");
		box.title = paper.title || this.text("untitled");
		label.append(this.element("span", "cg-title", box.title));
		const meta = [paper.creator || paper.author, paper.year].filter(Boolean).join(" ");
		if (meta) label.append(this.element("span", "cg-meta", meta));
		box.append(this.itemIcon(paper), label);
		row.append(box);
		if (!open) return row;

		box.tabIndex = 0;
		box.setAttribute("role", paper.item ? "button" : "link");
		box.addEventListener("click", event => {
			if (event.button === 0) this.run(open);
		});
		box.addEventListener("keydown", event => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				event.stopPropagation();
				if (!event.repeat) this.run(open);
			}
			else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
				event.preventDefault();
				event.stopPropagation();
				this.run(() => menu(box, 0, box.offsetHeight));
			}
		});
		box.addEventListener("contextmenu", event => {
			event.preventDefault();
			event.stopPropagation();
			const rect = box.getBoundingClientRect();
			const x = event.clientX ? event.clientX - rect.left : 0;
			const y = event.clientY ? event.clientY - rect.top : rect.height;
			this.run(() => menu(box, x, y));
		});
		return row;
	}

	async go(target, newTab = false) {
		if (!this.active() || target.deleted) return;
		// The paper or its citation may have changed while a menu was open.
		const current = await CitationGraphModel.neighbours(this.item);
		if (!this.active() || target.deleted) return;
		const linked = other => other.id === target.id && other.libraryID === this.item.libraryID;
		if (!current.cites.some(linked) && !current.citedBy.some(linked)) {
			this.plugin.refreshViews();
			return;
		}
		const win = this.body.ownerDocument.defaultView;
		if (newTab) return this.plugin.openPaperInNewTab(target, win);
		const tab = this.plugin._tabs.get(this.tabID);
		const id = String(target.id);
		if (tab?.itemIDs?.has(id)) this.plugin.post(tab.iframe, { cg: "select", ids: [id], centre: true });
		else if (tab) await this.plugin.showFromGraph(tab, this.item.id, target.id);
		else await this.plugin.selectItem(target.id, win.Zotero_Tabs ? win : null);
	}

	// Titles are requested only after an explicit click. Remember the loaded
	// rows while sorting or adding papers, without repeating a network request.
	renderOutside() {
		const ids = this.info.outside;
		const focused = this.body.ownerDocument.activeElement;
		const restoreFocus = this.outside.contains(focused) && focused.classList.contains("cg-more");
		const heading = this.element("div", "cg-heading");
		heading.append(this.element("span", "cg-outside-label", this.text("outside-head", { count: ids.length })));
		const label = this.expanded ? "hide" : ids.length > CitationGraphSection.batchSize ? "show-first" : "show";
		const toggle = this.button("cg-more", this.text(label, { count: CitationGraphSection.batchSize }), () => {
			this.expanded = !this.expanded;
			if (this.expanded && !this.works.size) return this.loadOutside();
			this.renderOutside();
		});
		toggle.setAttribute("aria-expanded", String(!!this.expanded));
		heading.append(toggle);
		this.outside.replaceChildren(heading);
		if (restoreFocus) toggle.focus({ preventScroll: true });
		if (!this.expanded) return;
		const rows = [];
		let missing = 0;
		for (const id of ids) {
			if (!this.works.has(id)) continue;
			const work = this.works.get(id);
			if (!work.title) {
				missing++;
				continue;
			}
			const names = (work.authors || []).map(name => name.trim().split(/\s+/).pop());
			const creator = names.join(", ") + (work.more ? " et al." : "");
			rows.push({ work, title: work.title, year: work.year, author: names[0] || "", creator, itemType: work.itemType });
		}
		const editable = Zotero.Libraries.get(this.item.libraryID)?.editable;
		for (const paper of this.sorted(rows)) {
			const work = paper.work;
			const open = () => this.plugin.openURL(work.doi ? "https://doi.org/" + work.doi : work.id);
			const row = this.paperRow(paper, open, (button, x, y) => this.workMenu(work, button, x, y, open));
			row.dataset.work = work.id;
			if (editable) {
				const add = this.button("cg-add", "", button => this.workMenu(work, button, 0, button.offsetHeight));
				add.setAttribute("aria-label", this.text("add-paper", { title: paper.title }));
				add.title = this.text("add");
				add.setAttribute("aria-haspopup", "menu");
				add.disabled = this.adding.has(work.id);
				row.append(add);
			}
			this.outside.append(row);
		}
		const remaining = ids.length - rows.length - missing;
		if (missing) this.outside.append(this.element("div", "cg-note", this.text("unavailable", { count: missing })));
		if (this.loading) {
			const loading = this.element("div", "cg-note", this.text("outside-loading"));
			loading.setAttribute("role", "status");
			this.outside.append(loading);
		}
		else if (remaining) {
			const count = Math.min(remaining, CitationGraphSection.batchSize);
			this.outside.append(this.button("cg-more cg-next", this.text(this.failed ? "retry" : "next", { count }), () => this.loadOutside()));
		}
	}

	async loadOutside() {
		if (this.loading || !this.active()) return;
		const ids = this.info.outside.filter(id => !this.works.has(id)).slice(0, CitationGraphSection.batchSize);
		this.loading = true;
		this.failed = false;
		this.renderOutside();
		try {
			const works = await CitationGraphResolver.lookupWorks(ids);
			for (const work of works) this.works.set(work.id, work);
		}
		catch (error) {
			this.failed = true;
			Zotero.logError(error);
		}
		finally {
			this.loading = false;
			if (this.active()) this.renderOutside();
		}
	}

	collectionChoices(collections) {
		return collections.map(collection => {
			const target = { id: String(collection.id), label: collection.name };
			if (!collection.hasChildCollections()) return target;
			return {
				label: collection.name,
				items: () => [
					{ ...target, label: this.text("add-here") }, { separator: true },
					...this.collectionChoices(Zotero.Collections.getByParent(collection.id))
				]
			};
		});
	}

	async workMenu(work, button, x, y, open) {
		const libraryID = this.item.libraryID;
		const options = [];
		if (open) options.push({ id: "online", label: this.text("online") });
		if (Zotero.Libraries.get(libraryID)?.editable && !this.adding.has(work.id)) {
			if (open) options.push({ separator: true });
			options.push({ id: "library", label: this.text("add-library") });
			const roots = Zotero.Collections.getByLibrary(libraryID);
			if (roots.length) options.push({ label: this.text("add-collection"), items: () => this.collectionChoices(roots) });
		}
		if (!options.length) return;
		const action = await this.plugin.showMenu(button, options, x, y, this.body);
		if (!action || !this.active() || this.adding.has(work.id)) return;
		if (action === "online") return open();
		const collectionID = action === "library" ? null : Number(action);
		this.adding.add(work.id);
		try {
			const current = await CitationGraphModel.neighbours(this.item);
			if (!this.active() || !current.outside.includes(work.id)) return;
			button.disabled = true;
			await this.plugin.addReference(work, libraryID, collectionID);
			this.plugin.refreshViews();
		}
		finally {
			this.adding.delete(work.id);
			button.disabled = false;
			if (this.active() && !button.isConnected && this.info.outside.includes(work.id)) this.renderOutside();
		}
	}
};
