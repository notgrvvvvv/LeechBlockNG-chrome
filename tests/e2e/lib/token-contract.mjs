/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// T-010-TOKENS.md, color tables and “Superfici e movimento”.
// Each tuple contains the CSS property used for normalization and the literal
// values for light and dark. An omitted dark value is shared by both themes.
const approvedTokens = {
	bg: ["color", "#f4f3ef", "#0b0d10"],
	surface: ["color", "#ffffff", "#14181d"],
	"surface-raised": ["color", "#ffffff", "#171c22"],
	field: ["color", "#f4f5f2", "#0d1015"],
	"field-disabled": ["color", "#efede8", "#171b22"],
	text: ["color", "#14181d", "#eef1f4"],
	"text-muted": ["color", "#4f5966", "#a3adb9"],
	border: ["color", "#677280", "#768290"],
	"card-outline": ["color", "#c5c9d0", "#3d4757"],
	accent: ["color", "#d0f04f"],
	"on-accent": ["color", "#0b0d10"],
	"accent-text": ["color", "#3f6212", "#d0f04f"],
	"primary-border": ["color", "#3f6212", "#d0f04f"],
	focus: ["color", "#3f6212", "#d0f04f"],
	"info-text": ["color", "#273d9e", "#a5b8ff"],
	"success-text": ["color", "#265414", "#b8eb9d"],
	"warning-text": ["color", "#7c4a03", "#f7c978"],
	"danger-text": ["color", "#991b1b", "#fca5a5"],
	"info-bg": ["color", "#eef2ff", "#1f2841"],
	"success-bg": ["color", "#eaf6e4", "#243121"],
	"warning-bg": ["color", "#fef5e4", "#32312c"],
	"danger-bg": ["color", "#feecec", "#352227"],
	"info-border": ["color", "#4b66e4", "#6e84eb"],
	"success-border": ["color", "#4b8535", "#5e8a3e"],
	"warning-border": ["color", "#a87a2b"],
	"danger-border": ["color", "#c95151", "#cf6060"],
	"info-graphic": ["color", "#4b66e4"],
	"primary-hover": ["color", "#c2e538", "#dcf66e"],
	"accent-soft": ["color", "#ecf6c5", "rgba(208,240,79,.14)"],
	"control-hover": ["color", "#e9e8e2", "#232a34"],
	divider: ["color", "#d4d8df", "#2c3440"],
	scrim: ["color", "rgba(0,0,0,.45)"],
	glow: ["background-image",
		"radial-gradient(120% 70% at 50% 0, rgba(208,240,79,.36), transparent 70%)",
		"radial-gradient(120% 70% at 50% 0, rgba(208,240,79,.11), transparent 70%)"],
	"elev-raised": ["box-shadow", "0 2px 4px rgba(20,24,29,.08), 0 14px 36px rgba(20,24,29,.14)",
		"inset 0 1px 0 rgba(255,255,255,.08), 0 16px 40px rgba(0,0,0,.6)"],
	"elev-hover": ["box-shadow", "0 2px 4px rgba(20,24,29,.08), 0 14px 36px rgba(20,24,29,.14)",
		"0 16px 40px rgba(0,0,0,.6)"],
	"hover-lift": ["transform", "translateY(-1px)"],
	radius: ["border-radius", "12px"],
	space: ["padding-left", "24px"],
	"font-family": ["font-family", 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'],
	"font-size": ["font-size", "16px"],
	"line-height": ["line-height", "1.6"],
	"dur-hover": ["transition-duration", "140ms"],
	"dur-dialog": ["transition-duration", "180ms"],
	"dur-section": ["transition-duration", "220ms"],
	"dur-enter": ["transition-duration", "320ms"],
	"enter-stagger": ["transition-delay", "60ms"],
	ease: ["transition-timing-function", "cubic-bezier(.2,.7,.2,1)"],
};

export function tokenContract(theme) {
	return Object.fromEntries(Object.entries(approvedTokens).map(([name, [property, light, dark = light]]) =>
		[name, { property, literal: theme === "dark" ? dark : light }]));
}

export const backgroundGeometry = { "background-size": "auto, 100% min(520px, 70vh)", "min-height": "100vh" };
export const sectionDuration = Number.parseFloat(approvedTokens["dur-section"][1]);

const activeSpecs = ["selected-tab", "active-tab", "navigation", "choice", "day"];

export function requiresCard(spec) {
	return spec === "graphic" || /^(alert|status)-/.test(spec) || activeSpecs.includes(spec);
}

// T-010-TOKENS.md, light and dark color tables and their usage notes.
// "page" is Fondo*. A light raised surface uses the same white as surface.
const contexts = ["page", "surface", "surface-raised", "field"];
const colors = {
	text: [[12.68, 17.82, 17.82, 16.29], [10.77, 15.72, 15.11, 16.81]],
	border: [[3.48, 4.89, 4.89, 4.47], [3.12, 4.55, 4.38, 4.87]],
	"text-muted": [[5.06, 7.11, 7.11, 6.50], [5.37, 7.84, 7.54, 8.38]],
	"primary-border": [[5.04, 7.08, 7.08, 6.47], [9.45, 13.80, 13.27, 14.75]],
	focus: [[5.04, 7.08, 7.08, 6.47], [9.45, 13.80, 13.27, 14.75]],
	"accent-text": [[5.04, 7.08, 7.08, 6.47], [9.45, 13.80, 13.27, 14.75]],
	"primary-hover": [[], [10.14, 14.81, 14.24]],
	"info-graphic": [[null, 4.86, 4.86], [null, 3.67, 3.52]],
	"info-border": [[null, 4.86, 4.86], [null, 5.23, 5.03]],
	"success-border": [[null, 4.46, 4.46], [null, 4.40, 4.23]],
	"warning-border": [[null, 3.83, 3.83], [null, 4.65, 4.47]],
	"danger-border": [[3.13, 4.39, 4.39, 4.02], [3.19, 4.66, 4.48, 4.99]],
};

const statePairs = {
	"text-muted/field-disabled": [6.08, 7.59],
	"on-accent/accent": [15.06, 15.06],
	"on-accent/primary-hover": [13.49, 16.17],
	"primary-border/accent": [5.48, null],
	"primary-border/primary-hover": [4.91, null],
	"text/control-hover": [14.52, 12.76],
	"text-muted/control-hover": [5.79, null],
	"border/control-hover": [null, 3.70],
	"accent-text/accent-soft@surface-raised": [6.25, 9.20],
	"primary-border/accent-soft@surface-raised": [6.25, 9.20],
	"info-text/info-bg": [8.36, 7.58],
	"success-text/success-bg": [7.96, 10.03],
	"warning-text/warning-bg": [6.83, 8.43],
	"danger-text/danger-bg": [7.29, 7.85],
	"info-border/info-bg": [4.35, 4.29],
	"success-border/success-bg": [4.00, 3.37],
	"warning-border/warning-bg": [3.54, 3.40],
	"danger-border/danger-bg": [3.85, 3.90],
	// Q57 documents the dark shadow as improving the unshadowed contrast.
	"danger-text/page+hover-shadow": [4.43, 6.43],
	"danger-text/surface+hover-shadow": [6.11, 9.39],
	"text-muted/page+hover-shadow": [3.71, null],
};

export function referenceRatio(theme, foreground, background) {
	const index = Number(theme === "dark");
	const pair = `${foreground}/${background}`;
	if (Object.hasOwn(statePairs, pair)) return statePairs[pair][index];
	// Where no separate shadow reference is specified, use the unshadowed
	// cell and report the resulting differences in the run's evidence.
	const surface = background.replace(/\+hover-shadow$/, "");
	return colors[foreground]?.[index][contexts.indexOf(surface)];
}

export function componentStyle(spec, state, theme) {
	const hovered = state.includes("hover");
	if (spec.startsWith("disabled-")) return ["text-muted", "field-disabled", "divider"];
	if (activeSpecs.includes(spec)) {
		return ["accent-text", "accent-soft", "primary-border"];
	}
	if (spec === "primary") {
		return ["on-accent", hovered ? "primary-hover" : "accent",
			hovered && theme === "dark" ? "primary-hover" : "primary-border"];
	}
	if (spec === "danger") return ["danger-text", "danger-bg", hovered ? "danger-text" : "danger-border"];
	if (["field", "placeholder", "error", "error-class"].includes(spec)) {
		return [spec === "placeholder" ? "text-muted" : "text", "field", spec.startsWith("error") ? "danger-border" : "border"];
	}
	if (spec === "section") return ["text", "surface-raised", "border"];
	if (spec === "heading") return ["text", null, null];
	if (spec === "card" || spec === "dialog") return ["text", "surface-raised", "card-outline"];
	if (spec === "link") return ["accent-text", null, null];
	if (spec === "graphic") return [null, "info-graphic", null];
	if (/^(alert|status)-/.test(spec)) {
		const kind = spec.split("-")[1];
		return [`${kind}-text`, `${kind}-bg`, `${kind}-border`];
	}
	return ["text", hovered ? "control-hover" : "surface",
		hovered && theme === "light" ? "text-muted" : "border"];
}
