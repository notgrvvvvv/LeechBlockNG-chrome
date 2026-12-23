/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { backgroundGeometry, componentStyle, referenceRatio, requiresCard, sectionDuration, tokenContract } from "./lib/token-contract.mjs";
import { readPixels } from "./lib/token-pixels.mjs";
import { inspectStyles } from "./lib/token-styles.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = await mkdtemp(join(tmpdir(), "lbng-tokens-"));
const extension = join(out, "extension");
const viewport = { width: 1240, height: 1550 };
const selfTest = process.argv.includes("--self-test");
const scenarios = [
	{ theme: "light", system: "dark", effective: "light" },
	{ theme: "dark", system: "light", effective: "dark" },
	{ theme: "auto", system: "light", effective: "light" },
	{ theme: "auto", system: "dark", effective: "dark" },
];
const measurements = [];
let failures = 0;
let passes = 0;

function record(scope, name, passed, detail = "") {
	if (passed) passes++;
	else failures++;
	console.log(`${passed ? "PASS" : "FAIL"} [${scope}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function check(name, issues, summary = "") {
	return { name, passed: issues.length === 0, detail: [summary, ...issues].filter(Boolean).join(" | ") };
}

function report(scope, { name, passed, detail }) {
	record(scope, name, passed, detail);
}

async function copyExtension() {
	const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0");
	const files = new Set([
		...tracked.filter(name => name && !name.startsWith(".") && !name.startsWith("tests/")),
		"tests/components.html", "tests/components.js", "tests/components.css",
	]);
	for (const file of files) {
		const destination = join(extension, file);
		await mkdir(dirname(destination), { recursive: true });
		await cp(join(root, file), destination);
	}
}

async function open(page, url, scenario, spotlight = "secondary") {
	await page.emulateMedia({ colorScheme: scenario.system, reducedMotion: "no-preference" });
	await page.goto(`${url}?theme=${scenario.theme}&spotlight=${spotlight}`);
	await page.evaluate(() => document.fonts.ready);
}

async function settle(page) {
	await page.evaluate(async () => {
		await new Promise(requestAnimationFrame);
		await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
	});
}

function locator(page, context, spec) {
	const parent = context === "spotlight" ? "#spotlight" : `[data-context="${context}"]`;
	const selector = `${parent} [data-spec="${spec}"]`;
	return page.locator(spec === "section" ? `${selector} > summary` : selector);
}

async function keyboardFocus(target) {
	await target.evaluate(element => {
		const anchor = document.createElement("span");
		anchor.id = "keyboard-start";
		anchor.tabIndex = 0;
		anchor.style.cssText = "position:fixed;top:0;left:0;opacity:0";
		(element.closest("details") || element).before(anchor);
		anchor.focus({ preventScroll: true });
	});
	await target.page().keyboard.press("Tab");
	await target.page().locator("#keyboard-start").evaluate(element => element.remove());
	if (!await target.evaluate(element => {
		// Chromium selects the whole text field on Tab. Sample the component
		// with a caret and its semantic colors after collapsing the selection.
		if (element instanceof HTMLInputElement) element.setSelectionRange(element.value.length, element.value.length);
		return element.matches(":focus-visible") && element === document.activeElement;
	})) {
		throw new Error(`Keyboard focus did not reach ${target}`);
	}
}

async function applyState(page, target, state) {
	await page.mouse.move(2, 2);
	await page.evaluate(() => document.activeElement.blur());
	if (state.includes("focus")) await keyboardFocus(target);
	if (state.includes("hover")) {
		await target.hover();
		if (!await target.evaluate(element => element.matches(":hover"))) throw new Error("Hover missed its target");
	}
	await settle(page);
}

function specification(id, spec, state, theme) {
	const [ink, fill, border] = componentStyle(spec, state, theme);
	return { id, spec, state, ink, fill, border, outerOnly: spec === "primary" && theme === "dark", needsCard: requiresCard(spec) };
}

async function inspect(page, specs, theme, scenario = null) {
	return page.evaluate(inspectStyles, { specs, tokens: tokenContract(theme), scenario, backgroundGeometry });
}

async function changeStyle(page, css) {
	await page.evaluate(css => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
	}, css);
}

async function capture(page, theme, scale, name, snapshot, grainPatch = null) {
	let clip;
	const boxes = [...snapshot.text, ...snapshot.strokes, ...snapshot.graphics].map(sample => sample.rect);
	if (boxes.length && !grainPatch && !name.endsWith("dialog-open")) {
		// Keep the full-page and backdrop evidence. Other captures need only
		// enough surrounding pixels to include the ring and adjacent shadow.
		const x = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.left))) - 16);
		const y = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.top))) - 16);
		const right = Math.min(viewport.width, Math.ceil(Math.max(...boxes.map(box => box.right))) + 16);
		const bottom = Math.min(viewport.height, Math.ceil(Math.max(...boxes.map(box => box.bottom))) + 16);
		clip = { x, y, width: right - x, height: bottom - y };
	}
	function relative({ left, right, top, bottom }) {
		const { x = 0, y = 0 } = clip ?? {};
		return { left: left - x, right: right - x, top: top - y, bottom: bottom - y };
	}
	const png = await page.screenshot({ clip, path: join(out, `${theme}-${scale}x-${name}.png`) });
	await changeStyle(page, `
		[data-text], [data-text]::placeholder { -webkit-text-fill-color: transparent !important; color: transparent !important; }
		[data-spec="graphic"] { background-color: transparent !important; }
	`);
	const background = await page.screenshot({ clip });
	let barePage;
	if (snapshot.text.some(run => run.background === "page")) {
		// Keep the body's grain and glow and the surrounding shadows. Remove
		// intervening background paint without changing geometry or scroll.
		await changeStyle(page, `
			html.lb-ui body *, html.lb-ui body *::before, html.lb-ui body *::after,
			html.lb-ui body details::details-content {
				background-color: transparent !important;
				background-image: none !important;
				transition-property: none !important;
			}
		`);
		barePage = await page.screenshot({ clip });
		await page.evaluate(() => document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, -1));
	}
	const filledBorders = snapshot.strokes.filter(stroke => stroke.outerOnly).map(stroke => stroke.id);
	let unfilled;
	if (filledBorders.length) {
		await changeStyle(page, `${filledBorders.join(", ")} {
			background-color: transparent !important;
			border-color: transparent !important;
		}`);
		unfilled = await page.screenshot({ clip });
	}
	await page.evaluate(count => document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, -count), unfilled ? 2 : 1);
	const samples = await page.evaluate(readPixels, {
		scale, visible: png.toString("base64"), background: background.toString("base64"),
		barePage: barePage?.toString("base64"), unfilled: unfilled?.toString("base64"), grainPatch,
		text: snapshot.text.map(run => ({ rect: relative(run.rect), checkPageBackground: run.background === "page" })),
		graphics: snapshot.graphics.map(({ rect, ink }) => ({ rect: relative(rect), ink })),
		strokes: snapshot.strokes.map(stroke => ({ ...stroke, rect: relative(stroke.rect) })),
	});
	const result = [];
	function add(kind, { id, foreground, background, mappedPosition }, value) {
		const reference = mappedPosition ? referenceRatio(theme, foreground, background) : null;
		const minimum = kind === "text" ? 4.5 : 3;
		result.push({ theme, scale, shot: name, id, kind, foreground, background, value, reference: reference ?? null,
			passed: Number.isFinite(reference) && Number.isFinite(value) && value >= minimum });
	}
	snapshot.text.forEach((run, index) => {
		const { ratio, unexpectedBackground } = samples.text[index];
		if (unexpectedBackground) {
			add("text", { ...run, background: `unexpected rgb(${unexpectedBackground.join(", ")})`, mappedPosition: false }, ratio);
		} else {
			add("text", run, ratio);
		}
	});
	snapshot.graphics.forEach((graphic, index) => add("graphic", graphic, samples.graphics[index]));
	snapshot.strokes.forEach((stroke, index) => {
		const { outer, inner } = samples.strokes[index];
		add(stroke.kind, { ...stroke, background: stroke.outer }, outer);
		if (stroke.inner) add(stroke.kind, { ...stroke, background: stroke.inner }, inner);
	});
	return { pairs: result, grainColors: samples.grainColors };
}

function scopeOf(scenario) {
	return `${scenario.theme}/system-${scenario.system}`;
}

function computedComponents(snapshots) {
	return check("computed component styles", snapshots.flatMap(({ errors, coverage }) =>
		[...errors, ...coverage.map(({ label, reason }) => `${label}: ${reason}`)]));
}

function pageStyles(errors) {
	return check("theme, typography and background layers", errors);
}

function grainColors(colors) {
	const summary = `${colors} colors beyond the glow`;
	return check("background grain", colors > 1 ? [] : ["grain did not render"], summary);
}

function visibleContrast(kind, pairs, coverage) {
	const group = pairs.filter(pair => pair.kind === kind).sort((a, b) => a.value - b.value);
	const minimum = group[0];
	const issues = group.filter(pair => !pair.passed).map(pair =>
		`${pair.shot} ${pair.id} ${pair.foreground}/${pair.background} ${pair.value?.toFixed(3) ?? "unavailable"}${pair.reference == null ? " unmapped" : ""}`);
	for (const { kind: required, label, reason } of coverage) {
		if (required === kind) issues.push(`${label}: ${reason}`);
	}
	if (!minimum) issues.push("no measurements");
	return check(`visible ${kind}`, issues, `minimum ${minimum?.value?.toFixed(3) ?? "unavailable"}:1`);
}

const grainPatch = { left: 16, right: 48, top: 730, bottom: 762 };
const controls = [
	"primary", "secondary", "advanced", "help", "danger", "disabled-secondary", "disabled-primary",
	"disabled-danger", "field", "placeholder", "error", "error-class", "disabled-field", "disabled-select",
	"disabled-textarea", "section", "link", "open-dialog",
];
const buttonStates = ["primary", "secondary", "advanced", "help", "danger"];
const focusStates = [...buttonStates, "field", "error", "error-class", "section", "link"];
const statuses = ["info", "success", "warning", "danger"];
const inCard = ["tab", "selected-tab", "active-tab", "navigation", "choice", "day",
	...statuses.flatMap(status => [`alert-${status}`, `status-${status}`])];

function at(parent, spec) {
	const selector = `${parent} > [data-spec="${spec}"]`;
	return spec === "section" ? `${selector} > summary` : selector;
}

function matrix(theme, spotlight) {
	const specs = [];
	function group(parent, names) {
		for (const spec of names) specs.push(specification(at(parent, spec), spec, "rest", theme));
	}
	group("#spotlight", [spotlight]);
	group('[data-context="page"]', controls.filter(spec => spec !== spotlight));
	group('[data-context="surface-raised"]', controls);
	group('[data-context="surface"]', ["danger", "graphic"]);
	for (const spec of inCard) {
		specs.push(specification(`[data-spec="${spec}"]`, spec, "rest", theme));
	}
	specs.push(specification('.lb-card > .fixture-row > [data-spec="graphic"]', "graphic", "rest", theme));
	specs.push(specification('.lb-card[data-spec="card"]', "card", "rest", theme));
	for (const id of ["main > h1[data-text]", "main > h2[data-text]"]) {
		specs.push(specification(id, "heading", "rest", theme));
	}
	return specs;
}

async function visualAndStyles(page, url, scenario, scale) {
	const theme = scenario.effective;
	const pixelCheck = scenario.theme !== "auto";
	const scope = `${scopeOf(scenario)}/${scale}x`;
	await open(page, url, scenario);
	// Exercise the 70vh branch as well as the 520px cap at the capture size.
	await page.setViewportSize({ width: viewport.width, height: 600 });
	const short = await inspect(page, [], theme, scenario);
	await page.setViewportSize(viewport);
	const base = await inspect(page, matrix(theme, "secondary"), theme, scenario);
	const snapshots = [base];
	const pairs = [];
	report(scope, pageStyles([...base.pageErrors, ...short.pageErrors.map(error => `600px viewport: ${error}`)]));
	if (pixelCheck) {
		const basePixels = await capture(page, theme, scale, "rest", base, grainPatch);
		pairs.push(...basePixels.pairs);
		report(scope, grainColors(basePixels.grainColors));
	}
	async function sample(id, spec, state, shot) {
		const snapshot = await inspect(page, [specification(id, spec, state, theme)], theme);
		snapshots.push(snapshot);
		if (pixelCheck && [snapshot.text, snapshot.strokes, snapshot.graphics].some(group => group.length)) {
			pairs.push(...(await capture(page, theme, scale, shot, snapshot)).pairs);
		}
	}
	for (const context of ["page", "card"]) {
		const onPage = context === "page";
		for (const spec of controls) {
			if (!pixelCheck && !focusStates.includes(spec)) continue;
			if (onPage) await open(page, url, scenario, spec);
			const surface = onPage ? "spotlight" : spec === "danger" ? "surface" : "surface-raised";
			const parent = onPage ? "#spotlight" : `[data-context="${surface}"]`;
			const target = locator(page, surface, spec);
			const id = at(parent, spec);
			if (pixelCheck && onPage && spec !== "secondary") await sample(id, spec, "rest", `peak-${spec}`);
			if (focusStates.includes(spec)) {
				await applyState(page, target, "focus");
				await sample(id, spec, "focus", `${context}-${spec}-focus`);
			}
			if (buttonStates.includes(spec)) {
				await applyState(page, target, "hover");
				await sample(id, spec, "hover", `${context}-${spec}-hover`);
				await applyState(page, target, "hover-focus");
				await sample(id, spec, "hover-focus", `${context}-${spec}-hover-focus`);
			}
			if (spec === "section") {
				await sectionClick(page.locator(id), true);
				await page.mouse.move(2, 2);
				await settle(page);
				await sample(id, spec, "open", `${context}-section-open`);
				await sectionClick(page.locator(id), true);
				await settle(page);
			}
		}
		if (onPage) await open(page, url, scenario, "open-dialog");
		await locator(page, onPage ? "spotlight" : "surface-raised", "open-dialog").click();
		await page.mouse.move(2, 2);
		await settle(page);
		const dialog = `${onPage ? '[data-context="page"]' : '[data-context="surface-raised"]'} > dialog[open]`;
		await sample(dialog, "dialog", "open", `${context}-dialog-open`);
		await keyboardFocus(page.locator(`${dialog} [data-spec="dialog-close"]`));
		await sample(`${dialog} [data-spec="dialog-close"]`, "dialog-close", "focus", `${context}-dialog-focus`);
		await page.locator(`${dialog} [data-spec="dialog-close"]`).click();
		await settle(page);
	}
	report(scope, computedComponents(snapshots));
	if (!pixelCheck) return;
	measurements.push(...pairs);
	const coverage = snapshots.flatMap(snapshot => snapshot.coverage);
	for (const kind of ["text", "border", "focus", "graphic"]) {
		report(scope, visibleContrast(kind, pairs, coverage));
	}
}

async function reducedMotionIssues(page) {
	return page.evaluate(() => {
		const errors = [];
		const timings = ["transitionDuration", "transitionDelay", "animationDuration", "animationDelay"];
		for (const element of document.querySelectorAll("*")) {
			const pseudos = ["", "::before", "::after", "::backdrop"];
			if (element.matches("details")) pseudos.push("::details-content");
			for (const pseudo of pseudos) {
				const style = getComputedStyle(element, pseudo || null);
				const name = `${element.dataset.spec ?? element.tagName}${pseudo}`;
				for (const timing of timings) {
					if (!style[timing].split(",").every(time => parseFloat(time) === 0)) {
						errors.push(`${name} ${timing}=${style[timing]}`);
					}
				}
				if (style.animationName.split(",").some(animation => animation.trim() !== "none")) {
					errors.push(`${name} animationName=${style.animationName}`);
				}
			}
		}
		return errors;
	});
}

async function sectionClick(target, animate, expectedOpenHeight = null) {
	await target.evaluate((summary, { animate, expectedOpenHeight }) => {
		const section = summary.parentElement;
		const sample = (time = 0) => {
			const style = getComputedStyle(section, "::details-content");
			return { height: parseFloat(style.blockSize), opacity: Number(style.opacity), open: section.open, time };
		};
		const before = sample();
		window.sectionClickResult = new Promise(resolve => {
			// Chromium does not dispatch transition events for ::details-content.
			// Record the actual rendered values from the click frame through
			// the first settled frame, and check the computed CSS durations.
			summary.addEventListener("click", () => requestAnimationFrame(start => {
				const first = sample();
				const css = getComputedStyle(section, "::details-content");
				const properties = css.transitionProperty.split(", ");
				const times = css.transitionDuration.split(", ").map(value => Number.parseFloat(value) * 1000);
				const durations = Object.fromEntries(properties.map((property, index) => [property, times[index % times.length]]));
				const frames = [first];
				function nextFrame(now) {
					const current = sample(now - start);
					const settled = current.open ? current.height > 0 && current.opacity === 1 &&
						(expectedOpenHeight === null || current.height === expectedOpenHeight)
						: current.height === 0 && current.opacity === 0;
					if (!animate || settled || current.time > 750) {
						resolve({ before, first, final: current, frames, durations });
						return;
					}
					frames.push(current);
					requestAnimationFrame(nextFrame);
				}
				requestAnimationFrame(nextFrame);
			}), { once: true });
		});
		summary.blur();
	}, { animate, expectedOpenHeight });
	await target.click();
	return target.page().evaluate(() => window.sectionClickResult);
}

async function motionChecks(page) {
	const summary = locator(page, "surface-raised", "section");
	const dialog = page.locator('[data-context="surface-raised"] > dialog');
	await page.emulateMedia({ reducedMotion: "reduce" });
	await locator(page, "surface-raised", "open-dialog").click();
	await summary.evaluate(element => element.parentElement.open = true);
	const results = [check("reduced motion on elements and pseudo-elements", await reducedMotionIssues(page))];
	await dialog.locator('[data-spec="dialog-close"]').click();
	await summary.evaluate(element => element.parentElement.open = false);
	const reduced = [await sectionClick(summary, false), await sectionClick(summary, false)];
	await page.emulateMedia({ reducedMotion: "no-preference" });
	// Computed opacity can round to 1 while block-size is still fractional.
	// Use the measured instant endpoint when reduced motion has zero duration.
	const instantOpenHeight = Object.values(reduced[0].durations).every(value => value === 0) && reduced[0].final.height > 0
		? reduced[0].final.height : null;
	const regular = [await sectionClick(summary, true, instantOpenHeight), await sectionClick(summary, true)];
	for (const [index, action] of ["open", "close"].entries()) {
		const noAnimation = reduced[index];
		const animated = regular[index];
		const same = (left, right) => left.height === right.height && left.opacity === right.opacity && left.open === right.open;
		const final = animated.final;
		const opening = action === "open";
		const expectedFinal = final.open === opening && (opening
			? final.height > 0 && final.opacity === 1 : final.height === 0 && final.opacity === 0);
		const openHeight = opening ? final.height : animated.before.height;
		const intermediate = animated.frames.find(({ height, opacity }) => height > 0 && height < openHeight && opacity > 0 && opacity < 1);
		const previous = animated.frames.at(-1);
		const frame = final.time - previous.time;
		const instant = expectedFinal && Object.values(noAnimation.durations).every(value => value === 0) &&
			!same(noAnimation.before, noAnimation.first) &&
			same(noAnimation.first, noAnimation.final) && same(noAnimation.final, final);
		results.push(check(`section ${action} in the click frame with reduced motion`,
			instant ? [] : ["expected the final state in the click frame"],
			`height ${noAnimation.first.height}px, opacity ${noAnimation.first.opacity}, CSS ${JSON.stringify(noAnimation.durations)} ms` +
			(instant ? "" : `, regular endpoint ${final.height}px at opacity ${final.opacity}`)));
		const timed = expectedFinal && !same(animated.first, final) && intermediate &&
			animated.durations["block-size"] === sectionDuration && animated.durations.opacity === sectionDuration &&
			Object.values(animated.durations).every(value => value === sectionDuration) &&
			final.time + frame >= sectionDuration && previous.time - frame <= sectionDuration;
		const issues = timed ? [] : [`expected ${sectionDuration}ms and the final state`];
		if (!intermediate) issues.push(`no frame with height strictly between 0px and ${openHeight}px and opacity strictly between 0 and 1`);
		results.push(check(`section ${action} over --dur-section`, issues,
			`CSS ${JSON.stringify(animated.durations)} ms, final at ${final.time.toFixed(1)}ms, previous frame at ${previous.time.toFixed(1)}ms`));
	}
	return results;
}

async function negativeControls(page, url) {
	const [light, dark, , autoDark] = scenarios;
	const id = at("#spotlight", "secondary");

	function detect(defect, result, evidence, coverageConfirmed = true) {
		const caught = !result.passed && evidence.test(result.detail) && coverageConfirmed;
		record("self-test", defect, caught, `${result.passed ? "PASS" : "FAIL"} ${result.name} — ${result.detail}`);
	}
	async function start(css = "", scenario = light, spotlight = "secondary") {
		await open(page, url, scenario, spotlight);
		if (css) await changeStyle(page, css);
	}
	async function measure(shot, scenario, selector, spec, state = "rest") {
		const theme = scenario.effective;
		const snapshot = await inspect(page, [specification(selector, spec, state, theme)], theme);
		const { pairs } = await capture(page, theme, 1, `negative-${shot}`, snapshot);
		return { snapshot, pairs, visible: kind => visibleContrast(kind, pairs, snapshot.coverage) };
	}

	await start(`${id} { color: #eee !important; }`);
	const text = await measure("text", light, id, "secondary");
	detect("low-contrast text", text.visible("text"), /text\/surface 1\./);

	await start();
	await keyboardFocus(locator(page, "spotlight", "secondary"));
	await changeStyle(page, `${id} { outline: none !important; }`);
	const focus = await measure("focus", light, id, "secondary", "focus");
	detect("missing focus ring", computedComponents([focus.snapshot]), /focus (width|style)/);
	detect("missing focus ring on pixels", focus.visible("focus"), /focus\/page 1\./);

	await start('[data-context="surface-raised"] { opacity: .5; }');
	const disabled = await inspect(page, [], "light", light);
	detect("disabled ancestor opacity", computedComponents([disabled]), /disabled-select.*0\.5.*disabled-textarea.*0\.5/);

	await start("html.lb-ui body .fixture [data-spec=secondary]::before { transition-duration: 300ms !important; }");
	await page.emulateMedia({ reducedMotion: "reduce" });
	detect("transition under reduced motion", check("reduced motion on elements and pseudo-elements", await reducedMotionIssues(page)),
		/secondary::before transitionDuration=0\.3s/);

	await start();
	const helpId = at('[data-context="page"]', "help");
	await page.locator(helpId).evaluate(element => {
		element.append(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
	});
	const help = await inspect(page, [specification(helpId, "help", "rest", "light")], "light");
	detect("artwork in Aiuto", computedComponents([help]), /Aiuto .*contains an image/);

	await start(`${helpId}:hover:focus-visible::after { content: "★"; }`);
	await applyState(page, locator(page, "page", "help"), "hover-focus");
	const interactingHelp = await inspect(page, [specification(helpId, "help", "hover-focus", "light")], "light");
	detect("artwork in Aiuto during hover and focus", computedComponents([interactingHelp]), /Aiuto .*has artwork in ::after/);

	await start("html.lb-ui { --elev-raised: none !important; }");
	const card = await inspect(page, [specification('.lb-card[data-spec="card"]', "card", "rest", "light")], "light", light);
	detect("wrong elevation token", pageStyles(card.pageErrors), /--elev-raised: none/);
	detect("card shadow removed by wrong token", computedComponents([card]), /shadow: none/);

	await start("html.lb-ui { --scrim: rgba(0,0,0,0) !important; }");
	await locator(page, "surface-raised", "open-dialog").click();
	await settle(page);
	const dialog = specification("dialog[open]", "dialog", "open", "light");
	detect("transparent scrim token", computedComponents([await inspect(page, [dialog], "light")]),
		/backdrop: rgba\(0, 0, 0, 0\)/);

	await start(`html.lb-ui:not([data-theme]) {
		--surface: #fff !important; --text: #14181d !important; --border: #677280 !important; --focus: #3f6212 !important;
	}`, autoDark);
	const auto = await inspect(page, matrix("dark", "secondary"), "dark", autoDark);
	detect("light tokens in Automatic dark", pageStyles(auto.pageErrors), /--surface:.*--text:.*--border:.*--focus:/);

	await start('html.lb-ui[data-theme="light"] { color-scheme: dark; } html.lb-ui body { color-scheme: light; }');
	const scheme = await inspect(page, [], "light", light);
	detect("wrong root color scheme with correct body", pageStyles(scheme.pageErrors), /html color-scheme: dark/);

	await start(`${id}:hover { box-shadow: inset 0 1px 0 rgba(255,255,255,.08), var(--elev-hover) !important; }`, dark);
	await applyState(page, locator(page, "spotlight", "secondary"), "hover");
	const twoSided = await measure("inner-border", dark, id, "secondary", "hover");
	detect("inset line lowers the inner hover border contrast", twoSided.visible("border"), /border\/control-hover 2\./);

	const primaryId = at("#spotlight", "primary");
	await start("#spotlight { background-color: #d0f04f !important; }", dark, "primary");
	const outer = await measure("outer-border", dark, primaryId, "primary");
	const outerBorder = outer.pairs.filter(pair => pair.kind === "border");
	detect("low contrast at the outer-only dark primary border", outer.visible("border"),
		/primary-border\/page 1\./, outerBorder.length === 1 && computedComponents([outer.snapshot]).passed);

	const graphicId = '.fixture-flat [data-spec="graphic"]';
	await start(`${graphicId} { background-color: var(--surface) !important; }`, dark);
	const graphic = await measure("graphic", dark, graphicId, "graphic");
	detect("low-contrast information graphic", graphic.visible("graphic"), /info-graphic\/surface 1\./);

	const raisedGraphicId = '.lb-card > .fixture-row > [data-spec="graphic"]';
	await start(`.lb-card { position: relative; }
		${raisedGraphicId} { position: absolute; top: 0; left: 32px; height: 1px; }
	`, dark);
	const highlight = await measure("graphic-highlight", dark, raisedGraphicId, "graphic");
	detect("one-pixel information graphic on the dark card highlight", highlight.visible("graphic"),
		/info-graphic\/surface-raised 2\./, computedComponents([highlight.snapshot]).passed);

	await start("", autoDark);
	const moved = '[data-spec="graphic"][data-moved]';
	await page.locator(graphicId).evaluate(element => {
		element.dataset.moved = "";
		document.querySelector('[data-context="page"]').append(element);
	});
	await changeStyle(page, `${moved} { position: fixed; top: 740px; left: 80px; }`);
	const autoGraphic = await inspect(page, [specification(moved, "graphic", "rest", "dark")], "dark", autoDark);
	detect("information graphic outside a card in Automatic", computedComponents([autoGraphic]), /requires a card or dialog surface/);
	await page.evaluate(() => applyTheme("light"));
	const unmapped = await measure("unmapped-graphic", light, moved, "graphic");
	detect("unmapped information graphic on the page", unmapped.visible("graphic"),
		/info-graphic\/page .*unmapped/, unmapped.pairs.some(pair => pair.value >= 3));

	await start();
	const movedStatus = '[data-spec="status-danger"]';
	await page.locator(movedStatus).evaluate(element => document.querySelector('[data-context="page"]').append(element));
	const status = await measure("unmapped-status", light, movedStatus, "status-danger");
	detect("unmapped danger status on the page", status.visible("border"), /danger-border\/page .*unmapped/);

	await start("html.lb-ui body { background-image: none, var(--glow) !important; }");
	const grain = await inspect(page, [], "light", light);
	detect("missing grain layer", pageStyles(grain.pageErrors), /missing first-layer SVG grain/);
	const clean = await capture(page, "light", 1, "negative-grain", grain, grainPatch);
	detect("grain absent on pixels", grainColors(clean.grainColors), /1 colors beyond the glow/);

	await start(`@media (prefers-reduced-motion: reduce) {
		html.lb-ui body .fixture details::details-content { transition-duration: 300ms !important; }
	}`);
	const reduced = await motionChecks(page);
	detect("nonzero ::details-content timing under reduced motion", reduced[0], /section::details-content transitionDuration=0\.3s/);
	for (const result of reduced.filter(result => result.name.includes("click frame"))) {
		detect(`delayed ${result.name}`, result, /300/);
	}

	await start(`@media (prefers-reduced-motion: no-preference) {
		html.lb-ui body .fixture details::details-content { transition-duration: 300ms !important; }
	}`);
	const regular = await motionChecks(page);
	for (const result of regular.filter(result => result.name.endsWith("--dur-section"))) {
		detect(`wrong duration for ${result.name}`, result, /300.*expected 220ms/);
	}

	await start(".lb-ui .lb-section::details-content { interpolate-size: numeric-only; }");
	const snapped = await motionChecks(page);
	for (const result of snapped.filter(result => result.name.endsWith("--dur-section"))) {
		detect(`snapped height for ${result.name}`, result, /no frame with height strictly between 0px and [1-9]/);
	}

	await start(".lb-alert--warning, .lb-status--danger { display: none !important; }");
	const hidden = await inspect(page, matrix("light", "secondary"), "light");
	const hiddenPixels = await capture(page, "light", 1, "negative-hidden", hidden, grainPatch);
	for (const kind of ["text", "border"]) {
		detect(`hidden alert and status omit ${kind} measurements`, visibleContrast(kind, hiddenPixels.pairs, hidden.coverage),
			/alert-warning.*invisible.*status-danger.*invisible/);
	}

	await start();
	await page.locator(`${id} [data-text]`).evaluate(element => element.removeAttribute("data-text"));
	const missing = await measure("missing-text", light, id, "secondary");
	detect("missing required text run", missing.visible("text"), /required \[data-text\] run is missing/);

	await start(`${id} [data-text] { visibility: hidden; }`);
	const invisible = await measure("invisible-text", light, id, "secondary");
	detect("invisible required text run", invisible.visible("text"), /required \[data-text\] run is invisible/);

	await start("html.lb-ui body { background-size: auto, 100% 1px !important; min-height: 1px !important; }");
	const geometry = await inspect(page, [], "light", light);
	detect("collapsed glow geometry and body minimum height", pageStyles(geometry.pageErrors),
		/body background-size: auto, 100% 1px .*body min-height: 1px/);

	await start(".fixture-section-content { background-color: red !important; }");
	const summary = at('[data-context="surface-raised"]', "section");
	await sectionClick(page.locator(summary), true);
	const contents = await inspect(page, [specification(summary, "section", "open", "light")], "light");
	detect("painted section content", computedComponents([contents]), /section content background: rgb\(255, 0, 0\)/);

	await start(".lb-ui .lb-section { background-color: var(--surface-raised); }", light, "section");
	const pageSummary = at("#spotlight", "section");
	await sectionClick(page.locator(pageSummary), true);
	const paintedSection = await measure("painted-section", light, pageSummary, "section", "open");
	detect("painted details element", computedComponents([paintedSection.snapshot]), /section background: rgb\(255, 255, 255\)/);
	detect("painted details element masks the page background", paintedSection.visible("text"),
		/text\/unexpected rgb\(255, 255, 255\) .*unmapped/);

	const extensionErrors = await observeExtensionErrors(page);
	await start();
	const consoleMessage = page.waitForEvent("console", { predicate: message => message.type() === "error" });
	await page.evaluate(() => {
		const script = document.createElement("script");
		script.textContent = "globalThis.tokenSelfTestInlineScriptRan = true;";
		document.head.append(script);
	});
	await Promise.all([consoleMessage, page.waitForFunction(async () => {
		if (!window.tokenCspReport) return false;
		await window.tokenCspReport;
		return true;
	})]);
	detect("inline script CSP violation and console error", extensionErrors(),
		/(?=.*console error:.*[Ii]nline script)(?=.*CSP script-src-elem: inline)/);
}

async function observeExtensionErrors(page) {
	const errors = [];
	page.on("console", message => {
		if (message.type() === "error") errors.push(`console error: ${message.text()}`);
	});
	page.on("pageerror", error => errors.push(`page error: ${error.message}`));
	await page.exposeBinding("reportTokenCspViolation", (_source, directive, uri) => {
		errors.push(`CSP ${directive}: ${uri}`);
	});
	await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => {
		window.tokenCspReport = window.reportTokenCspViolation(event.effectiveDirective, event.blockedURI);
	}));
	return () => check("extension page errors and CSP", errors);
}

async function browserRun(scale) {
	const context = await chromium.launchPersistentContext(join(out, `profile-${scale}`), {
		channel: "chromium",
		headless: true,
		viewport,
		deviceScaleFactor: scale,
		args: [
			`--disable-extensions-except=${extension}`,
			`--load-extension=${extension}`,
			"--force-color-profile=srgb",
			"--font-render-hinting=none",
		],
	});
	try {
		const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 15000 });
		const url = new URL("/tests/components.html", worker.url()).href;
		for (const scenario of scenarios.filter(scenario => scale === 1 || scenario.theme !== "auto")) {
			const page = await context.newPage();
			const scope = `${scopeOf(scenario)}/${scale}x`;
			const extensionErrors = await observeExtensionErrors(page);
			try {
				await visualAndStyles(page, url, scenario, scale);
				if (scale === 1) {
					for (const result of await motionChecks(page)) report(scope, result);
				}
			} catch (error) {
				record(scope, "scenario", false, error.stack);
			} finally {
				report(scope, extensionErrors());
				await page.close();
			}
		}
		if (selfTest && scale === 1) {
			const page = await context.newPage();
			try {
				await negativeControls(page, url);
			} finally {
				await page.close();
			}
		}
	} finally {
		await context.close();
	}
}

try {
	await copyExtension();
	await browserRun(1);
	await browserRun(2);
} catch (error) {
	record("setup", "browser run", false, error.stack);
} finally {
	const lowerThanReference = measurements.filter(pair => pair.reference - pair.value > 0.1);
	await writeFile(join(out, "measurements.json"), JSON.stringify({ measurements, lowerThanReference }, null, 2));
	console.log(`\n${passes} passed, ${failures} failed. ${lowerThanReference.length} measurements more than 0.1 below their reference.`);
	console.log(`Screenshots and measurements: ${out}`);
	process.exitCode = failures ? 1 : 0;
}
