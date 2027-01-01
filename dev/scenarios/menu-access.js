/* Inspect the menus Zotero actually builds in a disposable library. Stop the
 * collection commands at the graph and lookup boundary before any work starts. */
/* global Zotero */
/* exported scenario */
"use strict";

const tools = {
	"menu-open-selection": "Show Graph of Selected Collection or Library",
	"menu-open-items": "Show Graph of Selected Items",
	"menu-read-selection": "Extract References for Collection or Library",
	"menu-fetch-selection": "Look Up References Online for Collection or Library…",
	"menu-read-items": "Extract References for Selected Items",
	"menu-fetch-items": "Look Up References Online for Selected Items…",
	"menu-extraction": "Reference Extraction…",
	"menu-stop-reading": "Stop Extracting References",
	"menu-clear-cache": "Delete Stored Citation Data…",
	"menu-preferences": "Citation Graph Settings…"
};
const collections = {
	"collection-open": "Show Citation Graph",
	"collection-read": "Extract References from PDFs",
	"collection-fetch": "Look Up References Online…"
};
const items = {
	"item-focus": "Show in Citation Graph",
	"item-open": "Show Citation Graph of Selected Items",
	"item-read": "Extract References from Selected PDFs",
	"item-fetch": "Look Up References Online…",
	"item-canvas": "Add to Canvas…"
};

function check(test, why) {
	if (!test) throw Error(why);
}

// A popup lives outside the main window. Copy its live XUL rendering, not a
// reconstructed list of the commands. A system menu bar may have no XUL box.
async function snapshot(dev, popup, name) {
	const { win } = dev;
	const { width, height } = popup.getBoundingClientRect();
	if (!width || !height) return null;
	const copy = win.document.createElementNS("http://www.w3.org/1999/xhtml", "div");
	const oldID = popup.id;
	try {
		if (!oldID) popup.id = "cg-menu-capture";
		Object.assign(copy.style, {
			position: "fixed", left: "8px", top: "8px", zIndex: "2147483647",
			width: width + "px", height: height + "px", pointerEvents: "none",
			backgroundColor: "Menu", backgroundImage: "-moz-element(#" + popup.id + ")",
			colorScheme: win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
		});
		win.document.documentElement.append(copy);
		await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
		return await dev.shot("menu-" + name, { element: copy, scale: 3 });
	}
	finally {
		copy.remove();
		if (!oldID) popup.removeAttribute("id");
	}
}

function command(menu, key) {
	return menu.querySelector('[data-l10n-id="citation-graph-' + key + '"]');
}

async function inspect(dev, popup, labels, disabled) {
	const rows = [];
	for (const [key, label] of Object.entries(labels)) {
		const item = command(popup, key);
		check(item && !item.hidden, "Missing " + key + " from " + popup.id);
		await dev.until(() => item.getAttribute("label"), 3000, key + " translation");
		check(item.getAttribute("label") === label, key + " reads " + item.getAttribute("label"));
		check(!!item.disabled === disabled.includes(key), key + " disabled=" + item.disabled);
		const icon = item.style.getPropertyValue("--custom-menu-icon-light");
		if (!key.startsWith("menu-")) {
			const path = key === "item-canvas" ? "canvas16.svg" : "glyph16.svg";
			check(icon.includes(path) && item.style.getPropertyValue("--custom-menu-icon-dark").includes(path), "Wrong icon for " + key);
		}
		const { x, y, width, height } = item.getBoundingClientRect();
		if (width && height) {
			check(item.scrollWidth <= item.clientWidth + 1, "Clipped " + key);
			check(!rows.some(row => row.x === x && row.y + row.height > y + 1), "Overlap at " + key);
		}
		rows.push({ label, disabled: !!item.disabled, icon, x, y, width, height });
	}
	return rows;
}

// Opening the parent runs Zotero's own popupshowing hooks. On macOS the
// Tools menu can belong to the system bar instead of a Gecko popup widget.
async function show(dev, popup, parent = null) {
	let showing = false;
	const observed = event => { if (event.target === popup) showing = true; };
	popup.addEventListener("popupshowing", observed);
	try {
		popup.openPopup(parent || dev.win.document.documentElement, parent ? "end_before" : "overlap", 0, 0, false, false);
		await new Promise(resolve => dev.win.requestAnimationFrame(() => dev.win.requestAnimationFrame(resolve)));
		if (!showing && Zotero.isMac && popup.closest("menubar")) {
			popup.dispatchEvent(new dev.win.Event("popupshowing", { bubbles: true, cancelable: true }));
			return "system menu events";
		}
		await dev.until(() => showing && popup.state === "open", 3000, "open " + (popup.id || parent?.label));
		return "open";
	}
	finally {
		popup.removeEventListener("popupshowing", observed);
	}
}

async function menu(dev, name, labels, disabled, activate) {
	const pane = dev.win.ZoteroPane;
	const fromTools = labels === tools;
	if (labels === items) await pane.buildItemContextMenu();
	if (labels === collections) await pane.buildCollectionContextMenu();
	const id = fromTools ? "menu_ToolsPopup" : labels === items ? "zotero-itemmenu" : "zotero-collectionmenu";
	const root = dev.win.document.getElementById(id);
	const opened = [];
	const result = { name };
	dev.report.menus.push(result);
	try {
		opened.push(root);
		result.root = await show(dev, root);
		const parent = fromTools ? command(root, "tools-submenu") : root.querySelector('[data-l10n-id="menu-custom-group-submenu"]');
		if (fromTools) result.parent = await inspect(dev, root, { "tools-submenu": "Citation Graph" }, []);
		if (parent) {
			const child = parent.querySelector("menupopup");
			opened.push(child);
			result.submenu = await show(dev, child, parent);
		}
		result.rows = await inspect(dev, root, labels, disabled);
		result.shot = await snapshot(dev, opened.at(-1), name);
		if (activate) await activate(root);
		return result;
	}
	finally {
		for (const popup of opened.reverse()) {
			if (popup.state === "closed") {
				popup.dispatchEvent(new dev.win.Event("popuphidden", { bubbles: true }));
				continue;
			}
			// A second right click while the previous widget is fading out is
			// ignored by Gecko, even if the table has changed its selection.
			popup.hidePopup();
			await dev.until(() => popup.state === "closed", 3000, "dismiss " + popup.id);
		}
	}
}

async function scenario(dev) {
	const { collection, items: papers } = await dev.seed({ limit: 3 });
	const note = async parent => {
		const item = new Zotero.Item("note");
		item.libraryID = collection.libraryID;
		if (parent) item.parentID = parent.id;
		else item.setCollections([collection.id]);
		item.setNote("<p>Menu test</p>");
		await item.saveTx();
		return item;
	};
	const child = await note(papers[0]), standalone = await note(null);
	const pane = dev.win.ZoteroPane;
	dev.report.menus = [];
	Zotero.Prefs.set("recursiveCollections", true);
	try {
		await dev.selectCollection(collection);
		const table = (pane.libraryView || pane).itemsView;
		const select = async (...records) => {
			const ids = records.map(record => record.id);
			if (!ids.length) table.selection.clearSelection();
			else if (ids.length === 1) await table.selectItem(ids[0]);
			else await table.selectItems(ids);
			await dev.until(() => {
				const actual = table.getSelectedItems();
				return ids.length === actual.length && actual.every(item => ids.includes(item.id));
			}, 5000, "selection " + ids.join());
		};
		await dev.step("Tools before selection", async () => {
			await select();
			await menu(dev, "empty-tools", tools, ["menu-open-items", "menu-read-items", "menu-fetch-items", "menu-extraction", "menu-stop-reading"]);
		});
		await dev.step("collection commands", async () => {
			const plugin = Zotero.CitationGraph;
			const { openGraph, readPDFScope, fetchScope } = plugin;
			const targets = dev.report.menuTargets = [];
			try {
				plugin.openGraph = async scope => targets.push({ action: "open", scope });
				plugin.readPDFScope = async scope => targets.push({ action: "read", scope });
				plugin.fetchScope = async scope => targets.push({ action: "fetch", scope });
				await menu(dev, "collection", collections, [], root => {
					for (const key of Object.keys(collections)) command(root, key).doCommand();
				});
				await dev.until(() => targets.length === 3, 3000, "three collection commands");
				check(targets.map(target => target.action).join() === "open,read,fetch", "Incorrect collection command");
				check(targets.every(({ scope }) => scope?.type === "collection" && scope.id === collection.id),
					"Expected collection " + collection.id + ", got " + JSON.stringify(targets));
			}
			finally {
				Object.assign(plugin, { openGraph, readPDFScope, fetchScope });
			}
		});
		await dev.step("one paper and Tools", async () => {
			await select(papers[0]);
			await menu(dev, "paper-tools", tools, ["menu-extraction", "menu-stop-reading"]);
			await menu(dev, "paper", items, []);
		});
		await dev.step("multiple papers", async () => {
			await select(...papers);
			await menu(dev, "papers", items, ["item-focus"]);
		});
		await dev.step("child note", async () => {
			await select(child);
			await menu(dev, "child", items, []);
		});
		await dev.step("standalone note", async () => {
			await select(standalone);
			await menu(dev, "standalone", items, Object.keys(items));
		});
	}
	finally {
		Zotero.Prefs.clear("recursiveCollections");
	}
}
