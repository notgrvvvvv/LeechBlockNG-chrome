/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// T-104: the delay page offers an explicit exit that only closes the tab.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const BUTTON = /<button\b[^>]*\bid="lbDelayClose"[^>]*>([^<]*)<\/button>/g;

test("the close command is on the delay page only", () => {
	for (const page of ["blocked.html", "password.html"]) {
		const html = read(page);
		assert.equal(html.includes("lbDelayClose"), false, page);
		assert.equal(html.includes("delayedCloseTab"), false, page);
	}
	const html = read("delayed.html");
	const buttons = [...html.matchAll(BUTTON)];
	assert.equal(buttons.length, 1);
	const [tag, label] = buttons[0];
	assert.match(tag, /\btype="button"/);
	assert.match(tag, /\bclass="block-command"/);
	assert.match(tag, /\bdata-i18n="delayedCloseTab"/);
	assert.equal(label, "Close this tab");
	// The waiting stays the primary path: no initial focus, no default action.
	assert.doesNotMatch(tag, /\b(autofocus|tabindex|lb-button--primary)\b/);
	assert.doesNotMatch(html, /<form\b/);
	// Placed after the countdown, the interruption box and the custom message.
	for (const id of ["lbCountdownText", "lbDelayInterruption", "lbCustomMsgDiv"]) {
		assert.ok(html.indexOf(`id="${id}"`) < html.indexOf('id="lbDelayClose"'), id);
	}
	assert.ok(html.indexOf('id="lbDelayClose"') < html.indexOf("</main>"));
});

test("both catalogs name the close command with glossary-consistent wording", () => {
	const en = JSON.parse(read("_locales/en/messages.json"));
	const it = JSON.parse(read("_locales/it/messages.json"));
	assert.equal(en.delayedCloseTab?.message, "Close this tab");
	assert.equal(it.delayedCloseTab?.message, "Chiudi questa scheda");
});

test("the close command style adds no animation or transition", () => {
	const css = read("block.css");
	const rule = css.match(/\n\.block-command \{([^}]*)\}/);
	assert.ok(rule, "missing .block-command rule");
	assert.doesNotMatch(rule[1], /\b(animation|transition|transform)\b/);
	assert.match(rule[1], /color: var\(--accent-text\)/);
	assert.match(rule[1], /text-decoration: underline/);
});

function loadDelayPage(info, { withButton = true, focused = true, deferred = false, protocol = "chrome-extension:" } = {}) {
	const elements = {};
	if (withButton) elements.lbDelayClose = {};
	elements.lbDelaySeconds = {};
	const requests = [];
	const timer = { cleared: [], timeouts: [] };
	let next = 1;
	let answer;
	const context = {
		document: {
			title: "",
			location: {},
			getElementById: id => elements[id] ?? null,
			hasFocus: () => focused,
		},
		location: { protocol, reload() {} },
		applyTheme() {},
		chrome: { runtime: { sendMessage(message) {
			requests.push(message);
			if (message.type === "blocked") return { then: receive => deferred ? answer = receive : receive(info) };
		} } },
		window: {
			setInterval(handler, _, countdown) {
				const id = next++;
				timer.tick = () => handler(countdown);
				timer.id = id;
				return id;
			},
			clearInterval(id) { timer.cleared.push(id); },
			setTimeout(handler) { timer.timeouts.push(handler); },
		},
	};
	const file = path.join(ROOT, "blocked.js");
	vm.runInNewContext(fs.readFileSync(file, "utf8"), context, { filename: file });
	return { elements, requests, timer, answer: () => answer(info), navigation: context.document.location };
}

test("clicking close sends only close and stops the countdown before it completes", () => {
	const { elements, requests, timer } = loadDelayPage({ delaySecs: 2, blockedURL: "https://example.com/", blockedSet: 1 });
	assert.equal(typeof elements.lbDelayClose.onclick, "function");
	timer.tick();
	assert.equal(elements.lbDelaySeconds.innerText, 1);
	elements.lbDelayClose.onclick();
	assert.deepEqual(timer.cleared, [timer.id]);
	assert.deepEqual(requests.map(message => message.type), ["blocked", "close"]);
	assert.equal(JSON.stringify(requests[1]), JSON.stringify({ type: "close" }));
});

test("close works without block info and after an interruption", () => {
	const missing = loadDelayPage(undefined);
	missing.elements.lbDelayClose.onclick();
	assert.deepEqual(missing.requests.map(message => message.type), ["blocked", "close"]);

	// A page without focus interrupts the countdown on its next tick.
	const interrupted = loadDelayPage({ delaySecs: 4, delayCancel: true }, { focused: false });
	interrupted.timer.tick();
	assert.deepEqual(interrupted.timer.cleared, [interrupted.timer.id]);
	assert.equal(interrupted.elements.lbDelaySeconds.innerText, 4);
	interrupted.elements.lbDelayClose.onclick();
	assert.deepEqual(interrupted.requests.map(message => message.type), ["blocked", "close"]);
});

test("pages without the close command get no close handler", () => {
	const { requests } = loadDelayPage({ delaySecs: 2 }, { withButton: false });
	assert.deepEqual(requests.map(message => message.type), ["blocked"]);
});

test("external custom pages get no close handler even with the same ID", () => {
	const { elements, requests } = loadDelayPage({ delaySecs: 2 }, { protocol: "https:" });
	assert.equal(elements.lbDelayClose.onclick, undefined);
	assert.deepEqual(requests.map(message => message.type), ["blocked"]);
});

test("close used before the block info arrives keeps the countdown from starting", () => {
	const { elements, requests, timer, answer } = loadDelayPage({ delaySecs: 2 }, { deferred: true });
	elements.lbDelayClose.onclick();
	answer();
	assert.equal(timer.id, undefined);
	assert.equal(elements.lbDelaySeconds.innerText, undefined);
	assert.deepEqual(requests.map(message => message.type), ["blocked", "close"]);
});

test("close also stops the automatic retry of the blocked address", () => {
	const info = { delaySecs: 60, reloadSecs: 1, blockedURL: "https://example.com/" };
	// Control: without close, the retry navigates to the blocked address.
	const waiting = loadDelayPage(info);
	assert.equal(waiting.timer.timeouts.length, 1);
	waiting.timer.timeouts[0]();
	assert.equal(waiting.navigation.href, "https://example.com/");

	const closing = loadDelayPage(info);
	closing.elements.lbDelayClose.onclick();
	closing.timer.timeouts[0]();
	assert.equal(closing.navigation.href, undefined);
	assert.deepEqual(closing.requests.map(message => message.type), ["blocked", "close"]);
});
