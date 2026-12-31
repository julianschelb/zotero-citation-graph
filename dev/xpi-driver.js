/* A separate, test-only extension. The plugin under test is a byte-for-byte
 * copy of the XPI. Run only in a profile created by scripts/zotero-test.mjs. */
/* global Zotero, Services, IOUtils, PathUtils, ChromeUtils */
/* exported install, shutdown, uninstall, startup */
"use strict";

function install() {}
function shutdown() {}
function uninstall() {}

function startup({ rootURI }) {
	Zotero.uiReadyPromise.then(async () => {
		const config = PathUtils.join(PathUtils.profileDir, "citation-graph-test.json");
		if (!(await IOUtils.exists(config))) return;
		try {
			const { scenario, fixture, version } = await IOUtils.readJSON(config);
			for (let i = 0; i < 80 && !Zotero.CitationGraph?.version; i++) await Zotero.Promise.delay(200);
			const plugin = Zotero.CitationGraph;
			if (plugin?.version !== version || !String(plugin.rootURI).includes(".xpi!")) {
				throw Error("The requested archive was not loaded");
			}
			const scope = {
				Zotero, Services, IOUtils, PathUtils, CitationGraph: plugin, CitationGraphResolver: plugin.resolver()
			};
			Services.scriptloader.loadSubScriptWithOptions(rootURI + "runner.js", { target: scope, allowUnsafeURL: true });
			const dev = scope.CitationGraphDev;
			const seed = dev.seed;
			dev.seed = options => seed.call(dev, { path: fixture, ...options });
			const status = PathUtils.join(plugin.resolver().dir, "status.json");
			const startedAt = async () => (await IOUtils.readJSON(status).catch(() => null))?.started;
			// Only the installer in a disposable profile may be removed.
			dev.uninstallTestPlugin = async () => {
				const folder = PathUtils.parent(PathUtils.profileDir);
				if (!/^citation-graph-[a-zA-Z0-9]{6}$/.test(PathUtils.filename(folder))
					|| PathUtils.filename(PathUtils.profileDir) !== "profile"
					|| PathUtils.join(folder, "data") !== Zotero.DataDirectory.dir) throw Error("Not a launcher profile");
				const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
				const addon = await AddonManager.getAddonByID(plugin.pluginID);
				await addon.uninstall();
				await dev.until(async () => !Zotero.CitationGraph && !(await AddonManager.getAddonByID(plugin.pluginID)), 8000, "test plugin uninstalled");
			};
			dev.restartPlugin = async () => {
				const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
				const addon = await AddonManager.getAddonByID(plugin.pluginID);
				const before = await startedAt();
				await addon.disable();
				await dev.until(() => !Zotero.CitationGraph, 8000, "plugin shutdown");
				// Re-enable as soon as the instance is detached, even when the
				// last Desk write is still being flushed.
				await addon.enable();
				await dev.until(() => Zotero.CitationGraph?.version === version, 8000, "plugin restart");
				// The plugin records its start at the end of startup. A scenario that ends
				// before that leaves a report older than the status it is checked against.
				await dev.until(async () => {
					const started = await startedAt();
					return started && started !== before;
				}, 8000, "status of the restarted plugin");
				return Zotero.CitationGraph;
			};
			await dev.until(() => IOUtils.exists(status), 10000, "startup registration");
			await dev.run(plugin, scenario);
		}
		catch (error) {
			await IOUtils.writeUTF8(PathUtils.join(PathUtils.profileDir, "driver-error.txt"), String(error));
			Services.startup.quit(Services.startup.eForceQuit);
		}
	});
}
