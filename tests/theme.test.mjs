/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const BASELINE_COMMON_LF_SHA256 = "863654e1e8ba52312df0c7af9a3c85887579f7febcdc0ef91d727a109813584f";

function sha256NormalizedLf(bytes) {
	const normalized = Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
	return crypto.createHash("sha256").update(normalized).digest("hex");
}

const THEME_PAGES = [
	{ html: "add-sites.html", script: "/add-sites.js" },
	{ html: "blocked.html", script: "/blocked.js", tokens: true },
	{ html: "delayed.html", script: "/blocked.js", tokens: true },
	{ html: "diagnostics.html", script: "/diagnostics.js" },
	{ html: "lockdown.html", script: "/lockdown.js", tokens: true },
	{ html: "options.html", script: "/options.js" },
	{ html: "override.html", script: "/override.js", tokens: true },
	{ html: "password.html", script: "/blocked.js", tokens: true },
	{ html: "popup.html", script: "/popup.js", tokens: true },
	{ html: "stats.html", script: "/stats.js" },
];

const EXTENSION_PAGE_SCRIPTS = [
	"add-sites.js",
	"blocked.js",
	"diagnostics.js",
	"lockdown.js",
	"options.js",
	"override.js",
	"popup.js",
	"stats.js",
];

function createFakeDocument({ hasThemeLink = true, extraElements = {} } = {}) {
	const attrs = new Map();
	const documentElement = {
		style: {},
		setAttribute(name, value) {
			attrs.set(name, String(value));
		},
		getAttribute(name) {
			return attrs.has(name) ? attrs.get(name) : null;
		},
		hasAttribute(name) {
			return attrs.has(name);
		},
		removeAttribute(name) {
			attrs.delete(name);
		},
	};
	const themeLink = hasThemeLink ? { href: "" } : null;
	const elements = new Map(Object.entries(extraElements));
	if (themeLink) {
		elements.set("themeLink", themeLink);
	}
	const document = {
		title: "LeechBlock",
		documentElement,
		getElementById(id) {
			return elements.has(id) ? elements.get(id) : null;
		},
	};
	return { document, documentElement, themeLink };
}

function loadThemeContext({ hasThemeLink = true, extraElements = {} } = {}) {
	const themePath = path.join(ROOT, "theme.js");
	const code = fs.readFileSync(themePath, "utf8");
	const fake = createFakeDocument({ hasThemeLink, extraElements });
	const context = {
		document: fake.document,
	};
	vm.createContext(context);
	vm.runInContext(
		code + "\n;globalThis.__exported = { normalizeTheme, applyTheme };",
		context,
		{ filename: themePath }
	);
	return { ...context.__exported, ...fake, context };
}

test("theme.js normalizeTheme normalizes valid and invalid values", () => {
	const { normalizeTheme } = loadThemeContext();
	const cases = [
		["", ""],
		["light", "light"],
		["dark", "dark"],
		["spruce", ""],
		["Dark", ""],
		[undefined, ""],
		[null, ""],
		[42, ""],
		["default", ""],
	];
	for (const [input, expected] of cases) {
		assert.equal(normalizeTheme(input), expected, `normalizeTheme(${String(input)})`);
	}
});

test("theme.js applyTheme maps hrefs, toggles data-theme cleanly, and handles missing themeLink", () => {
	const { applyTheme, documentElement, themeLink } = loadThemeContext();

	assert.equal(applyTheme("light"), "light");
	assert.equal(themeLink.href, "/themes/light.css");
	assert.equal(documentElement.getAttribute("data-theme"), "light");

	assert.equal(applyTheme("dark"), "dark");
	assert.equal(themeLink.href, "/themes/dark.css");
	assert.equal(documentElement.getAttribute("data-theme"), "dark");

	// Switching from dark to Automatic removes data-theme completely (never leaves it empty)
	assert.equal(applyTheme(""), "");
	assert.equal(themeLink.href, "/themes/default.css");
	assert.equal(documentElement.hasAttribute("data-theme"), false);
	assert.equal(documentElement.getAttribute("data-theme"), null);

	// Invalid/legacy values map to Automatic and remove data-theme
	assert.equal(applyTheme("dark"), "dark");
	assert.equal(applyTheme("spruce"), "");
	assert.equal(themeLink.href, "/themes/default.css");
	assert.equal(documentElement.hasAttribute("data-theme"), false);

	assert.equal(applyTheme("foo"), "");
	assert.equal(themeLink.href, "/themes/default.css");
	assert.equal(documentElement.hasAttribute("data-theme"), false);

	assert.equal(applyTheme(undefined), "");
	assert.equal(themeLink.href, "/themes/default.css");
	assert.equal(documentElement.hasAttribute("data-theme"), false);

	// Must not set color-scheme or inline style
	assert.deepEqual(documentElement.style, {});
	assert.equal(documentElement.hasAttribute("style"), false);

	// Missing themeLink must not throw, and still updates data-theme
	const noLink = loadThemeContext({ hasThemeLink: false });
	assert.equal(noLink.applyTheme("light"), "light");
	assert.equal(noLink.documentElement.getAttribute("data-theme"), "light");
	assert.equal(noLink.applyTheme("spruce"), "");
	assert.equal(noLink.documentElement.hasAttribute("data-theme"), false);
});

test("common.js matches baseline a50b5ed regardless of CRLF or LF line endings", () => {
	const rawBytes = fs.readFileSync(path.join(ROOT, "common.js"));
	const lfBytes = Buffer.from(rawBytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
	const crlfBytes = Buffer.from(lfBytes.toString("utf8").replace(/\n/g, "\r\n"), "utf8");

	assert.equal(sha256NormalizedLf(rawBytes), BASELINE_COMMON_LF_SHA256);
	assert.equal(sha256NormalizedLf(lfBytes), BASELINE_COMMON_LF_SHA256);
	assert.equal(sha256NormalizedLf(crlfBytes), BASELINE_COMMON_LF_SHA256);
});

test("extension scripts do not call setTheme and HTML pages load /theme.js before page script", () => {
	for (const scriptFile of EXTENSION_PAGE_SCRIPTS) {
		const src = fs.readFileSync(path.join(ROOT, scriptFile), "utf8");
		assert.equal(/\bsetTheme\s*\(/.test(src), false, `${scriptFile} must not call setTheme(`);
	}

	for (const { html, script, tokens } of THEME_PAGES) {
		const src = fs.readFileSync(path.join(ROOT, html), "utf8");
		if (tokens) {
			assert.match(src, /<html\b[^>]*class="lb-ui"/, `${html} should opt into the tokens`);
			assert.match(src, /<link\b[^>]*href="\/lb-ui\.css"/, `${html} should load lb-ui.css`);
			assert.doesNotMatch(src, /<link\b[^>]*(?:id="themeLink"|href="\/(?:themes\/|style\.css|fonts\.css|options\.css))/, `${html} should omit the legacy stylesheets`);
			assert.doesNotMatch(src, /jquery-ui|jquery\.js|ui-widget/, `${html} should not load jQuery UI (CP-12)`);
		} else {
			assert.match(src, /<link\b[^>]*id="themeLink"/, `${html} should contain #themeLink`);
		}
		const themeIdx = src.indexOf('<script src="/theme.js"></script>');
		const pageScriptIdx = src.indexOf(`<script src="${script}"></script>`);
		assert.notEqual(themeIdx, -1, `${html} must load /theme.js`);
		assert.notEqual(pageScriptIdx, -1, `${html} must load ${script}`);
		assert.ok(themeIdx < pageScriptIdx, `${html} must load /theme.js before ${script}`);
	}

	const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
	const customScriptEntry = manifest.content_scripts.find((c) => c.js?.includes("blocked.js"));
	assert.ok(customScriptEntry, "manifest.json should keep blocked.js content script");
	assert.equal(customScriptEntry.js.includes("theme.js"), false, "content script must not include theme.js");
});

test("options.html removes spruce option, keeps lang=\"en\" without i18n.js, and includes fallback import theme notice", () => {
	const optionsHtml = fs.readFileSync(path.join(ROOT, "options.html"), "utf8");
	const selectMatch = /<select id="theme">([\s\S]*?)<\/select>/.exec(optionsHtml);
	assert.ok(selectMatch, "options.html should have <select id=\"theme\">");
	const optionValues = [...selectMatch[1].matchAll(/<option value="([^"]*)">/g)].map((m) => m[1]);
	assert.deepEqual(optionValues, ["", "light", "dark"]);

	assert.match(optionsHtml, /<html lang="en">/, "options.html must keep baseline <html lang=\"en\">");
	assert.equal(
		/<script\b[^>]*src="[^"]*i18n\.js"/.test(optionsHtml),
		false,
		"options.html must not load i18n.js"
	);
	assert.match(
		optionsHtml,
		/<div id="alertImportSuccess"[\s\S]*?<p id="alertImportThemeNormalized" style="display: none;">The imported theme is no longer available: Automatic will be used when you save the options\.<\/p>[\s\S]*?<\/div>/,
		"#alertImportSuccess must include #alertImportThemeNormalized with English fallback text and no data-i18n attribute"
	);
	assert.equal(/\bdata-i18n\b/.test(optionsHtml), false, "options.html must not contain data-i18n attributes");

	const en = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales/en/messages.json"), "utf8"));
	const it = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales/it/messages.json"), "utf8"));
	assert.ok(typeof en.importThemeNormalized?.message === "string" && en.importThemeNormalized.message.length > 0);
	assert.ok(typeof it.importThemeNormalized?.message === "string" && it.importThemeNormalized.message.length > 0);
	assert.equal(en.htmlLang?.message, "en");
	assert.equal(it.htmlLang?.message, "it");
});

test("blocked.js applies theme only on chrome-extension: pages and skips theme on external pages without theme.js", () => {
	const blockedPath = path.join(ROOT, "blocked.js");
	const blockedCode = fs.readFileSync(blockedPath, "utf8");

	// Case 1: content script on https: without theme.js
	const customStyle = { innerText: "" };
	const lbBlockedURL = { innerText: "" };
	const lbBlockedSet = { innerText: "Block Set" };
	const contentFake = createFakeDocument({
		hasThemeLink: true,
		extraElements: { customStyle, lbBlockedURL, lbBlockedSet },
	});
	const contentContext = {
		chrome: { runtime: { sendMessage: () => Promise.resolve(null) } },
		document: contentFake.document,
		location: { protocol: "https:" },
		window: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1 },
	};
	vm.createContext(contentContext);
	vm.runInContext(blockedCode, contentContext, { filename: blockedPath });
	contentContext.processBlockInfo({
		theme: "dark",
		customStyle: "body { color: red; }",
		blockedURL: "https://example.com/page",
		blockedSet: 2,
	});
	assert.equal(contentFake.themeLink.href, "");
	assert.equal(contentFake.documentElement.hasAttribute("data-theme"), false);
	assert.equal(customStyle.innerText, "body { color: red; }");
	assert.equal(lbBlockedURL.innerText, "https://example.com/page");
	assert.equal(lbBlockedSet.innerText, "Block Set 2");

	// Case 2: token-based chrome-extension: page with theme.js and no theme link
	const extFake = createFakeDocument({ hasThemeLink: false });
	const extContext = {
		chrome: { runtime: { sendMessage: () => Promise.resolve(null) } },
		document: extFake.document,
		location: { protocol: "chrome-extension:" },
		window: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1 },
	};
	vm.createContext(extContext);
	vm.runInContext(fs.readFileSync(path.join(ROOT, "theme.js"), "utf8"), extContext);
	vm.runInContext(blockedCode, extContext, { filename: blockedPath });
	extContext.processBlockInfo({ theme: "dark" });
	assert.equal(extFake.documentElement.getAttribute("data-theme"), "dark");

	extContext.processBlockInfo({ theme: "spruce" });
	assert.equal(extFake.documentElement.hasAttribute("data-theme"), false);
});

function loadPartialBlockPage(extraElements, info) {
	const { document } = createFakeDocument({ hasThemeLink: false, extraElements });
	document.hasFocus = () => false;
	const requests = [];
	const timer = {};
	let reloads = 0;
	const context = {
		document,
		location: { protocol: "https:", reload: () => { reloads++; } },
		chrome: { runtime: { sendMessage(message) {
			requests.push(message.type);
			if (message.type === "blocked") return { then: receive => receive(info) };
		} } },
		window: {
			setInterval(handler, _, countdown) {
				timer.tick = () => handler(countdown);
				return 1;
			},
			clearInterval(id) { timer.cleared = id; },
		},
	};
	const blockedPath = path.join(ROOT, "blocked.js");
	vm.runInNewContext(fs.readFileSync(blockedPath, "utf8"), context, { filename: blockedPath });
	return { requests, timer, reloads: () => reloads };
}

test("external block page with a password error and no form can reject, edit, and submit a password", () => {
	const classes = new Set();
	const attributes = new Map();
	const lbPasswordInput = {
		value: "wrong",
		classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
		focus() {},
		setAttribute: (name, value) => attributes.set(name, value),
		removeAttribute: name => attributes.delete(name),
	};
	const lbPasswordSubmit = { disabled: true };
	const lbPasswordError = { hidden: true, id: "lbPasswordError" };
	const { requests } = loadPartialBlockPage({ lbPasswordInput, lbPasswordSubmit, lbPasswordError }, { password: "example" });
	assert.equal(lbPasswordSubmit.disabled, false);
	lbPasswordSubmit.onclick();
	assert.equal(lbPasswordInput.value, "");
	assert.equal(lbPasswordError.hidden, false);
	assert.equal(attributes.get("aria-invalid"), "true");
	assert.equal(classes.has("error"), true);
	assert.deepEqual(requests, ["blocked"]);

	lbPasswordInput.value = "example";
	lbPasswordInput.oninput();
	assert.equal(lbPasswordError.hidden, true);
	assert.equal(attributes.has("aria-invalid"), false);
	assert.equal(classes.has("error"), false);
	lbPasswordSubmit.onclick();
	assert.deepEqual(requests, ["blocked", "password"]);
});

test("external delay page can restart without an interruption block or countdown label", () => {
	const lbDelaySeconds = {};
	const lbDelayRestart = {};
	const { timer, requests, reloads } = loadPartialBlockPage({ lbDelaySeconds, lbDelayRestart }, { delaySecs: 4, delayCancel: true });
	assert.equal(lbDelaySeconds.innerText, 4);
	timer.tick();
	assert.equal(timer.cleared, 1);
	lbDelayRestart.onclick();
	assert.equal(reloads(), 1);
	assert.deepEqual(requests, ["blocked"]);
});

test("external delay page without a restart button keeps the legacy cancellation display", () => {
	const lbCountdownText = { style: {} };
	const lbDelaySeconds = {};
	const { timer, requests } = loadPartialBlockPage({ lbDelaySeconds, lbCountdownText }, { delaySecs: 4, delayCancel: true });
	timer.tick();
	assert.equal(timer.cleared, 1);
	assert.equal(lbCountdownText.style.textDecoration, "line-through");
	assert.equal(lbDelaySeconds.innerText, 4);
	assert.deepEqual(requests, ["blocked"]);
});

test("popup.js applies and normalizes theme via theme.js", async () => {
	const popupPath = path.join(ROOT, "popup.js");
	const popupCode = fs.readFileSync(popupPath, "utf8");
	const themeCode = fs.readFileSync(path.join(ROOT, "theme.js"), "utf8");

	let storedTheme = "spruce";
	let useSync = false;
	// popup.html is a token page without the legacy theme link (T-013).
	const fake = createFakeDocument({ hasThemeLink: false });
	fake.document.querySelector = () => ({ addEventListener: () => {} });
	fake.document.addEventListener = () => {};
	const ctx = {
		chrome: {
			storage: {
				local: {
					get: (key) => Promise.resolve(key === "sync" ? { sync: useSync } : { theme: storedTheme }),
				},
				sync: {
					get: () => Promise.resolve({ theme: storedTheme }),
				},
			},
			runtime: { getURL: (u) => u },
			tabs: { query: () => Promise.resolve([]) },
		},
		document: fake.document,
	};
	vm.createContext(ctx);
	vm.runInContext(themeCode, ctx);
	vm.runInContext(popupCode, ctx, { filename: popupPath });

	ctx.initializePage();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(fake.documentElement.hasAttribute("data-theme"), false);

	useSync = true;
	storedTheme = "light";
	ctx.initializePage();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(fake.documentElement.getAttribute("data-theme"), "light");

	// Local storage is ignored while sync is enabled.
	ctx.chrome.storage.local.get = (key) => Promise.resolve(key === "sync" ? { sync: true } : { theme: "light" });
	storedTheme = "dark";
	ctx.initializePage();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(fake.documentElement.getAttribute("data-theme"), "dark");

	useSync = false;
	ctx.chrome.storage.local.get = (key) => Promise.resolve(key === "sync" ? { sync: false } : { theme: "spruce" });
	ctx.initializePage();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(fake.documentElement.hasAttribute("data-theme"), false);
});

test("options.js normalizes stored and imported themes and toggles #alertImportThemeNormalized", async () => {
	const optionsPath = path.join(ROOT, "options.js");
	const optionsCode = fs.readFileSync(optionsPath, "utf8");
	const commonCode = fs.readFileSync(path.join(ROOT, "common.js"), "utf8");
	const themeCode = fs.readFileSync(path.join(ROOT, "theme.js"), "utf8");

	const fake = createFakeDocument({ hasThemeLink: true });
	const domElements = new Map([["themeLink", fake.themeLink]]);
	const ensureEl = (id) => {
		if (!domElements.has(id)) {
			const fallbackNoticeText = "The imported theme is no longer available: Automatic will be used when you save the options.";
			domElements.set(id, {
				id,
				value: "",
				checked: false,
				disabled: false,
				lang: "",
				textContent: id === "alertImportThemeNormalized" ? fallbackNoticeText : "",
				style: { display: id === "alertImportThemeNormalized" ? "none" : "" },
				addEventListener: () => {},
				removeAttribute(name) {
					if (name === "lang") this.lang = "";
				},
			});
		}
		return domElements.get(id);
	};
	fake.document.documentElement.lang = "en";
	// Pre-register alertImportThemeNormalized with display: none as in options.html
	ensureEl("alertImportThemeNormalized");
	const openedDialogs = [];
	const jq = (selector) => {
		const id = typeof selector === "string" && selector.startsWith("#") ? selector.slice(1) : null;
		const el = id ? ensureEl(id) : null;
		const api = {
			html: () => "",
			text: () => api,
			val: (v) => (v === undefined ? (el ? el.value : "") : ((el && (el.value = v)), api)),
			show: () => api,
			hide: () => api,
			focus: () => api,
			click: () => api,
			change: () => api,
			keyup: () => api,
			keydown: () => api,
			button: () => api,
			tabs: () => api,
			css: (prop, val) => {
				if (el && prop === "display") el.style.display = val;
				return api;
			},
			toggle: (show) => {
				if (el) el.style.display = show ? "" : "none";
				return api;
			},
			dialog: (cmd) => {
				if (cmd === "open" && id) openedDialogs.push(id);
				return api;
			},
			before: () => api,
			on: () => api,
			attr: () => api,
			effect: () => api,
		};
		return api;
	};

	fake.document.getElementById = (id) => ensureEl(id);

	let localStore = { sync: false, numSets: "1", theme: "spruce" };
	let syncStore = {};
	let nextFileContent = "";

	function FakeFileReader() {}
	FakeFileReader.prototype.readAsText = function () {
		this.onload({ target: { result: nextFileContent } });
	};

	const ctx = {
		$: jq,
		FileReader: FakeFileReader,
		Blob: function () {},
		MouseEvent: function () {},
		URL: { createObjectURL: () => "" },
		document: fake.document,
		window: { addEventListener: () => {} },
		navigator: {},
		devicePixelRatio: 1,
		console: { log: () => {}, warn: () => {} },
		chrome: {
			runtime: {
				getPlatformInfo: () => Promise.resolve({ os: "win" }),
				getManifest: () => ({ version: "1.8" }),
				sendMessage: () => Promise.resolve(),
				getURL: (u) => u,
			},
			i18n: { getMessage: () => "" },
			storage: {
				local: {
					get: (key) => Promise.resolve(key === "sync" ? { sync: localStore.sync } : { ...localStore }),
					set: () => Promise.resolve(),
				},
				sync: {
					get: () => Promise.resolve({ ...syncStore }),
					set: () => Promise.resolve(),
				},
			},
		},
	};
	vm.createContext(ctx);
	vm.runInContext(commonCode, ctx);
	vm.runInContext(themeCode, ctx);
	vm.runInContext(optionsCode, ctx, { filename: optionsPath });

	// (a) Load options with stored theme="spruce" -> normalized to ""
	ctx.retrieveOptions();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(ensureEl("theme").value, "");
	assert.equal(fake.themeLink.href, "/themes/default.css");
	assert.equal(fake.documentElement.hasAttribute("data-theme"), false);

	// (b) Import from file with theme=spruce -> normalized, notice shown
	openedDialogs.length = 0;
	ensureEl("importFile").files = [{ name: "opts.txt" }];
	nextFileContent = "numSets=1\ntheme=spruce\n";
	ctx.importOptions();
	assert.equal(ensureEl("theme").value, "");
	assert.deepEqual(openedDialogs, ["alertImportSuccess"]);
	assert.notEqual(ensureEl("alertImportThemeNormalized").style.display, "none");

	// Import from file with theme=light -> notice hidden
	openedDialogs.length = 0;
	nextFileContent = "numSets=1\ntheme=light\n";
	ctx.importOptions();
	assert.equal(ensureEl("theme").value, "light");
	assert.deepEqual(openedDialogs, ["alertImportSuccess"]);
	assert.equal(ensureEl("alertImportThemeNormalized").style.display, "none");

	// (c) Import from sync with theme="spruce" -> normalized, notice shown
	openedDialogs.length = 0;
	syncStore = { numSets: "1", theme: "spruce" };
	ctx.importOptionsSync({ type: "click" });
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(ensureEl("theme").value, "");
	assert.deepEqual(openedDialogs, ["alertImportSuccess"]);
	assert.notEqual(ensureEl("alertImportThemeNormalized").style.display, "none");

	// Import from sync with no theme key -> notice hidden
	openedDialogs.length = 0;
	syncStore = { numSets: "1" };
	ctx.importOptionsSync({ type: "click" });
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(ensureEl("theme").value, "");
	assert.deepEqual(openedDialogs, ["alertImportSuccess"]);
	assert.equal(ensureEl("alertImportThemeNormalized").style.display, "none");

	// Empty i18n message keeps English fallback text and sets notice lang="en" without touching <html> lang
	const noticeEl = ensureEl("alertImportThemeNormalized");
	assert.equal(
		noticeEl.textContent,
		"The imported theme is no longer available: Automatic will be used when you save the options."
	);
	assert.equal(noticeEl.lang, "en");
	assert.equal(fake.documentElement.lang, "en");

	// Italian catalog localizes notice text and sets notice lang="it", keeping <html lang="en">
	const itMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales/it/messages.json"), "utf8"));
	ctx.chrome.i18n.getMessage = (key) => itMessages[key]?.message || "";
	nextFileContent = "numSets=1\ntheme=spruce\n";
	ctx.importOptions();
	assert.equal(noticeEl.textContent, itMessages.importThemeNormalized.message);
	assert.equal(noticeEl.lang, "it");
	assert.equal(fake.documentElement.lang, "en");

	// English catalog localizes notice text and sets notice lang="en"
	const enMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales/en/messages.json"), "utf8"));
	ctx.chrome.i18n.getMessage = (key) => enMessages[key]?.message || "";
	ctx.importOptions();
	assert.equal(noticeEl.textContent, enMessages.importThemeNormalized.message);
	assert.equal(noticeEl.lang, "en");
	assert.equal(fake.documentElement.lang, "en");
});
