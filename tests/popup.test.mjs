/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Static checks for the T-013 popup. tests/e2e/popup.mjs covers rendering and behavior.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const popupHtml = read("popup.html");
const popupJs = read("popup.js");
const catalogs = {
	en: JSON.parse(read("_locales/en/messages.json")),
	it: JSON.parse(read("_locales/it/messages.json")),
};

const ACTIONS = [
	["options", "popupOptions"],
	["lockdown", "popupLockdown"],
	["override", "popupOverride"],
	["stats", "popupStatistics"],
	["addSites", "popupAddSites"],
	["cancelOverride", "popupCancelOverride"],
	["resetRollover", "popupResetRollover"],
	["discardTime", "popupDiscardTime"],
	["onlineSupport", "popupOnlineSupport"],
];
const POPUP_KEYS = [
	...ACTIONS.map(([, key]) => key), "popupMainGroup", "popupMoreGroup", "popupActiveTabGroup", "popupActiveTabNote",
];

function bodyOf(html) {
	return /<body>([\s\S]*)<\/body>/.exec(html)[1];
}

test("popup.html keeps the nine action buttons in the documented order with their catalog keys", () => {
	const buttons = [...popupHtml.matchAll(/<button\b([^>]*)>/g)].map(match => {
		const attrs = match[1];
		return {
			id: /\bid="([^"]+)"/.exec(attrs)?.[1],
			type: /\btype="([^"]+)"/.exec(attrs)?.[1],
			key: /\bdata-i18n="([^"]+)"/.exec(attrs)?.[1],
		};
	});
	assert.deepEqual(buttons.map(({ id, key }) => [id, key]), ACTIONS);
	for (const { id, type } of buttons) {
		assert.equal(type, "button", `#${id} must stay a type="button" control`);
	}
});

test("popup.html uses the token stylesheet without legacy stylesheets, logo or visible branding", () => {
	assert.match(popupHtml, /<html\b[^>]*class="lb-ui"/);
	const stylesheets = [...popupHtml.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(match => /href="([^"]*)"/.exec(match[0])?.[1]);
	assert.deepEqual(stylesheets, ["/lb-ui.css", "/popup.css"]);
	assert.doesNotMatch(popupHtml, /themeLink|jquery-ui|ui-widget/);
	const body = bodyOf(popupHtml);
	assert.doesNotMatch(body, /<img\b|<svg\b|leechblock/i);
	// T-015: neutral placeholder title from the catalog until T-070 names the product (CP-3).
	assert.match(popupHtml, /<title data-i18n="actionTitle">Site blocking<\/title>/);
	assert.doesNotMatch(/<title\b[^>]*>[^<]*<\/title>/.exec(popupHtml)[0], /leechblock/i);
});

test("the two active-tab actions are described by the explanatory line", () => {
	const note = /<p\b[^>]*id="activeTabNote"[^>]*data-i18n="popupActiveTabNote"[^>]*>([^<]*)<\/p>/.exec(popupHtml);
	assert.ok(note, "popup.html must contain #activeTabNote bound to popupActiveTabNote");
	assert.equal(note[1], catalogs.en.popupActiveTabNote.message, "popup.html fallback note must match en.popupActiveTabNote");
	for (const id of ["resetRollover", "discardTime"]) {
		const button = new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`).exec(popupHtml)?.[0];
		assert.match(button, /aria-describedby="activeTabNote"/, `#${id} must reference #activeTabNote`);
	}
	const others = ACTIONS.map(([id]) => id).filter(id => !["resetRollover", "discardTime"].includes(id));
	for (const id of others) {
		const button = new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`).exec(popupHtml)?.[0];
		assert.doesNotMatch(button, /aria-describedby/, `#${id} does not act on the active tab`);
	}
});

test("popup strings exist in both catalogs, have no forced line breaks and follow the Italian glossary", () => {
	for (const key of POPUP_KEYS) {
		for (const lang of ["en", "it"]) {
			const message = catalogs[lang][key]?.message;
			assert.ok(typeof message === "string" && message.trim().length > 0, `${lang}.${key} must be a non-empty string`);
			assert.doesNotMatch(message, /\n/, `${lang}.${key} must not force a line break`);
			assert.doesNotMatch(message, /leechblock/i, `${lang}.${key} must not show the original brand`);
		}
		assert.doesNotMatch(catalogs.it[key].message, /Lista blocco|Permett|Permess|Lockdown|Rollover/i,
			`it.${key} must use the glossary terms`);
	}
	assert.doesNotMatch(catalogs.en.popupActiveTabNote.message, /if it has a time limit/i);
	assert.doesNotMatch(catalogs.it.popupActiveTabNote.message, /se ha un limite di tempo/i);
	assert.equal(catalogs.it.popupLockdown.message, "Blocco immediato");
	assert.equal(catalogs.it.popupOverride.message, "Sblocco temporaneo");
	assert.match(catalogs.it.popupCancelOverride.message, /Sblocco temporaneo/);
	assert.match(catalogs.it.popupResetRollover.message, /Riporto del tempo/);
});

test("popup.js opens the fork repository for support and keeps the base action messages", () => {
	assert.match(popupJs, /const SUPPORT_URL = "https:\/\/github\.com\/notgrvvvvv\/LeechBlockNG-chrome";/);
	assert.doesNotMatch(popupJs, /proginosko/);
	for (const id of ACTIONS.map(([id]) => id)) {
		assert.match(popupJs, new RegExp(`document\\.querySelector\\("#${id}"\\)\\.addEventListener\\("click", `));
	}
	assert.match(popupJs, /type: "override",\s*endTime: 0/);
	assert.match(popupJs, /type: "reset-rollover",/);
	assert.match(popupJs, /type: "discard-time",/);
});
