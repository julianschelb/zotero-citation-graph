/** In-memory Zotero objects for deterministic scope, identity and scale tests. */
import { loadScript } from "./load-app-script.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const checkout = join(dirname(fileURLToPath(import.meta.url)), "..");
export const library = { type: "library", libraryID: 1 };

function mockZotero(items, byKey, collections) {
	return {
		DataDirectory: { dir: "/mock" },
		Prefs: { get: () => undefined },
		Date: { strToDate: date => ({ year: parseInt(date) || null }) },
		CreatorTypes: { getPrimaryIDForType: () => 1 },
		Utilities: { Internal: { md5: text => text } },
		Libraries: { get: () => ({ name: "Library" }) },
		Collections: {
			get: id => collections.get(id),
			getByLibrary: lib => [...collections.values()].filter(c => c.libraryID === lib && !c.parentID)
		},
		Items: {
			get: ids => Array.isArray(ids) ? ids.map(id => items.get(id)) : items.get(ids),
			getByLibraryAndKey: (lib, key) => byKey.get(lib + "/" + key),
			getAll: async lib => [...items.values()].filter(item => item.libraryID === lib),
			async loadDataTypes() {}
		},
		logError(e) { throw e; }
	};
}

/** Replace the resolver's pauses with a clock that only the test advances.
 * Work that is ready runs first, and again after every millisecond. */
export function manualClock(resolver) {
	const timers = [];
	const clock = { now: 0 };
	const settle = () => new Promise(resolve => setImmediate(resolve));
	resolver.sleep = ms => new Promise(resolve => timers.push({ due: clock.now + ms, resolve }));
	clock.advance = async ms => {
		await settle();
		for (const end = clock.now + ms; clock.now < end;) {
			clock.now++;
			for (const timer of timers.filter(timer => timer.due <= clock.now)) {
				timers.splice(timers.indexOf(timer), 1);
				timer.resolve();
			}
			await settle();
		}
	};
	return clock;
}

export function fixture(root = checkout) {
	const items = new Map(), byKey = new Map(), collections = new Map();
	const counters = { paperVisits: 0, attachments: 0 };
	const zotero = mockZotero(items, byKey, collections);
	const io = { async makeDirectory() {}, async writeJSON() {} };
	const ctx = vm.createContext({
		Zotero: zotero, IOUtils: io, PathUtils: { join: (...parts) => parts.join("/") },
		URL, setTimeout, window: {}
	});
	for (const file of ["src/resolver.js", "src/model.js", "content/analysis.js"]) {
		loadScript(ctx, file, root);
	}
	const resolver = ctx.CitationGraphResolver;
	resolver._cache = { version: 1, items: {} };
	resolver.sleep = () => new Promise(resolve => setImmediate(resolve));

	function collection(name, parent = null, libraryID = 1) {
		const id = collections.size + 1;
		const c = {
			name, id, key: "C" + id, libraryID, parentID: parent?.id, items: [], children: [],
			getChildItems() { counters.paperVisits += this.items.length; return this.items; },
			getChildCollections() { return this.children.slice(); }
		};
		collections.set(id, c);
		parent?.children.push(c);
		return c;
	}

	class Paper {
		constructor(id, owners = [], overrides = {}) {
			this.id = id;
			this.key = String(id).padStart(8, "0");
			this.libraryID = 1;
			this.title = "Article about a distinct topic " + id;
			this.date = String(1900 + id % 120);
			this.firstCreator = "Author " + id;
			this.owners = owners;
			Object.assign(this, overrides);
			for (const owner of owners) owner.items.push(id);
			items.set(id, this);
			byKey.set(resolver.idOf(this), this);
		}
		isRegularItem() { return true; }
		isEditable() { return this.libraryID === 1; }
		getField(name) { return this[name] || ""; }
		getCollections() { return this.owners.map(c => c.id); }
		getCreators() { return [{ lastName: this.firstCreator, firstName: "A", creatorTypeID: 1 }]; }
		getNotes() { return []; }
		getTags() { return (this.tags || []).map(tag => ({ tag })); }
		numAttachments() { return 0; }
		async getBestAttachment() { counters.attachments++; return null; }
	}

	function cache(paper, refs, extra = {}) {
		const entry = { openalex: { id: "W" + paper.id, referenced_works: refs }, ...extra };
		resolver._cache.items[resolver.idOf(paper)] = entry;
		resolver._stamp++;
		return entry;
	}

	return { model: ctx.CitationGraphModel, resolver, analysis: ctx.window.CGAnalysis,
		zotero, items, collection, Paper, cache, counters, io };
}
