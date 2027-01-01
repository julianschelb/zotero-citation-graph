/* The Timeline of the library pane in a disposable Zotero profile: its three
 * arrangements at different pane sizes, scrolling, selection and a large collection. */
/* global Zotero */
/* exported scenario */
async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const byTitle = start => items.find(item => item.getField("title").startsWith(start));
	const paper = byTitle("GECToR");
	const { view, panel } = await dev.openLibraryPane(collection, paper);
	const table = view.itemsView;
	const library = win.Zotero_Tabs.selectedID;
	const frame = () => dev.frame(panel.entry.iframe);
	const page = () => frame().page?.CitationGraphPage?.app;
	const timeline = () => page()?.view?.panel;
	const doc = () => frame().doc;
	const pane = () => doc().querySelector(".timeline-panel");
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 8000, label);
	const end = () => pane().scrollWidth - pane().clientWidth;
	const key = (name, target = doc().querySelector("svg.graph")) =>
		target.dispatchEvent(new (frame().win.KeyboardEvent)("keydown", { key: name, bubbles: true, cancelable: true }));
	const wheel = deltaY => pane().dispatchEvent(new (frame().win.WheelEvent)("wheel", { deltaY, bubbles: true, cancelable: true }));
	const yearOf = item => Number(item.getField("date").slice(0, 4)) || null;
	const nodeOf = item => doc().querySelector('.node[data-item="' + item.id + '"]');
	// A paper is in view when its dot and label lie inside the pane.
	const shown = (item) => {
		const node = nodeOf(item);
		if (!node) return false;
		const box = node.getBoundingClientRect(), bounds = pane().getBoundingClientRect();
		return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
	};
	const arranged = async (mode, label) => {
		await wait(() => timeline()?.plan?.mode === mode && pane().clientWidth === timeline().size.width, label);
		await dev.wait(250);
	};
	// The pane takes the size of its panel. A fixed panel size gives a pane of a known size.
	const resizePanel = async (width, height) => {
		const style = panel.layout.root.style;
		for (const [name, value] of Object.entries({ width, height, "justify-self": "start", "align-self": "start" })) {
			if (width) style.setProperty(name, Number.isFinite(value) ? value + "px" : value);
			else style.removeProperty(name);
		}
		await dev.wait(450);
	};
	// A pane of a given width with room for exactly this many rows under its axis.
	const sizePane = async (width, rows) => {
		await resizePanel(width, 320);
		const around = panel.layout.root.getBoundingClientRect().height - timeline().size.height;
		await resizePanel(width, Math.ceil(around + (rows + 1) * timeline().size.row + 4));
	};

	// What holds at every size: nothing moves vertically, rows and text keep
	// Zotero's sizes, and no label is cut off or covers another one.
	function sound(label) {
		const element = pane(), plan = timeline().plan, bounds = element.getBoundingClientRect();
		const root = frame().win.getComputedStyle(doc().documentElement);
		const row = parseFloat(root.getPropertyValue("--row")), font = parseFloat(root.getPropertyValue("--font-size"));
		check(element.scrollHeight <= element.clientHeight && element.scrollTop === 0, label + ": the pane moves vertically");
		check(element.scrollWidth === Math.max(plan.width, element.clientWidth), label + ": blank space after the last year");
		check(plan.spans.every(span => span.width <= element.clientWidth), label + ": a year wider than the pane");
		// The rows leave room for the scrollbar, whether it shows or not.
		const { height } = timeline().size;
		check(height <= element.clientHeight && element.clientHeight - height < 20 && plan.rows === Math.floor((height - row) / row), label + ": rows under the axis");
		const boxes = [...doc().querySelectorAll(".node")].map((node) => {
			const text = node.querySelector("text.main"), box = node.querySelector(".lab").getBoundingClientRect();
			check(frame().win.getComputedStyle(text).fontSize === font + "px", label + ": label smaller than Zotero's text");
			check(box.top >= bounds.top + row - 2 && box.bottom <= bounds.top + element.clientHeight + 1, label + ": label outside the rows");
			const ring = node.querySelector(".sel").getBoundingClientRect();
			check(ring.top >= bounds.top + row - 1 && ring.bottom <= bounds.top + element.clientHeight + 1, label + ": dot outside the rows");
			return box;
		});
		for (const [index, box] of boxes.entries()) {
			const hit = boxes.slice(index + 1).find(other => box.left < other.right - 1 && box.right > other.left + 1 && box.top < other.bottom - 1 && box.bottom > other.top + 1);
			check(!hit, label + ": overlapping labels");
		}
		for (const id of ["zoom-out", "zoom-level", "zoom-in", "zoom-fit"]) {
			check(!doc().getElementById(id).getClientRects().length, label + ": zoom control " + id);
		}
		return { mode: plan.mode, rows: plan.rows, pane: [element.clientWidth, element.clientHeight], width: plan.width, drawn: boxes.length };
	}

	// The rows every group needs as a lane with a heading, counted from Zotero's items.
	const laneRows = () => {
		const fullest = new Map();
		for (const item of items) {
			const group = item.getCollections()[0], slot = group + "/" + yearOf(item);
			fullest.set(slot, (fullest.get(slot) || 0) + 1);
		}
		const groups = new Map();
		for (const [slot, count] of fullest) groups.set(slot.split("/")[0], Math.max(groups.get(slot.split("/")[0]) || 0, count));
		return [...groups.values()].reduce((sum, rows) => sum + rows + 1, 0);
	};

	await dev.step("lanes beside the list", async () => {
		panel.layout.setLayout("beside");
		await dev.click(frame(), '.views [data-view="timeline"]');
		await arranged("lanes", "lanes in the tall pane");
		const facts = sound("beside");
		check(panel.layout.effectiveLayout === "beside" && facts.rows >= laneRows(), "Lanes without the room for them");
		const headings = [...doc().querySelectorAll(".tl-lane span")];
		check(headings.length === 7 && headings.every(heading => heading.textContent && heading.getClientRects().length), "Lane headings");
		check(doc().querySelectorAll(".tl-year").length === 16 && doc().querySelectorAll(".tl-gap").length === 3, "Years and gaps");
		check(doc().querySelector(".tl-gap").title.includes("without a paper"), "Gap tooltip");
		check(!doc().querySelector(".tl-count"), "A count in lanes");
		check(shown(paper), "The selected paper is not in view on opening");
		await dev.shot("timeline-lanes", { scale: 1 });
		// Graph keeps its zoom controls.
		await dev.click(frame(), '.views [data-view="graph"]');
		check(doc().getElementById("zoom-in").getClientRects().length && !doc().querySelector(".timeline-panel"), "Graph lost its zoom");
		await dev.click(frame(), '.views [data-view="timeline"]');
		await arranged("lanes", "lanes again");
		return facts;
	});

	await dev.step("packed rows below the list", async () => {
		panel.layout.setLayout("below");
		await arranged("packed", "packed rows in the low pane");
		const facts = sound("below");
		check(panel.layout.effectiveLayout === "below" && facts.rows < laneRows(), "Packed rows although lanes fit");
		check(!doc().querySelector(".tl-lane") && !doc().querySelector(".band"), "Lane headings in packed rows");
		check(end() > 0, "The years should not fit this pane");
		// Every paper has a dot, in the colour of its group, somewhere along the track.
		const seen = new Set(), colours = new Set();
		for (let left = 0; left <= end() + 300; left += 300) {
			pane().scrollLeft = left;
			await dev.wait(80);
			sound("below at " + left);
			for (const node of doc().querySelectorAll(".node")) {
				seen.add(node.dataset.item);
				colours.add(node.style.getPropertyValue("--c"));
			}
		}
		check(seen.size === items.length && items.every(item => seen.has(String(item.id))), "Papers missing from packed rows: " + seen.size);
		check(colours.size === 7, "Group colours in packed rows: " + colours.size);
		pane().scrollLeft = 0;
		await dev.wait(120);
		await dev.shot("timeline-packed", { scale: 1 });
		return facts;
	});

	await dev.step("scrolling stays within the years", async () => {
		const element = pane(), last = end();
		check(last > 0 && element.scrollLeft === 0, "Nothing to scroll");
		wheel(120);
		check(element.scrollLeft === 120 && element.scrollTop === 0, "A vertical wheel should move through the years");
		key("End");
		check(element.scrollLeft === last, "End");
		key("PageDown");
		wheel(900);
		check(element.scrollLeft === last, "Scrolled past the last year");
		const final = [...doc().querySelectorAll(".tl-year")].at(-1).getBoundingClientRect();
		check(Math.abs(final.right - element.getBoundingClientRect().right) < 1, "Blank space after the last year");
		await dev.wait(120);
		sound("at the end");
		await dev.shot("timeline-end", { scale: 1 });
		key("PageUp");
		check(element.scrollLeft === Math.max(0, last - element.clientWidth), "Page Up is one pane");
		key("Home");
		key("PageUp");
		wheel(-900);
		check(element.scrollLeft === 0, "Scrolled before the first year");

		// The heading of a year stays at the left edge while a part of the year is in view.
		const plan = timeline().plan, span = plan.spans.find(candidate => candidate.x > 0 && candidate.width > 90);
		element.scrollLeft = span.x + span.width - 70;
		await dev.wait(120);
		const heading = [...doc().querySelectorAll(".tl-label")].find(candidate => candidate.textContent === span.label).getBoundingClientRect();
		const edge = element.getBoundingClientRect().left;
		check(heading.left >= edge - 1 && heading.right <= edge + 70 + 1 && heading.width > 20, "The heading of " + span.label + " left its year");

		// A new size keeps the year at the left edge, and both ends stay ends.
		element.scrollLeft = span.x + 20;
		const height = panel.layout.root.getBoundingClientRect().height;
		await resizePanel(520, height - 54);
		check(pane().clientWidth === 520 && timeline().size.width === 520, "The pane did not follow its panel");
		check(timeline().place().year === span.year, "Resizing lost " + span.label + " for " + timeline().place().year);
		sound("resized");
		key("End");
		await resizePanel(430, height - 81);
		check(pane().scrollLeft === end() && end() > 0, "Resizing at the end");
		sound("resized at the end");
		key("Home");
		await resizePanel(0);
		await arranged("packed", "restored pane");
		check(pane().scrollLeft === 0, "Resizing at the start");
		return { end: last, sticky: span.label };
	});

	await dev.step("selection from the list", async () => {
		const first = items.find(item => yearOf(item) === 1995), final = items.find(item => yearOf(item) === 2025);
		const middle = items.find(item => yearOf(item) === 2016);
		const app = page(), layouts = app.views.graph.layouts, sequence = app.lastSequence;
		(panel.tree.querySelector(".virtualized-table") || panel.tree).focus();
		const focus = win.document.activeElement, inner = doc().activeElement;
		check(!panel.entry.iframe.contains(focus) && focus !== panel.entry.iframe, "The list should hold the focus");
		await table.selectItem(final.id);
		await wait(() => app.selected.has(String(final.id)) && shown(final), "The last year after selecting it in the list");
		await dev.wait(500);
		check(pane().scrollLeft === end(), "The smallest movement to the last year ends at the end");
		await dev.shot("timeline-selected", { scale: 1 });
		const at = pane().scrollLeft;
		const near = items.find(item => item !== final && shown(item));
		await table.selectItem(near.id);
		await wait(() => app.selected.has(String(near.id)), "Selection of a paper in view");
		await dev.wait(500);
		check(pane().scrollLeft === at, "A paper in view moved the pane");

		// The selection passes two papers and rests on the third. Only that one is brought into view.
		const positions = [];
		const record = () => positions.push(pane().scrollLeft);
		pane().addEventListener("scroll", record);
		table.selectItem(first.id);
		table.selectItem(final.id);
		await table.selectItem(middle.id);
		await wait(() => app.selected.has(String(middle.id)) && shown(middle), "The paper the selection rests on");
		await dev.wait(500);
		pane().removeEventListener("scroll", record);
		const span = app.byID.get(String(middle.id))._span;
		check(pane().scrollLeft === span.x, "The column of the selected paper starts at the left edge");
		check(positions.length && positions.every(left => left >= span.x && left <= at), "The pane visited a paper the selection only passed");
		check(win.document.activeElement === focus && doc().activeElement === inner, "Following the list moved the focus");
		check(app.views.graph.layouts === layouts && app.lastSequence === sequence, "Selecting in the list arranged the Timeline again");

		// A click in the Timeline selects the row in Zotero's list.
		const node = nodeOf(near) || nodeOf(middle), id = Number(node.dataset.item);
		for (const type of ["pointerdown", "pointerup"]) {
			node.dispatchEvent(new (frame().win.PointerEvent)(type, { bubbles: true, button: 0, pointerId: 7 }));
		}
		await wait(() => table.getSelectedItems()[0]?.id === id, "Zotero's list did not follow the Timeline");

		// The lines of a paper with references and citing papers. Every arrow ends on a straight
		// piece along the row, with its tip clear of the dot or of the ring of the selected paper.
		await table.selectItem(paper.id);
		await wait(() => app.selected.has(String(paper.id)) && doc().querySelector("path.link.in") && doc().querySelector("path.link.out"), "lines of the selected paper");
		await dev.wait(400);
		check(doc().getElementById("arrow-row")?.getAttribute("markerWidth") === "8", "No arrowhead for the rows");
		const arrows = [...doc().querySelectorAll("path.link.in, path.link.out")];
		const selected = app.byID.get(String(paper.id));
		for (const path of arrows) {
			const length = path.getTotalLength(), tip = path.getPointAtLength(length), back = path.getPointAtLength(length - 11);
			const arriving = path.classList.contains("in");
			const target = app.nodes.find(node => Math.abs(node.y - tip.y) < 0.01 && node.x > tip.x && node.x - tip.x < 40);
			check(path.getAttribute("marker-end") === "url(#arrow-row)" && target, "An arrow without its head or its paper");
			check(Math.abs(back.y - tip.y) < 0.01 && Math.abs(tip.x - back.x - 11) < 0.01, "An arrow turns less than 11 px before its end");
			check(arriving === (target === selected), "An arriving line ends at another paper than the selected one");
			// The head reaches 2.4 beyond the end of the line.
			const edge = target.x - target._r - (arriving ? 5.5 : 0);
			check(edge - tip.x - 2.4 >= 2, "An arrowhead touches " + target.label + ": " + (edge - tip.x - 2.4).toFixed(1));
		}
		check(arrows.some(path => path.classList.contains("in")) && arrows.some(path => path.classList.contains("out")), "Lines in one colour only");
		await dev.shot("timeline-lines", { scale: 2 });
		return { reveals: positions.length, arrows: arrows.length };
	});

	await dev.step("counts in a small pane", async () => {
		// 320 pixels wide and low enough for two rows: the two years with five papers cannot fit.
		await sizePane(320, 2);
		await wait(() => timeline().plan.rows === 2 && doc().querySelector(".tl-count"), "counts");
		const facts = sound("small"), plan = timeline().plan, app = page();
		const chips = [...doc().querySelectorAll(".tl-count")];
		const counted = plan.spans.filter(span => span.collapsed);
		check(pane().clientWidth === 320 && plan.mode === "packed", "A pane of 320 pixels");
		check(chips.length === counted.length && counted.every(span => span.papers.length === 5), "Only the years with five papers are counts");
		check(chips.every(chip => chip.querySelector("b").textContent === "5" && /: 5 papers/.test(chip.title)), "The count of a year");
		check(plan.spans.every(span => span.collapsed || Math.ceil(span.papers.length / 2) * span.columnWidth <= 320), "A year wider than the pane kept its papers");
		const places = plan.columns.reduce((sum, column) => sum + column.papers.length, 0);
		check(places + counted.length * 5 === items.length, "A paper is in no column and no count");
		pane().scrollLeft = counted[0].x - 130;
		await dev.wait(200);
		sound("small, at a count");
		await dev.shot("timeline-counts", { scale: 1 });

		// Keyboard: the arrow keys reach a count, it opens its list, and the list selects papers.
		table.selection.clearSelection();
		await wait(() => !app.selected.size, "cleared selection");
		await dev.wait(180);
		check(timeline().plan.rows === 2 && chips.every(chip => chip.isConnected),
			"Showing the PDF command changed the Timeline height or replaced its year buttons");
		key("Home");
		doc().querySelector("svg.graph").focus();
		for (let presses = 0; presses < 40 && !doc().activeElement.classList.contains("tl-count"); presses++) {
			key("ArrowRight", doc().activeElement);
			await dev.wait(60);
		}
		const chip = doc().activeElement;
		check(chip.classList.contains("tl-count") && app.selected.size === 1, "The arrow keys did not reach a count");
		await wait(() => chip.getBoundingClientRect().left >= pane().getBoundingClientRect().left - 1, "The focused count in view");
		chip.click();
		const list = await wait(() => doc().querySelector(".tl-list"), "The list of a counted year");
		check(list.getAttribute("role") === "listbox" && doc().activeElement === list && chip.getAttribute("aria-expanded") === "true", "The list takes the keyboard");
		const stage = doc().getElementById("stage").getBoundingClientRect(), box = list.getBoundingClientRect();
		check(box.left >= stage.left && box.right <= stage.right && box.top >= stage.top && box.bottom <= stage.bottom, "The list leaves the pane");
		key("ArrowDown", list);
		const year = Number(chip.title.slice(0, 4));
		const picked = await wait(() => {
			const row = table.getSelectedItems()[0];
			return row && yearOf(row) === year && app.selected.has(String(row.id)) && row;
		}, "The first row of the list selected in Zotero");
		await dev.wait(400);
		const within = doc().activeElement, outside = win.document.activeElement;
		check(doc().querySelector(".tl-list") === list && within === list, "Selecting a row closed the list or moved the focus: list open "
			+ (doc().querySelector(".tl-list") === list) + ", focus in the page on <" + within?.localName + " class=" + within?.getAttribute?.("class")
			+ ">, in the window on <" + outside?.localName + " id=" + outside?.id + ">");
		check(list.querySelector('[aria-selected="true"]')?.dataset.item === String(picked.id), "The selected row in the list");
		check(chip.classList.contains("selected") && / 1 selected/.test(chip.getAttribute("aria-label")), "The count does not show the selection");
		await dev.shot("timeline-count-list", { scale: 1 });
		key("ArrowDown", list);
		key("ArrowDown", list);
		await wait(() => table.getSelectedItems()[0] && table.getSelectedItems()[0].id !== picked.id, "Arrow keys in the list");
		const reached = new Set([...list.querySelectorAll(".tl-option")].map(row => row.dataset.item));
		check(reached.size === 5, "Rows of the list: " + reached.size);
		key("Escape", list);
		// The focus can return a moment after the list has gone, and to a count that was drawn anew.
		const onCount = () => {
			const active = doc().activeElement;
			return !doc().querySelector(".tl-list") && active?.classList?.contains("tl-count") && active.title === chip.title
				&& active.getAttribute("aria-expanded") === "false";
		};
		await wait(onCount, "Escape returns to the count").catch(() => {
			const active = doc().activeElement;
			throw Error("Escape does not return to the count: list open " + !!doc().querySelector(".tl-list") + ", focus on <" + active?.localName
				+ " class=" + active?.getAttribute?.("class") + ">, count connected " + chip.isConnected + ", page focused " + doc().hasFocus());
		});

		// Pointer: a click opens the other count, and a click on a row selects it.
		const other = chips.find(candidate => candidate !== chip);
		other.click();
		const rows = [...(await wait(() => doc().querySelector(".tl-list"), "second list")).querySelectorAll(".tl-option")];
		rows[3].click();
		await wait(() => String(table.getSelectedItems()[0]?.id) === rows[3].dataset.item, "A clicked row selected in Zotero");
		check(other.classList.contains("selected") && !chip.classList.contains("selected"), "The other count holds the selection now");
		wheel(-60);
		await wait(() => !doc().querySelector(".tl-list"), "Scrolling closes the list");

		// A year of two columns keeps its heading while its first column has left the pane.
		const wide = plan.spans.find(span => span.columns > 1);
		pane().scrollLeft = wide.x + wide.columnWidth + 10;
		await dev.wait(150);
		const heading = [...doc().querySelectorAll(".tl-label")].find(label => label.textContent === wide.label).getBoundingClientRect();
		check(Math.abs(heading.left - pane().getBoundingClientRect().left) <= 1, "The heading of " + wide.label + " did not stay");
		await dev.shot("timeline-sticky", { scale: 1 });

		// A row of the list selected in Zotero: its count comes into view and shows it.
		const hidden = items.find(item => yearOf(item) === year && item.id !== picked.id);
		key("End");
		pane().scrollLeft = year === 2023 ? 0 : end();
		await table.selectItem(hidden.id);
		await wait(() => chip.classList.contains("selected") && chip.getBoundingClientRect().left >= pane().getBoundingClientRect().left - 1
			&& chip.getBoundingClientRect().right <= pane().getBoundingClientRect().right + 1, "The count of a paper selected in the list");
		await resizePanel(0);
		await arranged("packed", "restored pane");
		// A list read from the page stays the page's. The report takes plain text.
		return { ...facts, counts: Array.from(counted, span => String(span.label)).join(" ") };
	});

	await dev.step("empty, one paper and no year", async () => {
		await table.setFilter("search", "Unmatched search 98765432");
		await wait(() => page()?.nodes.length === 0 && timeline()?.plan?.mode === "empty", "empty result");
		const notice = doc().querySelector(".notice");
		check(!notice.hidden && /No papers match/.test(notice.textContent), "Empty message");
		check(!doc().querySelector(".tl-year") && pane().scrollWidth === pane().clientWidth && pane().scrollHeight <= pane().clientHeight, "An empty Timeline scrolls");
		await dev.shot("timeline-empty", { scale: 1 });

		await table.setFilter("search", "GECToR");
		await wait(() => page()?.nodes.length === 1 && timeline()?.plan?.spans.length === 1, "one paper");
		await dev.wait(300);
		const facts = sound("one paper"), body = nodeOf(paper).querySelector(".body").getBoundingClientRect();
		check(pane().scrollWidth === pane().clientWidth, "One paper leaves something to scroll");
		check(Math.round(doc().querySelector(".tl-year").getBoundingClientRect().width) === pane().clientWidth, "The year does not use the width");
		check(body.width <= 2 * timeline().dot + 2 && body.width >= 6, "The dot of a single paper was stretched: " + body.width);
		await dev.shot("timeline-single", { scale: 1 });
		await table.setFilter("search", "");
		await wait(() => page()?.nodes.length === items.length, "all papers again");

		// A paper without a year joins a last group of columns.
		const undated = new Zotero.Item("journalArticle");
		undated.libraryID = collection.libraryID;
		undated.setField("title", "An undated manuscript");
		undated.setCreators([{ lastName: "Anonymous", firstName: "", creatorType: "author" }]);
		undated.setCollections([collection.id]);
		await undated.saveTx();
		await wait(() => page()?.nodes.length === items.length + 1 && timeline()?.plan?.spans.at(-1).label === "No year", "paper without a year");
		key("End");
		await wait(() => shown(undated), "The paper without a year at the end");
		check([...doc().querySelectorAll(".tl-label")].at(-1).textContent === "No year", "Heading of the papers without a year");
		sound("no year");
		await dev.shot("timeline-no-year", { scale: 1 });
		await undated.eraseTx();
		await wait(() => page()?.nodes.length === items.length, "sample papers only");
		return facts;
	});

	await dev.step("the tab keeps its camera", async () => {
		panel.layout.root.querySelector(".cg-library-open").click();
		const full = await wait(() => {
			const tab = dev.tab(), app = tab?.page?.CitationGraphPage?.app;
			return tab && win.Zotero_Tabs.selectedID === tab.id && app?.state?.view === "timeline" && app.view?.viewport && tab;
		}, "Timeline in a tab");
		const app = full.page.CitationGraphPage.app;
		check(!app.view.panel && !full.doc.querySelector(".timeline-panel") && full.doc.querySelector("svg.graph.timeline"), "The tab shows the panel");
		check(full.doc.getElementById("zoom-in").getClientRects().length, "The tab lost its zoom");
		check(full.doc.querySelectorAll(".lane").length === 7, "Lanes in the tab: " + full.doc.querySelectorAll(".lane").length);
		check(full.doc.querySelectorAll(".node").length === items.length, "The tab draws every paper");
		// Zoom to Fit shows every lane while the labels stay legible at that size.
		// A Timeline that is much longer than the tab starts at the top at full size.
		const svg = full.doc.querySelector("svg.graph");
		full.doc.getElementById("zoom-fit").click();
		await dev.wait(600);
		const stage = svg.getBoundingClientRect(), box = app.view.bounds(), fitted = app.view.viewport.t.k;
		const whole = (stage.height - 8) / (box.y1 - box.y0);
		const lanes = [...full.doc.querySelectorAll(".lane")].map(lane => lane.getBoundingClientRect());
		if (whole >= 0.7) {
			check(fitted <= Math.min(1, whole) + 1e-6 && lanes.every(lane => lane.top >= stage.top - 1 && lane.bottom <= stage.bottom + 1),
				"Zoom to Fit cut a lane at " + fitted.toFixed(2) + ", although all fit at " + whole.toFixed(2));
		}
		else check(fitted >= 0.7, "Zoom to Fit made the Timeline illegible: " + fitted.toFixed(2));
		// Pan and zoom the tab, and let it save.
		svg.dispatchEvent(new full.win.WheelEvent("wheel", { deltaX: 80, deltaY: 30, bubbles: true, cancelable: true }));
		svg.dispatchEvent(new full.win.WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX: 300, clientY: 200, bubbles: true, cancelable: true }));
		await dev.wait(1300);
		const saved = JSON.stringify(app.state.timeline.transform);
		check(/^\[-?\d+,-?\d+,[\d.]+\]$/.test(saved) && app.view.viewport.t.k !== fitted, "The tab did not save its camera: " + saved);
		await dev.shot("timeline-tab", { scale: 1 });

		// Back in the library the pane scrolls, changes size and view. None of it reaches the camera.
		win.Zotero_Tabs.select(library);
		// The suspended pane can paint its old Timeline before the new editor
		// has read the tab's save and replaced the frame. Wait for that handoff.
		const paneHasCamera = () => {
			const current = page();
			return !panel.entry.suspended && current?.view?.panel?.plan && current.state.view === "timeline"
				&& JSON.stringify(current.state.timeline.transform) === saved;
		};
		await wait(paneHasCamera, "the pane to load the tab's camera " + saved);
		key("End");
		await resizePanel(480, 260);
		await dev.click(frame(), '.views [data-view="graph"]');
		await dev.click(frame(), '.views [data-view="timeline"]');
		await resizePanel(0);
		await dev.wait(900);
		check(JSON.stringify(page().state.timeline.transform) === saved, "The pane changed the tab's camera");
		panel.layout.root.querySelector(".cg-library-open").click();
		await wait(() => {
			const current = full.page?.CitationGraphPage?.app;
			return win.Zotero_Tabs.selectedID === full.id && plugin._tabs.get(full.id)?.suspended === false
				&& current?.view?.viewport && JSON.stringify(current.state.timeline.transform) === saved;
		}, "Timeline tab to restore its camera " + saved);
		win.Zotero_Tabs.close(full.id);
		win.Zotero_Tabs.select(library);
		await wait(() => timeline()?.plan, "pane after closing the tab");
		return { camera: saved, fitted: Number(fitted.toFixed(3)) };
	});

	await dev.step("3,000 papers", async () => {
		const large = await dev.seedSynthetic({ n: 3000, seed: 137 });
		await dev.selectCollection(large.collection);
		const app = await dev.until(() => page()?.nodes.length === 3000 && timeline()?.plan && page(), 60000, "large Timeline")
			.catch(() => { throw Error("No Timeline of 3,000 papers: " + (page()?.nodes.length ?? "no") + " papers in " + (page()?.state?.view ?? "no view") + ", " + panel.entry?.resultIDs?.size + " listed"); });
		await dev.wait(800);
		const clock = () => frame().win.performance.now();
		const facts = sound("3,000 below");
		const counts = doc().querySelectorAll(".tl-count").length;

		// A tall pane packs every year. Forget the measured labels, so that this is a first layout.
		panel.layout.setLayout("beside");
		await wait(() => timeline().plan.rows > 20, "tall pane");
		await dev.wait(400);
		const times = [];
		for (let run = 0; run < 5; run++) {
			for (const node of app.nodes) node._labelFont = null;
			const start = clock();
			app.view.setData(dev.into(frame(), { first: true }));
			doc().documentElement.getBoundingClientRect();
			times.push(Math.round((clock() - start) * 10) / 10);
		}
		const tall = sound("3,000 beside"), nodes = doc().querySelectorAll(".node").length;
		check(Math.min(...times) < 300, "First layout of 3,000 papers: " + times.join(", ") + " ms");
		check(nodes > 0 && nodes < 1500 && nodes === app.nodes.filter(node => node._g).length, "Papers drawn in a large Timeline: " + nodes);
		await dev.shot("timeline-3000", { scale: 1 });

		// Scroll from the first year to the last. Time the work of each step, then whole frames.
		const layouts = app.views.graph.layouts, sequence = app.lastSequence;
		const work = [], frames = [];
		const step = Math.round(pane().clientWidth / 3);
		for (let left = 0; left < end(); left += step) {
			const start = clock();
			pane().scrollLeft = left;
			timeline().drawWindow();
			doc().documentElement.getBoundingClientRect();
			work.push(clock() - start);
		}
		pane().scrollLeft = 0;
		await dev.wait(300);
		let last = clock();
		// At most 150 frames, in case a covered window draws only now and then.
		const stride = Math.max(60, Math.ceil(end() / 150));
		for (let left = 0; left < end(); left += stride) {
			pane().scrollLeft = left;
			await new Promise(resolve => frame().win.requestAnimationFrame(() => resolve()));
			frames.push(clock() - last);
			last = clock();
		}
		const slowest = list => Math.round(Math.max(...list) * 10) / 10;
		const sorted = frames.slice().sort((a, b) => a - b);
		check(slowest(work) < 50, "A scroll step of " + slowest(work) + " ms");
		check(pane().scrollLeft <= end() && pane().scrollTop === 0, "Scrolling a large Timeline");
		const ids = [1, 1500, 2999].map(index => large.items[index].id);
		for (const id of ids) {
			await table.selectItem(id);
			await dev.until(() => app.selected.has(String(id)), 6000, "selection in a large list");
		}
		// The pane follows once the selection has rested. A large list can take a moment longer.
		await dev.until(() => nodeOf(large.items[2999]) && shown(large.items[2999]), 6000, "the last selected paper of 3,000 in view")
			.catch(() => { throw Error("The last selected paper of 3,000 is not in view: selected " + [...app.selected].join() + ", scroll " + pane().scrollLeft + " of " + end() + ", node " + !!nodeOf(large.items[2999])); });
		check(app.views.graph.layouts === layouts && app.lastSequence === sequence, "Scrolling or selecting arranged 3,000 papers again");
		await dev.shot("timeline-3000-selected", { scale: 1 });
		panel.layout.setLayout("below");
		await wait(() => timeline().plan.rows < 20 && doc().querySelector(".tl-count"), "low pane with counted years");
		pane().scrollLeft = timeline().plan.spans.find(span => span.collapsed).x - 150;
		await dev.wait(400);
		sound("3,000 at a count");
		await dev.shot("timeline-3000-counts", { scale: 1 });
		panel.close();
		return {
			layoutMS: times, drawn: nodes, counts, below: facts, beside: tall,
			scrollStepMS: slowest(work), frames: frames.length, frameMedianMS: Math.round(sorted[sorted.length >> 1] * 10) / 10, frameMaxMS: slowest(frames)
		};
	});
}
