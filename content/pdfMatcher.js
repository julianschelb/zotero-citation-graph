/* global self */
"use strict";

/* Citations from the text of a PDF, without a catalogue. The question is never
 * "which works does this paper cite" but "does this paper cite that one": the
 * papers of the collection are known, so each of them is looked for in the text
 * of the others. A title that is long enough is found as it stands, whatever the
 * citation style, the line breaks and the hyphens. A DOI is found as it stands too.
 * Each finding says how it was made and how sure it is, with the words around it. */

const COMBINING = /[\u0300-\u036f]/g;
const plain = text => String(text || "").normalize("NFKD").replace(COMBINING, "").toLowerCase();
// A title in Zotero can hold markup and character references, which no reference list prints.
const ENTITIES = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " ", ldquo: "\u201c", rdquo: "\u201d", lsquo: "\u2018", rsquo: "\u2019", ndash: "\u2013", mdash: "\u2014" };
const cleanTitle = title => String(title || "").replace(/<[^>]+>/g, "")
	.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name) => {
		if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
		const value = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
		return value <= 0x10ffff ? String.fromCodePoint(value) : whole;
	});

/** Letters and digits only, lower case, without accents. Line breaks, hyphens and spacing no longer matter. */
function squash(text) {
	return plain(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

function words(text) {
	return plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// A heading of the list of references: a line of its own, numbered or not, in title case or capitals.
const HEADING = /^[ \t]*(?:(?:\d{1,2}|[IVX]{1,4})[.)]?[ \t]+)?(?:[A-Z][A-Za-z]+[ \t]+){0,2}(References?|REFERENCES|Bibliography|BIBLIOGRAPHY|Works[ \t]+Cited|WORKS[ \t]+CITED|Literature(?:[ \t]+Cited)?|LITERATURE|Literatur(?:verzeichnis)?|LITERATUR|Bibliographie|Bibliografia|R[ \t]?EFERENCES)[ \t]*:?[ \t]*$/gm;

/** Where the list of references starts, or -1. Of several headings the one counts that most
 * years in brackets or between full stops follow, as they do in a list of references. */
function referenceHeading(text) {
	let best = -1, most = 3;
	for (const match of text.matchAll(HEADING)) {
		const years = text.slice(match.index, match.index + 4000).match(/(?:^|[\s(.,])(1[6-9]\d\d|20[0-4]\d)[a-z]?[).,;:]/gm)?.length || 0;
		if (years >= most) {
			most = years;
			best = match.index;
		}
	}
	return best;
}

// Part II and Part III can have nearly identical titles and the same authors.
function seriesPart(text) {
	return /\b(?:part|volume|vol)\.?\s+([ivxlcdm]+)\b/i.exec(text)?.[1]?.toLowerCase();
}

/** What is known of a paper of the collection, prepared once. */
function candidate(paper) {
	const doi = String(paper.doi || "").toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").trim();
	const surnames = (paper.creators || []).map(creator => squash(creator.lastName)).filter(name => name.length > 1);
	const year = /\b(1[5-9]\d\d|20\d\d)\b/.exec(paper.date || "")?.[1] || "";
	// A subtitle is often left out of a reference, and so is a main title before a colon.
	const clean = cleanTitle(paper.title);
	const lead = squash(clean.split(/: | [\u2013\u2014-] /, 1)[0]);
	const titleWords = words(clean).filter(word => word.length > 2);
	return {
		key: paper.key, lead, part: seriesPart(clean), title: squash(clean), titleWords: [...new Set(titleWords)], first: titleWords[0], last: titleWords.at(-1),
		digits: clean.replace(/\D+/g, ""), doi: squash(doi), surnames, year
	};
}

// Some manuscripts print a number next to every line. The extractor can
// even join it to the last word. Require sustained runs at line-like spacing
// so ordinary years, numbered methods and the digits in a title survive.
function unnumberLines(text) {
	const latest = new Map(), margins = new Set();
	for (const match of text.matchAll(/(?<!\d)[1-9]\d{0,4}(?=\s)/g)) {
		const value = Number(match[0]), at = match.index;
		const last = latest.get(value - 1);
		const previous = last && at - last.at < 260 ? last : null;
		const count = (previous?.count || 0) + 1, start = previous?.start ?? at;
		const number = { at, count, previous, start };
		latest.set(value, number);
		if (count < 5 || at - start < 30 * (count - 1)) continue;
		for (let n = number; n && !margins.has(n); n = n.previous) margins.add(n);
	}
	if (margins.size < 45) return text;
	const offsets = new Set(Array.from(margins, n => n.at));
	return text.replace(/(?<!\d)[1-9]\d{0,4}(?=\s)/g, (digits, at) =>
		offsets.has(at) ? " ".repeat(digits.length) : digits);
}

/** The text of one PDF, prepared once for every paper that is looked for in it. */
function prepare(text) {
	const squashed = [], places = [];
	// A reference that runs over a page break has the page number between its lines. Blank such lines out.
	const lowered = unnumberLines(plain(text)).replace(/^[ \t\f]*\d{1,5}[ \t]*$/gm, line => " ".repeat(line.length));
	// NFKD can change the length of the text, so the places are those of the lowered text.
	const heading = referenceHeading(text.normalize("NFKD").replace(COMBINING, ""));
	// Where each word starts in the squashed text, to look for a title that is not there letter for letter.
	const index = new Map();
	let count = 0;
	for (const match of lowered.matchAll(/[\p{L}\p{N}]+/gu)) {
		squashed.push(match[0]);
		for (let i = 0; i < match[0].length; i++) places.push(match.index + i);
		if (match[0].length > 2) {
			if (!index.has(match[0])) index.set(match[0], []);
			index.get(match[0]).push(count);
		}
		count += match[0].length;
	}
	let list = heading < 0 ? -1 : places.findIndex(place => place >= heading);
	if (heading >= 0 && list < 0) list = count;
	return { squashed: squashed.join(""), places, lowered, index, list };
}

/** The fewest edits that turn the pattern into some stretch of the text, and where that stretch
 * starts and ends. Sellers' algorithm, one row per character of the text. Of two stretches that
 * cost the same, the shorter one wins, so a missing first word is left out, not filled with what stands before it. */
function nearestStretch(pattern, text, limit) {
	const width = pattern.length;
	let cost = Uint32Array.from({ length: width + 1 }, (_, i) => i);
	let begin = new Uint32Array(width + 1);
	let nextCost = new Uint32Array(width + 1), nextBegin = new Uint32Array(width + 1);
	let best = { edits: limit + 1, start: -1, end: -1 };
	for (let at = 0; at < text.length; at++) {
		nextCost[0] = 0;
		nextBegin[0] = at + 1;
		for (let i = 1; i <= width; i++) {
			// Take the letter of the text for the letter of the pattern, skip the letter of the text, or skip that of the pattern.
			const take = cost[i - 1] + (pattern[i - 1] === text[at] ? 0 : 1), takeBegin = begin[i - 1];
			const skipText = cost[i] + 1, skipPattern = nextCost[i - 1] + 1;
			let value = take, from = takeBegin;
			if (skipText < value || (skipText === value && begin[i] > from)) [value, from] = [skipText, begin[i]];
			if (skipPattern < value || (skipPattern === value && nextBegin[i - 1] > from)) [value, from] = [skipPattern, nextBegin[i - 1]];
			nextCost[i] = value;
			nextBegin[i] = from;
		}
		if (nextCost[width] < best.edits) best = { edits: nextCost[width], start: nextBegin[width], end: at + 1 };
		[cost, nextCost] = [nextCost, cost];
		[begin, nextBegin] = [nextBegin, begin];
	}
	return best;
}

const LONG = 28;         // squashed characters: "Attention is all you need" has 21
const VERY_LONG = 45;

function findDOI(doc, doi) {
	const { squashed, places, lowered } = doc;
	for (let at = squashed.indexOf(doi); at >= 0; at = squashed.indexOf(doi, at + 1)) {
		const end = places[at + doi.length - 1] + 1;
		if (/\d/.test(lowered[places[at] - 1] || "")) continue;
		if (!/^(?:[a-z0-9]|[._/-][a-z0-9])/.test(lowered.slice(end, end + 2))) return at;
	}
	return -1;
}

/** Looks for one paper in the text of another. Null, or how it was found and how sure that is. */
function findCitation(doc, target) {
	// Compare the surrounding text too. A suffix such as .41 can be the
	// beginning of .418. Keep looking in case both works are cited.
	if (target.doi.length >= 8) {
		const at = findDOI(doc, target.doi);
		if (at >= 0) return { how: "doi", certainty: "certain", at, length: target.doi.length };
	}
	if (target.title.length < 12) return null;
	// A short title can stand in the running text as plain words. Every place counts, and the surest one wins.
	let best = null, exact = false;
	for (let at = doc.squashed.indexOf(target.title), seen = 0; at >= 0 && seen < 12; at = doc.squashed.indexOf(target.title, at + 1), seen++) {
		exact = true;
		const graded = grade(doc, target, { how: "title", at, length: target.title.length, edits: 0 });
		if (graded && (!best || RANK[graded.certainty] > RANK[best.certainty])) best = graded;
	}
	if (exact) return best;
	const near = findNearly(doc, target);
	const graded = near && grade(doc, target, near);
	if (graded?.certainty === "likely") return graded;
	return findShortened(doc, target) || graded;
}

const RANK = { certain: 3, likely: 2, possible: 1 };

// Every near match needs an author and enough unmodified text. A single
// edit can spoil at most one non-overlapping four-letter block. Skip the
// alignment as soon as the number of missing blocks exceeds its edit budget.
function couldMatch(doc, target, from, stretch, limit) {
	const context = doc.squashed.slice(Math.max(0, from - 220), from + stretch.length);
	if (!target.surnames.some(name => name.length > 2 && context.includes(name))) return false;
	let missing = 0;
	for (let i = 0; i + 4 <= target.title.length; i += 4) {
		if (!stretch.includes(target.title.slice(i, i + 4)) && ++missing > limit) return false;
	}
	return true;
}

// A changed word can name a different place, material or edition. If this
// reference ends with its own DOI, a fuzzy title must not overrule it.
function agreesWithReference(doc, target, start, end) {
	const title = doc.squashed.slice(start, end);
	if (title.replace(/\D+/g, "") !== target.digits) return false;
	return !target.doi || !hasOtherDOI(doc, end);
}

function agreesWithPart(doc, target, start, end) {
	const beginning = doc.places[start], last = doc.places[end - 1] + 1;
	const extension = /^[ivxlcdm]+/.exec(doc.lowered.slice(last, last + 10))?.[0] || "";
	return seriesPart(doc.lowered.slice(beginning, last) + extension) === target.part;
}

function hasOtherDOI(doc, end) {
	const last = doc.places[end - 1] + 1;
	const following = doc.lowered.slice(last, last + 100);
	return /^[^.;\n]{0,20}[.,]?\s*(?:doi\s*:?\s*|https?:\/\/doi\.org\/)10\.\d{4,9}\//.test(following);
}

function sameNumbers(doc, target, at, shared) {
	const prefix = doc.squashed.slice(at, at + shared);
	if (prefix.replace(/\D+/g, "") === target.digits) return true;
	// Never borrow a year. A short model number can move when the model
	// name becomes a subtitle, or survive just after a changed word.
	if (target.digits.length >= 4 || /\d/.test(prefix)) return false;
	const start = doc.places[at], end = doc.places[at + shared - 1] + 1;
	const nearby = doc.lowered.slice(Math.max(0, start - 24), end + 32);
	return nearby.match(/\d+/g)?.includes(target.digits);
}

// Preprints sometimes omit a subtitle or move a model name to the front.
// Require a substantial exact beginning and the authors and year together.
// Never infer a different year or part number from a shortened title.
function findShortened(doc, target) {
	const { title, lead } = target;
	if (title.length < 45 || target.part || !target.year || !target.surnames.length) return null;
	const length = lead.length >= 32 && lead !== title ? lead.length : Math.max(50, Math.ceil(title.length * 0.6));
	if (length >= title.length) return null;
	const at = doc.squashed.indexOf(title.slice(0, length));
	if (at < 0) return null;
	let shared = length;
	while (shared < title.length && doc.squashed[at + shared] === title[shared]) shared++;
	const before = doc.squashed.slice(Math.max(0, at - 240), at);
	const names = target.surnames.filter(name => name.length > 2 && before.includes(name));
	if (names.length < 2 && (!before.includes(target.surnames[0]) || shared < 50)) return null;
	// A publishing year before the title cannot stand in for an edition in it.
	if (!sameNumbers(doc, target, at, shared)) return null;
	if (target.doi && hasOtherDOI(doc, at + shared)) return null;
	const hit = grade(doc, target, { how: "shortened title", at, length: shared });
	return hit?.certainty === "likely" ? hit : null;
}

// A title with a few letters changed: a hyphen that became part of a word, a misread letter,
// a word that differs between the preprint and the printed paper. Look only where the rarest
// words of the title stand, and accept up to one changed letter in eight.
function findNearly(doc, target) {
	// Bound the quadratic alignment cost even for a whole abstract pasted as a title.
	if (target.title.length < 20 || target.title.length > 384 || target.titleWords.length < 3) return null;
	const anchors = target.titleWords.map(word => doc.index.get(word)).filter(Boolean).sort((a, b) => a.length - b.length);
	// Half of its words have to be there as they are, or the title is not worth an alignment.
	if (anchors.length < Math.ceil(target.titleWords.length * 0.5) || anchors[0].length > 60) return null;
	const length = target.title.length, limit = Math.floor(length / 8);
	let best = null;
	for (const place of anchors[0]) {
		const from = Math.max(0, place - length - limit);
		const stretch = doc.squashed.slice(from, place + length + limit);
		if (!couldMatch(doc, target, from, stretch, limit)) continue;
		const found = nearestStretch(target.title, stretch, limit);
		if (found.edits > limit || (best && found.edits >= best.edits)) continue;
		if (!agreesWithReference(doc, target, from + found.start, from + found.end)) continue;
		best = { how: "near title", at: from + found.start, length: found.end - found.start, edits: found.edits };
	}
	return best;
}

// A reference starts with its authors and holds its year. The first authors stand before the
// title, within the length of a long list of names. The year stands right before the title or after it.
function grade(doc, target, hit) {
	const { squashed } = doc;
	// An exact string can stop in the middle of a longer volume or part number.
	if (target.part && !agreesWithPart(doc, target, hit.at, hit.at + hit.length)) return null;
	const before = squashed.slice(Math.max(0, hit.at - 220), hit.at);
	const after = squashed.slice(hit.at + hit.length, hit.at + hit.length + 260);
	// Any of the authors: the first ones of a long list stand further back than this.
	const author = target.surnames.some(name => name.length > 2 && before.includes(name));
	const years = target.year ? [-1, 0, 1].map(shift => String(Number(target.year) + shift)) : [];
	const year = years.some(value => before.slice(-40).includes(value) || after.includes(value));
	const inList = doc.list >= 0 && hit.at >= doc.list;
	const certainty = gradeTitle(hit.edits === 0, target.title.length, author, year, inList);
	return certainty && { ...hit, certainty, author, year, inList };
}

function gradeTitle(exact, length, author, year, inList) {
	let certainty = null;
	if (exact && length >= VERY_LONG) certainty = author || year || inList ? "certain" : "likely";
	else if (exact && length >= LONG) certainty = author ? "certain" : year ? "likely" : "possible";
	else if (exact) certainty = author && year ? "likely" : author ? "possible" : null;
	else if (length >= LONG) certainty = author && year ? "likely" : author ? "possible" : null;
	return certainty;
}

// Repeated library records must not produce a citation from the work to itself.
function sameWork(target, source) {
	if (!source) return false;
	if (source.doi && target.doi) return source.doi === target.doi;
	return source.title.length >= 12 && target.title === source.title;
}

function citationsIn(text, candidates, ownKey, source = candidates.find(paper => paper.key === ownKey)) {
	const doc = prepare(text);
	const evidence = text.normalize("NFKD").replace(COMBINING, "");
	const found = [];
	for (const target of candidates) {
		if (target.key === ownKey || sameWork(target, source)) continue;
		const hit = findCitation(doc, target);
		if (!hit) continue;
		const from = doc.places[Math.max(0, hit.at - 70)] ?? 0;
		const to = doc.places[hit.at + hit.length + 70] ?? doc.lowered.length;
		found.push({ key: target.key, ...hit, heading: doc.list >= 0, evidence: evidence.slice(from, to).replace(/\s+/g, " ").trim() });
	}
	return found;
}

// The host sends the sorted library once and waits for each answer. Search
// only the new suffix when a file already has a set of saved findings.
const library = [];
self.onmessage = ({ data }) => {
	if (data.targets) {
		for (const paper of data.targets) library.push({ ...candidate(paper), revision: paper.revision });
		self.postMessage(null);
		return;
	}
	const { text, through, ownKey } = data;
	let start = library.length;
	while (start && library[start - 1].revision > through) start--;
	const targets = start ? library.slice(start) : library;
	const searched = targets.length - Number(targets.some(paper => paper.key === ownKey));
	const source = library.find(paper => paper.key === ownKey);
	const found = citationsIn(text, targets, ownKey, source).map(hit => ({
		key: hit.key, grade: hit.certainty, how: hit.how, snippet: hit.evidence
	}));
	self.postMessage({ found, searched });
};
