/* What happens in the background, told in the status bar: a citation lookup while
 * it runs, what it found and why it failed. It is one line that takes no focus
 * and covers nothing. The sentences behind it open on request, above the bar. */
(function () {
	"use strict";

	const { icon, strings } = window.CGPageTools;
	const LINGER = { done: 5000, warning: 14000 };

	const items = count => count === 1 ? "1 item" : `${count} items`;

	function missingItems(count, openAlexOnly, pdf) {
		const where = openAlexOnly ? "not in OpenAlex" : "in neither OpenAlex nor Semantic Scholar";
		const missing = count === 1 ? `1 item is ${where}. It stays` : `${count} items are ${where}. They stay`;
		const links = pdf ? ". Links from PDFs are still shown." : `, without links of ${count === 1 ? "its" : "their"} own.`;
		return missing + " in the view" + links;
	}

	/** What a finished lookup found: one line, and the sentences behind it. */
	function lookupResult({ attempted = 0, resolved = 0, incomplete = 0, throttled = [], openAlexOnly = false } = {}, pdf = false) {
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
		if (unknown) details.push(missingItems(unknown, openAlexOnly, pdf));
		return {
			text: incomplete ? `${summary} · ${incomplete} to retry` : summary,
			details, tone: incomplete ? "warning" : "done", settings: throttled.length > 0
		};
	}

	function readingStatus(links, stopped, error, possible) {
		// Announce an unreadable file even when Details stays closed.
		const parts = [links === 1 ? "1 link from PDFs" : `${links} links from PDFs`];
		if (stopped) parts.unshift("Stopped");
		if (error) parts.push((error === 1 ? "1 PDF" : error + " PDFs") + " unreadable");
		else if (possible) parts.push(possible + " possible");
		return parts.join(" · ");
	}

	// A possible match belongs to the paper's details, never the link total.
	function readingResult({ read, cached, links, possible, missing, empty, truncated, error, stopped }) {
		const files = count => count === 1 ? "1 PDF" : count + " PDFs";
		const saved = cached === 1 ? "1 saved result" : cached + " saved results";
		const details = [`${files(read)} checked · ${saved} reused`];
		if (possible) {
			const matches = possible === 1 ? "1 possible match appears" : possible + " possible matches appear";
			details.push(matches + " only in the paper details.");
		}
		if (missing) details.push("No PDF on this computer for " + (missing === 1 ? "1 item." : missing + " items."));
		if (empty) details.push(files(empty) + (empty === 1 ? " has" : " have") + " no text.");
		if (truncated) details.push(files(truncated) + (truncated === 1 ? " has" : " have") + " incomplete text.");
		if (error) details.push(`${files(error)} could not be read. Choose ${strings.read} to retry.`);
		if (stopped) details.push(`Choose ${strings.read} to continue with the remaining files.`);
		return {
			text: readingStatus(links, stopped, error, possible),
			details, tone: stopped || missing || empty || truncated || error ? "warning" : "done"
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
			this.meter.title = "Show reference extraction";
			this.meter.onclick = () => this.app.host.openExtraction();
			this.text.onclick = () => {
				if (!this.meter.hidden) this.app.host.openExtraction();
			};
			this.text.addEventListener("keydown", event => {
				if (!this.meter.hidden && (event.key === "Enter" || event.key === " ")) {
					event.preventDefault();
					this.app.host.openExtraction();
				}
			});
			this.meter.hidden = true;
			this.sheet = document.createElement("div");
			this.sheet.className = "note-details";
			this.sheet.id = "note-details";
			this.sheet.setAttribute("role", "note");
			this.sheet.setAttribute("aria-label", "Details");
			this.sheet.tabIndex = 0; // Long reports scroll in narrow graphs.
			this.sheet.hidden = true;
			bar.querySelector("#status-msg").after(this.root);
			bar.append(this.meter);
			bar.after(this.sheet);
			this.more.onclick = () => this.unfold(this.sheet.hidden);
			this.close = this.root.querySelector("#note-close");
			this.close.onclick = () => this.canCancelLookup ? this.cancelLookup() : this.hide();
			// Closing Details must not also clear the selected paper.
			const closeDetails = event => {
				if (event.key !== "Escape" || this.sheet.hidden) return;
				event.preventDefault();
				event.stopPropagation();
				this.unfold(false);
				this.more.focus();
			};
			this.root.addEventListener("keydown", closeDetails);
			this.sheet.addEventListener("keydown", closeDetails);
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
			this.automatic = false;
			this.root.dataset.tone = tone;
			this.text.textContent = this.text.title = text;
			// Local reading has its own Stop action. Only a catalogue lookup can be cancelled here.
			this.canCancelLookup = tone === "busy" && !action;
			const closeTitle = this.canCancelLookup ? "Cancel lookup" : "Dismiss";
			if (this.close.title !== closeTitle) {
				this.close.title = closeTitle;
				this.close.setAttribute("aria-label", closeTitle);
				this.close.className = this.canCancelLookup ? "link" : "tb";
				this.close.innerHTML = this.canCancelLookup ? "Cancel" : icon("close");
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
			this.text.tabIndex = this.meter.hidden ? -1 : 0;
			this.text.setAttribute("role", this.meter.hidden ? "status" : "button");
			if (!this.meter.hidden) this.text.title = text + " · Show reference extraction";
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

		// Never turn the focused Stop control into a network action. Put the
		// optional lookup in Details, beside what it would send.
		showPDFResult(summary, automatic) {
			const result = readingResult(summary);
			const offer = automatic && !summary.stopped && this.app.pendingLookups();
			if (offer) result.details.push("For additional links and citation counts, send titles or DOIs from this view to the enabled catalogues.");
			this.show(result);
			if (!offer) return;
			const lookup = document.createElement("button");
			lookup.className = "link";
			lookup.id = "note-lookup";
			lookup.textContent = strings.lookup;
			this.app.describeLookup(lookup, offer);
			lookup.onclick = () => {
				this.hide();
				if (this.app.pendingLookups()) this.app.command("lookup");
			};
			this.sheet.lastElementChild.append(" ", lookup);
		}

		pdfProgress({ phase, fraction, text, summary, message, automatic }, retry) {
			if (phase === "idle") this.hide();
			else if (phase === "done") this.showPDFResult(summary, automatic);
			else if (phase === "failed") this.failure("Could not extract references from PDFs", message, retry);
			else if (phase === "start" || phase === "progress") this.show({
				text: text || "Extracting references…", tone: "busy", fraction: Number(fraction) || 0,
				action: { label: "Stop", run: () => this.app.host.stopReading(!!automatic) }
			});
		}

		/** A lookup as the host reports it: its start, each step, its result or its failure. */
		lookup(update, retry = null) {
			// A background check must never cover or dismiss an explicit lookup.
			if (update.automatic && this.shown && !this.automatic) return;
			if (update.pdf) {
				this.pdfProgress(update, retry);
				this.automatic = !!update.automatic;
				return;
			}
			const { phase, count, fraction, text, summary, message } = update;
			if (phase === "start") this.show({ text: `Looking up references for ${items(count)}…`, tone: "busy", fraction: 0 });
			else if (phase === "progress") this.show({ text: String(text || "Looking up references online…"), tone: "busy", fraction: Number(fraction) || 0 });
			else if (phase === "cancelled") this.show({ text: "Lookup cancelled" });
			else if (phase === "done") this.show(lookupResult(summary, this.app.nodes?.some(paper => paper.hasPDFLink)));
			else if (phase === "failed") this.failure("Could not look up references online", message, retry);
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
