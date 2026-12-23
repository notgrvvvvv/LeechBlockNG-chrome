/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// T-010-TOKENS.md, “Come leggere i contrasti”: worst-case glow and grain.
const PAGE = {
	light: { bg: "#f4f3ef", glowAlpha: 0.36, grain: 0, expected: "#d5dfa7" },
	dark: { bg: "#0b0d10", glowAlpha: 0.11, grain: 255, expected: "#33372a" },
};
const AUTOMATIC_DARK = "@media (prefers-color-scheme: dark)";
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const STATUS = ["info", "success", "warning", "danger"];
const REQUIRED_TOKENS = `bg surface surface-raised field field-disabled text text-muted
border card-outline accent on-accent accent-text primary-border focus info-text success-text
warning-text danger-text info-bg success-bg warning-bg danger-bg info-border success-border
warning-border danger-border info-graphic primary-hover accent-soft control-hover divider
scrim grain glow elev-raised elev-hover hover-lift radius space font-family font-size
line-height dur-hover dur-dialog dur-section dur-enter enter-stagger ease`.split(/\s+/);

// T-010-TOKENS.md, “Superfici e movimento” and the scrim from the color tables.
const SHARED_TOKEN_VALUES = {
	scrim: "rgba(0,0,0,.45)",
	"hover-lift": "translateY(-1px)",
	radius: "12px",
	space: "24px",
	"font-family": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
	"font-size": "16px",
	"line-height": "1.6",
	"dur-hover": "140ms",
	"dur-dialog": "180ms",
	"dur-section": "220ms",
	"dur-enter": "320ms",
	"enter-stagger": "60ms",
	ease: "cubic-bezier(.2,.7,.2,1)",
};
const LIGHT_ELEVATION = "0 2px 4px rgba(20,24,29,.08), 0 14px 36px rgba(20,24,29,.14)";
const DARK_OUTER_ELEVATION = "0 16px 40px rgba(0,0,0,.6)";
const THEME_TOKEN_VALUES = {
	light: {
		glow: "radial-gradient(120% 70% at 50% 0, rgba(208,240,79,.36), transparent 70%)",
		"elev-raised": LIGHT_ELEVATION,
		"elev-hover": LIGHT_ELEVATION,
	},
	dark: {
		glow: "radial-gradient(120% 70% at 50% 0, rgba(208,240,79,.11), transparent 70%)",
		"elev-raised": `inset 0 1px 0 rgba(255,255,255,.08), ${DARK_OUTER_ELEVATION}`,
		"elev-hover": DARK_OUTER_ELEVATION,
	},
};

// Order: Fondo*, surface, field, then raised surface where separately specified.
const CONTEXTS = ["page", "surface", "field", "surface-raised"];
const CONTEXT_RATIOS = {
	light: {
		text: [12.68, 17.82, 16.29],
		"text-muted": [5.06, 7.11, 6.50],
		border: [3.48, 4.89, 4.47],
		"accent-text": [5.04, 7.08, 6.47],
		"primary-border": [5.04, 7.08, 6.47],
		focus: [5.04, 7.08, 6.47],
		"info-text": [6.65, 9.34, 8.54],
		"success-text": [6.33, 8.90, 8.13],
		"warning-text": [5.27, 7.40, 6.76],
		"danger-text": [5.91, 8.31, 7.59],
		"info-border": [null, 4.86],
		"success-border": [null, 4.46],
		"warning-border": [null, 3.83],
		"danger-border": [3.13, 4.39, 4.02],
		"info-graphic": [null, 4.86],
	},
	dark: {
		text: [10.77, 15.72, 16.81, 15.11],
		"text-muted": [5.37, 7.84, 8.38, 7.54],
		border: [3.12, 4.55, 4.87, 4.38],
		accent: [9.45, 13.80, null, 13.27],
		// These three tokens use the same lime as accent on the raised surface.
		"accent-text": [9.45, 13.80, 14.75, 13.27],
		"primary-border": [9.45, 13.80, 14.75, 13.27],
		focus: [9.45, 13.80, 14.75, 13.27],
		"info-text": [6.33, 9.25, 9.89],
		"success-text": [8.95, 13.08, 13.98],
		"warning-text": [7.89, 11.53, 12.32],
		"danger-text": [6.43, 9.39, 10.04],
		"info-border": [null, 5.23, null, 5.03],
		"success-border": [null, 4.40, null, 4.23],
		"warning-border": [null, 4.65, null, 4.47],
		"danger-border": [3.19, 4.66, 4.99, 4.48],
		"info-graphic": [null, 3.67, null, 3.52],
		"primary-hover": [10.14, 14.81, null, 14.24],
	},
};

// Outer hover edges next to shadow belong to the browser check in contract item 2.
// Light reference ratios: secondary 3.71 (former border 2.55), danger 4.43
// on Fondo* and 6.11 on white (former border 2.34 on Fondo*).
// Dark primary borders match their fill, so only the outer edge is checked.
// [foreground, background, minimum, documented ratio, optional base under an alpha fill]
const STATE_PAIRS = {
	light: [
		["text-muted", "field-disabled", 4.5, 6.08],
		["on-accent", "accent", 4.5, 15.06],
		["primary-border", "accent", 3, 5.48],
		["on-accent", "primary-hover", 4.5, 13.49],
		["primary-border", "primary-hover", 3, 4.91],
		["accent-text", "accent-soft", 4.5, 6.25],
		["text", "accent-soft", 4.5, 15.75],
		["text-muted", "accent-soft", 4.5],
		["primary-border", "accent-soft", 3, 6.25],
		["text", "control-hover", 4.5, 14.52],
		["text-muted", "control-hover", 3, 5.79],
		["danger-text", "danger-bg", 3, 7.29],
	],
	dark: [
		["text-muted", "field-disabled", 4.5, 7.59],
		["on-accent", "accent", 4.5, 15.06],
		["on-accent", "primary-hover", 4.5, 16.17],
		["accent-text", "accent-soft", 4.5, 9.74, "surface"],
		["text", "accent-soft", 4.5, 11.10, "surface"],
		["text-muted", "accent-soft", 4.5, null, "surface"],
		["primary-border", "accent-soft", 3, 9.74, "surface"],
		["accent-text", "accent-soft", 4.5, 9.20, "surface-raised"],
		["text", "accent-soft", 4.5, 10.49, "surface-raised"],
		["text-muted", "accent-soft", 4.5, 5.23, "surface-raised"],
		["primary-border", "accent-soft", 3, 9.20, "surface-raised"],
		["text", "control-hover", 4.5, 12.76],
		["border", "control-hover", 3, 3.70],
		["danger-text", "danger-bg", 3, 7.85],
	],
};

// [text on fill, border on fill] for info, success, warning and danger in that order.
const STATUS_RATIOS = {
	light: [[8.36, 4.35], [7.96, 4.00], [6.83, 3.54], [7.29, 3.85]],
	dark: [[7.58, 4.29], [10.03, 3.37], [8.43, 3.40], [7.85, 3.90]],
};

function stylesheet() {
	return readFileSync(new URL("../lb-ui.css", import.meta.url), "utf8")
		.replace(/\/\*[\s\S]*?\*\//g, "");
}

// Walk complete blocks, ignoring braces in quoted values such as data URLs.
function rulesIn(css, context = "") {
	const rules = [];
	let depth = 0;
	let start = 0;
	let opening;
	for (const { 0: token, index } of css.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}]/g)) {
		if (token === "{") {
			if (depth === 0) opening = index;
			if (depth === 1) {
				assert.ok(css.slice(start, opening).trimStart().startsWith("@"),
					"Nested style rules must be handled before checking declarations");
			}
			depth++;
		} else if (token === "}" && --depth === 0) {
			const header = css.slice(start, opening).trim();
			const body = css.slice(opening + 1, index);
			if (header.startsWith("@")) {
				rules.push(...rulesIn(body, `${context} ${header}`.trim()));
			} else {
				const selectors = header.split(",").map(selector => selector.trim());
				rules.push({ selectors, body, context });
			}
			start = index + 1;
		}
	}
	assert.equal(depth, 0, "Unbalanced stylesheet blocks");
	assert.equal(css.slice(start).trim(), "", "Unparsed stylesheet content");
	return rules;
}

function declarations({ body, selectors }, prefix = "") {
	const properties = {};
	// Declaration separators inside CSS strings are part of the value.
	for (const [declaration] of body.matchAll(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;"'])+/g)) {
		if (!declaration.trim()) continue;
		const colon = declaration.indexOf(":");
		const name = declaration.slice(0, colon).trim();
		if (!name.startsWith(prefix)) continue;
		const key = name.slice(prefix.length);
		assert.ok(!Object.hasOwn(properties, key), `Duplicate ${name} in ${selectors.join(", ")}`);
		properties[key] = declaration.slice(colon + 1).trim();
	}
	return properties;
}

function onlyRule(rules, selector, context = "") {
	const matches = rules.filter(rule => rule.selectors.includes(selector));
	assert.equal(matches.length, 1, `Expected exactly one rule for ${selector}`);
	assert.equal(matches[0].context, context, `Unexpected context for ${selector}`);
	return matches[0];
}

function themeTokens(css) {
	const rules = rulesIn(css);
	const themeRules = [
		["light", "html.lb-ui", "", "light dark"],
		["forcedLight", 'html.lb-ui[data-theme="light"]', "", "light"],
		["dark", 'html.lb-ui[data-theme="dark"]', "", "dark"],
		["automaticDark", 'html.lb-ui:not([data-theme="light"])', AUTOMATIC_DARK, undefined],
	];
	const tokenBlocks = new Set();
	const entries = themeRules.map(([theme, selector, context, scheme]) => {
		const rule = onlyRule(rules, selector, context);
		assert.deepEqual(rule.selectors, [selector], `Dedicated theme rule for ${theme}`);
		assert.equal(declarations(rule)["color-scheme"], scheme, `${selector} color-scheme`);
		tokenBlocks.add(rule);
		return [theme, declarations(rule, "--")];
	});
	for (const rule of rules) {
		if (!tokenBlocks.has(rule)) {
			assert.deepEqual(Object.keys(declarations(rule, "--")), [],
				`Custom properties outside theme blocks in ${rule.selectors.join(", ")}`);
		}
	}
	const { light, forcedLight, dark, automaticDark } = Object.fromEntries(entries);
	for (const [theme, tokens] of Object.entries({ light, dark, automaticDark })) {
		const missing = REQUIRED_TOKENS.filter(token => !Object.hasOwn(tokens, token));
		assert.deepEqual(missing, [], `${theme} is missing explicit tokens: ${missing.join(", ")}`);
		assert.deepEqual(Object.keys(tokens).sort(), [...REQUIRED_TOKENS].sort(), `${theme} tokens`);
	}
	if (Object.keys(forcedLight).length) {
		assert.deepEqual(forcedLight, light, "Forced light tokens must match default light");
	}
	assert.deepEqual(automaticDark, dark, "Automatic dark tokens must match forced dark");
	return { light, dark };
}

test("non-color tokens match the approved theme values", () => {
	const tokens = themeTokens(stylesheet());
	for (const [theme, values] of Object.entries(THEME_TOKEN_VALUES)) {
		for (const [token, expected] of Object.entries({ ...SHARED_TOKEN_VALUES, ...values })) {
			const value = tokens[theme][token];
			const resolved = value === "var(--elev-raised)" && token === "elev-hover"
				? tokens[theme]["elev-raised"] : value;
			assert.equal(resolved, expected, `${theme} --${token}`);
		}
	}
	assert.equal(tokens.dark.grain, tokens.light.grain, "Both themes share the grain");
	const source = tokens.light.grain.match(/^url\("data:image\/svg\+xml,([^"]+)"\)$/)?.[1];
	assert.ok(source, "Grain is an inline SVG");
	const svg = decodeURIComponent(source);
	assert.match(svg, /<feTurbulence\b/);
	const matrix = svg.match(/<feColorMatrix\s+values=['"]([^'"]+)['"]/)?.[1];
	assert.ok(matrix, "Grain has a color matrix");
	assert.deepEqual(matrix.trim().split(/\s+/).slice(15).map(Number), [0, 0, 0, 0.08, 0],
		"Grain scales source alpha to a maximum of 8% without an offset");
});

function channels(color) {
	if (/^#[\da-f]{6}$/i.test(color)) {
		return color.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16));
	}
	assert.match(color, /^rgba\(\d+,\s*\d+,\s*\d+,\s*(?:0?\.\d+|[01])\)$/);
	return color.slice(5, -1).split(",").map(Number);
}

function luminance(rgb) {
	const [r, g, b] = rgb.map(channel => {
		const value = channel / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Compose each layer into an 8-bit sRGB color, as in T-010-TOKENS.md.
function composite([r, g, b, alpha], base) {
	return [r, g, b].map((channel, index) => Math.round(channel * alpha + base[index] * (1 - alpha)));
}

function pageBackground(theme, tokens) {
	const { bg, glowAlpha, grain, expected } = PAGE[theme];
	assert.equal(tokens.bg, bg, `${theme} --bg in T-010-TOKENS.md`);
	const glow = tokens.glow.match(/rgba\([^)]+\)/)?.[0];
	assert.ok(glow, `${theme} --glow must contain the peak color`);
	const glowColor = channels(glow);
	assert.deepEqual(glowColor, [...channels("#d0f04f"), glowAlpha], `${theme} peak glow`);
	const withGlow = composite(glowColor, channels(tokens.bg));
	const worstCase = composite([grain, grain, grain, 0.08], withGlow);
	const hex = "#" + worstCase.map(channel => channel.toString(16).padStart(2, "0")).join("");
	assert.equal(hex, expected, `${theme} Fondo* in T-010-TOKENS.md`);
	return hex;
}

function contrast(foreground, background, base) {
	const text = channels(foreground);
	const fill = channels(background);
	assert.equal(text.length, 3, "Foreground must be opaque");
	const opaqueFill = fill.length === 4 ? composite(fill, channels(base)) : fill;
	const a = luminance(text) + 0.05;
	const b = luminance(opaqueFill) + 0.05;
	return Math.max(a, b) / Math.min(a, b);
}

function checkRatio(t, tokens, [foreground, background, minimum, expected, base]) {
	const ratio = contrast(tokens[foreground], tokens[background], tokens[base]);
	const pair = `${foreground} on ${background}${base ? ` over ${base}` : ""}`;
	const result = `${pair}: ${ratio.toFixed(3)}:1`;
	t.diagnostic(result);
	assert.ok(ratio >= minimum, `${result}, minimum ${minimum}:1`);
	if (expected != null) {
		assert.ok(Math.abs(ratio - expected) <= 0.02, `${result}, T-010-TOKENS.md: ${expected}:1`);
	}
}

for (const theme of ["light", "dark"]) {
	test(`${theme} T-010 token contrast`, t => {
		const tokens = themeTokens(stylesheet())[theme];
		tokens.page = pageBackground(theme, tokens);
		t.diagnostic(`Fondo*: ${tokens.page}`);
		for (const [foreground, ratios] of Object.entries(CONTEXT_RATIOS[theme])) {
			const minimum = foreground.includes("text") ? 4.5 : 3;
			for (const [index, expected] of ratios.entries()) {
				if (expected == null) continue;
				const background = CONTEXTS[index];
				checkRatio(t, tokens, [foreground, background, minimum, expected]);
				if (theme === "light" && background === "surface") {
					checkRatio(t, tokens, [foreground, "surface-raised", minimum, expected]);
				}
			}
		}
		for (const pair of STATE_PAIRS[theme]) {
			checkRatio(t, tokens, pair);
		}
		for (const [index, status] of STATUS.entries()) {
			const [textRatio, borderRatio] = STATUS_RATIOS[theme][index];
			checkRatio(t, tokens, [`${status}-text`, `${status}-bg`, 4.5, textRatio]);
			checkRatio(t, tokens, [`${status}-border`, `${status}-bg`, 3, borderRatio]);
		}
	});
}

test("dark status text meets 4.5:1 on the raised surface", async t => {
	const { dark } = themeTokens(stylesheet());
	for (const status of STATUS) {
		await t.test(status, t => checkRatio(t, dark, [`${status}-text`, "surface-raised", 4.5]));
	}
});

test("detects the rejected light info border", () => {
	const { light } = themeTokens(stylesheet());
	assert.throws(() => checkRatio({ diagnostic() {} }, { ...light, "info-border": "#8fa4ff" },
		["info-border", "info-bg", 3]), /minimum 3:1/);
});

test("stylesheet is scoped and self-contained", () => {
	const css = stylesheet();
	assert.doesNotMatch(css, /@import\b|url\(\s*["']?(?:https?:)?\/\//i);
	for (const { selectors } of rulesIn(css)) {
		for (const selector of selectors) {
			assert.match(selector, /^(?:html)?\.lb-ui(?=[\s:[.#>~+]|$)/);
		}
	}
});

test("components and active states are scoped away from legacy selectors", () => {
	const rules = rulesIn(stylesheet());
	for (const { selectors } of rules) {
		for (const selector of selectors) {
			assert.doesNotMatch(selector, /\.ui-/, `Legacy component prefix in ${selector}`);
			assert.doesNotMatch(selector, /(?<!\.lb-button|\.lb-tab)\[\s*aria-(?:selected|pressed)\s*=/i,
				`Unscoped active attribute in ${selector}`);
			if (/\.lb-dialog(?![\w-])/.test(selector)) {
				assert.match(selector, /\bdialog\.lb-dialog(?![\w-])/, `Dialog element required in ${selector}`);
			}
		}
	}
});

test("transitions explicitly name properties that can animate without fading theme colors", () => {
	const allowed = new Set([
		"none", "box-shadow", "transform", "opacity", "display", "overlay",
		"block-size", "content-visibility", "overflow",
	]);
	const shorthandTerms = /^(?:[+-]?(?:\d*\.)?\d+m?s|ease(?:-in-out|-in|-out)?|linear|step-start|step-end|normal|allow-discrete)$/;
	for (const rule of rulesIn(stylesheet())) {
		for (const [name, value] of Object.entries(declarations(rule))) {
			const property = name.toLowerCase();
			if (property !== "transition" && property !== "transition-property") continue;
			let list = value.toLowerCase().replace(/\s*!\s*important$/, "");
			if (property === "transition") {
				// Ignore timing functions and their arguments before splitting the property list.
				list = list.replace(/\b(?:var|cubic-bezier|steps|linear)\([^()]*\)/g, "0s");
			}
			for (const item of list.split(",")) {
				const names = property === "transition"
					? item.trim().split(/\s+/).filter(term => !shorthandTerms.test(term))
					: [item.trim()];
				assert.ok(names.length === 1 && allowed.has(names[0]),
					`${rule.selectors.join(", ")} has a non-approved ${name} value: ${value}`);
			}
		}
	}
});

test("section clips content during expansion and immediately on close", () => {
	const rules = rulesIn(stylesheet());
	const closed = declarations(onlyRule(rules, ".lb-ui .lb-section::details-content"));
	const open = declarations(onlyRule(rules, ".lb-ui .lb-section[open]::details-content"));
	assert.equal(closed["interpolate-size"], "allow-keywords", "Section height must interpolate to and from auto");
	assert.equal(closed.overflow, "clip");
	assert.doesNotMatch(closed.transition ?? "", /(?:^|,)\s*(?:overflow(?:-[xy])?|all)(?=\s|,|$)/,
		"Closing must clip immediately without an overflow transition");
	// The next slice checks the focus outline and hover shadow in Chromium.
	assert.equal(open.overflow, "visible");
	assert.match(open.transition ?? "", /(?:^|,)\s*overflow\s+var\(--dur-section\)\s+step-end\s+allow-discrete\s*(?:,|$)/,
		"Opening must defer visible overflow until expansion ends");
});

test("reduced motion resets elements and all animated pseudo-elements", () => {
	const rules = rulesIn(stylesheet());
	const covered = new Set();
	const required = {
		"transition-duration": "0s",
		"transition-delay": "0s",
		"animation-duration": "0s",
		"animation-delay": "0s",
		"animation-name": "none",
	};
	for (const rule of rules.filter(rule => rule.context === REDUCED_MOTION)) {
		if (rule.selectors.some(selector => selector.endsWith("::details-content"))) {
			assert.ok(rule.selectors.every(selector => selector.endsWith("::details-content")),
				"Keep ::details-content in its own rule for browser compatibility");
		}
		const properties = declarations(rule);
		for (const [property, value] of Object.entries(required)) {
			assert.match(properties[property] ?? "", new RegExp(`^${value}\\s*!\\s*important$`),
				`${rule.selectors.join(", ")} must reset ${property} with !important`);
		}
		rule.selectors.forEach(selector => covered.add(selector));
	}
	for (const root of [".lb-ui", ".lb-ui *"]) {
		for (const pseudo of ["", "::before", "::after", "::backdrop", "::details-content"]) {
			assert.ok(covered.has(root + pseudo), `Missing reduced motion for ${root}${pseudo}`);
		}
	}
	for (const rule of rules.filter(rule => rule.context !== REDUCED_MOTION)) {
		if (!Object.keys(declarations(rule)).some(property => /^(transition|animation)(-|$)/.test(property))) {
			continue;
		}
		for (const selector of rule.selectors) {
			const pseudo = selector.match(/::[\w-]+(?:\([^)]*\))?$/)?.[0];
			if (pseudo) {
				assert.ok(covered.has(selector) || covered.has(".lb-ui *" + pseudo),
					`Missing reduced motion for animated selector ${selector}`);
			}
		}
	}
});

test("button hover shares lift and shadow and preserves active and disabled styles", () => {
	const rules = rulesIn(stylesheet());
	const hover = onlyRule(rules, ".lb-ui .lb-button:where(:hover)");
	const primary = onlyRule(rules, ".lb-ui .lb-button--primary:where(:hover)");
	const danger = onlyRule(rules, ".lb-ui .lb-button--danger:where(:hover)");
	assert.deepEqual(declarations(hover), {
		"background-color": "var(--control-hover)",
		"border-color": "light-dark(var(--text-muted), var(--border))",
		"box-shadow": "var(--elev-hover)",
		transform: "var(--hover-lift)",
	});
	assert.deepEqual(declarations(primary), {
		"background-color": "var(--primary-hover)",
		"border-color": "light-dark(var(--primary-border), var(--primary-hover))",
	});
	assert.deepEqual(declarations(danger), {
		"background-color": "var(--danger-bg)",
		"border-color": "var(--danger-text)",
	});
	for (const variant of [primary, danger]) {
		assert.ok(rules.indexOf(variant) > rules.indexOf(hover), "Variant hover must override base colors");
	}
	// Guard against later primary base styles. The browser test checks the actual cascade.
	for (const rule of rules.slice(rules.indexOf(primary) + 1)) {
		if (rule.selectors.some(selector => /\.lb-button--primary(?![\w-])/.test(selector)
			&& !selector.includes(":hover"))) {
			const properties = declarations(rule);
			assert.ok(!("background" in properties || "background-color" in properties),
				`Primary background may override hover in ${rule.selectors.join(", ")}`);
		}
	}
	for (const selector of [
		".lb-ui .lb-button.is-active", ".lb-ui .lb-tab.is-active",
		'.lb-ui .lb-tab[aria-selected="true"]', '.lb-ui .lb-button[aria-pressed="true"]',
	]) {
		const active = onlyRule(rules, selector);
		assert.ok(rules.indexOf(active) > rules.indexOf(danger) && rules.indexOf(active) > rules.indexOf(primary),
			`${selector} must override hover colors`);
		const properties = declarations(active);
		assert.equal(properties["background-color"], "var(--accent-soft)");
		assert.equal(properties.border, "1px solid var(--primary-border)");
	}
	const disabled = declarations(onlyRule(rules, ".lb-ui .lb-button:disabled"));
	assert.equal(disabled["background-color"], "var(--field-disabled)");
	assert.equal(disabled["border-color"], "var(--divider)");
	assert.equal(disabled["box-shadow"], "none");
	assert.equal(disabled.transform, "none");
});

test("page background starts at the top even with a first-child margin", () => {
	const rules = rulesIn(stylesheet());
	const body = declarations(onlyRule(rules, "html.lb-ui body"));
	assert.equal(body.display, "flow-root", "Body must contain its children's margins");
	assert.equal(body.margin, "0", "Body margins would extend the 100vh box past the viewport");
	assert.equal(body["min-height"], "100vh");
	assert.equal(body["background-color"], "var(--bg)");
	assert.equal(body["background-image"], "var(--grain), var(--glow)");
	assert.equal(body["background-size"], "auto, 100% min(520px, 70vh)");
	assert.equal(body["background-repeat"], "repeat, no-repeat");
});

test("rounded controls and status labels have internal padding", async t => {
	const rules = rulesIn(stylesheet());
	for (const [selector, property, expected] of [
		[".lb-ui .lb-button", "padding-block", "8px"],
		[".lb-ui .lb-field", "padding", "8px 12px"],
		[".lb-ui .lb-section > summary", "padding", "8px 12px"],
		[".lb-ui .lb-status", "padding", "4px 12px"],
	]) {
		await t.test(selector, () => {
			const matches = rules.filter(rule => rule.selectors.includes(selector));
			assert.equal(matches.map(rule => declarations(rule))
				.find(properties => Object.hasOwn(properties, property))?.[property],
				expected, `${selector} ${property}`);
		});
	}
});

test("tab base matches button geometry and links opt into the accent text token", () => {
	const rules = rulesIn(stylesheet());
	for (const property of ["border", "border-radius", "padding-block", "padding-inline", "background-color"]) {
		const values = Object.fromEntries([".lb-button", ".lb-tab"].map(className => [
			className, rules.filter(rule => rule.selectors.includes(`.lb-ui ${className}`))
				.map(rule => declarations(rule)[property]).find(value => value !== undefined),
		]));
		assert.ok(values[".lb-button"], property);
		assert.equal(values[".lb-tab"], values[".lb-button"], property);
	}
	assert.deepEqual(declarations(onlyRule(rules, ".lb-ui .lb-link")), { color: "var(--accent-text)" });
});
