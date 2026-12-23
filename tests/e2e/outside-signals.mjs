/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// T-015 browser check: the warning before blocking, the second warning in the
// same document, the action title and the readability of the timer and the
// warning on light and dark host pages, also when the host page restyles every
// div. The real worker sends every message; only the one-second case sets the
// tab's remaining seconds before calling the engine's own checkWarning().

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { extensionUnderTest } from "./lib/extension-under-test.mjs";
import { playwrightCLI } from "./lib/playwright-session.mjs";
import { readPixels } from "./lib/token-pixels.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = fs.mkdtempSync(join(tmpdir(), "lbng-outside-signals-"));
const selfTest = process.argv.includes("--self-test");
// content.js before the T-015 fix: a second warning in one document throws.
const baseline = "4dcbcc0f4b1e6787f2d3a23b40e6dafe569a8bcc";
const catalogs = Object.fromEntries(["en", "it"].map(lang =>
	[lang, JSON.parse(fs.readFileSync(join(root, "_locales", lang, "messages.json"), "utf8"))]));
// Plain pages, and pages whose own stylesheet gives every div a background,
// a color, a border and padding, as some sites do.
const hosts = {
	light: { background: "#ffffff", color: "#14181d", scheme: "light" },
	dark: { background: "#121212", color: "#eeeeee", scheme: "dark" },
	"hostile-light": { background: "#ffffff", color: "#14181d", scheme: "light", plain: "light", div: { background: "#f4f4f4", color: "#14181d" } },
	"hostile-dark": { background: "#121212", color: "#eeeeee", scheme: "dark", plain: "dark", div: { background: "#121212", color: "#eeeeee" } },
};
const divRule = ({ background, color }) => `div { background-color: ${background}; color: ${color}; border: 3px solid red; padding: 20px; }`;
const commandKeys = Object.fromEntries(Object.entries(
	JSON.parse(fs.readFileSync(join(root, "manifest.json"), "utf8")).commands
).map(([name, { description }]) => [name, /^__MSG_(\w+)__$/.exec(description)[1]]));
const originalIcon = /url\(data:image\/png;base64,[^)]+\)/.exec(
	execFileSync("git", ["show", `${baseline}:content.css`], { cwd: root, encoding: "utf8" }))[0];
// measure() counts the samples the shared sampler takes on each border edge.
// The count mirrors this loop of strokeRatios(); if the loop changes, the
// counts can no longer be trusted and the run fails.
const samplerLoop = "for (let along = Math.ceil((start + inset) * scale); along < (end - inset) * scale; along++) {";
const samplerSource = fs.readFileSync(join(root, "tests", "e2e", "lib", "token-pixels.mjs"), "utf8");

// Copy the tracked extension files, as tests/e2e/popup.mjs does, and let
// edit() change the copy.
function variantBuild(name, edit) {
	const target = join(out, name);
	const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
		cwd: root, encoding: "utf8",
	}).split("\0");
	for (const file of new Set(files)) {
		if (!file || file.startsWith(".") || file.startsWith("tests/") || !fs.existsSync(join(root, file))) continue;
		fs.mkdirSync(dirname(join(target, file)), { recursive: true });
		fs.copyFileSync(join(root, file), join(target, file));
	}
	edit(target);
	return target;
}

// The working tree with content.js from before the fix.
const baselineContentBuild = () => variantBuild("baseline-content", target => {
	const before = execFileSync("git", ["show", `${baseline}:content.js`], { cwd: root });
	if (before.equals(fs.readFileSync(join(target, "content.js")))) throw new Error("content.js equals the baseline");
	fs.writeFileSync(join(target, "content.js"), before);
});

// content.css without the declarations that keep host div rules off the
// warning: the transparent backgrounds and the removed borders of the
// container, the icon and the text.
function withoutHostReset(css) {
	const edit = (selector, pattern, replacement) => {
		const match = new RegExp(`(\\${selector} \\{)([^}]*)(\\})`).exec(css);
		const body = match?.[2].replace(pattern, replacement);
		if (!match || body === match[2]) throw new Error(`${selector}: ${pattern} not found in content.css`);
		css = css.replace(match[0], match[1] + body + match[3]);
	};
	edit(".leechblock-alert-container", /\r?\n\tborder: none;/, "");
	edit(".leechblock-alert-icon", /\r?\n\tborder: none;/, "");
	edit(".leechblock-alert-icon", /background: transparent (url\("[^"]+"\)) no-repeat 0 0 \/ 32px 32px;/,
		"background-image: $1;\n\tbackground-repeat: no-repeat;\n\tbackground-size: 32px 32px;");
	edit(".leechblock-alert-text", /\r?\n\tborder: none;/, "");
	edit(".leechblock-alert-text", /\r?\n\tbackground: transparent;/, "");
	return css;
}

const unfixedCssBuild = () => variantBuild("unfixed-css", target => {
	const file = join(target, "content.css");
	fs.writeFileSync(file, withoutHostReset(fs.readFileSync(file, "utf8")));
});

async function runBrowser({ site, lang, scale, extension, mode }) {
	const profile = `${lang}-${scale}x${mode === "full" ? "" : `-${mode}`}`;
	const session = `lbng-signals-${profile}-${crypto.randomUUID().slice(0, 8)}`;
	const config = `${profile}.json`;
	const code = `${profile}.js`;
	const locale = lang === "en" ? "en-US" : "it-IT";
	fs.writeFileSync(join(out, config), JSON.stringify({
		browser: {
			browserName: "chromium",
			launchOptions: {
				channel: "chromium", executablePath: chromium.executablePath(), headless: true,
				args: [
					`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
					`--lang=${locale}`, `--accept-lang=${locale}`,
					"--force-color-profile=srgb", "--font-render-hinting=none",
					"--disable-sync", "--disable-background-networking", "--disable-quic",
					"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--proxy-server=http://127.0.0.1:9",
				],
			},
			contextOptions: { locale, viewport: { width: 1000, height: 800 }, deviceScaleFactor: scale },
		},
	}));
	const input = {
		site, lang, scale, out, mode, hosts, catalog: catalogs[lang], other: catalogs[lang === "en" ? "it" : "en"],
		commandKeys, originalIcon, selfTest: selfTest && mode === "full" && lang === "en" && scale === 1,
	};
	fs.writeFileSync(join(out, code), `async page => (${exercise})(page, ${JSON.stringify(input)}, ${readPixels})`);
	try {
		await playwrightCLI(out, session, "open", "about:blank", `--profile=${profile}`, `--config=${config}`);
		const { result } = await playwrightCLI(out, session, "run-code", `--filename=${code}`);
		return JSON.parse(result);
	} finally {
		await playwrightCLI(out, session, "close");
	}
}

// Serialized for playwright-cli and run against the unpacked extension.
async function exercise(page, { site, lang, scale, out, mode, hosts, catalog, other, commandKeys, originalIcon, selfTest }, readPixels) {
	const context = page.context();
	context.setDefaultTimeout(10000);
	const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 10000 });
	const origin = worker.url().replace(/\/[^/]+$/, "");
	const results = [];
	const errors = [];
	const externalRequests = new Set();
	const setName = "Reading & news";
	const sites = "127.0.0.1*/host";
	const iconInk = [0x7c, 0x4a, 0x03];
	// Insets along each border, in CSS pixels, clear of the 4px corner radius.
	// The timer is about 20px tall, so the default inset of 14 leaves its left
	// and right borders without samples.
	const insets = { timer: 6, alert: 14 };
	const check = (name, passed, detail = "") => results.push({ name, passed: Boolean(passed), detail });
	const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
	const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const renderIn = (source, key, substitutions) => source[key].message.replace(/\$(\d)/g, (_, n) => substitutions[n - 1]);
	const render = (key, substitutions) => renderIn(catalog, key, substitutions);
	const rgb = hex => `rgb(${hex.slice(1).match(/../g).map(part => parseInt(part, 16)).join(", ")})`;
	// background.js passes the set number when the set has no name.
	const unnamedLabel = "1";

	// A warning sentence from a catalog, with the seconds left free when needed.
	function warning(source, key, label) {
		const parts = source[key].message.split(/(\$[12])/).map(part =>
			part === "$1" ? escape(label) : part === "$2" ? "([1-9]\\d*)" : escape(part));
		return new RegExp(`^${parts.join("")}$`);
	}

	async function poll(probe, what, timeout = 10000) {
		const deadline = Date.now() + timeout;
		let last;
		do {
			last = await probe();
			if (last) return last;
			await sleep(50);
		} while (Date.now() < deadline);
		throw new Error(`Timed out waiting for ${what}`);
	}

	context.on("weberror", error => errors.push(error.error().message));
	context.on("console", entry => {
		if (entry.type() === "error") errors.push(entry.text());
	});
	context.on("request", request => {
		const url = request.url();
		if (url.startsWith(`${origin}/`) || url.startsWith(`${site}/`) || /^(data:|about:)/.test(url)) return;
		externalRequests.add(url);
	});

	// Clear storage once, then update options in place so time data keeps counting.
	async function saveOptions(options, clear = false) {
		await worker.evaluate(async ({ options, clear, sites }) => {
			if (clear) {
				const regexps = getRegExpSites(sites, false);
				for (const key of ["block", "allow", "refer", "keyword"]) options[`${key}RE1`] = regexps[key];
				await chrome.storage.local.clear();
			}
			await chrome.storage.local.set(options);
			retrieveOptions(!clear);
		}, { options, clear, sites });
		const expected = { ...options };
		await poll(() => worker.evaluate(expected => gGotOptions && Object.keys(expected).every(key =>
			JSON.stringify(gOptions[key]) === JSON.stringify(expected[key])), expected), "the worker to load the options");
	}

	async function tabId(url) {
		return poll(() => worker.evaluate(url => chrome.tabs.query({}).then(tabs =>
			tabs.find(tab => tab.url === url)?.id ?? null), url), `the tab of ${url}`);
	}

	async function openHost(kind) {
		const tab = await context.newPage();
		await tab.emulateMedia({ colorScheme: hosts[kind].scheme });
		await tab.bringToFront();
		const url = `${site}/host/${kind}`;
		await tab.goto(url);
		return { tab, id: await tabId(url) };
	}

	const alertText = tab => tab.locator(".leechblock-alert-text").evaluate(element => element.innerText);
	const alertShown = tab => tab.evaluate(() => {
		const container = document.querySelector(".leechblock-alert-container");
		return Boolean(container) && getComputedStyle(container).display === "flex"
			&& document.querySelector(".leechblock-alert-box").checkVisibility();
	});

	// Wait until the visible warning text matches, and return the last text seen.
	async function waitForWarning(tab, pattern, timeout = 10000) {
		let text = "";
		try {
			await poll(async () => {
				text = await alertShown(tab) ? await alertText(tab) : "";
				return pattern.test(text);
			}, "the warning", timeout);
			return { passed: true, text };
		} catch {
			return { passed: false, text };
		}
	}

	// Pixel contrast with the shared sampler: text against its own background,
	// borders against the host page outside and the fill inside, and the icon
	// ink against the surface right under it, which is the icon's own
	// background over the warning box.
	async function measure(tab, label, save) {
		await tab.evaluate(() => new Promise(requestAnimationFrame));
		const geometry = await tab.evaluate(insets => {
			const box = ({ left, top, right, bottom }) => ({ left, top, right, bottom });
			const textBox = element => {
				const range = document.createRange();
				range.selectNodeContents(element);
				return box(range.getBoundingClientRect());
			};
			const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
			const timer = document.querySelector(".leechblock-timer");
			const alert = document.querySelector(".leechblock-alert-box");
			const icon = document.querySelector(".leechblock-alert-icon");
			return {
				text: [
					{ id: "timer", rect: textBox(timer) },
					{ id: "alert", rect: textBox(document.querySelector(".leechblock-alert-text")) },
				],
				strokes: [["timer", timer], ["alert", alert]].map(([id, element]) => {
					const style = getComputedStyle(element);
					return {
						id, rect: box(element.getBoundingClientRect()), width: parseFloat(style.borderTopWidth),
						offset: 0, expected: rgb(style.borderTopColor), inset: insets[id],
					};
				}),
				icon: box(icon.getBoundingClientRect()),
				iconImage: getComputedStyle(icon).backgroundImage,
			};
		}, insets);
		// Samples per edge, counted as the strokeRatios() loop takes them.
		const count = (start, end, inset) => Math.max(0, Math.ceil((end - inset) * scale) - Math.ceil((start + inset) * scale));
		const samples = Object.fromEntries(geometry.strokes.map(({ id, rect, inset }) => [id, {
			top: count(rect.left, rect.right, inset), bottom: count(rect.left, rect.right, inset),
			left: count(rect.top, rect.bottom, inset), right: count(rect.top, rect.bottom, inset),
		}]));
		const capture = async css => {
			if (!css) return tab.screenshot({ caret: "hide", animations: "disabled", path: save });
			await tab.evaluate(css => {
				const style = document.createElement("style");
				style.id = "testCapture";
				style.textContent = css;
				document.documentElement.append(style);
			}, css);
			try {
				return await tab.screenshot({ caret: "hide", animations: "disabled" });
			} finally {
				await tab.evaluate(() => document.getElementById("testCapture").remove());
			}
		};
		const visible = await capture();
		const inkFree = await capture(".leechblock-timer, .leechblock-alert-text { -webkit-text-fill-color: transparent !important; }");
		// Remove only the sign, so the icon's own background stays in place.
		const iconFree = await capture(".leechblock-alert-icon { background-image: none !important; }");
		const pixels = await tab.evaluate(readPixels, {
			visible: visible.toString("base64"), background: inkFree.toString("base64"), scale,
			text: geometry.text, strokes: geometry.strokes, graphics: [],
		});
		const icon = await tab.evaluate(readPixels, {
			visible: visible.toString("base64"), background: iconFree.toString("base64"), scale,
			text: [], strokes: [], graphics: [{ rect: geometry.icon, ink: iconInk }],
		});
		const values = {
			"timer-text": pixels.text[0].ratio, "alert-text": pixels.text[1].ratio,
			"timer-border-outside": pixels.strokes[0].outer, "timer-border-inside": pixels.strokes[0].inner,
			"alert-border-outside": pixels.strokes[1].outer, "alert-border-inside": pixels.strokes[1].inner,
			"alert-icon": icon.graphics[0],
		};
		const thresholds = { "timer-text": 4.5, "alert-text": 4.5, "alert-icon": 3 };
		const failed = Object.entries(values).filter(([id, ratio]) => !(ratio >= (thresholds[id] ?? 3)));
		for (const [id, edges] of Object.entries(samples)) {
			if (Object.values(edges).some(number => number === 0)) failed.push([`${id}-border-samples`, 0]);
		}
		const neutralIcon = /^url\("data:image\/svg\+xml,/.test(geometry.iconImage) && !/image\/png|base64/i.test(geometry.iconImage);
		return { label, values, samples, failed, neutralIcon, iconImage: geometry.iconImage.slice(0, 40) };
	}

	const report = ({ values, samples, failed }) => JSON.stringify({
		...Object.fromEntries(Object.entries(values).map(([id, ratio]) => [id, Number(ratio.toFixed(2))])),
		samples, failed: failed.map(([id]) => id),
	});

	// The computed box of each overlay element. The border color is left out
	// when there is no border, and the text color for the container and the
	// icon, which show no text. Margins are auto and follow the text length.
	function overlayStyle(tab) {
		return tab.evaluate(() => Object.fromEntries([
			".leechblock-timer", ".leechblock-alert-container", ".leechblock-alert-box",
			".leechblock-alert-icon", ".leechblock-alert-text",
		].map(selector => {
			const style = getComputedStyle(document.querySelector(selector));
			const border = ["Top", "Right", "Bottom", "Left"].map(side => {
				const kind = style[`border${side}Style`];
				return `${style[`border${side}Width`]} ${kind}${kind === "none" ? "" : ` ${style[`border${side}Color`]}`}`;
			}).join(" / ");
			const entry = {
				background: style.backgroundColor, image: style.backgroundImage.slice(0, 40),
				border, padding: style.padding,
			};
			if (!/container|icon/.test(selector)) entry.color = style.color;
			return [selector, entry];
		})));
	}

	// The container, the icon and the text have no background or border of
	// their own, and the text keeps its color.
	const ownBox = styles => [".leechblock-alert-container", ".leechblock-alert-icon", ".leechblock-alert-text"]
		.every(selector => styles[selector].background === "rgba(0, 0, 0, 0)"
			&& styles[selector].border === "0px none / 0px none / 0px none / 0px none")
		&& styles[".leechblock-alert-text"].color === "rgb(20, 24, 29)";

	async function sheet(tab, css) {
		await tab.evaluate(css => {
			const style = document.createElement("style");
			style.className = "testMutation";
			style.textContent = css;
			document.documentElement.append(style);
		}, css);
	}

	const clearSheets = tab => tab.evaluate(() => document.querySelectorAll(".testMutation").forEach(style => style.remove()));

	function motionExceptions(tab) {
		return tab.evaluate(() => {
			const found = [];
			for (const element of document.querySelectorAll("[class^=leechblock-]")) {
				for (const pseudo of [null, "::before", "::after"]) {
					const style = getComputedStyle(element, pseudo);
					const times = [style.transitionDuration, style.transitionDelay, style.animationDuration, style.animationDelay];
					if (times.some(list => list.split(",").some(value => parseFloat(value) !== 0))
						|| style.animationName.split(",").some(name => name.trim() !== "none")) {
						found.push(`${element.className}${pseudo ?? ""}`);
					}
				}
			}
			return found;
		});
	}

	// The worker and an extension page resolve the same catalog, and the page titles.
	// getUILanguage() can differ in the region subtag between the two contexts
	// ("it" in the worker, "it-IT" in the page), so the messages are compared.
	async function checkLocale() {
		const probe = () => ({
			ui: chrome.i18n.getUILanguage(), messages: {
				uiLocale: chrome.i18n.getMessage("@@ui_locale"), lang: chrome.i18n.getMessage("htmlLang"),
				title: chrome.i18n.getMessage("actionTitle"),
				warning: chrome.i18n.getMessage("warningNamedSetMany", ["x", "2"]),
			},
		});
		const fromWorker = await worker.evaluate(probe);
		const popup = await context.newPage();
		try {
			await popup.goto(`${origin}/popup.html`);
			await popup.waitForFunction(title => document.title === title, catalog.actionTitle.message);
			const fromPage = await popup.evaluate(probe);
			check("locale/worker-matches-page", JSON.stringify(fromWorker.messages) === JSON.stringify(fromPage.messages)
				&& fromWorker.messages.lang === lang && [fromWorker.ui, fromPage.ui].every(ui => ui.split("-")[0] === lang)
				&& fromWorker.messages.warning === render("warningNamedSetMany", ["x", "2"]),
			JSON.stringify({ worker: fromWorker, page: fromPage }));
			const title = await popup.title();
			check("popup/title", title === catalog.actionTitle.message && !/leechblock/i.test(title), title);
		} finally {
			await popup.close();
		}
		const defaultTitle = await worker.evaluate(() => chrome.action.getTitle({}));
		check("action/default-title", defaultTitle === catalog.actionTitle.message, defaultTitle);
		// getManifest() returns resolved strings, so the catalog keys come from manifest.json.
		const commands = await worker.evaluate(() => chrome.commands.getAll());
		const declared = commands.filter(command => Object.hasOwn(commandKeys, command.name));
		const wrong = declared.filter(command => command.description !== catalog[commandKeys[command.name]].message);
		check("commands/localized", declared.length === Object.keys(commandKeys).length && wrong.length === 0,
			declared.map(command => command.description).join(" · "));
	}

	// The engine sets the per-tab title on each tick for the active tab. A
	// sentinel proves that the engine, not the manifest default, wrote it.
	async function checkTitleWithoutTimer() {
		const tab = await context.newPage();
		try {
			await tab.bringToFront();
			const url = `${site}/free`;
			await tab.goto(url);
			const id = await tabId(url);
			await worker.evaluate(id => chrome.action.setTitle({ tabId: id, title: "sentinel" }), id);
			const title = await poll(() => worker.evaluate(id => chrome.action.getTitle({ tabId: id })
				.then(title => title === "sentinel" ? null : title), id), "the engine title");
			check("action/title-without-timer", title === catalog.actionTitle.message, title);
		} finally {
			await tab.close();
		}
	}

	async function checkTitleWithTimer(tab, id, kind) {
		let seen = {};
		const matched = await poll(async () => {
			const timer = await tab.locator(".leechblock-timer").innerText();
			const title = await worker.evaluate(id => chrome.action.getTitle({ tabId: id }), id);
			seen = { timer, title };
			return /^\d{2}:\d{2}:\d{2}$/.test(timer) && title === render("actionTitleTimer", [timer]);
		}, "the title to show the timer value").catch(() => false);
		check(`action/title-with-timer/${kind}`, matched && !/leechblock/i.test(seen.title), JSON.stringify(seen));
	}

	const plainStyles = {};

	async function checkHost(kind) {
		const { tab, id } = await openHost(kind);
		const host = await tab.evaluate(() => getComputedStyle(document.body).backgroundColor);
		check(`host/${kind}/background`, host === rgb(hosts[kind].background), host);
		if (hosts[kind].div) {
			const hostDiv = await tab.locator(".host-div").evaluate(element => {
				const style = getComputedStyle(element);
				return `${style.backgroundColor} ${style.borderTopWidth} ${style.paddingTop}`;
			});
			check(`host/${kind}/div-rule-active`, hostDiv === `${rgb(hosts[kind].div.background)} 3px 20px`, hostDiv);
		}
		const named = warning(catalog, "warningNamedSetMany", setName);
		const first = await waitForWarning(tab, named);
		const seconds = Number(named.exec(first.text)?.[1]);
		check(`warning/${kind}/named-many`, first.passed && seconds > 1 && seconds <= 300
			&& !/leechblock/i.test(first.text), first.text);
		check(`warning/${kind}/not-other-language`, !warning(other, "warningNamedSetMany", setName).test(first.text), first.text);
		await tab.locator(".leechblock-timer").waitFor({ state: "visible" });
		await checkTitleWithTimer(tab, id, kind);
		for (const motion of ["no-preference", "reduce"]) {
			await tab.emulateMedia({ colorScheme: hosts[kind].scheme, reducedMotion: motion });
			const moving = await motionExceptions(tab);
			check(`motion/${kind}/${motion}`, moving.length === 0, moving.join(", "));
		}
		const styles = await overlayStyle(tab);
		check(`overlay/${kind}/own-box`, ownBox(styles), JSON.stringify(styles));
		if (hosts[kind].plain) {
			const plain = plainStyles[hosts[kind].plain];
			const differing = Object.keys(styles).filter(selector => JSON.stringify(styles[selector]) !== JSON.stringify(plain?.[selector]));
			check(`overlay/${kind}/same-as-${hosts[kind].plain}`, plain && differing.length === 0,
				JSON.stringify(Object.fromEntries(differing.map(selector => [selector, { [kind]: styles[selector], plain: plain?.[selector] }]))));
		} else {
			plainStyles[kind] = styles;
		}
		const result = await measure(tab, kind, `${out}/${lang}-${scale}x-${kind}.png`);
		check(`contrast/${kind}`, result.failed.length === 0, report(result));
		check(`icon/${kind}/neutral-warning-sign`, result.neutralIcon, result.iconImage);
		if (selfTest && !hosts[kind].plain) await contrastControls(tab, kind);
		return { tab, id };
	}

	// Injected defects that the contrast, sampling and icon assertions must catch.
	async function contrastControls(tab, kind) {
		const has = id => r => r.failed.some(([failed]) => failed === id);
		const mutants = [
			["timer-text-low-contrast", ".leechblock-timer { color: #e6e6e6 !important; }", has("timer-text")],
			["alert-text-low-contrast", ".leechblock-alert-text { color: #ecdcc0 !important; }", has("alert-text")],
			["icon-hidden", ".leechblock-alert-icon { background-image: none !important; }", has("alert-icon")],
			// Each edge must be sampled: a missing side border must fail.
			["timer-left-border-removed", ".leechblock-timer { border-left: none !important; }", has("timer-border-outside")],
			["timer-right-border-removed", ".leechblock-timer { border-right: none !important; }", has("timer-border-outside")],
			["alert-left-border-removed", ".leechblock-alert-box { border-left: none !important; }", has("alert-border-outside")],
		];
		if (kind === "dark") {
			// The style before T-015: black borders and a grey shadow on a white box.
			mutants.push(["original-timer-border", ".leechblock-timer { border-color: #000 !important; }", has("timer-border-outside")]);
			mutants.push(["original-alert-border", ".leechblock-alert-box { background: #fff !important; border: 1px solid #000 !important; box-shadow: 2px 2px 2px #888 !important; }",
				has("alert-border-outside")]);
			// The host's div background under the icon, as without the reset.
			mutants.push(["icon-on-host-background", ".leechblock-alert-icon { background-color: #121212 !important; }", has("alert-icon")]);
		} else {
			mutants.push(["original-alert-shadow", ".leechblock-alert-box { box-shadow: 2px 2px 2px #888 !important; }", has("alert-border-outside")]);
			// The icon before T-015 is the original logo, a PNG in content.css.
			mutants.push(["original-logo-icon", `.leechblock-alert-icon { background-image: ${originalIcon} !important; }`,
				r => !r.neutralIcon && has("alert-icon")(r)]);
		}
		for (const [name, css, detected] of mutants) {
			await sheet(tab, css);
			try {
				const result = await measure(tab, `${kind}-${name}`);
				check(`negative-control/${kind}/${name}`, detected(result), report(result));
			} finally {
				await clearSheets(tab);
			}
		}
	}

	// Puts another sentence in the visible warning and expects the real check
	// to reject it, then puts the engine's sentence back.
	async function textControls(tab, pattern, scope, mutants) {
		const setText = text => tab.locator(".leechblock-alert-text").evaluate((element, text) => {
			element.innerText = text;
		}, text);
		const original = await alertText(tab);
		for (const [name, text] of mutants) {
			await setText(text);
			const result = await waitForWarning(tab, pattern, 1000);
			check(`negative-control/text/${scope}/${name}`, !result.passed && result.text === text, result.text);
		}
		await setText(original);
		const restored = await waitForWarning(tab, pattern, 1000);
		check(`negative-control/text/${scope}/restored`, restored.passed, restored.text);
	}

	// A second, third and fourth warning in the same document (R3), and the
	// one-second sentences.
	async function checkRepeatedWarnings(tab, id, scope = "") {
		await tab.locator(".leechblock-alert-box").click();
		check(`${scope}repeat/dismissed`, !await alertShown(tab));
		// Raise the remaining time above the warning threshold so the engine re-arms
		// the warning, then lower the threshold again for an unnamed set.
		await saveOptions({ setName1: "", warnSecs: "10" });
		await poll(() => worker.evaluate(id => gTabs[id]?.warned === false, id), "the engine to re-arm the warning");
		await saveOptions({ warnSecs: "900" });
		const unnamed = warning(catalog, "warningUnnamedSetMany", unnamedLabel);
		const second = await waitForWarning(tab, unnamed, 6000);
		check(`${scope}repeat/second-warning-unnamed-many`, second.passed
			&& Number(unnamed.exec(second.text)?.[1]) > 1, second.text);
		if (scope) return;
		// The engine keeps the tab marked as warned once the page took the message.
		check("repeat/engine-delivered-second", await worker.evaluate(id => gTabs[id]?.warned === true, id));
		if (selfTest) {
			await textControls(tab, unnamed, "unnamed-many", [
				["named-label", render("warningUnnamedSetMany", [setName, "30"])],
				["named-key", render("warningNamedSetMany", [unnamedLabel, "30"])],
				["one-second-key", render("warningUnnamedSetOne", [unnamedLabel])],
				["other-language", renderIn(other, "warningUnnamedSetMany", [unnamedLabel, "30"])],
			]);
		}
		const forceOneSecond = () => worker.evaluate(id => {
			gTabs[id].warned = false;
			gTabs[id].secsLeft = 1;
			checkWarning(id);
		}, id);
		await forceOneSecond();
		const third = await waitForWarning(tab, new RegExp(`^${escape(render("warningUnnamedSetOne", [unnamedLabel]))}$`));
		check("repeat/third-warning-unnamed-one", third.passed, third.text);
		await saveOptions({ setName1: setName });
		await forceOneSecond();
		const namedOne = new RegExp(`^${escape(render("warningNamedSetOne", [setName]))}$`);
		const fourth = await waitForWarning(tab, namedOne);
		check("repeat/fourth-warning-named-one", fourth.passed, fourth.text);
		if (selfTest) {
			await textControls(tab, namedOne, "named-one", [
				["many-key", render("warningNamedSetMany", [setName, "1"])],
				["unnamed-key", render("warningUnnamedSetOne", [unnamedLabel])],
				["other-language", renderIn(other, "warningNamedSetOne", [setName])],
			]);
		}
	}

	await saveOptions({
		numSets: "1", setName1: setName, sites1: sites, limitMins1: "5", limitPeriod1: "3600",
		days1: [true, true, true, true, true, true, true], warnSecs: "900", warnImmediate: false,
		timerVisible: true, timerMaxHours: "", autoExportSync: false,
	}, true);
	if (mode === "baseline-content") {
		const { tab, id } = await openHost("light");
		const first = await waitForWarning(tab, warning(catalog, "warningNamedSetMany", setName));
		check("baseline-content/first-warning", first.passed, first.text);
		await checkRepeatedWarnings(tab, id, "baseline-content/");
		// The page received the engine's message, and showAlert() threw on it.
		// The engine then re-arms the warning, so the error repeats; there must
		// be no other error.
		const preFix = /^Error in event handler: TypeError: Cannot set properties of undefined \(setting 'innerText'\)\n\s+at showAlert \(chrome-extension:\/\/\w+\/content\.js:/;
		check("baseline-content/innertext-typeerror", errors.length > 0 && errors.every(error => preFix.test(error)),
			`${errors.length} errors: ${errors.join(" | ")}`);
		return results;
	}
	if (mode === "unfixed-css") {
		const { tab } = await openHost("hostile-dark");
		const first = await waitForWarning(tab, warning(catalog, "warningNamedSetMany", setName));
		check("unfixed-css/warning", first.passed, first.text);
		await tab.locator(".leechblock-timer").waitFor({ state: "visible" });
		const styles = await overlayStyle(tab);
		check("unfixed-css/own-box", ownBox(styles), JSON.stringify(styles));
		const result = await measure(tab, "unfixed-css", `${out}/unfixed-css-${lang}-${scale}x-hostile-dark.png`);
		check("unfixed-css/contrast", result.failed.length === 0, report(result));
		return results;
	}
	await checkLocale();
	await checkTitleWithoutTimer();
	const light = await checkHost("light");
	for (const kind of ["dark", "hostile-light", "hostile-dark"]) {
		const { tab } = await checkHost(kind);
		await tab.close();
	}
	await light.tab.bringToFront();
	await checkRepeatedWarnings(light.tab, light.id);
	await light.tab.screenshot({ path: `${out}/${lang}-${scale}x-light-repeated.png`, caret: "hide" });
	check("no-console-or-page-errors", errors.length === 0, errors.join(" | "));
	check("no-external-requests", externalRequests.size === 0, [...externalRequests].join(", "));
	return results;
}

const server = http.createServer((request, response) => {
	const kind = /^\/host\/([\w-]+)$/.exec(request.url)?.[1];
	if (request.url === "/favicon.ico") {
		response.writeHead(204).end();
		return;
	}
	response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
	const host = hosts[kind] ?? hosts.light;
	const style = host.div ? `<style>${divRule(host.div)}</style>` : "";
	// Host text sits at the bottom, away from the timer corner and the centered warning.
	const hostDiv = host.div ? `<div class="host-div" style="position:fixed;bottom:80px;left:0;right:0;text-align:center">Host div</div>` : "";
	response.end(`<!doctype html><html style="color-scheme:${host.scheme}"><head><title>Host ${kind ?? "free"}</title>${style}</head>
		<body style="margin:0;min-height:100vh;background:${host.background};color:${host.color}">
		<p style="position:fixed;bottom:24px;left:0;right:0;margin:0;text-align:center">Host page ${request.url}</p>${hostDiv}</body></html>`);
});
console.log(`Evidence: ${out}`);
await new Promise((resolve, reject) => {
	server.once("error", reject);
	server.listen(0, "127.0.0.1", resolve);
});
let passed = 0;
let failed = 0;
function record(name, ok, detail = "") {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? "PASS" : "FAIL"} [${name}]${detail ? ` — ${detail}` : ""}`);
}
record("sampler/edge-loop-unchanged", samplerSource.includes(samplerLoop), "tests/e2e/lib/token-pixels.mjs strokeRatios()");
try {
	const site = `http://127.0.0.1:${server.address().port}`;
	for (const lang of ["en", "it"]) {
		for (const scale of [1, 2]) {
			try {
				for (const result of await runBrowser({ site, lang, scale, extension: extensionUnderTest ?? root, mode: "full" })) {
					record(`${lang}/${scale}x/${result.name}`, result.passed, result.detail);
				}
			} catch (error) {
				record(`${lang}/${scale}x/driver`, false, error.message);
			}
		}
	}
	if (selfTest) {
		// The pre-fix content.js must fail the second warning, and only because
		// showAlert() throws on the message the engine sent.
		try {
			const results = await runBrowser({ site, lang: "en", scale: 1, extension: baselineContentBuild(), mode: "baseline-content" });
			const byName = Object.fromEntries(results.map(result => [result.name, result]));
			const first = byName["baseline-content/first-warning"];
			const dismissed = byName["baseline-content/repeat/dismissed"];
			const second = byName["baseline-content/repeat/second-warning-unnamed-many"];
			const typeError = byName["baseline-content/innertext-typeerror"];
			record("negative-control/baseline-content-js/first-warning-still-shown", first?.passed, first?.detail);
			record("negative-control/baseline-content-js/first-warning-dismissed", dismissed?.passed);
			record("negative-control/baseline-content-js/second-warning-detected", second && !second.passed && second.detail === "", second?.detail);
			record("negative-control/baseline-content-js/cause-is-innertext-typeerror", typeError?.passed, typeError?.detail.slice(0, 400));
		} catch (error) {
			record("negative-control/baseline-content-js/driver", false, error.message);
		}
		// Without the reset, the host's div rule paints under the text and the icon.
		try {
			const results = await runBrowser({ site, lang: "en", scale: 1, extension: unfixedCssBuild(), mode: "unfixed-css" });
			const byName = Object.fromEntries(results.map(result => [result.name, result]));
			const shown = byName["unfixed-css/warning"];
			const ownBox = byName["unfixed-css/own-box"];
			const contrast = byName["unfixed-css/contrast"];
			const failedIds = contrast ? JSON.parse(contrast.detail).failed : [];
			record("negative-control/unfixed-css/warning-shown", shown?.passed, shown?.detail);
			record("negative-control/unfixed-css/own-box-detected", ownBox && !ownBox.passed, ownBox?.detail);
			record("negative-control/unfixed-css/text-on-host-background-detected", failedIds.includes("alert-text"), contrast?.detail);
			record("negative-control/unfixed-css/icon-on-host-background-detected", failedIds.includes("alert-icon"), contrast?.detail);
		} catch (error) {
			record("negative-control/unfixed-css/driver", false, error.message);
		}
	}
} finally {
	await new Promise(resolve => server.close(resolve));
}
console.log(`${passed} passed, ${failed} failed. Screenshots and CLI logs: ${out}`);
process.exitCode = failed ? 1 : 0;
