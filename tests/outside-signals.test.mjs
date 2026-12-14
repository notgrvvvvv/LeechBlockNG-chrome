/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Static checks for T-015: texts and signals outside the extension pages.
// tests/e2e/outside-signals.mjs checks them in Chromium with the real worker.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
// Git may check files out with CRLF; the reference hashes use LF.
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const catalogs = {
	en: JSON.parse(read("_locales/en/messages.json")),
	it: JSON.parse(read("_locales/it/messages.json")),
};
const sha256 = text => createHash("sha256").update(text, "utf8").digest("hex");
const lines = (...rows) => rows.map(row => `${row}\n`).join("");

// ADR 0002, 2026-12-14 exception: only these regions of the engine may differ
// from 4dcbcc0 (master after T-014). Each region lies between two anchors that
// exist in both versions. Putting the original region back must reproduce the
// exact 4dcbcc0 file, and the region itself must equal its approved text.
const ENGINE = {
	"background.js": {
		hash: "89caee09b55e951867d8910b4de9816fd880f17580e35f994b95aeb282bb89ee",
		regions: [
			{
				name: "warning text",
				start: lines("\t\t\tgTabs[id].warned = true;", "", "\t\t\t// Send message to tab"),
				end: "\t\t\tlet message = {\n\t\t\t\ttype: \"alert\",",
				original: lines(
					"\t\t\tlet text = `Sites in Block Set ${set}`;",
					"\t\t\tlet setName = gOptions[`setName${set}`];",
					"\t\t\tif (setName) {",
					"\t\t\t\ttext += ` (${setName})`;",
					"\t\t\t}",
					"\t\t\ttext += ` will be blocked in ${secsLeft} seconds.`;",
				),
				approved: lines(
					"\t\t\t// The catalog sentence names the set by its name, or by its number",
					"\t\t\tlet setName = gOptions[`setName${set}`];",
					"\t\t\tlet setLabel = setName || String(set);",
					"\t\t\tlet textKey = (setName ? \"warningNamedSet\" : \"warningUnnamedSet\")",
					"\t\t\t\t\t+ (secsLeft == 1 ? \"One\" : \"Many\");",
					"\t\t\tlet text = browser.i18n.getMessage(textKey, [setLabel, String(secsLeft)]);",
				),
			},
			{
				name: "tooltip",
				start: lines("\t// Set tooltip", "\tif (!gIsAndroid) {"),
				end: "\t}\n\n\t// Set badge timer",
				original: lines(
					"\t\tif (secsLeft == Infinity) {",
					"\t\t\tbrowser.action.setTitle({ title: \"LeechBlock\", tabId: id });",
					"\t\t} else {",
					"\t\t\tlet title = \"LeechBlock [\" + formatTime(secsLeft) + \"]\"",
					"\t\t\tbrowser.action.setTitle({ title: title, tabId: id });",
					"\t\t}",
				),
				approved: lines(
					"\t\tif (secsLeft == Infinity) {",
					"\t\t\tbrowser.action.setTitle({ title: browser.i18n.getMessage(\"actionTitle\"), tabId: id });",
					"\t\t} else {",
					"\t\t\tlet title = browser.i18n.getMessage(\"actionTitleTimer\", [formatTime(secsLeft)]);",
					"\t\t\tbrowser.action.setTitle({ title: title, tabId: id });",
					"\t\t}",
				),
			},
		],
	},
	"content.js": {
		hash: "e2c2ada4c89b84bad732a8bd2a966c0d7492a552e1b15db5b12b74562373d7ad",
		regions: [
			{
				name: "second alert",
				start: "\t\tgAlert.appendChild(alertBox);\n\t}",
				end: "\n\n\t// Set text\n\talertText.innerText = text;",
				original: "",
				approved: " else {\n"
					+ "\t\t// Reuse the text element of the existing message box\n"
					+ "\t\talertText = gAlert.querySelector(\".leechblock-alert-text\");\n"
					+ "\t}",
			},
		],
	},
};

// Returns the current text of each region and the file with the original
// regions put back, or throws when an anchor is missing or repeated.
function restoreEngine(source, { regions }) {
	let restored = source;
	const current = {};
	for (const { name, start, end, original } of regions) {
		const first = restored.indexOf(start);
		assert.ok(first >= 0 && restored.indexOf(start, first + 1) < 0, `${name}: start anchor must occur once`);
		const from = first + start.length;
		const to = restored.indexOf(end, from);
		assert.ok(to >= 0, `${name}: end anchor must follow the start anchor`);
		current[name] = restored.slice(from, to);
		restored = restored.slice(0, from) + original + restored.slice(to);
	}
	return { restored, current };
}

// Lists what differs from the exception: a broken anchor, a change outside the
// regions, or a region whose text is not the approved one.
function engineProblems(source, spec) {
	let restored, current;
	try {
		({ restored, current } = restoreEngine(source, spec));
	} catch (error) {
		return [error.message];
	}
	const problems = [];
	if (sha256(restored) !== spec.hash) problems.push("outside the allowed regions");
	for (const { name, approved } of spec.regions) {
		if (current[name] !== approved) problems.push(`region ${name}`);
	}
	return problems;
}

for (const [file, spec] of Object.entries(ENGINE)) {
	test(`${file} differs from 4dcbcc0 only by the approved text of the regions in the T-015 exception`, () => {
		assert.deepEqual(engineProblems(read(file), spec), []);
	});
}

test("negative control: an engine change outside the allowed regions or across an anchor is detected", () => {
	const source = read("background.js");
	const spec = ENGINE["background.js"];
	const outside = source.replace("let warnSecs = gOptions[\"warnSecs\"];", "let warnSecs = +gOptions[\"warnSecs\"];");
	assert.notEqual(outside, source);
	assert.deepEqual(engineProblems(outside, spec), ["outside the allowed regions"]);
	const timing = source.replace("} else if (secsLeft > 0 && !gTabs[id].warned) {", "} else if (secsLeft >= 0 && !gTabs[id].warned) {");
	assert.notEqual(timing, source);
	assert.deepEqual(engineProblems(timing, spec), ["outside the allowed regions"]);
	const anchor = source.replace("\t// Set tooltip\n", "\t// Set the tooltip\n");
	assert.match(engineProblems(anchor, spec).join(), /start anchor/);
	const contentSource = read("content.js");
	const content = contentSource.replace("gAlert.style.display = \"flex\";", "gAlert.style.display = \"block\";");
	assert.notEqual(content, contentSource);
	assert.deepEqual(engineProblems(content, ENGINE["content.js"]), ["outside the allowed regions"]);
});

test("negative control: a statement added inside each allowed region is detected", () => {
	const mutations = {
		"warning text": [
			text => "\t\t\tif (secsLeft < 5) return;\n" + text,
			text => text.replace("let setLabel = setName || String(set);", "let setLabel = setName || String(set); gTabs[id].warned = false;"),
			text => text + "\t\t\tgTabs[id].secsLeft = 0;\n",
		],
		tooltip: [
			text => "\t\tif (secsLeft < 5) return;\n" + text,
			text => text.replace("\t\t} else {\n", "\t\t} else {\n\t\t\tgTabs[id].warned = false;\n"),
		],
		"second alert": [
			text => text.replace("\t\t// Reuse the text element", "\t\thideAlert(); // Reuse the text element"),
			text => text.replace(" else {\n", " else {\n\t\tgAlert = null;\n"),
			text => text.replace("\t}", "\t\talertText.remove();\n\t}"),
		],
	};
	let checked = 0;
	for (const [file, spec] of Object.entries(ENGINE)) {
		const source = read(file);
		for (const region of spec.regions) {
			for (const mutate of mutations[region.name]) {
				const changed = mutate(region.approved);
				assert.notEqual(changed, region.approved, `${region.name}: the mutation must change the region`);
				const mutant = source.replace(region.approved, changed);
				assert.notEqual(mutant, source);
				assert.deepEqual(engineProblems(mutant, spec), [`region ${region.name}`]);
				checked++;
			}
		}
	}
	assert.equal(checked, 8);
});

function positional(message) {
	return (message.match(/\$\d/g) ?? []).sort();
}

const render = (message, substitutions) => message.replace(/\$(\d)/g, (_, n) => substitutions[n - 1]);

test("warning and action title keys exist in both catalogs with matching placeholders and no original name", () => {
	const expected = {
		actionTitle: [], actionTitleTimer: ["$1"],
		warningNamedSetOne: ["$1"], warningNamedSetMany: ["$1", "$2"],
		warningUnnamedSetOne: ["$1"], warningUnnamedSetMany: ["$1", "$2"],
	};
	for (const [key, placeholders] of Object.entries(expected)) {
		for (const lang of ["en", "it"]) {
			const message = catalogs[lang][key]?.message;
			assert.equal(typeof message, "string", `${lang}.${key}`);
			assert.deepEqual(positional(message), placeholders, `${lang}.${key} placeholders`);
			assert.doesNotMatch(message, /leechblock|\{\w+\}|\n/i, `${lang}.${key}`);
		}
	}
	const keysUsed = [...read("background.js").matchAll(/getMessage\("(\w+)"/g)].map(match => match[1]);
	for (const key of new Set([...keysUsed, ...Object.keys(expected)])) {
		assert.ok(catalogs.en[key] && catalogs.it[key], `${key} used by background.js must exist in both catalogs`);
	}
});

test("negative control: the placeholder check reports a repeated or missing placeholder", () => {
	assert.notDeepEqual(positional("$1 and $1"), ["$1"]);
	assert.notDeepEqual(positional("$1 and $1"), ["$1", "$2"]);
	assert.notDeepEqual(positional("only $2"), ["$1", "$2"]);
	assert.deepEqual(positional("$2 before $1"), ["$1", "$2"]);
});

test("the tooltip texts are the ones the user chose until T-070 names the product", () => {
	assert.equal(catalogs.it.actionTitle.message, "Blocco siti");
	assert.equal(catalogs.en.actionTitle.message, "Site blocking");
	assert.equal(render(catalogs.it.actionTitleTimer.message, ["00:12:34"]), "Blocco siti — blocco tra 00:12:34");
	assert.equal(render(catalogs.en.actionTitleTimer.message, ["00:12:34"]), "Site blocking — blocks in 00:12:34");
});

test("the warning names the set by its name or its number and uses one or many seconds", () => {
	const it = catalogs.it;
	const en = catalogs.en;
	// background.js passes the set name, or the set number when the set has no name.
	assert.equal(render(it.warningNamedSetMany.message, ["Social", "30"]), "I siti del gruppo di blocco «Social» saranno bloccati tra 30 secondi.");
	assert.equal(render(it.warningNamedSetOne.message, ["Social", "1"]), "I siti del gruppo di blocco «Social» saranno bloccati tra 1 secondo.");
	assert.equal(render(it.warningUnnamedSetMany.message, ["2", "30"]), "I siti del gruppo di blocco 2 saranno bloccati tra 30 secondi.");
	assert.equal(render(it.warningUnnamedSetOne.message, ["2", "1"]), "I siti del gruppo di blocco 2 saranno bloccati tra 1 secondo.");
	assert.equal(render(en.warningNamedSetMany.message, ["Social", "30"]), "Sites in the “Social” block set will be blocked in 30 seconds.");
	assert.equal(render(en.warningNamedSetOne.message, ["Social", "1"]), "Sites in the “Social” block set will be blocked in 1 second.");
	assert.equal(render(en.warningUnnamedSetMany.message, ["2", "30"]), "Sites in block set 2 will be blocked in 30 seconds.");
	assert.equal(render(en.warningUnnamedSetOne.message, ["2", "1"]), "Sites in block set 2 will be blocked in 1 second.");
	for (const key of ["warningNamedSetOne", "warningNamedSetMany", "warningUnnamedSetOne", "warningUnnamedSetMany"]) {
		assert.doesNotMatch(it[key].message, /Lista blocco|Lockdown|Permett|Permess|Gruppo/, `it.${key}`);
	}
});

function refreshMenusKeys() {
	const source = read("background.js");
	const body = /\nfunction refreshMenus\(\) \{\n([\s\S]*?)\n\}\n/.exec(source)[1];
	return [...body.matchAll(/getMessage\("(\w+)"\)/g)].map(match => match[1]);
}

function commandKeys() {
	const manifest = JSON.parse(read("manifest.json"));
	return Object.values(manifest.commands).map(({ description }) => /^__MSG_(\w+)__$/.exec(description)[1]);
}

const ORIGINAL_ITALIAN_TERMS = /Lockdown|Permett|Permess|Lista blocco|rollover/i;

test("context menu and shortcut texts follow the glossary in Italian and the redesigned pages in English", () => {
	const menuKeys = refreshMenusKeys();
	assert.deepEqual(menuKeys, [
		"optionsMenuItem", "lockdownMenuItem", "overrideMenuItem", "statisticsMenuItem",
		"addSiteMenuItem", "addSiteToBlockSetMenuItem", "addPageMenuItem", "addPageToBlockSetMenuItem",
	]);
	const keys = [...menuKeys, ...commandKeys()];
	assert.equal(keys.length, 16);
	for (const key of keys) {
		for (const lang of ["en", "it"]) {
			const message = catalogs[lang][key]?.message;
			assert.ok(message && message.trim() === message, `${lang}.${key}`);
			assert.doesNotMatch(message, /leechblock/i, `${lang}.${key}`);
		}
		assert.doesNotMatch(catalogs.it[key].message, ORIGINAL_ITALIAN_TERMS, `it.${key} must use the glossary terms`);
	}
	const it = key => catalogs.it[key].message;
	const en = key => catalogs.en[key].message;
	assert.equal(it("lockdownMenuItem"), "Blocco immediato");
	assert.equal(it("overrideMenuItem"), "Sblocco temporaneo");
	assert.match(it("commandLockdown"), /Blocco immediato/);
	assert.match(it("commandOverride"), /Sblocco temporaneo/);
	assert.match(it("commandCancelOverride"), /Sblocco temporaneo/);
	assert.match(it("commandResetRollover"), /Riporto del tempo/);
	for (const key of ["addSiteToBlockSetMenuItem", "addPageToBlockSetMenuItem", "commandAddSites"]) {
		assert.match(it(key), /gruppo di blocco/, `it.${key}`);
		assert.match(en(key), /block set/, `en.${key}`);
	}
	// refreshMenus() appends " N" or " N (name)" to the submenu title.
	assert.equal(`${it("addSiteToBlockSetMenuItem")} 1 (Social)`, "Aggiungi sito al gruppo di blocco 1 (Social)");
	assert.equal(en("lockdownMenuItem"), catalogs.en.popupLockdown.message);
	assert.equal(en("overrideMenuItem"), catalogs.en.popupOverride.message);
	assert.equal(it("commandCancelOverride"), catalogs.it.popupCancelOverride.message);
	assert.equal(it("commandResetRollover"), catalogs.it.popupResetRollover.message);
	assert.match(en("commandLockdown"), /Lockdown/);
	assert.match(en("commandOverride"), /Override/);
});

test("negative control: the glossary check catches the original Italian terms", () => {
	for (const text of ["Lockdown", "Permetti", "Attiva permesso", "Aggiungi sito a Lista blocco", "Reimposta il tempo di rollover"]) {
		assert.match(text, ORIGINAL_ITALIAN_TERMS);
	}
});

test("manifest default title and popup title use the neutral catalog text", () => {
	const manifest = JSON.parse(read("manifest.json"));
	assert.equal(manifest.action.default_title, "__MSG_actionTitle__");
	assert.equal(manifest.default_locale, "en");
	const popup = read("popup.html");
	const title = /<title\b([^>]*)>([^<]*)<\/title>/.exec(popup);
	assert.match(title[1], /^ data-i18n="actionTitle"$/);
	assert.equal(title[2], catalogs.en.actionTitle.message);
	assert.match(popup, /<script src="\/i18n\.js"><\/script>/);
	assert.equal(JSON.parse(read("manifest.json")).name, "__MSG_extensionName__", "identity stays for T-070");
});

// content.css: the overlay may change colors, borders and its icon; class
// names, stacking, positions, fonts and the other behavior must stay.
const OVERLAY_KEPT = {
	".leechblock-timer": [
		"z-index: 2147483647", "position: fixed", "top: 0px", "bottom: auto", "left: 0px", "right: auto",
		"margin: 2px", "padding: 4px 4px 2px 4px", "border-radius: 4px", "font-size: 12px",
		"font-style: normal !important", "font-family: \"Lucida Console\", Monaco, monospace !important",
		"line-height: normal !important", "user-select: none", "-moz-user-select: none",
	],
	".leechblock-alert-container": [
		"z-index: 2147483647", "position: fixed", "top: 0px", "left: 0px", "width: 100%", "height: 100%",
		"margin: auto", "padding: 0px", "background: transparent",
	],
	".leechblock-alert-box": [
		"margin: auto", "padding: 12px", "line-height: normal", "text-align: center", "border-radius: 4px",
		"font: normal 16px Arial, Helvetica, sans-serif !important", "user-select: none", "-moz-user-select: none",
	],
	".leechblock-alert-icon": ["margin: auto", "padding: 0px", "width: 32px", "height: 32px"],
	".leechblock-alert-text": ["margin: auto", "padding: 8px 0px 0px 0px"],
};

// Splits a stylesheet into rules. Quotes and parentheses (a data URL can hold
// ";", "{" or "}") and comments are skipped; @media blocks become a context.
function parseCss(css) {
	const rules = [];
	const open = [];
	let buffer = "";
	let quote = null;
	let depth = 0;
	for (let i = 0; i < css.length; i++) {
		const c = css[i];
		if (quote) {
			buffer += c;
			if (c === "\\") buffer += css[++i];
			else if (c === quote) quote = null;
			continue;
		}
		if (c === "/" && css[i + 1] === "*") {
			const close = css.indexOf("*/", i + 2);
			assert.ok(close >= 0, "unclosed comment");
			i = close + 1;
			continue;
		}
		if (c === "\"" || c === "'") quote = c;
		else if (c === "(") depth++;
		else if (c === ")") depth--;
		if (depth === 0 && c === "{") {
			open.push(buffer.trim());
			buffer = "";
		} else if (depth === 0 && c === "}") {
			assert.ok(open.length > 0, "unbalanced }");
			const selector = open.pop();
			if (buffer.trim()) rules.push({ context: open.join(" "), selector, declarations: declarations(buffer) });
			buffer = "";
		} else {
			buffer += c;
		}
	}
	assert.ok(!quote && depth === 0 && open.length === 0 && !buffer.trim(), "the stylesheet must be balanced");
	return rules;
}

// Splits a rule body on ";" outside quotes and parentheses.
function declarations(body) {
	const parts = [];
	let quote = null;
	let depth = 0;
	let start = 0;
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (quote) {
			if (c === "\\") i++;
			else if (c === quote) quote = null;
		} else if (c === "\"" || c === "'") {
			quote = c;
		} else if (c === "(") {
			depth++;
		} else if (c === ")") {
			depth--;
		} else if (c === ";" && depth === 0) {
			parts.push(body.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(body.slice(start));
	return parts.map(part => part.trim()).filter(Boolean).map(part => {
		const colon = part.indexOf(":");
		assert.ok(colon > 0, `declaration without a property: ${part}`);
		return `${part.slice(0, colon).trim()}: ${part.slice(colon + 1).trim()}`;
	});
}

const property = declaration => declaration.slice(0, declaration.indexOf(":"));

// Properties a rule declares more than once.
const repeated = rule => rule.declarations.map(property).filter((name, index, all) => all.indexOf(name) !== index);

function parseOverlay(css) {
	const parsed = parseCss(css);
	const top = parsed.filter(rule => !rule.context);
	const selectors = top.map(rule => rule.selector);
	assert.equal(new Set(selectors).size, selectors.length, "each overlay selector must appear once");
	const rules = Object.fromEntries(top.map(rule => [rule.selector, rule.declarations]));
	const print = parsed.filter(rule => rule.context);
	return { parsed, rules, print };
}

function luminance(hex) {
	const channels = hex.length === 4 ? [...hex.slice(1)].map(c => c + c) : hex.slice(1).match(/../g);
	const [r, g, b] = channels.map(c => parseInt(c, 16) / 255)
		.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
	const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05];
	return Math.max(x, y) / Math.min(x, y);
}

// The last declaration of a property wins, as in the cascade.
const value = (declarations, name) => declarations.findLast(item => property(item) === name)?.slice(name.length + 1).trim();

test("negative control: the CSS parser keeps \";\" and braces inside quotes, takes the last value and reports repeats", () => {
	const { parsed, rules, print } = parseOverlay(`
		/* a comment with } { ; */
		.a { background: url("data:image/svg+xml;utf8,<svg>;</svg>") no-repeat; content: "}{;"; color: #000; color: #fff }
		@media print { .a { display: none; } }
	`);
	assert.deepEqual(rules[".a"], [
		"background: url(\"data:image/svg+xml;utf8,<svg>;</svg>\") no-repeat", "content: \"}{;\"", "color: #000", "color: #fff",
	]);
	assert.equal(value(rules[".a"], "color"), "#fff");
	assert.deepEqual(repeated(parsed[0]), ["color"]);
	assert.deepEqual(print, [{ context: "@media print", selector: ".a", declarations: ["display: none"] }]);
	assert.throws(() => parseOverlay(".a { color: #000; } .a { color: #fff; }"), /once/);
	assert.throws(() => parseCss(".a { background: url(\"x\" ; }"), /balanced/);
});

test("content.css keeps class names, stacking, positions, fonts and the print rule", () => {
	const { parsed, rules, print } = parseOverlay(read("content.css"));
	assert.deepEqual(Object.keys(rules), Object.keys(OVERLAY_KEPT));
	for (const rule of parsed) {
		assert.deepEqual(repeated(rule), [], `${rule.selector} declares a property twice`);
	}
	for (const [selector, kept] of Object.entries(OVERLAY_KEPT)) {
		for (const declaration of kept) {
			assert.ok(rules[selector].includes(declaration), `${selector} must keep "${declaration}"`);
		}
	}
	assert.deepEqual(print, [{ context: "@media print", selector: ".leechblock-timer", declarations: ["display: none"] }]);
	const css = read("content.css");
	assert.doesNotMatch(css, /var\(--|transition|animation/, "host pages do not load lb-ui.css and get no motion");
});

test("every overlay element sets its own box so generic host div rules do not reach it", () => {
	const { rules } = parseOverlay(read("content.css"));
	for (const [selector, declarations] of Object.entries(rules)) {
		for (const name of ["margin", "padding", "border", "background"]) {
			assert.notEqual(value(declarations, name), undefined, `${selector} must set ${name}`);
		}
		assert.equal(declarations.some(item => /^background-/.test(property(item))), false,
			`${selector} must use the background shorthand, which resets every background property`);
	}
	for (const selector of [".leechblock-alert-container", ".leechblock-alert-icon", ".leechblock-alert-text"]) {
		assert.equal(value(rules[selector], "border"), "none", `${selector} border`);
		assert.match(value(rules[selector], "background"), /^transparent\b/, `${selector} background`);
	}
	for (const selector of [".leechblock-timer", ".leechblock-alert-box", ".leechblock-alert-text"]) {
		assert.match(value(rules[selector], "color"), /^#[0-9a-f]{6}$/i, `${selector} color`);
	}
});

test("content.css colors meet the text and border thresholds on white and near-black pages", () => {
	const { rules } = parseOverlay(read("content.css"));
	const hosts = ["#ffffff", "#121212", "#000000", "#f4f4f4"];
	const timer = rules[".leechblock-timer"];
	const box = rules[".leechblock-alert-box"];
	const border = declarations => /^(\d+)px solid (#[0-9a-f]{3,6})$/i.exec(value(declarations, "border"));
	const [, timerWidth, timerBorder] = border(timer);
	const [, boxWidth, boxBorder] = border(box);
	assert.ok(Number(timerWidth) >= 1 && Number(boxWidth) >= 1);
	assert.ok(contrast(value(timer, "color"), value(timer, "background")) >= 4.5);
	assert.ok(contrast(value(box, "color"), value(box, "background")) >= 4.5);
	// The text is transparent over the warning box.
	assert.ok(contrast(value(rules[".leechblock-alert-text"], "color"), value(box, "background")) >= 4.5);
	assert.ok(contrast(timerBorder, value(timer, "background")) >= 3);
	assert.ok(contrast(boxBorder, value(box, "background")) >= 3);
	for (const host of hosts) {
		assert.ok(contrast(timerBorder, host) >= 3, `timer border on ${host}: ${contrast(timerBorder, host).toFixed(2)}`);
		assert.ok(contrast(boxBorder, host) >= 3, `warning border on ${host}: ${contrast(boxBorder, host).toFixed(2)}`);
	}
	// A shadow next to the border would sit between it and the host page.
	assert.equal(value(box, "box-shadow"), undefined);
});

test("negative control: the overlay colors before T-015 fail the border threshold on a dark page", () => {
	// Before T-015 both borders were 1px solid #000 around a white box.
	assert.ok(contrast("#000", "#121212") < 3);
	assert.ok(contrast("#000", "#fff") >= 3);
});

test("the warning icon is a neutral warning sign, not the original logo", () => {
	const { rules } = parseOverlay(read("content.css"));
	const background = value(rules[".leechblock-alert-icon"], "background");
	const url = /^transparent url\("data:image\/svg\+xml,([^"]+)"\) no-repeat 0 0 \/ 32px 32px$/.exec(background);
	assert.ok(url, "the icon must be an inline SVG data URL on a transparent background");
	const svg = decodeURIComponent(url[1]);
	assert.doesNotMatch(read("content.css"), /data:image\/png|base64/);
	assert.doesNotMatch(svg, /<image|<text|href=|<script|leechblock/i);
	assert.match(svg, /^<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg' viewBox='0 0 32 32'>/);
	const fills = [...svg.matchAll(/(?:fill|stroke)='(#[0-9a-f]{6})'/gi)].map(match => match[1].toLowerCase());
	const boxBackground = value(rules[".leechblock-alert-box"], "background");
	assert.deepEqual([...new Set(fills)].sort(), ["#7c4a03", boxBackground].sort());
	assert.ok(contrast("#7c4a03", boxBackground) >= 3, "warning sign against the warning background");
});
