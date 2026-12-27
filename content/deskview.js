/* The Desk displays papers as cards on a table.
 *
 * Every paper is a card showing a page of its PDF (rendered here, without privileges, by the pdf.js
 * that ships with Zotero; cached by the plugin as a JPEG). Cards are moved freely, linked by hand,
 * framed into named groups and annotated with notes; the relations Zotero and the citation data
 * know about are drawn as layers over the arrangement. Everything on the desk is kept per collection.
 */

/* global CGAnalysis, CGViewport */

(function () {
	"use strict";

	const CARD_WIDTH = 160;  // Card width
	const PAGE_HEIGHT = 214;  // Page height
	const CARD_HEIGHT = 268;  // Card height, including caption
	const MAX_UNDO_STEPS = 40;
	const MAX_UNDO_LENGTH = 8 * 1024 * 1024; // UTF-16 code units across snapshots
	const NOTE_WIDTH = 180;
	const NOTE_MIN_HEIGHT = 157;
	const NS = "http://www.w3.org/2000/svg";
	const PALETTE = ["--tag-blue", "--tag-orange", "--tag-green", "--tag-red", "--tag-purple", "--tag-yellow", "--tag-teal", "--tag-magenta", "--tag-gray", "--tag-plum", "--tag-indigo"];
	const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	const uid = () => Math.random().toString(36).slice(2, 10);
	const ARROW = { left: "<path d='m12 5-5 5 5 5'/>", right: "<path d='m8 5 5 5-5 5'/>" };
	const chevron = d => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${ARROW[d]}</svg>`;

	// ================================================================== page images
	let pdfEngine; // One module and worker URL per tab, shared across view changes.
	class Pages {
		constructor(host) {
			this.host = host;
			this.urls = new Map();      // file version + page -> thumbnail
			this.docs = new Map();      // file version -> open PDF
			this.opening = new Map();   // share an in-flight PDF read between jobs
			this.loading = new Set();   // pdf.js loading tasks still starting a worker
			this.inUse = new Map();
			this.queue = [];
			this.running = 0;
			this.closed = false;
		}

		/** A view change retires its work, including any response still in flight. */
		destroy() {
			this.closed = true;
			for (const job of this.queue) job.resolve(null);
			this.queue.length = 0;
			for (const { url } of this.urls.values()) URL.revokeObjectURL(url);
			this.urls.clear();
			for (const doc of this.docs.values()) this.closeDocument(doc);
			this.docs.clear();
			for (const task of this.loading) this.closeDocument(task);
			this.loading.clear();
		}

		async closeDocument(doc) {
			// A tab may be closed while pdf.js is already tearing down its worker.
			try {
				await doc.destroy();
			}
			catch {
				// Worker already closed.
			}
		}

		/** Keep the last 100 pages and any others still visible. Revoking a URL
		 * before its image finishes decoding can leave a blank sheet. */
		prune() {
			this.queue = this.queue.filter(job => {
				if (job.current()) return true;
				job.resolve(null);
				return false;
			});
			if (this.urls.size <= 100) return;
			const displayed = new Set([...document.querySelectorAll(".sheet img")].map(img => img.src));
			for (const [key, { url }] of this.urls) {
				if (this.urls.size <= 100) break;
				if (displayed.has(url)) continue;
				this.urls.delete(key);
				URL.revokeObjectURL(url);
			}
		}

		/** Thumbnails, zoomed pages and page counts share the same two slots.
		 * Give a selected sheet priority over pending off-screen thumbnails. */
		schedule(load, current, priority = false) {
			if (this.closed) return Promise.resolve(null);
			return new Promise((resolve, reject) => {
				const job = { load, current, resolve, reject };
				if (priority) this.queue.unshift(job);
				else this.queue.push(job);
				this.pump();
			});
		}

		pump() {
			while (this.running < 2 && this.queue.length) {
				const job = this.queue.shift();
				if (!job.current()) {
					job.resolve(null);
					continue;
				}
				this.running++;
				job.load().then(job.resolve, job.reject).finally(() => {
					this.running--;
					this.pump();
				});
			}
			if (!this.running) this.prune();
		}

		async version(id) {
			const version = await this.host.pdfVersion(id);
			if (!version || this.closed) throw new Error("PDF unavailable");
			return version;
		}

		async thumbnail(id, page, version, current, regenerate = false) {
			const key = version + ":" + page;
			const known = this.urls.get(key);
			if (known) {
				this.urls.delete(key);
				this.urls.set(key, known);
				return known;
			}
			const cached = regenerate ? null : await this.host.thumb(id, page, version);
			if (!current()) return null;
			let blob, pages;
			if (cached) {
				blob = new Blob([cached], { type: "image/jpeg" });
			}
			else {
				const canvas = await this.withDocument(id, version, doc => {
					if (!current()) return null;
					pages = doc.numPages;
					page = Math.min(page, pages);
					return this.render(doc, page, 360);
				});
				if (!canvas || !current()) return null;
				blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
				if (!blob) throw new Error("Could not encode the PDF page");
				const bytes = new Uint8Array(await blob.arrayBuffer());
				if (!current()) return null;
				this.host.saveThumb(id, page, bytes, version).catch(() => {});
			}
			// A second request can finish encoding the same page while we wait.
			const actual = version + ":" + page;
			if (this.urls.has(actual)) return this.urls.get(actual);
			const result = { url: URL.createObjectURL(blob), pages, page, key: actual };
			this.urls.set(actual, result);
			return result;
		}

		async render(doc, page, width) {
			const pdfPage = await doc.getPage(Math.max(1, Math.min(doc.numPages, page)));
			const size = pdfPage.getViewport({ scale: 1 });
			// An unusually tall scan must not allocate an unbounded canvas.
			const scale = Math.min(width / size.width, 4096 / size.height);
			if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid PDF page size");
			const viewport = pdfPage.getViewport({ scale });
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(viewport.width));
			canvas.height = Math.max(1, Math.round(viewport.height));
			await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
			return canvas;
		}

		async doc(id, version) {
			const known = this.docs.get(version);
			if (known) {
				this.docs.delete(version);
				this.docs.set(version, known);
				return known;
			}
			if (!this.opening.has(version)) {
				const opening = this.open(id, version).finally(() => this.opening.delete(version));
				this.opening.set(version, opening);
			}
			return this.opening.get(version);
		}

		async open(id, version) {
			const lib = await this.engine();
			if (this.closed) throw new Error("Desk closed");
			const pdf = await this.host.pdf(id);
			if (!pdf || this.closed || pdf.version !== version) throw new Error("PDF changed while opening");
			const task = lib.getDocument({ data: pdf.bytes, isEvalSupported: false });
			this.loading.add(task);
			try {
				const doc = await task.promise;
				if (this.closed) throw new Error("Desk closed");
				this.docs.set(version, doc);
				return doc;
			}
			catch (error) {
				if (!this.closed) this.closeDocument(task);
				throw error;
			}
			finally {
				this.loading.delete(task);
			}
		}

		/** A slow page in the other render slot may still need the oldest document. */
		async withDocument(id, version, read) {
			this.inUse.set(version, (this.inUse.get(version) || 0) + 1);
			try {
				const doc = await this.doc(id, version);
				if (this.closed) return null;
				return await read(doc);
			}
			finally {
				const count = this.inUse.get(version) - 1;
				if (count) this.inUse.set(version, count);
				else this.inUse.delete(version);
				for (const [key, doc] of this.docs) {
					if (this.docs.size <= 3) break;
					if (this.inUse.has(key)) continue;
					this.docs.delete(key);
					this.closeDocument(doc);
				}
			}
		}

		/** Load Zotero's own pdf.js once. The browser releases its worker URL on tab close. */
		engine() {
			if (!pdfEngine) {
				pdfEngine = (async () => {
					const src = await this.host.pdfLib();
					const url = URL.createObjectURL(new Blob([src.lib], { type: "text/javascript" }));
					try {
						const lib = await import(url);
						lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src.worker], { type: "text/javascript" }));
						return lib;
					}
					finally {
						URL.revokeObjectURL(url);
					}
				})().catch(error => {
					pdfEngine = null;
					throw error;
				});
			}
			return pdfEngine;
		}
	}

	// ================================================================== the desk
	class DeskView {
		constructor(app) {
			this.app = app;
			this.pages = new Pages(app.host);
			this.cards = new Map();      // item ID -> element
			this.noteElements = new Map();
			this.zoteroNotes = new Map(); // Only links, never these previews, go into the saved layout.
			this.noteRequests = new WeakMap();
			this.undoStack = [];
			this.undoLength = 0;
			this.picked = null;          // { type: "note" | "frame" | "link", id }
			this.group = null;
		}

		get desk() {
			return this.app.state.desk;
		}

		// ---------------------------------------------------------------- life cycle
		mount(stage) {
			if (this.pages.closed) this.pages = new Pages(this.app.host);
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
			if (this.canvas?.active) this.canvas.close();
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
			this.zoteroNotes.clear();
			this.noteRequests = new WeakMap();
			this.pinRequest = null;
			this.links = [];
			this.paths = [];
			this.nodes = null;
			this.source = null;
		}

		isBackground(target) {
			return target === this.root || target === this.world || target === this.elCards || target === this.elFrames || target === this.elNotes || target.classList.contains("frame");
		}

		remember() {
			if (!this.viewport) return;
			const t = this.viewport.t;
			this.desk.transform = this.viewport.moved ? [Math.round(t.x), Math.round(t.y), Math.round(t.k * 1000) / 1000] : null;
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
			const saved = desk.transform;
			if (first && saved) {
				this.viewport.set({ x: saved[0], y: saved[1], k: saved[2] });
				this.viewport.moved = true;
			}
			else if (first || !this.viewport.moved) {
				this.fit(false);
			}
			this.loadVisibleSoon();
		}

		makeCard(n) {
			const card = document.createElement("div");
			card.className = "card";
			card.dataset.item = n.id;
			card.innerHTML = `<div class="page"><div class="sheet"></div>
				<div class="flip"><button class="prev" title="Previous Page (Page Up)" aria-label="Previous Page">${chevron("left")}</button><span class="pn"></span><button class="next" title="Next Page (Page Down)" aria-label="Next Page">${chevron("right")}</button></div></div>
				<span class="handle" title="Drag to another paper to link the two"></span><span class="new" hidden title="New in this collection"></span>
				<div class="cap"></div>`;
			this.elCards.appendChild(card);
			card.addEventListener("pointerdown", e => this.cardDown(e, n));
			card.addEventListener("dblclick", (e) => {
				if (!e.target.closest(".flip, .handle")) this.app.command("open", n.id);
			});
			card.addEventListener("contextmenu", e => this.app.paperMenu(e, n.id));
			card.querySelector(".prev").addEventListener("click", (e) => { e.stopPropagation(); this.flip(n, -1); });
			card.querySelector(".next").addEventListener("click", (e) => { e.stopPropagation(); this.flip(n, 1); });
			for (const b of card.querySelectorAll(".flip button")) b.addEventListener("pointerdown", e => e.stopPropagation());
			card.querySelector(".handle").addEventListener("pointerdown", e => this.linkDrag(e, n));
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
			if (refreshNotes) this.refreshNoteLinks();
			this.refreshCaptions();
			for (const n of this.nodes) {
				const card = this.cards.get(n.id), p = this.pos(n);
				card.style.setProperty("--c", n.c);
				card.querySelector(".new").hidden = !p.fresh;
				card.querySelector(".flip").hidden = !n.pdf;
				this.paintPageNumber(n);
				const sheet = card.querySelector(".sheet");
				if (!n.pdf && (sheet.dataset.kind !== "typeset" || sheet._source !== revision)) {
					sheet._source = revision;
					sheet._request = null;
					delete sheet.dataset.page;
					delete sheet.dataset.sharp;
					this.typeset(n, sheet, "No PDF attached");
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
			if (!this.root.isConnected) return;
			const far = this.root.classList.contains("veryfar");
			const r = this.root.getBoundingClientRect(), { x, y, k } = this.viewport.t;
			const margin = 300;
			for (const n of this.nodes) {
				if (!n.pdf) continue;
				const p = this.pos(n);
				const sx = p.x * k + x, sy = p.y * k + y;
				if (far || sx + CARD_WIDTH * k < -margin || sx > r.width + margin || sy + PAGE_HEIGHT * k < -margin || sy > r.height + margin) {
					const sheet = this.cards.get(n.id).querySelector(".sheet");
					sheet._request = null;
					if (sheet.dataset.kind === "image") {
						sheet.replaceChildren();
						delete sheet.dataset.page;
						delete sheet.dataset.kind;
						delete sheet.dataset.sharp;
					}
					continue;
				}
				this.showPage(n);
			}
			this.pages.prune();
		}

		async showPage(n, regenerate = false) {
			const card = this.cards.get(n.id);
			if (!card || !n.pdf) return;
			const p = this.pos(n), page = p.page || 1;
			const sheet = card.querySelector(".sheet");
			const revision = this.generation();
			if (sheet._source === revision && sheet.dataset.page === String(page)) return;
			if (sheet._request?.page === page && sheet._request.revision === revision) return;
			const pages = this.pages;
			const request = sheet._request = { page, revision };
			const current = () => !pages.closed && sheet._request === request && this.cards.get(n.id) === card
				&& this.generation() === revision && this.desk.cards[n.key] === p && (p.page || 1) === page;
			try {
				const result = await pages.schedule(async () => {
					const version = await pages.version(n.id);
					if (!current()) return null;
					if (p.version !== version) {
						delete p.n;
						p.version = version;
						delete sheet.dataset.sharp;
					}
					return pages.thumbnail(n.id, page, version, current, regenerate);
				}, current, this.app.selected.has(n.id));
				if (!result || !current()) return;
				if (result.pages && (p.n !== result.pages || result.page !== page)) {
					p.n = result.pages;
					p.page = result.page;
					this.app.save();
				}
				sheet._source = revision;
				sheet.dataset.kind = "image";
				sheet.dataset.page = String(result.page);
				sheet.innerHTML = `<img alt="" draggable="false" src="${result.url}">`;
				const image = sheet.firstElementChild;
				image.onerror = () => {
					// JPEG markers alone cannot prove the whole image decodes. A
					// broken cache entry gets one fresh render from the PDF.
					if (pages.closed || this.cards.get(n.id) !== card || image !== sheet.firstElementChild
						|| this.generation() !== revision || (p.page || 1) !== result.page || sheet._request) return;
					if (pages.urls.get(result.key) === result) {
						pages.urls.delete(result.key);
						URL.revokeObjectURL(result.url);
					}
					delete sheet.dataset.page;
					delete sheet.dataset.sharp;
					this.typeset(n, sheet, "The PDF could not be shown");
					if (!regenerate) this.showPage(n, true);
				};
				delete sheet.dataset.sharp;
				this.paintPageNumber(n);
				if (this.viewport.t.k >= 1.5 && this.app.selected.has(n.id)) this.sharpen(n);
			}
			catch {
				if (!current()) return;
				// Never show a previous PDF or page underneath a new caption.
				delete p.n;
				delete sheet.dataset.page;
				delete sheet.dataset.sharp;
				this.typeset(n, sheet, "The PDF could not be shown");
				this.paintPageNumber(n);
				this.app.host.log(`Could not show page ${page} of item ${n.id}`);
			}
			finally {
				if (sheet._request === request) sheet._request = null;
			}
		}

		/** Zoomed in on a selected card: render its page large enough to read. */
		async sharpen(n) {
			const card = n && this.cards.get(n.id);
			if (!card || !n.pdf) return;
			const p = this.pos(n), page = p.page || 1;
			const width = Math.min(1800, Math.round(CARD_WIDTH * this.viewport.t.k * (window.devicePixelRatio || 1)));
			const sheet = card.querySelector(".sheet");
			const revision = this.generation();
			if (sheet._source !== revision) return;
			const key = `${revision}:${page}:${width}`;
			if (sheet.dataset.page !== String(page) || sheet.dataset.sharp === key || width < 420) return;
			sheet.dataset.sharp = key;
			const pages = this.pages;
			const current = () => !pages.closed && this.cards.get(n.id) === card && this.app.selected.has(n.id)
				&& this.generation() === revision && sheet.dataset.sharp === key
				&& this.desk.cards[n.key] === p && (p.page || 1) === page;
			try {
				const canvas = await pages.schedule(() => pages.withDocument(n.id, p.version, doc =>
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

		async flip(n, by) {
			if (!n.pdf || !this.cards.has(n.id)) return;
			const p = this.pos(n);
			const pages = this.pages;
			const revision = this.generation();
			const current = () => !pages.closed && this.generation() === revision
				&& this.cards.has(n.id) && this.desk.cards[n.key] === p;
			if (!p.n) {
				try {
					const count = await pages.schedule(async () => {
						const version = await pages.version(n.id);
						return pages.withDocument(n.id, version, doc => ({ pages: doc.numPages, version }));
					}, current, true);
					if (!count || !current()) return;
					p.version = count.version;
					p.n = count.pages;
					this.paintPageNumber(n);
				}
				catch {
					if (current()) this.showPage(n);
					return;
				}
			}
			const page = Math.max(1, Math.min(p.n, (p.page || 1) + by));
			if (page === (p.page || 1)) return;
			p.page = page;
			const sheet = this.cards.get(n.id).querySelector(".sheet");
			delete sheet.dataset.sharp;
			this.paintPageNumber(n);
			this.app.save();
			this.showPage(n);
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

		cardDown(e, n) {
			if (e.button !== 0 || e.target.closest(".flip, .handle")) return;
			e.stopPropagation();
			this.root.focus({ preventScroll: true });
			const app = this.app;
			const add = e.shiftKey || e.metaKey || e.ctrlKey;
			const wasSelected = app.selected.has(n.id);
			if (!wasSelected && !add) app.select([n.id]);
			this.pick(null, { keepPapers: true });
			const start = { x: e.clientX, y: e.clientY };
			let moving = null;
			const move = (ev) => {
				const dx = (ev.clientX - start.x) / this.viewport.t.k, dy = (ev.clientY - start.y) / this.viewport.t.k;
				if (!moving) {
					if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
					if (!app.selected.has(n.id)) app.select([n.id], { add });
					this.pushUndo("cards", "arranged");
					moving = [...app.selected].map(id => app.byID.get(id)).filter(m => this.cards.has(m.id)).map(m => ({ m, x: this.pos(m).x, y: this.pos(m).y }));
					for (const { m } of moving) this.cards.get(m.id).classList.add("dragging");
				}
				for (const { m, x, y } of moving) {
					const p = this.pos(m);
					p.x = Math.round(x + dx);
					p.y = Math.round(y + dy);
					delete p.fresh;
					this.place(m);
				}
				this.renderLinks();
			};
			const up = (event) => {
				if (moving) {
					for (const { m } of moving) {
						this.cards.get(m.id).classList.remove("dragging");
						this.cards.get(m.id).querySelector(".new").hidden = true;
					}
					this.desk.arranged = null;
					this.renderFrames();
					this.app.save();
				}
				else if (!event) return;
				else if (add) app.select([n.id], { add: true });
				else if (wasSelected && app.selected.size > 1) app.select([n.id]);
			};
			this.trackDrag(e.pointerId, move, up);
		}

		/** Shift + drag on the desk selects the cards under the rectangle. */
		backgroundDown(e) {
			if (e.button !== 0 || !e.shiftKey || !this.isBackground(e.target)) return;
			const r = this.root.getBoundingClientRect();
			const start = { x: e.clientX - r.left, y: e.clientY - r.top };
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
			this.trackDrag(e.pointerId, move, up);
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
			const app = this.app;
			// A desk is for looking at the papers: of the relations the data knows, only those of the selected
			// papers are drawn (all of them if the user asks for it); links drawn by hand are always there
			const sel = app.selected, all = app.state.deskAll;
			this.links = app.visibleLinks().filter(l => this.cards.has(l.s) && this.cards.has(l.t) && (all || l.kind === "manual" || sel.has(l.s) || sel.has(l.t)));
			this.gLines.replaceChildren();
			this.gTop.replaceChildren();
			this.elLabels.replaceChildren();
			this.paths = [];
			const rows = new Map();
			for (const l of this.links) {
				const a = this.centreOf(l.source), b = this.centreOf(l.target);
				const p0 = this.edgePoint(l.source, b.x, b.y), p1 = this.edgePoint(l.target, a.x, a.y, l.kind === "citation" ? 8 : 5);
				const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
				const bend = Math.min(28, len * 0.1) * (l.kind === "citation" ? 1 : -1);
				const mx = (p0.x + p1.x) / 2 - dy / len * bend, my = (p0.y + p1.y) / 2 + dx / len * bend;
				const d = `M${p0.x},${p0.y} Q${mx},${my} ${p1.x},${p1.y}`;
				const path = document.createElementNS(NS, "path");
				path.setAttribute("class", `link ${l.kind}`);
				path.setAttribute("d", d);
				if (l.kind === "citation") path.setAttribute("marker-end", "url(#desk-arrow)");
				(l.kind === "manual" ? this.gTop : this.gLines).appendChild(path);
				this.paths.push(path);
				if (l.kind !== "manual") continue;
				const hit = document.createElementNS(NS, "path");
				hit.setAttribute("class", "hit");
				hit.setAttribute("d", d);
				hit.addEventListener("pointerdown", (e) => {
					e.stopPropagation();
					this.pick({ type: "link", id: l.id });
				});
				hit.addEventListener("dblclick", () => this.editLinkLabel(l.id));
				this.gTop.appendChild(hit);
				const label = document.createElement("div");
				label.className = "linklabel";
				label.dataset.link = l.id;
				label.hidden = !l.label;
				label.textContent = l.label;
				label.title = l.label || "";
				const lx = (p0.x + 2 * mx + p1.x) / 4, half = Math.min(220, (7.2 * (l.label || "").length + 20) / 2);
				let ly = (p0.y + 2 * my + p1.y) / 4;
				if (l.label) {
					// Only the neighbouring rows can overlap this label.
					const overlaps = b => Math.abs(b.x - lx) < b.half + half && Math.abs(b.y - ly) < 22;
					let row = Math.floor(ly / 24);
					while (rows.get(row - 1)?.some(overlaps) || rows.get(row)?.some(overlaps) || rows.get(row + 1)?.some(overlaps)) {
						ly += 24;
						row++;
					}
					if (!rows.has(row)) rows.set(row, []);
					rows.get(row).push({ x: lx, y: ly, half });
				}
				label.style.left = `${lx}px`;
				label.style.top = `${ly}px`;
				label.addEventListener("pointerdown", (e) => {
					e.stopPropagation();
					if (!e.target.isContentEditable) this.pick({ type: "link", id: l.id });
				});
				label.addEventListener("dblclick", () => this.editLinkLabel(l.id));
				this.elLabels.appendChild(label);
			}
			this.paintLinks();
		}

		paintLinks() {
			const sel = this.app.selected;
			for (const [index, l] of (this.links || []).entries()) {
				const cl = this.paths[index].classList;
				const touches = sel.has(l.s) || sel.has(l.t);
				cl.toggle("in", l.kind === "citation" && sel.has(l.t));
				cl.toggle("out", l.kind === "citation" && sel.has(l.s) && !sel.has(l.t));
				cl.toggle("lit", l.kind !== "citation" && l.kind !== "manual" && touches);
				cl.toggle("dim", l.kind !== "manual" && sel.size > 0 && !touches);
				cl.toggle("sel", l.kind === "manual" && !!this.picked && this.picked.type === "link" && this.picked.id === l.id);
			}
			for (const label of this.elLabels.children) label.classList.toggle("sel", !!this.picked && this.picked.type === "link" && this.picked.id === label.dataset.link);
		}

		/** Dragging the green handle of a card to another card links the two. */
		linkDrag(e, n) {
			if (e.button !== 0) return;
			e.stopPropagation();
			e.preventDefault();
			const line = document.createElementNS(NS, "path");
			line.setAttribute("class", "link manual");
			this.gTop.appendChild(line);
			const r = this.root.getBoundingClientRect();
			let target = null;
			const over = ev => {
				const hit = document.elementFromPoint(ev.clientX, ev.clientY);
				const card = hit && hit.closest ? hit.closest(".card") : null;
				return card && card.dataset.item !== n.id ? card : null;
			};
			const move = (ev) => {
				const w = this.viewport.toWorld(ev.clientX - r.left, ev.clientY - r.top);
				const p0 = this.edgePoint(n, w.x, w.y);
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
				if (event) this.addLink(n.id, target.dataset.item, { edit: true });
			};
			this.trackDrag(e.pointerId, move, up);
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
			for (const [index, f] of this.desk.frames.entries()) {
				const el = document.createElement("div");
				el.className = "frame";
				el.dataset.id = f.id;
				Object.assign(el.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
				if (f.colour) el.style.setProperty("--c", `var(${f.colour})`);
				const inside = counts[index];
				el.innerHTML = `<div class="ft" title="Drag to move the group with its papers; double-click to rename"><span class="name">${esc(f.title)}</span><span class="cnt">${inside || ""}</span></div><div class="grip"></div>`;
				el.classList.toggle("sel", !!this.picked && this.picked.type === "frame" && this.picked.id === f.id);
				const title = el.firstChild;
				title.addEventListener("pointerdown", e => this.frameDown(e, f, el));
				title.addEventListener("dblclick", () => this.editText(title.querySelector(".name"), f, "title"));
				el.querySelector(".grip").addEventListener("pointerdown", e => this.frameResize(e, f, el));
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

		frameDown(e, f, el) {
			if (e.button !== 0 || e.target.isContentEditable) return;
			e.stopPropagation();
			this.pick({ type: "frame", id: f.id });
			const start = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y };
			let content = null;
			const move = (ev) => {
				const dx = (ev.clientX - start.x) / this.viewport.t.k, dy = (ev.clientY - start.y) / this.viewport.t.k;
				if (!content) {
					if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
					this.pushUndo("frames", "notes", "cards", "arranged");
					const notes = this.desk.notes.filter(n => this.containsCentre(f, n, n.w || NOTE_WIDTH, this.noteHeight(n)));
					content = {
						cards: this.cardsInside(f).map(n => ({ n, x: this.pos(n).x, y: this.pos(n).y })),
						notes: notes.map(n => ({ n, x: n.x, y: n.y }))
					};
				}
				f.x = Math.round(start.fx + dx);
				f.y = Math.round(start.fy + dy);
				el.style.left = `${f.x}px`;
				el.style.top = `${f.y}px`;
				for (const c of content.cards) {
					Object.assign(this.pos(c.n), { x: Math.round(c.x + dx), y: Math.round(c.y + dy) });
					this.place(c.n);
				}
				for (const c of content.notes) this.moveNote(c.n, c.x + dx, c.y + dy);
				this.renderLinks();
			};
			const up = () => {
				if (content) {
					this.desk.arranged = null;
					this.app.save();
				}
			};
			this.trackDrag(e.pointerId, move, up);
		}

		frameResize(e, f, el) {
			e.stopPropagation();
			this.pushUndo("frames");
			const start = { x: e.clientX, y: e.clientY, w: f.w, h: f.h };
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
			this.trackDrag(e.pointerId, move, up);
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
				if (field === "title") this.renderFrames();
				else if (field === "label") {
					this.app.buildManualLinks();
					this.renderLinks();
				}
				else {
					// Keep the paper button under the pointer if clicking it ended the edit.
					window.CGDeskNotes.render(el, object);
				}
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

		// ---------------------------------------------------------------- notes
		selectedNoteID() {
			return this.picked?.type === "note" ? this.picked.id : null;
		}

		goToNote(id) {
			if (this.canvas?.active) this.canvas.close();
			const note = this.desk.notes.find(entry => entry.id === id);
			if (!note) return false;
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

		async followNote(note, button) {
			this.finishNote?.();
			const papers = note.paperKeys.map(key => this.app.byKey.get(key)).filter(Boolean);
			if (!papers.length) return;
			let id = papers[0].id;
			if (papers.length > 1) {
				const rect = button.getBoundingClientRect();
				const items = papers.map(paper => this.notePaperItem(paper.id, paper));
				id = await this.app.host.menu(items, rect.left, rect.bottom);
			}
			if (!id || !button.isConnected || !this.app.byID.has(id)) return;
			this.pick({ type: "note", id: note.id });
			this.app.goToPaper(id);
		}

		notePaperItem(id, paper) {
			if (!paper) return { id, label: "Paper outside this view" };
			const label = `${paper.label} · ${paper.title}`.replace(/\s+/g, " ");
			return { id, itemType: paper.type, label: label.length > 86 ? label.slice(0, 85) + "…" : label };
		}

		/** A pin is a stable reference. The note body always belongs to Zotero. */
		async pinZoteroNote(paper, source, { record = true } = {}) {
			const request = {};
			this.pinRequest = request;
			const data = await this.app.host.deskNote(paper.id, source.key);
			// A refresh replaces the selection Set, while a modifier-click can
			// mutate it in place. Check the actual paper before taking focus.
			const selected = this.app.selected;
			if (request !== this.pinRequest || this.app.view !== this || selected.size !== 1 || !selected.has(paper.id) ||
				this.app.byID.get(paper.id)?.key !== paper.key) return;
			if (!data || data.key !== source.key) throw new Error("This Zotero note is no longer attached to the paper.");
			let note = this.desk.notes.find(n => n.zoteroKey === source.key && n.paperKeys?.[0] === paper.key);
			if (!note) {
				this.pushUndo("notes");
				note = {
					id: uid(), zoteroKey: source.key, paperKeys: [paper.key],
					...this.notePosition(paper, null, PAGE_HEIGHT), w: NOTE_WIDTH, colour: "sky"
				};
				this.desk.notes.push(note);
				this.app.save();
			}
			if (record) this.app.navigation.remember({ note: note.id });
			this.noteRequests.delete(note);
			this.zoteroNotes.set(note.id, data);
			this.renderNotes();
			this.goToNote(note.id);
			this.app.navigation.update();
		}

		setNotePaper(button, paper) {
			button.dataset.paperKey = paper.key;
			button.textContent = paper.label;
			button.insertAdjacentHTML("afterbegin", this.app.typeIcon(paper));
			button.title = `Go to ${paper.title}`;
		}

		// Metadata can change while a sticky note is being edited. Refresh
		// its shortcut without replacing the editor or disturbing the caret.
		refreshNoteLinks() {
			for (const [note, element] of this.noteElements) {
				const button = element.querySelector(".note-paper[data-paper-key]");
				const paper = button && this.app.byKey.get(button.dataset.paperKey);
				if (paper) this.setNotePaper(button, paper);
				if (note.zoteroKey) this.refreshZoteroNote(note);
			}
		}

		// Track the link, since a colour change or another note being added
		// can replace its DOM element while Zotero is reading the note.
		async refreshZoteroNote(note) {
			const paper = this.app.byKey.get(note.paperKeys?.[0]);
			const request = {};
			this.noteRequests.set(note, request);
			let data;
			try {
				if (paper) data = await this.app.host.deskNote(paper.id, note.zoteroKey);
			}
			catch {
				// A tab, paper or note may have been removed during the lookup.
			}
			if (this.noteRequests.get(note) !== request) return;
			this.noteRequests.delete(note);
			const element = this.noteElements.get(note);
			if (!element) return;
			if (data && data.key === note.zoteroKey) this.zoteroNotes.set(note.id, data);
			else this.zoteroNotes.delete(note.id);
			this.paintZoteroNote(note, element);
		}

		paintZoteroNote(note, element) {
			const data = this.zoteroNotes.get(note.id);
			const open = element.querySelector(".note-open");
			open.disabled = !data;
			open.title = data ? "Open in Zotero" : "This note is no longer available for this paper";
			const text = element.querySelector(".note-text");
			text.textContent = data ? data.text || data.title : "Note unavailable";
			const expand = element.querySelector(".note-expand");
			expand.hidden = !data || (!note.expanded && text.scrollHeight <= text.clientHeight);
		}

		async openZoteroNote(note) {
			const data = this.zoteroNotes.get(note.id);
			const paper = this.app.byKey.get(note.paperKeys?.[0]);
			if (!paper || !data) return;
			try {
				await this.app.navigatePaper(paper.id, "note", data.id);
			}
			catch {
				if (this.noteElements.has(note)) this.refreshZoteroNote(note);
			}
		}

		zoteroNoteControls(note, element) {
			const open = document.createElement("button");
			open.className = "note-open";
			open.textContent = "Zotero note";
			open.onclick = () => this.openZoteroNote(note);
			element.appendChild(open);
			const expand = document.createElement("button");
			expand.className = "note-expand";
			const update = () => {
				element.classList.toggle("expanded", !!note.expanded);
				expand.setAttribute("aria-expanded", !!note.expanded);
				expand.textContent = note.expanded ? "Show less" : "Show more";
			};
			expand.onclick = () => {
				note.expanded = !note.expanded;
				update();
				this.app.save();
			};
			update();
			element.appendChild(expand);
		}

		async noteMenu(event, note) {
			event.preventDefault();
			if (event.target.isContentEditable) return;
			this.finishNote?.();
			const keys = note.paperKeys || [];
			const attached = new Set(keys);
			const additions = [...this.app.selected].map(id => this.app.byID.get(id)).filter(n => n && !attached.has(n.key));
			const items = [
				note.zoteroKey ? { id: "open", label: "Open in Zotero", disabled: !this.zoteroNotes.has(note.id) }
					: { id: "edit", label: "Edit Note" },
				...window.CGDeskNotes.appearanceMenu(note)
			];
			if (!note.zoteroKey) {
				items.push({ separator: true },
					{ id: "add", label: additions.length > 1 ? `Link to ${additions.length} Selected Papers` : "Link to Selected Paper", disabled: !additions.length });
				if (keys.length === 1) items.push({ id: "clear", label: "Unlink Paper" });
				else if (keys.length) {
					const remove = keys.map(key => this.notePaperItem(key, this.app.byKey.get(key)));
					items.push({ label: "Unlink Paper", items: remove }, { id: "clear", label: "Unlink All Papers" });
				}
			}
			items.push({ separator: true }, { id: "remove", label: "Remove from Desk" });
			const anchor = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
			const choice = await this.app.host.menu(items, anchor?.left ?? event.clientX, anchor?.bottom ?? event.clientY);
			if (!choice || this.app.view !== this || !this.noteElements.has(note)) return;
			if (choice === "open") return this.openZoteroNote(note);
			if (choice === "remove") {
				this.pick({ type: "note", id: note.id });
				return this.removePicked();
			}
			if (choice === "edit") {
				this.app.goToNote(note.id);
				this.editText(this.noteElements.get(note).firstChild, note, "text", { multiline: true });
				return;
			}
			if (choice === "add" && additions.some(n => !this.app.selected.has(n.id) || !this.app.byKey.has(n.key))) return;
			this.pushUndo("notes");
			const [field, value] = choice.split(":");
			if (field === "colour" || field === "size") note[field] = value;
			else if (choice === "add") note.paperKeys = keys.concat(additions.map(n => n.key));
			else if (choice === "clear") delete note.paperKeys;
			else note.paperKeys = keys.filter(key => key !== choice);
			this.renderNotes();
			this.app.renderStatus();
			this.app.save();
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

		renderNotes({ refresh = false } = {}) {
			this.finishNote?.();
			this.elNotes.replaceChildren();
			this.noteElements.clear();
			const pinned = new Set(this.desk.notes.filter(note => note.zoteroKey).map(note => note.id));
			for (const id of this.zoteroNotes.keys()) if (!pinned.has(id)) this.zoteroNotes.delete(id);
			for (const note of this.desk.notes) {
				const el = document.createElement("div");
				el.className = "note";
				el.dataset.id = note.id;
				el.dataset.colour = note.colour || "lemon";
				el.dataset.size = note.size || "medium";
				Object.assign(el.style, { left: `${note.x}px`, top: `${note.y}px`, width: `${note.w || NOTE_WIDTH}px` });
				const text = document.createElement("div");
				text.className = "note-text";
				text.dataset.placeholder = "Double-click to write";
				el.appendChild(text);
				if (note.zoteroKey) {
					el.classList.add("zotero-note");
					this.zoteroNoteControls(note, el);
				}
				else window.CGDeskNotes.render(text, note);
				const linked = (note.paperKeys || []).map(key => this.app.byKey.get(key)).filter(Boolean);
				if (linked.length) {
					const button = document.createElement("button");
					button.className = "note-paper";
					if (linked.length === 1) this.setNotePaper(button, linked[0]);
					else {
						button.textContent = `${linked.length} papers`;
						button.title = "Go to a linked paper";
						button.setAttribute("aria-haspopup", "menu");
					}
					button.addEventListener("click", () => this.followNote(note, button));
					el.appendChild(button);
				}
				const menu = document.createElement("button");
				menu.className = "note-menu";
				menu.title = "Note Options";
				menu.setAttribute("aria-label", menu.title);
				menu.setAttribute("aria-haspopup", "menu");
				menu.textContent = "⋯";
				menu.onclick = e => this.noteMenu(e, note);
				el.appendChild(menu);
				el.classList.toggle("sel", this.selectedNoteID() === note.id);
				el.addEventListener("pointerdown", e => this.noteDown(e, note));
				el.addEventListener("contextmenu", e => this.noteMenu(e, note));
				el.addEventListener("dblclick", e => {
					if (e.target.closest("button")) return;
					if (note.zoteroKey) this.openZoteroNote(note);
					else this.editText(text, note, "text", { multiline: true });
				});
				this.elNotes.appendChild(el);
				this.noteElements.set(note, el);
				if (note.zoteroKey) {
					this.paintZoteroNote(note, el);
					if (refresh || (!this.zoteroNotes.has(note.id) && !this.noteRequests.has(note))) this.refreshZoteroNote(note);
				}
			}
		}

		noteDown(e, note) {
			if (e.button !== 0 || e.ctrlKey || e.target.isContentEditable || e.target.closest("button")) return;
			e.stopPropagation();
			this.app.navigation.remember({ note: note.id });
			this.pick({ type: "note", id: note.id });
			this.app.navigation.update();
			const start = { x: e.clientX, y: e.clientY, nx: note.x, ny: note.y };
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
			this.trackDrag(e.pointerId, move, up);
		}

		/** Something on the desk that is not a paper is picked: a note, a group, a link drawn by hand. */
		pick(what, { keepPapers = false } = {}) {
			this.finishNote?.();
			this.picked = what;
			if (what && !keepPapers && this.app.selected.size) this.app.select([]);
			for (const el of this.elNotes.children) el.classList.toggle("sel", !!what && what.type === "note" && what.id === el.dataset.id);
			for (const el of this.elFrames.children) el.classList.toggle("sel", !!what && what.type === "frame" && what.id === el.dataset.id);
			this.paintLinks();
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
			if (what === "canvas" || what === "pinpage") {
				this.canvas ||= new window.CGDeskCanvas(this);
				if (what === "canvas" && this.canvas.active) return this.canvas.close();
				this.canvas.open();
				if (what === "pinpage") {
					// This command came from the Desk, where a different page
					// of the same PDF may be open.
					const paper = this.canvas.selectedPaper();
					if (paper?.pdf) this.canvas.addPin(paper, this.pageOf(paper.id) + 1);
				}
				return;
			}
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

		paperMenu(ids) {
			return [
				{ separator: true },
				...(ids.length === 1 && this.app.byID.get(ids[0])?.pdf
					? [{ id: "desk:pinpage", label: "Pin This Page to Canvas" }] : []),
				{ id: "desk:frame", label: ids.length > 1 ? "Group These Items" : "Put in a New Group" }
			];
		}

		// ---------------------------------------------------------------- arranging
		/** A long citation chain or a deeply nested library can have as many
		 * columns or groups as papers. Index once, preserving the input order. */
		groupIDs(nodes, keyOf) {
			const groups = new Map();
			for (const node of nodes) {
				const key = keyOf(node);
				if (!groups.has(key)) groups.set(key, []);
				groups.get(key).push(node.id);
			}
			return groups;
		}

		/** Columns for chronological order or citation depth, with unlinked items kept together. */
		arrangementColumns(by, nodes) {
			if (by === "year") {
				const years = this.groupIDs(nodes, item => item.year || 0);
				return [...years.keys()].sort((a, b) => a - b)
					.map(year => ({ title: year ? String(year) : "No Year", ids: years.get(year) }));
			}

			const linked = nodes.filter(item => item.local || item.builds);
			const unlinked = nodes.filter(item => !item.local && !item.builds);
			const depths = CGAnalysis.depths(linked, this.app.data.relations.citation);
			linked.sort((a, b) => b.local - a.local);
			const levels = this.groupIDs(linked, item => depths.get(item.id));
			const columns = [...levels.keys()].sort((a, b) => a - b).map(depth => ({
				title: depth === 0 ? "Starting Points" : `Step ${depth + 1}`,
				ids: levels.get(depth)
			}));
			if (unlinked.length) columns.push({ title: "No Links Here", ids: unlinked.map(item => item.id) });
			return columns;
		}

		/** Where everything would go if the desk were sorted by…: { positions, frames, labels }. */
		arrangement(by) {
			const app = this.app;
			const nodes = app.nodes.slice().sort((a, b) => (a.year || 0) - (b.year || 0) || a.label.localeCompare(b.label));
			if (by === "year" || by === "depth") {
				const columns = this.arrangementColumns(by, nodes);
				const { positions, labels } = CGAnalysis.columns(columns, { w: CARD_WIDTH, h: CARD_HEIGHT });
				return { positions, frames: [], labels: labels.map(l => Object.assign({ id: uid() }, l)) };
			}
			let groups;
			if (by === "topic") {
				const topics = CGAnalysis.clusters(app.nodes, Object.assign({}, app.data.relations, { manual: app.links.manual }));
				const ids = this.groupIDs(nodes, n => topics.of.get(n.id));
				groups = topics.clusters.map((c, i) => ({
					title: c.label, colour: c.label === "Unconnected" ? "--tag-gray" : PALETTE[i % PALETTE.length],
					ids: ids.get(c.index) || []
				}));
			}
			else {
				const ids = this.groupIDs(nodes, n => n.group);
				groups = app.data.groups.map((g, i) => ({
					title: g, colour: PALETTE[i % PALETTE.length], ids: ids.get(g) || []
				}));
			}
			const r = this.root ? this.root.getBoundingClientRect() : { width: 1200, height: 800 };
			const aspect = r.width > 50 && r.height > 50 ? Math.max(0.7, Math.min(2.6, r.width / r.height)) : 1.4;
			const { positions, frames } = CGAnalysis.blocks(groups, { w: CARD_WIDTH, h: CARD_HEIGHT, gap: 16, pad: 16, between: 28, aspect });
			const coloured = groups.filter(g => g.ids.length);
			return { positions, labels: [], frames: frames.map((f, i) => Object.assign({ id: uid(), colour: coloured[i].colour, auto: true }, f)) };
		}

		applyArrangement({ positions, frames, labels }, { animate = true } = {}) {
			const desk = this.desk;
			for (const n of this.app.nodes) {
				const p = positions.get(n.id);
				if (p) desk.cards[n.key] = Object.assign(desk.cards[n.key] || {}, { x: Math.round(p.x), y: Math.round(p.y) });
				if (desk.cards[n.key]) delete desk.cards[n.key].fresh;
			}
			// Groups and headings of an earlier arrangement go; what the user made stays, but steps aside:
			// notes and own groups that would lie under the new arrangement are lined up to its right
			const xs = [...positions.values()].map(position => position.x);
			const ys = [...positions.values()].map(position => position.y);
			const bounds = {
				x0: Math.min(...xs) - 30,
				y0: Math.min(...ys) - 80,
				x1: Math.max(...xs) + CARD_WIDTH + 30,
				y1: Math.max(...ys) + CARD_HEIGHT + 30
			};
			const overlaps = (object, height) => positions.size
				&& object.x < bounds.x1 && object.x + (object.w || NOTE_WIDTH) > bounds.x0
				&& object.y < bounds.y1 && object.y + height > bounds.y0;
			let asideY = bounds.y0 + 80;
			for (const object of [...desk.notes, ...desk.frames.filter(frame => !frame.auto)]) {
				const height = object.h || this.noteHeight(object);
				if (!overlaps(object, height)) continue;
				object.x = Math.round(bounds.x1 + 40);
				object.y = Math.round(asideY);
				asideY += height + 24;
			}
			desk.frames = desk.frames.filter(f => !f.auto).concat(frames);
			desk.labels = labels;
			if (!animate || !this.world) return;
			this.world.classList.add("moving");
			for (const n of this.nodes) this.place(n);
			for (const el of this.elCards.querySelectorAll(".new")) el.hidden = true;
			this.renderFrames();
			this.renderNotes();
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
			const d = this.desk;
			if (by === "own" && !d.own) return;
			this.pushUndo("cards", "notes", "frames", "labels", "arranged", "own");
			if (by === "own") {
				// Restore positions only. Page turns, note edits, new groups and
				// deletions made since arranging belong to the current desk.
				const own = d.own;
				for (const [key, card] of Object.entries(own.cards || {})) {
					if (d.cards[key]) Object.assign(d.cards[key], { x: card.x, y: card.y });
				}
				for (const field of ["notes", "frames"]) {
					const places = new Map((own[field] || []).map(item => [item.id, item]));
					for (const item of d[field]) {
						const place = places.get(item.id);
						if (place) Object.assign(item, { x: place.x, y: place.y });
					}
				}
				const automatic = (own.frames || []).filter(frame => frame.auto);
				d.frames = d.frames.filter(frame => !frame.auto).concat(automatic.map(frame => ({ ...frame })));
				d.labels = own.labels || [];
				d.arranged = null;
				this.world.classList.add("moving");
				this.setData();
				clearTimeout(this._arrangement);
				this._arrangement = setTimeout(() => this.world.classList.remove("moving"), 380);
				this.fit(true);
				this.app.save();
				return;
			}
			// The initial subcollection layout can already contain user notes.
			if ((!d.arranged || !d.own) && Object.keys(d.cards).length) {
				d.own = {
					cards: Object.fromEntries(Object.entries(d.cards).map(([key, { x, y }]) => [key, { x, y }])),
					notes: d.notes.map(({ id, x, y }) => ({ id, x, y })),
					frames: d.frames.map(frame => ({ ...frame })),
					labels: d.labels || []
				};
			}
			d.arranged = by;
			// The line of descent is told by the citations: draw them all for it
			if (by === "depth" && this.app.state.layers.citation && !this.app.state.deskAll) {
				this.app.state.deskAll = true;
				this.app.renderSidebar();
			}
			this.applyArrangement(this.arrangement(by));
		}

		// ---------------------------------------------------------------- undo
		/** Record just the affected fields. A note edit should not copy thousands
		 * of card positions, or turn the user's PDF back a page when undone. */
		pushUndo(...fields) {
			this.finishNote?.();
			this._nudged = null;
			if (!fields.length) fields = ["links"];
			const snapshot = {};
			for (const field of fields) snapshot[field] = this.desk[field] ?? null;
			if (snapshot.cards) {
				const places = Object.entries(snapshot.cards).map(([key, { x, y, fresh }]) => [key, { x, y, fresh }]);
				snapshot.cards = Object.fromEntries(places);
			}
			const json = JSON.stringify(snapshot);
			this.undoStack.push(json);
			this.undoLength += json.length;
			while (this.undoStack.length > MAX_UNDO_STEPS || (this.undoLength > MAX_UNDO_LENGTH && this.undoStack.length > 1)) {
				this.undoLength -= this.undoStack.shift().length;
			}
		}

		canUndo() {
			return this.undoStack.length > 0;
		}

		undo() {
			this.cancelDrag?.();
			this.finishNote?.();
			this._nudged = null;
			const last = this.undoStack.pop();
			if (!last) return;
			this.undoLength -= last.length;
			const linkCount = this.desk.links.length;
			const { cards, ...fields } = JSON.parse(last);
			if (cards) {
				for (const [key, place] of Object.entries(cards)) {
					const card = this.desk.cards[key];
					if (!card) continue;
					card.x = place.x;
					card.y = place.y;
					if (place.fresh) card.fresh = true;
					else delete card.fresh;
				}
			}
			Object.assign(this.desk, fields);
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
			if (this.canvas?.active) this.canvas.updateTools();
			const app = this.app, sel = app.selected, q = app.query;
			const near = new Set();
			if (sel.size) {
				for (const link of app.visibleLinks()) {
					if (sel.has(link.s)) near.add(link.t);
					if (sel.has(link.t)) near.add(link.s);
				}
			}
			for (const n of this.nodes) {
				const card = this.cards.get(n.id);
				card.classList.toggle("selected", sel.has(n.id));
				card.classList.toggle("dim", sel.size ? false : q ? !app.matches(n, q) : this.group ? n.g !== this.group : false);
				card.classList.toggle("focus", !sel.has(n.id) && sel.size > 0 && near.has(n.id));
			}
			if (app.state.deskAll) this.paintLinks();
			else this.renderLinks();
			if (this.viewport.t.k >= 1.5) for (const id of sel) this.sharpen(app.byID.get(id));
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
				for (const f of this.desk.frames) boxes.push({ x0: f.x, y0: f.y, x1: f.x + f.w, y1: f.y + f.h });
				for (const n of this.desk.notes) boxes.push({ x0: n.x, y0: n.y, x1: n.x + (n.w || NOTE_WIDTH), y1: n.y + this.noteHeight(n) });
			}
			if (!boxes.length) return { x0: 0, y0: 0, x1: 800, y1: 600 };
			return { x0: Math.min(...boxes.map(b => b.x0)), y0: Math.min(...boxes.map(b => b.y0)), x1: Math.max(...boxes.map(b => b.x1)), y1: Math.max(...boxes.map(b => b.y1)) };
		}

		fit(animate) {
			if (this.canvas?.active) return this.canvas.fit(animate);
			this.viewport.fit(this.bounds(), { animate, padding: 36, maxZoom: 1 });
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
			if (this.canvas?.active) {
				this.canvas.notes.place();
				if (!this.canvas.viewport.moved) this.canvas.fit(false);
				return;
			}
			this.noteTools?.place();
			if (!this.viewport.moved) this.fit(false);
			this.loadVisibleSoon();
		}

		transformed(t) {
			this.world.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
			this.noteTools?.place();
			this.world.style.setProperty("--k", t.k);
			this.root.classList.toggle("small", t.k < 0.62);
			this.root.classList.toggle("far", t.k < 0.42);
			this.root.classList.toggle("veryfar", t.k < 0.17);
			this.app.setZoom(t.k);
			this.loadVisibleSoon();
			clearTimeout(this._remember);
			this._remember = setTimeout(() => {
				this.remember();
				this.app.save();
				if (t.k >= 1.5) for (const id of this.app.selected) this.sharpen(this.app.byID.get(id));
			}, 350);
		}

		/** Arrow keys walk from card to card; Page Up / Page Down turn the pages of the selected paper. */
		key(e) {
			if (this.canvas?.active) return this.canvas.key(e);
			const mod = e.metaKey || e.ctrlKey;
			if (mod && e.key.toLowerCase() === "z") {
				this.undo();
				return true;
			}
			if ((e.key === "Delete" || e.key === "Backspace") && this.picked) return this.removePicked();
			const cur = this.app.byID.get([...this.app.selected].pop());
			if ((e.key === "PageDown" || e.key === "PageUp") && cur) {
				this.flip(cur, e.key === "PageDown" ? 1 : -1);
				return true;
			}
			if (!mod && !e.altKey && e.key.toLowerCase() === "n") {
				this.command("note");
				return true;
			}
			if (!mod && !e.altKey && e.key.toLowerCase() === "g" && this.app.selected.size) {
				this.command("frame");
				return true;
			}
			const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
			if (!dir || mod || !this.nodes.length) return false;
			if (document.activeElement !== this.root && document.activeElement !== document.body) return false;
			if (e.altKey) {
				// Alt + arrow keys move the selected sheets, for those who do not drag
				const step = e.shiftKey ? 120 : 24;
				const chosen = [...this.app.selected].map(id => this.app.byID.get(id)).filter(n => this.cards.has(n.id));
				if (!chosen.length) return true;
				if (!this._nudged || Date.now() - this._nudged > 1200) this.pushUndo("cards", "arranged");
				this._nudged = Date.now();
				for (const n of chosen) {
					const p = this.pos(n);
					p.x += dir[0] * step;
					p.y += dir[1] * step;
					delete p.fresh;
					this.place(n);
				}
				this.desk.arranged = null;
				this.renderLinks();
				this.renderFrames();
				this.app.save();
				return true;
			}
			let next = null;
			if (!cur || !this.cards.has(cur.id)) {
				next = this.nodes.slice().sort((a, b) => this.pos(a).y - this.pos(b).y || this.pos(a).x - this.pos(b).x)[0];
			}
			else {
				const c = this.pos(cur);
				let best = Infinity;
				for (const n of this.nodes) {
					if (n === cur) continue;
					const p = this.pos(n), dx = p.x - c.x, dy = p.y - c.y;
					const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
					if (along <= 0 || across > along * 2) continue;
					const score = along + across * 3;
					if (score < best) {
						best = score;
						next = n;
					}
				}
			}
			if (next) this.app.select([next.id], { centre: true, add: e.shiftKey });
			return true;
		}

		/** Where an item is on the screen: for a menu opened from the keyboard. */
		anchor(id) {
			const card = this.cards.get(id);
			if (!card) return null;
			const r = card.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 60) };
		}
	}

	window.CGDeskView = DeskView;
})();
