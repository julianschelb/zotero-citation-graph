/* The graph page cannot read Zotero's styles, and copies in its stylesheet drift.
 * Resolve a short, fixed list of colours in the Zotero window and hand the page
 * plain values, again whenever the window changes between light and dark. */
/* global Zotero */
"use strict";

var CitationGraphNativeColours = {
	// The page uses Zotero's own names for these, so each one is read under its name.
	TOKENS: [
		"--color-background", "--color-sidepane", "--color-toolbar", "--color-panedivider",
		"--fill-primary", "--fill-secondary", "--fill-tertiary", "--fill-quarternary", "--fill-quinary",
		"--color-accent"
	],
	// A computed colour. Anything else, such as an unresolved var(), never leaves this file.
	PLAIN: /^rgba?\(\d{1,3}, \d{1,3}, \d{1,3}(?:, (?:0|1|0?\.\d+))?\)$/,
	SEARCH_FIELD: "#zotero-tb-search-textbox",
	watched: new Map(),                   // window -> stop listening for its theme

	/** { scheme, colours } for the page, or null: a colour must never keep a page from starting. */
	read(win) {
		try {
			return this.resolve(win);
		}
		catch (error) {
			Zotero.logError(error);
			return null;
		}
	},

	resolve(win) {
		const doc = win.document;
		const colours = {};
		// A custom property holds text. Only a property of an element computes it to a colour,
		// including system colours and the focus ring of the platform.
		const probe = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
		probe.style.display = "none";
		doc.documentElement.appendChild(probe);
		const computed = (token) => {
			probe.style.backgroundColor = `var(${token})`;
			return win.getComputedStyle(probe).backgroundColor;
		};
		// A name Zotero does not define computes to transparent. The page then keeps its own copy.
		const keep = (name, value) => {
			if (this.PLAIN.test(value) && value !== "rgba(0, 0, 0, 0)") colours[name] = value;
		};
		try {
			for (const token of this.TOKENS) keep(token, computed(token));
			// Windows draws the visible ring as an outline in a second colour.
			const outline = parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue("--width-focus-outer-border")) > 0;
			keep("--color-focus-border", computed(outline ? "--color-focus-outer-border" : "--color-focus-border"));
			const field = doc.querySelector(this.SEARCH_FIELD);
			const style = field && win.getComputedStyle(field);
			const bordered = style && style.borderTopStyle !== "none";
			keep("--color-search-background", style ? style.backgroundColor : computed("--color-background"));
			keep("--color-search-border", bordered ? style.borderTopColor : computed("--fill-quinary"));
		}
		finally {
			probe.remove();
		}
		return { scheme: win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", colours };
	},

	/** Zotero's own theme setting and the system's both arrive as this media query. */
	watch(plugin, win) {
		if (this.watched.has(win)) return;
		const query = win.matchMedia("(prefers-color-scheme: dark)");
		let timer;
		// Some of Zotero's own fields change colour with a transition. Read once at
		// the change and once more when they have settled.
		const publish = () => {
			win.clearTimeout(timer);
			timer = win.setTimeout(() => this.publish(plugin, win), 350);
			this.publish(plugin, win);
		};
		query.addEventListener("change", publish);
		this.watched.set(win, () => {
			query.removeEventListener("change", publish);
			win.clearTimeout(timer);
		});
	},

	unwatch(win) {
		this.watched.get(win)?.();
		this.watched.delete(win);
	},

	// A page that is still loading asks for its settings later and gets the new colours with them.
	publish(plugin, win) {
		const theme = this.read(win);
		if (!theme || plugin._shuttingDown) return;
		const panes = Array.from(plugin._libraryPanes.values()).flatMap(pane => [pane.entry, pane.canvas]);
		for (const entry of [...plugin._tabs.values(), ...panes]) {
			if (entry && !entry.closed && entry.win === win && entry.iframe?._cgReady) {
				plugin.post(entry.iframe, { cg: "colours", ...theme });
			}
		}
	}
};
