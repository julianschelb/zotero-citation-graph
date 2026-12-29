#!/usr/bin/env node
// F04. Exercise the editor, page, host and disk queue together without a Zotero window.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

async function closeDesk(action, delay, hidden = false) {
	const files = new Map();
	const page = Object.assign(new EventTarget(), { Event });
	const editor = { focus() {}, setAttribute() {}, innerText: "" };
	let timer, onClose, autosave;
	const context = vm.createContext({
		window: page, CustomEvent,
		document: { getSelection: () => ({ selectAllChildren() {} }) },
		setTimeout(fn, ms) { timer = { fn, ms }; return timer; },
		clearTimeout(id) { if (id === timer) timer = null; },
		Zotero: { Prefs: { set() {} }, Libraries: { get: () => ({ name: "Library" }) }, logError(e) { throw e; } },
		CitationGraphResolver: { dir: "/cache" },
		PathUtils: { join: (...parts) => parts.join("/") },
		IOUtils: {
			exists: path => files.has(path), readUTF8: path => files.get(path),
			makeDirectory() {}, writeUTF8: (path, json) => files.set(path, json)
		}
	});
	const load = file => loadScript(context, file);
	for (const file of ["src/plugin.js", "src/model.js", "src/desk.js", "src/graphReader.js"]) load(file);
	const plugin = context.CitationGraph;
	const win = {
		removeEventListener() {},
		Zotero_Tabs: {
			add(options) { onClose = options.onClose; return { id: "graph" }; },
			close(id) { assert.equal(id, "graph"); onClose(); }
		}
	};
	const iframe = { contentWindow: page, contentDocument: { documentURI: plugin.PAGE } };
	const scope = { type: "library", libraryID: 1 };
	plugin.buildTab = () => ({ win, iframe, scope });
	await plugin.openGraph(scope, { win });

	// Deliver the normal save independently of the synchronous closing snapshot.
	const deliver = data => plugin.handleMessage({ source: page, data }, iframe);
	page.postMessage = data => {
		if (data.cg === "ready") deliver(data);
		if (data.method === "saveState") autosave = data;
		if (data.cgReply) page.dispatchEvent(new MessageEvent("message", { data }));
	};
	for (const file of ["content/navigation.js", "content/desknotes.js", "content/deskview.js", "content/app.js"]) load(file);
	await iframe._cgHost.getState();
	const app = page.CitationGraphPage.app;
	app.state = app.defaults();
	app.state.view = "desk";
	app.view = new page.CGDeskView(app);
	// Mount the real editor and save path. Only the toolbar, DOM and camera
	// are simulated. No blur or input is guaranteed on a closing browser.
	const desk = app.state.desk;
	desk.canvas = {
		version: 1,
		cards: [
			{ kind: "note", id: 1, text: "", paperKeys: ["A"], x: 15, y: 30, w: 200, h: 150 },
			{ kind: "paper", id: 2, key: "A", x: 10, y: 20, w: 276, h: 414, page: 2 },
			{ kind: "frame", id: 3, x: 0, y: 0, w: 440, h: 340, title: "Review" }
		],
		links: [{ id: 4, from: 1, to: 2, label: "Compare" }]
	};
	page.CGDeskNotes.toolbar = () => ({ place() {}, close() {} });
	const board = app.view.canvas = new page.CGDeskCanvas(app.view);
	Object.assign(board, board.state.restore());
	board.active = true;
	board.viewport = { moved: true, t: { x: 38, y: -70, k: 1.4 } };
	board.pick = () => {};
	board.root = { querySelector: () => ({}) };
	board.notes.edit({ querySelector: () => editor, isConnected: true }, board.cards[0]);
	// Advance a fake clock. At 501 ms the posted save is in transit, at 900 it has completed.
	if (delay) {
		editor.innerText = "Draft";
		editor.oninput();
		assert.equal(timer.ms, 500);
		if (delay >= timer.ms) timer.fn();
		if (delay === 900) await deliver(autosave);
		assert.equal(app.saved, delay === 900 ? 1 : 0);
	}

	// The last change is still in the focused editor. No input or blur arrives.
	const text = "Final\n研究 🧪";
	editor.innerText = text;
	if (hidden) {
		editor.oninput();
		// Gecko no longer renders the line break from a <br> after the
		// iframe has been hidden, even though its DOM has not changed.
		editor.getClientRects = () => [];
		editor.querySelector = selector => selector.includes("br");
		editor.innerText = text.replace("\n", "");
	}
	board.cards[1].x = 45;
	const expected = structuredClone(desk);
	expected.canvas.cards[0].text = text;
	expected.canvas.cards[1].x = 45;
	expected.transform = [38, -70, 1.4];
	if (action === "window") plugin.onMainWindowUnload(win);
	else if (action === "shutdown") await plugin.shutdown();
	else win.Zotero_Tabs.close("graph");
	assert.equal(timer, null);
	if (delay === 501) await deliver(autosave);
	const reopened = plugin.makeHost("new", { scope });
	const state = JSON.parse(await reopened.getState());
	assert.deepEqual(state.desk, expected, `${action} after ${delay} ms`);
}

for (const action of ["tab", "window", "shutdown"]) {
	for (const delay of [0, 250, 499, 501, 900]) await closeDesk(action, delay);
	await closeDesk(action, 0, true);
}
console.log("ok - focused Desk edits survive closing before, during and after autosave");
