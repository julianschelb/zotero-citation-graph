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
	for (let file of ["citationCache", "citationProviders", "citationIndex", "resolver", "scopeMembership", "scopeSearch", "graphRelations", "model", "desk", "citations", "preview", "graphReader", "libraryReader", "plugin"]) {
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
	pendingShutdown = stopPlugin();
	return pendingShutdown;
}

async function stopPlugin() {
	log("shutting down");
	await CitationGraph?.shutdown();
	CitationGraph = undefined;
	CitationGraphResolver = undefined;
	CitationGraphModel = undefined;
	CitationGraphDesk = undefined;
	CitationGraphSection = undefined;
	CitationGraphPreview = undefined;
	CitationGraphCollectionPreview = undefined;
	try {
		Services.io.getProtocolHandler("resource").QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler).setSubstitution("citationgraph", null);
	}
	catch (e) {
		log("could not remove the resource substitution: " + e);
	}
}

function uninstall() {
	log("uninstalled");
}
