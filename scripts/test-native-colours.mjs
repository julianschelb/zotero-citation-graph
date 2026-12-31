#!/usr/bin/env node
// Zotero's colours on their way from its window to the page, without a running Zotero.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

// A window whose styles resolve custom properties the way a computed style does:
// a name it knows becomes a colour, any other leaves the probe transparent.
function zoteroWindow({ dark = false, values = {}, field = null, outline = "" } = {}) {
	const queries = [], probes = [];
	const root = { appendChild: probe => probes.push(probe) };
	const win = {
		theme: { matches: dark, listeners: new Set() },
		probes,
		document: {
			documentElement: root,
			createElementNS() {
				const probe = { style: {}, remove: () => probes.splice(probes.indexOf(probe), 1) };
				return probe;
			},
			querySelector: selector => selector === "#zotero-tb-search-textbox" ? field : null
		},
		getComputedStyle(element) {
			if (element === root) return { getPropertyValue: name => name === "--width-focus-outer-border" ? outline : "" };
			if (element === field) return field.computed;
			const name = /^var\((--[\w-]+)\)$/.exec(element.style.backgroundColor)?.[1];
			return { backgroundColor: values[name] ?? "rgba(0, 0, 0, 0)" };
		},
		matchMedia(query) {
			queries.push(query);
			return {
				get matches() { return win.theme.matches; },
				addEventListener: (type, listener) => win.theme.listeners.add(listener),
				removeEventListener: (type, listener) => win.theme.listeners.delete(listener)
			};
		},
		switchTheme(nowDark) {
			win.theme.matches = nowDark;
			for (const listener of [...win.theme.listeners]) listener();
		},
		// The host reads the colours once more after Zotero's own fields have settled.
		timers: [],
		setTimeout(task, delay) {
			const timer = { task, delay };
			win.timers.push(timer);
			return timer;
		},
		clearTimeout(timer) {
			win.timers = win.timers.filter(pending => pending !== timer);
		},
		settle() {
			for (const { task } of win.timers.splice(0)) task();
		}
	};
	return win;
}

const errors = [];
const context = vm.createContext({ Zotero: { logError: error => errors.push(error) } });
loadScript(context, "src/nativeColours.js");
const native = context.CitationGraphNativeColours;
const plain = value => JSON.parse(JSON.stringify(value));

const macDark = {
	"--color-background": "rgb(30, 30, 30)", "--color-sidepane": "rgb(48, 48, 48)", "--color-toolbar": "rgb(39, 39, 39)",
	"--color-panedivider": "rgb(64, 64, 64)", "--fill-primary": "rgba(255, 255, 255, 0.898)",
	"--fill-secondary": "rgba(255, 255, 255, 0.55)", "--fill-tertiary": "rgba(255, 255, 255, 0.3)",
	"--fill-quarternary": "rgba(255, 255, 255, 0.12)", "--fill-quinary": "rgba(255, 255, 255, 0.06)",
	"--color-accent": "rgb(0, 89, 209)", "--color-focus-border": "rgba(26, 169, 255, 0.48)",
	"--color-focus-outer-border": "rgba(255, 255, 255, 0.847)"
};

// Every value is the computed colour. The search field is read from the field itself.
{
	const field = { computed: { backgroundColor: "rgb(31, 31, 31)", borderTopColor: "rgba(255, 255, 255, 0.07)", borderTopStyle: "solid" } };
	const win = zoteroWindow({ dark: true, values: macDark, field });
	const theme = plain(native.read(win));
	assert.equal(theme.scheme, "dark");
	assert.deepEqual(theme.colours, {
		...Object.fromEntries(native.TOKENS.map(name => [name, macDark[name]])),
		"--color-focus-border": "rgba(26, 169, 255, 0.48)",
		"--color-search-background": "rgb(31, 31, 31)",
		"--color-search-border": "rgba(255, 255, 255, 0.07)"
	});
	assert.equal(Object.keys(theme.colours).length, 13);
	assert.ok(Object.values(theme.colours).every(value => native.PLAIN.test(value)));
	assert.equal(win.probes.length, 0, "the probe leaves the window again");
}

// Windows draws the visible ring as an outline. A window without the search field
// uses the two values the field is made of.
{
	const win = zoteroWindow({ values: { ...macDark, "--color-focus-border": "rgb(255, 255, 255)" }, outline: " 2px" });
	const { scheme, colours } = plain(native.read(win));
	assert.equal(scheme, "light");
	assert.equal(colours["--color-focus-border"], "rgba(255, 255, 255, 0.847)");
	assert.equal(colours["--color-search-background"], macDark["--color-background"]);
	assert.equal(colours["--color-search-border"], macDark["--fill-quinary"]);
}

// A name Zotero no longer defines, or a value that is no plain colour, is left out.
// The page keeps its own copy of that one.
{
	const values = { ...macDark, "--color-toolbar": "color(srgb 0.1 0.1 0.1)", "--fill-quinary": "var(--missing)" };
	delete values["--color-sidepane"];
	const field = { computed: { backgroundColor: "rgba(0, 0, 0, 0)", borderTopColor: "rgb(1, 2, 3)", borderTopStyle: "none" } };
	const { colours } = plain(native.read(zoteroWindow({ values, field })));
	for (const name of ["--color-sidepane", "--color-toolbar", "--fill-quinary", "--color-search-background", "--color-search-border"]) {
		assert.ok(!(name in colours), name + " should be left to the page");
	}
	assert.equal(colours["--color-background"], "rgb(30, 30, 30)");
}

// Colours are decoration. A window that cannot be read still lets the page start.
{
	const win = zoteroWindow({ values: macDark });
	win.getComputedStyle = () => { throw Error("window is closing"); };
	assert.equal(native.read(win), null);
	assert.equal(win.probes.length, 0);
	assert.deepEqual(errors.splice(0).map(error => error.message), ["window is closing"]);
}
console.log("ok - the host resolves thirteen plain colours and leaves out what it cannot resolve");

// A theme change reaches the pages of that window that are listening, and no others.
{
	const win = zoteroWindow({ values: macDark }), other = zoteroWindow({ values: macDark });
	const posted = [];
	const frame = (name, ready = true) => ({ name, _cgReady: ready });
	const plugin = {
		_tabs: new Map([
			["tab", { win, iframe: frame("tab") }],
			["loading", { win, iframe: frame("loading", false) }],
			["closed", { win, iframe: frame("closed"), closed: true }],
			["elsewhere", { win: other, iframe: frame("elsewhere") }]
		]),
		_libraryPanes: new Map([["open", { entry: { win, iframe: frame("library") } }], ["shut", { entry: null }]]),
		post: (iframe, message) => posted.push([iframe.name, plain(message)])
	};
	native.watch(plugin, win);
	native.watch(plugin, win);
	assert.equal(win.theme.listeners.size, 1, "one listener for each window");
	win.switchTheme(true);
	assert.deepEqual(posted.map(([name]) => name), ["tab", "library"]);
	// A field that was still changing colour at the event is read again afterwards.
	assert.deepEqual(win.timers.map(timer => timer.delay), [350]);
	win.settle();
	assert.deepEqual(posted.map(([name]) => name), ["tab", "library", "tab", "library"]);
	posted.length = 2;
	const [, message] = posted[0];
	assert.deepEqual(Object.keys(message), ["cg", "scheme", "colours"]);
	assert.equal(message.cg, "colours");
	assert.equal(message.scheme, "dark");
	assert.equal(message.colours["--color-background"], "rgb(30, 30, 30)");

	posted.length = 0;
	plugin._shuttingDown = true;
	win.switchTheme(false);
	assert.deepEqual(posted, [], "a plugin that shuts down posts nothing");
	plugin._shuttingDown = false;
	native.unwatch(win);
	native.unwatch(win);
	assert.equal(win.timers.length, 0, "unloading cancels the last colour sample");
	win.switchTheme(true);
	assert.deepEqual(posted, []);
	assert.equal(win.theme.listeners.size, 0);
	assert.equal(native.watched.size, 0);
}
// Switching themes in quick succession only needs one final sample. An old
// subscription must not publish into a fresh plugin loaded in the same window.
{
	const win = zoteroWindow({ values: macDark });
	const posted = [];
	const plugin = {
		_tabs: new Map([["tab", { win, iframe: { _cgReady: true } }]]),
		_libraryPanes: new Map(),
		post: (iframe, message) => posted.push(message.scheme)
	};
	native.watch(plugin, win);
	win.switchTheme(true);
	win.switchTheme(false);
	assert.deepEqual(posted, ["dark", "light"]);
	assert.equal(win.timers.length, 1, "only the latest theme needs another sample");
	native.unwatch(win);
	native.watch(plugin, win);
	win.settle();
	assert.deepEqual(posted, ["dark", "light"], "no sample survives a reload");
	native.unwatch(win);
}
console.log("ok - a theme change is sent to the listening pages of its window until the window unloads");

// ---------------------------------------------------------------- the page
function loadPage({ dark = false } = {}) {
	const properties = new Map();
	const scheme = { matches: dark, listeners: [] };
	const style = {
		setProperty: (name, value) => properties.set(name, value),
		removeProperty: name => properties.delete(name)
	};
	const document = {
		documentElement: { dataset: {}, style, classList: { add() {} } },
		body: { style: {} },
		querySelector: () => ({ hidden: false, setAttribute() {} })
	};
	const page = { properties, scheme, document };
	page.window = {
		addEventListener(type, handler) {
			if (type === "message") page.receive = message => handler({ data: message });
		},
		postMessage() {}
	};
	const matchMedia = () => ({
		get matches() { return scheme.matches; },
		addEventListener: (type, listener) => scheme.listeners.push(listener)
	});
	page.context = vm.createContext({ window: page.window, document, console, setTimeout, clearTimeout, matchMedia });
	loadScript(page.context, "content/app.js");
	page.app = page.window.CitationGraphPage.app;
	page.switchTheme = (nowDark) => {
		scheme.matches = nowDark;
		for (const listener of scheme.listeners) listener();
	};
	return page;
}

const light = {
	"--color-background": "rgb(255, 255, 255)", "--color-sidepane": "rgb(242, 242, 242)",
	"--fill-secondary": "rgba(0, 0, 0, 0.55)", "--color-accent": "rgb(0, 100, 225)"
};

// The page and the host name the same thirteen colours.
{
	const { window } = loadPage();
	const names = [...window.CGPageTools.NATIVE_COLOURS];
	assert.deepEqual(names, [...native.TOKENS, "--color-focus-border", "--color-search-background", "--color-search-border"]);

	const accept = colours => window.CGPageTools.nativeColours({ scheme: "light", colours })?.colours;
	const refused = [
		"var(--fill-primary)", "url(https://example.org/x.png)", "red", "rgb(0, 0, 0); background: url(x)", "rgb(300, 0, 0)",
		"rgba(0, 0, 0, 2)", "rgb(0 0 0)", "color(srgb 0 0 0)", "#12", "#12345", " rgb(0, 0, 0)", "", 7, null, ["rgb(0, 0, 0)"]
	];
	for (const value of refused) assert.deepEqual({ ...accept({ "--color-background": value }) }, {}, "refuse " + JSON.stringify(value));
	for (const value of ["rgb(30, 30, 30)", "rgba(255, 255, 255, 0.898)", "rgba(0, 0, 0, 1)", "rgb(0,0,0)", "#fff", "#1e1e1e", "#1e1e1e80"]) {
		assert.equal(accept({ "--color-background": value })["--color-background"], value);
	}
	assert.deepEqual({ ...accept({ "--tag-blue": "rgb(0, 0, 0)", "background": "rgb(0, 0, 0)", "--color-background": "#fff" }) },
		{ "--color-background": "#fff" }, "only the listed names");
	for (const message of [null, "dark", {}, { scheme: "dark" }, { scheme: "sepia", colours: light }, { scheme: "dark", colours: "x" }]) {
		assert.equal(window.CGPageTools.nativeColours(message), null);
	}
}
console.log("ok - the page accepts only the listed names with a plain colour");

// A theme change repaints an open page: only custom properties change.
{
	const page = loadPage();
	const { app, properties } = page;
	// The view takes its colours from the properties. Painting must not reach into it.
	const untouched = new Proxy({}, { get: (_, name) => { throw Error("the theme reached into the view: " + String(name)); } });
	app.view = untouched;
	app.selected = new Set(["4"]);
	app.build = () => {
		app.iconTheme = page.context.matchMedia();
		app.iconTheme.addEventListener("change", () => app.paintNativeColours());
	};
	app.settings = {};
	app.setNativeColours({ scheme: "light", colours: { ...light, "--fill-quinary": "var(--x)", "--other": "rgb(1, 1, 1)" } });
	assert.deepEqual(Object.fromEntries(properties), light);

	// The page's own media query can change before the host's message arrives.
	// Colours of the other theme must not stay on a page that already repainted.
	app.build();
	page.switchTheme(true);
	assert.equal(properties.size, 0, "the stylesheet's copies take over until the new colours arrive");
	page.receive({ cg: "colours", scheme: "dark", colours: { "--color-background": "rgb(30, 30, 30)" } });
	assert.deepEqual(Object.fromEntries(properties), { "--color-background": "rgb(30, 30, 30)" });

	// The message can also come first. It waits for the page's own change.
	page.receive({ cg: "colours", scheme: "light", colours: light });
	assert.equal(properties.size, 0);
	page.switchTheme(false);
	assert.deepEqual(Object.fromEntries(properties), light);

	// Anything that is no set of colours leaves the last one in place.
	page.receive({ cg: "colours", scheme: "light", colours: null });
	page.receive({ cg: "colours" });
	assert.deepEqual(Object.fromEntries(properties), light);
	assert.equal(app.view, untouched);
	assert.deepEqual([...app.selected], ["4"]);
}

// The first settings carry the colours. A change that arrived while they were on their way is newer.
{
	const page = loadPage({ dark: true });
	const { app, properties, document } = page;
	app.build = () => {};
	page.receive({ cg: "colours", scheme: "dark", colours: { "--color-toolbar": "rgb(39, 39, 39)" } });
	app.preparePage({ platform: "mac", nativeColours: { scheme: "light", colours: light } }, null);
	assert.deepEqual(Object.fromEntries(properties), { "--font-size": "13px", "--color-toolbar": "rgb(39, 39, 39)" });
	assert.equal(document.documentElement.dataset.platform, "mac");
	assert.equal(document.documentElement.dataset.density, "comfortable");

	const fresh = loadPage({ dark: true });
	fresh.app.build = () => {};
	fresh.app.preparePage({ density: "compact", fontSize: "15px", nativeColours: { scheme: "dark", colours: { "--color-sidepane": "rgb(48, 48, 48)" } } }, null);
	assert.deepEqual(Object.fromEntries(fresh.properties), { "--font-size": "15px", "--color-sidepane": "rgb(48, 48, 48)" });
	assert.equal(fresh.document.documentElement.dataset.density, "compact");
	const plainPage = loadPage();
	plainPage.app.build = () => {};
	plainPage.app.preparePage({}, null);
	assert.deepEqual(Object.fromEntries(plainPage.properties), { "--font-size": "13px" }, "a host without colours leaves the stylesheet alone");
}
console.log("ok - a theme change repaints the page in either order of arrival and leaves view and selection alone");
