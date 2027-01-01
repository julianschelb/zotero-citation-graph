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
var lifecycle = null;                  // the startup or shutdown still running, if any

// Zotero executes these scripts in this sandbox. Load each service before its consumers.
var hostScripts = [
	"citationCache", "citationProviders", "citationIndex", "resolver",
	"scopeMembership", "scopeSearch", "graphRelations", "citationEvidence", "model",
	"deskState", "deskFiles", "desk", "boards", "citations", "preview",
	"nativeReader", "graphReader", "libraryLayout", "libraryReader", "libraryColours", "editors", "libraryPane",
	"graphPane", "graphBridge", "nativeColours", "graphTabSession", "graphHost", "referenceImport", "graphNavigation", "canvasTabs", "canvasList", "libraryChanges", "lookupReport", "pdfText", "pdfRecords", "pdfReading", "pdfActions", "extractionTask", "extractionWindow", "extraction", "plugin"
];

function log(msg) {
	Zotero.debug("Citation Graph: " + msg);
}

function install() {
	log("installed");
}

// Zotero does not wait for one lifecycle call before it makes the next, and it reuses this
// sandbox: a disable can arrive while the plugin still registers its controls, an enable while
// the previous instance still drains Desk writes. Run them one at a time, in order. A call that
// finds nothing running starts at once, so a shutdown still captures its tabs synchronously.
function inTurn(task) {
	const result = lifecycle ? lifecycle.then(task) : task();
	const settled = result.catch(() => {}).finally(() => {
		if (lifecycle === settled) lifecycle = null;
	});
	lifecycle = settled;
	return result;
}

function startup(data) {
	return inTurn(() => startPlugin(data));
}

async function startPlugin({ version, rootURI }) {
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
	await CitationGraph.startup({ version, rootURI });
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
	return inTurn(stopPlugin);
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
