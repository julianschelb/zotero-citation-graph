/* Timeline in the library pane. The years scroll sideways under the axis,
 * rows keep Zotero's height and labels its text size. GraphView still owns
 * the papers, their labels, the selection and the Zotero actions. Only the
 * papers of the columns in and around the pane have SVG elements. */
(function () {
	"use strict";

	const SVG = "http://www.w3.org/2000/svg";
	// A selection that moves down Zotero's list shows only where it stops.
	const REST_MS = 160;
	// An arrow's line stops this far from the edge of its dot, or of the ring around a selected
	// paper. The head of the marker "arrow-row" reaches 2.4 further, so its tip stays clear.
	const ARROW_REACH = 5, RING_REACH = 4.6;
	// The ring of a selected paper ends this far outside its dot.
	const RING = 5.5;

	function html(name, className, parent) {
		const element = document.createElement(name);
		element.className = className;
		parent?.appendChild(element);
		return element;
	}

	/** The pane scrolls where the tab has a camera. History reads and restores it like one. */
	class ScrollPosition {
		constructor(scroller) {
			this.scroller = scroller;
		}

		get t() {
			return { x: -this.scroller.scrollLeft || 0, y: 0, k: 1 };
		}

		// Never "moved": a resize arranges the rows again instead of shifting a camera.
		get moved() {
			return false;
		}

		set moved(value) {}

		set(t) {
			this.scroller.scrollLeft = -t.x;
		}

		stop() {}

		destroy() {}
	}

	class TimelinePanel {
		constructor(view) {
			this.view = view;
			this.drawn = new Set();   // papers that have a node
			this.paths = new Set();   // links that have a line
			this.chips = new Map();   // a counted year -> its button
			this.plan = null;         // the arrangement on screen (CGTimelineLayout.arrangePanel)
			this.range = null;        // the stretch of the track whose columns are drawn
			this.list = null;         // the open list of a counted year
			this.lane = 0;            // the row the arrow keys left for a count
			const { stage, svg } = view;
			this.scroller = html("div", "timeline-panel");
			// A scrolling element is a stop for the Tab key by itself. The drawing already is one.
			this.scroller.tabIndex = -1;
			stage.insertBefore(this.scroller, svg);
			this.track = html("div", "tl-track", this.scroller);
			this.track.appendChild(svg);
			this.axis = html("div", "tl-axis", this.track);
			svg.classList.add("panel");
			this.camera = new ScrollPosition(this.scroller);
			this.size = this.measure();
			this.listen();
		}

		listen() {
			const scroller = this.scroller;
			scroller.addEventListener("scroll", () => this.scrolled(), { passive: true });
			scroller.addEventListener("wheel", event => this.wheel(event), { passive: false });
			this.axis.addEventListener("focusin", event => this.rove(event.target));
			// The pane changes size with the window, a divider, the sidebar and the PDF.
			// Zotero's density and text size reach the page as attributes of its root.
			this.sizeObserver = new ResizeObserver(() => this.resized());
			this.sizeObserver.observe(scroller, { box: "border-box" });
			this.styleObserver = new MutationObserver(() => this.resized());
			this.styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-density"] });
		}

		destroy() {
			this.view.timelinePlace = this.plan && this.place();
			this.closeList();
			clearTimeout(this.resting);
			cancelAnimationFrame(this.frame);
			this.sizeObserver.disconnect();
			this.styleObserver.disconnect();
			this.scroller.remove();
		}

		// ---------------------------------------------------------------- size
		/** Zotero's row height and text size, and the room the pane has above its scrollbar. */
		measure() {
			const root = getComputedStyle(document.documentElement), scroller = this.scroller;
			// Leave room for the scrollbar even while every year fits. The number
			// of rows then does not depend on whether the scrollbar shows.
			scroller.style.overflowX = "scroll";
			const size = {
				row: parseFloat(root.getPropertyValue("--row")) || 27,
				fontSize: parseFloat(root.getPropertyValue("--font-size")) || 13,
				width: scroller.clientWidth, height: scroller.clientHeight
			};
			scroller.style.overflowX = "";
			return size;
		}

		get font() {
			return `400 ${this.size.fontSize}px`;
		}

		/** The room for a dot, as a radius. The ring of a selected paper stays inside its row. */
		get dot() {
			return Math.max(3, this.size.row / 2 - 5.5);
		}

		/** Dots still grow with their citations, as far as a row allows. */
		dotRadius(radius) {
			return Math.min(this.dot, 2 + 0.55 * radius);
		}

		resized() {
			const size = this.measure();
			// A pane in a hidden tab has no size. It is arranged once it has one.
			if (!size.width || !size.height) return;
			if (Object.keys(size).every(key => size[key] === this.size[key])) return;
			this.view.layout();
		}

		// ---------------------------------------------------------------- arrangement
		/** For GraphView.layout(): arrange every paper, then draw the axis around them. */
		layout() {
			const view = this.view;
			const place = this.plan ? this.place() : view.timelinePlace;
			this.closeList();
			const { row, fontSize } = this.size;
			this.size = this.measure();
			// Radii and label widths follow Zotero's density and text size.
			if (row !== this.size.row || fontSize !== this.size.fontSize) view.style();
			this.plan = window.CGTimelineLayout.arrangePanel(view.nodes, view.app.groups, {
				width: this.size.width, height: this.size.height - this.size.row,
				top: this.size.row, rowHeight: this.size.row,
				dot: this.dot, minColumn: Math.round(5.5 * this.size.fontSize)
			});
			this.range = null;
			this.drawFrame();
			this.restore(place);
		}

		drawFrame() {
			const { plan, view } = this;
			this.track.style.width = plan.width + "px";
			this.scroller.classList.toggle("empty", plan.mode === "empty");
			view.svg.setAttribute("data-arrangement", plan.mode);
			this.axis.replaceChildren();
			this.chips.clear();
			this.roving = null;
			const most = Math.max(1, ...plan.spans.filter(span => span.collapsed).map(span => span.papers.length));
			for (const span of plan.spans) this.drawYear(span, most);
			for (const gap of plan.gaps) {
				const mark = html("span", "tl-gap", this.axis);
				mark.style.left = gap.x + "px";
				mark.textContent = "⋯";
				mark.title = `${gap.years} ${gap.years === 1 ? "year" : "years"} without a paper are left out here`;
			}
			this.drawLanes();
			this.markCounts();
		}

		/** The heading stays in sight for as long as a column of its year is. */
		drawYear(span, most) {
			const year = html("div", "tl-year", this.axis);
			year.style.left = span.x + "px";
			year.style.width = span.width + "px";
			html("span", "tl-label", year).textContent = span.label;
			if (!span.collapsed) {
				// The year stands over its dots, behind the strip for the lines. Its label has 8 of padding.
				year.style.setProperty("--lead", this.plan.inset - 8 + "px");
				return;
			}
			const chip = html("button", "tl-count", year);
			chip.type = "button";
			chip.tabIndex = this.roving ? -1 : 0;
			chip.setAttribute("aria-haspopup", "listbox");
			chip.setAttribute("aria-expanded", "false");
			html("b", "", chip).textContent = span.papers.length.toLocaleString();
			html("i", "", chip).style.setProperty("--share", Math.round(100 * span.papers.length / most) + "%");
			chip._span = span;
			chip.addEventListener("click", () => this.toggleList(span));
			this.chips.set(span, chip);
			this.roving ||= chip;
		}

		drawLanes() {
			const { plan, view } = this, height = this.size.row;
			view.gLanes.replaceChildren();
			for (const { group, row, rows } of plan.lanes) {
				const colour = group.colour ? `var(${group.colour})` : "var(--tag-gray)";
				const top = height * (row + 1);
				const band = document.createElementNS(SVG, "rect");
				const box = { class: "band", x: 0, y: top, width: plan.width, height: height * (rows + 1) };
				for (const [name, value] of Object.entries(box)) band.setAttribute(name, value);
				band.style.setProperty("--lane-color", colour);
				view.gLanes.appendChild(band);
				const heading = html("div", "tl-lane", this.axis);
				heading.style.top = top + "px";
				heading.style.setProperty("--lane-color", colour);
				const name = html("span", "", heading);
				name.textContent = name.title = group.name;
				name.style.maxWidth = this.size.width - 16 + "px";
			}
		}

		/** A count stands for its papers, so it shows when one of them is selected. */
		markCounts() {
			const app = this.view.app, chosen = new Map();
			for (const id of app.selected) {
				const span = app.byID.get(id)?._span;
				if (this.chips.has(span)) chosen.set(span, (chosen.get(span) || 0) + 1);
			}
			for (const [span, chip] of this.chips) {
				const count = chosen.get(span) || 0;
				if (chip._chosen === count) continue;
				chip._chosen = count;
				chip.classList.toggle("selected", count > 0);
				const papers = span.papers.length === 1 ? "1 paper" : span.papers.length.toLocaleString() + " papers";
				chip.title = `${span.label}: ${papers}` + (count ? `, ${count} selected` : "");
				chip.setAttribute("aria-label", chip.title);
			}
		}

		// ---------------------------------------------------------------- drawing
		/** For GraphView.prepareDrawing(): new data, and none of it has an element yet. */
		reset() {
			this.closeList();
			this.view.gNodes.replaceChildren();
			this.view.gLinks.replaceChildren();
			this.drawn.clear();
			this.paths.clear();
			this.range = null;
		}

		/** For GraphView.draw(). */
		draw() {
			this.view._k = this.view._z = 1;
			this.drawWindow(true);
		}

		/** The first column that ends to the right of x. */
		columnAt(x) {
			const columns = this.plan.columns;
			let low = 0, high = columns.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if (columns[middle].x + columns[middle].width <= x) low = middle + 1;
				else high = middle;
			}
			return low;
		}

		/** Give the papers of the columns in and around the pane their dots and labels. */
		drawWindow(force = false) {
			const { plan, view } = this;
			if (!plan) return;
			const left = this.scroller.scrollLeft, width = this.size.width;
			const margin = Math.max(240, width / 2);
			// Scrolling a short way stays within the columns that are drawn.
			if (!force && this.range && left - margin / 2 >= this.range[0] && left + width + margin / 2 <= this.range[1]) return;
			this.range = [left - margin, left + width + margin];
			const wanted = new Set();
			for (let i = this.columnAt(this.range[0]); i < plan.columns.length && plan.columns[i].x < this.range[1]; i++) {
				for (const paper of plan.columns[i].papers) wanted.add(paper);
			}
			for (const paper of this.drawn) {
				if (!wanted.has(paper) && paper !== view.pressed) this.release(paper);
			}
			const fresh = [...wanted].filter(paper => !paper._g);
			for (const paper of fresh) {
				paper._g = view.createNode(paper);
				this.drawn.add(paper);
			}
			if (fresh.length) view.style(fresh);
			const label = `translate(${plan.labelX},${Math.round(this.size.fontSize * 0.35)})`;
			for (const paper of wanted) {
				paper._g.setAttribute("transform", `translate(${paper.x},${paper.y})`);
				paper._g._label.setAttribute("transform", label);
			}
			view.highlightPapers(fresh, view.focus.size > 0);
			this.drawLinks();
		}

		release(paper) {
			paper._g.remove();
			paper._g = null;
			this.drawn.delete(paper);
			if (this.view.hover === paper) this.view.setHover(null);
		}

		/**
		 * The lines of the selected papers, or of the one under the pointer. All lines at once
		 * would fill every gap between the rows. Both ends need a dot, and one of them is near the pane.
		 */
		drawLinks() {
			const view = this.view, links = new Set();
			for (const paper of view.focusLinks ? this.drawn : []) {
				for (const link of view.incident.get(paper.id)) {
					if (view.focusLinks.has(link) && !link.source._span.collapsed && !link.target._span.collapsed) links.add(link);
				}
			}
			for (const link of this.paths) {
				if (links.has(link)) continue;
				link._p.remove();
				link._p = null;
				this.paths.delete(link);
			}
			for (const link of links) {
				const arrow = link.kind === "citation";
				if (!link._p) {
					view.createPath(link);
					if (arrow) link._p.setAttribute("marker-end", "url(#arrow-row)");
					this.paths.add(link);
				}
				link._p.setAttribute("d", window.CGTimelineLayout.panelLine(
					link.source, link.target, this.plan, this.reach(link.target, arrow), view.focus.has(link.t)));
			}
			view.highlightLinks(links, view.focus);
		}

		/** How far before the centre of a paper its line ends. An arrowhead needs room to show its tip. */
		reach(paper, arrow) {
			const ring = this.view.app.selected.has(paper.id);
			if (!arrow) return paper._r + (ring ? RING : 0) + 1;
			return paper._r + (ring ? RING + RING_REACH : ARROW_REACH);
		}

		/** For GraphView.selection(): the papers whose emphasis may have changed. */
		highlight(papers) {
			const view = this.view;
			view.highlightPapers([...papers].filter(paper => paper?._g), view.focus.size > 0);
			this.drawLinks();
			this.markCounts();
			this.list?.sync();
		}

		// ---------------------------------------------------------------- scrolling
		scrolled() {
			const scroller = this.scroller;
			// Nothing scrolls up or down, whatever a key or a focused element asks for.
			if (scroller.scrollTop) scroller.scrollTop = 0;
			if (this.list && scroller.scrollLeft !== this.listLeft) this.closeList();
			this.view.app.hideTip();
			this.frame ??= requestAnimationFrame(() => {
				this.frame = null;
				this.drawWindow();
			});
		}

		/** A wheel moves through the years, since nothing scrolls vertically. There is no zoom. */
		wheel(event) {
			if (event.ctrlKey || event.metaKey) {
				event.preventDefault();
				return;
			}
			// A sideways gesture scrolls by itself.
			if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
			event.preventDefault();
			const unit = [1, 40, this.size.width][event.deltaMode] || 1;
			this.scroller.scrollLeft += event.deltaY * unit;
		}

		scrollTo(left, smooth = false) {
			const end = Math.max(0, this.plan.width - this.size.width);
			const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
			this.scroller.scrollTo({
				left: Math.max(0, Math.min(end, Math.round(left))),
				behavior: smooth && !calm ? "smooth" : "instant"
			});
		}

		/** Where the pane is: at the end, or else how far into the year at its left edge. */
		place() {
			const { plan, scroller } = this;
			if (!plan.spans.length) return null;
			const left = scroller.scrollLeft, end = plan.width - this.size.width;
			if (end > 0 && left >= end - 1) return { end: true };
			const span = plan.spans.findLast(candidate => candidate.x <= left) || plan.spans[0];
			return { year: span.year ?? Infinity, part: (left - span.x) / span.width };
		}

		/** A new arrangement keeps the year that was in view, or the last one at the end. */
		restore(place) {
			const { plan, view } = this;
			let left = place?.end ? plan.width : 0;
			if (place?.year) {
				const span = plan.spans.find(candidate => (candidate.year ?? Infinity) >= place.year) || plan.spans.at(-1);
				const same = span && (span.year ?? Infinity) === place.year;
				if (span) left = span.x + (same ? place.part : 0) * span.width;
			}
			this.scrollTo(left);
			// Opening the Timeline shows the paper that is selected in the list.
			if (!this.opened && view.app.selected.size === 1) this.reveal([...view.app.selected][0], false);
			this.opened = true;
		}

		/** Bring a paper, or the count of its year, into the pane with the smallest movement. */
		reveal(id, smooth = true) {
			const paper = this.view.app.byID.get(String(id)), span = paper?._span;
			// A paper of a hidden group still has the place of an earlier arrangement.
			if (!span || this.plan?.spans[span.index] !== span) return;
			if (span.collapsed) this.show(span.x, span.width, smooth);
			else this.show(span.x + paper._column * span.columnWidth, span.columnWidth, smooth);
		}

		show(x, width, smooth) {
			const left = this.scroller.scrollLeft, pane = this.size.width;
			if (x >= left && x + width <= left + pane) return;
			// A column wider than the pane shows its start, where the dots are.
			this.scrollTo(x < left || width > pane ? x : x + width - pane, smooth);
		}

		/** The list selection can move quickly. Follow it once it rests, and leave the focus alone. */
		revealSoon(id) {
			clearTimeout(this.resting);
			this.resting = setTimeout(() => this.reveal(id), REST_MS);
		}

		// ---------------------------------------------------------------- keyboard
		/** Home, End and the page keys scroll. The arrow keys walk from paper to paper. */
		key(event) {
			const active = document.activeElement;
			if (event.metaKey || event.ctrlKey || event.altKey || !this.plan?.columns.length) return false;
			if (active !== document.body && !this.scroller.contains(active)) return false;
			const left = this.scroller.scrollLeft, pane = this.size.width;
			const jumps = { Home: 0, End: this.plan.width, PageUp: left - pane, PageDown: left + pane };
			const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
			if (Object.hasOwn(jumps, event.key)) this.scrollTo(jumps[event.key]);
			else if (Object.hasOwn(steps, event.key)) this.walk(steps[event.key], event.shiftKey);
			else return false;
			return true;
		}

		/** Where the arrow keys start from: the count with the focus, or else the selected paper. */
		position() {
			const app = this.view.app;
			const focused = [...this.chips].find(([, chip]) => chip === document.activeElement);
			const paper = app.byID.get([...app.selected].pop());
			const span = focused ? focused[0] : paper?._span;
			if (!span || this.plan.spans[span.index] !== span) return null;
			if (span.collapsed) return { column: span.first, row: this.lane };
			return { column: span.first + paper._column, row: paper._row };
		}

		/** Sideways to the nearest row of the next column, up or down within a column. */
		walk([dx, dy], extend) {
			const { plan, view } = this;
			const here = this.position();
			const column = plan.columns[here ? here.column + dx : this.columnAt(this.scroller.scrollLeft)];
			if (!column) return;
			const row = here?.row ?? 0;
			if (column.span.collapsed) {
				// A count has one stop, and nothing above or below it.
				if (!here || dx) this.focusCount(column.span, row);
				return;
			}
			const papers = here && dy ? column.papers.filter(paper => (paper._row - row) * dy > 0) : column.papers;
			const distance = paper => Math.abs(paper._row - row);
			const target = papers.reduce((best, paper) => (!best || distance(paper) < distance(best) ? paper : best), null);
			if (!target) return;
			view.app.select([target.id], { centre: true, add: extend });
			if (document.activeElement !== view.svg) view.svg.focus({ preventScroll: true });
		}

		focusCount(span, row) {
			this.lane = row;
			this.chips.get(span).focus({ preventScroll: true });
			this.show(span.x, span.width, true);
		}

		/** The counts are one stop for the Tab key: the one that had the focus last. */
		rove(chip) {
			if (!this.chips.has(chip._span) || chip === this.roving) return;
			if (this.roving) this.roving.tabIndex = -1;
			chip.tabIndex = 0;
			this.roving = chip;
		}

		// ---------------------------------------------------------------- the papers of a counted year
		toggleList(span) {
			const open = this.list?.span === span;
			this.closeList();
			if (open) return;
			this.show(span.x, span.width, false);
			this.listLeft = this.scroller.scrollLeft;
			this.list = new window.CGTimelineYearList(this, span, this.chips.get(span));
		}

		closeList(returnFocus = false) {
			const list = this.list;
			this.list = null;
			list?.close(returnFocus);
		}
	}

	window.CGTimelinePanel = TimelinePanel;
})();
