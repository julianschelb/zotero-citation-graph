/* What happens in the background, told in the status bar: a citation lookup while
 * it runs, what it found and why it failed. It is one line that takes no focus
 * and covers nothing. The sentences behind it open on request, above the bar. */
(function () {
	"use strict";

	const { icon } = window.CGPageTools;
	const LINGER = { done: 5000, warning: 14000 };

	const items = count => count === 1 ? "1 item" : `${count} items`;

	function missingItems(count, openAlexOnly) {
		const where = openAlexOnly ? "not in OpenAlex" : "in neither OpenAlex nor Semantic Scholar";
		if (count === 1) return `1 item is ${where}. It stays in the view, without links of its own.`;
		return `${count} items are ${where}. They stay in the view, without links of their own.`;
	}

	/** What a finished lookup found: one line, and the sentences behind it. */
	function lookupResult({ attempted = 0, resolved = 0, incomplete = 0, throttled = [], openAlexOnly = false } = {}) {
		if (!attempted) return { text: "All items had been looked up already", details: [], tone: "done" };
		let summary = `${resolved} of ${items(attempted)} found`;
		const details = [];
		if (incomplete) {
			// A complete outage says nothing about whether the catalogues know these papers.
			if (!resolved && incomplete === attempted) {
				summary = throttled.length ? "Request limit reached" : "Service unavailable";
			}
			const cause = throttled.length ? `${throttled.join(" and ")} limited the number of requests` : "A service did not answer";
			details.push(`${cause}. ${items(incomplete)} ${incomplete === 1 ? "is" : "are"} incomplete and will be looked up again next time.`);
			if (throttled.length) details.push("An API key raises the limit.");
		}
		// A paper that a service did not answer for may still be found. Only the rest is in neither catalogue.
		const unknown = Math.max(0, attempted - resolved - incomplete);
		if (unknown) details.push(missingItems(unknown, openAlexOnly));
		return {
			text: incomplete ? `${summary} · ${incomplete} to retry` : summary,
			details, tone: incomplete ? "warning" : "done", settings: throttled.length > 0
		};
	}

	class Notice {
		/** @param {HTMLElement} bar - the status bar. The note takes the place of its message. */
		constructor(app, bar) {
			this.app = app;
			this.bar = bar;
			this.root = document.createElement("span");
			this.root.className = "note";
			this.root.id = "status-note";
			this.root.setAttribute("role", "status");
			this.root.hidden = true;
			this.root.innerHTML = `<span class="note-text"></span>
				<button class="link" id="note-more" aria-expanded="false" aria-controls="note-details">Details</button>
				<button class="link" id="note-action" hidden></button>
				<button class="tb" id="note-close" title="Dismiss" aria-label="Dismiss">${icon("close")}</button>`;
			this.text = this.root.querySelector(".note-text");
			this.more = this.root.querySelector("#note-more");
			this.action = this.root.querySelector("#note-action");
			this.meter = document.createElement("span");
			this.meter.className = "note-meter";
			this.meter.hidden = true;
			this.sheet = document.createElement("div");
			this.sheet.className = "note-details";
			this.sheet.id = "note-details";
			this.sheet.setAttribute("role", "note");
			this.sheet.hidden = true;
			bar.querySelector("#status-msg").after(this.root);
			bar.append(this.meter);
			bar.after(this.sheet);
			this.more.onclick = () => this.unfold(this.sheet.hidden);
			this.close = this.root.querySelector("#note-close");
			this.close.onclick = () => this.root.dataset.tone === "busy" ? this.cancelLookup() : this.hide();
			this.root.addEventListener("keydown", event => {
				if (event.key === "Escape" && !this.sheet.hidden) this.unfold(false);
			});
		}

		async cancelLookup() {
			try {
				await this.app.host.cancelLookup();
			}
			catch (error) {
				this.failure("Could not stop the lookup", error.message);
			}
		}

		showHint(text) {
			if (this.shown) return;
			this.fill([text]);
			this.unfold(true);
		}

		hideHint() {
			if (!this.shown) this.unfold(false);
		}

		get shown() {
			return !this.root.hidden;
		}

		/**
		 * @param {object} note
		 * @param {string} note.text - the line in the status bar
		 * @param {string[]} [note.details] - sentences that open above the bar
		 * @param {"busy"|"done"|"warning"|"error"} [note.tone]
		 * @param {number} [note.fraction] - how far a running task is, from 0 to 1
		 * @param {{label: string, run: Function}} [note.action] - one thing to do about it
		 * @param {boolean} [note.settings] - offer the settings of the plugin among the details
		 */
		show({ text, details = [], tone = "done", fraction = null, action = null, settings = false }) {
			clearTimeout(this.timer);
			this.root.dataset.tone = tone;
			this.text.textContent = this.text.title = text;
			const closeTitle = tone === "busy" ? "Cancel lookup" : "Dismiss";
			if (this.close.title !== closeTitle) {
				this.close.title = closeTitle;
				this.close.setAttribute("aria-label", closeTitle);
				this.close.className = tone === "busy" ? "link" : "tb";
				this.close.innerHTML = tone === "busy" ? "Cancel" : icon("close");
			}
			this.more.title = "Show or hide details";
			this.more.hidden = !details.length;
			this.action.hidden = !action;
			this.action.title = this.action.textContent = action?.label || "";
			this.action.onclick = action ? () => {
				this.hide();
				action.run();
			} : null;
			this.fill(details, settings);
			this.unfold(false);
			this.meter.hidden = tone !== "busy";
			this.meter.style.width = tone === "busy" ? Math.round(Math.max(.04, Math.min(1, fraction ?? 0)) * 100) + "%" : "";
			this.root.hidden = false;
			this.bar.classList.add("noting");
			// A result leaves by itself, unless its sentences are being read. A failure stays.
			if (LINGER[tone]) this.timer = setTimeout(() => this.expire(), LINGER[tone]);
		}

		fill(details, settings) {
			this.sheet.replaceChildren(...details.map(sentence => {
				const line = document.createElement("p");
				line.textContent = sentence;
				return line;
			}));
			if (!settings) return;
			const open = document.createElement("button");
			open.className = "link";
			open.title = open.textContent = "Open Settings";
			open.onclick = () => this.app.host.openSettings();
			this.sheet.lastElementChild.append(" ", open);
		}

		unfold(open) {
			this.sheet.hidden = !open;
			this.more.setAttribute("aria-expanded", String(open));
			// The bar is two rows high in a narrow graph.
			if (open) this.sheet.style.bottom = Math.ceil(this.bar.getBoundingClientRect().height) + 6 + "px";
		}

		expire() {
			if (this.sheet.hidden && !this.root.matches(":hover, :focus-within")) this.hide();
			else this.timer = setTimeout(() => this.expire(), 3000);
		}

		hide() {
			clearTimeout(this.timer);
			this.unfold(false);
			this.root.hidden = this.meter.hidden = true;
			this.bar.classList.remove("noting");
		}

		/** A lookup as the host reports it: its start, each step, its result or its failure. */
		lookup({ phase, count, fraction, text, summary, message }, retry = null) {
			if (phase === "start") this.show({ text: `Looking up ${count === 1 ? "1 item" : count + " items"}…`, tone: "busy", fraction: 0 });
			else if (phase === "progress") this.show({ text: String(text || "Looking up citations…"), tone: "busy", fraction: Number(fraction) || 0 });
			else if (phase === "cancelled") this.show({ text: "Lookup cancelled" });
			else if (phase === "done") this.show(lookupResult(summary));
			else if (phase === "failed") this.failure("Could not look up citations", message, retry);
		}

		failure(text, message, retry = null) {
			this.show({
				text, tone: "error", details: message ? [String(message)] : [],
				action: retry ? { label: "Try Again", run: retry } : null
			});
		}
	}

	window.CGNotice = Notice;
	window.CGNotice.lookupResult = lookupResult;
})();
