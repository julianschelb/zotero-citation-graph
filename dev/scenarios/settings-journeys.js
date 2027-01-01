/* Settings belong to a separate Zotero window. Check its controls and
 * confirmation prompt against the actual preferences and the library. */
/* global Zotero, Services, IOUtils, PathUtils, atob */
/* exported scenario */

function check(condition, message) {
	if (!condition) throw Error(message);
}

async function snapshot(dev, win, name) {
	await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
	const canvas = dev.win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
	canvas.width = win.innerWidth * 3;
	canvas.height = win.innerHeight * 3;
	const bitmap = await win.browsingContext.currentWindowGlobal.drawSnapshot(null, 3, "rgb(128,128,128)");
	canvas.getContext("2d").drawImage(bitmap, 0, 0);
	bitmap.close();
	const bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
	await IOUtils.write(PathUtils.join(dev.out, name + ".png"), Uint8Array.from(bytes, ch => ch.charCodeAt(0)));
}

// Deletion must still be explicit, but the question belongs next to the
// count. Opening another OS window here used to produce a 508 px dialog.
async function chooseConfirmation(dev, control, accept) {
	const prompt = dev.plugin.string("citation-graph-clear-confirm", { count: dev.plugin.resolver().size });
	const field = id => control.ownerDocument.getElementById("cg-" + id);
	const windows = dev.report.windows.length;
	control.doCommand();
	const box = field("confirm");
	await dev.until(() => !box.hidden && box.getBoundingClientRect().width, 5000, "inline confirmation");
	const presented = field("question").textContent;
	check(prompt && presented === prompt && presented.includes("library"), "Unexpected confirmation: " + presented);
	check(control.ownerDocument.activeElement === field("cancel"), "Confirmation should focus Cancel");
	check(control.getAttribute("aria-expanded") === "true", "The deletion question is not announced");
	if (!accept) await snapshot(dev, control.ownerDocument.defaultView, "settings-confirm");
	const cancel = field("cancel").getBoundingClientRect();
	const remove = field("delete").getBoundingClientRect();
	check(cancel.width && remove.width && cancel.right <= remove.left, "Cancel and Delete must be distinct " + JSON.stringify({ cancel, remove }));
	check(remove.right <= control.ownerDocument.defaultView.innerWidth, "Clipped confirmation");
	field(accept ? "delete" : "cancel").doCommand();
	check(box.hidden && control.getAttribute("aria-expanded") === "false", "Stale confirmation");
	check(dev.report.windows.length === windows, "Unexpected window during deletion");
	dev.report.settings.prompts.push({ presented, accepted: accept });
}

function geometry(win) {
	const pane = win.document.getElementById("citation-graph-prefs");
	const controls = [...pane.querySelectorAll("input, checkbox, #cg-sources, #cg-clear, #cg-cache-info")];
	const bounds = controls.map(element => {
		const { x, y, width, height } = element.getBoundingClientRect();
		const name = element.getAttribute("label") || pane.querySelector('label[control="' + element.id + '"]')?.value || element.value;
		return {
			id: element.id, x, y, width, height,
			named: !!name, overflow: element.scrollWidth - element.clientWidth,
			tooltip: !!(element.getAttribute("tooltiptext") || element.title)
		};
	});
	return { width: win.innerWidth, height: win.innerHeight, bounds };
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const resolver = plugin.resolver();
	const { items } = await dev.seed({ limit: 3 });
	const ids = items.map(item => item.id);
	const count = resolver.size;
	check(count > 0, "No citation records were seeded");
	const state = dev.report.settings = { count, prompts: [], sizes: [] };
	const use = (id, goal, run) => dev.use(id, "New installer", goal, run);
	const wait = (test, label) => dev.until(test, 10000, label);
	let settings;
	const field = id => settings.document.getElementById("cg-" + id);
	const open = async () => {
		Zotero.CitationGraph.openPreferences();
		settings = await wait(() => Services.wm.getMostRecentWindow("zotero:pref"), "Settings window");
		await wait(() => field("cache-info")?.value && field("clear")?.getBoundingClientRect().width, "Citation Graph settings")
			.catch(async error => {
				await snapshot(dev, settings, "settings-loading");
				const document = settings.document;
				throw Error(error.message + " " + JSON.stringify({
					pane: document.getElementById("prefs-navigation")?.value,
					requested: Zotero.CitationGraph._prefPaneID,
					controls: [...document.querySelectorAll('[id^="cg-"]')].map(node => node.id),
					count: field("cache-info")?.value,
					width: field("clear")?.getBoundingClientRect().width
				}));
			});
	};
	const close = async () => {
		settings.close();
		await wait(() => settings.closed && !Services.wm.getMostRecentWindow("zotero:pref"), "Settings closed");
	};
	const capture = async name => {
		await snapshot(dev, settings, "settings-" + name);
		state.sizes.push({ name, ...geometry(settings) });
	};
	const toggle = async (control, name) => {
		const option = field(control);
		check(option.checked && plugin.pref(name), "Unexpected default for " + control);
		option.click();
		await wait(() => !option.checked && plugin.pref(name) === false, "turn off " + name);
	};
	// Dispatch through the installed pane so a broken command binding cannot
	// be hidden by changing the preference directly from the test.
	const chooseSources = async mode => {
		const menu = field("sources");
		menu.value = mode;
		menu.dispatchEvent(new settings.Event("command", { bubbles: true }));
		await wait(() => plugin.pref("sources") === mode && menu.value === mode, "choose " + mode);
		check(field("read-on-open").disabled === (mode === "catalogue"), "Wrong PDF controls in " + mode);
		for (const control of ["use-s2", "s2-key", "oa-key", "mailto"]) {
			check(field(control).disabled === (mode === "pdf"), "Wrong state of " + control + " in " + mode);
		}
	};
	const type = async (control, name, value) => {
		const input = field(control);
		input.focus();
		input.value = value;
		input.dispatchEvent(new settings.Event("input", { bubbles: true }));
		await wait(() => plugin.pref(name, "") === value, "change " + control);
	};

	await use("S01", "Understand what a citation lookup sends", async act => {
		await act("Open Citation Graph Settings from Tools", async () => {
			await open();
			await capture("initial");
			const notice = settings.document.getElementById("citation-graph-prefs").textContent;
			for (const text of ["local PDFs", "stay on this computer", "Look Up References Online", "OpenAlex", "Semantic Scholar"]) {
				check(notice.includes(text), "Missing explanation of " + text);
			}
			check(/titles (and|or) DOIs/.test(notice), "Missing explanation of the data sent online");
			check(field("sources").value === "both" && field("read-on-open").checked && plugin.citationSources().readOnOpen,
				"Expected automatic local reading and optional online lookup");
			check(field("cache-info").value.includes(String(count)), "Missing cache count");
		});
		await act("Use only local PDFs", () => chooseSources("pdf"));
		await act("Use only online catalogues", () => chooseSources("catalogue"));
		await act("Restore both sources", () => chooseSources("both"));
		await act("Make more room for the settings", async () => {
			settings.resizeTo(1190, 800);
			await wait(() => settings.innerWidth >= 1000, "wide settings");
			await capture("wide");
		});
	});

	await use("S02", "Check whether optional keys are private on screen", async act => {
		for (const [control, name] of [["oa-key", "openalexApiKey"], ["s2-key", "s2ApiKey"]]) {
			await act("Enter a test value for " + name, async () => {
				check(field(control).type === "password", "Key is visible in " + name);
				await type(control, name, "fixture-" + control);
			});
		}
		await act("Enter an optional contact address", async () => {
			await type("mailto", "openalexMailto", "reader@example.invalid");
			await capture("masked");
		});
	});
	await use("S03", "Keep Zotero’s usual PDF handling and use only OpenAlex", async act => {
		await act("Disable Semantic Scholar", () => toggle("use-s2", "useSemanticScholar"));
		await act("Turn off Related links", () => toggle("related", "includeRelated"));
		await act("Extract references only when requested", () => toggle("read-on-open", "readOnOpen"));
		await act("Turn off the side reader", () => toggle("library-reader", "libraryReader"));
		await act("Close Settings", close);
		await act("Reopen Settings and verify each choice", async () => {
			await open();
			await wait(() => field("mailto").value === "reader@example.invalid", "saved contact");
			for (const name of ["oa-key", "s2-key"]) {
				check(field(name).value === "fixture-" + name && field(name).type === "password", "Lost masked key " + name);
			}
			for (const name of ["use-s2", "related", "library-reader", "read-on-open"]) check(!field(name).checked, "Reset " + name);
			check(field("sources").value === "both", "Reset citation sources");
			await capture("reopened");
		});
	});
	await use("S04", "Back out of deleting stored citation data", async act => {
		await act("Choose Delete Stored Citation Data and cancel", async () => {
			await chooseConfirmation(dev, field("clear"), false);
			check(settings.document.activeElement === field("clear"), "Cancel did not restore keyboard focus");
			check(resolver.size === count && field("cache-info").value.includes(String(count)), "Cancel cleared citations");
		});
	});
	await use("S05", "Remove local citation data while retaining the library", async act => {
		await act("Try to clear a read-only cache and inspect the recovery message", async () => {
			const storage = resolver.storage;
			const write = storage.write;
			let attempted = false;
			storage.write = async () => {
				attempted = true;
				throw Error("Fixture volume is read-only");
			};
			try {
				await chooseConfirmation(dev, field("clear"), true);
				await wait(() => attempted && !field("clear").disabled, "the failed disk write");
				await capture("disk-error");
				check(resolver.size === count, "A failed clear discarded the saved citations");
				check(/could not delete.*try again/i.test(field("cache-info").value), "No recovery message in Settings");
			}
			finally {
				storage.write = write;
			}
		});
		await act("Confirm deletion in the disposable library", async () => {
			await chooseConfirmation(dev, field("clear"), true);
			await wait(() => !resolver.size && /\b0\b/.test(field("cache-info").value), "updated empty count");
			check(ids.every(id => Zotero.Items.get(id)?.isRegularItem()), "Lost a library paper");
			await capture("cleared");
		});
		await act("Close Settings", close);
	});

	await use("S06", "Keep the settings through disabling and re-enabling", async act => {
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const panel = plugin._libraryPanes.get(view);
		const oldControls = [...plugin._toolbarButtons];
		const oldList = plugin._canvasLists.get(view).root;
		let page;
		await act("Open the library panel", async () => {
			panel.open();
			await wait(() => panel.entry?.activeView, "library graph");
			page = panel.entry.iframe;
		});
		await act("Disable the plugin and turn it back on", async () => {
			const restarted = await dev.restartPlugin();
			dev.report.restarted = true;
			const registrations = ["_windows", "_tabs", "_sections", "_toolbarButtons", "_libraryPanes", "_libraryReaders", "_canvasLists"];
			for (const name of registrations) check(!plugin[name].size, "Leaked registration " + name);
			check(!plugin._sourceObservers.length && !plugin._notifierID && !plugin._lookupPreference
				&& !plugin._prefPaneID && !plugin._menuIDs.length, "Leaked callbacks or Settings");
			check(!oldList.isConnected && !page.isConnected && !oldControls.some(button => button.isConnected), "Stale UI");
			check(!panel.removeListeners.length && !panel.layout.observer && !panel.table, "Panel still listening after disable");
			check(restarted._toolbarButtons.size === oldControls.length && restarted._libraryPanes.has(view), "Duplicate or missing toolbar");
			await restarted.resolver().load();
			check(!restarted.resolver().size, "Cleared citations returned after restart");
		});
		await act("Inspect Settings again", async () => {
			await open();
			await wait(() => field("mailto").value === "reader@example.invalid", "restarted preference controls");
			check(!field("use-s2").checked && !field("library-reader").checked && !field("related").checked, "Options reset on disable");
			check(field("sources").value === "both" && !field("read-on-open").checked, "Citation settings reset on disable");
			await capture("restarted");
			// A temporary data path is much longer than a usual home directory.
			// A count and its command must still be readable at normal window width.
			for (const { width, name, bounds } of state.sizes) {
				check(bounds.length === 10, "Missing settings controls");
				for (const box of bounds) {
					const label = name + " " + box.id;
					check(box.named && box.tooltip && box.width && box.height, "Unnamed or empty control " + label);
					check(box.x >= 0 && box.x + box.width <= width + 1, "Outside window " + label);
					check(box.overflow <= 1 || box.tooltip || box.id.endsWith("-key"), "Clipped with no tooltip " + label);
				}
			}
		});
		await act("Close the restored pane", close);
		await act("Uninstall the test copy and return to the ordinary library", async () => {
			const active = Zotero.CitationGraph;
			const nodes = [...active._toolbarButtons, ...Array.from(active._canvasLists.values(), list => list.root)];
			check(active._sourceObservers.length === 2 && active._lookupPreference && nodes.length >= 3, "Missing subscriptions before uninstall");
			await dev.uninstallTestPlugin();
			const features = ["_windows", "_tabs", "_sections", "_toolbarButtons", "_libraryPanes", "_libraryReaders", "_canvasLists"];
			for (const name of features) check(!active[name].size, "Leaked registration " + name);
			check(!active._sourceObservers.length && !active._lookupPreference && !active._notifierID
				&& !active._prefPaneID && !active._menuIDs.length, "Registrations left after uninstall");
			check(!nodes.some(node => node.isConnected) && !active.nativeColours.watched.size, "Controls or theme listeners left after uninstall");
			check(ids.every(id => Zotero.Items.get(id)), "Uninstall removed a library record");
		});
	});
}
