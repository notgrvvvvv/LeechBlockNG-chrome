/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

export async function exerciseConfirmationVisuals({ config, open, seed, scenario, check, equal, readPixels, td, longer, password }) {
	const { out, lang, scale, selfTest } = config;
	const measurements = [];
	let screenshots = 0;
	const fixtures = [
		{
			name: "lockdown", page: "lockdown",
			options: { lockdownMins: "15", lockdown1: true, lockdown2: true, timedata1: td(longer) },
			controls: ["#hours", "#mins", "#blockSet1", "#blockSet3", "#activate", "#form [data-close]"],
		},
		{
			name: "override", page: "override",
			options: { allowOverride1: true, allowOverride2: true, allowOverLock1: false,
				timedata1: td(longer), orln: "4", orlp: "86400", orlc: 1 },
			controls: ["#mins", "#activate", "#form [data-close]"],
		},
		{
			name: "override-none", page: "override", options: { orm: "15" },
		},
		{
			name: "password", page: "override", options: { ora: "9", orp: password }, selector: "#accessForm",
			controls: ["#promptPasswordInput", "#continue", "#accessForm [data-close]"],
		},
		{
			name: "limit", page: "override", options: { orln: "1", orlp: "3600", orlc: 1 }, selector: "#result[open]",
		},
		{
			name: "limit-many", page: "override", options: { orln: "3", orlp: "604800", orlc: 3 }, selector: "#result[open]",
		},
		{
			name: "override-none-left", page: "override", options: { allowOverride1: true, orm: "15", orln: "2", orlp: "86400", orlc: 1 },
		},
		{
			name: "override-one-left", page: "override", options: { allowOverride1: true, orm: "15", orln: "3", orlp: "3600", orlc: 1 },
		},
	];

	async function style(tab, css) {
		return tab.evaluateHandle(css => {
			const sheet = document.createElement("style");
			sheet.textContent = css;
			document.head.append(sheet);
			return sheet;
		}, css);
	}

	async function settle(tab) {
		await tab.evaluate(async () => {
			await document.fonts.ready;
			await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
		});
	}

	async function fixturePage(fixture, theme, options = {}) {
		await seed({ ...fixture.options, theme });
		const tab = await open(fixture.page, { selector: fixture.selector, ...options });
		if (fixture.name === "override") await tab.locator("#mins").fill("15");
		await settle(tab);
		return tab;
	}

	async function focus(tab, selector) {
		for (let step = 0; step < 15; step++) {
			await tab.keyboard.press("Tab");
			if (await tab.locator(selector).evaluate(el => el === document.activeElement)) return;
		}
		throw new Error(`Could not Tab to ${selector}`);
	}

	async function applyState(tab, selector, state) {
		await tab.mouse.move(0, 0);
		await tab.evaluate(() => document.activeElement.blur());
		if (state.includes("focus")) {
			await focus(tab, selector);
			// Chrome selects the value of a text field on Tab. Sample the glyphs
			// against the field surface after collapsing the selection.
			await tab.locator(selector).evaluate(el => {
				if (el.type === "text") el.setSelectionRange(el.value.length, el.value.length);
			});
		}
		if (state.includes("hover")) await tab.locator(selector).hover();
		await settle(tab);
	}

	// Each DOM text node and each wrapped line is a separate, uniformly styled run.
	// Pair a screenshot with one that removes only the ink, retaining hover shadows.
	function paintGeometry({ selector, focused }) {
		const text = [];
		const strokes = [];
		const active = document.querySelector(selector);
		const box = ({ left, top, right, bottom }) => ({ left, top, right, bottom });
		const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
		const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
		const identity = element => element.id ? `#${element.id}` : element.tagName.toLowerCase();
		const root = document.querySelector("dialog[open]") || document.querySelector("main");
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) {
			const node = walker.currentNode;
			const element = node.parentElement;
			if (!node.textContent.trim() || !visible(element) || element.closest("datalist")) continue;
			element.dataset.measureInk = "";
			const range = document.createRange();
			range.selectNodeContents(node);
			for (const rect of range.getClientRects()) {
				if (rect.width && rect.height) text.push({ id: identity(element), rect: box(rect) });
			}
		}

		for (const element of root.querySelectorAll("input,textarea,button")) {
			if (!visible(element) || (active && element !== active)) continue;
			const css = getComputedStyle(element);
			const rect = box(element.getBoundingClientRect());
			const id = identity(element);
			if ((element.tagName === "INPUT" || element.tagName === "TEXTAREA") && element.type !== "checkbox" && element.value) {
				element.dataset.measureInk = "";
				const left = rect.left + parseFloat(css.paddingLeft);
				const right = rect.right - parseFloat(css.paddingRight);
				text.push({ id, rect: { ...rect, left, right, top: rect.top + 6, bottom: rect.bottom - 6 } });
			}
			const inset = element.type === "checkbox" ? 6 : 14;
			const borderWidth = parseFloat(css.borderTopWidth);
			if (element.matches(".lb-button,.lb-field,[type=checkbox]")) {
				const outerOnly = css.borderTopColor === css.backgroundColor;
				if (outerOnly) element.dataset.measureFill = "";
				strokes.push({ kind: "border", id, rect, offset: 0, width: borderWidth || 1, inset,
					expected: rgb(css.borderTopColor), outerOnly });
			}
			if (focused && active === element) {
				const width = parseFloat(css.outlineWidth);
				if (!element.matches(":focus-visible") || css.outlineStyle !== "solid" || width < 3) {
					throw new Error(`Missing keyboard focus ring on ${id}`);
				}
				strokes.push({ kind: "focus", id, rect, inset, width,
					expected: rgb(css.outlineColor), offset: width + parseFloat(css.outlineOffset) });
			}
		}
		return { text, strokes };
	}

	async function capture(tab, name, theme, state, selector, save = false) {
		const geometry = await tab.evaluate(paintGeometry, { selector: selector ?? ":not(*)", focused: state.includes("focus") });
		check(geometry.text.length > 0, "No rendered text runs found");
		const path = save ? `${out}/${lang}-${theme}-${scale}x-${name}.png` : undefined;
		let clip;
		if (!save) {
			// Retain the pixels around the measured ink, including the outline.
			const rects = [...geometry.text, ...geometry.strokes].map(({ rect }) => rect);
			const x = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.left))) - 12);
			const y = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.top))) - 12);
			const right = Math.min(1280, Math.ceil(Math.max(...rects.map(rect => rect.right))) + 12);
			const bottom = Math.min(900, Math.ceil(Math.max(...rects.map(rect => rect.bottom))) + 12);
			clip = { x, y, width: right - x, height: bottom - y };
			// A control can share its bounding box between the border and the ring.
			for (const rect of new Set(rects)) {
				rect.left -= x;
				rect.right -= x;
				rect.top -= y;
				rect.bottom -= y;
			}
		}
		const visible = await tab.screenshot({ path, caret: "hide", clip });
		if (save) screenshots++;
		const ink = await style(tab, "[data-measure-ink] { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }");
		const background = await tab.screenshot({ caret: "hide", clip });
		let unfilled;
		let fill;
		if (geometry.strokes.some(stroke => stroke.outerOnly)) {
			fill = await style(tab, "[data-measure-fill] { background-color: transparent !important; border-color: transparent !important; }");
			unfilled = await tab.screenshot({ caret: "hide", clip });
		}
		await ink.evaluate(el => el.remove());
		if (fill) await fill.evaluate(el => el.remove());
		await tab.evaluate(() => {
			for (const el of document.querySelectorAll("[data-measure-fill],[data-measure-ink]")) {
				el.removeAttribute("data-measure-fill");
				el.removeAttribute("data-measure-ink");
			}
		});
		const samples = await tab.evaluate(readPixels, {
			...geometry, graphics: [], scale, visible: visible.toString("base64"), background: background.toString("base64"),
			unfilled: unfilled?.toString("base64"),
		});
		const pair = (kind, id, ratio) => ({ lang, scale, theme, name, state, selector, kind, id, ratio });
		const pairs = samples.text.map(({ ratio }, index) => pair("text", geometry.text[index].id, ratio));
		samples.strokes.forEach(({ outer, inner }, index) => {
			const { kind, id } = geometry.strokes[index];
			pairs.push(pair(kind, id, inner === null ? outer : Math.min(inner, outer)));
		});
		return pairs;
	}

	function verifyPixels(pairs) {
		const bad = pairs.filter(({ kind, ratio }) => !Number.isFinite(ratio) || ratio < (kind === "text" ? 4.5 : 3));
		check(!bad.length, bad.map(({ kind, id, state, ratio }) => `Low ${kind} contrast on ${id} (${state}): ${ratio.toFixed(2)}:1`).join("\n"));
	}

	function checkMotion() {
		const issues = [];
		for (const el of document.querySelectorAll("*")) {
			for (const pseudo of [null, "::before", "::after", "::backdrop"]) {
				const css = getComputedStyle(el, pseudo);
				const values = [css.transitionDuration, css.transitionDelay, css.animationDuration, css.animationDelay];
				if (values.some(value => value.split(",").some(duration => parseFloat(duration) !== 0))
					|| css.animationName !== "none") {
					issues.push(`Motion present on ${el.id || el.tagName}${pseudo ?? ""}`);
				}
			}
		}
		return issues;
	}

	for (const theme of ["light", "dark"]) {
		for (const fixture of fixtures) {
			await scenario(`${theme}/${fixture.name} visible contrast and screenshots`, async () => {
				const tab = await fixturePage(fixture, theme, { system: theme === "light" ? "dark" : "light" });
				equal(await tab.locator("html").getAttribute("data-theme"), theme, "Explicit theme");
				await applyState(tab, null, "rest");
				const pairs = await capture(tab, fixture.name, theme, "rest", null, true);
				for (const selector of fixture.controls ?? []) {
					for (const state of ["hover", "focus", "hover-focus"]) {
						await applyState(tab, selector, state);
						pairs.push(...await capture(tab, fixture.name, theme, state, selector));
					}
				}
				if (fixture.name === "override" || fixture.name === "password") {
					const selector = fixture.name === "password" ? "#promptPasswordInput" : "#mins";
					const error = fixture.name === "password" ? "#accessError" : "#durationError";
					await tab.locator(selector).fill("wrong");
					await tab.locator(selector).press("Enter");
					check(await tab.locator(error).evaluate(el => Boolean(el.textContent)), "Inline error appears");
					await applyState(tab, selector, "focus");
					pairs.push(...await capture(tab, fixture.name, theme, "error-focus", selector));
				}
				measurements.push(...pairs);
				verifyPixels(pairs);
			});
			await scenario(`${theme}/${fixture.name} no horizontal scroll and reduced motion`, async () => {
				const tab = await fixturePage(fixture, theme, { width: 360, reduced: "reduce" });
				for (const width of [360, 1280]) {
					await tab.setViewportSize({ width, height: 900 });
					check(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth
						&& document.body.scrollWidth <= innerWidth), `Horizontal scroll at ${width}px`);
				}
				if (fixture.name === "password") {
					await tab.locator("#promptPasswordInput").fill("wrong");
					await tab.locator("#promptPasswordInput").press("Enter");
					check(await tab.locator("#accessError").evaluate(el => el.textContent.length > 0), "Error appears under reduced motion");
				}
				equal(await tab.evaluate(checkMotion), [], "Reduced motion");
			});
		}
	}

	for (const system of ["light", "dark"]) {
		await scenario(`automatic theme follows ${system} for both pages`, async () => {
			for (const fixture of fixtures.slice(0, 2)) {
				const tab = await fixturePage(fixture, "", { system });
				equal(await tab.locator("html").getAttribute("data-theme"), null, "Automatic theme attribute");
				equal(await tab.locator("html").evaluate(el => getComputedStyle(el).colorScheme), "light dark", "Automatic color scheme");
				equal(await tab.locator("body").evaluate(el => getComputedStyle(el).backgroundColor),
					system === "dark" ? "rgb(11, 13, 16)" : "rgb(244, 243, 239)", "Automatic background");
			}
		});
	}

	if (selfTest) {
		await scenario("detect low-contrast text", async () => {
			const tab = await fixturePage(fixtures[0], "light");
			await style(tab, "#heading { color: #e7e7e7 !important; }");
			verifyPixels(await capture(tab, "lockdown", "light", "rest"));
		}, /^Low text contrast on #heading/m);
		await scenario("detect transition under reduced motion", async () => {
			const tab = await fixturePage(fixtures[0], "light", { reduced: "reduce" });
			await style(tab, "html.lb-ui #activate { transition-duration: 300ms !important; }");
			equal(await tab.evaluate(checkMotion), [], "Reduced motion");
		}, /^Reduced motion:.*Motion present on activate/);
		await scenario("detect a broken focus ring", async () => {
			const tab = await fixturePage(fixtures[0], "light");
			await style(tab, "#activate:focus-visible { outline: none !important; }");
			await applyState(tab, "#activate", "focus");
			await capture(tab, "lockdown", "light", "focus", "#activate");
		}, /Missing keyboard focus ring on #activate/);
	}
	return { screenshots, measurements };
}
