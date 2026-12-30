/* A bounded citation preview shared by Zotero's item and collection panes. */
/* global CitationGraphSection, CitationGraphModel, CitationGraphResolver, Zotero */
"use strict";

var CitationGraphPreview = class extends CitationGraphSection {
	static limit = 5;

	// Sample the date range instead of letting the oldest five papers fill a side.
	static sample(papers) {
		const limit = this.limit;
		if (papers.length <= limit) return papers;
		return Array.from({ length: limit }, (_, index) =>
			papers[Math.round(index * (papers.length - 1) / (limit - 1))]);
	}

	/** For a collection use its best connected paper, counting only links
	 * within the collection and its children. No attachments or extra layers. */
	static async collection(scope, active) {
		const papers = await CitationGraphModel.scopeItems(scope);
		if (!active()) return null;
		if (papers.length > CitationGraphModel.MAX_ITEMS) return { limited: true };
		if (papers.length < 2) return {};
		await Zotero.Items.loadDataTypes(papers, ["itemData"]);
		if (!active()) return null;
		const shouldCancel = () => !active();
		const edges = await CitationGraphResolver.scopeEdges(papers, scope, CitationGraphModel.MAX_EDGES, { shouldCancel });
		if (!active()) return null;
		if (!edges) return { limited: true };
		if (!edges.length) return {};
		const degree = new Map();
		for (const { source, target } of edges) {
			degree.set(source, (degree.get(source) || 0) + 1);
			degree.set(target, (degree.get(target) || 0) + 1);
		}
		const byID = new Map(papers.map(paper => [paper.id, paper]));
		let focus;
		for (const [id, count] of degree) {
			if (!focus || count > degree.get(focus) || (count === degree.get(focus) && id < focus)) focus = id;
		}
		const cites = [], citedBy = [];
		for (const { source, target } of edges) {
			if (target === focus) cites.push(byID.get(source));
			if (source === focus) citedBy.push(byID.get(target));
		}
		const years = new Map([...cites, ...citedBy].map(paper => [paper.id, CitationGraphResolver.meta(paper).year || 0]));
		const order = (a, b) => years.get(a.id) - years.get(b.id) || a.id - b.id;
		return { item: byID.get(focus), cites: cites.sort(order), citedBy: citedBy.sort(order) };
	}

	constructor(plugin, body, item, collection = null) {
		super(plugin, body, item);
		this.collection = collection;
	}

	active() {
		return this.collection ? this.collection.active() && this.body._cgSection === this : super.active();
	}

	open() {
		const win = this.body.ownerDocument.defaultView.top;
		if (this.collection) return this.plugin.openGraph(this.collection.scope, { win, graphOnly: true });
		return this.plugin.openLocalGraph(this.item, win);
	}

	node(paper, side, y) {
		const { title, year } = CitationGraphResolver.meta(paper);
		const author = (paper.getField("firstCreator") || "").replace(/\s+et al\.?$/i, "").split(" and ")[0];
		const button = this.button("cg-mini-node " + side, "", () => {
			if (side === "focus" && !this.collection) return this.open();
			if (this.collection) return this.plugin.selectItem(paper.id, this.collection.win);
			return this.go(paper);
		});
		button.dataset.item = paper.id;
		button.style.top = y + "px";
		const label = this.element("span", "cg-mini-label");
		label.append(this.element("span", "cg-mini-name", author || title || this.text("untitled")));
		// Keep the full first line available for names in narrow sidebars.
		const meta = this.element("span", "cg-mini-meta");
		meta.append(this.itemIcon(paper));
		if (year) meta.append(this.element("span", "cg-mini-year", year));
		label.append(meta);
		button.append(label);
		button.title = [title, [author, year].filter(Boolean).join(" ")].filter(Boolean).join("\n");
		button.setAttribute("aria-label", button.title);
		return button;
	}

	diagram(cites, citedBy) {
		const plot = this.element("div", "cg-mini-plot");
		const left = CitationGraphPreview.sample(cites);
		const right = CitationGraphPreview.sample(citedBy);
		const step = 36;
		const height = Math.max(3, left.length, right.length) * step;
		const mid = height / 2;
		plot.style.height = height + "px";
		const svg = tag => this.body.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
		const lines = svg("svg");
		lines.setAttribute("viewBox", "0 0 100 " + height);
		lines.setAttribute("preserveAspectRatio", "none");
		lines.setAttribute("aria-hidden", "true");
		plot.append(lines);
		const branch = (papers, side, x, direction) => {
			for (const [index, paper] of papers.entries()) {
				const y = mid + (index - (papers.length - 1) / 2) * step;
				const path = svg("path");
				path.setAttribute("class", side);
				// Join the central line before the label so even the longest
				// branches stay clear of both the author's name and the year.
				const bend = x + direction * 3;
				path.setAttribute("d", `M${x} ${y} C${bend} ${y} ${x} ${mid} ${x + 10 * direction} ${mid} H50`);
				lines.append(path);
				plot.append(this.node(paper, side, y));
			}
		};
		branch(left, "references", 31, 1);
		branch(right, "citing", 69, -1);
		plot.append(this.node(this.item, "focus", mid));
		return plot;
	}

	render({ cites = [], citedBy = [], limited = false }) {
		const graph = this.element("div", "cg-mini");
		if (this.collection && this.item) {
			const title = CitationGraphResolver.meta(this.item).title;
			const heading = this.element("div", "cg-mini-caption", this.text("connected", { title }));
			heading.title = title;
			graph.append(heading);
		}
		if (cites.length || citedBy.length) {
			const labels = this.element("div", "cg-mini-head");
			labels.append(this.element("span", "references", this.text("cites", { count: cites.length })),
				this.element("span", "citing", this.text("cited-by", { count: citedBy.length })));
			graph.append(labels, this.diagram(cites, citedBy));
		}
		else {
			const key = limited ? "preview-large" : this.collection ? "preview-empty" : "preview-none";
			graph.append(this.element("div", "cg-mini-caption", this.text(key)));
		}
		const footer = this.element("div", "cg-mini-footer");
		if (Math.max(cites.length, citedBy.length) > CitationGraphPreview.limit) {
			const limit = CitationGraphPreview.limit;
			footer.append(this.element("span", "", this.text("preview-sample", {
				shown: Math.min(limit, cites.length) + Math.min(limit, citedBy.length),
				total: cites.length + citedBy.length
			})));
		}
		footer.append(this.button("cg-mini-open", this.text("preview-open"), () => this.open()));
		graph.append(footer);
		this.body.replaceChildren(graph);
	}
};

// A collection with no selected item has a message pane, not item-details.
// Observe only Zotero's own message, leaving its count and custom header intact.
var CitationGraphCollectionPreview = class {
	constructor(plugin, win, view) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.version = 0;
	}

	mount() {
		const pane = this.view.itemPane || this.win.document.getElementById("zotero-item-pane");
		const message = pane?.getCurrentPane?.("message") || pane?.querySelector?.("item-message-pane");
		const box = message?.querySelector("#zotero-item-pane-message-box");
		if (!box) return false;
		this.pane = pane;
		const doc = this.win.document;
		this.root = doc.createElement("details");
		this.root.className = "cg-collection-preview";
		this.root.open = this.plugin.pref("collectionPreview", true);
		const summary = doc.createElement("summary");
		summary.textContent = this.plugin.string("citation-graph-section-preview-title");
		this.body = doc.createElement("div");
		this.root.append(summary, this.body);
		this.root.hidden = true;
		box.after(this.root);
		this.root.ontoggle = () => {
			this.plugin.setPref("collectionPreview", this.root.open);
			this.schedule();
		};
		this.observer = new this.win.MutationObserver(() => this.schedule());
		this.observer.observe(box, { childList: true });
		this.schedule();
		return true;
	}

	current() {
		const view = this.view;
		if (this.plugin._shuttingDown || !this.root.isConnected || this.pane.mode !== "message") return null;
		if (!view.itemsView) return null;
		const selected = view.itemsView.selection?.count ?? view.getSelectedItems?.(true)?.length;
		if (selected !== 0) return null;
		const rows = view.getCollectionTreeRows?.();
		if (rows) return rows.length === 1 && rows[0].isCollection?.() ? rows[0].ref : null;
		return view.getSelectedCollection?.();
	}

	schedule() {
		clearTimeout(this.timer);
		const version = ++this.version;
		const collection = this.current();
		this.libraryID = collection?.libraryID;
		if (this.scope?.id !== collection?.id || !this.root.open) {
			this.body._cgSection = null;
			this.body.replaceChildren();
			this.root.hidden = true;
		}
		if (!collection) return;
		this.scope = { type: "collection", id: collection.id };
		this.root.hidden = false;
		if (!this.root.open) return;
		// A new refresh cancels the previous calculation. The visible graph
		// stays clickable until it is replaced or the user leaves this collection.
		const visible = () => this.root.open && !this.root.hidden && this.current()?.id === collection.id;
		const active = () => version === this.version && visible();
		this.timer = setTimeout(async () => {
			try {
				if (!active()) return;
				const data = await CitationGraphPreview.collection(this.scope, active);
				if (!data || !active()) return;
				const context = { active: visible, scope: this.scope, win: this.win };
				const section = new CitationGraphPreview(this.plugin, this.body, data.item, context);
				this.body._cgSection = section;
				section.render(data);
			}
			catch (error) {
				if (!active()) return;
				this.root.hidden = true;
				Zotero.logError(error);
			}
		}, 160);
	}

	destroy() {
		this.version++;
		clearTimeout(this.timer);
		this.observer.disconnect();
		this.root.ontoggle = null;
		this.body._cgSection = null;
		this.root.remove();
	}
};
