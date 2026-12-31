// The line in the status bar for what happens in the background: a citation lookup, its result, a failure.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

// Just enough of a document: elements keep what is set on them, and find their parts by selector.
class Element {
	constructor(tag = "span") {
		Object.assign(this, { tag, hidden: false, dataset: {}, style: {}, attributes: {}, children: [], parts: new Map(), listeners: {}, hovered: false });
		this.classList = { names: new Set(), add: name => this.classList.names.add(name), remove: name => this.classList.names.delete(name) };
	}
	setAttribute(name, value) { this.attributes[name] = String(value); }
	querySelector(selector) {
		if (!this.parts.has(selector)) this.parts.set(selector, new Element());
		return this.parts.get(selector);
	}
	append(...nodes) { this.children.push(...nodes); }
	after(node) { this.next = node; }
	replaceChildren(...nodes) { this.children = nodes; }
	get lastElementChild() { return this.children.findLast(node => node instanceof Element); }
	addEventListener(type, handler) { this.listeners[type] = handler; }
	matches() { return this.hovered; }
	getBoundingClientRect() { return { height: this.height || 28 }; }
}
const timers = [];
const context = vm.createContext({
	window: { CGPageTools: { icon: name => `<svg class="i ${name}"></svg>` } },
	document: { createElement: tag => new Element(tag) },
	setTimeout: (run, ms) => timers.push({ run, ms }) && timers.at(-1),
	clearTimeout: timer => { if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1); }
});
loadScript(context, "content/notice.js");
const { CGNotice } = context.window;
const plain = value => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------- what a lookup found
{
	const result = summary => plain(CGNotice.lookupResult({ throttled: [], ...summary }));
	assert.deepEqual(result({ attempted: 0 }), { text: "All items had been looked up already", details: [], tone: "done" });
	assert.deepEqual(result({ attempted: 12, resolved: 12, incomplete: 0 }), { text: "12 of 12 items found", details: [], tone: "done", settings: false });
	assert.equal(result({ attempted: 1, resolved: 1, incomplete: 0 }).text, "1 of 1 item found");

	// Papers that no catalogue knows are a result, not a fault.
	const unknown = result({ attempted: 12, resolved: 9, incomplete: 0 });
	assert.deepEqual([unknown.text, unknown.tone], ["9 of 12 items found", "done"]);
	assert.deepEqual(unknown.details, ["3 items are in neither OpenAlex nor Semantic Scholar. They stay in the view, without links of their own."]);
	assert.deepEqual(result({ attempted: 2, resolved: 1, incomplete: 0 }).details,
		["1 item is in neither OpenAlex nor Semantic Scholar. It stays in the view, without links of its own."]);

	assert.match(result({ attempted: 1, openAlexOnly: true }).details[0], /^1 item is not in OpenAlex\./);

	// A paper that a service did not answer for may still be found. It is not said to be in neither catalogue.
	const silent = result({ attempted: 12, resolved: 0, incomplete: 12 });
	assert.deepEqual([silent.text, silent.tone, silent.settings], ["Service unavailable · 12 to retry", "warning", false]);
	assert.equal(result({ attempted: 1, resolved: 0, incomplete: 1 }).text, "Service unavailable · 1 to retry");
	assert.equal(result({ attempted: 3, resolved: 3, incomplete: 3 }).text, "3 of 3 items found · 3 to retry");
	assert.deepEqual(silent.details, ["A service did not answer. 12 items are incomplete and will be looked up again next time."]);
	const mixed = result({ attempted: 12, resolved: 4, incomplete: 5 });
	assert.equal(mixed.text, "4 of 12 items found · 5 to retry");
	assert.equal(mixed.details.length, 2);
	assert.match(mixed.details[1], /^3 items are in neither/);
	assert.equal(result({ attempted: 3, resolved: 3, incomplete: 2 }).details.length, 1, "found by one service, unanswered by the other");

	const limited = result({ attempted: 12, resolved: 0, incomplete: 1, throttled: ["OpenAlex", "Semantic Scholar"] });
	assert.equal(limited.text, "0 of 12 items found · 1 to retry");
	assert.deepEqual(limited.details.slice(0, 2), [
		"OpenAlex and Semantic Scholar limited the number of requests. 1 item is incomplete and will be looked up again next time.",
		"An API key raises the limit."
	]);
	assert.equal(limited.settings, true, "the settings hold the key");
	for (const summary of [unknown, silent, mixed, limited]) {
		assert.ok(summary.text.length <= 40, "the line stays short: " + summary.text);
	}
	console.log("ok - a lookup is summed up in one short line, with a sentence for each thing that is left");
}

// ---------------------------------------------------------------- the line in the status bar
{
	const bar = new Element("footer");
	const opened = [];
	const note = new CGNotice({ host: { openSettings: () => opened.push("settings") } }, bar);
	const message = bar.querySelector("#status-msg");
	assert.equal(message.next, note.root, "the note stands where the message of the bar is");
	assert.deepEqual([note.root.hidden, note.meter.hidden, note.sheet.hidden, note.shown], [true, true, true, false]);
	assert.equal(note.root.attributes.role, "status", "it is announced without taking the focus");

	// While a lookup runs: a line and how far it is. Nothing to open and nothing that leaves by itself.
	note.lookup({ phase: "start", count: 12 });
	assert.deepEqual([note.shown, note.text.textContent, note.root.dataset.tone, note.more.hidden, note.action.hidden],
		[true, "Looking up 12 items…", "busy", true, true]);
	assert.deepEqual([note.meter.hidden, note.meter.style.width, bar.classList.names.has("noting"), timers.length], [false, "4%", true, 0]);
	note.lookup({ phase: "progress", fraction: .5, text: "OpenAlex · 6 of 12" });
	assert.deepEqual([note.text.textContent, note.meter.style.width], ["OpenAlex · 6 of 12", "50%"]);
	note.lookup({ phase: "progress", fraction: 7, text: "" });
	assert.deepEqual([note.text.textContent, note.meter.style.width], ["Looking up citations…", "100%"]);
	note.lookup({ phase: "start", count: 1 });
	assert.equal(note.text.textContent, "Looking up 1 item…");

	const close = note.root.querySelector("#note-close");
	note.app.host.cancelLookup = async () => opened.push("cancelled");
	assert.equal(close.title, "Cancel lookup");
	assert.equal(close.innerHTML, "Cancel", "stopping work looks distinct from hiding a message");
	await close.onclick();
	assert.equal(opened.shift(), "cancelled");
	note.lookup({ phase: "cancelled" });
	assert.deepEqual([note.text.textContent, note.meter.hidden, close.title], ["Lookup cancelled", true, "Dismiss"]);
	close.onclick();
	assert.equal(timers.length, 0);

	// A plain result leaves after a few seconds.
	note.lookup({ phase: "done", summary: { attempted: 12, resolved: 12, incomplete: 0, throttled: [] } });
	assert.deepEqual([note.text.textContent, note.root.dataset.tone, note.meter.hidden, note.more.hidden], ["12 of 12 items found", "done", true, true]);
	assert.deepEqual(timers.map(timer => timer.ms), [5000]);
	timers.shift().run();
	assert.deepEqual([note.shown, bar.classList.names.has("noting")], [false, false]);

	// A result with something left has its sentences behind Details, and stays while they are read.
	note.lookup({ phase: "done", summary: { attempted: 12, resolved: 0, incomplete: 12, throttled: ["OpenAlex"] } });
	assert.deepEqual([note.text.textContent, note.root.dataset.tone, note.more.hidden, note.sheet.hidden], ["Request limit reached · 12 to retry", "warning", false, true]);
	assert.equal(note.text.title, note.text.textContent, "a line that is cut off can be read in full");
	assert.deepEqual(note.sheet.children.map(line => line.textContent),
		["OpenAlex limited the number of requests. 12 items are incomplete and will be looked up again next time.", "An API key raises the limit."]);
	const settings = note.sheet.lastElementChild.children.at(-1);
	assert.equal(settings.textContent, "Open Settings");
	settings.onclick();
	assert.deepEqual(opened, ["settings"]);
	bar.height = 49;
	note.more.onclick();
	assert.deepEqual([note.sheet.hidden, note.more.attributes["aria-expanded"], note.sheet.style.bottom], [false, "true", "55px"],
		"the sentences open above the bar, however high it is");
	assert.deepEqual(timers.map(timer => timer.ms), [14000]);
	timers.shift().run();
	assert.equal(note.shown, true, "open sentences keep the note");
	note.root.listeners.keydown({ key: "Escape" });
	assert.deepEqual([note.sheet.hidden, note.more.attributes["aria-expanded"]], [true, "false"]);
	note.root.hovered = true;
	timers.shift().run();
	assert.equal(note.shown, true, "so does the pointer over it");
	note.root.hovered = false;
	timers.shift().run();
	assert.equal(note.shown, false);
	assert.equal(timers.length, 0);

	// A failure stays until it is dismissed. A page that asked can try again.
	let retried = 0;
	note.failure("Could not look up citations", "The disk is full", () => retried++);
	assert.deepEqual([note.text.textContent, note.root.dataset.tone, note.action.hidden, note.action.textContent, timers.length],
		["Could not look up citations", "error", false, "Try Again", 0]);
	assert.deepEqual(note.sheet.children.map(line => line.textContent), ["The disk is full"]);
	note.action.onclick();
	assert.deepEqual([retried, note.shown], [1, false]);
	note.lookup({ phase: "failed", message: "No answer" });
	assert.deepEqual([note.text.textContent, note.action.hidden, note.more.hidden], ["Could not look up citations", true, false],
		"a lookup that Zotero started has nothing to try again here");
	note.root.querySelector("#note-close").onclick();
	assert.equal(note.shown, false);

	// Any other word from the host is one line that leaves by itself, and a new note replaces the old one.
	note.show({ text: "Widen the Zotero window to read a PDF.", tone: "warning" });
	note.show({ text: "12 of 12 items found" });
	assert.deepEqual([note.text.textContent, note.root.dataset.tone, timers.map(timer => timer.ms)], ["12 of 12 items found", "done", [5000]]);
	note.hide();
	assert.equal(timers.length, 0, "a note that is gone leaves no timer");
	note.lookup({ phase: "unknown" });
	assert.equal(note.shown, false, "an unknown word of the host shows nothing");
	console.log("ok - the note is one line in the status bar, opens its sentences on request and takes no dialog");
}
