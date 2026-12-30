#!/usr/bin/env node
// Paper navigation is local to each tab. Use the real controller without a Zotero window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const window = {};
vm.runInNewContext(readFileSync(new URL("../content/navigation.js", import.meta.url), "utf8"), { window });

const destinations = {
	cites: [{ id: "2", label: "Ray 2020", title: "Beta", itemType: "book" }, { id: "9", title: "Outside" }],
	citedBy: [{ id: "3", title: "Gamma" }],
	notes: [{ id: "4", key: "NOTE1", title: "Reading\n  group" }],
	collections: [{ id: "5", title: "Methods / Editing" }]
};

function fixture() {
	const go = {
		classList: { add() {}, remove() {} },
		setAttribute(name, value) { this[name] = value; },
		getBoundingClientRect: () => ({ left: 10, top: 45 })
	};
	const app = {
		state: {
			view: "graph", colorBy: "group", hidden: [], graph: { layout: "force" },
			desk: { notes: [
				{ id: "linked", paperKeys: ["A"], text: "Check\n  proof" },
				{ id: "other", paperKeys: ["B"], text: "Unrelated" },
				{ id: "old", text: "Legacy note" }
			] }
		},
		byID: new Map([
			["1", { id: "1", key: "A", g: "a", title: "Alpha", pdf: true, notes: 1 }],
			["2", { id: "2", key: "B", g: "b", title: "Beta" }],
			["3", { id: "3", key: "C", g: "c", title: "Gamma" }]
		]),
		groups: [{ key: "a" }, { key: "b" }, { key: "c" }],
		selected: new Set(["1"]),
		hidden: new Set(),
		el: { search: { value: "" } },
		get query() { return this.el.search.value.trim().toLowerCase(); },
		matches: (paper, query) => paper.title.toLowerCase().includes(query),
		filterChanged() { this.lastFilter = this.query; },
		setHidden(keys) { this.state.hidden = keys; this.hidden = new Set(keys); },
		isVisible(paper) { return !this.hidden.has(paper.g); },
		setView(view) { this.state.view = view; },
		select(ids, { record = true, centre = false } = {}) {
			if (record && ids.length === 1) nav.remember({ paper: ids[0] });
			this.selected = new Set(ids);
			this.note = null;
			if (centre) this.centred = ids[0];
			nav.update();
		},
		goToPaper: id => nav.goToPaper(id),
		goToNote: id => nav.goToNote(id),
		navigatePaper(...args) { this.destination = args; },
		view: {
			viewport: { t: { x: 100, y: 70, k: 2 }, moved: true, set(t) { this.t = { ...t }; } },
			selectedNoteID: () => app.note,
			goToNote(id) { app.note = id; app.selected.clear(); return true; }
		},
		host: {
			navigation: async () => destinations,
			menu(items) { this.items = items; return this.choice; },
			showText(title, message) { throw new Error(title + " " + message); }
		}
	};
	const nav = new window.CGNavigation(app);
	nav.controls = { go, back: {}, forward: {} };
	nav.update();
	return { app, nav, go };
}

{
	const { app, nav } = fixture();
	app.el.search.value = "AlPhA";
	app.setHidden(["b", "c"]);
	assert.equal(nav.goToPaper("2"), true);
	assert.equal(app.centred, "2");
	assert.deepEqual([...app.hidden], ["c"], "reveal only the target's group");
	assert.equal(app.lastFilter, "");
	app.view.viewport.t.x = 300;
	app.view.viewport.moved = false;
	nav.move("back");
	assert.equal(app.centred, "1");
	assert.deepEqual([...app.hidden], ["b", "c"]);
	assert.equal(app.el.search.value, "AlPhA", "restore the original search, including capitalisation");
	assert.equal(app.lastFilter, "alpha");
	assert.deepEqual(app.view.viewport.t, { x: 100, y: 70, k: 2 });
	assert.equal(app.view.viewport.moved, true);
	nav.move("forward");
	assert.equal(app.centred, "2");
	assert.equal(app.view.viewport.t.x, 300);
	assert.equal(app.view.viewport.moved, false);
	nav.move("back");
	app.select([]);
	app.select(["3"]);
	assert.ok(nav.controls.forward.disabled, "a fresh selection after deselection replaces the forward path");
	nav.move("forward");
	assert.deepEqual([...app.selected], ["3"]);
}

{
	const { app, nav } = fixture();
	nav.goToPaper("2");
	app.state.graph.layout = "wheel";
	app.view.viewport.t = { x: 90, y: 120, k: 0.6 };
	nav.move("back");
	assert.equal(app.state.graph.layout, "wheel");
	assert.equal(app.view.viewport.t.k, 0.6, "a different layout cannot reuse the old framing");
	app.state.colorBy = "topic";
	app.setHidden(["topic-1"]);
	nav.move("forward");
	assert.deepEqual([...app.hidden], ["topic-1"], "a different grouping keeps its own filters");
}

{
	const { app, nav } = fixture();
	nav.goToNote("linked");
	assert.equal(app.state.view, "desk");
	nav.goToPaper("2");
	nav.move("back");
	assert.equal(app.note, "linked");
	nav.move("back");
	assert.equal(app.state.view, "graph");
	assert.equal(app.centred, "1");
	app.state.desk.notes = [];
	nav.move("forward");
	assert.equal(app.centred, "2", "skip the removed note");
	app.byID.delete("1");
	nav.update();
	assert.ok(nav.controls.back.disabled, "a removed paper cannot be visited");
	assert.equal(nav.goToPaper("1"), false);
	assert.equal(nav.goToNote("linked"), false);
	assert.deepEqual([...app.selected], ["2"]);
}

// The page of a graph has no canvas. Its menu offers no notes of a board to go
// to or to add, although the saved view of an earlier version still holds some.
{
	const { app, nav } = fixture();
	app.hasCanvas = () => false;
	app.host.choice = null;
	await nav.menu();
	const labels = app.host.items.map(entry => entry.label || "");
	assert.ok(labels.some(label => label.startsWith("References")));
	assert.equal(labels.some(label => /Canvas|Linked Note/.test(label)), false);
	assert.equal(nav.hasNote("linked"), false);
	app.hasCanvas = () => true;
	assert.equal(nav.hasNote("linked"), true);
}

{
	const { app, nav } = fixture();
	app.host.choice = "sticky:linked";
	await nav.menu();
	const items = app.host.items;
	const group = label => items.find(entry => entry.label?.startsWith(label)).items;
	assert.ok(items.some(entry => entry.id === "open"));
	assert.ok(items.some(entry => entry.label === "Add Zotero Note to Canvas…"));
	assert.equal(group("References")[0].id, "paper:2");
	assert.equal(group("References")[0].itemType, "book");
	assert.match(group("References")[1].label, /in Library/);
	assert.equal(group("Cited by")[0].id, "paper:3");
	assert.equal(group("Zotero Notes")[0].label, "Reading group");
	assert.equal(group("Collections")[0].id, "collection:5");
	assert.equal(group("Canvas Notes").length, 1, "show only Desk notes linked to the selected key");
	assert.equal(group("Canvas Notes")[0].label, "Check proof");
	assert.deepEqual(app.destination, ["1", "sticky", "linked"]);
	app.host.items = null;
	await nav.menu(nav.controls.go, "notes");
	assert.equal(app.host.items, null, "a single note opens without a second menu");
	assert.deepEqual(app.destination, ["1", "note", "4"]);
	app.host.choice = "paper:2";
	await nav.menu(nav.controls.go, "cites");
	assert.equal(app.host.items.length, 2, "multiple references open a list");
	assert.deepEqual(app.destination, ["1", "paper", "2"]);
	app.host.navigation = () => assert.fail("Desk notes need no library lookup");
	await nav.menu(nav.controls.go, "sticky");
	assert.deepEqual(app.destination, ["1", "sticky", "linked"]);
}

{
	const { app, nav } = fixture();
	app.setView("desk");
	app.select(["1", "2"]);
	await nav.menu(nav.controls.go, "choose-note");
	assert.equal(app.host.items, undefined, "no bulk pinning");
	app.select(["1"]);
	const history = nav.back.length;
	await nav.menu(nav.controls.go, "choose-note");
	assert.equal(app.host.items.length, 1, "offer a choice even with one Zotero note");
	assert.equal(app.host.items[0].checked, false);
	assert.equal(nav.back.length, history, "cancelling the picker leaves navigation alone");
}

{
	const { app, nav } = fixture();
	const selections = ["choose-note", "NOTE1"];
	const queries = [];
	app.host.navigation = (paper, section) => {
		queries.push([paper, section]);
		return destinations;
	};
	app.host.menu = () => selections.shift();
	app.view.pinZoteroNote = async (paper, note, options) => {
		assert.equal(app.state.view, "desk");
		assert.equal(options.record, false);
		assert.equal(paper, app.byID.get("1"));
		assert.equal(note, destinations.notes[0]);
		app.state.desk.notes.push({ id: "pin", paperKeys: [paper.key], zoteroKey: note.key });
		app.view.goToNote("pin");
	};
	await nav.menu();
	assert.deepEqual(queries, [["1", null], ["1", "notes"]]);
	assert.equal(app.note, "pin");
	assert.equal(nav.back.length, 1);
	nav.move("back");
	assert.equal(app.state.view, "graph", "the source view can be restored");
	const labels = () => nav.deskNoteItems(app.byID.get("1"));
	assert.equal(labels().at(-1).label, "Zotero Note");
	assert.equal(nav.deskNoteItems(app.byID.get("1"), destinations.notes).at(-1).label, "Reading group");
	app.views = { desk: { zoteroNotes: new Map([["pin", { title: "Reading group" }]]) } };
	assert.equal(labels().at(-1).label, "Reading group");
	app.host.menu = (items, x, y) => {
		assert.deepEqual([x, y], [55, 80]);
		assert.equal(items[0].type, "checkbox");
		assert.ok(items[0].checked, "a pinned note gets a check mark");
		return items[0].id;
	};
	app.view.pinZoteroNote = () => app.view.goToNote("pin");
	await nav.menu(null, "choose-note", { left: 55, top: 80 });
	assert.equal(app.note, "pin");
}

for (const method of ["navigation", "menu"]) {
	const { app, nav } = fixture();
	let respond;
	app.host[method] = () => new Promise(resolve => { respond = resolve; });
	const pending = nav.menu(nav.controls.go, "choose-note");
	await new Promise(resolve => setImmediate(resolve));
	app.select(["2"]);
	respond(method === "navigation" ? destinations : "NOTE1");
	await pending;
	assert.equal(app.state.view, "graph", "a stale picker cannot switch to Desk");
	assert.equal(nav.back.length, 1, "only the new selection affects history");
	if (method === "navigation") assert.equal(app.host.items, undefined);
}

{
	const { app, nav } = fixture();
	app.setView("desk");
	app.view.canvas = { active: true, close() { this.active = false; } };
	app.view.command = (name, { paper }) => {
		assert.equal(app.view.canvas.active, true, "add notes without unmounting the Desk");
		assert.equal(paper, app.byID.get("1"));
		app.action = name;
	};
	await nav.followChoice("new-note", app.byID.get("1"));
	assert.equal(app.action, "note");
}

{
	const { app, nav } = fixture();
	app.host.choice = "NOTE1";
	app.view.pinZoteroNote = () => { throw Error("Source no longer available"); };
	app.host.showText = (title, message) => { app.error = message; };
	await nav.menu(nav.controls.go, "choose-note");
	assert.match(app.error, /still attached/);
}

{
	const { app, nav, go } = fixture();
	const requests = [];
	app.host.navigation = () => new Promise(resolve => requests.push(resolve));
	const first = nav.menu();
	const second = nav.menu();
	requests[0](destinations);
	await first;
	assert.equal(go["aria-expanded"], "true", "a late response cannot close the next menu");
	requests[1](destinations);
	await second;
	assert.equal(go["aria-expanded"], "false");
}

// Selection can change while Zotero retrieves the destinations or while the popup is open.
for (const method of ["navigation", "menu"]) {
	const { app, nav, go } = fixture();
	let respond;
	app.host[method] = () => new Promise(resolve => { respond = resolve; });
	const pending = nav.menu();
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(typeof respond, "function", `waiting for host.${method}`);
	app.select(["2"]);
	respond(method === "navigation" ? destinations : "paper:3");
	await pending;
	if (method === "navigation") assert.equal(app.host.items, undefined, "do not open a stale menu");
	assert.equal(app.destination, undefined, "discard a choice for the previous selection");
	assert.equal(go["aria-expanded"], "false");
}



{
	const { nav, app } = fixture();
	for (let i = 1; i <= 61; i++) {
		app.selected = new Set([String(i)]);
		nav.remember({ paper: String(i + 1) });
		assert.equal(nav.back.length, Math.min(i, 60));
	}
	assert.equal(nav.back[0].paper, "2");
	assert.equal(nav.back.at(-1).paper, "61");
}

{
	const { app, nav } = fixture();
	app.state.desk.canvas = { cards: [
		{ kind: "note", id: 8, legacyNoteID: "linked", paperKeys: ["A"], text: "After import" },
		{ kind: "paper", id: 9, key: "A" }
	] };
	assert.equal(nav.exists({ note: "linked" }), true);
	assert.equal(nav.exists({ note: "9" }), false);
	await nav.menu(nav.controls.go, "sticky");
	assert.deepEqual(app.destination, ["1", "sticky", "8"]);
	app.state.desk.canvas.cards.length = 0;
	assert.equal(nav.exists({ note: "linked" }), false, "clearing a board must not resurrect old notes");
}

{
	const { app, nav } = fixture();
	app.setView("desk");
	app.note = "linked";
	assert.equal(nav.current().paper, null, "an active note takes precedence over the sidebar selection");
	nav.goToPaper("1");
	assert.equal(nav.back.at(-1).note, "linked");
}

console.log("ok - navigation history, filters, deleted targets, note links and stale menus");
