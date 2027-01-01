// Exercise the modeless dialog's queue adapter independently of the network and Gecko.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

class Element extends EventTarget {
	constructor(ownerDocument) {
		super();
		this.ownerDocument = ownerDocument;
		this.children = [];
		this.dataset = {};
		this.style = {};
	}

	setAttribute(name, value) { this[name] = String(value); }
	append(node) { this.children.push(node); }
	prepend(node) { this.children.unshift(node); }
	replaceChildren(...nodes) { this.children = nodes; }
	get firstElementChild() { return this.children[0]; }
	fire(type) { this.dispatchEvent(new Event(type)); }
}

function windowFixture() {
	const nodes = new Map();
	const doc = {
		createElementNS: () => new Element(doc),
		createXULElement: () => new Element(doc),
		getElementById(id) {
			if (!nodes.has(id)) nodes.set(id, new Element(doc));
			return nodes.get(id);
		}
	};
	const dialog = new Element();
	const header = new Element(doc), cell = new Element(doc), title = new Element(doc);
	const row = new Element(doc);
	row.id = "test-progress-queue-table-row-0";
	row.querySelector = selector => selector === ".cell.message" ? cell : title;
	const tree = doc.getElementById("tree");
	tree.querySelector = () => header;
	tree.querySelectorAll = () => [row];
	dialog.document = doc;
	dialog.MutationObserver = class {
		observe() {}
		disconnect() { dialog.disconnected = true; }
	};
	dialog.close = () => { dialog.closed = true; dialog.fire("unload"); };
	dialog.focus = () => { dialog.focused = true; };
	return { dialog, row, header, cell, title };
}

function fixture() {
	const queue = { ROW_SUCCEEDED: 4, ROW_FAILED: 3, ROW_PROCESSING: 2, ROW_QUEUED: 1 };
	const context = vm.createContext({ Zotero: { ProgressQueue: queue, UIProperties: { registerRoot() {} } } });
	loadScript(context, "src/extractionWindow.js");
	const runs = [], opened = [];
	const win = {
		openDialog(url, name, features, options) {
			assert.equal(url, "chrome://zotero/content/progressQueueDialog.xhtml");
			assert.doesNotMatch(features, /modal/);
			const openedWindow = { ...windowFixture(), queue: options.progressQueue };
			opened.push(openedWindow);
			return openedWindow.dialog;
		}
	};
	const task = {
		id: 1, mode: "pdf", running: true, completed: 0, progress: 0.4, sources: ["pdf", "openalex", "s2"], message: "Extracting references from PDFs",
		rows: [{ id: 8, title: "<i>Test</i>", status: "running", pdf: "running", openalex: "idle", s2: "idle" }]
	};
	const extraction = {
		current: task, active: new Set([task]),
		select(entry) { this.current = entry; },
		run(mode, owner) { assert.equal(owner, win); runs.push(mode); }
	};
	const view = new context.CitationGraphExtractionWindow({ extraction }, win);
	const first = view.open();
	assert.equal(opened[0].queue.getTotal(), 1, "The initial native table mounted empty");
	first.fire("pageshow");
	return { task, extraction, opened, view, runs, ...opened[0] };
}

test("the native queue tracks progress, renders plain titles and decorates only visible source cells", () => {
	const { task, view, header, title, queue, row, cell } = fixture();
	assert.equal(view.progress.value, 40);
	assert.equal(view.label.value, "Extracting references from PDFs · 0 of 1");
	assert.ok(view.local.disabled && view.online.disabled);
	assert.equal(title.title, "<i>Test</i>");
	assert.equal(queue.getRows()[0].id, row.dataset.itemId);
	assert.equal(queue.getRows()[0].status, 2);
	assert.deepEqual(header.firstElementChild.children.map(part => part.title), ["Status", "PDF", "OpenAlex", "Semantic Scholar"]);

	let updates = 0;
	const refresh = () => updates++;
	queue.addListener("rowupdated", refresh);
	task.rows = Array.from({ length: 25000 }, (_, id) => ({ id, title: "Work " + id, status: "done", pdf: "cached" }));
	task.progress = 1;
	row.id = "test-progress-queue-table-row-24999";
	view.render(task);
	const rows = queue.getRows();
	assert.equal(queue.getTotal(), 25000);
	assert.equal(rows[24999].status, 4);
	assert.equal(title.title, "Work 24999");
	assert.equal(cell.firstElementChild.children[1].textContent, "✓");
	assert.equal(cell.firstElementChild.children[1].title, "PDF: Cached");
	queue.removeListener("rowupdated", refresh);
	task.rows[24999].openalex = "empty";
	view.render(task);
	assert.equal(queue.getRows(), rows, "Updating one paper rebuilt all native rows");
	assert.equal(updates, 1);
	assert.equal(cell.firstElementChild.children[2].title, "OpenAlex: No references");
	assert.match(rows[24999].message, /OpenAlex No references/);
	const current = cell.firstElementChild;
	view.table.paint(view.tree);
	assert.equal(cell.firstElementChild, current, "A mutation triggered another replacement");
});

test("reopening and switching jobs do not start an extraction or cancel the current one", () => {
	const { task, extraction, opened, view, dialog, runs } = fixture();
	assert.equal(view.open(), dialog);
	assert.ok(dialog.focused && view.menu.hidden);
	assert.equal(opened.length, 1);
	const second = { ...task, id: 2, mode: "verify" };
	extraction.active.add(second);
	view.render(task);
	assert.equal(view.menu.hidden, false);
	view.menu.value = "2";
	view.menu.fire("command");
	assert.equal(extraction.current, second);
	dialog.document.getElementById("close-button").fire("command");
	assert.ok(dialog.closed && dialog.disconnected && !view.dialog);
	assert.ok(task.running && second.running);
	extraction.active.delete(second);
	second.progress = 1;
	second.running = false;
	view.open().fire("pageshow");
	assert.equal(view.progress.value, 100);
	assert.ok(view.menu.hidden);
	assert.equal(view.local.label, "Run Local Reference Extraction");
	assert.equal(view.online.label, "Run Reference Extraction with APIs");
	assert.deepEqual(runs, []);
	view.local.fire("command");
	view.online.fire("command");
	assert.deepEqual(runs, ["pdf", "verify"]);
	second.sources = ["pdf"];
	view.render(second);
	assert.ok(!view.local.disabled && view.online.disabled);
	second.sources = ["openalex"];
	view.render(second);
	assert.ok(view.local.disabled && !view.online.disabled);
	view.render(null);
	assert.ok(view.local.disabled && view.online.disabled);
	view.close();
	assert.ok(opened[1].dialog.closed);
	view.close();
});
