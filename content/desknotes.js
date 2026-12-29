/* Local Desk notes store plain text plus optional ranges. No markup from the
 * clipboard, the saved layout or a Zotero note is inserted into the page. */
(function () {
	"use strict";

	const commands = [
		{ name: "bold", label: "Bold", key: "b", glyph: "B" },
		{ name: "italic", label: "Italic", key: "i", glyph: "I" },
		{ name: "underline", label: "Underline", key: "u", glyph: "U" },
		{ name: "strikeThrough", label: "Strikethrough", key: "x", shift: true, glyph: "S" },
		{ name: "removeFormat", label: "Clear Formatting", key: "\\", glyph: "Tₓ" }
	];
	const colours = { lemon: "Yellow", sky: "Blue", sage: "Green", rose: "Pink", iris: "Purple", neutral: "Grey" };
	const sizes = { small: "Small", medium: "Medium", large: "Large" };

	function styleOf(node, root) {
		const styles = new Set();
		for (let el = node.parentElement; el && el !== root; el = el.parentElement) {
			const style = el.style;
			if (el.matches("b,strong") || style.fontWeight === "bold" || Number(style.fontWeight) >= 600) styles.add("b");
			if (el.matches("i,em") || style.fontStyle === "italic") styles.add("i");
			if (el.matches("u") || style.textDecorationLine.includes("underline")) styles.add("u");
			if (el.matches("s,strike,del") || style.textDecorationLine.includes("line-through")) styles.add("s");
		}
		return [...styles].sort().join("");
	}

	// Gecko represents line breaks with either blocks or br. Use innerText
	// for line endings, then map inline styles onto the same UTF-16 offsets.
	function read(editor, draft) {
		const text = editor.innerText;
		// When Zotero hides a tab, innerText falls back to textContent. That
		// joins lines separated by blocks or br. Keep the last input snapshot
		// if only those line breaks disappeared during close.
		if (draft?.text?.includes("\n") && text !== draft.text && editor.getClientRects?.().length === 0 &&
			editor.querySelector("br, div, p") && text.replaceAll("\n", "") === draft.text.replaceAll("\n", "")) {
			return { text: draft.text, marks: draft.marks };
		}
		const marks = [];
		if (!editor.querySelector?.("b,strong,i,em,u,s,strike,del,span[style]")) return { text };
		const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
		let offset = 0;
		while (walker.nextNode()) {
			const node = walker.currentNode;
			if (!node.data) continue;
			const start = text.indexOf(node.data, offset);
			if (start < 0) continue;
			offset = start + node.data.length;
			const style = styleOf(node, editor);
			if (!style) continue;
			const last = marks.at(-1);
			if (last && last.end === start && last.style === style) last.end = offset;
			else marks.push({ start, end: offset, style });
		}
		return marks.length ? { text, marks } : { text };
	}

	function render(editor, note) {
		const text = note.text || "";
		if (!Array.isArray(note.marks) || !note.marks.length) {
			editor.textContent = text;
			return;
		}
		editor.replaceChildren();
		let offset = 0;
		for (const mark of note.marks) {
			if (!mark || typeof mark.style !== "string" || !/^[bius]{1,4}$/.test(mark.style)) continue;
			const { start, end } = mark;
			if (!Number.isInteger(start) || !Number.isInteger(end) || start < offset || start >= end || end > text.length) continue;
			editor.append(text.slice(offset, start));
			let parent = editor;
			for (const tag of mark.style) parent = parent.appendChild(document.createElement(tag));
			parent.textContent = text.slice(start, end);
			offset = end;
		}
		editor.append(text.slice(offset));
	}

	function appearanceMenu(note) {
		const choices = (labels, field, fallback) => Object.entries(labels).map(([key, label]) => ({
			id: field + ":" + key, type: "radio", label, checked: key === (note[field] || fallback)
		}));
		return [
			{ label: "Colour", items: choices(colours, "colour", "lemon") },
			{ label: "Text Size", items: choices(sizes, "size", "medium") }
		];
	}

	// Prevent mouse presses from stealing the selection being formatted.
	function appendFormatButtons(bar, apply) {
		for (const { name, label, key, shift, glyph } of commands) {
			const button = document.createElement("button");
			button.className = "tb";
			button.dataset.format = name;
			button.textContent = glyph;
			button.setAttribute("aria-label", label);
			const shortcut = (shift ? "Shift+" : "") + key.toUpperCase();
			button.setAttribute("aria-keyshortcuts", "Meta+" + shortcut + " Control+" + shortcut);
			button.title = label + " (" + (navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+") + shortcut + ")";
			button.tabIndex = -1;
			button.onmousedown = e => e.preventDefault();
			button.onclick = () => apply(name);
			bar.appendChild(button);
		}
	}

	function toolbar(root, editor) {
		const bar = document.createElement("div");
		bar.className = "note-tools";
		bar.setAttribute("role", "toolbar");
		bar.setAttribute("aria-label", "Format Desk note");
		const update = () => {
			for (const button of bar.children) {
				const name = button.dataset.format;
				if (name !== "removeFormat") button.setAttribute("aria-pressed", String(document.queryCommandState(name)));
			}
		};
		// Native editing commands preserve the selection and editor undo stack.
		const apply = name => {
			if (document.activeElement !== editor) return;
			document.execCommand(name, false);
			update();
		};
		appendFormatButtons(bar, apply);
		root.appendChild(bar);
		const place = () => {
			const stage = root.getBoundingClientRect();
			const rect = editor.parentElement.getBoundingClientRect();
			const left = rect.left - stage.left + (rect.width - bar.offsetWidth) / 2;
			const top = rect.top - stage.top - bar.offsetHeight - 8;
			bar.style.left = Math.max(4, Math.min(left, stage.width - bar.offsetWidth - 4)) + "px";
			bar.style.top = (top >= 4 ? top : Math.max(4, Math.min(rect.bottom - stage.top + 8, stage.height - bar.offsetHeight - 4))) + "px";
		};
		const paste = e => {
			e.preventDefault();
			const text = e.clipboardData?.getData("text/plain");
			if (text) document.execCommand("insertText", false, text);
		};
		const stopDrop = e => e.preventDefault();
		editor.addEventListener("paste", paste);
		editor.addEventListener("drop", stopDrop);
		document.addEventListener("selectionchange", update);
		place();
		update();
		return {
			place,
			key(e) {
				if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
				const command = commands.find(c => c.key === e.key.toLowerCase() && !!c.shift === !!e.shiftKey);
				if (command) {
					e.preventDefault();
					apply(command.name);
				}
			},
			close() {
				editor.removeEventListener("paste", paste);
				editor.removeEventListener("drop", stopDrop);
				document.removeEventListener("selectionchange", update);
				bar.remove();
			}
		};
	}

	window.CGDeskNotes = { read, render, toolbar, appearanceMenu };
})();
