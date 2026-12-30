#!/usr/bin/env node
// Labels and connectors must stay readable on Zotero's plain backgrounds. Compute their
// contrast from the stylesheets themselves, with the values a page has before Zotero's arrive.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MINIMUM = 4.5;
const sheet = name => readFileSync(new URL("../content/" + name, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every rule of a stylesheet as { selector, media, declarations }, one level of @media deep. */
function parseRules(css, media = "") {
	const rules = [];
	let at = 0;
	while (at < css.length) {
		const open = css.indexOf("{", at);
		if (open < 0) break;
		let depth = 1, close = open + 1;
		for (; close < css.length && depth; close++) {
			if (css[close] === "{") depth++;
			else if (css[close] === "}") depth--;
		}
		const prelude = css.slice(at, open).trim().replace(/\s+/g, " ");
		const body = css.slice(open + 1, close - 1);
		if (prelude.startsWith("@")) rules.push(...parseRules(body, prelude));
		else {
			const declarations = new Map();
			for (const part of body.split(";")) {
				const colon = part.indexOf(":");
				if (colon > 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
			}
			for (const selector of prelude.split(/,(?![^(]*\))/)) rules.push({ selector: selector.trim(), media, declarations });
		}
		at = close;
	}
	return rules;
}

const rules = ["app.css", "deskcanvas.css", "canvasnotes.css", "desknotes.css"].flatMap(name => parseRules(sheet(name)));
const DARK = "@media (prefers-color-scheme: dark)";
const applies = (rule, theme) => !rule.media || (rule.media === DARK && theme === "dark");

/** The value a selector declares for a property in a theme. A later rule wins, as in the page. */
function declared(selector, property, theme) {
	let value;
	for (const rule of rules) {
		if (rule.selector === selector && applies(rule, theme) && rule.declarations.has(property)) value = rule.declarations.get(property);
	}
	return value;
}

function tokens(theme, extra = {}) {
	const values = new Map();
	for (const rule of rules) {
		if (rule.selector !== ":root" || !applies(rule, theme)) continue;
		for (const [name, value] of rule.declarations) if (name.startsWith("--")) values.set(name, value);
	}
	for (const [name, value] of Object.entries(extra)) values.set(name, value);
	return values;
}

// Split "a, b(c, d), e" at the commas outside brackets.
function split(text) {
	const parts = [];
	let depth = 0, start = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === "(") depth++;
		else if (text[i] === ")") depth--;
		else if (text[i] === "," && !depth) {
			parts.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	return [...parts, text.slice(start).trim()];
}

/** A CSS colour as [red, green, blue, alpha], with the custom properties of one theme. */
function colour(text, values) {
	text = text.trim();
	const call = /^([a-z-]+)\((.*)\)$/s.exec(text);
	if (call?.[1] === "var") {
		const [name, fallback] = split(call[2]);
		const value = values.get(name) ?? fallback;
		assert.ok(value, "no value for " + name);
		return colour(value, values);
	}
	if (call?.[1] === "rgb" || call?.[1] === "rgba") {
		const [r, g, b, a = "1"] = split(call[2]).map(Number);
		return [r, g, b, a];
	}
	if (call?.[1] === "color-mix") {
		const [space, first, second] = split(call[2]);
		assert.equal(space, "in srgb", "only srgb mixes are computed here");
		const part = /^(.*?)(?:\s+([\d.]+)%)?$/s;
		const [, a, shareA] = part.exec(first), [, b, shareB] = part.exec(second);
		const weight = shareA !== undefined ? shareA / 100 : shareB !== undefined ? 1 - shareB / 100 : 0.5;
		const [x, y] = [colour(a, values), colour(b, values)];
		// Colours are mixed with their alpha multiplied in, then divided out again.
		const alpha = x[3] * weight + y[3] * (1 - weight);
		const channel = i => alpha ? (x[i] * x[3] * weight + y[i] * y[3] * (1 - weight)) / alpha : 0;
		return [channel(0), channel(1), channel(2), alpha];
	}
	if (/^#[0-9a-f]{3,8}$/i.test(text)) {
		const digits = text.length < 6 ? [...text.slice(1)].map(digit => digit + digit).join("") : text.slice(1);
		const byte = i => parseInt(digits.slice(i * 2, i * 2 + 2), 16);
		return [byte(0), byte(1), byte(2), digits.length === 8 ? byte(3) / 255 : 1];
	}
	const named = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] }[text];
	assert.ok(named, "cannot compute the colour " + text);
	return named;
}

const over = (top, below, opacity = 1) => [0, 1, 2].map(i => top[i] * top[3] * opacity + below[i] * (1 - top[3] * opacity)).concat(1);
function luminance([r, g, b]) {
	const linear = value => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
function contrast(a, b) {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (light + 0.05) / (dark + 0.05);
}

// The evaluator itself, against values that are known from the WCAG definition.
{
	const none = new Map();
	assert.equal(contrast(colour("#000", none), colour("#fff", none)).toFixed(2), "21.00");
	assert.equal(contrast(colour("#767676", none), colour("white", none)).toFixed(2), "4.54");
	assert.deepEqual(over(colour("rgba(0, 0, 0, .5)", none), colour("#fff", none)), [127.5, 127.5, 127.5, 1]);
	assert.deepEqual(colour("color-mix(in srgb, #ff0000 25%, #0000ff)", none), [63.75, 0, 191.25, 1]);
	assert.deepEqual(colour("var(--a, #102030)", new Map([["--b", "#fff"]])), [16, 32, 48, 1]);
	const found = parseRules("a, b:is(c, d) { color: red; x: y } @media (m) { e { color: blue } }");
	assert.deepEqual(found.map(rule => [rule.selector, rule.media, rule.declarations.get("color")]),
		[["a", "", "red"], ["b:is(c, d)", "", "red"], ["e", "@media (m)", "blue"]]);
}

const palette = [...tokens("light").keys()].filter(name => name.startsWith("--tag-"));
assert.equal(palette.length, 11, "the group palette");

// What a mark can lie on. Papers and lines of the Timeline cross the tinted lane of a group.
const plain = { name: "the plain background", value: "var(--material-background)" };
const lanes = palette.map(tag => ({ name: "the lane of " + tag, value: declared(".lane rect:first-child", "fill", "light"), extra: { "--lane-color": `var(${tag})` } }));
const headings = palette.map(tag => ({ name: "the lane heading of " + tag, value: declared(".lane .heading", "fill", "light"), extra: { "--lane-color": `var(${tag})` } }));
const everywhere = [plain, ...lanes];
// The wheel draws each citation in the colour of the citing paper's group.
const bundles = palette.map(tag => ({ name: "the plain background as a bundle of " + tag, value: plain.value, extra: { "--bundle-colour": `var(${tag})` } }));

// [what it is, the selector that colours it, the property, where it lies, further selectors that apply at rest]
const marks = [
	["paper label", ".node .lab text", "fill", everywhere],
	["title under a selected paper", ".node .lab text.sub", "fill", everywhere],
	["lane heading", ".lane text", "fill", headings],
	["year on the axis", ".axis text", "fill", [plain]],
	["caption of a layout guide", ".graph .guides text", "fill", [plain]],
	["citation", ".link", "stroke", everywhere, [":where(svg.graph:not(.timeline)) .link"]],
	["citation in the wheel", ':where(svg.graph[data-layout="wheel"]) .link.citation', "stroke", bundles, [".link"]],
	["shared authors", ".link.coauthor", "stroke", everywhere],
	["shared references", ".link.coupling", "stroke", everywhere],
	["related in Zotero", ".link.related", "stroke", everywhere],
	["link drawn by hand", ".link.manual", "stroke", everywhere],
	["reference of the selected paper", ".link.in", "stroke", everywhere],
	["paper citing the selected paper", ".link.out", "stroke", everywhere],
	["connector on the Desk", ".scratch svg.links g path", "stroke", [plain]],
	["chosen connector on the Desk", ".scratch svg.links g path:is(:hover, .picked, .preview)", "stroke", [plain]],
	["label of a connector on the Desk", ".scratch svg.links text", "fill", [plain]]
];

// Measure every mark before reporting, so that one colour does not hide the next.
const lowest = new Map(), tooFaint = [];
for (const theme of ["light", "dark"]) {
	for (const [what, selector, property, grounds, others = []] of marks) {
		const value = declared(selector, property, theme);
		assert.ok(value, `${selector} no longer sets ${property}. Name the rule that colours the ${what}.`);
		// An opacity on the mark thins its colour out as much as an alpha in the colour does.
		const opacity = [selector, ...others].reduce((product, name) =>
			product * Number(declared(name, "opacity", theme) ?? 1) * Number(declared(name, property + "-opacity", theme) ?? 1), 1);
		for (const ground of grounds) {
			const values = tokens(theme, ground.extra);
			const below = over(colour(ground.value, values), colour("var(--color-background)", values));
			const ratio = contrast(over(colour(value, values), below, opacity), below);
			if (ratio < MINIMUM) tooFaint.push(`${what} (${selector}: ${value}) has ${ratio.toFixed(2)} to 1 on ${ground.name} in the ${theme} theme`);
			lowest.set(what, Math.min(lowest.get(what) ?? Infinity, ratio));
		}
	}
}
assert.deepEqual(tooFaint, [], `below ${MINIMUM} to 1`);
const report = Array.from(lowest, ([what, ratio]) => `${what} ${ratio.toFixed(2)}`);

// The stage is the plain background. A gradient or a tint would change every number above.
for (const theme of ["light", "dark"]) {
	for (const view of ["graph", "timeline", "desk"]) {
		const selector = `:root[data-view="${view}"] .stage`;
		assert.equal(declared(selector, "background", theme) ?? declared(selector, "background-color", theme), undefined, view + " has a background of its own");
	}
	assert.equal(declared(".stage", "background", theme), "var(--material-background)");
}
assert.match(declared(':root[data-view="desk"] .stage', "background-image", "light"), /^radial-gradient\(circle, var\(--fill-quarternary\) 1px, transparent [\d.]+px\)$/, "the Desk keeps one dot grid");
for (const rule of rules) {
	for (const [property, value] of rule.declarations) {
		if (/^(--|background)/.test(property)) assert.doesNotMatch(value, /linear-gradient\(\d+deg, #|radial-gradient\(circle at/, rule.selector + " paints a tinted gradient");
	}
}

// No rule may thin out a resting line again. A link beside a selection steps back on
// purpose, and a large Constellation fades its marks in and out while the user zooms.
const receding = [".link.dim", '.graph[data-detail="landmarks"] :is(.node, .link):not(.dim)'];
for (const rule of rules) {
	if (!/\.link\b/.test(rule.selector) || receding.includes(rule.selector)) continue;
	for (const property of ["opacity", "stroke-opacity"]) {
		const value = rule.declarations.get(property);
		assert.ok(value === undefined || Number(value) === 1, `${rule.selector} sets ${property} to ${value}`);
	}
}
console.log(`ok - ${marks.length} labels and connectors keep ${MINIMUM} to 1 on plain backgrounds in both themes (lowest: ${report.join(", ")})`);
