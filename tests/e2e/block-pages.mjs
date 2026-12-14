/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { blockMotionExceptions, blockPaintGeometry } from "./lib/block-visuals.mjs";
import { extensionUnderTest } from "./lib/extension-under-test.mjs";
import { playwrightCLI } from "./lib/playwright-session.mjs";
import { readPixels } from "./lib/token-pixels.mjs";

const extension = extensionUnderTest ?? fileURLToPath(new URL("../../", import.meta.url));
const out = fs.mkdtempSync(join(tmpdir(), "lbng-block-pages-"));
const selfTest = process.argv.includes("--self-test");
const strings = {
	en: {
		title: "Site Blocked", blocked: "Site blocked", delayed: "Access after a wait", password: "Password required",
		group: "Block set", until: "Scheduled unblock", delayUntil: "Group unblock time", noEnd: "No unblock time is currently available.",
		keyword: "Matched keyword: Quartz", countdown: "Access in 42 s", restart: "Restart countdown",
		interruption: "The countdown stopped because you left this page. Restart it and stay on this page until it finishes.",
		passwordLabel: "Enter the password to access this site", submit: "Unlock", error: "Incorrect password. Try again.",
	},
	it: {
		title: "Sito bloccato", blocked: "Sito bloccato", delayed: "Attesa prima di accedere", password: "Password richiesta",
		group: "Gruppo di blocco", until: "Sblocco previsto", delayUntil: "Sblocco del gruppo",
		noEnd: "Al momento non è disponibile un orario di sblocco.",
		keyword: "Parola chiave trovata: Quartz", countdown: "Accesso tra 42 s", restart: "Riavvia il conto alla rovescia",
		interruption: "Il conto alla rovescia si è interrotto perché hai lasciato questa pagina. Riavvialo e rimani qui fino al termine.",
		passwordLabel: "Inserisci la password per accedere al sito", submit: "Sblocca", error: "Password errata. Riprova.",
	},
};

async function runBrowser(site, lang, scale) {
	const profile = `${lang}-${scale}x`;
	const session = `lbng-block-${profile}-${crypto.randomUUID().slice(0, 8)}`;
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
			contextOptions: { locale, viewport: { width: 768, height: 900 }, deviceScaleFactor: scale },
		},
	}));
	const input = { site, lang, scale, out, strings: strings[lang], selfTest: selfTest && lang === "en" && scale === 1 };
	fs.writeFileSync(join(out, code),
		`async page => (${exercise})(page, ${JSON.stringify(input)}, ${readPixels}, ${blockPaintGeometry}, ${blockMotionExceptions})`);
	try {
		await playwrightCLI(out, session, "open", "about:blank", `--profile=${profile}`, `--config=${config}`);
		const { result } = await playwrightCLI(out, session, "run-code", `--filename=${code}`);
		return JSON.parse(result);
	} finally {
		await playwrightCLI(out, session, "close");
	}
}

// Serialized for playwright-cli. No service-worker or extension-page behavior is
// stubbed: the worker loads saved options and navigates to and from the block pages.
async function exercise(initialPage, { site, lang, scale, out, strings, selfTest }, readPixels, paintGeometry, motionExceptions) {
	const context = initialPage.context();
	context.setDefaultTimeout(7500);
	const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 10000 });
	const origin = worker.url().replace(/\/[^/]+$/, "");
	const results = [];
	const errors = [];
	const violations = [];
	const externalRequests = new Set();
	const group = "Reading and research";
	const message = "Finish your notes first.\nThen take a short break.";
	const fixturePassword = "Open the fixture";
	const rootIDs = { blocked: "lbBlockingPage", delayed: "lbDelayingPage", password: "lbPasswordPage" };
	const required = [
		"style#customStyle", "#lbLogoDiv", "#lbLogoImg.logo", "#lbWarningMsgDiv h1", "#lbBlockedDiv",
		"a#lbBlockedURLLink > #lbBlockedURL", "#lbBlockedSet", "#lbKeywordMatched #lbKeywordMatch.keyword",
		"#lbUnblockText #lbUnblockTime.time", "#lbCustomMsgDiv blockquote#lbCustomMsg",
	];
	const byKind = {
		blocked: [],
		delayed: ["#lbCountdownText #lbDelaySeconds.delay"],
		password: ["#lbPasswordDiv form#lbPasswordForm", "input#lbPasswordInput[type=password]", "button#lbPasswordSubmit[type=submit]"],
	};
	const delaySeconds = 4;
	const updatedDelaySeconds = 8;
	const tagDisplay = "div { display: block; } p { display: block; }";
	let page = initialPage;
	let sequence = 0;
	let scope = "";
	const check = (name, passed, detail = "") => results.push({ name: `${scope}${name}`, passed, detail });
	const locator = id => page.locator(`#${id}`);
	const text = id => locator(id).innerText();
	const present = id => locator(id).isVisible();

	context.on("weberror", error => errors.push(error.error().message));
	context.on("console", entry => {
		if (entry.type() === "error") errors.push(entry.text());
	});
	context.on("request", request => {
		const url = request.url();
		if (url.startsWith(`${origin}/`) || url.startsWith(`${site}/`) || /^(data:|about:)/.test(url)) return;
		externalRequests.add(url);
	});
	await context.exposeBinding("reportBlockCsp", (_, directive) => violations.push(directive));
	await context.addInitScript(() => {
		if (location.protocol !== "chrome-extension:") return;
		document.addEventListener("securitypolicyviolation", event => window.reportBlockCsp(event.violatedDirective));
		if (location.pathname !== "/delayed.html") return;
		// Record the initial countdown text as soon as the worker's value is rendered.
		const observer = new MutationObserver(() => {
			const display = document.getElementById("lbDelaySeconds");
			if (Number(display?.textContent) > 0) {
				window.testInitialCountdown = document.getElementById("lbCountdownText").innerText;
				observer.disconnect();
			}
		});
		observer.observe(document, { childList: true, subtree: true, characterData: true });
	});

	async function saveOptions(options) {
		await worker.evaluate(async options => {
			await chrome.storage.local.set(options);
			retrieveOptions(false);
		}, options);
		const deadline = Date.now() + 7500;
		do {
			if (await worker.evaluate(options => gGotOptions && Object.keys(options).every(key =>
				JSON.stringify(gOptions[key]) === JSON.stringify(options[key])
			), options)) return;
			await new Promise(resolve => setTimeout(resolve, 30));
		} while (Date.now() < deadline);
		throw new Error("The worker did not load the saved fixture options");
	}

	async function seed(kind, theme, populated, attributes) {
		const { options, unblockTime } = await worker.evaluate(({ kind, theme, populated, attributes, group, message, fixturePassword, delaySeconds }) => {
			const tomorrow = new Date();
			tomorrow.setHours(24, 0, 0, 0);
			const days = Array(7).fill(true);
			if (populated) days[tomorrow.getDay()] = false;
			const sites = `127.0.0.1*/target*${populated ? "\n~Quartz" : ""}`;
			const regexps = getRegExpSites(sites, false);
			const options = {
				theme, numSets: "2", autoExportSync: false, customStyle: "", disableLink: !populated,
				sites2: sites, blockRE2: regexps.block, allowRE2: regexps.allow, referRE2: regexps.refer, keywordRE2: regexps.keyword,
				times2: "0000-2400", days2: days, setName2: populated ? group : "",
				customMsg2: populated ? message : "", showKeyword2: true,
				blockURL2: `${kind}.html?$S&$U`, delaySecs2: String(populated ? 42 : delaySeconds),
				delayCancel2: !populated, delayAutoLoad2: true, passwordSetSpec2: fixturePassword, ...attributes,
			};
			return { options, unblockTime: tomorrow.toLocaleString() };
		}, { kind, theme, populated, attributes, group, message, fixturePassword, delaySeconds });
		await saveOptions(options);
		return unblockTime;
	}

	async function open(kind, theme, populated, attributes = {}, system = theme === "light" ? "dark" : "light") {
		// Successful delay and password navigation grants access on that tab.
		// Start each independent fixture with an unused tab.
		if (page !== initialPage) await page.close();
		page = await context.newPage();
		await page.emulateMedia({ colorScheme: system, reducedMotion: theme ? "no-preference" : "reduce" });
		await page.bringToFront();
		const unblockTime = await seed(kind, theme, populated, attributes);
		const target = `${site}/target/${++sequence}/${"unsplit-long-path".repeat(12)}?one=1&two=2#end`;
		try {
			await page.goto(target, { waitUntil: "commit" });
		} catch (error) {
			if (!/ERR_ABORTED|interrupted by another navigation/i.test(String(error))) throw error;
		}
		const shortened = target.slice(0, 57) + "...";
		const prefix = `${origin}/${kind}.html?2&`;
		await page.waitForFunction(({ prefix, shortened }) => location.href.startsWith(prefix)
			&& document.querySelector("#lbBlockedURL")?.textContent === shortened, { prefix, shortened });
		await page.waitForFunction(() => document.querySelector("#lbLogoImg")?.naturalWidth > 0);
		await page.evaluate(() => document.fonts.ready.then(() => {}));
		return { target, shortened, unblockTime };
	}

	async function noSupport() {
		return page.evaluate(() => !document.querySelector("#lbSupportDiv, [data-i18n^=support]")
			&& !/LeechBlock|making a contribution|writing a review|con una donazione|scrivendo una recensione/i.test(document.body.innerText)
			&& ![...document.links].some(link =>
				/(?:proginosko\.com|paypal\.(?:me|com)|chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(link.href)));
	}

	async function missingSelectors(kind) {
		return page.evaluate(selectors => selectors.filter(selector => document.querySelectorAll(selector).length !== 1),
			[`html#${rootIDs[kind]}.lb-ui`, ...required, ...byKind[kind]]);
	}

	async function verifyContent(kind, fixture, populated) {
		const name = populated ? group : (lang === "it" ? "Gruppo 2" : "Block set 2");
		const title = `${strings.title} (${name})`;
		const missing = await missingSelectors(kind);
		check("required-ids-and-classes", missing.length === 0, missing.join(", "));
		check("localization", await page.locator("html").getAttribute("lang") === lang
			&& await page.locator("#lbWarningMsgDiv h1").innerText() === strings[kind]
			&& await page.title() === title);
		check("site", await text("lbBlockedURL") === fixture.shortened
			&& await locator("lbBlockedURLLink").getAttribute("href") === (populated ? fixture.target : null));
		check("group", await text("lbBlockedSet") === name
			&& await page.locator(".block-details dt").first().innerText() === strings.group);
		check("keyword", populated
			? await present("lbKeywordMatched") && await text("lbKeywordMatched") === strings.keyword && await text("lbKeywordMatch") === "Quartz"
			: !await present("lbKeywordMatched"));
		check("personal-message", populated
			? await present("lbCustomMsgDiv") && await text("lbCustomMsg") === message
			: !await present("lbCustomMsgDiv"));
		if (kind === "delayed" && !populated) {
			check("optional-group-unblock-time", !await present("lbUnblockText"));
		} else {
			const expected = populated ? fixture.unblockTime : strings.noEnd;
			const actual = await text("lbUnblockTime");
			check(populated ? "scheduled-unblock" : "no-end-sentence",
				await present("lbUnblockTime") && actual === expected
				&& await page.locator("#lbUnblockText").evaluate(row => row.previousElementSibling.innerText)
					=== (kind === "delayed" ? strings.delayUntil : strings.until), actual);
		}
		check("neutral-mark", await present("lbLogoImg")
			&& await locator("lbLogoImg").getAttribute("src") === "/images/block-mark.svg"
			&& await locator("lbLogoImg").getAttribute("alt") === ""
			&& !await locator("lbLogoImg").evaluate(img => img.closest("a")));
		check("no-original-promotion", await noSupport());
	}

	async function verifyTheme(theme, system) {
		const effective = theme || system;
		const expectedScheme = theme || "light dark";
		const rendered = await page.evaluate(() => {
			const root = document.documentElement;
			const body = getComputedStyle(document.body);
			const card = getComputedStyle(document.querySelector(".lb-card"));
			return {
				attribute: root.getAttribute("data-theme"), scheme: getComputedStyle(root).colorScheme,
				background: body.backgroundColor, layers: body.backgroundImage, padding: card.padding, radius: card.borderRadius,
				font: body.fontFamily, fontSize: body.fontSize, lineHeight: body.lineHeight, raised: card.backgroundColor,
				scale: devicePixelRatio, systemDark: matchMedia("(prefers-color-scheme: dark)").matches,
			};
		});
		const dark = effective === "dark";
		const { attribute, scheme, background, layers, padding, radius, font, fontSize, lineHeight, raised } = rendered;
		check("computed-theme", attribute === (theme || null) && scheme === expectedScheme
			&& rendered.systemDark === (system === "dark")
			&& background === (dark ? "rgb(11, 13, 16)" : "rgb(244, 243, 239)")
			&& raised === (dark ? "rgb(23, 28, 34)" : "rgb(255, 255, 255)")
			&& layers.includes("feTurbulence") && layers.includes("radial-gradient")
			&& padding === "24px" && radius === "12px" && font.startsWith("system-ui")
			&& fontSize === "16px" && lineHeight === "25.6px" && rendered.scale === scale,
			JSON.stringify({ attribute, scheme, background, raised }));
	}

	async function verifyWidths(state = "") {
		for (const width of [390, 768, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			const sizes = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth, document.body.scrollWidth]);
			check(`no-horizontal-scroll/${state ? `${state}/` : ""}${width}`, sizes[1] <= sizes[0] && sizes[2] <= sizes[0], sizes.join("/"));
		}
		await page.setViewportSize({ width: 768, height: 900 });
	}

	async function reducedMotion() {
		await page.emulateMedia({ reducedMotion: "reduce" });
		const issues = await page.evaluate(motionExceptions);
		check("reduced-motion", issues.length === 0, issues.join(", "));
		await page.emulateMedia({ reducedMotion: "no-preference" });
	}

	async function screenshot(name) {
		return page.screenshot({ path: `${out}/${lang}-${scale}x-${name}.png`, caret: "hide", animations: "disabled" });
	}

	async function sheet(css) {
		await page.evaluate(css => {
			const style = new CSSStyleSheet();
			style.replaceSync(css);
			document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
		}, css);
	}

	async function removeSheet(count = 1) {
		await page.evaluate(count => { document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, -count); }, count);
	}

	async function contrast() {
		await page.evaluate(async () => {
			await new Promise(requestAnimationFrame);
			await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
		});
		const { text, strokes } = await page.evaluate(paintGeometry);
		const capture = () => page.screenshot({ caret: "hide" });
		const visible = await capture();
		await sheet(".block-card, .block-card * { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }");
		const filled = strokes.some(stroke => stroke.outerOnly);
		let base, unfilled;
		try {
			base = await capture();
			if (filled) {
				await sheet(".lb-button--primary { background-color: transparent !important; border-color: transparent !important; }");
				unfilled = await capture();
			}
		} finally {
			await removeSheet(filled ? 2 : 1);
		}
		const samples = await page.evaluate(readPixels, {
			scale, text, strokes, graphics: [], visible: visible.toString("base64"),
			background: base.toString("base64"), unfilled: unfilled?.toString("base64"),
		});
		const measurements = [
			...samples.text.map(({ ratio }, i) => ({ id: text[i].id, ratio, threshold: 4.5 })),
			...samples.strokes.map(({ outer, inner }, i) => ({
				id: strokes[i].id, ratio: Math.min(outer, inner ?? Infinity), threshold: 3,
			})),
		];
		const failed = measurements.filter(({ ratio, threshold }) => ratio < threshold);
		for (const stroke of strokes) if (stroke.width < (stroke.outline ? 3 : 1)) failed.push({ id: stroke.id, ratio: 1 });
		return { failed, measurements };
	}

	async function verifyContrast(state, expectedStrokes = []) {
		const { failed, measurements } = await contrast();
		const minimum = threshold => Math.min(...measurements.filter(item => item.threshold === threshold).map(item => item.ratio));
		const absent = expectedStrokes.filter(id => !measurements.some(item => item.threshold === 3 && item.id === id));
		check(`contrast/${state}`, Number.isFinite(minimum(4.5)) && failed.length === 0 && absent.length === 0,
			JSON.stringify({ text: minimum(4.5).toFixed(2), stroke: Number.isFinite(minimum(3)) ? minimum(3).toFixed(2) : null, failed, absent }));
	}

	async function keyboardFocus(id) {
		// Begin just before the target in sequential focus order, then use Tab.
		await locator(id).evaluate(element => {
			const start = document.createElement("span");
			start.id = "testKeyboardStart";
			start.tabIndex = 0;
			start.style.cssText = "position:fixed;opacity:0";
			element.before(start);
			start.focus();
		});
		await page.keyboard.press("Tab");
		await locator("testKeyboardStart").evaluate(element => element.remove());
		check(`keyboard-focus/${id}`, await locator(id).evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
	}

	async function negativeControls() {
		await locator("lbWarningMsgDiv").evaluate(el => { el.id = "testMissingId"; });
		check("mutation/missing-id", (await missingSelectors("blocked")).includes("#lbWarningMsgDiv h1"));
		await locator("testMissingId").evaluate(el => { el.id = "lbWarningMsgDiv"; });
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.id = "testSupport";
			link.href = "https://www.paypal.com/";
			link.textContent = "Support";
			document.body.append(link);
		});
		check("mutation/support-link", !await noSupport());
		await locator("testSupport").evaluate(el => el.remove());
		await sheet("#blockHeading { color: rgb(220, 220, 220) !important; }");
		try {
			check("mutation/low-contrast", (await contrast()).failed.some(item => item.id === "blockHeading" && item.ratio < 4.5));
		} finally {
			await removeSheet();
		}
		await page.emulateMedia({ reducedMotion: "reduce" });
		await sheet("#blockHeading#blockHeading::after { transition-duration: 120ms !important; }");
		check("mutation/reduced-motion", (await page.evaluate(motionExceptions)).includes("blockHeading::after"));
		await removeSheet();
		await page.emulateMedia({ reducedMotion: "no-preference" });
	}

	async function verifyLogoRules(kind, theme) {
		for (const id of ["lbLogoDiv", "lbLogoImg"]) {
			const customStyle = `#${id} { display: none; }`;
			await open(kind, theme, true, { customStyle });
			const other = id === "lbLogoDiv" ? "lbLogoImg" : "lbLogoDiv";
			check(`custom-css/${id}`, await locator("customStyle").textContent() === customStyle
				&& await locator(id).evaluate(el => getComputedStyle(el).display) === "none"
				&& await locator(other).evaluate(el => getComputedStyle(el).display) !== "none"
				&& !await present("lbLogoImg"));
		}
		const customStyle = ".logo { display: none; }";
		await open(kind, theme, true, { customStyle });
		const hidden = async () => await locator("customStyle").textContent() === customStyle
			&& await locator("lbLogoImg").evaluate(el => getComputedStyle(el).display === "none")
			&& !await present("lbLogoImg");
		check("custom-css/logo-class", await hidden());
		if (selfTest && kind === "blocked" && theme === "light") {
			await sheet(".block-header .logo { display: block; }");
			check("mutation/logo-specificity", !await hidden() && await present("lbLogoImg"));
		}
	}

	async function verifyPassword(target, theme) {
		const field = locator("lbPasswordInput");
		const button = locator("lbPasswordSubmit");
		check("labeled-field-and-button", await field.evaluate(el => [...el.labels].map(label => label.textContent).join(""))
			=== strings.passwordLabel && await button.innerText() === strings.submit && await button.isEnabled());
		check("initial-focus", await field.evaluate(el => el === document.activeElement));
		await page.evaluate(() => document.activeElement.blur());
		await verifyContrast("rest", ["lbPasswordInput", "lbPasswordSubmit"]);
		await keyboardFocus("lbPasswordInput");
		await field.fill("wrong");
		await verifyContrast("typing-with-focus", ["lbPasswordInput/focus"]);
		await field.press("Enter");
		const error = locator("lbPasswordError");
		const hasError = async () => await field.inputValue() === ""
			&& await field.evaluate(el => el.classList.contains("error") && el === document.activeElement)
			&& await field.getAttribute("aria-invalid") === "true"
			&& await field.getAttribute("aria-describedby") === "lbPasswordError"
			&& await error.isVisible() && await error.innerText() === strings.error && await error.getAttribute("role") === "alert"
			&& page.url().startsWith(`${origin}/password.html?`);
		check("incorrect-password", await hasError());
		await screenshot(`${theme}-password-error`);
		await verifyWidths("password-error");
		await reducedMotion();
		await verifyContrast("error-with-focus", ["lbPasswordInput", "lbPasswordInput/focus", "lbPasswordError"]);
		if (selfTest && theme === "light") {
			await error.evaluate(el => { el.hidden = true; });
			check("mutation/hidden-password-error", !await hasError());
			await error.evaluate(el => { el.hidden = false; });
		}
		await field.fill(fixturePassword);
		check("error-clears-on-edit", !await error.isVisible() && await field.getAttribute("aria-invalid") === null
			&& !await field.evaluate(el => el.classList.contains("error")));
		await keyboardFocus("lbPasswordSubmit");
		await button.hover();
		await verifyContrast("primary-hover-with-focus", ["lbPasswordSubmit", "lbPasswordSubmit/focus"]);
		await button.press("Enter");
		await page.waitForURL(target);
		check("correct-password-opens-site", await page.locator("#fixture").isVisible());
	}

	async function showsCount(seconds, timeout = 2500) {
		try {
			await page.waitForFunction(seconds => {
				const display = document.getElementById("lbDelaySeconds");
				return display?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
					&& Number(display.textContent) === seconds;
			}, seconds, { polling: 50, timeout });
			return true;
		} catch (error) {
			if (error.name !== "TimeoutError") throw error;
			return false;
		}
	}

	async function withInterruptedDelay(seconds, verify) {
		if (!await showsCount(seconds - 1)) throw new Error("Initial countdown did not decrement");
		// Playwright defaults to emulated focus on every Chromium page.
		// Disable that override so real tab activation drives document.hasFocus().
		const devtools = await context.newCDPSession(page);
		await devtools.send("Emulation.setFocusEmulationEnabled", { enabled: false });
		const other = await context.newPage();
		try {
			await other.bringToFront();
			await page.waitForFunction(() => !document.hasFocus() && !document.querySelector("#lbDelayInterruption").hidden,
				null, { polling: 100 });
			const remaining = Number(await locator("lbDelaySeconds").textContent());
			await page.bringToFront();
			await page.waitForFunction(() => document.hasFocus());
			await verify(remaining, other, devtools);
		} finally {
			await other.close();
			await devtools.detach();
		}
	}

	async function observeRestart(target, seconds, afterTick) {
		const restart = locator("lbDelayRestart");
		let activatedAt;
		await page.exposeFunction("recordRestartActivation", time => { activatedAt = time; });
		await restart.evaluate(el => el.addEventListener("click", () => window.recordRestartActivation(Date.now()),
			{ capture: true, once: true }));
		const arrival = page.waitForURL(target, { waitUntil: "commit", timeout: seconds * 1000 + 5000 }).then(() => Date.now());
		const countdown = (async () => {
			await restart.press("Enter");
			const reset = await showsCount(seconds);
			const restartHidden = !await restart.isVisible();
			const decrements = reset && await showsCount(seconds - 1);
			if (decrements && afterTick) await afterTick();
			return { reset, restartHidden, decrements };
		})();
		const [arrivedAt, observed] = await Promise.all([arrival, countdown]);
		const fixture = page.locator("#fixture");
		await fixture.waitFor({ state: "visible" });
		return { ...observed, opensSite: await fixture.isVisible(), elapsedMs: activatedAt === undefined ? null : arrivedAt - activatedAt };
	}

	function waitedFullDelay({ elapsedMs }, seconds) {
		return elapsedMs !== null && elapsedMs >= (seconds - 1) * 1000;
	}

	function checkRestart(observed, seconds) {
		check("restart-resets-and-runs", observed.reset && observed.restartHidden);
		check("restart-visibly-decrements", observed.decrements);
		check("restart-opens-site", observed.opensSite);
		check("restart-waits-full-delay", waitedFullDelay(observed, seconds),
			`elapsed=${observed.elapsedMs} ms, minimum=${(seconds - 1) * 1000} ms`);
	}

	async function verifyDelay(target, theme) {
		await withInterruptedDelay(delaySeconds, async remaining => {
			const interruption = page.getByRole("status");
			const restart = locator("lbDelayRestart");
			check("interruption-and-restart-instructions", await interruption.innerText() === strings.interruption
				&& !await present("lbCountdownText") && await restart.isVisible() && await restart.innerText() === strings.restart);
			await screenshot(`${theme}-delay-interrupted`);
			await verifyWidths();
			await reducedMotion();
			await verifyContrast("interrupted", ["lbDelayRestart", "lb-alert lb-alert--warning"]);
			await keyboardFocus("lbDelayRestart");
			await restart.hover();
			await verifyContrast("restart-hover-with-focus", ["lbDelayRestart", "lbDelayRestart/focus"]);
			check("return-does-not-resume", await restart.isVisible() && remaining > 0 && remaining < delaySeconds
				&& Number(await locator("lbDelaySeconds").textContent()) === remaining);
			checkRestart(await observeRestart(target, delaySeconds), delaySeconds);
		});
	}

	async function installInPageRestart(seconds) {
		await locator("lbDelayRestart").evaluate((restart, seconds) => {
			restart.onclick = () => {
				document.getElementById("lbDelayInterruption").hidden = true;
				document.getElementById("lbCountdownText").hidden = false;
				startCountdown(document.getElementById("lbDelaySeconds"), seconds, true);
			};
		}, seconds);
	}

	async function verifyUpdatedDelay(mutate = false) {
		const { target } = await open("delayed", "light", true, { delaySecs2: String(delaySeconds), delayCancel2: true });
		const delayedURL = page.url();
		const updatedMessage = "The wait was updated.";
		const updatedStyle = "#lbLogoImg { display: none; }";
		await withInterruptedDelay(delaySeconds, async (_, other, devtools) => {
			await saveOptions({
				delaySecs2: String(updatedDelaySeconds), delayCancel2: false, theme: "dark",
				customMsg2: updatedMessage, customStyle: updatedStyle, days2: Array(7).fill(true),
			});
			if (mutate) await installInPageRestart(delaySeconds);
			const observed = await observeRestart(target, updatedDelaySeconds, async () => {
				check("restart-reloads-block-info", page.url() === delayedURL
					&& await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.type) === "reload"
					&& await page.locator("html").getAttribute("data-theme") === "dark"
					&& await text("lbCustomMsg") === updatedMessage && await present("lbCustomMsgDiv")
					&& await locator("customStyle").textContent() === updatedStyle && !await present("lbLogoImg")
					&& !await present("lbDelayUnblock")
					&& await text("lbKeywordMatched") === strings.keyword && await present("lbKeywordMatched"));
				await devtools.send("Emulation.setFocusEmulationEnabled", { enabled: false });
				await other.bringToFront();
				try {
					await page.waitForFunction(() => !document.hasFocus(), null, { polling: 50 });
					const remaining = Number(await locator("lbDelaySeconds").textContent());
					check("restart-uses-updated-focus-setting", remaining > 1 && await showsCount(remaining - 1)
						&& !await present("lbDelayInterruption"));
				} finally {
					await page.bringToFront();
				}
			});
			if (mutate) {
				check("mutation/stale-in-page-restart", !observed.reset && observed.opensSite && observed.elapsedMs !== null
					&& !waitedFullDelay(observed, updatedDelaySeconds), `elapsed=${observed.elapsedMs} ms`);
			} else {
				checkRestart(observed, updatedDelaySeconds);
			}
		});
	}

	async function removeHiddenRule() {
		await page.evaluate(() => {
			const blockSheet = [...document.styleSheets].find(sheet => sheet.href?.endsWith("/block.css"));
			const hiddenRule = [...blockSheet.cssRules].find(rule => rule.selectorText?.endsWith(" [hidden]"));
			hiddenRule.style.removeProperty("display");
		});
	}

	async function verifyTagStyles() {
		await open("password", "light", false, { customStyle: tagDisplay });
		const errorHidden = async () => !await present("lbPasswordError");
		check("tag-css/password-error-hidden", await errorHidden());
		const field = locator("lbPasswordInput");
		await field.fill("wrong");
		await field.press("Enter");
		check("tag-css/password-error-shown-on-rejection", !await errorHidden());
		await field.fill("editing");
		check("tag-css/password-error-hidden-after-edit", await errorHidden());
		if (selfTest) {
			await removeHiddenRule();
			check("mutation/tag-css-shows-password-error", !await errorHidden());
		}

		const { target } = await open("delayed", "light", false, { customStyle: tagDisplay });
		check("tag-css/absent-unblock-time-hidden", !await present("lbDelayUnblock"));
		check("tag-css/restart-hidden-while-counting", !await present("lbDelayInterruption") && !await present("lbDelayRestart"));
		await withInterruptedDelay(delaySeconds, async () => {
			check("tag-css/countdown-hidden-when-interrupted", !await present("lbCountdownText") && await present("lbDelayRestart"));
			checkRestart(await observeRestart(target, delaySeconds), delaySeconds);
		});
	}

	async function verifyDuplicateIntervalMutation() {
		const seconds = 6;
		const { target } = await open("delayed", "light", false, { customStyle: tagDisplay, delaySecs2: String(seconds) });
		await removeHiddenRule();
		check("mutation/tag-css-exposes-restart-and-unblock-time", await present("lbDelayRestart") && await present("lbDelayUnblock"));
		await installInPageRestart(seconds);
		// Leave at least two ticks elapsed before starting the second interval.
		if (!await showsCount(seconds - 2, 3500)) throw new Error("First interval did not tick twice");
		const observed = await observeRestart(target, seconds);
		check("mutation/duplicate-interval", observed.reset && observed.opensSite && observed.elapsedMs !== null
			&& !waitedFullDelay(observed, seconds), `elapsed=${observed.elapsedMs} ms`);
	}

	async function verifyLegacyTextStyles() {
		const customStyle = ".time, .delay, .keyword { font-weight: 400; font-variant-numeric: normal; }";
		await open("delayed", "light", true, { customStyle });
		const textStylesApply = () => page.evaluate(() => ["lbUnblockTime", "lbDelaySeconds", "lbKeywordMatch"].every(id => {
			const style = getComputedStyle(document.getElementById(id));
			return style.fontWeight === "400" && style.fontVariantNumeric === "normal";
		}));
		check("custom-css/legacy-text-classes", await textStylesApply());
		if (selfTest) {
			await sheet(".block-info :is(.time, .delay, .keyword) { font-weight: 650; }");
			check("mutation/legacy-text-specificity", !await textStylesApply());
		}
	}

	for (const theme of ["light", "dark"]) {
		const system = theme === "light" ? "dark" : "light";
		for (const kind of Object.keys(rootIDs)) {
			for (const populated of [true, false]) {
				scope = `${theme}/${kind}/${populated ? "populated" : "plain"}/`;
				try {
					const fixture = await open(kind, theme, populated);
					if (kind === "delayed" && populated) {
						check("countdown-at-start", await page.evaluate(() => window.testInitialCountdown) === strings.countdown);
						check("countdown-is-not-a-live-region", !await locator("lbDelaySeconds").evaluate(el =>
							el.closest("[aria-live]:not([aria-live=off]),[role=alert],[role=status],[role=log],[role=timer][aria-live]")));
					}
					await verifyContent(kind, fixture, populated);
					await verifyTheme(theme, system);
					if (populated) {
						await screenshot(`${theme}-${kind}`);
						await verifyWidths();
						await reducedMotion();
						await keyboardFocus("lbBlockedURLLink");
						await verifyContrast("link-with-focus", ["lbBlockedURLLink/focus"]);
						if (selfTest && theme === "light" && kind === "blocked") await negativeControls();
						await verifyLogoRules(kind, theme);
					} else if (kind === "delayed") {
						await verifyDelay(fixture.target, theme);
					} else {
						await verifyWidths();
						await screenshot(`${theme}-${kind}-no-end`);
						if (kind === "password") await verifyPassword(fixture.target, theme);
						else await verifyContrast("no-end");
					}
				} catch (error) {
					check("scenario-completed", false, String(error));
				}
			}
		}
	}
	for (const system of ["light", "dark"]) {
		for (const kind of Object.keys(rootIDs)) {
			scope = `auto-${system}/${kind}/`;
			try {
				await open(kind, "", true, {}, system);
				if (kind === "delayed") check("countdown-at-start", await page.evaluate(() => window.testInitialCountdown) === strings.countdown);
				await verifyTheme("", system);
				await verifyWidths();
			} catch (error) {
				check("scenario-completed", false, String(error));
			}
		}
	}
	for (const [name, run] of [
		["changed-delay", () => verifyUpdatedDelay()],
		["tag-styles", verifyTagStyles],
		["legacy-text-styles", verifyLegacyTextStyles],
		...(selfTest ? [
			["stale-restart-control", () => verifyUpdatedDelay(true)],
			["duplicate-interval-control", verifyDuplicateIntervalMutation],
		] : []),
	]) {
		scope = `${name}/`;
		try {
			await run();
		} catch (error) {
			check("scenario-completed", false, String(error));
		}
	}
	scope = "";
	check("no-console-or-page-errors", errors.length === 0, errors.join(" | "));
	check("no-csp-violations", violations.length === 0, violations.join(" | "));
	check("no-external-requests", externalRequests.size === 0, [...externalRequests].join(", "));
	return results;
}

const server = http.createServer((request, response) => {
	if (request.url === "/favicon.ico") {
		response.writeHead(204).end();
		return;
	}
	response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
	response.end("<!doctype html><title>Local fixture</title><p id='fixture'>Quartz</p>");
});
console.log(`Evidence: ${out}`);
await new Promise((resolve, reject) => {
	server.once("error", reject);
	server.listen(0, "127.0.0.1", resolve);
});
let passed = 0;
let failed = 0;
try {
	const site = `http://127.0.0.1:${server.address().port}`;
	for (const lang of ["en", "it"]) {
		for (const scale of [1, 2]) {
			try {
				for (const result of await runBrowser(site, lang, scale)) {
					if (result.passed) passed++;
					else failed++;
					console.log(`${result.passed ? "PASS" : "FAIL"} [${lang}/${scale}x/${result.name}]${result.detail ? ` — ${result.detail}` : ""}`);
				}
			} catch (error) {
				failed++;
				console.error(`FAIL [${lang}/${scale}x]`, error.message);
			}
		}
	}
} finally {
	await new Promise(resolve => server.close(resolve));
}
console.log(`${passed} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
