/* Pan and zoom controls shared by Graph and Desk.
 *
 * Two fingers on a trackpad move the canvas, a pinch (or Ctrl/Cmd + wheel) zooms at the pointer,
 * a mouse wheel zooms, dragging the background moves. The transform is { x, y, k }: a point p of
 * the world is drawn at p * k + (x, y).
 */

(function () {
	"use strict";

	class Viewport {
		/**
		 * @param {Element} element - receives the wheel and background events
		 * @param {Function} onChange - called with the transform whenever it changes
		 * @param {Object} [options] - { min, max: zoom limits; isBackground(event): whether a press starts a pan }
		 */
		constructor(element, onChange, { min = 0.08, max = 4, isBackground = () => true } = {}) {
			this.element = element;
			this.onChange = onChange;
			this.defaultMin = min;
			this.min = min;
			this.max = max;
			this.t = { x: 0, y: 0, k: 1 };
			this.moved = false;                               // the user changed the view since the last fit()
			this._wheel = (event) => {
				event.preventDefault();
				const bounds = element.getBoundingClientRect();
				const pointerX = event.clientX - bounds.left;
				const pointerY = event.clientY - bounds.top;
				// A mouse wheel sends whole lines or large steps without a horizontal part; a trackpad sends small ones
				const mouseWheel = event.deltaMode !== 0 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY));
				if (event.ctrlKey || event.metaKey || mouseWheel) {
					const unit = event.deltaMode === 1 ? 0.08 : event.ctrlKey ? 0.01 : 0.0022;
					this.zoomAt(pointerX, pointerY, Math.exp(-event.deltaY * unit));
				}
				else {
					this.set({ x: this.t.x - event.deltaX, y: this.t.y - event.deltaY, k: this.t.k });
				}
				this.moved = true;
			};
			this._down = (event) => {
				if (event.button !== 0 && event.button !== 1) return;
				if (event.button === 0 && (!isBackground(event) || event.shiftKey)) return;
				if (this.endPan) return;
				this.stop();
				const start = { x: event.clientX, y: event.clientY, tx: this.t.x, ty: this.t.y };
				let dragged = false;
				const move = (ev) => {
					if (ev.pointerId !== event.pointerId) return;
					const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
					if (!dragged && Math.hypot(dx, dy) < 3) return;
					dragged = true;
					element.classList.add("panning");
					this.set({ x: start.tx + dx, y: start.ty + dy, k: this.t.k });
					this.moved = true;
				};
				// Changing views or losing focus during a drag may skip pointerup.
				const up = (ev) => {
					if (ev?.pointerId != null && ev.pointerId !== event.pointerId) return;
					window.removeEventListener("pointermove", move);
					window.removeEventListener("pointerup", up);
					window.removeEventListener("pointercancel", up);
					window.removeEventListener("blur", up);
					this.endPan = null;
					element.classList.remove("panning");
					this.panned = dragged;                        // lets the click that follows know it was a drag
					setTimeout(() => { this.panned = false; }, 0);
				};
				this.endPan = up;
				window.addEventListener("pointermove", move);
				window.addEventListener("pointerup", up);
				window.addEventListener("pointercancel", up);
				window.addEventListener("blur", up);
			};
			element.addEventListener("wheel", this._wheel, { passive: false });
			element.addEventListener("pointerdown", this._down);
		}

		destroy() {
			this.endPan?.();
			this.element.removeEventListener("wheel", this._wheel);
			this.element.removeEventListener("pointerdown", this._down);
			this.stop();
		}

		stop() {
			if (this._raf != null) cancelAnimationFrame(this._raf);
			this._raf = null;
		}

		set(t) {
			// A resize, a layout switch or a wheel gesture supersedes an animated fit.
			this.stop();
			if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.k)) return;
			this.t = { x: t.x, y: t.y, k: Math.max(this.min, Math.min(this.max, t.k)) };
			this.onChange(this.t);
		}

		zoomAt(px, py, factor) {
			this.set(this.scaled(px, py, factor));
		}

		/** Zoom in or out around the centre of the element (buttons, keys). */
		zoomBy(factor) {
			const bounds = this.element.getBoundingClientRect();
			this.animate(this.scaled(bounds.width / 2, bounds.height / 2, factor));
			this.moved = true;
		}

		scaled(px, py, factor) {
			const scale = Math.max(this.min, Math.min(this.max, this.t.k * factor));
			const ratio = scale / this.t.k;
			return { x: px - (px - this.t.x) * ratio, y: py - (py - this.t.y) * ratio, k: scale };
		}

		/** World point under a point of the element. */
		toWorld(px, py) {
			return { x: (px - this.t.x) / this.t.k, y: (py - this.t.y) / this.t.k };
		}

		/** The largest scale, up to maxZoom, at which a box of the world fits inside the padded element. */
		fitScale(box, { padding = 40, maxZoom = 1 } = {}) {
			const r = this.element.getBoundingClientRect();
			const w = Math.max(1, box.x1 - box.x0), h = Math.max(1, box.y1 - box.y0);
			return Math.min(maxZoom, (r.width - 2 * padding) / w, (r.height - 2 * padding) / h);
		}

		/**
		 * Show a box of the world as large as it fits, at most at 100 %.
		 * @param {Object} box - { x0, y0, x1, y1 }
		 * @param {Object} [options] - animate; extendMin: go below the usual minimum zoom; padding and maxZoom as for fitScale
		 */
		fit(box, options = {}) {
			const { animate = false, extendMin = false } = options;
			const r = this.element.getBoundingClientRect();
			const fitScale = this.fitScale(box, options);
			// A very wide Desk may need a smaller scale. Keep this floor during
			// subsequent wheel gestures and restore it on the next smaller Desk.
			if (extendMin && fitScale > 0) this.min = Math.max(1e-6, Math.min(this.defaultMin, fitScale));
			const k = Math.max(this.min, fitScale);
			const t = { x: r.width / 2 - k * (box.x0 + box.x1) / 2, y: r.height / 2 - k * (box.y0 + box.y1) / 2, k };
			this.moved = false;
			if (animate) this.animate(t);
			else this.set(t);
		}

		/** Bring a world point to the centre, zooming in if it would be too small to read. */
		centre(x, y, { minZoom = 0 } = {}) {
			const r = this.element.getBoundingClientRect();
			const k = Math.max(this.t.k, minZoom);
			this.animate({ x: r.width / 2 - k * x, y: r.height / 2 - k * y, k });
			this.moved = true;
		}

		/** True if a world box is fully inside the element. */
		shows(box, margin = 20) {
			const r = this.element.getBoundingClientRect();
			const { x, y, k } = this.t;
			return box.x0 * k + x >= margin && box.x1 * k + x <= r.width - margin && box.y0 * k + y >= margin && box.y1 * k + y <= r.height - margin;
		}

		animate(to, ms = 220) {
			if (ms <= 0 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
				this.set(to);
				return;
			}
			this.stop();
			const from = this.t;
			const start = performance.now();
			const step = (now) => {
				this._raf = null;
				const progress = Math.max(0, Math.min(1, (now - start) / ms));
				const eased = 1 - Math.pow(1 - progress, 3);
				this.set({
					x: from.x + (to.x - from.x) * eased,
					y: from.y + (to.y - from.y) * eased,
					k: from.k + (to.k - from.k) * eased
				});
				this._raf = progress < 1 ? requestAnimationFrame(step) : null;
			};
			this._raf = requestAnimationFrame(step);
		}
	}

	window.CGViewport = Viewport;
})();
