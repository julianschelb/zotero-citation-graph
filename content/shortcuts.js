/* A single priority order for the picker, editors, active view and page shortcuts. */
(function () {
	"use strict";

	function focusSearch(app) {
		if (app.view && app.el.sidebar.hidden) app.command("sidebar");
		const input = app.view ? app.el.search : app.picker.input;
		input.focus();
		input.select();
	}

	function moveThroughHistory(app, event) {
		// Desk reserves Alt+Arrow for moving a card.
		if (!event.altKey || event.metaKey || event.ctrlKey || app.state.view === "desk") return false;
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
		app.navigation.move(event.key === "ArrowLeft" ? "back" : "forward");
		return true;
	}

	function openSelectionMenu(app, event) {
		const menuKey = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
		const mnemonic = event.key.toLowerCase() === "m" && !event.metaKey && !event.ctrlKey;
		if (!app.selected.size || !(menuKey || mnemonic)) return false;

		// Position a keyboard menu near the last selected paper.
		const paperID = [...app.selected].pop();
		const position = app.view.anchor?.(paperID) || { x: 300, y: 200 };
		app.paperMenu({ preventDefault() {}, clientX: position.x, clientY: position.y }, paperID);
		return true;
	}

	function runPageShortcut(app, event) {
		const unmodified = !event.metaKey && !event.ctrlKey;
		if (unmodified && !event.altKey && ["1", "2", "3"].includes(event.key)) {
			app.setView(["graph", "timeline", "desk"][Number(event.key) - 1]);
		}
		else if (unmodified && event.key.toLowerCase() === "l" && app.selected.size === 2) {
			const [sourceID, targetID] = app.selected;
			if (app.state.view === "desk") app.views.desk.addLink(sourceID, targetID, { edit: true });
			else app.addLink(sourceID, targetID);
		}
		else if (event.key === "+" || event.key === "=") app.view.zoom(1.25);
		else if (event.key === "-") app.view.zoom(0.8);
		else if (event.key === "0") app.view.fit(true);
		else if (event.key === "Escape") app.select([]);
		else if (event.key === "Enter" && app.selected.size === 1) app.command("open", [...app.selected][0]);
		else return false;
		return true;
	}

	window.CGShortcuts = {
		key(event) {
			if (event.defaultPrevented) return;
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" && (this.view || this.picker)) {
				event.preventDefault();
				focusSearch(this);
				return;
			}

			// Preserve text input and native button activation, including note editing.
			if (!this.view || event.target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(event.target.tagName)) return;
			if (event.key === "Enter" && event.target.closest?.("button")) return;

			// Give the current view first refusal on selection and navigation keys.
			if (moveThroughHistory(this, event) || this.view.key?.(event) || openSelectionMenu(this, event)) {
				event.preventDefault();
			}
			else if (!event.target.closest?.(".sidebar") && runPageShortcut(this, event)) {
				event.preventDefault();
			}
		}
	};
})();
