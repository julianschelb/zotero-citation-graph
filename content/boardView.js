/* A canvas page shows one named board. Its toolbar names the board and lists the
 * others of the library. A graph page has no board and no Canvas view: the two are
 * separate pages, each with a saved file of its own. */
(function () {
	"use strict";

	const { escapeHTML, icon, strings } = window.CGPageTools;

	window.CGBoardView = {
		/** Keep only the views that the host offers on this page. */
		limitViews(names) {
			if (!Array.isArray(names)) return;
			for (const key of Object.keys(strings.views)) {
				if (!names.includes(key)) delete strings.views[key];
			}
		},

		hasCanvas() {
			return Object.hasOwn(strings.views, "desk");
		},

		boardControl() {
			const board = this.settings.board;
			if (!board) return "";
			return `<button class="tb text" id="tb-board" aria-haspopup="menu" title="Choose, add, rename or delete a canvas">
				${icon("desk")}<span class="board-name">${escapeHTML(board.name)}</span>${icon("caret", "caret")}</button>`;
		},

		bindBoardControl() {
			const button = document.querySelector("#tb-board");
			if (!button) return;
			button.setAttribute("aria-label", "Canvas: " + this.settings.board.name);
			button.onclick = () => this.openBoardMenu(button).catch(error => this.host.showText("Canvas", error.message));
		},

		async openBoardMenu(button) {
			const { current, boards } = JSON.parse(await this.host.boards());
			const choices = boards.map(board => ({
				id: "board:open:" + board.id, label: board.name, type: "radio", checked: board.id === current
			}));
			choices.push({ separator: true }, { id: "board:new", label: "New Canvas…" },
				{ id: "board:rename", label: "Rename Canvas…" }, { id: "board:delete", label: "Delete Canvas…" });
			return this.menu(button, choices);
		},

		/** The host shows the prompts and replaces this page where the board changes. */
		async boardCommand(value) {
			const [action, id] = String(value).split(/:(.*)/s);
			try {
				if (action === "open" && id !== this.settings.board?.id) await this.host.chooseBoard(id);
				else if (action === "new") await this.host.newBoard();
				else if (action === "rename") await this.host.renameBoard();
				else if (action === "delete") await this.host.deleteBoard();
			}
			catch (error) {
				this.host.showText("Canvas", error.message);
			}
		},

		setBoardName(name) {
			if (!this.settings.board || typeof name !== "string") return;
			this.settings.board.name = name;
			const button = document.querySelector("#tb-board");
			if (!button) return;
			button.querySelector(".board-name").textContent = name;
			button.setAttribute("aria-label", "Canvas: " + name);
		},

		/** Add Paper beside Zotero's list takes the papers that are selected there. */
		async addLibrarySelection() {
			const ids = await this.host.addSelection();
			if (!ids.length) {
				this.view?.canvas?.message("Select a paper in the list first, or drag one here.");
				return;
			}
			await this.dropLibraryPapers(ids);
		}
	};
})();
