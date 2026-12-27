import js from "@eslint/js";
import globals from "globals";

// The files name their globals in /* global */ comments as well, so only real redeclarations count
const noRedeclare = ["error", { builtinGlobals: false }];

export default [
	js.configs.recommended,
	{
		ignores: ["content/lib/**", "build/**", "dev/sample-host.js"]
	},
	{
		files: ["bootstrap.js", "src/**/*.js", "content/preferences.js", "dev/runner.js", "dev/xpi-driver.js"],
		languageOptions: {
			sourceType: "script",
			globals: {
				...globals.browser,
				Zotero: "readonly", Services: "readonly", IOUtils: "readonly", PathUtils: "readonly",
				ChromeUtils: "readonly", Components: "readonly",
				CitationGraph: "writable", CitationGraphResolver: "writable", CitationGraphModel: "writable",
				CitationGraphDesk: "writable", CitationGraphPrefs: "writable", Localization: "readonly"
			}
		},
		rules: {
			// The plugin objects and the bootstrap hooks are declared here and used by Zotero
			"no-unused-vars": ["warn", {
				args: "none",
				caughtErrors: "none",
				varsIgnorePattern: "^(CitationGraph\\w*|install|uninstall|startup|shutdown|onMainWindowLoad|onMainWindowUnload)$"
			}],
			"no-redeclare": noRedeclare,
			"no-empty": ["error", { allowEmptyCatch: true }]
		}
	},
	{
		files: ["prefs.js"],
		languageOptions: { sourceType: "script", globals: { pref: "readonly" } }
	},
	{
		// the page of a tab: plain scripts sharing a few globals
		files: ["content/app.js", "content/navigation.js", "content/scopepicker.js", "content/analysis.js", "content/viewport.js", "content/graphlayouts.js", "content/graphview.js", "content/desknotes.js", "content/canvasnotes.js", "content/canvaspdf.js", "content/deskcanvas.js", "content/deskview.js"],
		languageOptions: {
			sourceType: "script",
			globals: { ...globals.browser, d3: "readonly", module: "readonly", CGAnalysis: "readonly", CGViewport: "readonly", CGGraphLayouts: "readonly", CGGraphView: "readonly", CGDeskView: "readonly" }
		},
		rules: { "no-redeclare": noRedeclare, "no-unused-vars": ["warn", { args: "none", caughtErrors: "none" }] }
	},
	{
		files: ["dev/scenarios/*.js"],
		languageOptions: { sourceType: "script", globals: { Zotero: "readonly", CitationGraph: "readonly", CitationGraphResolver: "readonly", CitationGraphModel: "readonly" } },
		rules: { "no-redeclare": noRedeclare, "no-unused-vars": ["warn", { args: "none", varsIgnorePattern: "^scenario$" }] }
	},
	{
		files: ["scripts/**/*.mjs", "dev/**/*.mjs", "eslint.config.js"],
		languageOptions: { sourceType: "module", globals: globals.node }
	}
];
