/* A fresh install, then a difficult first lookup. Intercept the request after both
 * catalogue clients have built their URLs, headers and bodies. No external lookup. */
/* global Zotero, Services, IOUtils, PathUtils, atob */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

// Measure Zotero's own colours after the theme arrives. Let the browser blend
// translucent focus rings and button backgrounds as it does in the panel.
function lookupContrast({ doc, win }, button) {
	const canvas = doc.createElement("canvas");
	canvas.width = canvas.height = 1;
	const pixel = canvas.getContext("2d");
	const luminance = (...layers) => {
		pixel.clearRect(0, 0, 1, 1);
		for (const colour of layers) {
			check(win.CSS.supports("color", colour), "Missing lookup colour: " + colour);
			pixel.fillStyle = colour;
			pixel.fillRect(0, 0, 1, 1);
		}
		const channels = pixel.getImageData(0, 0, 1, 1).data;
		check(channels[3] === 255, "Missing status bar background");
		const linear = value => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
		const [red, green, blue] = Array.from(channels, linear);
		return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
	};
	const layers = [];
	for (let element = button; element; element = element.parentElement) {
		layers.unshift(win.getComputedStyle(element).backgroundColor);
	}
	const background = luminance(...layers);
	const ratio = colour => {
		const ink = luminance(...layers, colour);
		return (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05);
	};
	const style = win.getComputedStyle(button);
	return { text: ratio(style.color), focus: ratio(style.boxShadow.match(/rgba?\([^)]+\)/)?.[0]) };
}

const works = [
	{ id: "https://openalex.org/W101", doi: "10.0000/101", title: "Language and memory", referenced_works: [] },
	{ id: "https://openalex.org/W102", doi: "10.0000/102", title: "Recall across languages", referenced_works: ["https://openalex.org/W101"] }
];

async function addPaper({ doi, title }) {
	const item = new Zotero.Item("journalArticle");
	item.libraryID = Zotero.Libraries.userLibraryID;
	item.setField("title", title);
	item.setField("DOI", doi);
	item.setField("abstractNote", "private-abstract");
	item.addTag("private-tag");
	await item.saveTx();
	return item;
}

function catalogue(dev) {
	const original = Zotero.HTTP.request;
	const state = { calls: [], mode: "idle", stopped: 0 };
	const response = (method, url, options) => {
		if (url.hostname === "api.openalex.org") return { results: url.searchParams.has("filter") ? works : [] };
		return method === "POST" ? JSON.parse(options.body).ids.map(() => null) : { data: [] };
	};
	Zotero.HTTP.request = async function (method, address, options) {
		if (!/^https?:\/\/api\.(openalex|semanticscholar)\.org\//i.test(String(address))) {
			return original.apply(this, arguments);
		}
		const url = new dev.win.URL(address);
		state.calls.push({ method, url, options });
		if (state.mode === "offline" || state.mode === "idle") throw Error("No connection");
		if (state.mode === "malformed") return { status: 200, response: { results: false } };
		if (typeof state.mode === "number") return { status: state.mode, getResponseHeader: () => "60" };
		if (state.mode === "before" && url.searchParams.has("search")) {
			await new Promise(resolve => { state.resume = resolve; });
		}
		if (state.mode === "silent" || state.mode === "slow" && url.searchParams.has("search")) {
			// A stalled channel might never settle, even after an abort.
			return new Promise(() => options.cancellerReceiver(() => { state.stopped++; }));
		}
		return { status: 200, response: response(method, url, options) };
	};
	state.restore = () => { Zotero.HTTP.request = original; };
	return state;
}

function checkTransmission(calls) {
	const titles = [], dois = [], posted = [];
	for (const { method, url, options } of calls) {
		check(options.anon && !options.logBodyLength && !options.followRedirects, "Unexpected request policy");
		const sent = JSON.stringify([url.href, options.headers, options.body]);
		check(!/private-|api_key|x-api-key|mailto/i.test(sent), "Extra metadata or credentials in an anonymous lookup");
		if (url.searchParams.has("search")) titles.push(url.searchParams.get("search"));
		if (url.searchParams.has("filter")) dois.push(...url.searchParams.get("filter").slice(4).split("|"));
		if (method === "POST") posted.push(...JSON.parse(options.body).ids);
	}
	for (const { doi, title } of works) {
		check(titles.includes(title) && dois.includes(doi) && posted.includes("DOI:" + doi), "Missing DOI or title in the lookup");
	}
	return { titles, dois, posted, calls: calls.length };
}

function progressWindows() {
	return [...Services.wm.getEnumerator(null)].filter(other => !other.closed && other.location?.href?.includes("progressWindow"));
}

async function captureProgress(dev, popup) {
	const canvas = dev.win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
	canvas.width = popup.innerWidth * 3;
	canvas.height = popup.innerHeight * 3;
	const bitmap = await popup.browsingContext.currentWindowGlobal.drawSnapshot(null, 3, "rgb(128,128,128)");
	canvas.getContext("2d").drawImage(bitmap, 0, 0);
	const bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
	await IOUtils.write(PathUtils.join(dev.out, "first-progress.png"), Uint8Array.from(bytes, ch => ch.charCodeAt(0)));
	const size = [popup.innerWidth, popup.innerHeight];
	dev.report.firstSteps.progress = size;
	check(size[0] === 300 && size[1] > 0 && size[1] <= 120, "Progress window measured " + size.join(" × "));
}

// Registering a column starts a native refresh without awaiting it. Zotero
// restores the old selection at the end of that refresh. Observe both sides
// of the tree's listener for both removal and registration. The second
// refresh can start after the first has finished on Zotero 10.
async function restartAndWaitForRows(dev, observations) {
	const rows = observations.columnRefresh = { started: 0, finished: 0 };
	const observe = (key, priority) => Zotero.Notifier.registerObserver({
		notify(action) {
			if (action === "refresh") rows[key]++;
		}
	}, ["itemtree"], "graphColumnRefresh", priority);
	const before = observe("started", 1);
	const after = observe("finished", 200);
	try {
		await dev.restartPlugin();
		dev.report.restarted = true;
		await dev.until(() => rows.finished >= 2 && rows.started === rows.finished, 3000, "column removal and registration");
	}
	finally {
		Zotero.Notifier.unregisterObserver(after);
		Zotero.Notifier.unregisterObserver(before);
	}
}

async function scenario(dev) {
	const { win, plugin } = dev;
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const toolbar = view.getElement ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
	const graphButton = () => toolbar.querySelector(".citation-graph-tb");
	const toggle = () => graphButton().dispatchEvent(new win.Event("command"));
	const pane = () => Zotero.CitationGraph._libraryPanes.get(view);
	const panel = () => pane()?.entry;
	const frame = () => panel() && dev.frame(panel().iframe);
	const page = () => frame()?.page?.CitationGraphPage?.app;
	const find = selector => frame()?.doc?.querySelector(selector);
	const note = () => find("#status-note");
	const line = () => note()?.hidden ? "" : find(".note-text")?.textContent;
	const lookup = () => find("#status-lookup");
	const active = count => page()?.view && panel().activeView && page().nodes.length === count;
	const ready = count => dev.until(() => active(count), 15000, count + " papers in the panel");
	const use = (id, goal, run) => dev.use(id, "New installer", goal, run);
	const shot = async name => {
		await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
		await dev.shot("first-" + name, { scale: 3, element: panel().iframe });
	};
	const start = mode => {
		check(lookup()?.getBoundingClientRect().width > 0, "Look Up is not visible");
		service.mode = mode;
		lookup().click();
	};
	const finish = (tone, text) => dev.until(() => note()?.dataset.tone === tone && line()?.includes(text)
		&& !find("#tb-lookup").disabled && find(".note-meter").hidden, 8000, text);
	const resolver = plugin.resolver();
	const original = { sleep: resolver.sleep, REQUEST_TIMEOUT: resolver.REQUEST_TIMEOUT };
	const service = catalogue(dev);
	const observations = dev.report.firstSteps = {};
	const started = Date.now();
	const items = [];
	let pending;
	try {
		await dev.resize(1500, 900);
		// Skip catalogue pacing only. UI timeouts, the request deadline and storage stay live.
		resolver.sleep = ms => ms > 0 ? Promise.resolve() : original.sleep.call(resolver, ms);
		await use("N01", "Find Citation Graph in a new, empty library", async act => {
			await act("Find the two buttons in the library toolbar", async () => {
				check(!(await Zotero.Items.getAll(Zotero.Libraries.userLibraryID)).length, "The new library was not empty");
				const pdf = toolbar.querySelector(".citation-graph-tb-pdf");
				observations.buttons = [graphButton(), pdf].map(button => button?.getAttribute("aria-label") || button?.getAttribute("tooltiptext"));
				check(observations.buttons.every(Boolean), "Unlabelled library button");
				await dev.shot("first-buttons", { element: toolbar, scale: 3 });
			});
			await act("Open the graph before adding any papers", async () => {
				toggle();
				await ready(0);
				check(!lookup() && !page().view.notice.hidden, "Empty library needs an explanation, without a lookup");
				observations.empty = page().view.notice.textContent;
				await shot("empty");
				check(/add|select/i.test(observations.empty) && observations.buttons[0].includes("Citation Graph"),
					"Empty library needs a next step and a matching button name: " + JSON.stringify(observations));
				check(observations.empty.includes("Select a collection with papers, add an item, or clear the search.")
					&& graphButton().getAttribute("aria-label") === "Toggle Citation Graph", "Missing guidance or accessible toolbar name");
			});
		});
		await use("N02", "Recognise papers without citation data", async act => {
			for (const work of works) {
				await act("Add " + work.title, async () => {
					items.push(await addPaper(work));
					await ready(items.length);
				});
			}
			await act("Clear the selection to see the collection status", async () => {
				view.itemsView.selection.clearSelection();
				await dev.until(() => lookup() && !page().selected.size, 5000, "first lookup button");
				observations.uncached = find("#status-msg").textContent;
				const read = find("#status-read");
				check(read?.textContent === "Extract References" && read.getBoundingClientRect().width, "Missing local read command");
				check(lookup().textContent === "Look Up References Online" && /Look up references for 2 items\b/.test(lookup().title),
					"Missing online option or pending count");
				await shot("uncached");
			});
		});
		await use("N03", "Check what leaves the library before looking up citations", async act => {
			await act("Focus Look Up with the keyboard", async () => {
				// A background process can select an element without delivering
				// focus events. Activate this test profile, as for docs-media.
				Services.prefs.setBoolPref("focusmanager.testmode", true);
				if (Services.focus.activeWindow !== win) win.focus();
				frame().win.focus();
				const button = await dev.until(() => {
					const current = lookup();
					current.focus();
					return frame().doc.activeElement === current && current;
				}, 3000, "keyboard focus on Look Up");
				await shot("privacy");
				observations.disclosure = button.title;
				const style = frame().win.getComputedStyle(button);
				observations.focus = { active: frame().doc.activeElement?.id, attached: button.isConnected,
					focused: frame().doc.hasFocus(), shown: !find("#note-details").hidden,
					keyboard: button.matches(":focus-visible"), shadow: style.boxShadow };
				observations.readyMs = Date.now() - started;
				check(!service.calls.length, "A lookup ran before consent");
				const explained = /OpenAlex/.test(button.title) && /Semantic Scholar/.test(button.title) && /title/i.test(button.title)
					&& /DOI/.test(button.title) && !find("#note-details").hidden;
				// Collect both missing states on the released installer before
				// failing. Dismiss used to hide a request that was still running.
				if (!plugin.cancelLookup) {
					start("before");
					await dev.until(() => service.resume && line().includes("DOIs"), 5000, "pre-fix progress");
					await shot("slow");
					find("#note-close").click();
					await shot("cancelled");
					service.mode = "ok";
					service.resume();
					await finish("done", "2 of 2 items found");
				}
				check(explained, "Missing disclosure on keyboard focus " + JSON.stringify(observations.focus));
				observations.contrast = lookupContrast(frame(), button);
				check(observations.contrast.text >= 4.5 && observations.contrast.focus >= 3,
					"Look Up needs 4.5:1 for text and 3:1 for focus: " + JSON.stringify(observations.contrast));
			});
			await act("Change the catalogue setting while the panel stays open", async () => {
				const button = lookup();
				plugin.setPref("useSemanticScholar", false);
				try {
					await dev.until(() => !button.title.includes("Semantic Scholar") && button.title.includes("OpenAlex")
						&& !find("#note-details").textContent.includes("Semantic Scholar"), 3000, "OpenAlex only");
				}
				finally {
					await shot("one-service");
					plugin.setPref("useSemanticScholar", true);
				}
				await dev.until(() => button.title.includes("Semantic Scholar")
					&& find("#note-details").textContent.includes("Semantic Scholar"), 3000, "both catalogues");
				check(frame().doc.activeElement === button && !service.calls.length, "Changing the setting stole focus or started a lookup");
			});
		});
		const failures = [
			["N04", "Understand an offline lookup", "offline"],
			["N05", "Find the key settings after hitting a service limit", 429],
			["N06", "Keep working when both catalogues return HTTP 500", 500],
			["N07", "Keep malformed results out of the graph", "malformed"],
			["N08", "Recover when the connection never returns", "silent"]
		];
		for (const [id, goal, mode] of failures) {
			await use(id, goal, async act => {
				await act("Look up the two papers", async () => {
					if (mode === "silent") resolver.REQUEST_TIMEOUT = 100;
					const at = service.calls.length;
					start(mode);
					await finish("warning", "2 to retry");
					const expected = mode === 429 ? "Request limit reached · 2 to retry" : "Service unavailable · 2 to retry";
					check(line() === expected, "The warning needs a cause and a retry count: " + line());
					const calls = service.calls.slice(at);
					check(calls.length && calls.length <= 6 && items.every(item => resolver.needsFetch(item)), "Retry storm or lost papers");
					check(!page().links.citation?.length, "A failure added a link");
					if (mode === "silent") check(calls.length === service.stopped, "A timed-out request is still open");
					resolver.REQUEST_TIMEOUT = original.REQUEST_TIMEOUT;
					observations[mode] = { calls: calls.length, line: line() };
				});
				await act("Read Details", async () => {
					find("#note-more").click();
					const sheet = find("#note-details");
					check(!sheet.hidden && /incomplete/.test(sheet.textContent), "No explanation for incomplete data");
					if (mode === 429) check(sheet.querySelector("button") && /API key/.test(sheet.textContent), "No route to the API key");
					observations[mode].detail = sheet.textContent;
					await shot(String(mode));
				});
				await act("Dismiss Details and return to the papers", async () => {
					find("#note-close").click();
					check(note().hidden && find("#note-details").hidden && lookup().getBoundingClientRect().width, "No route to retry");
				});
			});
		}
		await use("N09", "Tell whether a slow lookup is still working", async act => {
			await act("Start Look Up and watch the first batch finish", async () => {
				start("slow");
				await dev.until(() => note()?.dataset.tone === "busy" && line()?.includes("DOIs") && resolver._requests.size, 5000, "progress after DOI batch");
				check(!find(".note-meter").hidden && parseFloat(find(".note-meter").style.width) > 4, "No progress after the batch");
				await shot("slow");
			});
		});
		await use("N10", "Stop a slow lookup without losing the papers", async act => {
			await act("Cancel the lookup", async () => {
				const stopped = service.stopped;
				const cancel = find("#note-close");
				check(/cancel/i.test(cancel.title) && cancel.textContent === "Cancel", "Dismiss does not explain that it will stop a lookup");
				cancel.click();
				await finish("done", "cancelled");
				check(service.stopped === stopped + 1 && !resolver._requests.size && items.every(item => resolver.needsFetch(item)), "Lookup did not stop");
				await shot("cancelled");
			});
			await act("Return to the collection", async () => find("#note-close").click());
		});
		await use("N11", "Get the first citation link without an API key", async act => {
			await act("Try Look Up again once the connection is back", async () => {
				const at = service.calls.length;
				start("ok");
				await finish("done", "2 of 2 items found");
				await dev.until(() => page()?.links.citation?.length === 1, 5000, "one citation");
				check(!lookup(), "Still offering to look up resolved papers");
				observations.requests = checkTransmission(service.calls.slice(at));
				observations.successMs = Date.now() - started;
				await shot("linked");
			});
		});
		await use("N12", "Reopen the graph without using more requests", async act => {
			const at = service.calls.length;
			await act("Close Citation Graph", async () => { toggle(); await dev.until(() => !panel()); });
			await act("Reopen the graph offline", async () => {
				service.mode = "offline";
				toggle();
				await ready(2);
				check(page().links.citation?.length === 1 && service.calls.length === at, "Reopening lost the link or sent a request");
			});
		});
		await use("N13", "Look up a new paper from Zotero without a graph open", async act => {
			await act("Close the panel", async () => { toggle(); await dev.until(() => !panel()); });
			await act("Add another paper to the library", async () => {
				items.push(await addPaper({ title: "Recognition and recall", doi: "10.0000/103" }));
				await view.itemsView.selectItem(items[2].id);
			});
			await act("Look up references for the selected item", async () => {
				service.mode = "silent";
				pending = plugin.runFetchCommand(() => plugin.fetchItems(view.itemsView.getSelectedItems(), { win }));
				const popup = await dev.until(() => progressWindows().find(other => /Looking up/.test(other.document.documentElement.textContent))
					&& resolver._requests.size && progressWindows()[0], 5000, "Zotero progress window");
				await dev.until(() => popup.innerWidth === 300 && popup.innerHeight > 0, 3000, "progress window layout");
				observations.progressLine = popup.document.documentElement.textContent.trim().replace(/\s+/g, " ");
				await captureProgress(dev, popup);
			});
		});
		await use("N14", "Disable the plugin during a lookup", async act => {
			await act("Disable Citation Graph and enable it again", async () => {
				const stopped = service.stopped;
				await restartAndWaitForRows(dev, observations);
				await pending;
				await dev.until(() => !progressWindows().length, 2000, "the native progress window closes on disable");
				check(service.stopped === stopped + 1 && !resolver._requests.size && !plugin._libraryPanes.size, "A disabled plugin kept resources");
			});
		});
		await use("N15", "Keep existing results and retry only the interrupted paper", async act => {
			await act("Clear the selection to see the collection status", async () => {
				service.mode = "idle";
				view.itemsView.selection.clearSelection();
				await dev.until(() => !view.itemsView.getSelectedItems().length, 3000, "empty list selection after restart");
			});
			await act("Reopen the library graph", async () => {
				if (!panel()) toggle();
				await ready(3);
				const current = Zotero.CitationGraph.resolver();
				// Look Up is hidden while a paper is selected. Distinguish a
				// restored selection from a missing result after restart.
				await dev.until(() => {
					const list = view.itemsView.getSelectedItems().map(item => item.id);
					const graph = [...page().selected];
					const links = page().links.citation?.length;
					observations.retryState = { list, graph, links, cached: current.size, status: find("#status-msg").textContent };
					return !list.length && !graph.length && links === 1 && lookup();
				}, 5000, "cached link and retry after clearing both selections");
				check(!current.needsFetch(items[0]) && !current.needsFetch(items[1]) && current.needsFetch(items[2]), "The wrong papers need a retry");
				await shot("resumed");
				observations.resumed = find("#status-msg").textContent;
				check(/Looking up references for 1 item\b/.test(observations.progressLine) && /Look up references for 1 item\b/.test(lookup().title),
					"Singular forms: " + observations.progressLine + " / " + lookup().title);
				check(observations.focus.keyboard && observations.focus.shadow.includes("inset"), "Look Up lost its focus ring to clipping");
			});
			await act("Finish the interrupted lookup without sending the first two papers again", async () => {
				const at = service.calls.length;
				const last = { id: "https://openalex.org/W103", doi: "10.0000/103", title: "Recognition and recall", referenced_works: [works[0].id] };
				works.splice(0, works.length, last);
				start("ok");
				await finish("done", "1 of 1 item found");
				await dev.until(() => page()?.links.citation?.length === 2, 5000, "both links after resuming");
				const sent = checkTransmission(service.calls.slice(at));
				check(sent.titles.every(title => title === last.title) && sent.dois.every(doi => doi === last.doi)
					&& sent.posted.every(id => id === "DOI:" + last.doi), "The retry included a previously resolved paper");
				observations.retry = sent;
			});
			await act("Check a fourth paper against OpenAlex alone", async () => {
				find("#note-close").click();
				Zotero.CitationGraph.setPref("useSemanticScholar", false);
				await addPaper({ title: "Unknown to this catalogue", doi: "10.0000/104" });
				await ready(4);
				view.itemsView.selection.clearSelection();
				await dev.until(() => lookup() && !lookup().title.includes("Semantic Scholar"), 5000, "one catalogue");
				const at = service.calls.length;
				start("ok");
				await finish("done", "0 of 1 item found");
				find("#note-more").click();
				const detail = find("#note-details").textContent;
				const requests = service.calls.slice(at);
				await shot("unknown-one");
				check(requests.length && requests.every(call => call.url.hostname === "api.openalex.org"), "Contacted a disabled service");
				check(!detail.includes("Semantic Scholar") && detail.includes("OpenAlex"), "A result claims to have checked a disabled service");
			});
		});
	}
	finally {
		Object.assign(resolver, original);
		service.restore();
		Services.prefs.clearUserPref("focusmanager.testmode");
	}
}
