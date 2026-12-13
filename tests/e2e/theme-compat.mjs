/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readPixels } from "./lib/token-pixels.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const baseline = "a50b5ed80a8f5155f92e17ea705c383c6643fd0c";
const selfTest = process.argv.includes("--self-test");
const out = fs.mkdtempSync(join(tmpdir(), "lbng-theme-compat-"));
// T-013 redesigns the popup on the token stylesheet (ADR 0004), so its pixels
// no longer match the baseline. The popup leaves only this comparison: the
// current build still opens it in every scenario for the theme, settled and
// distinct-theme checks. tests/e2e/popup.mjs checks the new popup.
const comparePages = {
	options: "#form", blocked: "#lbBlockedURL", delayed: "#lbBlockedURL",
	password: "#lbBlockedURL", lockdown: "#form", override: "#form", stats: "#statsTable",
	"add-sites": "#form", diagnostics: "#form",
};
// Pages on lb-ui.css, without a theme link. The value is the element to wait for.
const tokenPages = { popup: "#options" };
const scenarios = [
	{ id: "light", theme: "light", system: "dark" },
	{ id: "dark", theme: "dark", system: "light" },
	{ id: "auto-light", theme: "", system: "light" },
	{ id: "auto-dark", theme: "", system: "dark" },
];
let passes = 0;
let failures = 0;

function record(name, passed, detail = "") {
	if (passed) passes++;
	else failures++;
	console.log(`${passed ? "PASS" : "FAIL"} [${name}]${detail ? ` — ${detail}` : ""}`);
}

function git(...args) {
	return execFileSync("git", args, { cwd: root });
}

function extractBaseline() {
	const dir = join(out, "baseline");
	const archive = join(out, "baseline.tar");
	fs.mkdirSync(dir);
	git("archive", "--format=tar", "-o", archive, baseline);
	const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
	execFileSync(tar, ["-xf", archive, "-C", dir]);
	fs.unlinkSync(archive);
	fs.cpSync(join(root, "jquery-ui"), join(dir, "jquery-ui"), { recursive: true });
	return dir;
}

function checkLegacyAssets(dir) {
	for (const name of ["common.js", "content.js", "content.css", "fonts.css", "fonts", "themes"]) {
		const baselineFiles = git("ls-tree", "-r", "--name-only", "-z", baseline, "--", name)
			.toString().split("\0").filter(Boolean);
		const changed = baselineFiles.filter(file =>
			!fs.existsSync(join(root, file)) || !fs.readFileSync(join(dir, file)).equals(fs.readFileSync(join(root, file)))
		);
		record(`legacy-assets/${name}`, baselineFiles.length > 0 && changed.length === 0,
			changed.length ? changed.join(", ") : `${baselineFiles.length} byte-identical files`);
	}
}

async function cli(session, ...args) {
	const command = ["--json", `-s=${session}`, ...args];
	const windows = process.platform === "win32";
	const flags = windows ? [
		"-NoProfile", "-NonInteractive", "-Command",
		`& playwright-cli ${command.map(arg => `'${arg.replaceAll("'", "''")}'`).join(" ")}`,
	] : command;
	const log = join(out, `${session}-${args[0]}`);
	const stdout = fs.openSync(`${log}.json`, "w");
	const stderr = fs.openSync(`${log}.stderr`, "w");
	let child;
	try {
		child = spawn(windows ? "powershell.exe" : "playwright-cli", flags, {
			cwd: out, stdio: ["ignore", stdout, stderr], windowsHide: true,
			env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
		});
	} finally {
		fs.closeSync(stdout);
		fs.closeSync(stderr);
	}
	// The detached Windows CLI daemon can inherit output handles. Wait for
	// the command process to exit instead of waiting for its pipes to close.
	const status = await new Promise((resolveExit, reject) => {
		child.once("error", reject);
		child.once("exit", resolveExit);
	});
	const result = JSON.parse(fs.readFileSync(`${log}.json`, "utf8"));
	if (result.isError) throw new Error(result.error);
	if (status !== 0) throw new Error(`playwright-cli ${args[0]} exited with status ${status}; see ${log}.stderr`);
	return result;
}

async function runBrowser(build, extension, input) {
	const session = `lbng-theme-${build}-${crypto.randomUUID().slice(0, 8)}`;
	const config = `${build}.json`;
	const code = `${build}.js`;
	fs.writeFileSync(join(out, config), JSON.stringify({
		browser: {
			browserName: "chromium",
			launchOptions: {
				channel: "chromium",
				executablePath: chromium.executablePath(),
				headless: true,
				args: [
					`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
					"--lang=en", "--accept-lang=en-US", "--disable-sync", "--disable-background-networking",
					"--disable-quic", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
					"--proxy-server=http://127.0.0.1:9",
				],
			},
			contextOptions: {
				locale: "en-US", timezoneId: "UTC", viewport: { width: 1240, height: 1000 },
				deviceScaleFactor: 1, ignoreHTTPSErrors: true,
			},
		},
	}));
	fs.writeFileSync(join(out, code),
		`async page => (${exercise})(page, ${JSON.stringify(input)}, ${readPixels})`);
	try {
		await cli(session, "open", "about:blank", `--profile=${build}-profile`, `--config=${config}`);
		const { result } = await cli(session, "run-code", `--filename=${code}`);
		return JSON.parse(result);
	} finally {
		await cli(session, "close");
	}
}

async function startFixture() {
	const keyPath = join(out, "loopback.key");
	const certPath = join(out, "loopback.crt");
	const args = [
		"req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
		"-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
		"-keyout", keyPath, "-out", certPath,
	];
	try {
		execFileSync("openssl", args, { stdio: "ignore" });
	} catch (error) {
		if (process.platform !== "win32" || error.code !== "ENOENT") throw error;
		const gitRoot = resolve(git("--exec-path").toString().trim(), "../../..");
		execFileSync(join(gitRoot, "usr", "bin", "openssl.exe"), args, { stdio: "ignore" });
	}
	const key = fs.readFileSync(keyPath);
	fs.unlinkSync(keyPath);
	const server = https.createServer({ key, cert: fs.readFileSync(certPath) }, (req, res) => {
		const url = new URL(req.url, "https://127.0.0.1");
		if (url.pathname === "/host.css") {
			res.writeHead(200, { "Content-Type": "text/css" });
			res.end("body { background: rgb(44, 66, 88); }");
			return;
		}
		res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
		if (url.pathname === "/lb-custom") {
			res.end(`<!doctype html><html data-theme="host" data-host-theme="preserve"><head>
				<title>Host block page</title><link id="themeLink" rel="stylesheet" href="/host.css">
				<style id="customStyle"></style></head><body>
				<a id="lbBlockedURLLink"><span id="lbBlockedURL">original URL</span></a>
				<span id="lbBlockedSet">original set</span><div id="lbCustomMsgDiv" style="display: none"><span id="lbCustomMsg"></span></div>
				<p id="custom-probe">Custom CSS probe</p></body></html>`);
			return;
		}
		const dark = url.pathname.endsWith("/dark");
		res.end(`<!doctype html><html style="color-scheme:${dark ? "dark" : "light"}"><head><title>Local host</title></head>
			<body style="background:${dark ? "#151515" : "#f4f4f4"};color:${dark ? "#f4f4f4" : "#151515"}">
			<h1>Local host</h1></body></html>`);
	});
	await new Promise((resolveListen, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolveListen);
	});
	return server;
}

// Serialized as a single playwright-cli run-code function. Browser APIs below
// operate on the unpacked extension, including its real MV3 service worker.
async function exercise(page, { build, out, site, comparePages, tokenPages, scenarios, selfTest }, readPixels) {
	const context = page.context();
	context.setDefaultTimeout(7500);
	// A token page has no theme link to wait for. Record its stored theme reads
	// and resolve each one a task after the page's own handler has run. A
	// MessageChannel task still runs while a test clock is paused.
	await context.addInitScript(() => {
		if (location.protocol !== "chrome-extension:" || location.pathname !== "/popup.html") return;
		const nextTask = () => new Promise(resolve => {
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => resolve();
			port2.postMessage(0);
		});
		window.themeCompatReads = [];
		for (const area of [chrome.storage.local, chrome.storage.sync]) {
			const get = area.get.bind(area);
			area.get = (...args) => {
				const promise = get(...args);
				if ([args[0]].flat().includes("theme")) window.themeCompatReads.push(promise.then(nextTask, nextTask));
				return promise;
			};
		}
	});
	const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 10000 });
	const origin = worker.url().replace(/\/[^/]+$/, "");
	const results = [];
	const screenshots = {};
	const mutations = {};
	const errors = [];
	const externalRequests = new Set();
	const fixedTime = new Date("2026-03-16T12:00:00Z");
	const blockedURL = "https://127.0.0.1/example";
	const allDays = [true, true, true, true, true, true, true];
	const common = {
		numSets: "1", setName1: "Compatibility fixture", autoExportSync: false, delaySecs1: "42",
		sites1: "", blockRE1: "", allowRE1: "", referRE1: "", keywordRE1: "",
		times1: "", limitMins1: "", warnSecs: "", customStyle: "",
	};

	const check = (name, passed, detail = "") => results.push({ name, passed, detail });
	async function test(name, fn) {
		try {
			await fn();
		} catch (error) {
			check(name, false, String(error));
		}
	}

	function track(tab) {
		tab.on("pageerror", error => errors.push(`${new URL(tab.url()).pathname}: ${error.message}`));
		return tab;
	}
	track(page);
	context.on("request", request => {
		const { origin, protocol } = new URL(request.url());
		if ((protocol === "http:" || protocol === "https:") && origin !== site) externalRequests.add(origin);
	});

	async function seed(options) {
		const seeded = await worker.evaluate(async options => {
			if (options.sites1) {
				const regexps = getRegExpSites(options.sites1, false);
				for (const key of ["block", "allow", "refer", "keyword"]) options[`${key}RE1`] = regexps[key];
			}
			await chrome.storage.local.clear();
			await chrome.storage.local.set(options);
			// Refresh production options through the worker's existing loader.
			retrieveOptions(false);
			return options;
		}, { ...common, ...options });
		const deadline = Date.now() + 7500;
		do {
			if (await worker.evaluate(options => gGotOptions && Object.keys(options).every(key =>
				JSON.stringify(gOptions[key]) === JSON.stringify(options[key])
			), seeded)) return;
			await new Promise(resolve => setTimeout(resolve, 30));
		} while (Date.now() < deadline);
		throw new Error("Service worker did not load seeded options");
	}

	async function openExtension(tab, name, theme, query = "") {
		await tab.goto(`${origin}/${name}.html${query}`);
		if (tokenPages[name]) {
			await tab.waitForFunction(() => [...document.styleSheets].some(sheet =>
				sheet.href?.endsWith("/lb-ui.css") && sheet.cssRules.length > 0));
			await tab.waitForFunction(() => window.themeCompatReads?.length > 0);
			await tab.evaluate(() => Promise.all(window.themeCompatReads));
		} else {
			await tab.waitForFunction(theme => {
				const link = document.getElementById("themeLink");
				return link?.getAttribute("href") === `/themes/${theme || "default"}.css` && Boolean(link.sheet);
			}, theme);
		}
		await tab.locator(comparePages[name] ?? tokenPages[name]).waitFor({ state: "visible" });
		await tab.evaluate(() => document.fonts.ready.then(() => {}));
	}

	async function rgbaDigest(tab, png) {
		return tab.evaluate(async encoded => {
			const image = await createImageBitmap(new Blob([
				Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0)),
			], { type: "image/png" }));
			const canvas = new OffscreenCanvas(image.width, image.height);
			const context = canvas.getContext("2d", { colorSpace: "srgb" });
			context.drawImage(image, 0, 0);
			image.close();
			const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
			const hash = await crypto.subtle.digest("SHA-256", data);
			return `${width}x${height} ${Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")}`;
		}, png.toString("base64"));
	}

	// The baseline popup is not compared, so only the current build opens token pages.
	const pages = build === "current" ? { ...comparePages, ...tokenPages } : comparePages;
	for (const { id, theme, system } of scenarios) {
		await seed({ theme, timedata1: [1773057600, 3600, 0, 0, 0, 0, 0, 0, 0] });
		for (const name of Object.keys(pages)) {
			const label = `${id}/${name}`;
			await test(`screenshot/${label}`, async () => {
				const tab = track(await context.newPage());
				try {
					await tab.emulateMedia({ colorScheme: system, reducedMotion: "reduce" });
					await tab.clock.install({ time: fixedTime });
					await tab.clock.pauseAt(new Date(fixedTime.getTime() + 1000));
					const query = ["blocked", "delayed", "password"].includes(name) ? `?1&${blockedURL}` : "";
					await openExtension(tab, name, theme, query);
					if (name === "options") {
						// Options fades #form in with jQuery UI. Advance the paused
						// clock by the same amount in both builds to finish the fade.
						await tab.clock.runFor(1000);
					}
					if (query) {
						await tab.waitForFunction(url => document.querySelector("#lbBlockedURL").textContent === url, blockedURL);
						await tab.waitForFunction(() => document.querySelector("#lbLogoImg").naturalWidth > 0);
					}
					if (name === "delayed") {
						check(`countdown/${label}`, await tab.locator("#lbDelaySeconds").innerText() === "42");
					}
					if (build === "current") {
						const actual = await tab.locator("html").getAttribute("data-theme");
						check(`theme.js/${label}`, actual === (theme || null), JSON.stringify(actual));
					}
					// The compared element and its ancestors must be fully opaque, with
					// no jQuery animation still running on pages that load jQuery.
					const target = tab.locator(pages[name]);
					const settled = await target.evaluate(element => {
						const transparent = [];
						for (let node = element; node; node = node.parentElement) {
							const { opacity } = getComputedStyle(node);
							if (opacity !== "1") transparent.push(`${node.localName}${node.id ? `#${node.id}` : ""}=${opacity}`);
						}
						const jquery = window.jQuery;
						return {
							transparent, jquery: jquery?.fn.jquery ?? null,
							timers: jquery ? jquery.timers.length : 0, animated: jquery ? jquery(":animated").length : 0,
						};
					});
					check(`settled/${build}/${label}`,
						settled.transparent.length === 0 && settled.timers === 0 && settled.animated === 0, JSON.stringify(settled));
					const filename = `${build}-${id}-${name}`;
					const shot = suffix => tab.screenshot({
						path: `${out}/${filename}${suffix}.png`, fullPage: true, animations: "disabled", caret: "hide",
					});
					screenshots[label] = await rgbaDigest(tab, await shot(""));
					if (selfTest && build === "current" && comparePages[name]) {
						// Recolor only the text inside the compared element. A hidden or
						// transparent element yields an unchanged screenshot.
						const layout = () => target.evaluate(element => {
							const { x, y, width, height } = element.getBoundingClientRect();
							const { scrollWidth, scrollHeight } = document.documentElement;
							return JSON.stringify([x, y, width, height, scrollWidth, scrollHeight]);
						});
						const before = await layout();
						await tab.evaluate(selector => {
							const style = document.createElement("style");
							style.textContent = `${selector}, ${selector} * { color: rgb(255, 0, 255) !important;
								-webkit-text-fill-color: rgb(255, 0, 255) !important; }`;
							document.head.append(style);
						}, comparePages[name]);
						const sameLayout = before === await layout();
						mutations[label] = { digest: await rgbaDigest(tab, await shot("-mutated")), sameLayout };
					}
				} finally {
					await tab.close();
				}
			});
		}
	}

	function getThemeState(tab) {
		return tab.locator("#theme").evaluate(select => ({
			values: Array.from(select.options, option => option.value),
			value: select.value, selected: select.selectedOptions.length, label: select.selectedOptions[0]?.textContent.trim(),
		}));
	}

	function selected(state, theme) {
		return state.values.join("|") === "|light|dark" && state.value === theme && state.selected === 1 && Boolean(state.label);
	}

	const themeCases = [
		{ id: "unset", value: undefined, expected: "" },
		{ id: "empty", value: "", expected: "" },
		{ id: "light", value: "light", expected: "light" },
		{ id: "dark", value: "dark", expected: "dark" },
		{ id: "spruce", value: "spruce", expected: "" },
		{ id: "unknown", value: "future-theme", expected: "" },
		{ id: "case-mismatch", value: "DARK", expected: "" },
		{ id: "non-string", value: false, expected: "" },
	];

	async function checkStoredThemes() {
		for (const source of ["local", "sync"]) {
			for (const { id, value, expected } of themeCases) {
				const label = `${source}/${id}`;
				await test(`load/${label}`, async () => {
					await seed({});
					await worker.evaluate(async ({ source, value, expected }) => {
						if (source === "sync") {
							await chrome.storage.sync.clear();
							await chrome.storage.sync.set({ numSets: "1", ...(value === undefined ? {} : { theme: value }) });
							await chrome.storage.local.set({ sync: true, theme: expected === "dark" ? "light" : "dark" });
						} else if (value !== undefined) {
							await chrome.storage.local.set({ theme: value });
						}
					}, { source, value, expected });
					await openExtension(page, "options", expected);
					await page.locator("#tabGeneral a").click();
					const state = await getThemeState(page);
					check(`load/${label}`, selected(state, expected), JSON.stringify(state));
					await openExtension(page, "popup", expected);
					check(`theme.js/stored/${label}`, await page.locator("html").getAttribute("data-theme") === (expected || null));
				});
			}
		}
		await test("theme.js/live-theme-selection", async () => {
			await seed({});
			await openExtension(page, "options", "");
			await page.locator("#tabGeneral a").click();
			const select = page.locator("#theme");
			await select.selectOption("dark");
			const root = page.locator("html");
			const darkApplied = await root.getAttribute("data-theme") === "dark"
				&& await page.locator("#themeLink").getAttribute("href") === "/themes/dark.css";
			await select.selectOption("");
			const automaticApplied = async () => await root.getAttribute("data-theme") === null
				&& await page.locator("#themeLink").getAttribute("href") === "/themes/default.css";
			check("theme.js/live-theme-selection", darkApplied && await automaticApplied());
			if (selfTest) {
				await root.evaluate(root => { root.dataset.theme = "dark"; });
				check("negative-control/theme.js/stale-attribute", !await automaticApplied());
			}
		});
		if (selfTest) {
			await openExtension(page, "options", "");
			await page.locator("#theme").evaluate(select => { select.selectedIndex = -1; });
			check("negative-control/load/blank-select", !selected(await getThemeState(page), ""));
		}
	}

	async function checkImports(source) {
		for (const { id, value, expected } of themeCases) {
			await test(`import/${source}/${id}`, async () => {
				const oldTheme = expected === "dark" ? "light" : "dark";
				const importedName = `${source}-${id}`;
				await seed({ theme: oldTheme });
				await openExtension(page, "options", oldTheme);
				await page.locator("#tabGeneral a").click();
				const options = { numSets: "1", setName1: importedName, autoExportSync: false };
				if (value !== undefined) options.theme = value;
				if (source === "file") {
					const file = Object.entries(options).map(([key, val]) => `${key}=${val}\n`).join("");
					await page.locator("#importFile").setInputFiles({ name: "themes.txt", mimeType: "text/plain", buffer: Buffer.from(file) });
				} else {
					await worker.evaluate(async options => {
						await chrome.storage.sync.clear();
						await chrome.storage.sync.set(options);
					}, options);
				}
				await page.locator(source === "file" ? "#importOptions" : "#importOptionsSync").click();
				const dialog = page.locator("#alertImportSuccess");
				const notice = dialog.locator("#alertImportThemeNormalized");
				await dialog.waitFor({ state: "visible" });
				const normalized = value !== undefined && value !== expected;
				const noticeMatches = async () => normalized
					? await notice.isVisible() && /automatic.*when you save/i.test(await notice.innerText())
					: !await notice.isVisible();
				const before = await worker.evaluate(() => chrome.storage.local.get(["theme", "setName1"]));
				check(`import/${source}/${id}/pre-save-notice`,
					await noticeMatches() && before.theme === oldTheme && before.setName1 === common.setName1);
				const imported = await getThemeState(page);
				check(`import/${source}/${id}/selection`,
					selected(imported, expected) && await page.locator("#setName1").inputValue() === importedName, JSON.stringify(imported));
				if (selfTest && id === "spruce") {
					await notice.evaluate(element => { element.style.display = "none"; });
					check(`negative-control/import/${source}/notice`, !await noticeMatches());
				}
				await page.locator(".ui-dialog:visible .ui-dialog-buttonpane button").click();
				await dialog.waitFor({ state: "hidden" });
				await page.locator("#saveOptions").click();
				await page.waitForFunction(async ({ expected, importedName }) => {
					const saved = await chrome.storage.local.get(["theme", "setName1"]);
					return saved.theme === expected && saved.setName1 === importedName;
				}, { expected, importedName });
				await openExtension(page, "options", expected);
				check(`import/${source}/${id}/save-and-reload`, selected(await getThemeState(page), expected));
			});
		}
	}

	async function checkOverlay(host) {
		const url = `${site}/overlay/${host}`;
		await seed({
			theme: host === "dark" ? "light" : "dark", sites1: "127.0.0.1", limitMins1: "2",
			limitPeriod1: "3600", days1: allDays, warnSecs: "180", warnImmediate: false, timerMaxHours: "",
		});
		const tab = track(await context.newPage());
		try {
			await tab.emulateMedia({ colorScheme: host });
			await tab.goto(url);
			await tab.bringToFront();
			const hostColor = host === "dark" ? "rgb(21, 21, 21)" : "rgb(244, 244, 244)";
			check(`overlay/${host}/host`, tab.url() === url && await tab.locator("body").evaluate(body =>
				getComputedStyle(body).backgroundColor) === hostColor);
			for (const [kind, selector, text] of [
				["timer", ".leechblock-timer", /^\d{2}:\d{2}:\d{2}$/],
				["alert", ".leechblock-alert-text", /Compatibility fixture.*blocked in [1-9]\d* seconds\./],
			]) {
				const element = tab.locator(selector);
				await element.waitFor({ state: "visible" });
				const ink = await element.innerText();
				// Capture visible and ink-free text at the same layout. Use the
				// same pixel contrast oracle as the component screenshot verifier.
				async function contrast(suffix) {
					const clip = await element.boundingBox();
					const rect = await element.evaluate(element => {
						const range = document.createRange();
						range.selectNodeContents(element);
						const { left, top, right, bottom } = range.getBoundingClientRect();
						return { left, top, right, bottom };
					});
					const x = Math.floor(clip.x);
					const y = Math.floor(clip.y);
					const box = { x, y, width: Math.ceil(clip.x + clip.width) - x, height: Math.ceil(clip.y + clip.height) - y };
					const visible = await tab.screenshot({ clip: box, path: `${out}/overlay-${host}-${kind}${suffix}.png` });
					const style = await element.evaluate(element => {
						const style = element.style.cssText;
						element.style.setProperty("-webkit-text-fill-color", "transparent", "important");
						return style;
					});
					const background = await tab.screenshot({ clip: box });
					await element.evaluate((element, style) => { element.style.cssText = style; }, style);
					const sample = await tab.evaluate(readPixels, {
						visible: visible.toString("base64"), background: background.toString("base64"), scale: 1,
						text: [{ rect: { left: rect.left - x, top: rect.top - y, right: rect.right - x, bottom: rect.bottom - y } }],
						strokes: [], graphics: [],
					});
					return sample.text[0].ratio;
				}
				const ratio = await contrast("");
				check(`overlay/${host}/${kind}`, text.test(ink) && ratio >= 4.5, `${ink} | ${ratio.toFixed(2)}:1`);
				if (selfTest) {
					await element.evaluate(element => { element.style.color = "#fff"; });
					const mutant = await contrast("-mutated");
					check(`negative-control/overlay/${host}/${kind}`, mutant < 4.5, `${mutant.toFixed(2)}:1`);
					await element.evaluate(element => { element.style.removeProperty("color"); });
				}
			}
		} finally {
			await tab.close();
		}
	}

	async function checkLogo() {
		await seed({ theme: "dark" });
		await openExtension(page, "blocked", "dark", `?1&${blockedURL}`);
		const image = page.locator("#lbLogoImg");
		await page.waitForFunction(() => document.querySelector("#lbLogoImg").naturalWidth > 0);
		check("custom-css/logo/visible-without-rule", await image.isVisible());
		for (const id of ["lbLogoDiv", "lbLogoImg"]) {
			await test(`custom-css/${id}`, async () => {
				const css = `#${id} { display: none; }`;
				await seed({ theme: "dark", customStyle: css });
				await openExtension(page, "blocked", "dark", `?1&${blockedURL}`);
				const target = page.locator(`#${id}`);
				const other = page.locator(id === "lbLogoDiv" ? "#lbLogoImg" : "#lbLogoDiv");
				const hidden = async () => await target.evaluate(element => getComputedStyle(element).display) === "none"
					&& await other.evaluate(element => getComputedStyle(element).display) !== "none" && !await image.isVisible();
				check(`custom-css/${id}`, await hidden() && await page.locator("#customStyle").textContent() === css);
				if (selfTest) {
					await page.locator("#customStyle").evaluate(style => { style.textContent = ""; });
					check(`negative-control/custom-css/${id}`, !await hidden() && await image.isVisible());
				}
			});
		}
	}

	async function checkExternal() {
		const from = `${site}/target`;
		const to = `${site}/lb-custom?1&${from}`;
		const css = "#custom-probe { color: rgb(17, 127, 65); }";
		await seed({
			theme: "dark", sites1: "127.0.0.1*/target", times1: "0000-2400",
			days1: allDays, blockURL1: `${site}/lb-custom?$S&$U`,
			customStyle: css, customMsg1: "Updated by LeechBlock",
		});
		try {
			await page.goto(from, { waitUntil: "commit" });
		} catch (error) {
			if (!/ERR_ABORTED|interrupted by another navigation/i.test(String(error))) throw error;
		}
		await page.waitForFunction(({ to, from }) =>
			location.href === to && document.querySelector("#lbBlockedURL")?.textContent === from, { to, from });
		const themeIntact = () => page.evaluate(() => location.protocol === "https:"
			&& document.querySelector("#themeLink").getAttribute("href") === "/host.css"
			&& document.documentElement.getAttribute("data-theme") === "host"
			&& document.documentElement.getAttribute("data-host-theme") === "preserve"
			&& getComputedStyle(document.body).backgroundColor === "rgb(44, 66, 88)");
		const blockData = async () => await page.locator("#lbBlockedURL").textContent() === from
			&& await page.locator("#lbBlockedURLLink").getAttribute("href") === from
			&& await page.locator("#lbBlockedSet").textContent() === common.setName1
			&& await page.locator("#lbCustomMsgDiv").isVisible()
			&& await page.locator("#lbCustomMsg").textContent() === "Updated by LeechBlock";
		const customStyle = async () => await page.locator("#customStyle").textContent() === css
			&& await page.locator("#custom-probe").evaluate(element => getComputedStyle(element).color) === "rgb(17, 127, 65)";
		check("lb-custom/https-theme", await themeIntact());
		check("lb-custom/block-data", await blockData());
		check("lb-custom/custom-style", await customStyle());
		if (selfTest) {
			await page.locator("#themeLink").evaluate(link => { link.href = "/themes/dark.css"; });
			check("negative-control/lb-custom/theme-link", !await themeIntact());
			await page.locator("#themeLink").evaluate(link => { link.href = "/host.css"; });
			await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === "rgb(44, 66, 88)");
			await page.locator("html").evaluate(root => { root.dataset.theme = "dark"; });
			check("negative-control/lb-custom/theme-attribute", !await themeIntact());
			await page.locator("#lbBlockedSet").evaluate(set => { set.textContent = "original set"; });
			check("negative-control/lb-custom/block-data", !await blockData());
			await page.locator("#customStyle").evaluate(style => { style.textContent = ""; });
			check("negative-control/lb-custom/custom-style", !await customStyle());
		}
	}

	if (build === "current") {
		await checkStoredThemes();
		await checkImports("file");
		await checkImports("sync");
		for (const host of ["light", "dark"]) await test(`overlay/${host}`, () => checkOverlay(host));
		await test("custom-css/logo", checkLogo);
		await test("lb-custom", checkExternal);
	}
	check(`${build}/page-errors`, errors.length === 0, errors.join(" | "));
	check(`${build}/external-requests`, externalRequests.size === 0, [...externalRequests].join(", "));
	return { browser: context.browser().version(), results, screenshots, mutations };
}

console.log(`Evidence: ${out}`);
const reference = extractBaseline();
checkLegacyAssets(reference);
const server = await startFixture();
try {
	const input = { out, site: `https://127.0.0.1:${server.address().port}`, comparePages, tokenPages, scenarios, selfTest };
	const baselineRun = await runBrowser("baseline", reference, { ...input, build: "baseline" });
	const currentRun = await runBrowser("current", root, { ...input, build: "current" });
	for (const result of [...baselineRun.results, ...currentRun.results]) record(result.name, result.passed, result.detail);
	record("screenshot/browser-version", baselineRun.browser === currentRun.browser, currentRun.browser);
	for (const { id } of scenarios) {
		for (const name of Object.keys(comparePages)) {
			const label = `${id}/${name}`;
			const expected = baselineRun.screenshots[label];
			const actual = currentRun.screenshots[label];
			record(`screenshot/${label}`, Boolean(expected) && actual === expected,
				`baseline=${expected ?? "unavailable"}, current=${actual ?? "unavailable"}`);
			if (selfTest) {
				const mutant = currentRun.mutations[label];
				const size = digest => digest.split(" ")[0];
				record(`negative-control/screenshot/${label}`, Boolean(expected && actual && mutant)
					&& mutant.sameLayout && size(mutant.digest) === size(actual)
					&& mutant.digest !== actual && mutant.digest !== expected,
				JSON.stringify(mutant ?? "unavailable"));
			}
		}
	}
	for (const name of Object.keys({ ...comparePages, ...tokenPages })) {
		const { screenshots } = currentRun;
		record(`screenshot/distinct-themes/${name}`,
			Boolean(screenshots[`light/${name}`] && screenshots[`dark/${name}`]
				&& screenshots[`auto-light/${name}`] && screenshots[`auto-dark/${name}`])
			&& screenshots[`light/${name}`] !== screenshots[`dark/${name}`]
			&& screenshots[`auto-light/${name}`] !== screenshots[`auto-dark/${name}`]);
	}
} finally {
	await new Promise(resolveClose => server.close(resolveClose));
}
console.log(`${passes} passed, ${failures} failed.`);
process.exitCode = failures ? 1 : 0;
