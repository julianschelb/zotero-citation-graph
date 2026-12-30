/* Zotero bootstrap entry point for Citation Graph.
 *
 * Zotero loads this file into a privileged sandbox and calls the lifecycle
 * functions below. The real code lives in src/; it is loaded into the same
 * scope with loadSubScript so that the plugin object survives between calls.
 */

/* global Components, Services, Zotero */
/* exported onLibraryViewLoad, onLibraryViewUnload */

var CitationGraph;
var CitationGraphResolver;
var CitationGraphModel;
var CitationGraphDesk;
var CitationGraphSection;
var CitationGraphPreview;
var CitationGraphCollectionPreview;
var pendingShutdown;

// Zotero executes these scripts in this sandbox. Load each service before its consumers.
var hostScripts = [
	"citationCache", "citationProviders", "citationIndex", "resolver",
	"scopeMembership", "scopeSearch", "graphRelations", "model",
	"deskState", "deskFiles", "desk", "citations", "preview",
	"nativeReader", "graphReader", "libraryLayout", "libraryReader", "libraryColours", "libraryTabs", "libraryPane",
	"graphPane", "graphBridge", "graphTabSession", "graphHost", "referenceImport", "graphNavigation", "libraryChanges", "plugin"
];

function log(msg) {
	Zotero.debug("Citation Graph: " + msg);
}

function install() {
	log("installed");
}

async function startup({ id, version, rootURI }) {
	// Zotero can reuse this sandbox while the previous shutdown is still
	// draining Desk writes. Do not unload the newly enabled instance.
	if (pendingShutdown) await pendingShutdown;
	log(`starting ${version}`);
	// resource://citationgraph/… serves the pages. A resource: document gets an ordinary content
	// principal (a chrome: one would be system-privileged, where innerHTML is sanitised), so the
	// page behaves like a web page and talks to the plugin through postMessage.
	var resProto = Services.io.getProtocolHandler("resource").QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler);
	var contentURI = Services.io.newURI(rootURI + "content/");
	if (resProto.setSubstitutionWithFlags) {
		resProto.setSubstitutionWithFlags("citationgraph", contentURI, resProto.ALLOW_CONTENT_ACCESS);
	}
	else {
		resProto.setSubstitution("citationgraph", contentURI);
	}
	for (const file of hostScripts) {
		Services.scriptloader.loadSubScriptWithOptions(`${rootURI}src/${file}.js`, {
			target: globalThis,
			allowUnsafeURL: true
		});
	}
	await CitationGraph.startup({ id, version, rootURI });
}

function onMainWindowLoad({ window }) {
	CitationGraph?.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
	CitationGraph?.onMainWindowUnload(window);
}

function onLibraryViewLoad({ window, libraryView }) {
	CitationGraph?.onLibraryViewLoad(window, libraryView);
}

function onLibraryViewUnload({ window, libraryView }) {
	CitationGraph?.onLibraryViewUnload(window, libraryView);
}

function shutdown() {
	if (pendingShutdown) return pendingShutdown;
	pendingShutdown = stopPlugin().finally(() => { pendingShutdown = null; });
	return pendingShutdown;
}

async function stopPlugin() {
	log("shutting down");
	try {
		await CitationGraph?.shutdown();
	}
	catch (error) {
		// A rejected shutdown promise must never poison the next startup.
		Zotero.logError(error);
	}
	finally {
		// Shared scripts expose only CitationGraph-prefixed bindings. Release
		// their reference chains before the next instance loads into this scope.
		for (const name of Object.keys(globalThis)) {
			if (/^CitationGraph\w*$/.test(name)) globalThis[name] = undefined;
		}
	}

	try {
		const protocol = Services.io.getProtocolHandler("resource");
		protocol.QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler)
			.setSubstitution("citationgraph", null);
	}
	catch (error) {
		log("could not remove the resource substitution: " + error);
	}
}

function uninstall() {
	log("uninstalled");
}
