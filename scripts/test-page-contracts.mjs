// Exercise page boundaries without a running Zotero instance.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { root } from "./package-files.mjs";

const page = new EventTarget();
page.postMessage = () => {};
let runs = 0;
const context = vm.createContext({
	window: page, CustomEvent, clearTimeout, setTimeout, console,
	CGAnalysis: { clusters() { return { run: ++runs }; } }
});
loadScript(context, "content/app.js");
const app = page.CitationGraphPage.app;

// The page object is assembled from several files. A name defined twice would silently lose one definition.
for (const part of ["CGViewState", "CGPaperList", "CGPageCommands", "CGShortcuts", "CGLibraryView"]) {
	for (const [name, member] of Object.entries(page[part])) {
		assert.equal(app[name], member, `${part}.${name} is defined a second time`);
	}
}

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
app.command = (...command) => events.push(command.join(" "));
app.selected = new Set(["1"]);
const within = selector => ({ closest: query => query === selector });
const press = (key, target = {}) => app.key({ key, target, preventDefault() { events.push("handled"); } });
press("Escape", { isContentEditable: true });
press("+", { tagName: "INPUT" });
press("+", { tagName: "TEXTAREA" });
press("Enter", within("button"));
press("+", within(".sidebar"));
assert.deepEqual(events, [], "editors, buttons and the sidebar keep their own keys");
press("Escape", within(".sidebar"));
press("+");
press("Enter");
assert.deepEqual(events, ["handled", 1.25, "handled", "open 1", "handled"]);
console.log("ok - closing snapshots, superseded builds, topic cache and shortcut ownership");

// A control that asks for an icon without a drawing renders an empty box and an uneven gap.
{
	const { icon, strings } = page.CGPageTools;
	const scripts = readdirSync(join(root, "content")).filter(name => name.endsWith(".js"));
	const requested = scripts.flatMap(name =>
		[...readFileSync(join(root, "content", name), "utf8").matchAll(/\bicon\("([^"]+)"/g)].map(match => match[1]));
	assert.ok(requested.length > 10);
	// Compact buttons choose icons by tool, rather than a literal icon() call.
	const libraryIcons = ["colour", "relations", "pin", "image", "note", "trash", "undo"];
	for (const name of new Set([...requested, ...Object.keys(strings.views), ...libraryIcons])) {
		assert.doesNotMatch(icon(name), /undefined/, `No drawing for the "${name}" icon`);
	}
}
console.log("ok - every requested toolbar icon has a drawing");
