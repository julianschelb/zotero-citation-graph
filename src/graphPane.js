/* Native UI for a graph tab. The browser, optional PDF and details pane
 * follow one selection while preserving their own visibility and dimensions.
 */
/* global CitationGraphReader, CitationGraphModel, Zotero */
"use strict";

var CitationGraphPane = {
	/** A detached native section can keep its siblings alive. First let
	 * Zotero disconnect the whole pane, then separate its discarded sections. */
	releaseItemPane(details) {
		if (!details?.isConnected || !details.getPanes) return;
		try {
			const sections = Array.from(details.getPanes());
			details.parentNode?.removeChild(details);
			for (const section of sections) {
				// Some Zotero elements override remove() to edit the item.
				if (!section.isConnected) section.parentNode?.removeChild(section);
			}
		}
		catch (error) {
			Zotero.logError(error);
		}
	},

	/** Keep the graph and optional PDF inside one resizable area. Zotero's
	 * item pane and section buttons stay at the far end of the tab. */
	buildTab(win, tab, scope) {
		const doc = win.document;
		const box = doc.createXULElement("hbox");
		box.className = "citation-graph-tab";
		box.setAttribute("flex", "1");

		const workspace = doc.createXULElement("hbox");
		workspace.className = "citation-graph-workspace";
		workspace.setAttribute("flex", "1");
		const iframe = this.createFrame(doc);
		iframe.setAttribute("flex", "1");
		workspace.append(iframe);

		const splitter = doc.createXULElement("splitter");
		splitter.className = "citation-graph-splitter";
		splitter.setAttribute("aria-label", "Resize item pane");
		splitter.setAttribute("tooltiptext", "Resize item pane");
		splitter.setAttribute("resizebefore", "closest");
		splitter.setAttribute("resizeafter", "closest");
		splitter.setAttribute("collapse", "after");
		splitter.setAttribute("orient", "horizontal");

		// Native section buttons stay attached to the item pane to the right of the PDF.
		const sidebar = this.createItemPane(doc);
		box.append(workspace, splitter, sidebar.pane, sidebar.sidenav);
		tab.container.appendChild(box);
		sidebar.details.tabID = tab.id;
		sidebar.details.tabType = this.TAB_TYPE;
		sidebar.details.sidenav = sidebar.sidenav;

		const entry = { tabID: tab.id, win, iframe, scope, splitter, ...sidebar, selected: [], selectionToken: 0 };
		this.connectItemPane(entry);
		return entry;
	},

	createItemPane(doc) {
		const pane = doc.createXULElement("hbox");
		pane.className = "citation-graph-pane";
		pane.style.width = `${Math.max(320, Math.min(900, parseInt(this.pref("paneWidth", 360)) || 360))}px`;

		const deck = doc.createXULElement("deck");
		deck.className = "zotero-item-pane-content citation-graph-pane-deck";
		deck.setAttribute("flex", "1");
		const message = doc.createXULElement("vbox");
		message.className = "citation-graph-pane-message";
		message.setAttribute("pack", "center");
		message.setAttribute("align", "center");
		const text = doc.createXULElement("description");
		message.appendChild(text);
		const details = doc.createXULElement("item-details");
		deck.append(message, details);

		const sidenav = doc.createXULElement("item-pane-sidenav");
		sidenav.className = "zotero-view-item-sidenav";
		sidenav.setAttribute("no-context-notes", "true");
		pane.append(deck);
		return { pane, deck, details, message, text, sidenav };
	},

	connectItemPane(entry) {
		const { win, pane, splitter, deck, details, sidenav } = entry;

		// A narrow window temporarily overrides the user's saved preference.
		entry.narrow = win.innerWidth < 1100;
		const preferredOpen = this.pref("paneOpen", true) !== false;
		entry.autoClosed = preferredOpen && entry.narrow;
		pane.collapsed = !preferredOpen || entry.narrow;
		splitter.setAttribute("state", pane.collapsed ? "collapsed" : "");

		// Remember the width the user dragged the pane to
		splitter.addEventListener("command", () => {
			const width = Math.round(pane.getBoundingClientRect().width);
			if (width > 0) this.setPref("paneWidth", width);
		});
		entry.onResize = () => this.resizeTabPane(entry);
		win.addEventListener("resize", entry.onResize);

		// The first button on the rail toggles the graph's pane.
		sidenav.addEventListener("command", (event) => {
			if (event.target?.dataset?.action === "toggle-pane") this.togglePane(entry);
		});
		// Zotero only expands <item-pane> and <context-pane> itself. Open our
		// wrapper before its click handler measures and scrolls to the section.
		sidenav.addEventListener("click", event => {
			if (event.button !== 0 || event.detail !== 1 || deck.selectedPanel !== details) return;
			if (!event.target.matches(".btn[data-pane]:not([disabled])")) return;
			// A section chosen by the user takes precedence over the initial Citations pin.
			entry.initialPinHandled = true;
			this.followPreviewResize(entry, event.target.dataset.pane);
			if (!pane.collapsed) return;
			this.togglePane(entry);
			// Reflowing both documents can interrupt Zotero's scroll to the
			// clicked section. Align it once the expanded pane has a size.
			if (entry.reader) {
				const section = event.target.dataset.pane;
				const selection = entry.selectionToken;
				win.requestAnimationFrame(() => {
					if (entry.closed || pane.collapsed || selection !== entry.selectionToken) return;
					details.scrollToPane(section, "instant").catch(error => Zotero.logError(error));
				});
			}
		}, true);
	},

	/** Zotero renders a PDF preview after scrolling to Attachments. If the
	 * reader has already chosen a section below it, the new space can move
	 * that section out of sight. Follow the preview only for this rail click. */
	followPreviewResize(entry, target) {
		entry.stopPreviewWatch?.();
		if (target !== this._paneID && target !== this._previewPaneID) return;
		const { win, details } = entry;
		const section = details.getEnabledPane(target);
		const attachments = details.getEnabledPane("attachments");
		if (!section || !attachments || !details.item?.getAttachments?.().length) return;
		const bounds = element => element.getBoundingClientRect();
		if (bounds(attachments).top >= bounds(section).top) return;

		// Stop on the next action. Scrolling by hand must always take priority.
		const cancel = new win.AbortController();
		// Native smooth scrolling can finish after the new heights arrive.
		// Check the destination again at scrollend, including the mini graph
		// above Citations, which also renders lazily.
		const align = () => {
			if (entry.closed || entry.pane.collapsed || win.Zotero_Tabs.selectedID !== entry.tabID) return stop();
			if (!section.isConnected) return stop();
			if (Math.abs(bounds(section).top - bounds(section.parentElement).top) < 2) return;
			details.scrollToPane(target, "instant").catch(error => Zotero.logError(error));
		};
		const previous = [attachments, details.getEnabledPane(this._previewPaneID)]
			.filter(pane => pane && bounds(pane).top < bounds(section).top);
		const heights = new Map(previous.map(pane => [pane, bounds(pane).height]));
		const observer = new win.ResizeObserver(entries => {
			for (const { target: pane } of entries) {
				const height = bounds(pane).height;
				if (height === heights.get(pane)) continue;
				heights.set(pane, height);
				align();
			}
		});
		const stop = () => {
			cancel.abort();
			observer.disconnect();
			win.clearTimeout(timer);
			entry.stopPreviewWatch = null;
		};
		// Match the native pane's three-second budget for a smooth scroll.
		const timer = win.setTimeout(stop, 3000);
		entry.stopPreviewWatch = stop;
		// Nested PDF previews dispatch resize events of their own. Those
		// belong to the layout change we are waiting for, not a user action.
		for (const type of ["wheel", "pointerdown", "keydown"]) {
			win.addEventListener(type, stop, { capture: true, signal: cancel.signal });
		}
		section.parentElement.addEventListener("scrollend", align, { signal: cancel.signal });
		for (const pane of previous) observer.observe(pane);
	},

	/** Restore the item pane when a narrow window widens. */
	resizeTabPane(entry) {
		if (entry.reader && entry.win.innerWidth < 700) this.setReader(entry, false).catch(error => Zotero.logError(error));
		const narrow = entry.win.innerWidth < 1100;
		// Expanding a section also resizes the graph and PDF. Only collapse
		// automatically when the window crosses into the narrow layout.
		if (narrow === entry.narrow) return;
		entry.narrow = narrow;
		if (narrow && !entry.pane.collapsed) {
			entry.autoClosed = true;
			this.togglePane(entry, false);
		}
		else if (!narrow && entry.autoClosed) {
			entry.autoClosed = false;
			this.togglePane(entry, true);
		}
	},

	/** Toggling the PDF leaves the current item, pinned section and pane width alone. */
	async setReader(entry, open) {
		if (entry.closed || open === !!entry.reader || (open && entry.limited)) return;
		if (open && entry.win.innerWidth < 700) {
			this.post(entry.iframe, { cg: "notice", message: "Widen the Zotero window to read a PDF." });
			return;
		}
		if (open) {
			entry.reader = new CitationGraphReader(entry.win, entry.iframe, () => this.setReader(entry, false));
			this.refreshReader(entry);
		}
		else {
			const reader = entry.reader;
			if (!await reader.canClose() || entry.reader !== reader) return;
			reader.destroy();
			entry.reader = null;
			// Without a PDF the item pane goes by the selection alone again.
			if (!entry.selected.length) this.showSelection(entry, []);
		}
		this.post(entry.iframe, { cg: "reader", open });
	},

	/** Recheck the PDF after an attachment change without scrolling Zotero's
	 * item pane back to the pinned section on every saved annotation. */
	refreshReader(entry) {
		entry.reader?.select(Zotero.Items.get(entry.selected.map(Number)).filter(Boolean));
	},

	/** Keep the PDF and the details pane in sync with one selection. With nothing
	 * selected, both stay on the paper of the PDF that is open. */
	async showSelection(entry, ids) {
		entry.stopPreviewWatch?.();
		const token = entry.selectionToken = (entry.selectionToken || 0) + 1;
		entry.selected = ids.map(String);
		const items = Zotero.Items.get(ids.map(Number)).filter(Boolean);
		try {
			entry.reader?.select(items);
			const paper = items.length === 1 ? items[0] : !items.length && entry.reader?.subject;
			if (paper) {
				await this.showPaperDetails(entry, paper, token);
				return;
			}

			// A delayed count must never hide a paper chosen in the meantime.
			if (!items.length) {
				const total = entry.count ?? (await CitationGraphModel.collect(entry.scope)).items.length;
				if (token !== entry.selectionToken) return;
				entry.text.textContent = this.string("citation-graph-pane-none", { count: total });
			}
			else {
				entry.text.textContent = this.string("citation-graph-pane-several", { count: items.length });
			}
			entry.deck.selectedPanel = entry.message;
			entry.sidenav.toggleDefaultStatus(true);
		}
		catch (error) {
			Zotero.logError(error);
		}
	},

	async showPaperDetails(entry, item, token) {
		const { details, deck, sidenav } = entry;
		details.editable = item.isEditable() && !item.deleted;
		details.item = item;
		if (deck.selectedPanel !== details) {
			deck.selectedPanel = details;
			sidenav.toggleDefaultStatus(false);
		}
		// A late tab notification can leave the foreground pane suspended
		// after closing and reopening a graph. Only resume the active tab.
		if (details.skipRender && entry.tabID && entry.win.Zotero_Tabs?.selectedID === entry.tabID) {
			details.skipRender = false;
		}
		await details.render();

		// Zotero can defer the initial pin. Once it accepts the request,
		// leave later pin changes to the user, including in background tabs.
		if (token !== entry.selectionToken || entry.initialPinHandled || !this._paneID || entry.pane?.collapsed) return;
		details.pinnedPane = this._paneID;
		if (details.pinnedPane !== this._paneID) return;
		entry.initialPinHandled = true;
		if (!details.skipRender) await details.scrollToPane(this._paneID, "instant");
	},

	togglePane(entry, open = null) {
		const show = open === null ? entry.pane.collapsed : !!open;
		if (open === null) entry.autoClosed = false;         // the user decided
		entry.pane.collapsed = !show;
		entry.splitter.setAttribute("state", show ? "" : "collapsed");
		if (entry.win.innerWidth >= 1100) this.setPref("paneOpen", show);   // what a narrow window forces is not a preference
		// The first paper may have been selected while the window was narrow.
		if (show && !entry.initialPinHandled && entry.selected.length === 1) {
			this.showSelection(entry, entry.selected);
		}
		return show;
	}
};
