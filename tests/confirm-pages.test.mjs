/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const catalogs = ["en", "it"].map(lang => JSON.parse(read(`_locales/${lang}/messages.json`)));
const pages = ["lockdown", "override"];

// Loads override.js with inert DOM and extension stubs. Stored options never
// load, so a test sets gOptions itself. Every element is visible (not hidden).
function loadOverride(catalog, source = read("override.js"), sent = []) {
	const element = { addEventListener() {}, hidden: false };
	const context = vm.createContext({
		chrome: {
			i18n: {
				getMessage: (key, substitutions = []) => catalog[key].message
					.replace(/\$(\d)/g, (_, index) => [substitutions].flat()[index - 1]),
			},
			runtime: { sendMessage: message => sent.push(structuredClone(message)) },
			storage: { local: { get: () => new Promise(() => {}) }, onChanged: { addListener() {} } },
		},
		document: { getElementById: () => element, querySelectorAll: () => [] },
		window: { setInterval() {} },
		Date: class extends Date { static now() { return 1_000_000_000_000; } },
	});
	vm.runInContext(source, context);
	return (options, run) => {
		if (options) vm.runInContext(`gOptions = ${JSON.stringify(options)}`, context);
		return run(context);
	};
}

test("override activation needs the access flag, not only a visible confirmation form", () => {
	const sent = [];
	const withOptions = loadOverride(catalogs[0], undefined, sent);
	const submit = { preventDefault() {} };
	assert.doesNotThrow(() => withOptions(null, page => page.activateOverride(submit)), "Activation before options load");
	const options = { clockOffset: 0, orln: "", orlp: "", orc: false };
	withOptions(options, page => {
		vm.runInContext("gPresetMins = '15'", page);
		page.activateOverride(submit);
	});
	assert.deepEqual(sent, [], "A visible form without a passed access check must not activate");
	// Control: the same call activates once the flag is set, so the check above can fail.
	withOptions(options, page => {
		vm.runInContext("gAccessConfirmed = true", page);
		page.activateOverride(submit);
	});
	assert.deepEqual(sent, [{ type: "override", endTime: 1_000_000_000 + 900 }, { type: "close" }]);
});

test("override count sentences pick the zero, one or many form in both languages", () => {
	const expected = {
		en: {
			remaining: [
				["86400", 0, "After this, you’ll have no overrides left today."],
				["3600", 1, "After this, you’ll have 1 override left this hour."],
				["604800", 2, "After this, you’ll have 2 overrides left this week."],
				["86400", 11, "After this, you’ll have 11 overrides left today."],
			],
			limit: [
				["3600", "1", "You’ve reached the limit of 1 override this hour."],
				["86400", "4", "You’ve reached the limit of 4 overrides today."],
				["604800", "21", "You’ve reached the limit of 21 overrides this week."],
			],
		},
		it: {
			remaining: [
				["86400", 0, "Dopo questo non avrai altri Sblocchi temporanei oggi."],
				["3600", 1, "Dopo questo ti resterà 1 Sblocco temporaneo in quest’ora."],
				["604800", 2, "Dopo questo ti resteranno 2 Sblocchi temporanei questa settimana."],
				["86400", 11, "Dopo questo ti resteranno 11 Sblocchi temporanei oggi."],
			],
			limit: [
				["3600", "1", "Hai raggiunto il limite di 1 Sblocco temporaneo in quest’ora."],
				["86400", "4", "Hai raggiunto il limite di 4 Sblocchi temporanei oggi."],
				["604800", "21", "Hai raggiunto il limite di 21 Sblocchi temporanei questa settimana."],
			],
		},
	};
	for (const [index, lang] of ["en", "it"].entries()) {
		const withOptions = loadOverride(catalogs[index]);
		for (const [orlp, count, sentence] of expected[lang].remaining) {
			assert.equal(withOptions({ orlp }, page => page.remainingMessage(count)), sentence, `${lang} remaining ${count}`);
		}
		for (const [orlp, orln, sentence] of expected[lang].limit) {
			assert.equal(withOptions({ orlp, orln }, page => page.limitReachedMessage()), sentence, `${lang} limit ${orln}`);
		}
	}
	for (const catalog of catalogs) {
		assert.equal(catalog.confirmRemaining, undefined, "The count-agnostic remaining sentence is gone");
		assert.equal(catalog.confirmLimitReached, undefined, "The count-agnostic limit sentence is gone");
	}
});

test("negative control: without count selection the zero and one sentences change", () => {
	const original = read("override.js");
	const source = original.replace(/\tif \((?:count|limit) === [01]\)[^\n]*\n/g, "");
	assert.equal(original.length - source.length > 0, true, "The selection branches were removed");
	const withOptions = loadOverride(catalogs[1], source);
	assert.equal(withOptions({ orlp: "86400" }, page => page.remainingMessage(0)),
		"Dopo questo ti resteranno 0 Sblocchi temporanei oggi.");
	assert.equal(withOptions({ orlp: "3600", orln: "1" }, page => page.limitReachedMessage()),
		"Hai raggiunto il limite di 1 Sblocchi temporanei in quest’ora.");
});

test("confirmation pages localize visible copy and dynamic consequences in both catalogs", () => {
	const sources = pages.flatMap(page => [read(`${page}.html`), read(`${page}.js`)]);
	const keys = new Set(sources.flatMap(source =>
		[...source.matchAll(/(?:data-i18n(?:-aria-label)?="([^"]+)"|"(confirm[A-Z][A-Za-z]+|passwordIncorrect)")/g)]
			.map(match => match[1] ?? match[2])
	));
	for (const key of keys) {
		for (const catalog of catalogs) {
			assert.ok(catalog[key]?.message, key);
		}
		const placeholders = catalog => catalog[key].message.match(/\$\d+|\{\w+\}/g)?.sort() ?? [];
		assert.deepEqual(placeholders(catalogs[0]), placeholders(catalogs[1]), key);
	}
	const italian = catalogs[1];
	assert.equal(italian.popupLockdown.message, "Blocco immediato");
	assert.equal(italian.popupOverride.message, "Sblocco temporaneo");
	assert.equal(italian.confirmNumberedSet.message, "Gruppo di blocco $1");
	for (const key of keys) assert.doesNotMatch(italian[key].message, /\bLockdown\b|Lista blocco|\bPermetti\b/i, key);
});

for (const page of pages) {
	test(`${page} uses native controls with the token stylesheet and no legacy page dependencies`, () => {
		const html = read(`${page}.html`);
		const js = read(`${page}.js`);
		assert.match(html, /class="lb-ui"/);
		assert.match(html, /href="\/lb-ui\.css"/);
		assert.match(html, /src="\/i18n\.js"/);
		assert.match(html, /aria-live="polite"/);
		assert.match(html, /role="alert"/);
		assert.match(js, /\bapplyTheme\(/);
		assert.doesNotMatch(html, /jquery|ui-widget|themeLink|options\.css|<title>LeechBlock/i);
		assert.doesNotMatch(js, /\$\(|\.innerHTML\s*=/);
	});
}
