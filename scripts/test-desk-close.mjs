#!/usr/bin/env node
// F04. Exercise the editor, page, host and disk queue together without a Zotero window.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

async function closeGraph(action, delay) {
	const files = new Map();
	const page = Object.assign(new EventTarget(), { Event });
	let timer = null, onClose, autosave;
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
	for (const file of ["content/navigation.js", "content/app.js"]) load(file);
	await iframe._cgHost.getState();
	const app = page.CitationGraphPage.app;
	app.state = app.defaults();
	const camera = [38, -70, 1.4];
	app.view = { remember() { app.state.graph.transform = camera; } };
	// Advance a fake clock. At 501 ms the posted save is in transit, at 900 it has completed.
	if (delay) {
		app.state.graph.layout = "wheel";
		app.save();
		assert.equal(timer.ms, 500);
		if (delay >= timer.ms) timer.fn();
		if (delay === 900) await deliver(autosave);
		assert.equal(app.saved, delay === 900 ? 1 : 0);
	}

	// The camera still has its final position when the host closes the tab.
	// Even a late save from before the last move must not undo the snapshot.
	const expected = structuredClone(app.state.graph);
	expected.transform = camera;
	if (action === "window") plugin.onMainWindowUnload(win);
	else if (action === "shutdown") await plugin.shutdown();
	else win.Zotero_Tabs.close("graph");
	assert.equal(timer, null);
	if (delay === 501) await deliver(autosave);
	const reopened = plugin.makeHost("new", { scope });
	const state = JSON.parse(await reopened.getState());
	assert.deepEqual(state.graph, expected, `${action} after ${delay} ms`);
}

for (const action of ["tab", "window", "shutdown"]) {
	for (const delay of [0, 250, 499, 501, 900]) await closeGraph(action, delay);
}
console.log("ok - graph changes survive closing before, during and after autosave");
