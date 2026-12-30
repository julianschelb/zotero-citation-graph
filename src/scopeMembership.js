/* Collection membership and stable scope keys shared by details and the overview. */
/* global Zotero */

"use strict";

var CitationGraphScopes = {
	_selectionKeys: new WeakMap(),

	/** A scope names the set of items a view is built from. */
	scopeKey(scope) {
		if (scope.type === "collection") {
			let coll = Zotero.Collections.get(scope.id);
			return coll ? `${coll.libraryID}-C${coll.key}` : `C${scope.id}`;
		}
		if (scope.type === "library") return `${scope.libraryID}-library`;
		// A tab keeps its original desk even when one paper is deleted. A restored
		// selection with missing IDs must never overwrite a smaller selection's desk.
		if (!this._selectionKeys.has(scope)) {
			const keys = scope.itemIDs.map(id => {
				const info = Zotero.Items.getLibraryAndKeyFromID
					? Zotero.Items.getLibraryAndKeyFromID(id) : Zotero.Items.get(id);
				return info?.key || `[missing:${id}]`;
			}).sort().join("");
			this._selectionKeys.set(scope, `${scope.libraryID}-S${Zotero.Utilities.Internal.md5(keys).slice(0, 12)}`);
		}
		return this._selectionKeys.get(scope);
	},

	/** Preserve the original A+B desk when B was removed before a restart.
	 * The persisted value never becomes part of the tab deduplication key. */
	restoreSelection(scope, key) {
		if (scope.type !== "items" || !Array.isArray(scope.itemIDs) || !Number.isSafeInteger(scope.libraryID)) return;
		if (typeof key !== "string" || !/^\d+-S[0-9a-f]{12}$/.test(key) || !key.startsWith(scope.libraryID + "-S")) return;
		this._selectionKeys.set(scope, key);
	},

	descendantItemIDs(collection, out = new Set(), requested = null) {
		const stack = [collection], visited = new Set();
		while (stack.length) {
			const current = stack.pop();
			if (visited.has(current.id)) continue;
			visited.add(current.id);
			for (const id of current.getChildItems(true, false)) {
				if (!requested || requested.has(id)) out.add(id);
			}
			if (requested && requested.size === out.size) return out;
			const children = current.getChildCollections();
			for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
		}
		return out;
	},

	regular(items) {
		return items.filter(it => it && it.isRegularItem() && !it.deleted);
	},

	/** Trace only the requested papers' memberships. The graph and overview
	 * must choose the same owner even when a paper belongs to several branches. */
	collectionGroups(libraryID, collectionID) {
		const ancestors = new Map();
		const groupFor = id => {
			const path = [];
			let group = null;
			while (id && id !== collectionID) {
				if (ancestors.has(id)) {
					group = ancestors.get(id);
					break;
				}
				const collection = Zotero.Collections.get(id);
				if (!collection || collection.libraryID !== libraryID || collection.deleted) break;
				path.push(id);
				ancestors.set(id, null); // break a malformed parent cycle
				if ((collection.parentID || null) === collectionID) {
					group = collection;
					break;
				}
				id = collection.parentID;
			}
			for (const key of path) ancestors.set(key, group);
			return group;
		};

		let collator;
		const compare = (a, b) => {
			collator ||= new Intl.Collator(undefined, { numeric: true });
			return collator.compare(a.name, b.name) || a.id - b.id;
		};
		const used = new Map();
		let direct = false;
		const ownerOf = item => {
			let owner = null;
			for (const id of item.getCollections()) {
				const candidate = groupFor(id);
				if (candidate && (!owner || compare(candidate, owner) < 0)) owner = candidate;
			}
			if (owner) used.set(owner.id, owner);
			else direct = true;
			return owner?.id;
		};

		const labels = fallback => {
			const ordered = [...used.values()].sort(compare);
			const suffix = collectionID ? "direct items" : "no collection";
			return this.groupLabels(ordered, direct, fallback, suffix);
		};
		return { ownerOf, labels };
	},

	/** Old desks store group names. Preserve them unless two owners share one. */
	groupLabels(groups, direct, fallback, suffix) {
		const names = new Map(), assigned = new Set(), nextSuffix = new Map();
		const addGroup = (id, name) => {
			let label = name;
			if (assigned.has(label)) {
				let number = nextSuffix.get(name) || 2;
				while (assigned.has(label)) label = `${name} (${number++})`;
				nextSuffix.set(name, number);
			}
			names.set(id, label);
			assigned.add(label);
		};

		for (const group of groups) addGroup(group.id, group.name);
		if (direct) addGroup(undefined, assigned.has(fallback) ? `${fallback} (${suffix})` : fallback);
		return names;
	},

	groupItems(items, libraryID, collectionID, fallback) {
		const groups = this.collectionGroups(libraryID, collectionID);
		const owners = items.map(groups.ownerOf);
		const names = groups.labels(fallback);
		const groupOf = new Map(items.map((item, index) => [item.id, names.get(owners[index])]));
		return { groupOf, groups: [...names.values()] };
	},

	/** The regular items a selection stands for: an attachment, note or annotation counts as its
	 *  top-level item; empty slots (Zotero passes [false] for a tab without an item) are dropped. */
	topLevel(items) {
		let out = new Map();
		for (let it of items || []) {
			if (!it) continue;
			let top = it.isRegularItem() ? it : it.topLevelItem;
			if (top && top.isRegularItem() && !top.deleted) out.set(top.id, top);
		}
		return [...out.values()];
	},

	/** Only a single-paper tab needs the item's title before the view opens. */
	async scopeName(scope) {
		if (scope.type === "items") {
			if (scope.itemIDs.length !== 1) return `${scope.itemIDs.length} items`;
			const [paper] = await this.scopeItems(scope);
			if (!paper) return "1 item";
			await Zotero.Items.loadDataTypes([paper], ["itemData"]);
			return paper.getField("title") || "Untitled item";
		}
		if (scope.type === "library") return Zotero.Libraries.get(scope.libraryID).name;
		const collection = Zotero.Collections.get(scope.id);
		if (!collection || collection.deleted) throw new Error("The collection no longer exists.");
		return collection.name;
	},

	async itemsByIDs(ids) {
		try {
			return Zotero.Items.get(ids);
		}
		catch (error) {
			// A restored tab can open before its group library is fully loaded.
			if (!(error instanceof Zotero.Exception.UnloadedDataException)) throw error;
			return Zotero.Items.getAsync(ids);
		}
	},

	// A tab can hold just a ranked subset. Intersect its numeric IDs with
	// current membership before loading item objects or bibliographies.
	async scopeItems(scope, requested = null) {
		if (requested?.size === 0) return [];
		if (scope.type === "collection") {
			const collection = Zotero.Collections.get(scope.id);
			if (!collection || collection.deleted) throw new Error("The collection no longer exists.");
			const ids = this.descendantItemIDs(collection, new Set(), requested);
			return this.regular(await this.itemsByIDs([...ids]));
		}
		if (scope.type === "library" && !requested) {
			return this.regular(await Zotero.Items.getAll(scope.libraryID, true, false));
		}
		if (scope.type === "items" || scope.type === "library") {
			let ids = requested;
			if (scope.type === "items") {
				ids = new Set(requested ? scope.itemIDs.filter(id => requested.has(id)) : scope.itemIDs);
			}
			const items = this.regular(await this.itemsByIDs([...ids]));
			return items.filter(item => item.libraryID === scope.libraryID);
		}
		throw new Error("Unknown graph scope.");
	},

	async checkIDsInScope(scope, ids) {
		// New subcollections can include any visible paper, even in a
		// compact graph. The picker enforces its own smaller subset limit.
		if (!Array.isArray(ids) || !ids.length || ids.length > this.MAX_GRAPH_PAPERS) return false;
		const requested = new Set(ids.map(Number));
		if (requested.size !== ids.length) return false;
		for (const id of requested) if (!Number.isSafeInteger(id) || id < 1) return false;
		for (const item of await this.scopeItems(scope, requested)) {
			requested.delete(item.id);
			if (!requested.size) return true;
		}
		return false;
	}
};
