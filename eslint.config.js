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
		files: ["bootstrap.js", "src/**/*.js", "content/preferences.js"],
		languageOptions: {
			sourceType: "script",
			globals: {
				...globals.browser,
				Zotero: "readonly", Services: "readonly", IOUtils: "readonly", PathUtils: "readonly",
				ChromeUtils: "readonly", Components: "readonly",
				CitationGraph: "writable", CitationGraphResolver: "writable", CitationGraphPrefs: "writable"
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
		files: ["content/graph.js"],
		languageOptions: { sourceType: "script", globals: { ...globals.browser, d3: "readonly" } },
		rules: { "no-redeclare": noRedeclare }
	},
	{
		files: ["scripts/**/*.mjs", "eslint.config.js"],
		languageOptions: { sourceType: "module", globals: globals.node }
	}
];
