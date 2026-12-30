/* The column is registered once, but each library view can show a different
 * collection or colour mode. Cache item identities in Zotero, never colours. */
/* global Zotero */
"use strict";

var CitationGraphLibraryColours = {
	key: null,
	views: new Map(),

	// Zotero's own tag variables have different values. Only accept the
	// graph's palette from the page, never arbitrary styles or markup.
	palette: new Map([
		["--tag-blue", "light-dark(#368bcb, #64b1ef)"],
		["--tag-orange", "light-dark(#da8642, #eea066)"],
		["--tag-green", "light-dark(#379d77, #50c997)"],
		["--tag-red", "light-dark(#d76069, #f38288)"],
		["--tag-purple", "light-dark(#8d73c7, #b89aef)"],
		["--tag-yellow", "light-dark(#d7a11e, #e6b959)"],
		["--tag-teal", "light-dark(#1397a3, #52bcca)"],
		["--tag-magenta", "light-dark(#e56eee, rgba(229, 110, 238, .85))"],
		["--tag-gray", "#aaa"],
		["--tag-plum", "#a6507b"],
		["--tag-indigo", "#576dd9"]
	]),

	async register(pluginID) {
		if (this.key || !Zotero.ItemTreeManager?.registerColumn) return this.key;
		this.key = await Zotero.ItemTreeManager.registerColumn({
			pluginID, dataKey: "graphColour", label: "Graph colour",
			enabledTreeIDs: ["main"], showInColumnPicker: true,
			htmlLabel: '<span title="Graph colour" aria-label="Graph colour">●</span>',
			fixedWidth: true, width: "28", minWidth: 28, noPadding: true,
			dataProvider: item => item?.isRegularItem?.() ? String(item.id) : "",
			renderCell: (index, id, column, first, doc) => this.render(doc, column, id)
		});
		return this.key;
	},

	unregister() {
		for (const view of this.views.keys()) this.clear(view);
		const key = this.key;
		this.key = null;
		if (key) return Zotero.ItemTreeManager.unregisterColumn(key);
	},

	update(view, tree, entries) {
		if (!this.key || !tree || !Array.isArray(entries)) return;
		const groups = new Map();
		for (const entry of entries) {
			if (!Array.isArray(entry)) continue;
			const [id, name, token] = entry;
			const colour = this.palette.get(token);
			if (!colour || typeof name !== "string" || !/^[1-9]\d*$/.test(id)) continue;
			groups.set(String(id), { name, colour });
		}
		if (this.views.get(view)?.tree !== tree) this.clear(view);
		this.views.set(view, { tree, groups });
		this.repaint(tree, groups);
	},

	clear(view) {
		const record = this.views.get(view);
		if (!record) return;
		this.views.delete(view);
		this.repaint(record.tree, null);
	},

	// The renderer receives a document shared by multiple library tabs.
	// Resolve ownership once Zotero has attached the row to its actual tree.
	render(doc, column, id) {
		const cell = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
		cell.className = "cell cg-library-colour " + column.className;
		cell.style.cssText = "display:flex;align-items:center;justify-content:center;padding:0";
		if (!id) return cell;
		cell.dataset.itemId = id;
		const dot = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
		dot.className = "cell-text cg-library-dot";
		dot.style.cssText = "color-scheme:light dark;flex:none;width:10px;height:10px;border-radius:50%;padding:0";
		cell.append(dot);
		if (this.views.size) doc.defaultView.queueMicrotask(() => {
			for (const { tree, groups } of this.views.values()) {
				if (tree.contains(cell)) {
					this.paint(cell, groups);
					break;
				}
			}
		});
		return cell;
	},

	// Only repaint mounted cells. Refreshing the entire virtualized table
	// would reset the row cache and trigger another library refresh.
	repaint(tree, groups) {
		for (const cell of tree.querySelectorAll(".cg-library-colour[data-item-id]")) this.paint(cell, groups);
	},

	paint(cell, groups) {
		const group = groups?.get(cell.dataset.itemId);
		const dot = cell.querySelector(".cg-library-dot");
		if (!dot) return;
		dot.style.backgroundColor = group?.colour || "";
		cell.title = group?.name || "";
		if (group) cell.setAttribute("aria-label", group.name);
		else cell.removeAttribute("aria-label");
	}
};
