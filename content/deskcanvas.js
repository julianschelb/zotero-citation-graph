/* One saved board per Desk. The view owns gestures and undo history.
 * CGCanvasState translates the durable cards and links for Zotero. */
(function () {
	"use strict";

	const paperType = "application/x-citation-graph-paper";
	const svg = "http://www.w3.org/2000/svg";
	const cardWidth = 212;
	const previewLimit = 64;
	const sizes = { note: 148, paper: 146, page: 304, image: 204 };

	// Join the facing sides of two rectangles. Short vertical links should
	// leave from the bottom edge, even if the cards are slightly misaligned.
	function connector(a, b, arrow) {
		const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
		const bx = b.x + b.w / 2, by = b.y + b.h / 2;
		if (Math.abs(bx - ax) * (a.h + b.h) > Math.abs(by - ay) * (a.w + b.w)) {
			const sign = Math.sign(bx - ax), x0 = ax + sign * a.w / 2, x1 = bx - sign * (b.w / 2 + 3);
			const mid = (x0 + x1) / 2;
			if (arrow?.label) {
				const x = mid + sign * 1.5, y = (ay + by) / 2;
				if ((x1 - x0) * sign < arrow.width + 16 || !captionFits(arrow, x, y)) {
					return aroundCards(arrow, ax, bx);
				}
				placeCaption(arrow.label, x, y + 4);
			}
			return "M" + x0 + " " + ay + " C" + mid + " " + ay + " " + mid + " " + by + " " + x1 + " " + by;
		}
		const sign = Math.sign(by - ay), y0 = ay + sign * a.h / 2, y1 = by - sign * (b.h / 2 + 3);
		const mid = (y0 + y1) / 2;
		if (arrow?.label) {
			if ((y1 - y0) * sign < 32) return besideCards(arrow, ay, by);
			placeCaption(arrow.label, (ax + bx) / 2, mid + sign * 1.5 + 4);
		}
		return "M" + ax + " " + y0 + " C" + ax + " " + mid + " " + bx + " " + mid + " " + bx + " " + y1;
	}

	// A restored Desk can have a third card or a collection frame over the
	// label. Check the visible cards in board coordinates, without a DOM read.
	function captionFits(arrow, x, y, vertical = false) {
		const halfLength = arrow.width / 2 + 4;
		const dx = vertical ? 12 : halfLength, dy = vertical ? halfLength : 12;
		return !arrow.obstacles.some(card => x - dx < card.x + card.w && x + dx > card.x
			&& y - dy < card.y + card.h && y + dy > card.y);
	}

	function placeCaption(label, x, y, vertical = false) {
		label.setAttribute("x", x);
		label.setAttribute("y", y);
		label.setAttribute("transform", vertical ? `rotate(-90 ${x} ${y})` : "");
	}

	// On saved boards the gap can be narrower than the caption. Route the
	// arrow outside the two cards without touching either saved position.
	function aroundCards(arrow, x0, x1) {
		const { from, to, label } = arrow;
		// Leave from the exposed end of the source card when the two are offset.
		const below = from.y + from.h > to.y + to.h;
		const y0 = below ? from.y + from.h : from.y;
		const y1 = below ? to.y + to.h : to.y;
		const turn = below ? Math.max(y0, y1) + 26 : Math.min(y0, y1) - 26;
		const corner = below ? turn - 12 : turn + 12;
		const bend = Math.sign(x1 - x0) * 12;
		const x = (x0 + x1) / 2, y = turn + (below ? 17 : -5);
		const start = from.y + from.h / 2, end = to.y + to.h / 2;
		if (Math.abs(end - start) >= 24 && !captionFits(arrow, x, y - 4)
			&& captionFits(arrow, sideTurn(arrow) + 12, (start + end) / 2, true)) {
			return besideCards(arrow, start, end);
		}
		placeCaption(label, x, y);
		return `M${x0} ${y0} V${corner} Q${x0} ${turn} ${x0 + bend} ${turn}
			H${x1 - bend} Q${x1} ${turn} ${x1} ${corner} V${y1 + (below ? 3 : -3)}`;
	}

	function sideTurn({ from, to }) {
		return Math.max(from.x + from.w, to.x + to.w) + 26;
	}

	function besideCards(arrow, y0, y1) {
		const { from, to, label } = arrow;
		const right = sideTurn(arrow);
		const bend = Math.sign(y1 - y0) * 12;
		placeCaption(label, right + 16, (y0 + y1) / 2, true);
		return `M${from.x + from.w} ${y0} H${right - 12} Q${right} ${y0} ${right} ${y0 + bend}
			V${y1 - bend} Q${right} ${y1} ${right - 12} ${y1} H${to.x + to.w + 3}`;
	}

	class DeskCanvas {
		constructor(desk) {
			this.desk = desk;
			this.app = desk.app;
			this.state = new window.CGCanvasState(this.app);
			this.cards = [];
			this.links = [];
			this.arrows = [];
			this.history = [];
			this.future = [];
			this.notes = new window.CGCanvasNotes(this);
			this.pdfViews = new WeakMap();
			this.nextID = 1;
			this.active = false;
		}

		open() {
			if (this.active) return;
			// A removed card may still be in the undo stack across view
			// switches. Do not assign its ID to a newly added card.
			const nextID = this.nextID;
			Object.assign(this, this.state.restore());
			this.nextID = Math.max(this.nextID, nextID);
			this.active = true;
			// Only unmounting invalidates every pending PDF. Within one mount,
			// changing a source replaces just that card and detaches its old page.
			this.revision = this.desk.generation();
			this.dataRevision = this.revision;
			document.documentElement.classList.add("canvas-open");
			this.app.drawPaperList();
			this.createRoot();
			this.bindViewport();
			this.bindTools();
			this.render();
			if (!this.camera && this.cards.length) this.fit(false);
			if (!this.app.settings?.embedded) this.root.focus({ preventScroll: true });
		}

		createRoot() {
			const root = this.root = document.createElement("section");
			root.className = "scratch";
			root.tabIndex = 0;
			root.setAttribute("aria-label", "Canvas");
			root.innerHTML = [
				'<div class="world"><svg class="links"><defs><marker id="scratch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z"/></marker></defs><g></g></svg><div class="pieces"></div></div>',
				'<div class="scratch-hint"><strong>Add a paper to this canvas</strong>In your library, right-click papers and choose Add to Canvas.<br>Pin pages, add notes and connect cards with their round handles.</div>',
				'<div class="scratch-tools" role="toolbar" aria-label="Canvas tools">',
				'<button class="tb text" data-tool="paper">Add Paper</button>',
				'<span class="scratch-pin"><button class="tb text" data-tool="page">Pin Page</button>',
				'<input type="number" step="1" min="1" required aria-label="PDF page number" title="PDF page number"></span>',
				'<button class="tb text" data-tool="image">Image…</button>',
				'<input type="file" accept="image/png,image/jpeg" hidden>',
				'<button class="tb text" data-tool="note">Note</button>',
				'<button class="tb text" data-tool="remove">Remove</button>',
				'<button class="tb text" data-tool="undo">Undo</button>',
				'<button class="tb text" data-tool="redo">Redo</button>',
				'</div><div class="scratch-feedback" role="status"></div>'
			].join("");
			this.labelTools(root);
			this.desk.stage.append(root);
			this.world = root.querySelector(".world");
			this.lines = root.querySelector("g");
			this.pieces = root.querySelector(".pieces");
		}

		labelTools(root) {
			const compact = this.app.settings?.embedded;
			if (compact) root.querySelector(".scratch-hint").textContent = "Drag a paper here from Zotero, or select one and choose Add Paper.";
			const icons = { page: "pin", image: "image", note: "note", remove: "trash", undo: "undo", redo: "undo" };
			for (const button of root.querySelectorAll("[data-tool]")) {
				const name = icons[button.dataset.tool];
				button.title = button.textContent;
				if (!compact || !name) continue;
				button.setAttribute("aria-label", button.title);
				button.innerHTML = window.CGPageTools.icon(name, "i16") + "<span>" + button.title + "</span>";
			}
		}

		bindViewport() {
			const root = this.root;
			// Moving the camera saves nothing: that would copy and write the whole
			// board after each pan. The next edit, leaving the view and closing
			// the tab record where it stands.
			this.viewport = new window.CGViewport(root, t => {
				this.world.style.transform = "translate(" + t.x + "px," + t.y + "px) scale(" + t.k + ")";
				this.app.setZoom(t.k);
				this.notes.place();
				this.refineSoon();
			}, { isBackground: e => e.target === root, min: 0.1, max: 4 });
			if (this.camera) {
				this.viewport.min = Math.min(this.viewport.min, this.camera.k);
				this.viewport.set(this.camera);
				this.viewport.moved = true;
			}
			else this.viewport.set({ x: 0, y: 0, k: 1 });
		}

		bindTools() {
			const root = this.root;
			const page = root.querySelector(".scratch-pin input");
			page.onkeydown = e => {
				if (e.key === "Enter") this.pinPage();
			};
			const input = root.querySelector('input[type="file"]');
			input.onchange = () => {
				if (input.files.length) this.addImage(input.files[0]);
				input.value = "";
			};
			root.onpointerdown = e => {
				if (e.target === root) this.pick(null);
			};
			root.onclick = event => {
				if (event.target === root && !this.viewport.panned && this.cards.length > previewLimit) {
					const point = this.point(event);
					const hit = this.cards.findLast(card => card.kind !== "frame" && card.x <= point.x && card.y <= point.y &&
						point.x <= card.x + card.w && point.y <= card.y + card.h);
					if (hit) {
						this.selectCard(hit);
						this.viewport.centre(hit.x + hit.w / 2, hit.y + hit.h / 2, { minZoom: .75 });
					}
				}
				switch (event.target.dataset.tool || event.target.closest?.("[data-tool]")?.dataset.tool) {
					case "note": this.addNote(); break;
					case "image": input.click(); break;
					case "paper":
						if (this.app.settings?.embedded) this.app.addLibrarySelection();
						else this.addPaper(this.selectedPaper());
						break;
					case "page": this.pinPage(); break;
					case "undo": this.undo(); break;
					case "redo": this.undo(true); break;
					case "remove": this.remove(); break;
				}
			};
			root.ondragover = event => event.preventDefault();
			root.ondrop = event => {
				event.preventDefault();
				const at = this.point(event);
				const file = event.dataTransfer.files[0];
				if (file) this.addImage(file, at);
				else {
					const paper = this.app.byID.get(event.dataTransfer.getData(paperType));
					if (paper) this.app.select([paper.id]);
					this.addPaper(paper, false, at);
				}
			};
			root.onpaste = event => {
				if (event.clipboardData?.files.length) {
					event.preventDefault();
					this.addImage(event.clipboardData.files[0]);
				}
			};
		}

		// The sidebar recycles its rows when scrolling. Attach the drag
		// payload only while the board is open and the row is mounted.
		enableDrag(button) {
			button.draggable = true;
			button.ondragstart = event => event.dataTransfer.setData(paperType, button.dataset.item);
		}

		saveSoon() {
			clearTimeout(this.pendingSave);
			this.pendingSave = setTimeout(() => this.save(), 100);
		}

		save({ cardsChanged = false } = {}) {
			// A host flush may call remember() while it is taking this snapshot.
			if (!this.active || this.saving) return;
			clearTimeout(this.pendingSave);
			this.saving = true;
			try {
				this.state.save(this);
			}
			finally {
				this.saving = false;
			}
			// Go To and the status bar read linked notes from the saved copy.
			if (cardsChanged) this.app.renderStatus?.();
		}

		close() {
			if (!this.active) return;
			this.desk.cancelDrag?.();
			this.notes.finish();
			this.save();
			clearTimeout(this.sharpen);
			this.active = false;
			this.viewport.destroy();
			this.root.remove();
			this.outlines = null;
			this.arrows = [];
			this.viewport = this.root = this.world = this.lines = this.pieces = null;
			document.documentElement.classList.remove("canvas-open");
		}

		point(event) {
			const r = this.root.getBoundingClientRect();
			return this.viewport.toWorld(event ? event.clientX - r.left : r.width / 2, event ? event.clientY - r.top : r.height / 2);
		}

		selectedPaper() {
			if (this.app.selected.size === 1) return this.app.byID.get([...this.app.selected][0]);
		}

		// Prefer the active pin to the first copy of a paper on the board.
		paperCard(id) {
			const paper = this.app.byID.get(id);
			if (!paper) return;
			const matches = card => card.key === paper.key;
			return this.cards.find(card => card.id === this.selection && matches(card)) || this.cards.find(matches);
		}

		selectPaper(id) {
			const card = id && this.paperCard(id);
			if (card && this.selection !== card.id) this.pick(card.id);
			else if (!card && this.app.settings?.embedded && this.selection) {
				// Clearing the list selection should leave notes and images alone.
				const active = this.cards.find(item => item.id === this.selection);
				if (active?.key) this.pick(null);
			}
		}

		findPaper(id) {
			const card = this.paperCard(id);
			this.pick(card?.id);
			if (card) this.viewport.centre(card.x + card.w / 2, card.y + card.h / 2, { minZoom: .6 });
		}

		anchor(id) {
			const card = this.paperCard(id);
			if (!card) return null;
			const rect = this.pieces.querySelector('[data-piece="' + card.id + '"]')?.getBoundingClientRect();
			if (!rect) return null;
			return { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, 60) };
		}

		paperMenu(paper) {
			if (!paper) return [];
			return [
				{ separator: true },
				{ id: "desk:canvas-paper", label: "Add Paper to Canvas" },
				{ id: "desk:canvas-page", label: "Pin This Page to Canvas", disabled: !paper.pdf }
			];
		}

		command(action) {
			if (action === "canvas-paper") this.addPaper(this.selectedPaper());
			else if (action === "canvas-page") this.addPaper(this.selectedPaper(), true);
			else if (action === "undo") this.undo();
		}

		// Public page indices are zero-based. Canvas cards store the number
		// shown in their control, starting at page one.
		pageOf(paper) {
			const view = this.pdfView();
			if (view?.card.key === paper.key && view.card.attachment === paper.pdf?.key) return view.card.page - 1;
			return null;
		}

		pdfView(id = this.selection) {
			return this.pdfViews.get(this.pieces.querySelector('[data-piece="' + id + '"]'));
		}

		refineSoon() {
			clearTimeout(this.sharpen);
			this.sharpen = setTimeout(() => {
				if (!this.active) return;
				if (this.cards.length > previewLimit || this.outlines) this.updateVisibleCards();
				for (const el of this.pieces.querySelectorAll(".scratch-pdf")) this.pdfViews.get(el)?.refine();
			}, 180);
		}

		updateTools() {
			const paper = this.selectedPaper();
			// Beside Zotero's list the button takes what is selected there, which the page cannot see.
			this.root.querySelector('[data-tool="paper"]').disabled = !this.app.settings?.embedded && !paper;
			const pin = this.root.querySelector('[data-tool="page"]');
			const page = this.root.querySelector(".scratch-pin input");
			pin.disabled = page.disabled = !paper?.pdf;
			const view = this.pdfView();
			const active = view && view.card.key === paper?.key ? view : null;
			const number = active?.card.page || (paper?.pdf ? this.desk.pageOf(paper.id) + 1 : "");
			const source = [paper?.key, active?.card.id, number].join(":");
			if (page.dataset.source !== source) {
				page.dataset.source = source;
				page.value = number;
			}
			page.max = paper?.pdf ? active?.count || 99999 : 1;
			this.root.querySelector('[data-tool="remove"]').disabled = !this.selection;
			this.root.querySelector('[data-tool="undo"]').disabled = !this.history.length;
			this.root.querySelector('[data-tool="redo"]').disabled = !this.future.length;
			this.root.querySelector(".scratch-hint").hidden = !!this.cards.length;
		}

		message(text) {
			const feedback = this.root.querySelector(".scratch-feedback");
			feedback.title = feedback.textContent = text;
		}

		pick(id) {
			this.notes.finish();
			if (this.selection !== id) this.refineSoon();
			this.keyboardSource = null;
			this.selection = id;
			for (const el of this.root.querySelectorAll("[data-piece]")) {
				const selected = Number(el.dataset.piece) === id;
				el.classList.toggle("picked", selected);
				el.classList.toggle("selected", selected);
				if (el.dataset.connection) el.setAttribute("aria-pressed", selected);
			}
			this.message("");
			this.updateTools();
		}

		snapshot() {
			// Images, formatting ranges and arrows are immutable. Reuse them
			// across edits without retaining DOM nodes, PDF pages or render jobs.
			return { cards: this.cards.map(c => ({ ...c })), links: this.links.slice() };
		}

		checkpoint() {
			this.history.push(this.snapshot());
			if (this.history.length > 20) this.history.shift();
			this.future.length = 0;
			this.root.querySelector('[data-tool="undo"]').disabled = false;
			this.root.querySelector('[data-tool="redo"]').disabled = true;
		}

		undo(redo = false) {
			this.desk.cancelDrag?.();
			this.notes.finish();
			const prior = (redo ? this.future : this.history).pop();
			if (!prior) return;
			(redo ? this.history : this.future).push(this.snapshot());
			// Reading a paper is independent of undoing a layout edit.
			const pages = new Map(this.cards.filter(c => c.kind === "paper").map(c => [c.id, c.page]));
			for (const card of prior.cards) {
				if (pages.has(card.id)) card.page = pages.get(card.id);
			}
			// Every card is drawn again from the earlier state. A page that is
			// already decoded moves to the new element of its card.
			const decoded = this.mountedPages();
			this.cards = prior.cards;
			this.links = prior.links;
			this.desk.zoteroNotes.clear();
			this.selection = null;
			this.render();
			for (const [id, view] of this.mountedPages()) view.adopt(decoded.get(id));
			this.save({ cardsChanged: true });
		}

		// The page view of each mounted PDF card, by card ID.
		mountedPages() {
			const views = new Map();
			for (const el of this.pieces.children) {
				const view = this.pdfViews.get(el);
				if (view) views.set(view.card.id, view);
			}
			return views;
		}

		remove() {
			if (!this.selection) return;
			this.notes.finish();
			this.desk.cancelDrag?.();
			this.checkpoint();
			const keep = c => c.id !== this.selection;
			this.cards = this.cards.filter(keep);
			this.desk.zoteroNotes.delete(this.selection);
			if (this.outlines || this.cards.length > previewLimit) this.refineSoon();
			this.links = this.links.filter(link => keep(link) && link.from !== this.selection && link.to !== this.selection);
			this.pieces.querySelector('[data-piece="' + this.selection + '"]')?.remove();
			this.drawLinks();
			this.pick(null);
			this.save({ cardsChanged: true });
		}

		add(kind, fields, at) {
			this.notes.finish();
			if (this.cards.length >= 500) {
				this.message("Remove cards to bring this canvas below 500 before adding another.");
				return;
			}
			const card = this.makeCard(kind, fields, at);
			this.checkpoint();
			this.cards.push(card);
			this.save({ cardsChanged: true });
			const el = this.renderCard(card);
			this.pick(card.id);
			this.root.focus({ preventScroll: true });
			if (!at && !this.viewport.shows({ x0: card.x, y0: card.y, x1: card.x + card.w, y1: card.y + card.h }, 72)) this.fit(false);
			return el;
		}

		makeCard(kind, fields, at) {
			const centre = at || this.point();
			const card = { kind, id: this.nextID++, w: cardWidth, h: sizes[kind], ...fields };
			card.x = Math.round(centre.x - card.w / 2);
			card.y = Math.round(centre.y - card.h / 2);
			if (!at) {
				const free = (x, y) => !this.cards.some(c => c.x < x + card.w + 20 && x < c.x + c.w + 20 &&
					c.y < y + card.h + 20 && y < c.y + c.h + 20);
				// Search adjacent positions first, then extend the board.
				const offsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
				const next = offsets.map(([x, y]) => ({ x: card.x + (card.w + 48) * x, y: card.y + (card.h + 40) * y })).find(p => free(p.x, p.y));
				if (next) Object.assign(card, next);
				else card.x = Math.max(...this.cards.map(c => c.x + c.w)) + 48;
			}
			return card;
		}

		pinPage() {
			const page = this.root.querySelector(".scratch-pin input");
			const paper = this.selectedPaper();
			if (!paper?.pdf) return;
			if (!page.checkValidity()) {
				this.message("Choose a whole page number between 1 and " + page.max + ".");
				return;
			}
			this.addPin(paper, page.valueAsNumber);
		}

		addPin(paper, page) {
			this.add("page", { key: paper.key, attachment: paper.pdf.key, page });
		}

		addPaper(paper, pin = false, at) {
			if (!paper || (pin && !paper.pdf)) return;
			this.add(pin ? "page" : "paper", this.paperFields(paper, pin), at);
		}

		paperFields(paper, pin) {
			const fields = { key: paper.key };
			if (paper.pdf) {
				fields.attachment = paper.pdf.key;
				const sourcePage = pin ? this.pageOf(paper) : null;
				fields.page = pin ? (sourcePage ?? this.desk.pageOf(paper.id)) + 1 : 1;
				if (!pin) Object.assign(fields, { w: 276, h: 414 });
			}
			return fields;
		}

		// Treat a native multi-row drag as one edit. Reject oversized drops
		// before changing the board so one Undo always restores the prior Desk.
		addLibraryPapers(ids, at) {
			const papers = [...new Set(ids)].map(id => this.app.byID.get(String(id))).filter(Boolean);
			if (!papers.length) return;
			if (papers.length === 1) {
				this.addPaper(papers[0], false, at);
				// The first PDF can be taller than a stacked Desk.
				if (at && this.cards.length === 1) this.fit(false);
				return;
			}
			if (this.cards.length + papers.length > 500) {
				this.message("Choose fewer papers. A canvas holds up to 500 cards.");
				return;
			}
			this.notes.finish();
			this.checkpoint();
			const columns = Math.ceil(Math.sqrt(papers.length));
			const start = at || this.point();
			if (!at && this.cards.length) start.x = Math.max(...this.cards.map(card => card.x + card.w)) + 180;
			const fields = papers.map(paper => this.paperFields(paper, false));
			const width = Math.max(...fields.map(card => card.w || cardWidth)) + 48;
			const height = Math.max(...fields.map(card => card.h || sizes.paper)) + 40;
			for (const [index, paper] of fields.entries()) {
				const x = start.x + (index % columns) * width;
				const y = start.y + Math.floor(index / columns) * height;
				this.cards.push(this.makeCard("paper", paper, { x, y }));
			}
			this.pick(null);
			this.fit(false);
			this.updateVisibleCards();
			this.save({ cardsChanged: true });
		}

		addNote(paper) {
			const paperKeys = paper?.key ? [paper.key] : [];
			const el = this.add("note", { text: "", paperKeys });
			if (el) this.notes.edit(el, this.cards.at(-1));
		}

		goToNote(id) {
			const note = this.cards.find(card => card.kind === "note" &&
				(String(card.id) === String(id) || card.legacyNoteID === String(id)));
			if (!note) return false;
			this.pick(note.id);
			this.viewport.centre(note.x + note.w / 2, note.y + note.h / 2, { minZoom: .75 });
			return true;
		}

		pinZoteroNote(paper, source, { record = true } = {}) {
			const matches = card => card.kind === "note" && card.zoteroKey === source.key && card.paperKeys?.[0] === paper.key;
			let note = this.cards.find(matches);
			if (!note) {
				if (!this.add("note", { zoteroKey: source.key, paperKeys: [paper.key], colour: "sky" })) return;
				note = this.cards.at(-1);
			}
			if (record) this.app.navigation.remember({ note: String(note.id) });
			this.goToNote(note.id);
			this.app.navigation.update();
		}

		async addImage(file, at) {
			const root = this.root;
			if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 6 * 1024 * 1024) {
				this.message("Choose a PNG or JPEG up to 6 MB.");
				return;
			}
			try {
				// Decode as a bitmap, never as markup. Keep one bounded raster
				// on the Desk, without local paths, EXIF or an attachment import.
				const bitmap = await createImageBitmap(file);
				try {
					if (root !== this.root) return;
					const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
					const image = document.createElement("canvas");
					image.width = Math.max(1, Math.round(scale * bitmap.width));
					image.height = Math.max(1, Math.round(scale * bitmap.height));
					image.getContext("2d").drawImage(bitmap, 0, 0, image.width, image.height);
					const src = image.toDataURL("image/webp", 0.9);
					if (!this.state.canAddImage(this.cards, src)) {
						this.message("Images on this canvas can use up to 4 MB in total.");
						return;
					}
					this.add("image", { title: file.name || "Image", src }, at);
				}
				finally {
					bitmap.close();
				}
			}
			catch {
				if (root === this.root) this.message("Could not read the image.");
			}
		}

		render() {
			this.notes.finish();
			this.pieces.replaceChildren();
			this.updateVisibleCards();
			this.pick(this.selection);
		}

		// Old Desks can contain every paper in a large collection. Only mount
		// interactive previews near the viewport. Other cards share one path
		// so they stay visible while the user zooms without opening more PDFs.
		visibleCards() {
			if (this.cards.length <= previewLimit) return new Set(this.cards);
			const { width, height } = this.root.getBoundingClientRect();
			const { x, y, k } = this.viewport.t;
			const centre = this.viewport.toWorld(width / 2, height / 2);
			const distance = card => Math.hypot(card.x + card.w / 2 - centre.x, card.y + card.h / 2 - centre.y);
			const nearby = this.cards.filter(card => (card.x + card.w) * k + x > 0 && (card.y + card.h) * k + y > 0 &&
				card.x * k + x < width && card.y * k + y < height);
			if (nearby.length > previewLimit) nearby.sort((a, b) => distance(a) - distance(b));
			const visible = new Set(nearby.slice(0, previewLimit));
			for (const card of this.cards) {
				if (this.selection === card.id || this.notes.current?.card === card) visible.add(card);
			}
			return visible;
		}

		updateVisibleCards() {
			const visible = this.visibleCards();
			const mounted = new Map([...this.pieces.children].map(el => [Number(el.dataset.piece), el]));
			const outlines = [];
			for (const card of this.cards) {
				const el = mounted.get(card.id);
				if (visible.has(card)) {
					if (!el) this.renderCard(card);
				}
				else {
					el?.remove();
					outlines.push("M" + card.x + " " + card.y + "h" + card.w + "v" + card.h + "h-" + card.w + "Z");
				}
			}
			this.outlines?.remove();
			this.outlines = null;
			if (outlines.length) {
				const path = this.outlines = document.createElementNS(svg, "path");
				path.classList.add("scratch-outlines");
				path.setAttribute("d", outlines.join(""));
				this.lines.before(path);
			}
			this.drawLinks();
		}

		refreshPapers(revision) {
			if (revision === this.dataRevision) return;
			this.dataRevision = revision;
			const mounted = new Map([...this.pieces.children].map(element => [Number(element.dataset.piece), element]));
			for (const card of this.cards) {
				const element = mounted.get(card.id);
				if (!element) continue;
				if (card.zoteroKey) {
					// Detach the old preview so late note reads cannot win a race.
					element.remove();
					this.renderCard(card);
				}
				else if (card.kind === "note" && card.paperKeys?.length) {
					// Replace only the shortcuts. The editable text, caret and
					// format toolbar stay attached to their original DOM nodes.
					element.querySelector(".scratch-sources")?.remove();
					this.notes.paperButtons(element, card);
				}
				else if (card.key) this.refreshPaper(element, card);
			}
		}

		refreshPaper(element, card) {
			const paper = this.app.byKey.get(card.key);
			const pdf = this.pdfViews.get(element);
			const available = paper && (card.kind !== "page" || card.attachment === paper.pdf?.key);
			if (!available && !element.dataset.item) return;

			// In-place metadata updates can mutate the paper referenced by
			// the PDF view. Compare the saved attachment key instead.
			if (!available || element.dataset.item !== paper.id || (pdf?.card.attachment ?? null) !== (paper.pdf?.key ?? null)) {
				element.remove();
				this.renderCard(card);
				return;
			}
			this.paperHeading(element, card, paper);
			if (pdf) {
				pdf.paper = paper;
				pdf.refreshSource();
				const canvas = pdf.body.querySelector("canvas");
				if (canvas) canvas.setAttribute("aria-label", paper.label + ", page " + card.page + " of " + pdf.count);
			}
			else this.paperText(element, card, paper);
		}

		paperText(element, card, paper) {
			const title = element.querySelector(".scratch-body");
			const footer = element.querySelector("footer");
			title.title = title.textContent = paper.title;
			footer.title = footer.textContent = paper.venue || paper.authors.join(", ");
			this.fitTitle(title, card.h);
		}

		// Two 34 px rows and the border leave room for whole 18 px lines.
		// Use board units here, so zooming never changes the line breaks.
		fitTitle(title, height) {
			const lineHeight = 18;
			const lines = Math.max(1, Math.floor((height - 70) / lineHeight));
			title.style.webkitLineClamp = String(lines);
			title.style.maxHeight = lines * lineHeight + "px";
		}

		paperHeading(element, card, paper) {
			element.dataset.item = paper.id;
			element.title = paper.title;
			const heading = element.firstElementChild;
			const caption = paper.label + (card.kind === "page" ? " · p. " + card.page : "");
			heading.title = caption + "\n" + paper.title;
			if (heading.textContent === caption && heading.dataset.itemType === paper.type) return;
			heading.dataset.itemType = paper.type;
			heading.innerHTML = this.app.typeIcon(paper);
			heading.append(caption);
		}

		renderCard(card) {
			const el = document.createElement("article");
			el.dataset.piece = card.id;
			el.className = "scratch-card scratch-" + card.kind;
			el.classList.toggle("picked", this.selection === card.id);
			el.classList.toggle("selected", this.selection === card.id);
			el.style.width = card.w + "px";
			el.style.height = card.h + "px";
			el.style.transform = "translate(" + card.x + "px," + card.y + "px)";
			el.innerHTML = '<header></header><button class="port" title="Drag to connect" aria-label="Connect to another card"></button>';
			const grip = document.createElement("button");
			grip.className = "scratch-resize";
			grip.setAttribute("aria-label", "Resize card with the arrow keys");
			grip.title = "Drag to resize. Use the arrow keys for smaller adjustments.";
			el.append(grip);
			this.pieces.append(el);
			this.resizeHandle(grip, el, card);
			this.renderContent(el, card);
			el.onpointerdown = event => this.moveCard(event, el, card);
			this.bindPort(el.querySelector(".port"), card);
			return el;
		}

		renderContent(el, card) {
			const heading = el.firstElementChild;
			const paper = this.app.byKey.get(card.key);
			if (card.kind === "note") {
				this.notes.render(el, card);
			}
			else if (card.kind === "frame" || card.kind === "label") {
				heading.title = heading.textContent = card.title;
				if (card.colour) el.style.setProperty("--frame-colour", "var(" + card.colour + ")");
			}
			else if (card.kind === "image") {
				heading.title = heading.textContent = card.title;
				const image = document.createElement("img");
				image.src = card.src;
				image.alt = card.title;
				image.draggable = false;
				el.append(image);
			}
			else if (card.kind === "page" && card.attachment !== paper?.pdf?.key) {
				heading.title = heading.textContent = "PDF unavailable · p. " + card.page;
			}
			else if (paper) {
				this.paperHeading(el, card, paper);
				el.oncontextmenu = event => {
					this.pick(card.id);
					this.app.paperMenu(event, paper.id);
				};
				el.ondblclick = event => {
					if (event.target.closest("button,input")) return;
					const view = this.pdfViews.get(el);
					if (view) view.open();
					else if (this.app.settings?.embedded) this.app.command("open", paper.id);
					else this.app.host.showInLibrary(paper.id).catch(error => {
						if (el.isConnected) this.message(error.message);
					});
				};
				const body = document.createElement("div");
				body.className = "scratch-body";
				el.append(body);
				if (paper.pdf) this.pdfViews.set(el, new window.CGCanvasPDF(this, card, el, paper));
				else {
					body.classList.add("scratch-title");
					el.append(document.createElement("footer"));
					this.paperText(el, card, paper);
				}
			}
			else heading.title = heading.textContent = "Paper unavailable";
		}

		// A distant outline and a mounted card select the same paper in
		// Zotero's item pane and in the reader next to the Desk.
		selectCard(card) {
			this.pick(card.id);
			this.root.focus({ preventScroll: true });
			this.viewport.stop();
			const source = this.app.byKey.get(card.key);
			if (source) this.app.select([source.id]);
		}

		moveCard(e, el, card) {
			if (e.button !== 0 || e.target.closest("input,button,[contenteditable=true]")) return;
			this.selectCard(card);
			const start = this.point(e);
			const x = card.x, y = card.y;
			let moving = false;
			this.desk.trackDrag(e.pointerId, ev => {
				const p = this.point(ev);
				if (!moving) {
					if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
					this.checkpoint();
					moving = true;
					el.classList.add("moving");
				}
				card.x = Math.round(x + p.x - start.x);
				card.y = Math.round(y + p.y - start.y);
				el.style.transform = "translate(" + card.x + "px," + card.y + "px)";
				this.followCard(card);
			}, () => {
				el.classList.remove("moving");
				if (moving) this.save();
			});
		}

		bindPort(port, card) {
			port.onpointerdown = e => this.startLink(e, card);
			port.onclick = e => {
				// Enter or Space on two handles is the keyboard equivalent of dragging.
				if (e.detail !== 0) return;
				if (this.keyboardSource) {
					const from = this.keyboardSource;
					this.pick(null);
					this.connect(from, card.id);
				}
				else {
					this.pick(card.id);
					this.keyboardSource = card.id;
					this.message("Choose another card’s handle and press Enter to connect. Escape cancels.");
				}
			};
		}

		resizeHandle(grip, el, card) {
			const resize = (width, height) => {
				card.w = Math.round(Math.max(el.classList.contains("scratch-pdf") ? 208 : 152, Math.min(1400, width)));
				card.h = Math.round(Math.max(el.classList.contains("scratch-pdf") ? 188 : 110, Math.min(1800, height)));
				el.style.width = card.w + "px";
				el.style.height = card.h + "px";
				const title = el.querySelector(".scratch-title");
				if (title) this.fitTitle(title, card.h);
				this.followCard(card);
			};
			grip.onpointerdown = e => {
				if (e.button !== 0) return;
				e.preventDefault();
				this.pick(card.id);
				this.root.focus({ preventScroll: true });
				this.viewport.stop();
				const start = this.point(e);
				const { w, h } = card;
				let moved = false;
				this.desk.trackDrag(e.pointerId, ev => {
					const p = this.point(ev);
					if (!moved) {
						if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
						this.checkpoint();
						moved = true;
					}
					resize(w + p.x - start.x, h + p.y - start.y);
				}, () => {
					if (moved) this.save();
					this.refineSoon();
				});
			};
			grip.onkeydown = e => {
				const direction = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
				if (!direction) return;
				e.preventDefault();
				e.stopPropagation();
				this.pick(card.id);
				if (!e.repeat) this.checkpoint();
				const step = e.shiftKey ? 40 : 8;
				resize(card.w + direction[0] * step, card.h + direction[1] * step);
				this.save();
				this.refineSoon();
			};
		}

		addCaption(arrow, text) {
			const { line } = arrow;
			const label = arrow.label = document.createElementNS(svg, "text");
			label.textContent = text;
			const title = document.createElementNS(svg, "title");
			title.textContent = text;
			label.append(title);
			label.setAttribute("aria-hidden", "true");
			label.onpointerdown = line.onpointerdown;
			this.lines.append(label);
		}

		connectionEndpoint(card) {
			const paper = card.key && this.app.byKey.get(card.key);
			const name = paper?.label || card.title || (card.kind || "card") + " " + card.id;
			return card.kind === "page" ? name + ", page " + card.page : name;
		}

		// The line is the single keyboard stop, even without a visible caption.
		bindConnection(arrow, edge) {
			const { line } = arrow;
			const id = edge.id;
			const name = edge.label ? "Select connection: " + edge.label
				: "Select connection from " + this.connectionEndpoint(arrow.from) + " to " + this.connectionEndpoint(arrow.to);
			const title = document.createElementNS(svg, "title");
			title.textContent = edge.label || name;
			line.append(title);
			line.dataset.connection = "true";
			line.setAttribute("tabindex", "0");
			line.setAttribute("role", "button");
			line.setAttribute("aria-label", name);
			line.setAttribute("aria-pressed", this.selection === id);
			line.onkeydown = event => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				event.stopPropagation();
				this.pick(id);
			};
		}

		drawLinks() {
			const cards = new Map(this.cards.map(c => [c.id, c]));
			this.lines.replaceChildren();
			this.arrows = [];
			const visible = new Set([...this.pieces.children].map(el => Number(el.dataset.piece)));
			const obstacles = Array.from(visible, id => cards.get(id)).filter(Boolean);
			for (const edge of this.links) {
				if (!visible.has(edge.from) && !visible.has(edge.to)) continue;
				const arrow = { from: cards.get(edge.from), to: cards.get(edge.to), obstacles };
				if (!arrow.from || !arrow.to) continue;
				const line = arrow.line = document.createElementNS(svg, "path");
				line.setAttribute("marker-end", "url(#scratch-arrow)");
				line.dataset.piece = edge.id;
				line.classList.toggle("picked", this.selection === edge.id);
				line.onpointerdown = e => {
					e.stopPropagation();
					this.pick(edge.id);
					this.root.focus({ preventScroll: true });
				};
				this.lines.append(line);
				this.bindConnection(arrow, edge);
				if (edge.label) this.addCaption(arrow, edge.label);
				this.arrows.push(arrow);
			}
			// Batch SVG reads and reuse them throughout a drag or resize.
			for (const arrow of this.arrows) {
				if (arrow.label) arrow.width = arrow.label.getComputedTextLength();
			}
			for (const arrow of this.arrows) this.placeArrow(arrow);
			// A delayed preview refresh can replace the link layer during a drag.
			if (this.linkPreview) this.lines.append(this.linkPreview);
		}

		placeArrow(arrow) {
			arrow.line.setAttribute("d", connector(arrow.from, arrow.to, arrow));
		}

		// A drag or resize changes one card on every pointer event. Move its
		// arrows where they are, without building the whole layer again.
		followCard(card) {
			for (const arrow of this.arrows) {
				if (arrow.from === card || arrow.to === card) this.placeArrow(arrow);
			}
		}

		startLink(e, card) {
			if (e.button !== 0) return;
			e.preventDefault();
			this.pick(card.id);
			this.root.focus({ preventScroll: true });
			const ghost = this.linkPreview = document.createElementNS(svg, "path");
			ghost.setAttribute("marker-end", "url(#scratch-arrow)");
			ghost.classList.add("preview");
			this.lines.append(ghost);
			const hit = ev => document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".scratch-card");
			let target;
			this.desk.trackDrag(e.pointerId, ev => {
				const point = this.point(ev);
				ghost.setAttribute("d", connector(card, { ...point, w: 0, h: 0 }));
				target?.classList.remove("target");
				target = hit(ev);
				if (target && Number(target.dataset.piece) !== card.id) target.classList.add("target");
			}, ev => {
				target?.classList.remove("target");
				ghost.remove();
				if (this.linkPreview === ghost) this.linkPreview = null;
				if (!ev) return;
				this.connect(card.id, Number(hit(ev)?.dataset.piece));
			});
		}

		connect(from, to) {
			if (!this.cards.some(c => c.id === from) || !this.cards.some(c => c.id === to)) return;
			if (to === from || this.links.some(l => l.from === from && l.to === to)) return;
			if (this.links.length >= 30000) {
				this.message("This canvas has reached its limit of 30,000 connections.");
				return;
			}
			this.checkpoint();
			const id = this.nextID++;
			this.links.push({ id, from, to });
			this.save();
			this.drawLinks();
			this.pick(id);
		}

		resized() {
			this.notes.place();
			if (!this.viewport.moved) this.fit(false);
			else this.refineSoon();
		}

		fit(animate) {
			if (!this.cards.length) return this.viewport.set({ x: 0, y: 0, k: 1 });
			this.viewport.fit({
				x0: Math.min(...this.cards.map(c => c.x)),
				y0: Math.min(...this.cards.map(c => c.y)),
				x1: Math.max(...this.cards.map(c => c.x + c.w)),
				y1: Math.max(...this.cards.map(c => c.y + c.h))
			// Beside Zotero's list the tools float over the lower edge. Keep the cards clear of them.
			}, { animate, padding: this.app.settings?.embedded ? 58 : 78, extendMin: true });
		}

		turnPage(key) {
			const view = this.pdfView();
			if (view?.live) view.go(view.card.page + (key === "pageup" ? -1 : 1));
		}

		// Tab can leave the focus on a card other than the selected one. A key
		// that acts on one card then means the card that holds the focus.
		followFocus(target) {
			const id = Number(target.closest?.("[data-piece]")?.dataset.piece);
			if (id && id !== this.selection) this.pick(id);
		}

		key(e) {
			// A key pressed in the sidebar or the page toolbar belongs to that
			// control. With nothing focused, the Desk still answers.
			if (e.target !== document.body && !this.root.contains(e.target)) return false;
			const key = e.key.toLowerCase();
			if ((e.metaKey || e.ctrlKey) && key === "z") this.undo(e.shiftKey);
			else if (e.ctrlKey && key === "y") this.undo(true);
			else if (e.metaKey || e.ctrlKey || e.altKey) return false;
			else if (key === "escape") {
				this.desk.cancelDrag?.();
				this.pick(null);
			}
			else if (key === "delete" || key === "backspace") {
				this.followFocus(e.target);
				this.remove();
			}
			else if (key === "n") this.addNote();
			else if (key === "enter" && this.pdfView()) this.pdfView().open();
			else if (key === "pageup" || key === "pagedown") {
				this.followFocus(e.target);
				this.turnPage(key);
			}
			else return false;
			return true;
		}
	}

	window.CGDeskCanvas = DeskCanvas;
})();
