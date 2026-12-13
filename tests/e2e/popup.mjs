/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Real-browser check for the T-013 popup (DEVELOPMENT.md, "Popup").

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { backgroundGeometry, componentStyle, referenceRatio, tokenContract } from "./lib/token-contract.mjs";
import { readPixels } from "./lib/token-pixels.mjs";
import { inspectStyles } from "./lib/token-styles.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const baseCommit = "e88ef65427ade4f7b14703325500c0ede975ca1b";
const selfTest = process.argv.includes("--self-test");
const out = fs.mkdtempSync(join(tmpdir(), "lbng-popup-"));
const forkSupport = "https://github.com/notgrvvvvv/LeechBlockNG-chrome";
const baseSupport = "https://www.proginosko.com/leechblock/support/";
const popupWidth = 340;
const maxPopupHeight = 600;
const catalogs = Object.fromEntries(["en", "it"].map(lang =>
	[lang, JSON.parse(fs.readFileSync(join(root, "_locales", lang, "messages.json"), "utf8"))]));
const actions = [
	{ id: "options", key: "popupOptions", page: "options.html", spec: "primary" },
	{ id: "lockdown", key: "popupLockdown", page: "lockdown.html" },
	{ id: "override", key: "popupOverride", page: "override.html" },
	{ id: "stats", key: "popupStatistics", page: "stats.html" },
	{ id: "addSites", key: "popupAddSites", page: "add-sites.html" },
	{ id: "cancelOverride", key: "popupCancelOverride", message: { type: "override", endTime: 0 } },
	{ id: "resetRollover", key: "popupResetRollover", message: { type: "reset-rollover" } },
	{ id: "discardTime", key: "popupDiscardTime", message: { type: "discard-time" } },
	{ id: "onlineSupport", key: "popupOnlineSupport", support: true, spec: "link" },
];
const ids = actions.map(action => action.id);
const groups = [
	{ key: "popupMainGroup", ids: ["options", "lockdown", "override", "stats"] },
	{ key: "popupMoreGroup", ids: ["addSites", "cancelOverride"] },
	{ key: "popupActiveTabGroup", ids: ["resetRollover", "discardTime"] },
];
const scenarios = [
	{ theme: "light", system: "dark", effective: "light" },
	{ theme: "dark", system: "light", effective: "dark" },
	{ theme: "auto", system: "light", effective: "light" },
	{ theme: "auto", system: "dark", effective: "dark" },
];
// UI-28 keeps only the short card shadow. T-013 fixes its dark color, the
// color of the long shadow in the dark --elev-raised (DEVELOPMENT.md).
const cardShadow = { light: "0 2px 4px rgba(20,24,29,.08)", dark: "0 2px 4px rgba(0,0,0,.6)" };
// Provisional UI-28 alternative for dark: only the top highlight line of
// --elev-raised. Injected for the screenshots, never part of the product.
const darkAlternative = "html.lb-ui .popup-group { box-shadow: inset 0 1px 0 rgba(255,255,255,.08) !important; }";
const measurements = [];
let fixture = "";
let passes = 0;
let failures = 0;

function result(name, issues, summary = "") {
	return { name, passed: issues.length === 0, detail: [summary, ...issues].filter(Boolean).join(" | ") };
}

function report(scope, { name, passed, detail }) {
	if (passed) passes++;
	else failures++;
	console.log(`${passed ? "PASS" : "FAIL"} [${scope}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function attempt(name, fn) {
	try {
		return await fn();
	} catch (error) {
		return [result(name, [String(error?.stack ?? error)])];
	}
}

// ---------------------------------------------------------------- builds

function copyJQueryUI(target) {
	const source = join(root, "jquery-ui");
	if (!fs.existsSync(source)) throw new Error(`Missing jquery-ui directory at ${source} (see DEVELOPMENT.md)`);
	fs.cpSync(source, join(target, "jquery-ui"), { recursive: true });
}

function copyWorkingTree(name, mutations = {}) {
	const target = join(out, name);
	const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
		cwd: root, encoding: "utf8",
	}).split("\0");
	for (const file of new Set(files)) {
		if (!file || file.startsWith(".") || file.startsWith("tests/") || !fs.existsSync(join(root, file))) continue;
		fs.mkdirSync(dirname(join(target, file)), { recursive: true });
		fs.copyFileSync(join(root, file), join(target, file));
	}
	for (const [file, mutate] of Object.entries(mutations)) {
		const before = fs.readFileSync(join(target, file), "utf8");
		const after = mutate(before);
		if (after === before) throw new Error(`The ${name} mutation left ${file} unchanged`);
		fs.writeFileSync(join(target, file), after);
	}
	copyJQueryUI(target);
	return target;
}

function extractCommit(commit, name) {
	const target = join(out, name);
	const archive = join(out, `${name}.tar`);
	fs.mkdirSync(target, { recursive: true });
	execFileSync("git", ["archive", "--format=tar", "-o", archive, commit], { cwd: root });
	// Use the system bsdtar on Windows: a GNU tar earlier on PATH reads "C:" as a host.
	const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
	execFileSync(tar, ["-xf", archive, "-C", target]);
	fs.unlinkSync(archive);
	copyJQueryUI(target);
	return target;
}

async function startFixture() {
	const server = http.createServer((request, response) => {
		response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
		response.end(`<!doctype html><html><head><title>Fixture</title></head><body><p>Fixture ${request.url}</p></body></html>`);
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	return server;
}

// ---------------------------------------------------------------- browser

async function launch(extension, { name, lang = "en", scale = 1, support = forkSupport }) {
	const locale = lang === "it" ? "it-IT" : "en-US";
	const context = await chromium.launchPersistentContext(join(out, `profile-${name}`), {
		channel: "chromium",
		headless: true,
		locale,
		deviceScaleFactor: scale,
		viewport: { width: popupWidth, height: maxPopupHeight },
		args: [
			`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
			`--lang=${lang}`, `--accept-lang=${locale}`,
			"--force-color-profile=srgb", "--font-render-hinting=none",
			// A large virtual screen lets the real popup take its preferred size.
			"--window-size=1400,1200", "--screen-info={1600x1300}",
			"--disable-sync", "--disable-background-networking", "--disable-quic",
			"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--proxy-server=http://127.0.0.1:9",
		],
	});
	context.setDefaultTimeout(10000);
	const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 15000 });
	const origin = `chrome-extension://${new URL(worker.url()).host}`;
	const session = { context, worker, origin, lang, scale, name, support, errors: [], csp: [], requests: [], helper: null };
	const isPopup = url => url?.startsWith(`${origin}/popup.html`);
	context.on("console", message => {
		if (message.type() === "error" && isPopup(message.page()?.url())) session.errors.push(`console error: ${message.text()}`);
	});
	context.on("weberror", error => {
		if (isPopup(error.page()?.url())) session.errors.push(`page error: ${error.error().message}`);
	});
	context.on("request", request => {
		const url = request.url();
		if (url.startsWith(`${origin}/`) || url.startsWith(`${fixture}/`) || /^(data|about|blob):/.test(url)) return;
		// The support action opens its address in a new tab by design.
		if (url === support) return;
		session.requests.push(url);
	});
	await context.exposeBinding("popupReportCsp", (_source, detail) => session.csp.push(detail));
	return session;
}

// Runs in each popup tab before its scripts. "record" replaces the APIs the
// actions call with recorders that return the requested tabs.query branch.
function instrument({ mode, query }) {
	if (location.protocol !== "chrome-extension:" || location.pathname !== "/popup.html") return;
	document.addEventListener("securitypolicyviolation", event =>
		window.popupReportCsp(`${event.effectiveDirective} ${event.blockedURI}`));
	// The wrapper adds its callback to the storage promise before the popup
	// does, then waits one more task, so it resolves after applyTheme runs.
	const reads = [];
	for (const area of [chrome.storage.local, chrome.storage.sync]) {
		const get = area.get.bind(area);
		area.get = (...args) => {
			const promise = get(...args);
			if ([args[0]].flat().includes("theme")) reads.push(promise.then(() => new Promise(resolve => setTimeout(resolve))));
			return promise;
		};
	}
	// Resolves false when the popup never reads its theme, for example after
	// a script error, so the check reports it instead of waiting forever.
	window.popupThemeRead = async () => {
		const deadline = Date.now() + 3000;
		while (!reads.length) {
			if (Date.now() > deadline) return false;
			await new Promise(resolve => setTimeout(resolve, 10));
		}
		await Promise.all(reads);
		return true;
	};
	if (mode !== "record") return;
	window.popupCalls = [];
	const record = (name, value) => (...args) => {
		window.popupCalls.push([name, JSON.parse(JSON.stringify(args))]);
		return value();
	};
	chrome.tabs.query = record("tabs.query", () => query === "error" ? Promise.reject(new Error("fixture"))
		: Promise.resolve(query === "existing" ? [{ id: 7, windowId: 3 }] : []));
	chrome.tabs.update = record("tabs.update", () => Promise.resolve({}));
	chrome.tabs.create = record("tabs.create", () => Promise.resolve({}));
	chrome.windows.update = record("windows.update", () => Promise.resolve({}));
	chrome.runtime.sendMessage = record("runtime.sendMessage", () => Promise.resolve());
	window.close = record("window.close", () => undefined);
}

async function setTheme(session, theme) {
	await session.worker.evaluate(theme => chrome.storage.local.set({ theme }), theme === "auto" ? "" : theme);
}

async function settle(page) {
	await page.evaluate(async () => {
		await new Promise(requestAnimationFrame);
		await Promise.race([
			Promise.allSettled(document.getAnimations().map(animation => animation.finished)),
			new Promise(resolve => setTimeout(resolve, 2000)),
		]);
		await new Promise(requestAnimationFrame);
	});
}

async function popupPage(session, { theme = "light", system = "light", reduced = "no-preference", mode = "observe", query = "none" } = {}) {
	await setTheme(session, theme);
	const page = await session.context.newPage();
	await page.addInitScript(instrument, { mode, query });
	await page.emulateMedia({ colorScheme: system, reducedMotion: reduced });
	await page.goto(`${session.origin}/popup.html`);
	if (!await page.evaluate(() => window.popupThemeRead())) session.errors.push("the popup did not read its stored theme");
	await page.evaluate(() => document.fonts.ready.then(() => {}));
	await settle(page);
	return page;
}

// Match the tab to the popup's preferred size: 340px wide, content height.
async function fitViewport(page) {
	await page.setViewportSize({ width: popupWidth, height: 100 });
	const height = await page.evaluate(() => document.documentElement.scrollHeight);
	await page.setViewportSize({ width: popupWidth, height: Math.min(height, maxPopupHeight) });
	return height;
}

async function addStyle(page, css) {
	await page.evaluate(css => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
	}, css);
}

async function removeStyles(page, count) {
	await page.evaluate(count => { document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, -count); }, count);
}

async function keyboardFocus(page, id) {
	await page.evaluate(id => {
		// Start just before the target in sequential focus order, then press Tab.
		const target = document.getElementById(id);
		const anchor = document.createElement("span");
		anchor.id = "keyboard-start";
		anchor.tabIndex = Math.max(0, target.tabIndex);
		anchor.style.cssText = "position:fixed;top:0;left:0;opacity:0";
		target.before(anchor);
		anchor.focus({ preventScroll: true });
	}, id);
	await page.keyboard.press("Tab");
	await page.evaluate(() => document.getElementById("keyboard-start").remove());
	if (!await page.evaluate(id => {
		const element = document.getElementById(id);
		return element === document.activeElement && element.matches(":focus-visible");
	}, id)) {
		throw new Error(`Keyboard focus did not reach #${id}`);
	}
}

async function applyState(page, id, state) {
	await page.mouse.move(2, 2);
	await page.evaluate(() => document.activeElement?.blur());
	if (state.includes("focus")) await keyboardFocus(page, id);
	if (state.includes("hover")) {
		await page.locator(`#${id}`).hover();
		if (!await page.locator(`#${id}`).evaluate(element => element.matches(":hover"))) throw new Error(`Hover missed #${id}`);
	}
	await settle(page);
}

function normalizeCalls(calls, origin) {
	return JSON.stringify(calls).replaceAll(origin, "<extension>");
}

function expectedCalls(action, branch, origin, support) {
	if (action.page) {
		const url = `${origin}/${action.page}`;
		return branch === "existing"
			? [["tabs.query", [{ url }]], ["tabs.update", [7, { active: true }]], ["windows.update", [3, { focused: true }]], ["window.close", []]]
			: [["tabs.query", [{ url }]], ["tabs.create", [{ url }]], ["window.close", []]];
	}
	if (action.message) return [["runtime.sendMessage", [action.message]], ["window.close", []]];
	return [["tabs.create", [{ url: support }]], ["window.close", []]];
}

async function recordedCalls(page) {
	await page.waitForFunction(() => window.popupCalls.some(([name]) => name === "window.close"), null, { timeout: 2000 })
		.catch(() => {});
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
	return page.evaluate(() => window.popupCalls.splice(0));
}

function errorsResult(session) {
	return result("no console errors, CSP violations or requests outside the extension",
		[...session.errors, ...session.csp.map(detail => `CSP ${detail}`), ...session.requests.map(url => `request ${url}`)]);
}

// ---------------------------------------------------------------- structure

function readStructure() {
	const visible = element => {
		const box = element?.getBoundingClientRect();
		return Boolean(box?.width && box.height && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
	};
	const controls = Object.fromEntries([...document.querySelectorAll("button")].map(button => [button.id, {
		tag: button.localName, type: button.type, visible: visible(button),
		text: button.innerText.replace(/\s+/g, " ").trim(), breaks: button.querySelectorAll("br").length,
		describedBy: button.getAttribute("aria-describedby"),
	}]));
	const note = document.getElementById("activeTabNote");
	return {
		htmlClass: document.documentElement.className, lang: document.documentElement.lang,
		stylesheets: [...document.styleSheets].map(sheet => sheet.href?.replace(location.origin, "")),
		themeLink: Boolean(document.getElementById("themeLink")),
		artwork: document.querySelectorAll("img, svg, picture, object, embed, canvas").length,
		bodyText: document.body.innerText,
		controls, buttonCount: document.querySelectorAll("button").length,
		note: note && { text: note.innerText.replace(/\s+/g, " ").trim(), visible: visible(note) },
		groups: [...document.querySelectorAll('[role="group"]')].map(group => ({
			label: group.getAttribute("aria-label"), ids: [...group.querySelectorAll("button")].map(button => button.id),
		})),
	};
}

async function accessibility(page) {
	const cdp = await page.context().newCDPSession(page);
	try {
		const { root: documentNode } = await cdp.send("DOM.getDocument", { depth: 0 });
		const nodes = {};
		for (const id of [...ids, "activeTabNote"]) {
			const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: documentNode.nodeId, selector: `#${id}` });
			if (!nodeId) continue;
			const tree = await cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
			const node = tree.nodes.find(candidate => !candidate.ignored) ?? tree.nodes[0];
			nodes[id] = { role: node?.role?.value, name: node?.name?.value, description: node?.description?.value };
		}
		return nodes;
	} finally {
		await cdp.detach();
	}
}

async function structureChecks(session, { inject } = {}) {
	const page = await popupPage(session);
	try {
		if (inject) await inject(page);
		const lang = session.lang;
		const strings = catalogs[lang];
		const english = catalogs.en;
		const data = await page.evaluate(readStructure);
		const ax = await accessibility(page);
		const results = [];
		const presence = [];
		for (const id of ids) {
			const control = data.controls[id];
			if (!control) presence.push(`#${id} missing`);
			else if (control.type !== "submit" && control.type !== "button") presence.push(`#${id} is ${control.tag}`);
			else if (control.type !== "button") presence.push(`#${id} type ${control.type}`);
			else if (!control.visible) presence.push(`#${id} not visible`);
		}
		if (data.buttonCount !== ids.length) presence.push(`${data.buttonCount} buttons`);
		results.push(result("nine actions present and visible", presence, `${ids.length - presence.length} of ${ids.length}`));
		const labels = [];
		for (const { id, key } of actions) {
			const text = data.controls[id]?.text;
			const expected = strings[key].message;
			if (text !== expected) labels.push(`#${id} "${text}" ≠ ${lang}.${key} "${expected}"`);
			if (lang === "it" && english[key].message !== expected && text === english[key].message) labels.push(`#${id} shows the English string`);
			if (data.controls[id]?.breaks) labels.push(`#${id} has a forced line break`);
			if (ax[id] && (ax[id].role !== "button" || ax[id].name !== expected)) labels.push(`#${id} accessible ${ax[id].role} "${ax[id].name}"`);
		}
		results.push(result(`labels equal the ${lang} catalog`, labels, ids.map(id => data.controls[id]?.text).join(" · ")));
		const grouping = [];
		if (JSON.stringify(data.groups.map(group => group.ids)) !== JSON.stringify(groups.map(group => group.ids))) {
			grouping.push(`groups ${JSON.stringify(data.groups.map(group => group.ids))}`);
		}
		groups.forEach((group, index) => {
			if (data.groups[index]?.label !== strings[group.key].message) grouping.push(`group ${index + 1} label "${data.groups[index]?.label}"`);
		});
		results.push(result("action groups and their accessible names", grouping, data.groups.map(group => group.label).join(" · ")));
		const note = [];
		const noteText = strings.popupActiveTabNote.message;
		if (!data.note?.visible || data.note.text !== noteText) note.push(`note "${data.note?.text}" visible=${data.note?.visible}`);
		for (const id of ids) {
			const describedBy = data.controls[id]?.describedBy;
			const target = ["resetRollover", "discardTime"].includes(id);
			if (target && describedBy !== "activeTabNote") note.push(`#${id} aria-describedby=${describedBy}`);
			if (target && ax[id]?.description !== noteText) note.push(`#${id} accessible description "${ax[id]?.description}"`);
			if (!target && describedBy) note.push(`#${id} is described by ${describedBy}`);
		}
		results.push(result("explanatory line describes the two active-tab actions", note, noteText));
		const legacy = [];
		if (!/\blb-ui\b/.test(data.htmlClass)) legacy.push(`html class "${data.htmlClass}"`);
		if (JSON.stringify(data.stylesheets) !== JSON.stringify(["/lb-ui.css", "/popup.css"])) legacy.push(`stylesheets ${data.stylesheets.join(", ")}`);
		if (data.themeLink) legacy.push("#themeLink present");
		results.push(result("token stylesheet only, without jQuery UI or the legacy theme link", legacy, data.stylesheets.join(", ")));
		const branding = [];
		if (data.artwork) branding.push(`${data.artwork} images`);
		if (/leechblock/i.test(data.bodyText)) branding.push("visible LeechBlock text");
		results.push(result("no logo or visible original branding", branding));
		results.push(result(`document language ${lang}`, data.lang === lang ? [] : [`lang="${data.lang}"`]));
		return results;
	} finally {
		await page.close();
	}
}

// ---------------------------------------------------------------- styles

function popupSpecs(theme, only = null, state = "rest") {
	const specs = actions.filter(action => !only || action.id === only).map(({ id, spec = "secondary" }) => {
		const [ink, fill, border] = componentStyle(spec, state, theme);
		return { id: `#${id}`, spec, state, ink, fill, border, outerOnly: spec === "primary" && theme === "dark", needsCard: false };
	});
	if (!only) {
		specs.push({ id: "#activeTabNote", spec: "note", state, ink: "text-muted", fill: null, border: null, outerOnly: false, needsCard: true });
	}
	return specs;
}

async function markText(page) {
	// inspectStyles and the pixel sampler measure [data-text] runs.
	await page.evaluate(ids => {
		for (const id of ids) document.getElementById(id)?.setAttribute("data-text", "");
	}, [...ids, "activeTabNote"]);
}

function popupSurface({ shadow, tokens, width }) {
	const errors = [];
	const probe = document.createElement("span");
	document.body.append(probe);
	const normalize = (property, value) => {
		probe.style.cssText = "all: initial; position: absolute; visibility: hidden";
		probe.style.setProperty(property, value);
		return getComputedStyle(probe).getPropertyValue(property);
	};
	const token = name => normalize(tokens[name].property, tokens[name].literal);
	const expect = (label, actual, expected) => {
		if (actual !== expected) errors.push(`${label}: ${actual} ≠ ${expected}`);
	};
	const cards = [...document.querySelectorAll("main > .popup-group")];
	expect("card count", cards.length, 3);
	cards.forEach((card, index) => {
		const style = getComputedStyle(card);
		const label = `card ${index + 1}`;
		expect(`${label} surface`, style.backgroundColor, token("surface-raised"));
		expect(`${label} background image`, style.backgroundImage, "none");
		expect(`${label} short shadow`, style.boxShadow, normalize("box-shadow", shadow));
		expect(`${label} radius`, style.borderRadius, token("radius"));
		for (const side of ["top", "right", "bottom", "left"]) {
			const border = ["width", "style", "color"].map(part => style.getPropertyValue(`border-${side}-${part}`)).join(" ");
			expect(`${label} ${side} outline`, border, `1px solid ${token("card-outline")}`);
			expect(`${label} ${side} margin`, style.getPropertyValue(`margin-${side}`), "12px");
		}
	});
	for (let index = 1; index < cards.length; index++) {
		const gap = cards[index].getBoundingClientRect().top - cards[index - 1].getBoundingClientRect().bottom;
		expect(`space above card ${index + 1}`, Math.round(gap), 12);
	}
	expect("body width", getComputedStyle(document.body).width, `${width}px`);
	probe.remove();
	return errors;
}

function entranceMotion({ tokens }) {
	const errors = [];
	const probe = document.createElement("span");
	document.body.append(probe);
	const normalize = (property, value) => {
		probe.style.cssText = "all: initial; position: absolute; visibility: hidden";
		probe.style.setProperty(property, value);
		return getComputedStyle(probe).getPropertyValue(property);
	};
	const duration = normalize("transition-duration", tokens["dur-enter"].literal);
	const step = parseFloat(normalize("transition-delay", tokens["enter-stagger"].literal));
	const ease = normalize("transition-timing-function", tokens.ease.literal);
	const items = [...document.querySelectorAll("main > .popup-group, main > .popup-support")];
	// At most three steps of --enter-stagger (T-010-TOKENS).
	const delays = [0, step, 2 * step, 2 * step].map(value => `${Number(value.toFixed(3))}s`);
	if (items.length !== 4) errors.push(`${items.length} entering items`);
	items.forEach((item, index) => {
		const style = getComputedStyle(item);
		const label = item.id || `card ${index + 1}`;
		if (style.animationName !== "popup-enter") errors.push(`${label} animation ${style.animationName}`);
		if (style.animationDuration !== duration) errors.push(`${label} duration ${style.animationDuration} ≠ ${duration}`);
		if (style.animationTimingFunction !== ease) errors.push(`${label} easing ${style.animationTimingFunction}`);
		if (style.animationDelay !== delays[index]) errors.push(`${label} delay ${style.animationDelay} ≠ ${delays[index]}`);
	});
	probe.remove();
	return errors;
}

async function styleChecks(session, scenario) {
	const page = await popupPage(session, { theme: scenario.theme, system: scenario.system });
	try {
		await fitViewport(page);
		await markText(page);
		const theme = scenario.effective;
		const tokens = tokenContract(theme);
		const snapshot = await page.evaluate(inspectStyles, { specs: popupSpecs(theme), tokens, scenario, backgroundGeometry });
		// The component page's flat panel has no counterpart in the popup.
		const pageErrors = snapshot.pageErrors.filter(error => !error.startsWith("flat panel background:"));
		return [
			result("theme, typography and background layers", pageErrors),
			result("computed component styles", [...snapshot.errors, ...snapshot.coverage.map(({ label, reason }) => `${label}: ${reason}`)]),
			result("cards with outline and short shadow (UI-28)", await page.evaluate(popupSurface, { shadow: cardShadow[theme], tokens, width: popupWidth }),
				cardShadow[theme]),
			result("entrance motion uses --dur-enter and --enter-stagger", await page.evaluate(entranceMotion, { tokens })),
		];
	} finally {
		await page.close();
	}
}

function motionIssues() {
	const issues = [];
	const timings = ["transitionDuration", "transitionDelay", "animationDuration", "animationDelay"];
	for (const element of document.querySelectorAll("*")) {
		for (const pseudo of [null, "::before", "::after", "::backdrop"]) {
			const style = getComputedStyle(element, pseudo);
			const name = `${element.id || element.className || element.localName}${pseudo ?? ""}`;
			for (const timing of timings) {
				if (!style[timing].split(",").every(time => parseFloat(time) === 0)) issues.push(`${name} ${timing}=${style[timing]}`);
			}
			if (style.animationName.split(",").some(animation => animation.trim() !== "none")) {
				issues.push(`${name} animationName=${style.animationName}`);
			}
		}
	}
	const running = document.getAnimations().length;
	if (running) issues.push(`${running} running animations`);
	return issues;
}

async function motionChecks(session, { inject } = {}) {
	const page = await popupPage(session, { reduced: "reduce" });
	try {
		if (inject) await inject(page);
		return [result("reduced motion: no transition or animation on any element, ::before or ::after",
			await page.evaluate(motionIssues), `${await page.evaluate(() => document.querySelectorAll("*").length)} elements`)];
	} finally {
		await page.close();
	}
}

// ---------------------------------------------------------------- pixels

// Saves the state screenshot only when "save" is set, so injected defects never
// replace the evidence of the real build.
async function capture(page, { theme, scale, lang, shot, snapshot, save }) {
	let path;
	if (save) {
		fs.mkdirSync(join(out, "states"), { recursive: true });
		path = join(out, "states", `${lang}-${theme}-${scale}x-${shot}.png`);
	}
	const png = await page.screenshot({ path, caret: "hide" });
	await addStyle(page, `[data-text] { -webkit-text-fill-color: transparent !important; color: transparent !important;
		text-decoration-color: transparent !important; }`);
	const background = await page.screenshot({ caret: "hide" });
	let barePage;
	if (snapshot.text.some(run => run.background === "page")) {
		// Keep the body's grain, glow and shadows; remove other background paint.
		await addStyle(page, `html.lb-ui body *, html.lb-ui body *::before, html.lb-ui body *::after {
			background-color: transparent !important; background-image: none !important; transition-property: none !important; }`);
		barePage = await page.screenshot({ caret: "hide" });
		await removeStyles(page, 1);
	}
	const filled = snapshot.strokes.filter(stroke => stroke.outerOnly).map(stroke => stroke.id);
	let unfilled;
	if (filled.length) {
		await addStyle(page, `${filled.join(", ")} { background-color: transparent !important; border-color: transparent !important; }`);
		unfilled = await page.screenshot({ caret: "hide" });
	}
	await removeStyles(page, unfilled ? 2 : 1);
	const samples = await page.evaluate(readPixels, {
		scale, visible: png.toString("base64"), background: background.toString("base64"),
		barePage: barePage?.toString("base64"), unfilled: unfilled?.toString("base64"),
		text: snapshot.text.map(run => ({ rect: run.rect, checkPageBackground: run.background === "page" })),
		strokes: snapshot.strokes, graphics: [],
	});
	const pairs = [];
	function add(kind, { id, foreground, background, mappedPosition }, value) {
		const reference = mappedPosition ? referenceRatio(theme, foreground, background) : null;
		const minimum = kind === "text" ? 4.5 : 3;
		pairs.push({ lang, theme, scale, shot, id, kind, foreground, background, value, reference: reference ?? null,
			passed: Number.isFinite(reference) && Number.isFinite(value) && value >= minimum });
	}
	snapshot.text.forEach((run, index) => {
		const { ratio, unexpectedBackground } = samples.text[index];
		add("text", unexpectedBackground
			? { ...run, background: `unexpected rgb(${unexpectedBackground.join(", ")})`, mappedPosition: false } : run, ratio);
	});
	snapshot.strokes.forEach((stroke, index) => {
		const { outer, inner } = samples.strokes[index];
		add(stroke.kind, { ...stroke, background: stroke.outer }, outer);
		if (stroke.inner) add(stroke.kind, { ...stroke, background: stroke.inner }, inner);
	});
	return pairs;
}

function visibleContrast(kind, pairs, coverage) {
	const group = pairs.filter(pair => pair.kind === kind).sort((a, b) => a.value - b.value);
	const issues = group.filter(pair => !pair.passed).map(pair =>
		`${pair.shot} ${pair.id} ${pair.foreground}/${pair.background} ${pair.value?.toFixed(3) ?? "unavailable"}${pair.reference == null ? " unmapped" : ""}`);
	for (const item of coverage) {
		if (item.kind === kind) issues.push(`${item.label}: ${item.reason}`);
	}
	if (!group.length) issues.push("no measurements");
	return result(`visible ${kind} contrast`, issues, `minimum ${group[0]?.value?.toFixed(3) ?? "unavailable"}:1 over ${group.length} samples`);
}

async function pixelChecks(session, theme, { inject, states = ["focus", "hover-focus"] } = {}) {
	const { lang, scale } = session;
	const page = await popupPage(session, { theme, system: theme === "light" ? "dark" : "light" });
	try {
		const height = await fitViewport(page);
		const name = `${lang}-${theme}-${scale}x`;
		if (!inject) {
			await page.screenshot({ path: join(out, `${name}.png`), caret: "hide" });
			if (theme === "dark") {
				await addStyle(page, darkAlternative);
				await page.screenshot({ path: join(out, `${name}-alternative.png`), caret: "hide" });
				await removeStyles(page, 1);
			}
		}
		if (inject) await inject(page);
		await markText(page);
		const pairs = [];
		const errors = [];
		const coverage = [];
		let captures = 0;
		async function take(shot, specs) {
			const snapshot = await page.evaluate(inspectStyles, { specs, tokens: tokenContract(theme), scenario: null, backgroundGeometry });
			errors.push(...snapshot.errors);
			coverage.push(...snapshot.coverage);
			pairs.push(...await capture(page, { theme, scale, lang, shot, snapshot, save: !inject }));
			captures++;
		}
		await take("rest", popupSpecs(theme));
		for (const state of states) {
			for (const action of actions) {
				// The text command has no hover style in popup.css.
				if (state.includes("hover") && action.support) continue;
				await applyState(page, action.id, state);
				await take(`${action.id}-${state}`, popupSpecs(theme, action.id, state));
			}
		}
		// Injected defects fail by design; keep them out of measurements.json.
		if (!inject) measurements.push(...pairs);
		return [
			result("computed styles in the measured states", [...errors, ...coverage.map(({ label, reason }) => `${label}: ${reason}`)],
				`${captures} captures at ${popupWidth} × ${height}`),
			...["text", "border", "focus"].map(kind => visibleContrast(kind, pairs, coverage)),
		];
	} finally {
		await page.close();
	}
}

// ---------------------------------------------------------------- keyboard

function focusState() {
	const element = document.activeElement;
	const style = element && element !== document.body ? getComputedStyle(element) : null;
	return {
		id: element?.id || element?.localName || null,
		visible: Boolean(element?.matches(":focus-visible")),
		outline: style ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}` : null,
	};
}

async function keyboardChecks(session, { inject } = {}) {
	const page = await popupPage(session, { mode: "record", query: "none" });
	try {
		await fitViewport(page);
		if (inject) await inject(page);
		const focus = await page.evaluate(literal => {
			const probe = document.createElement("span");
			probe.style.color = literal;
			document.body.append(probe);
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		}, tokenContract("light").focus.literal);
		const expectedOutline = `solid 3px ${focus} 2px`;
		const visual = await page.evaluate(ids => ids.map(id => ({ id, box: document.getElementById(id)?.getBoundingClientRect() }))
			.filter(item => item.box).sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left).map(item => item.id), ids);
		await page.evaluate(() => document.activeElement?.blur());
		const forward = [];
		for (let step = 0; step <= ids.length; step++) {
			await page.keyboard.press("Tab");
			forward.push(await page.evaluate(focusState));
		}
		const order = forward.slice(0, ids.length).map(state => state.id);
		const results = [];
		const orderIssues = [];
		if (JSON.stringify(order) !== JSON.stringify(ids)) orderIssues.push(`Tab ${order.join(" → ")}`);
		if (JSON.stringify(visual) !== JSON.stringify(ids)) orderIssues.push(`visual ${visual.join(" → ")}`);
		results.push(result("Tab order follows the visual order", orderIssues, order.join(" → ")));
		results.push(result("visible focus ring on every control", forward.slice(0, ids.length)
			.filter(state => !state.visible || state.outline !== expectedOutline)
			.map(state => `${state.id}: ${state.visible ? "" : "not :focus-visible; "}outline ${state.outline}`), expectedOutline));
		const after = forward[ids.length].id;
		const trap = [];
		if (after === ids.at(-1)) trap.push("Tab stays on the last control");
		try {
			await keyboardFocus(page, ids.at(-1));
			const backward = [ids.at(-1)];
			for (let step = 1; step < ids.length; step++) {
				await page.keyboard.press("Shift+Tab");
				backward.push((await page.evaluate(focusState)).id);
			}
			if (JSON.stringify(backward) !== JSON.stringify([...ids].reverse())) trap.push(`Shift+Tab ${backward.join(" → ")}`);
		} catch (error) {
			trap.push(error.message);
		}
		results.push(result("no keyboard trap", trap, `Tab after the last control reaches ${after}`));
		const activation = [];
		for (const action of actions) {
			for (const key of ["Enter", "Space"]) {
				try {
					await page.evaluate(() => window.popupCalls.splice(0));
					await keyboardFocus(page, action.id);
					await page.keyboard.press(key);
					const calls = normalizeCalls(await recordedCalls(page), session.origin);
					const expected = normalizeCalls(expectedCalls(action, "none", session.origin, session.support), session.origin);
					if (calls !== expected) activation.push(`#${action.id} ${key}: ${calls}`);
				} catch (error) {
					activation.push(`#${action.id} ${key}: ${error.message}`);
				}
			}
		}
		results.push(result("Enter and Space activate every action", activation, `${actions.length * 2} activations`));
		return results;
	} finally {
		await page.close();
	}
}

// ---------------------------------------------------------------- real popup

async function helperPage(session) {
	if (!session.helper) {
		// An extension document in the same process reaches the popup's window.
		session.helper = await session.context.newPage();
		await session.helper.goto(`${session.origin}/manifest.json`);
	}
	return session.helper;
}

async function popupOpen(helper) {
	return helper.evaluate(() => chrome.extension.getViews({ type: "popup" }).length > 0);
}

async function openRealPopup(session) {
	const helper = await helperPage(session);
	if (await popupOpen(helper)) {
		await helper.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].close());
		await helper.waitForFunction(() => chrome.extension.getViews({ type: "popup" }).length === 0);
	}
	const opened = await session.worker.evaluate(async () => {
		try {
			await chrome.action.openPopup();
			return "opened";
		} catch (error) {
			return String(error);
		}
	});
	if (opened !== "opened") throw new Error(`chrome.action.openPopup(): ${opened}`);
	await helper.waitForFunction(() => {
		const [view] = chrome.extension.getViews({ type: "popup" });
		return view?.document.readyState === "complete";
	});
	return helper;
}

// Clicks a control in the real popup, which has no test instrumentation.
async function clickInPopup(session, id) {
	const helper = await openRealPopup(session);
	await helper.evaluate(id => {
		const [view] = chrome.extension.getViews({ type: "popup" });
		const control = view.document.getElementById(id);
		if (!control) throw new Error(`#${id} is missing from the real popup`);
		control.click();
	}, id);
	const closed = await helper.waitForFunction(() => chrome.extension.getViews({ type: "popup" }).length === 0, null, { timeout: 3000 })
		.then(() => true, () => false);
	if (!closed) await helper.evaluate(() => chrome.extension.getViews({ type: "popup" })[0]?.close());
	return closed;
}

async function fitChecks(session, { inject } = {}) {
	await setTheme(session, "dark");
	const helper = await openRealPopup(session);
	try {
		await helper.waitForFunction(() => chrome.extension.getViews({ type: "popup" })[0]?.document.documentElement.dataset.theme === "dark");
		if (inject) await helper.evaluate(inject);
		// Chrome resizes the popup after layout changes. Wait for two equal readings.
		let previous = "";
		let size;
		for (let attempt = 0; attempt < 20; attempt++) {
			await new Promise(resolve => setTimeout(resolve, 150));
			size = await helper.evaluate(() => {
				const [view] = chrome.extension.getViews({ type: "popup" });
				const root = view.document.documentElement;
				const outside = [...view.document.querySelectorAll("body *")].filter(element => {
					const box = element.getBoundingClientRect();
					return box.width > 0 && (box.left < 0 || box.right > view.innerWidth + 0.5);
				}).map(element => element.id || element.className || element.localName);
				return {
					inner: [view.innerWidth, view.innerHeight], scroll: [root.scrollWidth, root.scrollHeight], outside,
					theme: root.dataset.theme,
				};
			});
			if (JSON.stringify(size) === previous) break;
			previous = JSON.stringify(size);
		}
		const [width, height] = size.inner;
		const [scrollWidth, scrollHeight] = size.scroll;
		const issues = [];
		if (width !== popupWidth) issues.push(`popup width ${width}px ≠ ${popupWidth}px`);
		if (scrollWidth > width) issues.push(`horizontal scroll ${scrollWidth} > ${width}`);
		if (scrollHeight > height) issues.push(`vertical scroll ${scrollHeight} > ${height}`);
		if (height > maxPopupHeight) issues.push(`height ${height} > ${maxPopupHeight}`);
		if (size.outside.length) issues.push(`outside the popup: ${size.outside.join(", ")}`);
		if (size.theme !== "dark") issues.push(`stored Dark theme not applied: ${size.theme}`);
		return [result(`real popup fits ${popupWidth} × ≤${maxPopupHeight} without scrolling`, issues,
			`viewport ${width} × ${height}, content ${scrollWidth} × ${scrollHeight}`)];
	} finally {
		if (await popupOpen(helper)) await helper.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].close());
	}
}

// ---------------------------------------------------------------- behavior

async function recordCalls(session) {
	const calls = {};
	for (const query of ["none", "existing", "error"]) {
		const page = await popupPage(session, { mode: "record", query });
		calls[query] = {};
		try {
			for (const action of actions) {
				if (!await page.locator(`#${action.id}`).count()) {
					calls[query][action.id] = "missing";
					continue;
				}
				await page.evaluate(() => window.popupCalls.splice(0));
				await page.locator(`#${action.id}`).click();
				calls[query][action.id] = normalizeCalls(await recordedCalls(page), session.origin);
			}
		} finally {
			await page.close();
		}
	}
	return calls;
}

async function seedEffects(session) {
	const seeded = await session.worker.evaluate(async () => {
		const now = Math.floor(Date.now() / 1000);
		const period = 86400;
		const start = getTimePeriodStart(now, period, 0);
		const allDays = [true, true, true, true, true, true, true];
		const group = (set, sites, limit, used, rollover, next) => {
			const regexps = getRegExpSites(sites, false);
			return {
				[`setName${set}`]: `Fixture ${set}`, [`sites${set}`]: sites, [`blockRE${set}`]: regexps.block,
				[`allowRE${set}`]: regexps.allow, [`referRE${set}`]: regexps.refer, [`keywordRE${set}`]: regexps.keyword,
				[`times${set}`]: "", [`limitMins${set}`]: limit, [`limitPeriod${set}`]: String(period), [`days${set}`]: allDays,
				[`rollover${set}`]: true,
				// Start time, total, period start, used in period, lockdown end,
				// rollover for this and the next period, next rollover period, minimum block end.
				[`timedata${set}`]: [now - 600, used, start, used, 0, rollover, next, start + period, 0],
			};
		};
		const options = {
			numSets: "2", sync: false, autoExportSync: false, theme: "", oret: now + 3600,
			...group(1, "127.0.0.1*/limited", "10", 120, 300, 480),
			...group(2, "unmatched.invalid", "5", 60, 200, 240),
		};
		await chrome.storage.local.clear();
		await chrome.storage.local.set(options);
		retrieveOptions(false);
		return options;
	});
	await waitWorker(session, seeded => gGotOptions && Object.keys(seeded).every(key =>
		JSON.stringify(gOptions[key]) === JSON.stringify(seeded[key])), seeded);
	return seeded;
}

async function waitWorker(session, predicate, argument, timeout = 7500) {
	const deadline = Date.now() + timeout;
	do {
		if (await session.worker.evaluate(predicate, argument)) return true;
		await new Promise(resolve => setTimeout(resolve, 50));
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for the worker: ${predicate}`);
}

async function tabsAt(session, url) {
	return session.worker.evaluate(async url => (await chrome.tabs.query({}))
		.filter(tab => (tab.pendingUrl || tab.url) === url).map(({ id, active }) => ({ id, active })), url);
}

async function activate(session, tabId) {
	const helper = await helperPage(session);
	const helperId = await session.worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, helper.url());
	// Activate another tab first, so the engine receives tabs.onActivated.
	await session.worker.evaluate(id => chrome.tabs.update(id, { active: true }), helperId);
	await session.worker.evaluate(id => chrome.tabs.update(id, { active: true }), tabId);
	await waitWorker(session, id => gActiveTabId === id, tabId);
}

async function engineState(session) {
	return session.worker.evaluate(async () => ({
		t1: [...gOptions.timedata1], t2: [...gOptions.timedata2], oret: gOptions.oret,
		storedOret: (await chrome.storage.local.get("oret")).oret, messages: self.popupMessages.length,
	}));
}

// Clicks an action in the real popup and waits for the worker to handle its message.
async function messageStep(session, id) {
	const before = await engineState(session);
	const closed = await clickInPopup(session, id);
	const received = await waitWorker(session, count => self.popupMessages.length > count, before.messages, 3000).catch(() => false);
	await new Promise(resolve => setTimeout(resolve, 100));
	const after = await engineState(session);
	const types = await session.worker.evaluate(count => self.popupMessages.slice(count).map(message => message.type), before.messages);
	return { before, after, closed, received, types };
}

const same = (a, b, indexes) => indexes.every(index => a[index] === b[index]);

async function realEffects(session) {
	const { worker, context } = session;
	await worker.evaluate(() => {
		self.popupMessages = [];
		if (!self.popupProbe) {
			// Registered after the engine's listener, so it runs after handleMessage.
			self.popupProbe = true;
			chrome.runtime.onMessage.addListener((message, sender) => {
				// Content scripts send "tick" messages too. Keep only the popup's.
				if (sender.url?.startsWith(`${location.origin}/popup.html`)) self.popupMessages.push(message);
			});
		}
	});
	const effects = {};
	await seedEffects(session);
	await helperPage(session);
	const fixturePage = await context.newPage();
	await fixturePage.goto(`${fixture}/limited`);
	const tabId = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, `${fixture}/limited`);
	const limited = async () => {
		await seedEffects(session);
		await worker.evaluate(({ id, url }) => chrome.tabs.update(id, { url }), { id: tabId, url: `${fixture}/limited` });
		await activate(session, tabId);
		await waitWorker(session, id => gTabs[id]?.secsLeftSet === 1, tabId);
	};
	const free = async () => {
		await seedEffects(session);
		await worker.evaluate(({ id, url }) => chrome.tabs.update(id, { url }), { id: tabId, url: `${fixture}/free` });
		await waitWorker(session, ({ id, url }) => gTabs[id]?.url === url || gTabs[id]?.secsLeftSet === 0, { id: tabId, url: `${fixture}/free` });
		await activate(session, tabId);
		await waitWorker(session, id => gTabs[id]?.secsLeftSet === 0, tabId);
	};
	const stable = [0, 2, 4, 7, 8];
	const counters = (before, after) => after[1] >= before[1] && after[1] - before[1] <= 5 && after[3] >= before[3];

	await limited();
	let step = await messageStep(session, "resetRollover");
	effects.resetRollover = {
		closed: step.closed, messages: step.types, precondition: step.before.t1[5] === 300,
		rollover: step.after.t1[5], unchangedFields: same(step.before.t1, step.after.t1, stable) && counters(step.before.t1, step.after.t1),
		nextRollover: step.after.t1[6] === step.before.t1[6] || step.after.t1[6] === Math.max(0, 600 - step.after.t1[3]),
		otherGroupUnchanged: JSON.stringify(step.before.t2) === JSON.stringify(step.after.t2),
	};
	await limited();
	step = await messageStep(session, "discardTime");
	effects.discardTime = {
		closed: step.closed, messages: step.types, precondition: step.before.t1[3] < 600 && step.before.t1[5] > 0 && step.before.t1[6] > 0,
		usedReachesLimit: step.after.t1[3] >= 600 && step.after.t1[3] <= 605, rollover: step.after.t1[5], nextRollover: step.after.t1[6],
		unchangedFields: same(step.before.t1, step.after.t1, stable),
		otherGroupUnchanged: JSON.stringify(step.before.t2) === JSON.stringify(step.after.t2),
	};
	for (const id of ["resetRollover", "discardTime"]) {
		await free();
		step = await messageStep(session, id);
		effects[`${id}WithoutGroup`] = {
			closed: step.closed, messages: step.types,
			unchanged: JSON.stringify([step.before.t1, step.before.t2]) === JSON.stringify([step.after.t1, step.after.t2]),
		};
	}
	await limited();
	step = await messageStep(session, "cancelOverride");
	effects.cancelOverride = {
		closed: step.closed, messages: step.types, precondition: step.before.oret > Date.now() / 1000,
		oret: step.after.oret, stored: await waitWorker(session, async () => (await chrome.storage.local.get("oret")).oret === 0, null, 3000)
			.catch(() => false),
	};
	for (const action of actions.filter(action => action.page)) {
		const url = `${session.origin}/${action.page}`;
		const outcome = {};
		await activate(session, tabId);
		outcome.closed = await clickInPopup(session, action.id);
		outcome.opened = await waitWorker(session, async url => {
			const tabs = (await chrome.tabs.query({})).filter(tab => (tab.pendingUrl || tab.url) === url);
			return tabs.length === 1 && tabs[0].active;
		}, url, 5000).catch(() => false);
		await worker.evaluate(async url => {
			const tabs = (await chrome.tabs.query({})).filter(tab => (tab.pendingUrl || tab.url) === url);
			await chrome.tabs.remove(tabs.map(tab => tab.id));
		}, url);
		const existing = await worker.evaluate(async url => (await chrome.tabs.create({ url, active: false })).id, url);
		await activate(session, tabId);
		const focusedBefore = (await tabsAt(session, url)).map(tab => tab.active);
		outcome.closedWithExisting = await clickInPopup(session, action.id);
		outcome.focusedExisting = focusedBefore.join() === "false" && await waitWorker(session, ({ url, existing }) => chrome.tabs.query({})
			.then(tabs => tabs.filter(tab => (tab.pendingUrl || tab.url) === url))
			.then(tabs => tabs.length === 1 && tabs[0].id === existing && tabs[0].active), { url, existing }, 5000).catch(() => false);
		await worker.evaluate(id => chrome.tabs.remove(id), existing);
		effects[action.id] = outcome;
	}
	await activate(session, tabId);
	const before = await worker.evaluate(async () => (await chrome.tabs.query({})).map(tab => tab.id));
	const closed = await clickInPopup(session, "onlineSupport");
	await waitWorker(session, before => chrome.tabs.query({}).then(tabs => tabs.some(tab => !before.includes(tab.id))), before, 5000)
		.catch(() => false);
	const opened = await worker.evaluate(async before => (await chrome.tabs.query({}))
		.filter(tab => !before.includes(tab.id)).map(tab => tab.pendingUrl || tab.url), before);
	effects.onlineSupport = { closed, opened };
	await fixturePage.close();
	return effects;
}

function behaviorChecks(label, session, calls, effects, support) {
	const results = [];
	const callIssues = [];
	for (const branch of Object.keys(calls)) {
		for (const action of actions) {
			const expected = normalizeCalls(expectedCalls(action, branch, session.origin, support), session.origin);
			if (calls[branch][action.id] !== expected) callIssues.push(`${branch} #${action.id}: ${calls[branch][action.id]}`);
		}
	}
	results.push(result(`${label}: API calls of every action (new, existing and failed tab query)`, callIssues,
		`${Object.keys(calls).length * actions.length} recordings`));
	const effectIssues = [];
	const expect = (name, condition, detail) => {
		if (!condition) effectIssues.push(`${name}: ${JSON.stringify(detail)}`);
	};
	const message = (id, type) => effects[id].closed && JSON.stringify(effects[id].messages) === JSON.stringify([type]);
	const reset = effects.resetRollover;
	expect("resetRollover", message("resetRollover", "reset-rollover") && reset.precondition && reset.rollover === 0
		&& reset.unchangedFields && reset.nextRollover && reset.otherGroupUnchanged, reset);
	const discard = effects.discardTime;
	expect("discardTime", message("discardTime", "discard-time") && discard.precondition && discard.usedReachesLimit
		&& discard.rollover === 0 && discard.nextRollover === 0 && discard.unchangedFields && discard.otherGroupUnchanged, discard);
	for (const [id, type] of [["resetRollover", "reset-rollover"], ["discardTime", "discard-time"]]) {
		const effect = effects[`${id}WithoutGroup`];
		expect(`${id} without a time-limited group`, effect.closed && JSON.stringify(effect.messages) === JSON.stringify([type])
			&& effect.unchanged, effect);
	}
	const cancel = effects.cancelOverride;
	expect("cancelOverride", message("cancelOverride", "override") && cancel.precondition && cancel.oret === 0 && cancel.stored, cancel);
	for (const action of actions.filter(action => action.page)) {
		const outcome = effects[action.id];
		expect(action.id, outcome.closed && outcome.opened && outcome.closedWithExisting && outcome.focusedExisting, outcome);
	}
	const supportEffect = effects.onlineSupport;
	expect("onlineSupport", supportEffect.closed && JSON.stringify(supportEffect.opened) === JSON.stringify([support]), supportEffect);
	results.push(result(`${label}: effects in the real popup`, effectIssues,
		"timedata, override end time, opened or focused tabs and popup closing"));
	return results;
}

// Compares everything except the support address, which changes by design (CP-3).
function differentialChecks(current, base) {
	const callIssues = [];
	for (const branch of Object.keys(base.calls)) {
		for (const action of actions) {
			if (action.support) continue;
			if (current.calls[branch][action.id] !== base.calls[branch][action.id]) {
				callIssues.push(`${branch} #${action.id}: ${current.calls[branch][action.id]} ≠ base ${base.calls[branch][action.id]}`);
			}
		}
	}
	const effectIssues = [];
	for (const key of Object.keys(base.effects)) {
		if (key === "onlineSupport") continue;
		const left = JSON.stringify(current.effects[key]);
		const right = JSON.stringify(base.effects[key]);
		if (left !== right) effectIssues.push(`${key}: ${left} ≠ base ${right}`);
	}
	return [
		result(`API calls equal the base ${baseCommit.slice(0, 7)} popup`, callIssues, "eight actions × three tab query outcomes"),
		result(`real-popup effects equal the base ${baseCommit.slice(0, 7)} popup`, effectIssues),
	];
}

async function behavior(session, label) {
	const calls = await recordCalls(session);
	const effects = await realEffects(session);
	fs.writeFileSync(join(out, `behavior-${label}.json`), JSON.stringify({ calls, effects }, null, 2));
	return { calls, effects, results: behaviorChecks(label, session, calls, effects, session.support) };
}

// ---------------------------------------------------------------- runs

async function runCurrent(extension, lang, scale) {
	const session = await launch(extension, { name: `current-${lang}-${scale}x`, lang, scale });
	const scope = `${lang}/${scale}x`;
	let behaviorResult = null;
	try {
		if (scale === 1) {
			for (const item of await attempt("structure", () => structureChecks(session))) report(scope, item);
			for (const scenario of scenarios) {
				const name = `${scenario.theme}/system-${scenario.system}`;
				for (const item of await attempt("styles", () => styleChecks(session, scenario))) report(`${scope}/${name}`, item);
			}
			for (const item of await attempt("motion", () => motionChecks(session))) report(scope, item);
			for (const item of await attempt("keyboard", () => keyboardChecks(session))) report(scope, item);
			for (const item of await attempt("fit", () => fitChecks(session))) report(scope, item);
			if (lang === "en") {
				behaviorResult = await behavior(session, "current").catch(error => ({ error }));
				if (behaviorResult.error) report(scope, result("behavior", [String(behaviorResult.error.stack)]));
				else for (const item of behaviorResult.results) report(scope, item);
			}
		}
		for (const theme of ["light", "dark"]) {
			for (const item of await attempt("pixels", () => pixelChecks(session, theme))) report(`${scope}/${theme}`, item);
		}
		report(scope, errorsResult(session));
	} finally {
		await session.context.close();
	}
	return behaviorResult;
}

async function runBase() {
	const extension = extractCommit(baseCommit, "base");
	const session = await launch(extension, { name: "base", support: baseSupport });
	try {
		const base = await behavior(session, "base");
		for (const item of base.results) report(`base ${baseCommit.slice(0, 7)}`, item);
		return base;
	} finally {
		await session.context.close();
	}
}

// ---------------------------------------------------------------- self-test

// Each pattern names the result and the issue it expects. Issues inside a
// result are joined with " | ", so [^|]* keeps a match inside one issue.
function detect(defect, results, pattern) {
	const failed = results.filter(item => !item.passed);
	const caught = failed.some(item => pattern.test(`${item.name} ${item.detail}`));
	report("self-test", result(defect, caught ? [] : ["not detected"],
		failed.map(item => `${item.name}: ${item.detail}`).join(" || ").slice(0, 600) || "every assertion passed"));
}

async function negativeControls(current) {
	// Source defects in copies of the working tree.
	const missing = copyWorkingTree("mutant-missing-id", {
		"popup.html": html => html.replace('id="stats" ', ""),
	});
	let session = await launch(missing, { name: "mutant-missing-id" });
	try {
		detect("missing action ID", await attempt("structure", () => structureChecks(session)), /nine actions.*#stats missing/);
		detect("missing action ID breaks the page script", [errorsResult(session)], /page error/);
	} finally {
		await session.context.close();
	}
	const wrong = copyWorkingTree("mutant-behavior", {
		"popup.js": source => source
			.replace('type: "discard-time",', 'type: "reset-rollover",')
			.replace(forkSupport, baseSupport),
		"popup.html": html => html.replace(' data-i18n="popupOverride"', ""),
	});
	session = await launch(wrong, { name: "mutant-behavior", lang: "it" });
	try {
		detect("missing translation binding", await attempt("structure", () => structureChecks(session)),
			/labels equal the it catalog.*#override "Override"/);
		const mutant = await behavior(session, "mutant");
		detect("wrong message payload", mutant.results, /API calls of every action.*none #discardTime: [^|]*reset-rollover/);
		// "discardTime: " is the main assertion, not "discardTime without a time-limited group".
		detect("wrong message payload in the real popup", mutant.results,
			/effects in the real popup.*discardTime: [^|]*"messages":\["reset-rollover"\]/);
		detect("wrong payload against the base popup", differentialChecks(mutant, current), /API calls equal the base.*#discardTime/);
		detect("old support address", mutant.results, /API calls of every action.*#onlineSupport: [^|]*proginosko/);
		detect("old support address in the real popup", mutant.results,
			/effects in the real popup.*onlineSupport: [^|]*proginosko/);
	} finally {
		await session.context.close();
	}
	// Rendering and keyboard defects injected into the correct build.
	session = await launch(copyWorkingTree("self-test"), { name: "self-test" });
	try {
		const css = rule => async page => addStyle(page, rule);
		detect("low-contrast label", await attempt("pixels", () => pixelChecks(session, "light", {
			inject: css("html.lb-ui #lockdown { color: #d4d4d4 !important; }"), states: [],
		})), /visible text contrast.*#lockdown text\/surface 1\./);
		detect("transition under reduced motion", await attempt("motion", () => motionChecks(session, {
			inject: css("html.lb-ui #stats { transition: color 300ms !important; }"),
		})), /stats transitionDuration=0\.3s/);
		detect("entrance animation under reduced motion", await attempt("motion", () => motionChecks(session, {
			inject: css("html.lb-ui .popup-support { animation: popup-enter 320ms !important; }"),
		})), /onlineSupport animationName=popup-enter/);
		detect("broken Tab order", await attempt("keyboard", () => keyboardChecks(session, {
			inject: page => page.evaluate(() => { document.getElementById("onlineSupport").tabIndex = 1; }),
		})), /Tab order follows the visual order.*Tab onlineSupport → options/);
		const noRing = css("html.lb-ui :focus-visible { outline: none !important; }");
		detect("missing focus ring", await attempt("keyboard", () => keyboardChecks(session, { inject: noRing })),
			/visible focus ring on every control.*options: outline none/);
		detect("missing focus ring on pixels", await attempt("pixels", () => pixelChecks(session, "light", {
			inject: noRing, states: ["focus"],
		})), /visible focus contrast.*focus\/surface-raised 1\./);
		detect("description not associated", await attempt("structure", () => structureChecks(session, {
			inject: page => page.evaluate(() => document.getElementById("discardTime").removeAttribute("aria-describedby")),
		})), /explanatory line.*#discardTime aria-describedby=null/);
		detect("legacy theme link", await attempt("structure", () => structureChecks(session, {
			inject: page => page.evaluate(() => {
				const link = document.createElement("link");
				link.id = "themeLink";
				document.head.append(link);
			}),
		})), /token stylesheet only.*#themeLink present/);
		detect("visible original branding", await attempt("structure", () => structureChecks(session, {
			inject: page => page.evaluate(() => document.querySelector("main").prepend("LeechBlock")),
		})), /no logo or visible original branding.*visible LeechBlock text/);
		detect("horizontal overflow in the real popup", await attempt("fit", () => fitChecks(session, {
			inject: () => {
				chrome.extension.getViews({ type: "popup" })[0].document.getElementById("cancelOverride").style.width = "420px";
			},
		})), /real popup fits.*(popup width|horizontal scroll|outside the popup)/);
		detect("popup taller than 600px", await attempt("fit", () => fitChecks(session, {
			inject: () => { chrome.extension.getViews({ type: "popup" })[0].document.querySelector("main").style.paddingBottom = "200px"; },
		})), /real popup fits.*vertical scroll/);
		const page = await popupPage(session);
		const before = session.errors.length + session.csp.length;
		await page.evaluate(() => {
			const script = document.createElement("script");
			script.textContent = "globalThis.popupInlineScriptRan = true;";
			document.head.append(script);
		});
		await new Promise(resolve => setTimeout(resolve, 300));
		await page.close();
		detect("inline script CSP violation", [errorsResult(session)].filter(() => session.errors.length + session.csp.length > before),
			/CSP script-src-elem/);
	} finally {
		await session.context.close();
	}
}

// ---------------------------------------------------------------- main

let server;
try {
	console.log(`Evidence: ${out}`);
	server = await startFixture();
	fixture = `http://127.0.0.1:${server.address().port}`;
	const extension = copyWorkingTree("current");
	let current = null;
	for (const lang of ["en", "it"]) {
		for (const scale of [1, 2]) {
			const behaviorResult = await runCurrent(extension, lang, scale);
			if (behaviorResult && !behaviorResult.error) current = behaviorResult;
		}
	}
	const base = await runBase().catch(error => {
		report("base", result("base run", [String(error.stack)]));
		return null;
	});
	if (current && base) for (const item of differentialChecks(current, base)) report("current vs base", item);
	else report("current vs base", result("differential", ["a behavior run is unavailable"]));
	if (selfTest) {
		if (!current) report("self-test", result("reference behavior", ["the current behavior run is unavailable"]));
		else await negativeControls(current);
	}
} catch (error) {
	report("setup", result("browser run", [String(error?.stack ?? error)]));
} finally {
	if (server) await new Promise(resolve => server.close(resolve));
	const lowerThanReference = measurements.filter(pair => pair.reference - pair.value > 0.1);
	fs.writeFileSync(join(out, "measurements.json"), JSON.stringify({ measurements, lowerThanReference }, null, 2));
	console.log(`\n${passes} passed, ${failures} failed. ${lowerThanReference.length} measurements more than 0.1 below their reference.`);
	console.log(`Screenshots and measurements: ${out}`);
	process.exitCode = failures ? 1 : 0;
}
