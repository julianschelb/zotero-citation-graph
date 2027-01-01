/* Zotero owns the item list, search and reader in the library. Keep the
 * graph's selection and colour controls in sync with that native list. */
(function () {
	"use strict";

	const { findElement, icon, strings } = window.CGPageTools;

	function menuButton(name, label) {
		return `<button class="tb text" id="tb-${name}" title="${label}" aria-label="${label}" aria-haspopup="menu">
			${icon(name)}<span>${label}</span>${icon("caret", "caret")}</button>`;
	}

	window.CGLibraryView = {
		libraryControls() {
			return menuButton("colour", "Colour") + menuButton("relations", strings.relations);
		},

		bindLibraryControls() {
			findElement("#tb-colour").onclick = event => this.menu(event.currentTarget, this.libraryColourMenu());
			findElement("#tb-relations").onclick = event => this.menu(event.currentTarget, this.libraryRelationsMenu());
		},

		libraryColourMenu() {
			const choices = Object.entries(strings.colourBy).map(([key, label]) => ({
				id: "colour:" + key, label, type: "radio", checked: this.state.colorBy === key
			}));
			if (this.groups.length) choices.push({ separator: true });
			if (this.hidden.size) choices.push({ id: "show-groups", label: "Show All Groups" });
			for (const group of this.groups) {
				choices.push({
					id: "group:" + group.key, label: `${group.name} (${group.count})`,
					type: "checkbox", checked: !this.hidden.has(group.key)
				});
			}
			return choices;
		},

		libraryRelationsMenu() {
			return Object.entries(strings.layers).map(([key, label]) => {
				const count = this.links[key]?.length || 0;
				const dashed = key === "citation" && this.pdfOnlyCount ? ` · ${this.pdfOnlyCount} dashed from PDFs` : "";
				return {
					id: "layer:" + key, label: `${label} (${count})${dashed}`, type: "checkbox",
					checked: this.state.layers[key], disabled: !count
				};
			});
		},

		// Send the same palette tokens the graph uses, including hidden rows.
		publishLibraryColours(groups) {
			const colours = this.nodes.map(node => {
				const group = groups.get(node.g);
				return [node.id, group.name, group.colour];
			});
			this.host.libraryColours(JSON.stringify(colours));
		},

		// The native tree can change while the initial graph is still loading.
		// Mirror its latest selection without stealing focus, panning or echoing.
		applyLibrarySelection(ids, heard) {
			if (!Array.isArray(ids)) return;
			// The host sent this before it heard the last selection made here.
			if (Number.isInteger(heard) && heard < (this.announced || 0)) return;
			if (!this.view) {
				this.pendingLibrarySelection = ids;
				return;
			}
			if (!this.settings.embedded) return;
			const selected = ids.map(String).filter(id => this.byID.has(id));
			if (selected.length === this.selected.size && selected.every(id => this.selected.has(id))) return;
			const added = selected.find(id => !this.selected.has(id));
			this.select(selected, { record: false, notify: false });
			// Graph and Timeline bring the paper into view once the selection rests. A canvas stays where it is.
			if (added) this.view.revealSoon?.(added);
		},

		/** Papers that the host has just allowed on this board, from a drop on the
		 * page or from a command in Zotero. Without a place they go beside the cards. */
		async dropLibraryPapers(ids, x, y) {
			if (!this.settings.board || !Array.isArray(ids) || !ids.length) return;
			if (ids.some(id => !this.byID.has(String(id)))) await this.refresh("detail");
			const canvas = this.view?.canvas;
			if (!canvas?.active) return;
			const placed = Number.isFinite(x) && Number.isFinite(y);
			canvas.addLibraryPapers(ids, placed ? canvas.point({ clientX: x, clientY: y }) : undefined);
		},

		// Open in Tab may reuse a matching tab that is still starting up.
		openLibraryView(view, ids, refresh = false) {
			if (!Object.hasOwn(strings.views, view) || !Array.isArray(ids)) return;
			this.settings.libraryResults = true;
			this.pendingGraph = this.pendingFocus = null;
			if (refresh || this.awaitingLibraryResults || !this.view) {
				this.pendingLibraryView = view;
				this.pendingLibrarySelection = ids;
				if (refresh || (this.picker && !this.picker.root.hidden)) {
					this.awaitingLibraryResults = true;
					return this.refresh("detail");
				}
				return;
			}

			// The source pane has already saved this choice. Keep the reused
			// tab's details pane in sync without queuing a duplicate save.
			if (this.state.view !== view) this.setView(view, { first: true });
			this.select(ids, { centre: ids.length === 1, record: false, notify: false });
			this.announceSelection();
		},

		// A saved translation is in screen pixels. Changing split, opening a
		// PDF or moving to a full tab must leave the same world point centred.
		frameLibraryView() {
			if (!this.settings.embedded && !this.settings.initialView) return;
			const viewport = this.view?.viewport;
			// The Timeline of the pane scrolls. Its size says nothing about the tab's camera.
			if (!viewport || this.view.panel) return;
			const { width, height } = this.el.stage.getBoundingClientRect();
			if (!width || !height) return;
			const key = this.view.layoutName || this.state.view;
			const frames = this.state.libraryFrames;
			const previous = frames?.[key];
			this.state.libraryFrames = { ...frames, [key]: [width, height] };
			if (!viewport.moved) return;
			if (!Array.isArray(previous) || previous.length !== 2 || !previous.every(n => Number.isFinite(n) && n > 0)) {
				// Old full tabs have no recorded size. Their offsets can place
				// the entire collection outside the much smaller library pane.
				if (this.settings.embedded) this.view.fit(false);
				return;
			}
			const [oldWidth, oldHeight] = previous;
			if (oldWidth === width && oldHeight === height) return;
			const { x, y, k } = viewport.t;
			viewport.set({ x: x + (width - oldWidth) / 2, y: y + (height - oldHeight) / 2, k });
		},

		lookupCount(count) {
			return count === 1 ? "1 needs a lookup" : count + " need a lookup";
		},

		// Preserve keyboard focus while updating both the tooltip and an open hint.
		setLookupServices(enabled) {
			this.lookupPreference = enabled;
			if (!this.settings) return;
			this.settings.useSemanticScholar = enabled;
			// Update the pending count without rebuilding the graph or sending a request.
			let changed = false;
			for (const paper of this.nodes || []) {
				if (!paper.pendingSemantic || paper.incomplete === enabled) continue;
				paper.incomplete = enabled;
				paper.notFound = !enabled && !paper.resolved;
				changed = true;
			}
			if (changed && this.data) {
				const focused = document.activeElement?.id;
				this.renderToolbarState();
				this.renderStatus();
				if (focused === "status-lookup" || focused === "status-read") {
					findElement("#" + focused)?.focus({ preventScroll: true });
				}
			}
			for (const id of ["#tb-lookup", "#status-lookup", "#note-lookup"]) {
				const button = findElement(id);
				if (!button) continue;
				this.describeLookup(button, this.pendingLookups());
				if (document.activeElement === button) this.note.showHint(button.title);
			}
		},

		// Native tooltips are hard to discover from a keyboard. Show the
		// same disclosure above the status bar before a lookup is started.
		describeLookup(button, count) {
			button.title = button.ariaDescription = this.onlineLookupTitle(count);
			button.onfocus = () => this.note.showHint(button.title);
			button.onblur = () => this.note.hideHint();
			button.onkeydown = event => {
				if (event.key === "Escape") this.note.hideHint();
			};
		},

		renderLibraryStatus(message) {
			const count = this.nodes.length;
			const total = this.data.total;
			const items = total > count ? `${count} of ${total} items` : count === 1 ? "1 item" : `${count} items`;
			const paper = this.selected.size === 1 && this.byID.get(this.selected.values().next().value);
			const summary = paper ? paper.label : this.selected.size ? `${this.selected.size} selected` : "";
			message.textContent = message.title = summary ? items + " · " + summary : items;
			if (!this.selected.size && !this.settings.board && count) this.libraryCitationCommands(message);
			if (!paper || !this.hidden.has(paper.g)) return;

			// A row can be selected in Zotero even when its group is hidden here.
			const reveal = document.createElement("button");
			reveal.id = "reveal-group";
			reveal.className = "link";
			reveal.textContent = "Show group";
			reveal.title = "Show the group containing " + paper.label;
			reveal.onclick = () => this.command("group", paper.g);
			message.prepend(reveal, " · ");
		},

		// The panel shares its toolbar with Zotero. Offer citation commands
		// beside the item count, leaving selection details in place.
		libraryCitationCommands(message) {
			// Keep the commands together when the count moves beside the zoom controls.
			const pdf = this.settings.sources?.pdf;
			const pending = this.pendingLookups();
			if (pdf || pending) {
				const count = document.createElement("span");
				count.className = "item-count";
				count.textContent = message.textContent;
				message.textContent = "";
				message.append(count, this.referenceActions(pdf, pending));
			}
			if (this.linkSources) {
				const links = document.createElement("span");
				links.className = "wide";
				const count = this.links.citation?.length || 0;
				links.textContent = ` · ${count === 1 ? "1 link" : count + " links"} from ${this.linkSources}`;
				message.title += links.textContent;
				message.append(links);
			}
		},

		referenceActions(pdf, pending) {
			const actions = document.createElement("span");
			actions.className = "reference-actions";
			const action = (name, label, title) => {
				const button = document.createElement("button");
				button.id = "status-" + name;
				button.className = "link";
				button.textContent = label;
				button.title = title;
				button.onclick = () => this.command(name);
				return button;
			};

			if (pdf) actions.append(action("read", strings.read, strings.readHint));
			if (!pending) return actions;

			if (pdf) {
				const divider = document.createElement("span");
				divider.className = "action-divider";
				divider.textContent = " · ";
				actions.append(divider);
			}
			else {
				const detail = document.createElement("span");
				detail.className = "pending-count";
				detail.textContent = this.lookupCount(pending) + " ";
				actions.append(detail);
			}
			const lookup = action("lookup", strings.lookup, "");
			this.describeLookup(lookup, pending);
			actions.append(lookup);
			return actions;
		}
	};
})();
