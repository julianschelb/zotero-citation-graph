/* One layout per library view. Keep the native tree and both browsers in
 * their original DOM parents so resizing never interrupts a live PDF edit. */
/* global Zotero */
"use strict";

var CitationGraphLibraryLayout = class {
	// Zotero's own pane dividers are one pixel. The pointer target is wider.
	static GAP = 1;

	constructor(win, tree) {
		this.win = win;
		this.tree = tree;
		this.host = tree.parentElement;
		this.sizes = {};
		try {
			const saved = JSON.parse(Zotero.Prefs.get("citationgraph.libraryLayout") || "{}");
			if (saved && typeof saved === "object" && !Array.isArray(saved)) this.sizes = saved;
		}
		catch { /* Start with the defaults after a damaged preference. */ }
		this.layout = this.sizes.layout === "below" ? "below" : "beside";
	}

	save() {
		Zotero.Prefs.set("citationgraph.libraryLayout", JSON.stringify(this.sizes));
	}

	element(name, className, label) {
		const element = this.win.document.createElementNS("http://www.w3.org/1999/xhtml", name);
		element.className = className;
		if (label) {
			element.title = label;
			element.setAttribute("aria-label", label);
		}
		return element;
	}

	button(name, label, action) {
		const button = this.element("button", "cg-" + name, label);
		button.type = "button";
		button.addEventListener("click", () => {
			Promise.resolve().then(action).catch(error => Zotero.logError(error));
		});
		return button;
	}

	mount({ onClose, onOpenTab }) {
		if (this.root) this.unmount();
		this.root = this.element("section", "cg-library-panel");
		const bar = this.element("div", "cg-reader-bar");
		this.title = this.element("span", "cg-reader-title");
		const split = this.element("div", "cg-library-arrange", "Position in library");
		split.setAttribute("role", "group");
		this.beside = this.button("beside", "Beside list", () => this.setLayout("beside"));
		this.below = this.button("below", "Below list", () => this.setLayout("below"));
		split.append(this.beside, this.below);
		this.openButton = this.button("library-open cg-icon", "", onOpenTab);
		const close = this.button("library-close cg-icon", "Close this pane", onClose);
		const space = this.element("span", "cg-library-space");
		bar.append(this.title, space, split, this.openButton, close);

		this.page = this.element("div", "cg-library-page");
		this.root.append(bar, this.page);

		// A grid can share a column between two rows without moving the
		// item tree. Native XUL splitters only resize adjacent siblings.
		this.listDivider = this.divider("Resize item list");
		this.pdfDivider = this.divider("Resize PDF reader");
		this.pdfDivider.classList.add("cg-library-pdf-divider");
		this.tree.classList.add("cg-library-tree");
		this.tree.after(this.listDivider, this.root, this.pdfDivider);
		this.host.classList.add("cg-library-grid");
		this.host.setAttribute("data-paper-grid", "1");
		this.setView("graph");
		this.resize();
		this.observer = new this.win.ResizeObserver(() => this.resize());
		this.observer.observe(this.host);
	}

	setFrame(frame) {
		this.page.replaceChildren(frame);
	}

	showMigration(open) {
		const link = this.button("library-notice", "Open the latest Paper Canvas release", open);
		link.textContent = "Your canvases are now in Paper Canvas.";
		this.page.before(link);
	}

	setView(view) {
		if (!this.root) return;
		const name = view === "timeline" ? "Timeline" : "Citation Graph";
		this.title.textContent = name;
		this.root.setAttribute("aria-label", name);
		const open = `Open ${name} in a new tab`;
		this.openButton.title = open;
		this.openButton.setAttribute("aria-label", open);
	}

	setLayout(layout) {
		if (layout !== "below" && layout !== "beside") return;
		this.sizes.layout = this.layout = layout;
		this.resize();
		this.save();
	}

	setReader(reader) {
		this.reader = reader;
		this.resize();
	}

	// All thresholds use the actual item area, excluding collections and
	// details. Temporarily stacking the display leaves the user's choice intact.
	resize() {
		if (!this.root) return;
		const width = this.host.clientWidth, height = this.host.clientHeight;
		if (width < 24 || height < 24) return;
		const narrow = this.reader && width < 650;
		const canFit = width >= (this.reader ? 920 : 580);
		const beside = this.layout === "beside" && canFit;
		this.effectiveLayout = beside ? "beside" : "below";
		this.beside.disabled = !canFit;
		this.beside.title = canFit ? "Beside list" : "Widen the library to show this pane beside the list";
		this.beside.setAttribute("aria-pressed", String(beside));
		this.below.setAttribute("aria-pressed", String(!beside));
		this.host.setAttribute("data-cg-grid", narrow ? "narrow" : this.effectiveLayout);

		// Reserve the PDF first. In the two-column layout it spans both rows.
		const gap = CitationGraphLibraryLayout.GAP;
		const pdf = this.reader ? this.readerSize(width, height, beside, narrow) : 0;
		const area = (beside ? width : height) - (pdf && (beside || narrow) ? pdf + gap : 0);
		const list = this.allocate(this.listDivider, beside ? "list" : "rows", area - gap, beside ? 240 : 90, beside ? 320 : 190);
		this.pdfDivider.hidden = !this.reader;
		this.host.style.setProperty("--cg-list-size", list + "px");
		this.host.style.setProperty("--cg-pdf-size", pdf + "px");
	}

	readerSize(width, height, beside, narrow) {
		const space = (narrow ? height : width) - CitationGraphLibraryLayout.GAP;
		if (narrow) return space - this.allocate(this.pdfDivider, "top", space, 170, 200);
		const before = this.allocate(this.pdfDivider, beside ? "wide" : "left", space, beside ? 574 : 320, 310);
		return space - before;
	}

	allocate(divider, key, space, minimum, remaining) {
		const defaults = { top: .58, wide: .63, left: .48, list: .44, rows: .40 };
		const vertical = key !== "top" && key !== "rows";
		const min = Math.min(minimum, Math.floor(space / 2));
		const max = Math.max(min, space - remaining);
		const fraction = Number.isFinite(this.sizes[key]) ? this.sizes[key] : defaults[key];
		const size = Math.min(max, Math.max(min, Math.round(space * fraction)));
		divider.track = { key, space, min, max, size, vertical };
		divider.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
		divider.setAttribute("aria-valuemin", min);
		divider.setAttribute("aria-valuemax", max);
		divider.setAttribute("aria-valuenow", size);
		return size;
	}

	divider(label) {
		const handle = this.element("span", "cg-library-divider", label);
		handle.tabIndex = 0;
		handle.setAttribute("role", "separator");
		const adjust = (track, value) => {
			if (handle.track.key !== track.key || track.space <= 0) return;
			this.sizes[track.key] = Math.min(track.max, Math.max(track.min, value)) / track.space;
			this.resize();
		};
		const direction = () => this.win.getComputedStyle(this.host).direction === "rtl" ? -1 : 1;
		let drag;
		handle.addEventListener("pointerdown", event => {
			if (event.button !== 0 || !event.isPrimary) return;
			event.preventDefault();
			handle.setPointerCapture(event.pointerId);
			drag = { start: event, track: handle.track, direction: direction() };
		});
		handle.addEventListener("pointermove", event => {
			if (!drag || drag.start.pointerId !== event.pointerId) return;
			const { track, start } = drag;
			const delta = track.vertical ? (event.clientX - start.clientX) * drag.direction : event.clientY - start.clientY;
			adjust(track, track.size + delta);
		});
		handle.addEventListener("lostpointercapture", () => {
			drag = null;
			this.save();
		});
		handle.addEventListener("keydown", event => {
			const { vertical, size } = handle.track;
			const steps = vertical ? { ArrowLeft: -direction(), ArrowRight: direction() } : { ArrowUp: -1, ArrowDown: 1 };
			if (!Object.hasOwn(steps, event.key)) return;
			event.preventDefault();
			event.stopPropagation();
			adjust(handle.track, size + steps[event.key] * 16);
			this.save();
		});
		return handle;
	}

	unmount() {
		if (!this.root) return;
		this.observer?.disconnect();
		this.tree.classList.remove("cg-library-tree");
		this.host.classList.remove("cg-library-grid");
		this.host.removeAttribute("data-paper-grid");
		this.host.removeAttribute("data-cg-grid");
		this.host.style.removeProperty("--cg-list-size");
		this.host.style.removeProperty("--cg-pdf-size");
		this.listDivider.remove();
		this.pdfDivider.remove();
		this.root.remove();
		this.root = this.observer = this.listDivider = this.pdfDivider = null;
		this.beside = this.below = this.openButton = this.title = this.page = null;
	}
};
