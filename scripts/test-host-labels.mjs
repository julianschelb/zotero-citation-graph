import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const host = vm.createContext({ CitationGraphResolver: {} });
for (const name of ["libraryLayout", "canvasList", "citations", "graphReader", "graphPane", "graphBridge"]) {
	loadScript(host, "src/" + name + ".js");
}

function element() {
	return {
		dataset: {}, children: [],
		setAttribute(name, value) { this[name] = value; },
		append(...children) { this.children.push(...children); },
		appendChild(child) { this.append(child); },
		replaceChildren(...children) { this.children = children; },
		after() {}, addEventListener() {},
		focus() { document.activeElement = this; }
	};
}
const document = { createElement: element, createElementNS: element, createXULElement: element };
const win = { document, addEventListener() {} };
const missing = [];
function checkTip(button, name) {
	if (!(button.title || button.tooltiptext)?.includes(name)) missing.push(name);
}

// Panel tabs can be truncated when Zotero stacks the library and reader.
const layout = new host.CitationGraphLibraryLayout(win, {});
for (const tab of Object.values(layout.tabList().buttons)) checkTip(tab, tab.textContent);
checkTip(layout.emptyCanvas().children.at(-1), "New Canvas");

const plugin = {
	pref: () => "", _libraryPanes: new Map(), tabOf: () => null, string: key => key,
	citationSources: () => ({ pdf: true, catalogue: true })
};
const shelf = Object.assign(Object.create(host.CitationGraphCanvasList.prototype), { win, plugin, tree: element() });
shelf.build();
checkTip(shelf.toggle, "Collapse");
shelf.setOpen(false, false);
checkTip(shelf.toggle, "Expand");
shelf.setOpen(true, false);

// If a different surface removes the focused board, the remaining rows
// must still have one tab stop. With none left, return to the disclosure.
shelf.list.contains = row => shelf.list.children.includes(row);
shelf.list.querySelector = () => shelf.list.children.find(row => row.tabIndex === 0);
shelf.boards = [{ id: "one", name: "One" }, { id: "two", name: "Two" }];
shelf.render();
shelf.list.children[0].focus();
shelf.boards.shift();
shelf.render();
if (document.activeElement !== shelf.list.children[0] || document.activeElement.tabIndex !== 0) missing.push("Remaining board focus");
shelf.boards.shift();
shelf.render();
if (document.activeElement !== shelf.toggle) missing.push("Empty list focus");

const body = Object.assign(element(), { ownerDocument: document });
const section = new host.CitationGraphSection(plugin, body, {});
section.render({ resolved: false, cites: [], citedBy: [], outside: [] });
checkTip(body.children.at(-2), "read");
checkTip(body.children.at(-1), "lookup");
checkTip(section.button("cg-more", "Show 12 more"), "Show 12 more");
checkTip(section.button("cg-mini-open", "Open full graph"), "Open full graph");

const reader = new host.CitationGraphReader(win, element());
checkTip(reader.splitter, "PDF");
const pane = { ...host.CitationGraphPane, createFrame: element, createItemPane: () => ({ details: {} }), connectItemPane() {} };
checkTip(pane.buildTab(win, { container: element() }, {}).splitter, "item pane");

// Collection names can exceed the width of the native menu.
const menu = element();
host.CitationGraphBridge.buildMenuItems(document, menu, [{ label: "Collection", items: [{ label: "Subcollection" }] }]);
checkTip(menu.children[0], "Collection");
checkTip(menu.children[0].children[0].children[0], "Subcollection");
assert.deepEqual(missing, [], "Host controls missing a tooltip or tab stop");
console.log("ok - native controls keep titles and the canvas list retains keyboard focus after removal");
