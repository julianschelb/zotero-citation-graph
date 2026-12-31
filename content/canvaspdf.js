/* Each paper card has its own reading position. A page card is a fixed
 * reference. Both reuse the Desk's open documents, its small drawn pages
 * and its two render slots. */
(function () {
	"use strict";

	class CanvasPDF {
		constructor(board, card, el, paper) {
			this.board = board;
			this.card = card;
			this.el = el;
			this.paper = paper;
			this.body = el.querySelector(".scratch-body");
			this.live = card.kind === "paper";
			this.request = 0;
			this.count = 0;
			el.classList.add("scratch-pdf");
			if (this.live) {
				if (card.attachment !== paper.pdf.key || !card.page) {
					// Legacy cards can have a page without an attachment key when
					// the PDF was offline on import. Preserve that page on first load.
					if (card.attachment || !card.page) card.page = 1;
					card.attachment = paper.pdf.key;
					board.saveSoon();
				}
				this.controls();
			}
			this.render();
		}

		controls() {
			const bar = document.createElement("footer");
			bar.className = "scratch-pages";
			bar.innerHTML = [
				'<button class="tb" aria-label="Previous page" title="Previous page (Page Up)">‹</button>',
				'<input type="number" min="1" step="1" required aria-label="Go to page" title="Go to page">',
				'<span></span>',
				'<button class="tb" aria-label="Next page" title="Next page (Page Down)">›</button>',
				'<button class="tb text" aria-label="Pin current page" title="Pin a separate copy of this page">Pin</button>'
			].join("");
			this.el.append(bar);
			const [prev, input, total, next, pin] = bar.children;
			const turn = () => {
				if (input.checkValidity()) this.go(input.valueAsNumber);
				input.value = this.card.page;
			};
			input.onchange = turn;
			input.onkeydown = event => {
				if (event.key === "Escape") input.value = this.card.page;
				else if (event.key === "Enter") turn();
				else return;
				event.preventDefault();
				this.board.root.focus({ preventScroll: true });
			};
			input.onfocus = () => {
				this.select();
				input.select();
			};
			prev.onclick = () => this.go(this.card.page - 1);
			next.onclick = () => this.go(this.card.page + 1);
			pin.onclick = () => {
				this.select();
				this.board.addPin(this.paper, this.card.page);
			};
			this.update = () => {
				prev.disabled = !this.count || this.card.page <= 1;
				next.disabled = this.card.page >= this.count;
				input.disabled = !this.count;
				input.max = this.count;
				if (document.activeElement !== input) input.value = this.card.page;
				total.textContent = "/ " + (this.count || "…");
				pin.disabled = !this.ready;
				if (this.board.selection === this.card.id) this.board.updateTools();
			};
		}

		select() {
			this.board.pick(this.card.id);
			this.board.app.select([this.paper.id]);
		}

		go(page) {
			if (!this.live || !Number.isInteger(page) || page < 1 || page > this.count) return;
			this.select();
			if (page === this.card.page) return;
			this.card.page = page;
			this.board.save();
			this.render();
		}

		open() {
			const { app } = this.board;
			const paper = app.byKey.get(this.card.key);
			if (this.ready && paper?.pdf?.key === this.card.attachment) {
				app.host.openPDF(paper.id, this.card.page - 1).catch(error => {
					if (this.el.isConnected) this.board.message(error.message);
				});
			}
		}

		// Zoom and resize stretch the last frame immediately. Only the active
		// card needs a reading-resolution bitmap after the gesture settles.
		resolution() {
			if (this.board.selection !== this.card.id) return 512;
			const width = this.body.getBoundingClientRect().width * window.devicePixelRatio;
			return Math.max(512, Math.min(1792, Math.ceil(width / 256) * 256));
		}

		refine() {
			if (this.ready && this.width !== this.resolution()) this.render(true);
		}

		// Undo draws every card again. A page that is still the right one moves
		// over from the card's previous element and needs no second render.
		adopt(previous) {
			const canvas = previous?.ready && previous.body.querySelector("canvas");
			if (!canvas || previous.paper !== this.paper || previous.card.page !== this.card.page
				|| previous.card.attachment !== this.card.attachment) return;
			// Supersede the render that the new card has just requested.
			this.request++;
			this.count = previous.count;
			this.width = previous.width;
			this.sourceVersion = previous.sourceVersion;
			this.body.replaceChildren(canvas);
			this.ready = true;
			this.update?.();
			if (this.resolution() !== this.width) this.board.refineSoon();
		}

		// A linked file can change on disk without changing its Zotero key.
		// Check the version in the same bounded queue as page renders. A newer
		// page request already checks its source, so it supersedes this check.
		async refreshSource() {
			const { pages } = this.board.desk;
			const request = this.request;
			const current = () => this.body.isConnected && !pages.closed && request === this.request;
			const version = await pages.schedule(() => pages.version(this.paper.id), current).catch(() => null);
			if (!current() || version === (this.sourceVersion ?? null)) return;
			this.count = 0;
			this.sourceVersion = null;
			await this.render();
		}

		async render(refine = false) {
			const { card, body, board, paper } = this;
			const { page, attachment } = card;
			const { pages } = board.desk;
			const revision = board.revision;
			const request = ++this.request;
			const current = () => body.isConnected && !pages.closed && request === this.request &&
				board.revision === revision && card.page === page && board.app.byKey.get(card.key)?.pdf?.key === attachment;
			const width = this.resolution();
			this.width = width;
			if (!refine) {
				this.ready = false;
				body.textContent = "Loading page…";
				this.update?.();
			}
			try {
				const result = await pages.schedule(async () => {
					const version = await pages.version(paper.id);
					if (!current()) return null;
					this.sourceVersion = version;
					const known = pages.picture(version, page, width);
					if (known) return { ...known, actual: page };
					return pages.withDocument(paper.id, version, async doc => {
						if (!current() || !doc.numPages) return null;
						if (page > doc.numPages && !this.live) return null;
						const actual = Math.min(page, doc.numPages);
						const canvas = await pages.render(doc, actual, width);
						pages.keepPicture(version, actual, width, canvas, doc.numPages);
						return { canvas, actual, count: doc.numPages };
					});
				}, current, board.selection === card.id);
				if (!current()) return;
				if (result) {
					const { canvas, actual, count } = result;
					if (card.page !== actual) {
						card.page = actual;
						board.save();
					}
					this.count = count;
					canvas.setAttribute("aria-label", paper.label + ", page " + actual + " of " + count);
					body.replaceChildren(canvas);
					this.ready = true;
					this.update?.();
					if (this.resolution() !== width) board.refineSoon();
					return;
				}
			}
			catch {
				if (!current()) return;
			}
			if (!refine) {
				body.textContent = "Page unavailable. " + paper.title;
				this.update?.();
			}
		}
	}

	window.CGCanvasPDF = CanvasPDF;
})();
