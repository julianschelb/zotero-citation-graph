/* A student follows a reference, a reviewer checks the evidence and someone
 * working in half a screen repeats the search by keyboard. All three use the
 * same collection so that later steps have to preserve earlier choices. */
/* global Zotero */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

// Measure the painted SVG after transitions. Hidden labels keep their SVG
// geometry, and the previous selection ring can outlast the selected class.
function painted(element) {
	const style = element.ownerDocument.defaultView.getComputedStyle(element);
	return style.visibility === "visible" && Number(style.opacity) > 0 && element.getBoundingClientRect().width > 0;
}

function clippedText(graph, bounds) {
	const clipped = [];
	for (const text of graph.querySelectorAll(".lab text, .guides text")) {
		if (!painted(text.parentElement) || !painted(text)) continue;
		const box = text.getBoundingClientRect();
		const overflow = Math.max(bounds.left - box.left, box.right - bounds.right, bounds.top - box.top, box.bottom - bounds.bottom);
		if (overflow > 1) clipped.push({ text: text.textContent, overflow: Math.round(overflow) });
	}
	return clipped;
}

// A narrow graph can avoid label collisions by showing fewer captions,
// yet still draw several papers on top of each other. Check the dots too.
function crowdedDots(graph, bounds) {
	const dots = [], overlaps = [];
	for (const circle of graph.querySelectorAll(".node circle.body")) {
		const box = circle.getBoundingClientRect();
		if (!box.width || box.right < bounds.left || box.left > bounds.right || box.bottom < bounds.top || box.top > bounds.bottom) continue;
		const id = circle.parentElement.dataset.item;
		const radius = box.width / 2, x = box.left + radius, y = box.top + radius;
		for (const other of dots) {
			const overlap = radius + other.radius - Math.hypot(x - other.x, y - other.y);
			if (overlap > 1) overlaps.push({ id, other: other.id, overlap: Math.round(overlap) });
		}
		dots.push({ id, x, y, radius });
	}
	return overlaps;
}

// Keep three real references from the fixture and two outside the collection.
// The titles of the latter come from the offline cache, including on Show All.
async function readingSample(dev) {
	const { plugin } = dev;
	const sample = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const source = sample.items[7], reference = sample.items[9];
	const resolver = plugin.resolver();
	const cache = await resolver.load();
	const record = resolver.entry(source).openalex;
	const local = new Set(sample.items.map(item => resolver.entry(item)?.openalex?.id));
	record.referenced_works = record.referenced_works.filter(id => local.has(id));
	const outside = [
		{ title: "Translation and its readers", year: 2005, authors: ["Anna Boyd"], itemType: "book" },
		{ title: "A corpus of edits", year: 2023, authors: ["Eli Park"], itemType: "journalArticle" }
	];
	for (const [index, work] of outside.entries()) {
		const id = "https://openalex.org/W990081" + index;
		record.referenced_works.push(id);
		(cache.works ||= {})[id] = work;
	}
	resolver.invalidateIndexes();
	await resolver.save();
	return { ...sample, source, reference, outside };
}

// Choose by label in the actual native menu. A popup may open and disappear
// between polls when Zotero gives the keyboard back to the item pane.
async function choose(dev, open, selector) {
	let chosen;
	const pick = event => {
		const popup = event.target;
		const item = popup.querySelector(selector);
		if (!item || chosen) return;
		chosen = popup;
		item.dispatchEvent(new dev.win.Event("command"));
		popup.hidePopup();
	};
	dev.win.addEventListener("popupshown", pick, true);
	try {
		open();
		await dev.until(() => chosen && !chosen.isConnected, 5000, "menu choice " + selector);
	}
	finally {
		dev.win.removeEventListener("popupshown", pick, true);
	}
}

class ReadingSession {
	constructor(dev, sample) {
		Object.assign(this, { dev, win: dev.win, plugin: dev.plugin, ...sample });
		this.view = this.win.ZoteroPane.libraryView || this.win.ZoteroPane;
		this.panel = this.plugin._libraryPanes.get(this.view);
	}

	wait(label, condition) {
		return this.dev.until(condition, 10000, label);
	}

	find(selector) {
		return this.tab.doc.querySelector(selector);
	}

	click(selector) {
		const control = this.find(selector);
		check(control && !control.disabled, "No available control " + selector);
		control.scrollIntoView({ block: "nearest" });
		control.click();
	}

	choose(button, label) {
		return choose(this.dev, () => button.click(), 'menuitem[label="' + label + '"]');
	}

	key(key, options = {}) {
		const target = this.tab.doc.activeElement;
		target.dispatchEvent(new this.tab.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
	}

	async selected(item) {
		await this.wait(item.getField("title"), () => this.app.selected.size === 1 && this.app.selected.has(String(item.id))
			&& this.entry.selected.join() === String(item.id) && this.entry.details.item?.id === item.id);
	}

	async inspectGraph(goal, item = null) {
		const labels = await this.dev.inspectLabels(this.tab.iframe);
		const graph = this.find("#stage svg.graph");
		const bounds = graph.getBoundingClientRect();
		const expected = item ? String(item.id) : "";
		const rings = [...graph.querySelectorAll(".node circle.sel")].filter(painted);
		const ringIDs = rings.map(ring => ring.parentElement.dataset.item);
		const rows = [...this.tab.doc.querySelectorAll('#papers .paper[aria-selected="true"]')].map(row => row.dataset.item);
		const zoom = Math.round(this.app.view.viewport.t.k * 100);
		const clipped = clippedText(graph, bounds);
		const crowded = crowdedDots(graph, bounds);
		const results = this.dev.report.readingGraphs ||= {};
		results[goal] = { labels, zoom, width: bounds.width, height: bounds.height, expected, ringIDs, rows, clipped, crowded };

		const issues = [];
		if (!labels.visible || labels.dots !== this.items.length) issues.push("Incomplete graph " + JSON.stringify(labels));
		if (ringIDs.join() !== expected || rows.join() !== expected || [...this.app.selected].join() !== expected) {
			issues.push("Expected paper " + (expected || "none") + ", rings " + ringIDs + ", rows " + rows + ", model " + [...this.app.selected]);
		}
		for (const ring of rings) {
			const box = ring.getBoundingClientRect();
			if (box.left < bounds.left || box.right > bounds.right || box.top < bounds.top || box.bottom > bounds.bottom) {
				issues.push("Selection ring outside the drawing for " + ring.parentElement.dataset.item);
			}
			if (!painted(ring.parentElement.querySelector(".lab"))) issues.push("Missing caption on selected paper " + ring.parentElement.dataset.item);
		}
		if (clipped.length) issues.push("Clipped titles " + JSON.stringify(clipped));
		if (labels.collisions.length) issues.push("Label collisions " + JSON.stringify(labels.collisions.slice(0, 3)));
		if (crowded.length) issues.push(crowded.length + " overlapping paper pairs " + JSON.stringify(crowded.slice(0, 3)));
		check(!issues.length, goal + " at " + zoom + "% in " + bounds.width + " × " + bounds.height + " px: " + issues.join(", "));
	}

	async paper(item) {
		this.click('#papers [data-item="' + item.id + '"]');
		await this.selected(item);
	}

	section() {
		return this.entry.details.querySelector(".citation-graph-section");
	}

	localRow(paper) {
		return this.section()?.querySelector('.row[data-item="' + paper.id + '"] .box');
	}

	// Scroll by clicking the section icon at its screen position. A disabled
	// icon or another element covering it cannot be detected by .click().
	async revealSection(id) {
		const icon = await this.wait(id + " sidebar icon", () => [...this.entry.sidenav.querySelectorAll(".btn[data-pane]")]
			.find(button => button.dataset.pane === id && !button.hasAttribute("disabled")));
		const rect = icon.getBoundingClientRect();
		const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
		const { win } = this;
		check(win.document.elementFromPoint(x, y) === icon, "Cannot reach " + id + " in the sidebar");
		for (const type of ["mousedown", "mouseup"]) {
			if (win.synthesizeMouseEvent) {
				win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1, inputSource: win.MouseEvent.MOZ_SOURCE_MOUSE }, { isDOMEventSynthesized: true });
			}
			else win.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
		}
		await this.wait("section " + id, () => {
			const section = this.entry.details.getEnabledPane(id);
			const box = section.getBoundingClientRect();
			return box.height && Math.abs(box.top - section.parentElement.getBoundingClientRect().top) < 2;
		});
	}

	async open() {
		await this.dev.use("R01", "PhD student", "See the papers of a collection together, including its subcollections", async act => {
			await act("Choose the parent collection", async () => {
				await this.dev.selectCollection(this.collection);
				check(this.dev.selectedCollectionID() === this.collection.id, "The parent collection did not open");
			});
			await act("Open Citation Graph from Zotero’s toolbar", async () => {
				const bar = this.view.getElement?.("zotero-items-toolbar") || this.win.document.getElementById("zotero-items-toolbar");
				bar.querySelector(".citation-graph-tb").dispatchEvent(new this.win.Event("command"));
				await this.wait("all papers in the panel", () => this.panel.entry?.activeView && this.panel.entry.resultIDs.size === this.items.length);
			});
			await act("Expand the same collection in a tab", async () => {
				this.panel.layout.openButton.click();
				this.tab = await this.wait("the graph tab", () => {
					const tab = this.dev.tab();
					return tab?.page?.CitationGraphPage?.app?.nodes?.length === this.items.length && tab;
				});
				this.entry = this.plugin._tabs.get(this.tab.id);
				this.app = this.tab.page.CitationGraphPage.app;
				check(this.entry.scope.id === this.collection.id && this.app.links.citation.length > 0, "Missing papers or relationships");
				await this.inspectGraph("R01");
			});
		});
	}

	async followCitations() {
		const student = (id, goal, run) => this.dev.use(id, "PhD student", goal, run);
		await student("R02", "Decide what to read first using citations from this collection", async act => {
			await act("Read the first item under Most Cited Here", async () => {
				const first = this.find("#papers .paper");
				const most = Math.max(...this.app.nodes.map(paper => paper.local));
				check(most > 0 && this.app.state.sort === "cited" && Number(first.querySelector(".n").textContent) === most,
					"The leading item does not have the largest local count");
				const item = Zotero.Items.get(Number(first.dataset.item));
				await this.paper(item);
				check(first.title.includes(item.getField("title")), "The tooltip leaves out the full title");
			});
			await act("Compare with the ranking across all collections", async () => {
				await this.choose(this.find("#sort"), "Most Cited Overall");
				await this.wait("overall ranking", () => this.app.state.sort === "total");
				const first = this.find("#papers .paper");
				const greatest = Math.max(...this.app.nodes.map(paper => paper.cited));
				check(this.app.byID.get(first.dataset.item).cited === greatest && first.querySelector(".n").title.includes("overall"),
					"The new ranking still uses local citations");
			});
		});
		await student("R03", "Follow a reference from GECToR without leaving the graph", async act => {
			await act("Choose GECToR from Items", () => this.paper(this.source));
			await act("Read Encode, Tag, Realize from Citations", async () => {
				const row = await this.wait("reference in the sidebar", () => this.localRow(this.reference));
				row.scrollIntoView({ block: "nearest" });
				this.dev.mouse(row);
				await this.selected(this.reference);
				check(this.win.Zotero_Tabs.selectedID === this.tab.id, "Following a local reference changed tabs");
			});
		});
		await student("R04", "Return to the paper that cited this reference", async act => {
			await act("Go back to the source", async () => {
				this.click("#paper-back");
				await this.selected(this.source);
			});
			await act("Go forward to the reference", async () => {
				this.click("#paper-forward");
				await this.selected(this.reference);
			});
			await act("Find GECToR in Cited by", async () => {
				await choose(this.dev, () => this.click('[data-go="citedBy"]'), 'menuitem[label*="GECToR"]');
				await this.selected(this.source);
				await this.inspectGraph("R04", this.source);
			});
		});
	}

	async comparePapers() {
		const student = (id, goal, run) => this.dev.use(id, "PhD student", goal, run);
		await student("R05", "Check the cited paper while keeping the original PDF open", async act => {
			await act("Read GECToR beside the graph", async () => {
				this.click("#tb-reader");
				await this.wait("source PDF", () => this.entry.reader?.displayed === this.source.id);
			});
			await act("Keep this PDF", async () => {
				this.entry.reader.keep.click();
				check(this.entry.reader.kept, "The PDF is not kept");
			});
			if (this.app.el.sidebar.hidden) {
				await act("Show Items beside the narrower graph", async () => {
					this.click("#tb-sidebar");
					await this.wait("visible item list", () => this.find("#papers").getBoundingClientRect().width);
				});
			}
			await act("Select the cited paper and read its metadata", async () => {
				await this.paper(this.reference);
				check(this.entry.reader.displayed === this.source.id, "Changing the selection replaced a kept PDF");
				await this.inspectGraph("R05", this.reference);
			});
		});
		await student("R06", "Trace the reference through the rest of the collection", async act => {
			await act("Release the PDF and follow the selection", async () => {
				this.entry.reader.keep.click();
				await this.wait("reference PDF", () => this.entry.reader.displayed === this.reference.id);
			});
			await act("Make space by closing the PDF", async () => {
				this.entry.reader.closeButton.click();
				await this.wait("reader closed", () => !this.entry.reader);
				await this.selected(this.reference);
			});
			await act("Make the selected reference the focal paper in Citation Pathways", async () => {
				await this.choose(this.find("#tb-layout"), "Citation Pathways");
				await this.wait("pathways", () => this.app.state.graph.layout === "pathways");
				check(this.app.state.graph.anchor === this.reference.key, "Pathways changed the focal paper");
				await this.inspectGraph("R06", this.reference);
			});
		});
	}

	async verifySources() {
		const reviewer = (id, goal, run) => this.dev.use(id, "Systematic reviewer", goal, run);
		const outside = () => [...this.section().querySelectorAll(".row[data-work]")];
		const first = () => outside()[0]?.querySelector(".cg-title").textContent;
		await reviewer("R07", "Distinguish references on file from those outside this library", async act => {
			await act("Reopen the source paper", async () => {
				await this.paper(this.source);
				await this.wait("references", () => this.localRow(this.reference) && this.section().querySelector(".cg-more"));
				const counts = [...this.section().querySelectorAll(".cg-footer dd")].map(node => node.textContent);
				check(counts[0] === "5" && counts[2].includes("OpenAlex") && counts[3], "Missing provenance or incorrect total " + counts);
			});
			await act("Show the two references outside the library", async () => {
				await this.dev.shot("source-section", { element: this.entry.details, scale: 3 });
				this.section().querySelector(".cg-more").click();
				await this.wait("two external references", () => outside().length === this.outside.length);
				await this.dev.shot("outside-label", { scale: 3, element: this.entry.details });
				const label = this.section().querySelector(".cg-outside-label").textContent;
				check(/references/i.test(label), "Ambiguous heading after Cited by: " + label);
				for (const row of outside()) {
					check(row.querySelector(".cg-add") && row.querySelector(".icon-item-type").dataset.itemType,
						"An external reference has no type or import control");
				}
			});
		});
		await reviewer("R08", "Review recently published references first", async act => {
			await act("Sort the Citations section by newest first", async () => {
				await this.choose(this.section().querySelector(".cg-sort"), "Newest first");
				await this.wait("the 2023 paper first", () => first() === this.outside[1].title);
			});
			await act("Compare with the chronological order", async () => {
				await this.choose(this.section().querySelector(".cg-sort"), "Oldest first");
				await this.wait("the 2005 book first", () => first() === this.outside[0].title);
				await this.selected(this.source);
			});
		});
		await reviewer("R09", "Return to Citations while the PDF preview is still loading", async act => {
			await act("Jump to Attachments as soon as the icon is available", () => this.revealSection("attachments"));
			await act("Return immediately and keep Citations at the top after the preview loads", async () => {
				try {
					await this.waitForPreviewStart();
					await this.revealSection(this.plugin._paneID);
					const preview = this.entry.details.getEnabledPane("attachments");
					// Embedded elements can emit a resize before the PDF has finished.
					preview.dispatchEvent(new this.win.Event("resize"));
					check(this.entry.stopPreviewWatch, "An internal resize stopped tracking the requested section");
					await this.wait("Citations stays aligned after preview", () => {
						return this.previewReady() && Math.abs(this.citationsOffset()) < 2;
					});
				}
				finally {
					this.dev.report.previewReturn = {
						displacement: this.citationsOffset(),
						...this.previewState()
					};
					await this.dev.shot("rapid-return-citations", { scale: 3, element: this.entry.details });
				}
			});
			await act("Read the source PDF preview under Attachments", async () => {
				await this.revealSection("attachments");
				// Zotero 8–11 start the native preview after the section arrives.
				// A heading at the top does not mean the PDF is available yet.
				await this.wait("preview of the selected paper", () => this.previewReady());
			});
			await act("Jump back to Citations", async () => {
				await this.revealSection(this.plugin._paneID);
				await this.selected(this.source);
				check(this.localRow(this.reference), "The paper lost its references after changing sections");
			});
		});
	}

	// Zotero only starts rendering a visible section once scrolling settles.
	// An earlier return cancels this work and never exercises the resize.
	async waitForPreviewStart() {
		const section = this.entry.details.getEnabledPane("attachments");
		const deadline = Date.now() + 10000;
		while (section._renderStage !== "final") {
			check(Date.now() < deadline, "Attachments never started loading the preview");
			await new Promise(resolve => this.win.requestAnimationFrame(resolve));
		}
		this.dev.report.previewStart = this.previewState();
	}

	citationsOffset() {
		const section = this.entry.details.getEnabledPane(this.plugin._paneID);
		return section.getBoundingClientRect().top - section.parentElement.getBoundingClientRect().top;
	}

	previewState() {
		const section = this.entry.details.getEnabledPane("attachments");
		const preview = section.querySelector("attachment-preview");
		const status = preview?.dataset.previewStatus;
		const paper = preview?.item?.parentID;
		const height = preview?.getBoundingClientRect().height || 0;
		return { status, paper, height, rendered: status === "success" && paper === this.source.id && height > 0 };
	}

	previewReady() {
		return this.previewState().rendered;
	}

	async compareLinks() {
		await this.dev.use("R10", "Systematic reviewer", "Distinguish shared references from direct citations", async act => {
			await act("Show shared references", async () => {
				this.click('input[data-layer="coupling"]');
				await this.wait("shared links", () => this.app.state.layers.coupling && this.find("#stage path.coupling[d]"));
			});
			await act("Hide direct citations", async () => {
				this.click('input[data-layer="citation"]');
				// The legend always contains a sample of each line, even when hidden.
				await this.wait("only shared links", () => this.find("#stage path.coupling[d]") && !this.find("#stage path.citation"));
				await this.selected(this.source);
				const bar = this.find("#status-msg");
				await this.dev.shot("shared-only", { scale: 3, element: this.tab.iframe });
				check(bar.querySelectorAll("button[data-go]").length >= 2 && !bar.querySelector(".key"), "Unexpected citation key without citation lines");
			});
		});
	}

	// Choose Export in Zotero, then capture the data at the file picker boundary.
	// This leaves the user's save folder alone and checks the exact CSV contents.
	async exportRows(kind, label) {
		const host = this.tab.iframe._cgHost;
		const original = host.exportText;
		let csv;
		host.exportText = (file, text) => {
			if (file.endsWith("-" + kind + ".csv")) csv = text;
			return true;
		};
		try {
			await this.choose(this.find("#tb-export"), label);
			await this.wait(kind + " CSV", () => csv);
			return csv.trimEnd().split("\n").slice(1).map(line =>
				[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(match => match[1].replace(/""/g, '"')));
		}
		finally {
			host.exportText = original;
		}
	}

	async exportEvidence() {
		const reviewer = (id, goal, run) => this.dev.use(id, "Systematic reviewer", goal, run);
		await reviewer("R11", "Export every screened paper, including hidden collections", async act => {
			await act("Hide a collection outside the review topic", async () => {
				const group = this.app.byID.get(String(this.items[0].id)).g;
				const button = [...this.tab.doc.querySelectorAll("button[data-group]")].find(node => node.dataset.group === group);
				button.scrollIntoView({ block: "nearest" });
				button.click();
				await this.wait("smaller set", () => this.app.hidden.has(group) && this.app.matchCount < this.items.length);
			});
			await act("Save the complete item table", async () => {
				const rows = await this.exportRows("papers", "All Items, Including Hidden Groups (CSV)…");
				check(rows.length === this.items.length, "Wrong number of exported items");
				this.dev.report.exportedPapers = { count: rows.length, visible: this.app.matchCount, sample: rows[0] };
				const papers = new Map(rows.map(([key, title]) => [key, title]));
				for (const item of this.items) check(papers.get(item.key) === item.getField("title"), "Incorrect CSV row for " + item.key);
			});
		});
		await reviewer("R12", "Verify the direction of citations in the full link export", async act => {
			await act("Export every relation, including hidden links", async () => {
				const rows = await this.exportRows("links", "All Links, Including Hidden Layers and Groups (CSV)…");
				const citations = rows.filter(row => row[0] === "Citations");
				this.dev.report.exportedLinks = { count: rows.length, citations: citations.length, reference: this.reference.key,
					source: this.source.key, sample: citations.find(row => row[1] === this.reference.key && row[3] === this.source.key) };
				check(citations.length === this.app.links.citation.length, "A citation was dropped from the export");
				// The graph and CSV both point from the older reference to the paper citing it.
				check(citations.some(row => row[1] === this.reference.key && row[3] === this.source.key), "Missing or reversed citation");
			});
			await act("Restore the collection", async () => {
				this.click("button.group.off");
				await this.wait("all items", () => this.app.matchCount === this.items.length);
			});
			await act("Restore direct citations", async () => {
				this.click('input[data-layer="citation"]');
				await this.wait("citation arrows", () => this.find("#stage path.citation[marker-end][d]"));
			});
		});
	}

	async searchWithKeys() {
		const keyboard = (id, goal, run) => this.dev.use(id, "Keyboard and small-screen user", goal, run);
		await keyboard("R13", "Find an author while sharing the screen with a manuscript", async act => {
			await act("Narrow Zotero to half a screen", async () => {
				await this.dev.resize(820, 790);
				await this.wait("the item pane yields space", () => this.entry.pane.collapsed);
			});
			await act("Use Find to focus the item filter", async () => {
				this.key("f", { ctrlKey: true });
				check(this.tab.doc.activeElement === this.find("#search"), "Find did not focus the item filter");
			});
			await act("Type Neubig", async () => {
				await this.dev.type(this.tab, "#search", "Neubig");
				check(this.app.matchCount === 3 && this.find("#paper-count").textContent === "3 of 32", "Expected three author matches");
			});
		});
		await keyboard("R14", "Move through the matching items by keyboard", async act => {
			const focused = () => this.tab.doc.activeElement.dataset.item;
			let first;
			await act("Arrow down from the filter", async () => {
				this.key("ArrowDown");
				first = focused();
				check(first && this.app.selected.has(first), "Filter did not move focus with the selection");
			});
			await act("Read the next result", async () => {
				this.key("ArrowDown");
				check(focused() && focused() !== first && this.app.selected.has(focused()), "The second result has no focus");
			});
			await act("Return to the first result", async () => {
				this.key("Home");
				check(focused() === first && this.app.selected.has(first), "Home lost the filtered result");
			});
		});
		await keyboard("R15", "Recover from an empty search without losing the selected paper", async act => {
			const before = [...this.app.selected].join();
			await act("Try a phrase absent from every paper", async () => {
				this.key("f", { ctrlKey: true });
				await this.dev.type(this.tab, "#search", "absent-term-9182");
				check(!this.app.matchCount && this.find("#papers .hint").textContent.includes("absent-term-9182"), "The empty search has no explanation");
			});
			await act("Clear the search with Escape", async () => {
				this.key("Escape");
				check(this.app.matchCount === 32 && !this.app.query && [...this.app.selected].join() === before, "Escape cleared the paper or kept the filter");
				check(this.find("#stage").contains(this.tab.doc.activeElement), "Focus did not return to the drawing");
			});
		});
	}

	async navigateWithKeys() {
		const keyboard = (id, goal, run) => this.dev.use(id, "Keyboard and small-screen user", goal, run);
		const selected = [...this.app.selected].join();
		await keyboard("R16", "Compare the same paper in Timeline and Graph", async act => {
			for (const [key, name] of [["2", "timeline"], ["1", "graph"]]) {
				await act("Press " + key + " for " + name, async () => {
					this.key(key);
					await this.wait(name, () => this.app.state.view === name && this.app.view);
					check([...this.app.selected].join() === selected, "Switching views lost the selected paper");
				});
			}
		});
		await keyboard("R17", "Examine a dense group and fit the graph again", async act => {
			const camera = this.app.view.viewport;
			await act("Zoom in with the plus key", async () => {
				await this.wait("the camera at rest", () => camera._raf == null);
				const before = camera.t.k;
				this.key("+");
				await this.wait("larger graph", () => camera._raf == null && camera.t.k > before);
			});
			await act("Fit all papers with zero", async () => {
				const before = camera.t.k;
				this.key("0");
				await this.wait("graph at fit", () => camera._raf == null && camera.t.k < before);
				check([...this.app.selected].join() === selected, "Fitting lost the selected paper");
			});
		});
		await keyboard("R18", "Resize the embedded graph with the keyboard", async act => {
			await act("Return to the original library panel", async () => {
				this.win.Zotero_Tabs.close(this.tab.id);
				await this.wait("panel editing again", () => this.panel.entry?.activeView && !this.panel.entry.suspended
					&& this.plugin.editors.edits(this.panel.entry));
			});
			await act("Give the graph more room with the splitter", async () => {
				const layout = this.panel.layout;
				const divider = layout.listDivider;
				divider.focus();
				check(this.win.document.activeElement === divider, "The splitter cannot receive focus");
				const before = divider.track.size;
				const key = layout.effectiveLayout === "beside" ? "ArrowLeft" : "ArrowUp";
				divider.dispatchEvent(new this.win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));
				check(divider.track.size < before && layout.root.getBoundingClientRect().width, "The splitter did not make room for the panel");
				const labels = await this.dev.inspectLabels(this.panel.entry.iframe);
				check(labels.visible && !labels.collisions.length, "Overlapping labels after resizing " + JSON.stringify(labels));
			});
		});
	}
}

async function scenario(dev) {
	const resolver = dev.plugin.resolver();
	const original = resolver.getJSON;
	let requests = 0;
	resolver.getJSON = async () => { requests++; throw Error("Unexpected request in the offline library"); };
	try {
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.resize(1600, 960);
		const session = new ReadingSession(dev, await readingSample(dev));
		await session.open();
		await session.followCitations();
		await session.comparePapers();
		await session.verifySources();
		await session.compareLinks();
		await session.exportEvidence();
		await session.searchWithKeys();
		await session.navigateWithKeys();
		check(!requests, "Offline screening attempted " + requests + " lookups");
	}
	finally {
		resolver.getJSON = original;
		Zotero.Prefs.clear("recursiveCollections");
	}
}
