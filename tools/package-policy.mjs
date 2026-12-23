/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

export const pageFiles = ["blocked.html", "delayed.html", "password.html", "popup.html"];
export const locales = ["en", "it"];
export const legacyLocales = ["az", "de", "es", "he", "pt_BR", "sv", "vi", "zh"];
export const localizationCommit = "a50b5ed80a8f5155f92e17ea705c383c6643fd0c"; // T-011
export const blockRedesignCommit = "d891bfc6f3834cb209494996d7e60acfa71945ee"; // T-012

export const libraries = [
	{
		name: "jQuery UI",
		version: "1.14.2",
		header: /^\/\*! jQuery UI - v([^\s]+)/,
		files: ["jquery-ui/jquery-ui.min.js", "jquery-ui/jquery-ui.min.css"],
	},
	{
		name: "jQuery",
		version: "3.7.1",
		header: /^\/\*!\r?\n \* jQuery JavaScript Library v([^\s]+)/,
		files: ["jquery-ui/external/jquery/jquery.js"],
	},
];

export const themeFiles = ["themes/default.css", "themes/light.css", "themes/dark.css", "themes/spruce.css"];
export const themeScripts = ["common.js", "theme.js", "blocked.js", "popup.js"];

export const intentional = {
	LICENSE: "MPL 2.0 license for the extension source",
	"jquery-ui/LICENSE.txt": "OpenJS MIT license and third-party notices for jQuery UI and bundled jQuery",
	"jquery-ui/AUTHORS.txt": "jQuery UI contributor notice",
};

export const legacyPageAssets = [
	"fonts.css",
	"fonts/Open-Sans.woff2",
	"fonts/Open-Sans-ext.woff2",
	"fonts/Open-Sans-Italic.woff2",
	"fonts/Open-Sans-Italic-ext.woff2",
	"fonts/Open-Sans-Light.woff2",
	"fonts/Open-Sans-Light-ext.woff2",
	"style.css",
];
export const legacyLocalizedIcon = "icons/leechblock16.ico";
export const legacyFontNotice = "fonts/LICENSE"; // Apache 2.0 license for Open Sans.

export const allowed = [
	"manifest.json",
	...pageFiles,
	"add-sites.html",
	"add-sites.js",
	"background.js",
	"block.css",
	"blocked.js",
	"common.js",
	"confirm.css",
	"content.css",
	"content.js",
	"diagnostics.html",
	"diagnostics.js",
	"i18n.js",
	"lb-ui.css",
	"lockdown.html",
	"lockdown.js",
	"options.css",
	"options.html",
	"options.js",
	"override.html",
	"override.js",
	"popup.css",
	"popup.js",
	"stats.html",
	"stats.js",
	"theme.js",
	"ticker.html",
	"ticker.js",
	"icons/leechblock128.png",
	"icons/leechblock16.png",
	"icons/leechblock16o.png",
	"icons/leechblock32.ico",
	"icons/leechblock32.png",
	"icons/leechblock32o.png",
	"icons/leechblock48.png",
	"icons/leechblock64.png",
	"icons/leechblock96.png",
	"images/block-mark.svg",
	"images/leechblock_logo.svg",
	...themeFiles,
	...libraries.flatMap(library => library.files),
	"jquery-ui/images/ui-icons_444444_256x240.png",
	"jquery-ui/images/ui-icons_555555_256x240.png",
	"jquery-ui/images/ui-icons_777620_256x240.png",
	"jquery-ui/images/ui-icons_777777_256x240.png",
	"jquery-ui/images/ui-icons_cc0000_256x240.png",
	"jquery-ui/images/ui-icons_ffffff_256x240.png",
];

export const excluded = {
	"Repository and developer documentation": [".gitattributes", ".gitignore", "DEVELOPMENT.md", "README.md", "VERSIONS.md"],
	"Unused upstream graphics": ["icons/leechblock24.png", "images/leechblock_logo.png", "images/leechblock_logo_small.png"],
	"Unused jQuery UI distribution files": [
		"jquery-ui/index.html",
		"jquery-ui/jquery-ui.css",
		"jquery-ui/jquery-ui.js",
		"jquery-ui/jquery-ui.structure.css",
		"jquery-ui/jquery-ui.structure.min.css",
		"jquery-ui/jquery-ui.theme.css",
		"jquery-ui/jquery-ui.theme.min.css",
		"jquery-ui/package.json",
	],
	"Rule descriptor module not loaded by any page yet": ["rule-descriptor.js"],
};

// Only these development folders are skipped. The walk ignores Git's ignore
// patterns so an unknown file such as a new *.txt still requires a decision.
export const excludedDirectories = {
	".git": "Git metadata",
	".github": "GitHub workflow and PR metadata",
	dist: "Generated packages",
	node_modules: "Installed development dependencies",
	tests: "Test code and fixtures",
	tools: "Packaging tools",
};
