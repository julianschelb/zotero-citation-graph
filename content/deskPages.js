/* The page queue owns the live PDFs, their worker and image URLs for one
 * mounted Desk. DeskView destroys it on unmount. The pdf.js module is shared
 * for the tab. */
(function () {
	"use strict";

	const pictureBudget = 8e6; // pixels of drawn pages to keep, about 32 MB
	let pdfEngine; // One module and worker URL per tab, shared across view changes.
	class DeskPages {
		constructor(host) {
			this.host = host;
			// pdf.js asks for its decoders of scanned pages, character maps and standard
			// fonts by name. Without them a scan is a blank page.
			this.files = class {
				async fetch({ kind, filename }) {
					const bytes = await host.pdfFile(kind, filename);
					if (!bytes) throw new Error("Zotero has no " + filename);
					return bytes;
				}
			};
			this.urls = new Map();      // file version + page -> thumbnail
			this.docs = new Map();      // file version -> open PDF
			this.opening = new Map();   // share an in-flight PDF read between jobs
			this.loading = new Set();   // pdf.js loading tasks still opening their PDF
			this.inUse = new Map();
			this.drawn = new WeakMap(); // open PDF -> the page drawn last
			this.pictures = new Map();  // file version + page + width -> drawn page
			this.closingDocuments = 0;  // PDFs still taking their leave of the worker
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
			this.pictures.clear();
			this.stopWorker();
		}

		async closeDocument(doc) {
			this.closingDocuments++;
			// A tab may be closed while pdf.js is already tearing down its worker.
			try {
				await doc.destroy();
			}
			catch {
				// Worker already closed.
			}
			this.closingDocuments--;
			this.stopWorker();
		}

		/** One worker thread parses every PDF of this Desk. A pdf.js that cannot
		 * share one starts a worker for each document, as it did before. */
		sharedWorker(lib) {
			if (this.worker !== undefined) return this.worker;
			this.worker = null;
			try {
				const worker = new lib.PDFWorker();
				// A worker that cannot start must not fail every later PDF.
				worker.promise.catch(() => {
					if (this.worker === worker) this.worker = null;
				});
				this.worker = worker;
			}
			catch {
				// This pdf.js does not offer the class.
			}
			return this.worker;
		}

		// A PDF asks the worker to forget it and waits for the answer. Stopping
		// the worker first would leave its fonts and listeners on the page.
		stopWorker() {
			if (!this.closed || this.closingDocuments) return;
			this.worker?.destroy();
			this.worker = null;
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

		forgetThumbnail(result) {
			if (this.urls.get(result.key) !== result) return;
			this.urls.delete(result.key);
			URL.revokeObjectURL(result.url);
		}

		async render(doc, page, width) {
			const pdfPage = await doc.getPage(Math.max(1, Math.min(doc.numPages, page)));
			// pdf.js keeps the drawing commands and decoded images of every page
			// until told otherwise. Keep them for the page drawn last, which a
			// selection or zoom draws again, and release the page turned away from.
			const previous = this.drawn.get(doc);
			if (previous !== pdfPage) {
				previous?.cleanup?.();
				this.drawn.set(doc, pdfPage);
			}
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

		/** A copy of a page drawn before from this version of the file. A card
		 * returning to that page then needs neither the PDF nor the worker. */
		picture(version, page, width) {
			const key = [version, page, width].join(":");
			const known = this.pictures.get(key);
			if (!known) return null;
			this.pictures.delete(key);
			this.pictures.set(key, known);
			const canvas = document.createElement("canvas");
			canvas.width = known.canvas.width;
			canvas.height = known.canvas.height;
			canvas.getContext("2d").drawImage(known.canvas, 0, 0);
			return { canvas, count: known.count };
		}

		/** Keep the small pages of unselected cards. A single page at reading
		 * size would displace most of them. */
		keepPicture(version, page, width, canvas, count) {
			const area = picture => picture.canvas.width * picture.canvas.height;
			if (!(canvas.width * canvas.height <= pictureBudget / 8)) return;
			const key = [version, page, width].join(":");
			this.pictures.delete(key);
			this.pictures.set(key, { canvas, count });
			let total = 0;
			for (const picture of this.pictures.values()) total += area(picture);
			for (const [oldest, picture] of this.pictures) {
				if (total <= pictureBudget) break;
				this.pictures.delete(oldest);
				total -= area(picture);
			}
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
			const source = { data: pdf.bytes, isEvalSupported: false, BinaryDataFactory: this.files };
			const worker = this.sharedWorker(lib);
			if (worker) source.worker = worker;
			const task = lib.getDocument(source);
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

	window.CGDeskPages = DeskPages;
})();
