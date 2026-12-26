/* Citation Graph — the desk: the papers of a collection as sheets on a table.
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
	const NOTE_WIDTH = 180;
	const NOTE_MIN_HEIGHT = 157;
	const NS = "http://www.w3.org/2000/svg";
	const PALETTE = ["--tag-blue", "--tag-orange", "--tag-green", "--tag-red", "--tag-purple", "--tag-yellow", "--tag-teal", "--tag-magenta", "--tag-gray", "--tag-plum", "--tag-indigo"];
	const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	const uid = () => Math.random().toString(36).slice(2, 10);
	const ARROW = { left: "<path d='m12 5-5 5 5 5'/>", right: "<path d='m8 5 5 5-5 5'/>" };
	const chevron = d => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${ARROW[d]}</svg>`;

	// ================================================================== page images
	class Pages {
		constructor(host) {
			this.host = host;
			this.urls = new Map();       // "id:page" -> object URL of the thumbnail
			this.waiting = new Map();    // "id:page" -> promise
			this.queue = [];
			this.running = 0;
			this.docs = new Map();       // id -> pdf.js document (the last three that were opened)
			this.lib = null;
		}

		/** The thumbnail of a page: from memory, from the plugin's cache, or rendered now. Resolves with { url, pages }. */
		get(id, page) {
			const key = `${id}:${page}`;
			if (this.urls.has(key)) {
				const url = this.urls.get(key);
				this.urls.delete(key);
				this.urls.set(key, url);
				return Promise.resolve({ url });
			}
			if (!this.waiting.has(key)) {
				this.waiting.set(key, new Promise((resolve, reject) => {
					this.queue.push({ id, page, key, resolve, reject });
					this.pump();
				}).finally(() => this.waiting.delete(key)));
			}
			return this.waiting.get(key);
		}

		/** Keep recent thumbnails plus those displayed in a card. Revoking a displayed URL
		 * can break an image that is still decoding, so those remain until the card changes. */
		prune() {
			if (this.urls.size <= 100) return;
			const displayed = new Set([...document.querySelectorAll(".sheet img")].map(img => img.src));
			for (const [key, url] of this.urls) {
				if (this.urls.size <= 100) break;
				if (displayed.has(url) || this.waiting.has(key)) continue;
				this.urls.delete(key);
				URL.revokeObjectURL(url);
			}
		}

		pump() {
			while (this.running < 2 && this.queue.length) {
				const job = this.queue.shift();
				this.running++;
				this.load(job).then(job.resolve, job.reject).finally(() => {
					this.running--;
					this.pump();
				});
			}
		}

		async load({ id, page, key }) {
			const cached = await this.host.thumb(id, page);
			if (cached) {
				const url = URL.createObjectURL(new Blob([cached], { type: "image/jpeg" }));
				this.urls.set(key, url);
				this.prune();
				return { url };
			}
			const doc = await this.doc(id);
			const canvas = await this.render(doc, page, 360);
			const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
			const url = URL.createObjectURL(blob);
			this.urls.set(key, url);
			this.prune();
			this.host.saveThumb(id, page, new Uint8Array(await blob.arrayBuffer()), doc._cgVersion).catch(() => {});
			return { url, pages: doc.numPages };
		}

		async render(doc, page, width) {
			const pdfPage = await doc.getPage(Math.max(1, Math.min(doc.numPages, page)));
			const viewport = pdfPage.getViewport({ scale: width / pdfPage.getViewport({ scale: 1 }).width });
			const canvas = document.createElement("canvas");
			canvas.width = Math.round(viewport.width);
			canvas.height = Math.round(viewport.height);
			await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
			return canvas;
		}

		/** A page at reading size, for a card that is looked at closely. Not cached on disk. */
		async sharp(id, page, width) {
			const doc = await this.doc(id);
			const canvas = await this.render(doc, page, width);
			return { url: canvas.toDataURL("image/jpeg", 0.9), pages: doc.numPages };
		}

		async pageCount(id) {
			return (await this.doc(id)).numPages;
		}

		async doc(id) {
			if (this.docs.has(id)) {
				const doc = this.docs.get(id);
				this.docs.delete(id);
				this.docs.set(id, doc);                         // most recently used last
				return doc;
			}
			const lib = await this.engine();
			const pdf = await this.host.pdf(id);
			if (!pdf) throw new Error("the PDF is not on this computer");
			const doc = await lib.getDocument({ data: pdf.bytes, isEvalSupported: false }).promise;
			doc._cgVersion = pdf.version;
			this.docs.set(id, doc);
			if (this.docs.size > 3) {
				const [oldestID, oldestDocument] = this.docs.entries().next().value;
				this.docs.delete(oldestID);
				oldestDocument.destroy();
			}
			return doc;
		}

		/** pdf.js, loaded from the copy inside Zotero: the plugin hands over the source, the page imports it from a blob. */
		engine() {
			if (!this.lib) {
				this.lib = (async () => {
					const src = await this.host.pdfLib();
					const lib = await import(URL.createObjectURL(new Blob([src.lib], { type: "text/javascript" })));
					lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src.worker], { type: "text/javascript" }));
					return lib;
				})();
			}
			return this.lib;
		}
	}

	// ================================================================== the desk
	class DeskView {
		constructor(app) {
			this.app = app;
			this.pages = new Pages(app.host);
			this.cards = new Map();      // item ID -> element
			this.noteElements = new Map();
			this.undoStack = [];
			this.picked = null;          // { type: "note" | "frame" | "link", id }
			this.group = null;
		}

		get desk() {
			return this.app.state.desk;
		}

		// ---------------------------------------------------------------- life cycle
		mount(stage) {
			this.stage = stage;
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
			this.remember();
			if (this.viewport) this.viewport.destroy();
			clearTimeout(this._remember);
			clearTimeout(this._visible);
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
			this.restyle();
			this.renderFrames();
			this.renderNotes();
			this.renderLinks();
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
			card.innerHTML = `<div class="page"><div class="sheet"></div><span class="bar"></span><span class="status" hidden></span>
				<div class="flip"><button class="prev" title="Previous Page (Page Up)" aria-label="Previous Page">${chevron("left")}</button><span class="pn"></span><button class="next" title="Next Page (Page Down)" aria-label="Next Page">${chevron("right")}</button></div></div>
				<span class="handle" title="Drag to another paper to link the two"></span><span class="new" hidden title="New in this collection"></span>
				<div class="cap"><div class="who"><span class="dot"></span><span class="lbl"></span></div><div class="ttl"></div></div>`;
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

		restyle() {
			const showStatus = this.app.state.rings;
			for (const n of this.nodes) {
				const card = this.cards.get(n.id), p = this.pos(n);
				card.style.setProperty("--c", n.c);
				card.querySelector(".lbl").textContent = n.label;
				card.querySelector(".ttl").textContent = n.title;
				card.title = `${n.title}\n${n.authors.join("; ")}`;
				const status = card.querySelector(".status");
				status.hidden = !(showStatus && n.status);
				status.textContent = n.status || "";
				status.title = n.status ? `Status: ${n.status}` : "";
				if (n.s) status.style.setProperty("--s", n.s);
				card.querySelector(".new").hidden = !p.fresh;
				card.querySelector(".flip").hidden = !n.pdf;
				this.paintPageNumber(n);
				const sheet = card.querySelector(".sheet");
				if (!n.pdf && sheet.dataset.kind !== "typeset") this.typeset(n, sheet, "No PDF attached");
			}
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

		/** Thumbnails are fetched for the cards in view (and a margin around it) only. */
		loadVisible() {
			// A distant overview shows only group colours. Zooming in schedules another pass.
			if (!this.root.isConnected || this.root.classList.contains("veryfar")) return;
			const r = this.root.getBoundingClientRect(), { x, y, k } = this.viewport.t;
			const margin = 300;
			for (const n of this.nodes) {
				if (!n.pdf) continue;
				const p = this.pos(n);
				const sx = p.x * k + x, sy = p.y * k + y;
				if (sx + CARD_WIDTH * k < -margin || sx > r.width + margin || sy + PAGE_HEIGHT * k < -margin || sy > r.height + margin) continue;
				this.showPage(n);
			}
		}

		async showPage(n) {
			const card = this.cards.get(n.id);
			if (!card) return;
			const p = this.pos(n), page = p.page || 1;
			const sheet = card.querySelector(".sheet");
			const want = `${page}`;
			if (sheet.dataset.page === want || sheet.dataset.loading === want) return;
			sheet.dataset.loading = want;
			try {
				const { url, pages } = await this.pages.get(n.id, page);
				if ((this.pos(n).page || 1) !== page) return;         // flipped on meanwhile
				if (pages && p.n !== pages) {
					p.n = pages;
					this.app.save();
				}
				sheet.dataset.kind = "image";
				sheet.dataset.page = want;
				sheet.innerHTML = `<img alt="" draggable="false" src="${url}">`;
				this.paintPageNumber(n);
				if (this.viewport.t.k >= 1.5 && this.app.selected.has(n.id)) this.sharpen(n);
			}
			catch (e) {
				if (sheet.dataset.kind !== "image") this.typeset(n, sheet, "The PDF could not be shown");
				this.app.host.log(`page ${page} of item ${n.id}: ${e}`);
			}
			finally {
				delete sheet.dataset.loading;
			}
		}

		/** Zoomed in on a selected card: render its page large enough to read. */
		async sharpen(n) {
			const card = this.cards.get(n.id);
			if (!card || !n.pdf) return;
			const page = this.pos(n).page || 1;
			const width = Math.min(1800, Math.round(CARD_WIDTH * this.viewport.t.k * (window.devicePixelRatio || 1)));
			const sheet = card.querySelector(".sheet");
			if (sheet.dataset.sharp === `${page}:${width}` || width < 420) return;
			sheet.dataset.sharp = `${page}:${width}`;
			try {
				const { url } = await this.pages.sharp(n.id, page, width);
				if ((this.pos(n).page || 1) === page && sheet.dataset.sharp === `${page}:${width}`) sheet.innerHTML = `<img alt="" draggable="false" src="${url}">`;
			}
			catch (e) {
				delete sheet.dataset.sharp;
			}
		}

		async flip(n, by) {
			if (!n.pdf) return;
			const p = this.pos(n);
			if (!p.n) {
				try {
					p.n = await this.pages.pageCount(n.id);
				}
				catch (e) {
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
					this.pushUndo();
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
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				if (moving) {
					for (const { m } of moving) {
						this.cards.get(m.id).classList.remove("dragging");
						this.cards.get(m.id).querySelector(".new").hidden = true;
					}
					this.desk.arranged = null;
					this.renderFrames();
					this.app.save();
				}
				else if (add) app.select([n.id], { add: true });
				else if (wasSelected && app.selected.size > 1) app.select([n.id]);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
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
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				box.remove();
				const b = rect(ev), a = this.viewport.toWorld(b.x0, b.y0), z = this.viewport.toWorld(b.x1, b.y1);
				const ids = this.nodes.filter((n) => {
					const p = this.pos(n);
					return p.x < z.x && p.x + CARD_WIDTH > a.x && p.y < z.y && p.y + PAGE_HEIGHT > a.y;
				}).map(n => n.id);
				this._rubbered = true;
				setTimeout(() => { this._rubbered = false; }, 0);
				this.app.select(ids);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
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
			const app = this.app;
			// A desk is for looking at the papers: of the relations the data knows, only those of the selected
			// papers are drawn (all of them if the user asks for it); links drawn by hand are always there
			const sel = app.selected, all = app.state.deskAll;
			this.links = app.visibleLinks().filter(l => this.cards.has(l.s) && this.cards.has(l.t) && (all || l.kind === "manual" || sel.has(l.s) || sel.has(l.t)));
			this.gLines.replaceChildren();
			this.gTop.replaceChildren();
			this.elLabels.replaceChildren();
			const placed = [];                                 // the labels of own links must not cover each other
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
				l._p = path;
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
				const lx = (p0.x + 2 * mx + p1.x) / 4, half = (7.2 * (l.label || "").length + 20) / 2;
				let ly = (p0.y + 2 * my + p1.y) / 4;
				if (l.label) {
					while (placed.some(b => Math.abs(b.x - lx) < b.half + half && Math.abs(b.y - ly) < 22)) ly += 24;
					placed.push({ x: lx, y: ly, half });
				}
				label.style.left = `${lx}px`;
				label.style.top = `${ly}px`;
				label.addEventListener("pointerdown", (e) => {
					e.stopPropagation();
					this.pick({ type: "link", id: l.id });
				});
				label.addEventListener("dblclick", () => this.editLinkLabel(l.id));
				this.elLabels.appendChild(label);
			}
			this.paintLinks();
		}

		paintLinks() {
			const sel = this.app.selected;
			for (const l of this.links || []) {
				const cl = l._p.classList;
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
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				line.remove();
				if (!target) return;
				target.classList.remove("target");
				this.addLink(n.id, target.dataset.item, { edit: true });
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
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
			label.contentEditable = "true";
			label.style.minWidth = "40px";
			label.focus();
			document.getSelection().selectAllChildren(label);
			const done = (keep) => {
				label.removeEventListener("blur", onBlur);
				label.contentEditable = "false";
				const text = keep ? label.textContent.trim().slice(0, 60) : link.label;
				if (text !== link.label) {
					this.pushUndo();
					link.label = text;
					this.app.buildManualLinks();
					this.app.save();
				}
				this.renderLinks();
			};
			const onBlur = () => done(true);
			label.addEventListener("blur", onBlur);
			label.onkeydown = (e) => {
				e.stopPropagation();
				if (e.key === "Enter" || e.key === "Escape") {
					e.preventDefault();
					done(e.key === "Enter");
					this.root.focus({ preventScroll: true });
				}
			};
		}

		// ---------------------------------------------------------------- groups (frames) and column headings
		renderFrames() {
			this.elFrames.replaceChildren();
			for (const f of this.desk.frames) {
				const el = document.createElement("div");
				el.className = "frame";
				el.dataset.id = f.id;
				Object.assign(el.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
				if (f.colour) el.style.setProperty("--c", `var(${f.colour})`);
				const inside = this.cardsInside(f).length;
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
					this.pushUndo();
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
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				if (content) {
					this.desk.arranged = null;
					this.app.save();
				}
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
		}

		frameResize(e, f, el) {
			e.stopPropagation();
			this.pushUndo();
			const start = { x: e.clientX, y: e.clientY, w: f.w, h: f.h };
			const move = (ev) => {
				f.w = Math.max(140, Math.round(start.w + (ev.clientX - start.x) / this.viewport.t.k));
				f.h = Math.max(90, Math.round(start.h + (ev.clientY - start.y) / this.viewport.t.k));
				el.style.width = `${f.w}px`;
				el.style.height = `${f.h}px`;
			};
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				this.renderFrames();
				this.app.save();
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
		}

		/** Edit a text in place (the name of a group, a note): Enter or leaving the field keeps it, Escape does not. */
		editText(el, object, field, { multiline = false } = {}) {
			el.contentEditable = "true";
			el.focus();
			document.getSelection().selectAllChildren(el);
			const before = object[field];
			const done = (keep) => {
				el.removeEventListener("blur", onBlur);
				el.contentEditable = "false";
				const text = keep ? (multiline ? el.innerText : el.textContent).trim().slice(0, multiline ? 2000 : 80) : before;
				if (text !== before) {
					this.pushUndo();
					object[field] = text;
					this.app.save();
				}
				if (field === "title") this.renderFrames();
				else this.renderNotes();
			};
			const onBlur = () => done(true);
			el.addEventListener("blur", onBlur);
			el.onkeydown = (e) => {
				e.stopPropagation();
				if (e.key === "Escape" || (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey))) {
					e.preventDefault();
					done(e.key === "Enter");
					this.root.focus({ preventScroll: true });
				}
			};
		}

		// ---------------------------------------------------------------- notes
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

		renderNotes() {
			this.elNotes.replaceChildren();
			this.noteElements.clear();
			for (const note of this.desk.notes) {
				const el = document.createElement("div");
				el.className = "note";
				el.dataset.id = note.id;
				el.dataset.placeholder = "Double-click to write";
				Object.assign(el.style, { left: `${note.x}px`, top: `${note.y}px`, width: `${note.w || NOTE_WIDTH}px` });
				el.textContent = note.text || "";
				el.classList.toggle("sel", !!this.picked && this.picked.type === "note" && this.picked.id === note.id);
				el.addEventListener("pointerdown", e => this.noteDown(e, note));
				el.addEventListener("dblclick", () => this.editText(el, note, "text", { multiline: true }));
				this.elNotes.appendChild(el);
				this.noteElements.set(note, el);
			}
			// A tilted, multi-paragraph note would extend far outside its column.
			const tall = this.desk.notes.filter(n => this.noteHeight(n) > 2 * (n.w || NOTE_WIDTH));
			for (const note of tall) this.noteElements.get(note).classList.add("tall");
		}

		noteDown(e, note) {
			if (e.button !== 0 || e.currentTarget.isContentEditable) return;
			e.stopPropagation();
			this.pick({ type: "note", id: note.id });
			const start = { x: e.clientX, y: e.clientY, nx: note.x, ny: note.y };
			let moved = false;
			const move = (ev) => {
				if (!moved) {
					if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
					moved = true;
					this.pushUndo();
				}
				const dx = (ev.clientX - start.x) / this.viewport.t.k, dy = (ev.clientY - start.y) / this.viewport.t.k;
				this.moveNote(note, start.nx + dx, start.ny + dy);
			};
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				if (moved) this.app.save();
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
		}

		/** Something on the desk that is not a paper is picked: a note, a group, a link drawn by hand. */
		pick(what, { keepPapers = false } = {}) {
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
			this.pushUndo();
			if (p.type === "note") this.desk.notes = this.desk.notes.filter(n => n.id !== p.id);
			else if (p.type === "frame") this.desk.frames = this.desk.frames.filter(f => f.id !== p.id);
			else if (p.type === "link") this.desk.links = this.desk.links.filter(l => l.id !== p.id);
			this.picked = null;
			if (p.type === "link") this.app.manualLinksChanged();
			else {
				this.renderFrames();
				this.renderNotes();
				this.app.save();
			}
			return true;
		}

		// ---------------------------------------------------------------- commands
		command(what) {
			const r = this.root.getBoundingClientRect();
			const centre = this.viewport.toWorld(r.width / 2, r.height / 2);
			if (what === "note") {
				this.pushUndo();
				const note = { id: uid(), x: Math.round(centre.x - NOTE_WIDTH / 2), y: Math.round(centre.y - NOTE_MIN_HEIGHT / 2), w: NOTE_WIDTH, text: "" };
				this.desk.notes.push(note);
				this.renderNotes();
				this.pick({ type: "note", id: note.id });
				this.editText(this.elNotes.lastChild, note, "text", { multiline: true });
			}
			else if (what === "frame") {
				this.pushUndo();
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
				{ id: "desk:frame", label: ids.length > 1 ? "Group These Items" : "Put in a New Group" }
			];
		}

		// ---------------------------------------------------------------- arranging
		/** Columns for chronological order or citation depth, with unlinked items kept together. */
		arrangementColumns(by, nodes) {
			const itemIDs = items => items.map(item => item.id);
			if (by === "year") {
				const years = [...new Set(nodes.map(item => item.year || 0))].sort((a, b) => a - b);
				return years.map(year => ({
					title: year ? String(year) : "No Year",
					ids: itemIDs(nodes.filter(item => (item.year || 0) === year))
				}));
			}

			const linked = nodes.filter(item => item.local || item.builds);
			const unlinked = nodes.filter(item => !item.local && !item.builds);
			const depths = CGAnalysis.depths(linked, this.app.data.relations.citation);
			const maxDepth = Math.max(0, ...depths.values());
			const columns = Array.from({ length: maxDepth + 1 }, (_, depth) => ({
				title: depth === 0 ? "Starting Points" : depth === 1 ? "Build on Them" : `Step ${depth + 1}`,
				ids: itemIDs(linked.filter(item => depths.get(item.id) === depth).sort((a, b) => b.local - a.local))
			}));
			if (unlinked.length) columns.push({ title: "No Links Here", ids: itemIDs(unlinked) });
			return columns;
		}

		/** Where everything would go if the desk were sorted by…: { positions, frames, labels }. */
		arrangement(by) {
			const app = this.app;
			const nodes = app.nodes.slice().sort((a, b) => (a.year || 0) - (b.year || 0) || a.label.localeCompare(b.label));
			const ids = list => list.map(n => n.id);
			if (by === "year" || by === "depth") {
				const columns = this.arrangementColumns(by, nodes);
				const { positions, labels } = CGAnalysis.columns(columns, { w: CARD_WIDTH, h: CARD_HEIGHT });
				return { positions, frames: [], labels: labels.map(l => Object.assign({ id: uid() }, l)) };
			}
			let groups;
			if (by === "topic") {
				const topics = CGAnalysis.clusters(app.nodes, Object.assign({}, app.data.relations, { manual: app.links.manual }));
				groups = topics.clusters.map((c, i) => ({ title: c.label, colour: c.label === "Unconnected" ? "--tag-gray" : PALETTE[i % PALETTE.length], ids: ids(nodes.filter(n => topics.of.get(n.id) === c.index)) }));
			}
			else {
				groups = app.data.groups.map((g, i) => ({ title: g, colour: PALETTE[i % PALETTE.length], ids: ids(nodes.filter(n => n.group === g)) }));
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
			setTimeout(() => {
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
			this.pushUndo();
			if (by === "own") {
				if (!d.own) return;
				Object.assign(d, JSON.parse(JSON.stringify(d.own)));
				d.arranged = null;
				this.world.classList.add("moving");
				this.setData();
				setTimeout(() => this.world.classList.remove("moving"), 380);
				this.fit(true);
				this.app.save();
				return;
			}
			if (!d.arranged && Object.keys(d.cards).length) d.own = JSON.parse(JSON.stringify({ cards: d.cards, notes: d.notes, frames: d.frames, labels: d.labels || [] }));
			d.arranged = by;
			// The line of descent is told by the citations: draw them all for it
			if (by === "depth" && this.app.state.layers.citation && !this.app.state.deskAll) {
				this.app.state.deskAll = true;
				this.app.renderSidebar();
			}
			this.applyArrangement(this.arrangement(by));
		}

		// ---------------------------------------------------------------- undo
		pushUndo() {
			const d = this.desk;
			this.undoStack.push(JSON.stringify({ cards: d.cards, notes: d.notes, frames: d.frames, labels: d.labels, links: d.links }));
			if (this.undoStack.length > 40) this.undoStack.shift();
		}

		canUndo() {
			return this.undoStack.length > 0;
		}

		undo() {
			const last = this.undoStack.pop();
			if (!last) return;
			const linkCount = this.desk.links.length;
			Object.assign(this.desk, JSON.parse(last));
			this.picked = null;
			this.world.classList.add("moving");
			if (this.desk.links.length !== linkCount) this.app.manualLinksChanged();
			else {
				this.app.buildManualLinks();
				this.setData();
				this.app.save();
			}
			setTimeout(() => this.world.classList.remove("moving"), 380);
		}

		// ---------------------------------------------------------------- selection, search, hover
		selection() {
			if (!this.nodes) return;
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
			this.viewport.fit(this.bounds(), { animate, padding: 36, maxZoom: 1 });
		}

		zoom(factor) {
			this.viewport.zoomBy(factor);
		}

		centre(id) {
			const n = this.app.byID.get(id);
			if (!n || !this.cards.has(id)) return;
			const p = this.pos(n);
			if (!this.viewport.shows({ x0: p.x, y0: p.y, x1: p.x + CARD_WIDTH, y1: p.y + CARD_HEIGHT }) || this.viewport.t.k < 0.35) this.viewport.centre(p.x + CARD_WIDTH / 2, p.y + CARD_HEIGHT / 2, { minZoom: 0.5 });
		}

		resized() {
			if (!this.viewport.moved) this.fit(false);
			this.loadVisibleSoon();
		}

		transformed(t) {
			this.world.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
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
				if (!this._nudged || Date.now() - this._nudged > 1200) this.pushUndo();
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
