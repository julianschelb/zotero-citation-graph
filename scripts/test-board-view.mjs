#!/usr/bin/env node
// What a page offers depends on what it is: a graph page has Graph and Timeline,
// a canvas page has its board and a menu for the other boards of the library.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

function page(settings) {
	const window = {};
	const button = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, name: { textContent: "" } };
	button.querySelector = () => button.name;
	const document = { querySelector: selector => selector === "#tb-board" && settings.board ? button : null };
	const context = vm.createContext({ window, document });
	for (const file of ["pageTools", "boardView"]) loadScript(context, "content/" + file + ".js");
	const calls = [], shown = [];
	const app = {
		...window.CGBoardView, settings,
		host: new Proxy({}, { get: (target, name) => target[name] || (async (...args) => { calls.push([name, ...args]); return target.answers?.[name]; }) }),
		async menu(anchor, choices) { shown.push(choices); }
	};
	app.host.showText = (title, text) => { calls.push(["showText", title, text]); };
	return { app, calls, shown, button, strings: window.CGPageTools.strings };
}
const plain = value => JSON.parse(JSON.stringify(value));

// A graph page: no Canvas view, no board control, no canvas to add a note to.
{
	const { app, strings } = page({ views: ["graph", "timeline"], board: null });
	app.limitViews(app.settings.views);
	assert.deepEqual(Object.keys(strings.views), ["graph", "timeline"]);
	assert.equal(app.hasCanvas(), false);
	assert.equal(app.boardControl(), "");
	app.bindBoardControl();
	app.setBoardName("ignored");
}

// A page of an earlier host, or a test, keeps all three views.
{
	const { app, strings } = page({});
	app.limitViews(undefined);
	assert.deepEqual(Object.keys(strings.views), ["graph", "timeline", "desk"]);
	assert.equal(strings.views.desk, "Canvas", "the Desk is called Canvas in what the user sees");
	assert.equal(app.hasCanvas(), true);
}

// A canvas page names its board, lists the others and leaves prompts to the host.
{
	const { app, calls, shown, button, strings } = page({ views: ["desk"], board: { id: "BREVIEW1", name: "Review <2027> & \"notes\"" } });
	app.limitViews(app.settings.views);
	assert.deepEqual(Object.keys(strings.views), ["desk"]);
	assert.equal(app.hasCanvas(), true);
	const html = app.boardControl();
	assert.match(html, /id="tb-board"/);
	assert.ok(html.includes("Review &lt;2027&gt; &amp;"), "a name is text, never markup");
	assert.equal(html.includes("<2027>"), false);
	app.bindBoardControl();
	assert.equal(button.attributes["aria-label"], "Canvas: Review <2027> & \"notes\"");

	app.host.answers = { boards: JSON.stringify({ current: "BREVIEW1", boards: [{ id: "BREVIEW1", name: "Review" }, { id: "BMETHOD1", name: "Methods" }] }) };
	app.host.boards = async () => app.host.answers.boards;
	await app.openBoardMenu(button);
	assert.deepEqual(plain(shown[0]), [
		{ id: "board:open:BREVIEW1", label: "Review", type: "radio", checked: true },
		{ id: "board:open:BMETHOD1", label: "Methods", type: "radio", checked: false },
		{ separator: true },
		{ id: "board:new", label: "New Canvas…" }, { id: "board:rename", label: "Rename Canvas…" }, { id: "board:delete", label: "Delete Canvas…" }
	]);

	// The menu's choices become host calls. Choosing the open board again does nothing.
	for (const choice of ["open:BMETHOD1", "open:BREVIEW1", "new", "rename", "delete", "unknown"]) await app.boardCommand(choice);
	assert.deepEqual(calls, [["chooseBoard", "BMETHOD1"], ["newBoard"], ["renameBoard"], ["deleteBoard"]]);
	app.host.deleteBoard = async () => { throw new Error("The canvas is open in another window."); };
	await app.boardCommand("delete");
	assert.deepEqual(calls.at(-1), ["showText", "Canvas", "The canvas is open in another window."], "a refusal of the host is shown");

	app.setBoardName("Review 2028");
	assert.deepEqual([app.settings.board.name, button.name.textContent, button.attributes["aria-label"]], ["Review 2028", "Review 2028", "Canvas: Review 2028"]);
	app.setBoardName(null);
	assert.equal(app.settings.board.name, "Review 2028");
}

// Add Paper beside Zotero's list takes the list's selection, which only the host knows.
{
	const { app } = page({ views: ["desk"], board: { id: "B1", name: "Review" } });
	const dropped = [], messages = [];
	app.view = { canvas: { message: text => messages.push(text) } };
	app.dropLibraryPapers = async ids => { dropped.push(ids); };
	app.host.addSelection = async () => [];
	await app.addLibrarySelection();
	assert.deepEqual([dropped, messages.length], [[], 1]);
	assert.match(messages[0], /Select a paper in the list first/);
	app.host.addSelection = async () => ["4", "7"];
	await app.addLibrarySelection();
	assert.deepEqual(dropped, [["4", "7"]]);
}
console.log("ok - a graph page has no canvas, a canvas page names its board and lists the others");
