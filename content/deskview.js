/* The Desk displays papers as cards on a table.
 *
 * Every paper is a card showing a page of its PDF (rendered here, without privileges, by the pdf.js
 * that ships with Zotero; cached by the plugin as a JPEG). Cards are moved freely, linked by hand,
 * framed into named groups and annotated with notes; the relations Zotero and the citation data
 * know about are drawn as layers over the arrangement. Everything on the desk is kept per collection.
 */

/* global CGViewport */

(function () {
	"use strict";

	const layouts = window.CGDeskLayouts;
	const { cardSize: { w: CARD_WIDTH, h: CARD_HEIGHT }, noteWidth: NOTE_WIDTH } = layouts;
	const PAGE_HEIGHT = 214;
	const NOTE_MIN_HEIGHT = 157;
	const NS = "http://www.w3.org/2000/svg";
	const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	const uid = () => Math.random().toString(36).slice(2, 10);
	const ARROW = { left: "<path d='m12 5-5 5 5 5'/>", right: "<path d='m8 5 5 5-5 5'/>" };
	const chevron = d => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${ARROW[d]}</svg>`;

	class DeskView {
		constructor(app) {
			this.app = app;
			this.pages = new window.CGDeskPages(app.host);
			this.cards = new Map();      // item ID -> element
			this.noteElements = new Map();
			this.notes = new window.CGDeskNoteController(this, uid, PAGE_HEIGHT);
			this.history = new window.CGDeskHistory();
			this.connections = new window.CGDeskLinks(this);
			this.picked = null;          // { type: "note" | "frame" | "link", id }
			this.group = null;
		}

		get desk() {
			return this.app.state.desk;
		}

		// ---------------------------------------------------------------- life cycle
		mount(stage) {
			if (this.pages.closed) this.pages = new window.CGDeskPages(this.app.host);
			this.stage = stage;
			if (this.app.selected.size && this.selectedNoteID()) this.picked = null;
			this.root = document.createElement("div");
			this.root.className = "desk";
			this.root.tabIndex = 0;
			this.root.setAttribute("role", "application");
			this.root.setAttribute("aria-label", "Desk with the papers of this collection");
			this.root.innerHTML = `<div class="world"><div class="frames"></div><svg class="links"><defs><marker id="desk-arrow" viewBox="0 -4 8 8" refX="7.2" refY="0" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,-3.4L8,0L0,3.4Z" fill="context-stroke"/></marker></defs><g class="lines"></g></svg><div class="cardlayer"></div><svg class="links top"><g class="lines"></g></svg><div class="notes"></div><div class="linklabels"></div></div>`;
			stage.appendChild(this.root);
			this.world = this.root.firstChild;
			[this.elFrames, this.svg, this.elCards, this.svgTop, this.elNotes, this.elLabels] = this.world.children;
			this.elNotes.style.setProperty("--note-height", `${NOTE_MIN_HEIGHT}px`);
			this.gLines = this.svg.querySelector(".lines");
			this.gTop = this.svgTop.querySelector(".lines");                 // links drawn by hand lie on the sheets, like string
			this.cards = new Map();
			this.viewport = new CGViewport(this.root, t => this.transformed(t), { isBackground: e => this.isBackground(e.target), min: 0.06, max: 5 });
			this.root.addEventListener("pointerdown", e => this.backgroundDown(e));
			this.root.addEventListener("click", (e) => {
				if (!this.isBackground(e.target) || this.viewport.panned || this._rubbered) return;
				this.pick(null);
				if (this.app.selected.size) this.app.select([]);
			});
			this.setData({ first: true });
		}

		unmount() {
			this.canvas?.close({ restoreDesk: false });
			this.cancelDrag?.();
			this.finishNote?.();
			this.pages.destroy();
			clearTimeout(this._arrangement);
			this.remember();
			if (this.viewport) this.viewport.destroy();
			clearTimeout(this._remember);
			clearTimeout(this._visible);
			// The Desk instance lives on for undo, but a detached stage must not
			// keep every PDF image, link, and event listener alive.
			this.elCards?.replaceChildren();
			this.elNotes.replaceChildren();
			this.elFrames.replaceChildren();
			this.elLabels?.replaceChildren();
			this.gLines?.replaceChildren();
			this.gTop?.replaceChildren();
			this.cards = new Map();
			this.noteElements.clear();
			this.notes.clear();
			this.connections.clear();
			this.nodes = null;
			this.source = null;
		}

		isBackground(target) {
			return target === this.root || target === this.world || target === this.elCards || target === this.elFrames || target === this.elNotes || target.classList.contains("frame");
		}

		remember() {
			if (!this.viewport) return;
			const { x, y, k } = this.viewport.t;
			// A long timeline of cards can require more than three decimal places.
			const zoom = k < 0.06 ? k : Math.round(k * 1000) / 1000;
			this.desk.transform = this.viewport.moved ? [Math.round(x), Math.round(y), zoom] : null;
		}

		// ---------------------------------------------------------------- data
		setData({ first = false } = {}) {
			this.cancelDrag?.();
			const app = this.app, desk = this.desk;
			this.nodes = app.visibleNodes();
			if (this.group && !this.nodes.some(node => node.g === this.group)) this.group = null;
			const placed = Object.keys(desk.cards).length;
			if (!placed && this.nodes.length) {
				this.applyArrangement(this.arrangement("group"), { animate: false });   // a first desk: sorted by subcollection
				desk.arranged = "group";
			}
			else {
				// Papers that came into the collection since: laid out in a row below everything else
				const fresh = app.nodes.filter(n => !desk.cards[n.key]);
				if (fresh.length) {
					const box = this.bounds(app.nodes.filter(n => desk.cards[n.key]));
					fresh.forEach((n, i) => {
						desk.cards[n.key] = { x: box.x0 + 20 + (i % 8) * (CARD_WIDTH + 18), y: box.y1 + 30 + Math.floor(i / 8) * (CARD_HEIGHT + 18), fresh: true };
					});
				}
			}
			const have = new Map(this.cards);
			this.cards = new Map();
			for (const n of this.nodes) {
				let card = have.get(n.id);
				if (card) have.delete(n.id);
				else card = this.makeCard(n);
				this.cards.set(n.id, card);
				this.place(n);
			}
			for (const card of have.values()) card.remove();
			this.restyle({ refreshNotes: false });
			this.renderFrames();
			this.renderNotes({ refresh: true });
			if (app.state.deskAll) this.renderLinks();
			this.selection();
			this.restoreCamera(first);
			this.loadVisibleSoon();
		}

		// Refreshing metadata behind the temporary canvas should leave both
		// cameras where the reader put them.
		restoreCamera(first) {
			if (this.canvas?.active) return;
			const saved = this.desk.transform;
			if (first && Array.isArray(saved) && saved.length === 3 && saved.every(Number.isFinite) && saved[2] > 0) {
				// Preserve a panned overview, while rejecting corrupt scales near zero.
				this.viewport.min = Math.max(1e-6, Math.min(this.viewport.min, saved[2]));
				this.viewport.set({ x: saved[0], y: saved[1], k: saved[2] });
				this.viewport.moved = true;
			}
			else if (first || !this.viewport.moved) {
				this.fit(false);
			}
		}

		makeCard(paper) {
			const card = document.createElement("div");
			card.className = "card";
			card.dataset.item = paper.id;
			card.innerHTML = `<div class="page"><div class="sheet"></div>
				<div class="flip"><button class="prev" title="Previous Page (Page Up)" aria-label="Previous Page">${chevron("left")}</button><span class="pn"></span><button class="next" title="Next Page (Page Down)" aria-label="Next Page">${chevron("right")}</button></div></div>
				<span class="handle" title="Drag to another paper to link the two"></span><span class="new" hidden title="New in this collection"></span>
				<div class="cap"></div>`;
			this.elCards.appendChild(card);
			card.addEventListener("pointerdown", e => this.cardDown(e, paper));
			card.addEventListener("dblclick", (e) => {
				if (!e.target.closest(".flip, .handle")) this.app.command("open", paper.id);
			});
			card.addEventListener("contextmenu", e => this.app.paperMenu(e, paper.id));
			card.querySelector(".prev").addEventListener("click", (e) => { e.stopPropagation(); this.flip(paper, -1); });
			card.querySelector(".next").addEventListener("click", (e) => { e.stopPropagation(); this.flip(paper, 1); });
			for (const b of card.querySelectorAll(".flip button")) b.addEventListener("pointerdown", e => e.stopPropagation());
			card.querySelector(".handle").addEventListener("pointerdown", e => this.linkDrag(e, paper));
			return card;
		}

		pos(n) {
			return this.desk.cards[n.key] || (this.desk.cards[n.key] = { x: 0, y: 0 });
		}

		place(n) {
			const p = this.pos(n), card = this.cards.get(n.id);
			if (card) card.style.transform = `translate(${p.x}px, ${p.y}px)`;
		}

		pageOf(id) {
			const n = this.app.byID.get(id);
			return n ? (this.pos(n).page || 1) - 1 : 0;
		}

		// Invalidate cached metadata and images on a graph refresh. A numeric
		// generation lets offscreen cards release the old graph immediately.
		generation() {
			if (this.source !== this.app.data) {
				this.source = this.app.data;
				this.revision = (this.revision || 0) + 1;
			}
			return this.revision;
		}

		cardStats(paper) {
			const details = this.app.state.cardDetails;
			const counts = [];
			const add = (value, singular, plural) => {
				const count = value == null ? "–" : value.toLocaleString();
				counts.push(count + " " + (value === 1 ? singular : plural));
			};
			if (details.showCitations) {
				const value = paper.resolved ? paper.cited : null;
				if (details.showReferences && details.showNotes) add(value, "cit.", "cit.");
				else add(value, "citation", "citations");
			}
			if (details.showReferences) add(paper.resolved ? paper.refs : null, "ref", "refs");
			if (details.showNotes) add(paper.notes, "note", "notes");
			return counts.join(" · ");
		}

		// Captions occupy the space below the page. Changing fields never
		// reloads a PDF or rearranges cards, notes or frames.
		refreshCaptions() {
			const details = this.app.state.cardDetails;
			for (const paper of this.nodes) {
				const card = this.cards.get(paper.id);
				const [primary, secondary] = this.app.itemLines(paper, details);
				const venue = details.showVenue && paper.venue;
				const stats = this.cardStats(paper);
				const title = [paper.title, paper.authors.join("; "), venue, stats].filter(Boolean).join("\n");
				if (card.title !== title) card.title = title;
				const caption = card.querySelector(".cap");
				// A notifier refresh often changes just one paper. Leave the other
				// captions and their decoded item icons in place.
				const fields = [paper.type, primary, secondary, venue, stats];
				if (caption._fields && fields.every((value, i) => value === caption._fields[i])) continue;
				caption._fields = fields;
				caption.innerHTML = `<div class="who"><span class="dot"></span>${this.app.typeIcon(paper)}<span class="lbl">${esc(primary)}</span></div>` +
					(secondary ? `<div class="ttl">${esc(secondary)}</div>` : "") +
					(venue ? `<div class="venue">${esc(venue)}</div>` : "") +
					(stats ? `<div class="stats">${esc(stats)}</div>` : "");
				caption.dataset.lines = caption.childElementCount;
			}
		}

		restyle({ refreshNotes = true } = {}) {
			const revision = this.generation();
			if (this.canvas?.active) this.canvas.refreshPapers(revision);
			if (refreshNotes) this.notes.refreshNoteLinks();
			this.refreshCaptions();
			for (const paper of this.nodes) {
				const card = this.cards.get(paper.id), p = this.pos(paper);
				card.style.setProperty("--c", paper.c);
				card.querySelector(".new").hidden = !p.fresh;
				card.querySelector(".flip").hidden = !paper.pdf;
				this.paintPageNumber(paper);
				// A tag update can change search results without changing the layout.
				if (this.app.query && !this.app.selected.size) card.classList.toggle("dim", !this.app.matches(paper, this.app.query));
				const sheet = card.querySelector(".sheet");
				if (!paper.pdf && (sheet.dataset.kind !== "typeset" || sheet._source !== revision)) {
					sheet._source = revision;
					sheet._request = null;
					delete sheet.dataset.page;
					delete sheet.dataset.sharp;
					this.typeset(paper, sheet, "No PDF attached");
				}
			}
			this.loadVisibleSoon();
		}

		/** A paper without a PDF (or one whose PDF is not here) still gets a first page: set from its metadata. */
		typeset(n, sheet, why) {
			sheet.dataset.kind = "typeset";
			sheet.innerHTML = `<div class="typeset"><div class="tt">${esc(n.title)}</div><div class="au">${esc(n.authors.slice(0, 5).join(", "))}${n.authors.length > 5 ? " et al." : ""}</div>
				<div class="au">${esc([n.venue, n.year].filter(Boolean).join(" · "))}</div><div class="ab">${esc(n.abstract || "")}</div><div class="nopdf">${esc(why)}</div></div>`;
		}

		paintPageNumber(n) {
			const card = this.cards.get(n.id);
			if (!card) return;
			const p = this.pos(n), page = p.page || 1;
			card.querySelector(".pn").textContent = p.n ? `${page} / ${p.n}` : `${page}`;
			card.querySelector(".prev").disabled = page <= 1;
			card.querySelector(".next").disabled = !!p.n && page >= p.n;
		}

		// ---------------------------------------------------------------- page images
		loadVisibleSoon() {
			clearTimeout(this._visible);
			this._visible = setTimeout(() => this.loadVisible(), 120);
		}

		/** Only load sheets near the viewport. Invalidate queued requests and
		 * drop decoded images once a card has moved well out of sight. */
		loadVisible() {
			if (!this.root.isConnected || this.canvas?.active) return;
			const far = this.root.classList.contains("veryfar");
			const r = this.root.getBoundingClientRect(), { x, y, k } = this.viewport.t;
			const margin = 300;
			for (const paper of this.nodes) {
				if (!paper.pdf) continue;
				const p = this.pos(paper);
				const sx = p.x * k + x, sy = p.y * k + y;
				if (far || sx + CARD_WIDTH * k < -margin || sx > r.width + margin || sy + PAGE_HEIGHT * k < -margin || sy > r.height + margin) {
					const sheet = this.cards.get(paper.id).querySelector(".sheet");
					sheet._request = null;
					if (sheet.dataset.kind === "image") {
						sheet.replaceChildren();
						delete sheet.dataset.page;
						delete sheet.dataset.kind;
						delete sheet.dataset.sharp;
					}
					continue;
				}
				this.showPage(paper);
			}
			this.pages.prune();
		}

		async showPage(paper, regenerate = false) {
			const card = this.cards.get(paper.id);
			if (!card || !paper.pdf) return;

			// Reuse the displayed page or pending render for this exact PDF revision.
			const placement = this.pos(paper);
			const pageNumber = placement.page || 1;
			const sheet = card.querySelector(".sheet");
			const revision = this.generation();
			if (sheet._source === revision && sheet.dataset.page === String(pageNumber)) return;
			if (sheet._request?.page === pageNumber && sheet._request.revision === revision) return;

			// A different card, page or document can take over while the PDF loads.
			const pageQueue = this.pages;
			const request = { page: pageNumber, revision };
			sheet._request = request;
			const isRequestCurrent = () => {
				if (pageQueue.closed || sheet._request !== request) return false;
				if (this.cards.get(paper.id) !== card || this.generation() !== revision) return false;
				return this.desk.cards[paper.key] === placement && (placement.page || 1) === pageNumber;
			};

			try {
				const result = await pageQueue.schedule(async () => {
					const version = await pageQueue.version(paper.id);
					if (!isRequestCurrent()) return null;
					if (placement.version !== version) {
						delete placement.n;
						placement.version = version;
						delete sheet.dataset.sharp;
					}
					return pageQueue.thumbnail(paper.id, pageNumber, version, isRequestCurrent, regenerate);
				}, isRequestCurrent, this.app.selected.has(paper.id));
				if (!result || !isRequestCurrent()) return;
				this.displayThumbnail({ paper, card, placement, sheet, revision, result, regenerate });
			}
			catch {
				if (!isRequestCurrent()) return;
				// Never show a previous PDF or page underneath a new caption.
				delete placement.n;
				this.showPageError(paper, sheet);
				this.paintPageNumber(paper);
				this.app.host.log(`Could not show page ${pageNumber} of item ${paper.id}`);
			}
			finally {
				if (sheet._request === request) sheet._request = null;
			}
		}

		showPageError(paper, sheet) {
			delete sheet.dataset.page;
			delete sheet.dataset.sharp;
			this.typeset(paper, sheet, "The PDF could not be shown");
		}

		displayThumbnail({ paper, card, placement, sheet, revision, result, regenerate }) {
			// A replacement document may have fewer pages than the old one.
			if (result.pages && (placement.n !== result.pages || result.page !== (placement.page || 1))) {
				placement.n = result.pages;
				placement.page = result.page;
				this.app.save();
			}
			sheet._source = revision;
			sheet.dataset.kind = "image";
			sheet.dataset.page = String(result.page);
			sheet.innerHTML = `<img alt="" draggable="false" src="${result.url}">`;

			// A JPEG can pass the marker checks and still fail to decode. Give
			// the same card one fresh render if the request has not been replaced.
			const image = sheet.firstElementChild;
			const queue = this.pages;
			image.onerror = () => {
				if (queue.closed || this.cards.get(paper.id) !== card || image !== sheet.firstElementChild) return;
				if (this.generation() !== revision || (placement.page || 1) !== result.page || sheet._request) return;
				queue.forgetThumbnail(result);
				this.showPageError(paper, sheet);
				if (!regenerate) this.showPage(paper, true);
			};
			delete sheet.dataset.sharp;
			this.paintPageNumber(paper);
			if (this.viewport.t.k >= 1.5 && this.app.selected.has(paper.id)) this.sharpen(paper);
		}

		/** Zoomed in on a selected card: render its page large enough to read. */
		async sharpen(paper) {
			const card = paper && this.cards.get(paper.id);
			if (!card || !paper.pdf) return;
			const placement = this.pos(paper), page = placement.page || 1;
			const width = Math.min(1800, Math.round(CARD_WIDTH * this.viewport.t.k * (window.devicePixelRatio || 1)));
			const sheet = card.querySelector(".sheet");
			const revision = this.generation();
			if (sheet._source !== revision) return;
			const key = `${revision}:${page}:${width}`;
			if (sheet.dataset.page !== String(page) || sheet.dataset.sharp === key || width < 420) return;
			sheet.dataset.sharp = key;
			const pages = this.pages;
			const current = () => !pages.closed && this.cards.get(paper.id) === card && this.app.selected.has(paper.id)
				&& this.generation() === revision && sheet.dataset.sharp === key
				&& this.desk.cards[paper.key] === placement && (placement.page || 1) === page;
			try {
				const canvas = await pages.schedule(() => pages.withDocument(paper.id, placement.version, doc =>
					pages.render(doc, page, width)), current, true);
				if (canvas && current()) {
					sheet.innerHTML = `<img alt="" draggable="false" src="${canvas.toDataURL("image/jpeg", 0.9)}">`;
				}
				else if (sheet.dataset.sharp === key) delete sheet.dataset.sharp;
			}
			catch {
				if (sheet.dataset.sharp === key) delete sheet.dataset.sharp;
			}
		}

		async flip(paper, by) {
			if (!paper.pdf || !this.cards.has(paper.id)) return;
			const placement = this.pos(paper);
			const pages = this.pages;
			const revision = this.generation();
			const current = () => !pages.closed && this.generation() === revision
				&& this.cards.has(paper.id) && this.desk.cards[paper.key] === placement;
			if (!placement.n) {
				try {
					const count = await pages.schedule(async () => {
						const version = await pages.version(paper.id);
						return pages.withDocument(paper.id, version, doc => ({ pages: doc.numPages, version }));
					}, current, true);
					if (!count || !current()) return;
					placement.version = count.version;
					placement.n = count.pages;
					this.paintPageNumber(paper);
				}
				catch {
					if (current()) this.showPage(paper);
					return;
				}
			}
			const page = Math.max(1, Math.min(placement.n, (placement.page || 1) + by));
			if (page === (placement.page || 1)) return;
			placement.page = page;
			const sheet = this.cards.get(paper.id).querySelector(".sheet");
			delete sheet.dataset.sharp;
			this.paintPageNumber(paper);
			this.app.save();
			this.showPage(paper);
		}

		// ---------------------------------------------------------------- moving cards
		/** A release commits the drag. A cancellation keeps any positions already
		 * changed, without treating a cancelled gesture as a click or a new link. */
		trackDrag(pointerId, move, up) {
			this.cancelDrag?.();
			const moved = event => {
				if (event.pointerId === pointerId) move(event);
			};
			const finish = event => {
				if (event && event.pointerId !== pointerId) return;
				window.removeEventListener("pointermove", moved);
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", cancel);
				window.removeEventListener("blur", cancel);
				this.cancelDrag = null;
				up(event);
			};
			const cancel = event => {
				if (event?.pointerId == null || event.pointerId === pointerId) finish(null);
			};
			this.cancelDrag = cancel;
			window.addEventListener("pointermove", moved);
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", cancel);
			window.addEventListener("blur", cancel);
		}

		cardDown(event, paper) {
			if (event.button !== 0 || event.target.closest(".flip, .handle")) return;
			event.stopPropagation();
			this.root.focus({ preventScroll: true });
			const app = this.app;
			const add = event.shiftKey || event.metaKey || event.ctrlKey;
			const wasSelected = app.selected.has(paper.id);
			if (!wasSelected && !add) app.select([paper.id]);
			this.pick(null, { keepPapers: true });

			// Start a single undo step after the pointer crosses the drag threshold.
			const start = { x: event.clientX, y: event.clientY };
			let moving = null;
			const move = pointer => {
				const dx = pointer.clientX - start.x, dy = pointer.clientY - start.y;
				if (!moving) {
					if (Math.hypot(dx, dy) < 4) return;
					if (!app.selected.has(paper.id)) app.select([paper.id], { add });
					this.pushUndo("cards", "arranged");
					moving = this.selectedCards().map(item => ({ item, x: this.pos(item).x, y: this.pos(item).y }));
					for (const { item } of moving) this.cards.get(item.id).classList.add("dragging");
				}
				for (const { item, x, y } of moving) {
					this.moveCard(item, x + dx / this.viewport.t.k, y + dy / this.viewport.t.k);
				}
			};

			const finish = pointer => {
				if (moving) {
					for (const { item } of moving) {
						const card = this.cards.get(item.id);
						card.classList.remove("dragging");
						card.querySelector(".new").hidden = true;
					}
					this.finishMove();
				}
				else if (!pointer) return;
				else if (add) app.select([paper.id], { add: true });
				else if (wasSelected && app.selected.size > 1) app.select([paper.id]);
			};
			this.trackDrag(event.pointerId, move, finish);
		}

		selectedCards() {
			return [...this.app.selected].filter(id => this.cards.has(id)).map(id => this.app.byID.get(id));
		}

		moveCard(paper, x, y) {
			const placement = this.pos(paper);
			placement.x = Math.round(x);
			placement.y = Math.round(y);
			delete placement.fresh;
			this.place(paper);
			this.connections.move(paper.id);
		}

		// Moving a frame can change both its contents and which PDFs are visible.
		finishMove() {
			this.desk.arranged = null;
			this.connections.finishMove();
			this.renderFrames();
			this.loadVisibleSoon();
			this.app.save();
		}

		/** Shift + drag on the desk selects the cards under the rectangle. */
		backgroundDown(event) {
			if (event.button !== 0 || !event.shiftKey || !this.isBackground(event.target)) return;
			const r = this.root.getBoundingClientRect();
			const start = { x: event.clientX - r.left, y: event.clientY - r.top };
			const box = document.createElement("div");
			box.className = "rubber";
			this.root.appendChild(box);
			const rect = ev => ({ x0: Math.min(start.x, ev.clientX - r.left), y0: Math.min(start.y, ev.clientY - r.top), x1: Math.max(start.x, ev.clientX - r.left), y1: Math.max(start.y, ev.clientY - r.top) });
			const move = (ev) => {
				const b = rect(ev);
				Object.assign(box.style, { left: `${b.x0}px`, top: `${b.y0}px`, width: `${b.x1 - b.x0}px`, height: `${b.y1 - b.y0}px` });
			};
			const up = (ev) => {
				box.remove();
				if (!ev) return;
				const b = rect(ev), a = this.viewport.toWorld(b.x0, b.y0), z = this.viewport.toWorld(b.x1, b.y1);
				const ids = this.nodes.filter((n) => {
					const p = this.pos(n);
					return p.x < z.x && p.x + CARD_WIDTH > a.x && p.y < z.y && p.y + PAGE_HEIGHT > a.y;
				}).map(n => n.id);
				this._rubbered = true;
				setTimeout(() => { this._rubbered = false; }, 0);
				this.app.select(ids);
			};
			this.trackDrag(event.pointerId, move, up);
		}

		// ---------------------------------------------------------------- links
		centreOf(n) {
			const p = this.pos(n);
			return { x: p.x + CARD_WIDTH / 2, y: p.y + PAGE_HEIGHT / 2 };
		}

		/** Where the line from the centre of a card towards (tx, ty) leaves the page of the card. */
		edgePoint(n, tx, ty, margin = 5) {
			const c = this.centreOf(n);
			const dx = tx - c.x, dy = ty - c.y;
			if (!dx && !dy) return c;
			const hw = CARD_WIDTH / 2 + margin, hh = PAGE_HEIGHT / 2 + margin;
			const s = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
			return { x: c.x + dx * s, y: c.y + dy * s };
		}

		renderLinks() {
			if (this.editing === "label") return this.finishNote();
			const { selected, state } = this.app;
			// Hand-drawn links stay visible even when the focus moves to another paper.
			const visible = this.app.visibleLinks().filter(link =>
				this.cards.has(link.s) && this.cards.has(link.t)
				&& (state.deskAll || link.kind === "manual" || selected.has(link.s) || selected.has(link.t)));
			this.connections.render(visible);
		}

		/** Dragging the green handle of a card to another card links the two. */
		linkDrag(event, paper) {
			if (event.button !== 0) return;
			event.stopPropagation();
			event.preventDefault();
			const line = document.createElementNS(NS, "path");
			line.setAttribute("class", "link manual");
			this.gTop.appendChild(line);
			const r = this.root.getBoundingClientRect();
			let target = null;
			const over = ev => {
				const hit = document.elementFromPoint(ev.clientX, ev.clientY);
				const card = hit && hit.closest ? hit.closest(".card") : null;
				return card && card.dataset.item !== paper.id ? card : null;
			};
			const move = (ev) => {
				const w = this.viewport.toWorld(ev.clientX - r.left, ev.clientY - r.top);
				const p0 = this.edgePoint(paper, w.x, w.y);
				line.setAttribute("d", `M${p0.x},${p0.y} L${w.x},${w.y}`);
				const card = over(ev);
				if (card !== target) {
					if (target) target.classList.remove("target");
					target = card;
					if (target) target.classList.add("target");
				}
			};
			const up = (event) => {
				line.remove();
				if (!target) return;
				target.classList.remove("target");
				if (event) this.addLink(paper.id, target.dataset.item, { edit: true });
			};
			this.trackDrag(event.pointerId, move, up);
		}

		addLink(fromID, toID, { edit = false, label = "" } = {}) {
			const id = this.app.addLink(fromID, toID, label);
			if (!id) return null;
			this.pick({ type: "link", id });
			if (edit) this.editLinkLabel(id);
			return id;
		}

		editLinkLabel(id) {
			const label = [...this.elLabels.children].find(x => x.dataset.link === id), link = this.desk.links.find(l => l.id === id);
			if (!label || !link) return;
			label.hidden = false;
			label.style.minWidth = "40px";
			this.editText(label, link, "label");
		}

		// ---------------------------------------------------------------- groups (frames) and column headings
		renderFrames() {
			if (this.editing === "title") return this.finishNote();
			this.elFrames.replaceChildren();
			const counts = this.countPapers(this.desk.frames);
			for (const [index, frame] of this.desk.frames.entries()) {
				const el = document.createElement("div");
				el.className = "frame";
				el.dataset.id = frame.id;
				Object.assign(el.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${frame.w}px`, height: `${frame.h}px` });
				if (frame.colour) el.style.setProperty("--c", `var(${frame.colour})`);
				const inside = counts[index];
				el.innerHTML = `<div class="ft" title="Drag to move the group with its papers; double-click to rename"><span class="name">${esc(frame.title)}</span><span class="cnt">${inside || ""}</span></div><div class="grip"></div>`;
				el.classList.toggle("sel", !!this.picked && this.picked.type === "frame" && this.picked.id === frame.id);
				const title = el.firstChild;
				title.addEventListener("pointerdown", e => this.frameDown(e, frame, el));
				title.addEventListener("dblclick", () => this.editText(title.querySelector(".name"), frame, "title"));
				el.querySelector(".grip").addEventListener("pointerdown", e => this.frameResize(e, frame, el));
				this.elFrames.appendChild(el);
			}
			for (const l of this.desk.labels || []) {
				const el = document.createElement("div");
				el.className = "collabel";
				Object.assign(el.style, { left: `${l.x}px`, top: `${l.y}px`, width: `${Math.max(l.w, 160)}px` });
				el.textContent = l.title;
				this.elFrames.appendChild(el);
			}
		}

		/** A paper or note belongs to a frame when its centre lies inside. */
		containsCentre(frame, item, width, height) {
			const x = item.x + width / 2, y = item.y + height / 2;
			return x >= frame.x && x <= frame.x + frame.w && y >= frame.y && y <= frame.y + frame.h;
		}

		cardsInside(frame) {
			return this.app.nodes.filter(node => {
				const card = this.desk.cards[node.key];
				return card && this.containsCentre(frame, card, CARD_WIDTH, PAGE_HEIGHT);
			});
		}

		/** A shallow library can have one group per paper. For many groups,
		 * search the sorted card centres instead of scanning the whole desk
		 * for every heading. Overlapping groups still count a shared card. */
		countPapers(frames) {
			if (frames.length < 8) return frames.map(frame => this.cardsInside(frame).length);
			const centres = [];
			for (const n of this.app.nodes) {
				const p = this.desk.cards[n.key];
				if (p) centres.push({ x: p.x + CARD_WIDTH / 2, y: p.y + PAGE_HEIGHT / 2 });
			}
			centres.sort((a, b) => a.x - b.x);
			return frames.map(frame => {
				let lo = 0, hi = centres.length;
				while (lo < hi) {
					const mid = Math.floor((lo + hi) / 2);
					if (centres[mid].x < frame.x) lo = mid + 1;
					else hi = mid;
				}
				let count = 0;
				for (let i = lo; i < centres.length && centres[i].x <= frame.x + frame.w; i++) {
					if (centres[i].y >= frame.y && centres[i].y <= frame.y + frame.h) count++;
				}
				return count;
			});
		}

		frameDown(event, frame, el) {
			if (event.button !== 0 || event.target.isContentEditable) return;
			event.stopPropagation();
			this.pick({ type: "frame", id: frame.id });
			const start = { x: event.clientX, y: event.clientY, fx: frame.x, fy: frame.y };
			let content = null;
			const move = (ev) => {
				const dx = (ev.clientX - start.x) / this.viewport.t.k, dy = (ev.clientY - start.y) / this.viewport.t.k;
				if (!content) {
					if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
					this.pushUndo("frames", "notes", "cards", "arranged");
					const notes = this.desk.notes.filter(n => this.containsCentre(frame, n, n.w || NOTE_WIDTH, this.noteHeight(n)));
					content = {
						cards: this.cardsInside(frame).map(n => ({ n, x: this.pos(n).x, y: this.pos(n).y })),
						notes: notes.map(n => ({ n, x: n.x, y: n.y }))
					};
				}
				frame.x = Math.round(start.fx + dx);
				frame.y = Math.round(start.fy + dy);
				el.style.left = `${frame.x}px`;
				el.style.top = `${frame.y}px`;
				for (const card of content.cards) {
					const placement = this.pos(card.n);
					placement.x = Math.round(card.x + dx);
					placement.y = Math.round(card.y + dy);
					this.place(card.n);
					this.connections.move(card.n.id);
				}
				for (const note of content.notes) this.moveNote(note.n, note.x + dx, note.y + dy);
			};
			const up = () => {
				if (content) this.finishMove();
			};
			this.trackDrag(event.pointerId, move, up);
		}

		frameResize(event, f, el) {
			event.stopPropagation();
			this.pushUndo("frames");
			const start = { x: event.clientX, y: event.clientY, w: f.w, h: f.h };
			const move = (ev) => {
				f.w = Math.max(140, Math.round(start.w + (ev.clientX - start.x) / this.viewport.t.k));
				f.h = Math.max(90, Math.round(start.h + (ev.clientY - start.y) / this.viewport.t.k));
				el.style.width = `${f.w}px`;
				el.style.height = `${f.h}px`;
			};
			const up = () => {
				this.renderFrames();
				this.app.save();
			};
			this.trackDrag(event.pointerId, move, up);
		}

		/** Edit a text in place (the name of a group, a note): Enter or leaving the field keeps it, Escape does not. */
		editText(el, object, field, { multiline = false } = {}) {
			if (el.isContentEditable || object.zoteroKey) return;
			this.finishNote?.();
			el.contentEditable = "true";
			el.focus({ preventScroll: true });
			document.getSelection().selectAllChildren(el);
			if (multiline && el.ownerDocument) this.noteTools = window.CGDeskNotes.toolbar(this.root, el);
			const before = { text: object[field], marks: object.marks };
			const read = draft => multiline ? window.CGDeskNotes.read(el, draft) : { text: el.textContent.trim() };
			const apply = draft => {
				object[field] = draft.text;
				if (multiline) {
					if (draft.marks) object.marks = draft.marks;
					else delete object.marks;
				}
			};
			this.editing = field;
			// A background Zotero tab can lose focus without ever dispatching blur.
			// Keep the draft in the saved state but record just one undo step per edit.
			const onInput = () => {
				apply(read());
				this.noteTools?.place();
				this.app.save();
			};
			let editing = true;
			const done = (keep) => {
				if (!editing) return;
				editing = false;
				this.noteTools?.close();
				this.noteTools = null;
				this.finishNote = null;
				this.editing = null;
				el.removeEventListener("blur", onBlur);
				el.removeEventListener("input", onInput);
				el.onkeydown = null;
				const draft = keep ? read(object) : before;
				el.contentEditable = "false";
				const changed = draft.text !== before.text || JSON.stringify(draft.marks) !== JSON.stringify(before.marks);
				if (changed) {
					apply(before);
					this.pushUndo({ title: "frames", label: "links", text: "notes" }[field]);
				}
				if (changed || object[field] !== draft.text || object.marks !== draft.marks) {
					apply(draft);
					this.app.save();
				}
				this.refreshEditedField(field, el, object);
			};
			const onBlur = () => done(true);
			el.addEventListener("blur", onBlur);
			this.finishNote = onBlur;
			el.addEventListener("input", onInput);
			el.onkeydown = (e) => {
				e.stopPropagation();
				this.noteTools?.key(e);
				if (e.key === "Escape" || (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey))) {
					e.preventDefault();
					done(e.key === "Enter");
					this.root.focus({ preventScroll: true });
				}
			};
		}

		refreshEditedField(field, editor, item) {
			if (field === "title") this.renderFrames();
			else if (field === "label") {
				this.app.buildManualLinks();
				this.renderLinks();
			}
			else {
				// Keep the paper button under the pointer if clicking it ended the edit.
				window.CGDeskNotes.render(editor, item);
			}
		}

		// ---------------------------------------------------------------- notes
		selectedNoteID() {
			return this.picked?.type === "note" ? this.picked.id : null;
		}

		goToNote(id) {
			const note = this.desk.notes.find(entry => entry.id === id);
			if (!note) return false;
			this.canvas?.close();
			this.pick({ type: "note", id });
			const width = note.w || NOTE_WIDTH;
			const height = this.noteHeight(note);
			const box = { x0: note.x, y0: note.y, x1: note.x + width, y1: note.y + height };
			if (!this.viewport.shows(box) || this.viewport.t.k < 0.8) {
				const stage = this.root.getBoundingClientRect();
				const maxZoom = Math.min((stage.width - 40) / width, (stage.height - 40) / height);
				const k = Math.max(0.8, Math.min(this.viewport.t.k, maxZoom));
				// For long notes, keep the first line in view.
				const top = Math.max(20, (stage.height - height * k) / 2);
				this.viewport.animate({ x: stage.width / 2 - (note.x + width / 2) * k, y: top - note.y * k, k });
				this.viewport.moved = true;
			}
			return true;
		}

		/** A free note starts in the middle. For a linked note prefer space beside the paper. */
		notePosition(paper, centre, height = NOTE_MIN_HEIGHT) {
			if (!paper) return { x: Math.round(centre.x - NOTE_WIDTH / 2), y: Math.round(centre.y - height / 2) };
			const card = this.pos(paper);
			const x = Math.round(card.x + (CARD_WIDTH - NOTE_WIDTH) / 2);
			const y = Math.round(card.y + (PAGE_HEIGHT - height) / 2);
			const gap = 24;
			const options = [
				{ x: card.x + CARD_WIDTH + gap, y },
				{ x: card.x - NOTE_WIDTH - gap, y },
				{ x, y: card.y + CARD_HEIGHT + gap },
				{ x, y: card.y - height - gap }
			];
			const occupied = this.nodes.map(n => {
				const { x, y } = this.pos(n);
				return { x, y, width: CARD_WIDTH, height: CARD_HEIGHT };
			});
			for (const note of this.desk.notes) {
				occupied.push({ x: note.x, y: note.y, width: note.w || NOTE_WIDTH, height: this.noteHeight(note) });
			}
			const free = options.filter(p => !occupied.some(b =>
				p.x < b.x + b.width && p.x + NOTE_WIDTH > b.x && p.y < b.y + b.height && p.y + height > b.y
			));
			if (free.length) {
				return free.find(p => this.viewport.shows({ x0: p.x, y0: p.y, x1: p.x + NOTE_WIDTH, y1: p.y + height })) || free[0];
			}
			// In a packed grid, choose the closest clear edge of this row or column.
			const [right, left, below, above] = options;
			for (const b of occupied) {
				if (x < b.x + b.width && x + NOTE_WIDTH > b.x) {
					below.y = Math.max(below.y, b.y + b.height + gap);
					above.y = Math.min(above.y, b.y - height - gap);
				}
				if (y < b.y + b.height && y + height > b.y) {
					right.x = Math.max(right.x, b.x + b.width + gap);
					left.x = Math.min(left.x, b.x - NOTE_WIDTH - gap);
				}
			}
			const distance = p => Math.abs(p.x - x) + Math.abs(p.y - y);
			return options.sort((a, b) => distance(a) - distance(b))[0];
		}

		// Navigation uses the Desk as its entry point regardless of the note type.
		pinZoteroNote(paper, source, options) {
			return this.notes.pinZoteroNote(paper, source, options);
		}

		get zoteroNotes() {
			return this.notes.previews;
		}

		// offsetHeight uses desk coordinates, independent of zoom and rotation.
		noteHeight(note) {
			return this.noteElements.get(note)?.offsetHeight || NOTE_MIN_HEIGHT;
		}

		moveNote(note, x, y) {
			const el = this.noteElements.get(note);
			if (!el) return; // Removed or undone during a drag.
			note.x = Math.round(x);
			note.y = Math.round(y);
			el.style.left = `${note.x}px`;
			el.style.top = `${note.y}px`;
		}

		renderNotes(options) {
			this.notes.render(options);
		}

		noteDown(event, note) {
			if (event.button !== 0 || event.ctrlKey || event.target.isContentEditable || event.target.closest("button")) return;
			event.stopPropagation();
			this.app.navigation.remember({ note: note.id });
			this.pick({ type: "note", id: note.id });
			this.app.navigation.update();
			const start = { x: event.clientX, y: event.clientY, nx: note.x, ny: note.y };
			let moved = false;
			const move = (ev) => {
				if (!moved) {
					if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
					moved = true;
					this.pushUndo("notes");
				}
				const dx = (ev.clientX - start.x) / this.viewport.t.k, dy = (ev.clientY - start.y) / this.viewport.t.k;
				this.moveNote(note, start.nx + dx, start.ny + dy);
			};
			const up = () => {
				if (moved) this.app.save();
			};
			this.trackDrag(event.pointerId, move, up);
		}

		/** Something on the desk that is not a paper is picked: a note, a group, a link drawn by hand. */
		pick(what, { keepPapers = false } = {}) {
			this.finishNote?.();
			this.picked = what;
			if (what && !keepPapers && this.app.selected.size) this.app.select([]);
			for (const el of this.elNotes.children) el.classList.toggle("sel", !!what && what.type === "note" && what.id === el.dataset.id);
			for (const el of this.elFrames.children) el.classList.toggle("sel", !!what && what.type === "frame" && what.id === el.dataset.id);
			this.connections.paint();
			if (what) this.root.focus({ preventScroll: true });
		}

		removePicked() {
			const p = this.picked;
			if (!p) return false;
			this.pushUndo({ note: "notes", frame: "frames", link: "links" }[p.type]);
			if (p.type === "note") this.desk.notes = this.desk.notes.filter(n => n.id !== p.id);
			else if (p.type === "frame") this.desk.frames = this.desk.frames.filter(f => f.id !== p.id);
			else if (p.type === "link") this.desk.links = this.desk.links.filter(l => l.id !== p.id);
			this.picked = null;
			if (p.type === "link") this.app.manualLinksChanged();
			else {
				this.renderFrames();
				this.renderNotes();
				this.app.renderStatus();
				this.app.save();
			}
			return true;
		}

		// ---------------------------------------------------------------- commands
		command(what, { record = true } = {}) {
			if (what === "canvas" || what === "pinpage") return this.openCanvas(what);
			if (this.canvas?.active) return this.canvas.command(what);
			const r = this.root.getBoundingClientRect();
			const centre = this.viewport.toWorld(r.width / 2, r.height / 2);
			if (what === "note") {
				this.pushUndo("notes");
				const papers = [...this.app.selected].map(id => this.app.byID.get(id)).filter(Boolean);
				const anchor = papers.find(paper => this.cards.has(paper.id));
				const note = { id: uid(), ...this.notePosition(anchor, centre), w: NOTE_WIDTH, text: "" };
				if (papers.length) note.paperKeys = papers.map(paper => paper.key);
				if (record) this.app.navigation.remember({ note: note.id });
				this.desk.notes.push(note);
				this.renderNotes();
				this.goToNote(note.id);
				this.app.navigation.update();
				this.editText(this.noteElements.get(note).firstChild, note, "text", { multiline: true });
				this.app.save();
			}
			else if (what === "frame") {
				this.pushUndo("frames");
				const chosen = [...this.app.selected].map(id => this.app.byID.get(id)).filter(n => this.cards.has(n.id));
				let frame;
				if (chosen.length) {
					const b = this.bounds(chosen);
					frame = { id: uid(), x: b.x0 - 16, y: b.y0 - 62, w: b.x1 - b.x0 + 32, h: b.y1 - b.y0 + 78, title: "New Group" };
				}
				else {
					frame = { id: uid(), x: Math.round(centre.x - 220), y: Math.round(centre.y - 170), w: 440, h: 340, title: "New Group" };
				}
				this.desk.frames.push(frame);
				this.renderFrames();
				this.pick({ type: "frame", id: frame.id }, { keepPapers: true });
				this.editText(this.elFrames.querySelector(`[data-id="${frame.id}"] .name`), frame, "title");
				this.app.save();
			}
			else if (what === "link") {
				const ids = [...this.app.selected];
				if (ids.length === 2) this.addLink(ids[0], ids[1], { edit: true });
			}
			else if (what === "undo") {
				this.undo();
			}
		}

		openCanvas(command) {
			this.canvas ||= new window.CGDeskCanvas(this);
			if (command === "canvas" && this.canvas.active) return this.canvas.close();
			this.canvas.open();
			if (command !== "pinpage") return;
			// A Desk pin must use the Desk page even if the same paper is
			// open at a different page on the temporary board.
			const paper = this.canvas.selectedPaper();
			if (paper?.pdf) this.canvas.addPin(paper, this.pageOf(paper.id) + 1);
		}

		paperMenu(ids) {
			const paper = ids.length === 1 && this.app.byID.get(ids[0]);
			if (this.canvas?.active) return this.canvas.paperMenu(paper);
			return [
				{ separator: true },
				...(paper?.pdf ? [{ id: "desk:pinpage", label: "Pin This Page to Canvas" }] : []),
				{ id: "desk:frame", label: ids.length > 1 ? "Group These Items" : "Put in a New Group" }
			];
		}

		// ---------------------------------------------------------------- arranging
		arrangement(order) {
			return layouts.create(order, {
				papers: this.app.nodes,
				data: this.app.data,
				topics: order === "topic" ? this.app.topicClusters() : null,
				bounds: this.root?.getBoundingClientRect(),
				newID: uid
			});
		}

		applyArrangement(arrangement, { animate = true } = {}) {
			layouts.apply(this.desk, this.app.nodes, arrangement, note => this.noteHeight(note));
			if (!animate || !this.world) return;
			this.world.classList.add("moving");
			for (const n of this.nodes) this.place(n);
			for (const el of this.elCards.querySelectorAll(".new")) el.hidden = true;
			this.renderFrames();
			this.renderNotes();
			this.connections.clear();
			this.gLines.replaceChildren();
			this.gTop.replaceChildren();
			this.elLabels.replaceChildren();
			clearTimeout(this._arrangement);
			this._arrangement = setTimeout(() => {
				this.world.classList.remove("moving");
				this.renderLinks();
				this.loadVisibleSoon();
			}, 380);
			this.fit(true);
			this.app.save();
		}

		/** Sorts the desk. An arrangement made by hand is put aside first and can be brought back, also tomorrow. */
		arrange(by) {
			const desk = this.desk;
			if (by === "own" && !desk.own) return;
			this.pushUndo("cards", "notes", "frames", "labels", "arranged", "own");
			if (by === "own") {
				layouts.restore(desk);
				this.world.classList.add("moving");
				this.setData();
				clearTimeout(this._arrangement);
				this._arrangement = setTimeout(() => this.world.classList.remove("moving"), 380);
				this.fit(true);
				this.app.save();
				return;
			}
			// The initial subcollection layout can already contain user notes.
			if ((!desk.arranged || !desk.own) && Object.keys(desk.cards).length) desk.own = layouts.remember(desk);
			desk.arranged = by;
			// The line of descent is told by the citations: draw them all for it
			if (by === "depth" && this.app.state.layers.citation && !this.app.state.deskAll) {
				this.app.state.deskAll = true;
				this.app.renderSidebar();
			}
			this.applyArrangement(this.arrangement(by));
		}

		// ---------------------------------------------------------------- undo
		// Commit any open editor before recording the next independent change.
		pushUndo(...fields) {
			this.finishNote?.();
			this._nudged = null;
			this.history.record(this.desk, fields);
		}

		canUndo() {
			return this.history.canUndo();
		}

		undo() {
			this.cancelDrag?.();
			this.finishNote?.();
			this._nudged = null;
			const linkCount = this.desk.links.length;
			if (!this.history.undo(this.desk)) return;
			this.picked = null;
			this.world.classList.add("moving");
			if (this.desk.links.length !== linkCount) this.app.manualLinksChanged();
			else {
				this.app.buildManualLinks();
				this.setData();
				this.app.save();
			}
			clearTimeout(this._arrangement);
			this._arrangement = setTimeout(() => this.world.classList.remove("moving"), 380);
		}

		// ---------------------------------------------------------------- selection, search, hover
		selection() {
			if (!this.nodes) return;
			if (this.canvas?.active) return this.canvas.updateTools();
			const app = this.app, selected = app.selected, query = app.query;
			const near = new Set();
			if (selected.size) {
				for (const link of app.visibleLinks()) {
					if (selected.has(link.s)) near.add(link.t);
					if (selected.has(link.t)) near.add(link.s);
				}
			}
			for (const n of this.nodes) {
				const card = this.cards.get(n.id);
				card.classList.toggle("selected", selected.has(n.id));
				card.classList.toggle("dim", selected.size ? false : query ? !app.matches(n, query) : this.group ? n.g !== this.group : false);
				card.classList.toggle("focus", !selected.has(n.id) && selected.size > 0 && near.has(n.id));
			}
			if (app.state.deskAll) this.connections.paint();
			else this.renderLinks();
			if (this.viewport.t.k >= 1.5) for (const id of selected) this.sharpen(app.byID.get(id));
		}

		highlightGroup(key) {
			this.group = key;
			this.selection();
		}

		// ---------------------------------------------------------------- view
		bounds(nodes = this.nodes) {
			const boxes = nodes.filter(n => this.desk.cards[n.key]).map((n) => {
				const p = this.desk.cards[n.key];
				return { x0: p.x, y0: p.y, x1: p.x + CARD_WIDTH, y1: p.y + CARD_HEIGHT };
			});
			if (nodes === this.nodes) {
				for (const label of this.desk.labels || []) {
					if (![label.x, label.y, label.w].every(Number.isFinite)) continue;
					boxes.push({ x0: label.x, y0: label.y, x1: label.x + Math.max(CARD_WIDTH, label.w), y1: label.y + 52 });
				}
				for (const f of this.desk.frames) boxes.push({ x0: f.x, y0: f.y, x1: f.x + f.w, y1: f.y + f.h });
				for (const n of this.desk.notes) boxes.push({ x0: n.x, y0: n.y, x1: n.x + (n.w || NOTE_WIDTH), y1: n.y + this.noteHeight(n) });
			}
			if (!boxes.length) return { x0: 0, y0: 0, x1: 800, y1: 600 };
			return { x0: Math.min(...boxes.map(b => b.x0)), y0: Math.min(...boxes.map(b => b.y0)), x1: Math.max(...boxes.map(b => b.x1)), y1: Math.max(...boxes.map(b => b.y1)) };
		}

		fit(animate) {
			if (this.canvas?.active) return this.canvas.fit(animate);
			this.viewport.fit(this.bounds(), { animate, padding: 36, extendMin: true });
		}

		zoom(factor) {
			if (this.canvas?.active) return this.canvas.viewport.zoomBy(factor);
			this.viewport.zoomBy(factor);
		}

		centre(id) {
			if (this.canvas?.active) return this.canvas.findPaper(id);
			const n = this.app.byID.get(id);
			if (!n || !this.cards.has(id)) return;
			const p = this.pos(n);
			if (!this.viewport.shows({ x0: p.x, y0: p.y, x1: p.x + CARD_WIDTH, y1: p.y + CARD_HEIGHT }) || this.viewport.t.k < 0.35) this.viewport.centre(p.x + CARD_WIDTH / 2, p.y + CARD_HEIGHT / 2, { minZoom: 0.5 });
		}

		resized() {
			if (this.canvas?.active) return this.canvas.resized();
			this.noteTools?.place();
			if (!this.viewport.moved) this.fit(false);
			this.loadVisibleSoon();
		}

		transformed(transform) {
			this.world.style.transform = `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})`;
			this.noteTools?.place();
			this.world.style.setProperty("--k", transform.k);
			this.root.classList.toggle("small", transform.k < 0.62);
			this.root.classList.toggle("far", transform.k < 0.42);
			this.root.classList.toggle("veryfar", transform.k < 0.17);
			this.app.setZoom(transform.k);
			this.loadVisibleSoon();
			clearTimeout(this._remember);
			this._remember = setTimeout(() => {
				this.remember();
				this.app.save();
				if (transform.k >= 1.5) for (const id of this.app.selected) this.sharpen(this.app.byID.get(id));
			}, 350);
		}

		/** Native editors take precedence before the app forwards a key here. */
		key(event) {
			if (this.canvas?.active) return this.canvas.key(event);
			const modifier = event.metaKey || event.ctrlKey;
			const key = event.key.toLowerCase();
			if (modifier && key === "z") {
				this.undo();
				return true;
			}
			if ((key === "delete" || key === "backspace") && this.picked) return this.removePicked();
			const current = this.app.byID.get([...this.app.selected].pop());
			if ((key === "pagedown" || key === "pageup") && current) {
				this.flip(current, key === "pagedown" ? 1 : -1);
				return true;
			}
			if (modifier) return false;
			if (!event.altKey && (key === "n" || (key === "g" && this.app.selected.size))) {
				this.command(key === "n" ? "note" : "frame");
				return true;
			}
			return this.handleArrow(event, current);
		}

		handleArrow(event, current) {
			const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
			if (!direction || !this.nodes.length) return false;
			if (document.activeElement !== this.root && document.activeElement !== document.body) return false;

			if (event.altKey) this.nudgeSelection(direction, event.shiftKey ? 120 : 24);
			else {
				const next = this.nearestCard(current, direction);
				if (next) this.app.select([next.id], { centre: true, add: event.shiftKey });
			}
			return true;
		}

		// Repeated arrow presses form one undo step until the user pauses.
		nudgeSelection([dx, dy], step) {
			const chosen = this.selectedCards();
			if (!chosen.length) return;
			if (!this._nudged || Date.now() - this._nudged > 1200) this.pushUndo("cards", "arranged");
			this._nudged = Date.now();
			for (const paper of chosen) {
				const { x, y } = this.pos(paper);
				this.moveCard(paper, x + dx * step, y + dy * step);
				this.cards.get(paper.id).querySelector(".new").hidden = true;
			}
			this.finishMove();
		}

		nearestCard(current, [horizontal, vertical]) {
			if (!current || !this.cards.has(current.id)) {
				return this.nodes.slice().sort((a, b) => this.pos(a).y - this.pos(b).y || this.pos(a).x - this.pos(b).x)[0];
			}

			// Prefer a nearby card directly ahead over a closer diagonal card.
			const origin = this.pos(current);
			let next = null, best = Infinity;
			for (const paper of this.nodes) {
				if (paper === current) continue;
				const dx = this.pos(paper).x - origin.x, dy = this.pos(paper).y - origin.y;
				const along = dx * horizontal + dy * vertical;
				const across = Math.abs(dx * vertical) + Math.abs(dy * horizontal);
				if (along <= 0 || across > along * 2) continue;
				const score = along + across * 3;
				if (score < best) {
					best = score;
					next = paper;
				}
			}
			return next;
		}

		/** Where an item is on the screen: for a menu opened from the keyboard. */
		anchor(id) {
			if (this.canvas?.active) return this.canvas.anchor(id);
			const card = this.cards.get(id);
			if (!card) return null;
			const r = card.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 60) };
		}
	}

	window.CGDeskView = DeskView;
})();
