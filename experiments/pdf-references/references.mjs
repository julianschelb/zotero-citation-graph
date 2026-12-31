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
export const cleanTitle = title => String(title || "").replace(/<[^>]+>/g, "")
	.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name) => {
		if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
		return String.fromCodePoint(name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
	});

/** Letters and digits only, lower case, without accents. Line breaks, hyphens and spacing no longer matter. */
export function squash(text) {
	return plain(text).replace(/[^a-z0-9]+/g, "");
}

export function words(text) {
	return plain(text).split(/[^a-z0-9]+/).filter(Boolean);
}

// A heading of the list of references: a line of its own, numbered or not, in title case or capitals.
const HEADING = /^[ \t]*(?:(?:\d{1,2}|[IVX]{1,4})[.)]?[ \t]+)?(?:[A-Z][A-Za-z]+[ \t]+){0,2}(References?|REFERENCES|Bibliography|BIBLIOGRAPHY|Works[ \t]+Cited|WORKS[ \t]+CITED|Literature(?:[ \t]+Cited)?|LITERATURE|Literatur(?:verzeichnis)?|LITERATUR|Bibliographie|Bibliografia|R[ \t]?EFERENCES)[ \t]*:?[ \t]*$/gm;

/** Where the list of references starts, or -1. Of several headings the one counts that most
 * years in brackets or between full stops follow, as they do in a list of references. */
export function referenceHeading(text) {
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

/** What is known of a paper of the collection, prepared once. */
export function candidate(paper) {
	const doi = String(paper.doi || "").toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "").trim();
	const surnames = (paper.creators || []).map(creator => squash(creator.lastName)).filter(name => name.length > 1);
	const year = /\b(1[5-9]\d\d|20\d\d)\b/.exec(paper.date || "")?.[1] || "";
	// A subtitle is often left out of a reference, and so is a main title before a colon.
	const clean = cleanTitle(paper.title);
	const titleWords = words(clean).filter(word => word.length > 2);
	return {
		key: paper.key, title: squash(clean), titleWords: [...new Set(titleWords)], first: titleWords[0], last: titleWords.at(-1),
		digits: clean.replace(/\D+/g, ""), doi: squash(doi), surnames, year
	};
}

/** The text of one PDF, prepared once for every paper that is looked for in it. */
export function prepare(text) {
	const squashed = [], places = [];
	// A reference that runs over a page break has the page number between its lines. Blank such lines out.
	const lowered = plain(text).replace(/^[ \t\f]*\d{1,5}[ \t]*$/gm, line => " ".repeat(line.length));
	// NFKD can change the length of the text, so the places are those of the lowered text.
	for (let at = 0; at < lowered.length; at++) {
		const code = lowered.charCodeAt(at);
		if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
			squashed.push(lowered[at]);
			places.push(at);
		}
	}
	const heading = referenceHeading(text.normalize("NFKD").replace(COMBINING, ""));
	// Where each word starts in the squashed text, to look for a title that is not there letter for letter.
	const index = new Map();
	let count = 0;
	for (const match of lowered.matchAll(/[a-z0-9]+/g)) {
		if (match[0].length > 2) {
			if (!index.has(match[0])) index.set(match[0], []);
			index.get(match[0]).push(count);
		}
		count += match[0].length;
	}
	let list = heading < 0 ? -1 : places.findIndex(place => place >= heading);
	if (heading >= 0 && list < 0) list = squashed.length;
	return { squashed: squashed.join(""), places, lowered, index, list };
}

/** The fewest edits that turn the pattern into some stretch of the text, and where that stretch
 * starts and ends. Sellers' algorithm, one row per character of the text. Of two stretches that
 * cost the same, the shorter one wins, so a missing first word is left out, not filled with what stands before it. */
export function nearestStretch(pattern, text, limit) {
	const width = pattern.length;
	let cost = Array.from({ length: width + 1 }, (_, i) => i);
	let begin = new Array(width + 1).fill(0);
	let best = { edits: limit + 1, start: -1, end: -1 };
	for (let at = 0; at < text.length; at++) {
		const nextCost = new Array(width + 1), nextBegin = new Array(width + 1);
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
		cost = nextCost;
		begin = nextBegin;
	}
	return best;
}

const LONG = 28;         // squashed characters: "Attention is all you need" has 21
const VERY_LONG = 45;

/** Looks for one paper in the text of another. Null, or how it was found and how sure that is. */
export function findCitation(doc, target) {
	// A DOI names one work. A chance hit of registrant, slash and suffix is out of the question.
	if (target.doi.length >= 8) {
		const at = doc.squashed.indexOf(target.doi);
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
	return near && grade(doc, target, near);
}

const RANK = { certain: 3, likely: 2, possible: 1 };

// A title with a few letters changed: a hyphen that became part of a word, a misread letter,
// a word that differs between the preprint and the printed paper. Look only where the rarest
// words of the title stand, and accept up to one changed letter in eight.
function findNearly(doc, target) {
	if (target.title.length < 20 || target.titleWords.length < 3) return null;
	const anchors = target.titleWords.map(word => doc.index.get(word)).filter(Boolean).sort((a, b) => a.length - b.length);
	// Half of its words have to be there as they are, or the title is not worth an alignment.
	if (anchors.length < Math.ceil(target.titleWords.length * 0.5) || anchors[0].length > 60) return null;
	const length = target.title.length, limit = Math.floor(length / 8);
	let best = null;
	for (const place of anchors[0]) {
		const from = Math.max(0, place - length - limit);
		const stretch = doc.squashed.slice(from, place + length + limit);
		const found = nearestStretch(target.title, stretch, limit);
		if (found.edits > limit || (best && found.edits >= best.edits)) continue;
		// Two titles can differ in a number only: the overview of another year, the next version of a model.
		const matched = stretch.slice(found.start, found.end);
		if (matched.replace(/\D+/g, "") !== target.digits) continue;
		best = { how: "near title", at: from + found.start, length: found.end - found.start, edits: found.edits };
	}
	return best;
}

// A reference starts with its authors and holds its year. The first authors stand before the
// title, within the length of a long list of names. The year stands right before the title or after it.
function grade(doc, target, hit) {
	const { squashed } = doc;
	const before = squashed.slice(Math.max(0, hit.at - 220), hit.at);
	const after = squashed.slice(hit.at + hit.length, hit.at + hit.length + 260);
	// Any of the authors: the first ones of a long list stand further back than this.
	const author = target.surnames.some(name => name.length > 2 && before.includes(name));
	const years = target.year ? [-1, 0, 1].map(shift => String(Number(target.year) + shift)) : [];
	const year = years.some(value => before.slice(-40).includes(value) || after.includes(value));
	const inList = doc.list >= 0 && hit.at >= doc.list;
	const exact = hit.edits === 0;
	const length = target.title.length;
	let certainty = null;
	if (exact && length >= VERY_LONG) certainty = author || year || inList ? "certain" : "likely";
	else if (exact && length >= LONG) certainty = author ? "certain" : year ? "likely" : "possible";
	else if (exact) certainty = author && year ? "likely" : author ? "possible" : null;
	else if (length >= LONG) certainty = author && year ? "likely" : author ? "possible" : null;
	return certainty && { ...hit, certainty, author, year, inList };
}

/** Every paper of the collection that this text cites, with how it was found and the words around it. */
export function citationsIn(text, candidates, ownKey) {
	const doc = prepare(text);
	const found = [];
	for (const target of candidates) {
		if (target.key === ownKey) continue;
		const hit = findCitation(doc, target);
		if (!hit) continue;
		const from = doc.places[Math.max(0, hit.at - 70)] ?? 0;
		const to = doc.places[Math.min(doc.places.length - 1, hit.at + hit.length + 70)] ?? doc.lowered.length;
		found.push({ key: target.key, ...hit, heading: doc.list >= 0, evidence: text.normalize("NFKD").replace(COMBINING, "").slice(from, to).replace(/\s+/g, " ").trim() });
	}
	return found;
}
