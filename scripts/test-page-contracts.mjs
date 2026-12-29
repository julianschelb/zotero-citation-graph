// Exercise page boundaries without a running Zotero instance.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const page = new EventTarget();
page.postMessage = () => {};
let runs = 0;
const context = vm.createContext({
	window: page, CustomEvent, clearTimeout, setTimeout, console,
	CGAnalysis: { clusters() { return { run: ++runs }; } }
});
loadScript(context, "content/navigation.js");
loadScript(context, "content/app.js");
const app = page.CitationGraphPage.app;

// A broken layout preference should never prevent the last edited note reaching the host.
app.state = app.restoreState({
	graph: { layout: "wheel", transforms: "invalid" },
	desk: { notes: [{ text: "Last edit" }] }
});
assert.equal(app.state.graph.transforms, undefined);
let snapshot;
page.addEventListener("citation-graph-snapshot", event => { snapshot = JSON.parse(event.detail); });
app.view = { remember() { throw Error("camera already detached"); } };
app.edit = 2;
app.flush();
assert.equal(snapshot.state.desk.notes[0].text, "Last edit");
assert.equal(snapshot.edit, 2);

// A superseded build must leave current data and selection alone.
app.data = { relations: {} };
app.links.manual = [];
app.selected.add("1");
app.setData(null);
assert.ok(app.selected.has("1"));
assert.equal(app.topicClusters(), app.topicClusters());
app.links.manual = [{ s: "1", t: "2" }];
assert.equal(app.topicClusters().run, 2);
app.data = { relations: {} };
assert.equal(app.topicClusters().run, 3);

// Keyboard ownership is editor, active view, then global page controls.
const events = [];
app.view = { key: event => event.key === "Escape", zoom: factor => events.push(factor) };
app.select = () => events.push("select");
const press = (key, target = {}) => app.key({ key, target, preventDefault() { events.push("handled"); } });
press("Escape", { isContentEditable: true });
press("+", { tagName: "INPUT" });
press("Enter", { closest: () => true });
assert.deepEqual(events, []);
press("Escape");
press("+");
assert.deepEqual(events, ["handled", 1.25, "handled"]);
console.log("ok - closing snapshots, superseded builds, topic cache and shortcut ownership");
