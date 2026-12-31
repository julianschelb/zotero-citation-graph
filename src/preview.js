/* Show the selected paper and its neighbours in Zotero's item pane. */
/* global CitationGraphSection, CitationGraphResolver */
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

	open() {
		const win = this.body.ownerDocument.defaultView.top;
		return this.plugin.openLocalGraph(this.item, win);
	}

	/**
	 * The title of a paper. Its first word may be wider than the column. It then ends in an
	 * ellipsis. Cut in two, it would leave a single letter on the second line. A later word
	 * that is too wide starts a line of its own, and the end of the title cuts it off.
	 */
	title(text) {
		const heading = this.element("span", "cg-mini-title");
		// A word may break after its first hyphen, as text does.
		const first = text.match(/^\S*?[-\u2010-\u2015]|^\S+/)?.[0] || "";
		if (first) heading.append(this.element("span", "cg-mini-word", first));
		if (first.length < text.length) heading.append(text.slice(first.length));
		return heading;
	}

	node(paper, side, position) {
		const { title, year } = CitationGraphResolver.meta(paper);
		const displayTitle = title || this.text("untitled");
		const author = (paper.getField("firstCreator") || "").replace(/\s+et al\.?$/i, "").split(" and ")[0];
		const button = this.button("cg-mini-node " + side, "", () =>
			side === "focus" ? this.open() : this.go(paper));
		button.dataset.item = paper.id;
		button.style.top = position + "%";
		const label = this.element("span", "cg-mini-label");
		label.append(this.title(displayTitle));
		const meta = this.element("span", "cg-mini-meta");
		meta.append(this.itemIcon(paper));
		if (author) meta.append(this.element("span", "cg-mini-name", author));
		if (year) meta.append(this.element("span", "cg-mini-year", year));
		label.append(meta);
		button.append(label);
		button.title = [displayTitle, [author, year].filter(Boolean).join(" ")].filter(Boolean).join("\n");
		button.setAttribute("aria-label", button.title);
		return button;
	}

	// Horizontal ends meet the dots. Each side shares a vertical line with
	// rounded corners, leaving room under the centre dot for its label.
	connector(x, y, mid) {
		if (y === mid) return `M${x} ${y} H50`;
		const direction = Math.sign(50 - x);
		const rail = x + direction * 5;
		const dx = direction * 2;
		const dy = Math.sign(mid - y) * 6;
		return `M${x} ${y} H${rail - dx} Q${rail} ${y} ${rail} ${y + dy} ` +
			`V${mid - dy} Q${rail} ${mid} ${rail + dx} ${mid} H50`;
	}

	diagram(cites, citedBy) {
		const plot = this.element("div", "cg-mini-plot");
		const left = CitationGraphPreview.sample(cites);
		const right = CitationGraphPreview.sample(citedBy);
		// SVG coordinates and percentage positions scale with Zotero's text size.
		const rows = Math.max(3, left.length, right.length);
		const step = 50;
		const height = rows * step;
		const mid = height / 2;
		plot.style.setProperty("--rows", rows);
		const svg = tag => this.body.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
		const lines = svg("svg");
		lines.setAttribute("viewBox", "0 0 100 " + height);
		lines.setAttribute("preserveAspectRatio", "none");
		lines.setAttribute("aria-hidden", "true");
		plot.append(lines);
		const branch = (papers, side, x) => {
			for (const [index, paper] of papers.entries()) {
				const y = mid + (index - (papers.length - 1) / 2) * step;
				const path = svg("path");
				path.setAttribute("class", side);
				path.setAttribute("d", this.connector(x, y, mid));
				lines.append(path);
				const button = this.node(paper, side, y / height * 100);
				const group = side === "references" ? "cites" : "citedBy";
				const via = this.info.links?.[group].get(paper.id)?.via;
				if (via) {
					if (via.length === 1 && via[0] === "pdf") path.setAttribute("data-pdf-only", "");
					button.title += "\n" + this.sourceNames(via);
					button.setAttribute("aria-label", button.title);
				}
				plot.append(button);
			}
		};
		branch(left, "references", 31);
		branch(right, "citing", 69);
		plot.append(this.node(this.item, "focus", 50));
		return plot;
	}

	overflow(cites, citedBy) {
		const row = this.element("div", "cg-mini-overflow");
		const add = (papers, side, key) => {
			const count = papers.length - CitationGraphPreview.limit;
			if (count <= 0) return;
			const label = this.text("preview-more", { count });
			const button = this.button("cg-mini-more " + side, label, () => this.open());
			button.title = [this.text(key, { count: papers.length }), label, this.text("preview-open")].join(" · ");
			button.setAttribute("aria-label", button.title);
			row.append(button);
		};
		add(cites, "references", "cites");
		add(citedBy, "citing", "cited-by");
		return row;
	}

	render(info) {
		this.info = info;
		const { cites = [], citedBy = [] } = info;
		const graph = this.element("div", "cg-mini");
		if (cites.length || citedBy.length) {
			const labels = this.element("div", "cg-mini-head");
			labels.append(this.element("span", "references", this.text("cites", { count: cites.length })),
				this.element("span", "citing", this.text("cited-by", { count: citedBy.length })));
			if (info.links) {
				const source = this.text("links-" + this.linkSources(info.links));
				graph.append(this.element("div", "cg-mini-caption", source));
			}
			graph.append(labels, this.diagram(cites, citedBy));
			if (Math.max(cites.length, citedBy.length) > CitationGraphPreview.limit) {
				graph.append(this.overflow(cites, citedBy));
			}
		}
		else {
			graph.append(this.element("div", "cg-mini-caption", this.text("preview-none")));
		}
		const footer = this.element("div", "cg-mini-footer");
		footer.append(this.button("cg-mini-open", this.text("preview-open"), () => this.open()));
		graph.append(footer);
		this.body.replaceChildren(graph);
	}
};
