/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the extension page before the pixel checks hide the text and graphic ink.
export function inspectStyles({ specs, tokens, scenario, backgroundGeometry }) {
	const root = document.documentElement;
	const body = document.body;
	const rootStyle = getComputedStyle(root);
	const bodyStyle = getComputedStyle(body);
	const probe = document.createElement("span");
	body.append(probe);
	const normalized = new Map();
	function normalize(property, value) {
		const key = `${property}:${value}`;
		if (!normalized.has(key)) {
			// A literal goes directly on the CSS property. The probe never reads
			// a custom property and resets inherited values before each use.
			probe.style.cssText = "all: initial; position: absolute; visibility: hidden";
			if (property === "line-height") probe.style.fontSize = "16px";
			if (property === "background-size") {
				// Chromium serializes one size per background image layer.
				probe.style.backgroundImage = "none, none";
			}
			probe.style.setProperty(property, value);
			normalized.set(key, probe.style.getPropertyValue(property)
				? getComputedStyle(probe).getPropertyValue(property) : null);
		}
		return normalized.get(key);
	}
	function approved(token) {
		const { property, literal } = tokens[token];
		return normalize(property, literal);
	}
	const rect = ({ left, right, top, bottom }) => ({ left, right, top, bottom });
	const result = { pageErrors: [], errors: [], coverage: [], text: [], strokes: [], graphics: [] };
	function expect(errors, label, actual, expected) {
		if (actual !== expected) errors.push(`${label}: ${actual} ≠ ${expected}`);
	}
	const pageExpect = (...args) => expect(result.pageErrors, ...args);
	const componentExpect = (...args) => expect(result.errors, ...args);
	function visibleBox(element) {
		const box = element?.getBoundingClientRect();
		if (box?.width > 0 && box.height > 0 && element.checkVisibility({
			contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true,
		})) return rect(box);
		return null;
	}
	function context(element) {
		if (element.closest("dialog")) return "surface-raised";
		return element.closest("[data-context]")?.dataset.context ?? (element.closest(".lb-card") ? "surface-raised" : "page");
	}
	function inspectTextCommand(element, label) {
		if (element.querySelector("img, svg")) result.errors.push(`${label} contains an image`);
		for (const node of [element, ...element.querySelectorAll("*")]) {
			componentExpect(`${label} background image`, getComputedStyle(node).backgroundImage, "none");
			for (const pseudo of ["::before", "::after"]) {
				const style = getComputedStyle(node, pseudo);
				if (!["none", "normal"].includes(style.content) || style.backgroundImage !== "none") {
					result.errors.push(`${label} has artwork in ${pseudo}`);
				}
			}
		}
	}
	if (scenario) {
		const theme = scenario.theme === "auto" ? null : scenario.effective;
		pageExpect("html data-theme", root.getAttribute("data-theme"), theme);
		pageExpect("html color-scheme", rootStyle.colorScheme, theme ?? "light dark");
		pageExpect("body color-scheme", bodyStyle.colorScheme, theme ?? "light dark");
		pageExpect("emulated system color scheme", matchMedia(`(prefers-color-scheme: ${scenario.system})`).matches, true);
		for (const [token, { property, literal }] of Object.entries(tokens)) {
			const actual = rootStyle.getPropertyValue(`--${token}`).trim();
			// The base line-height is unitless so it scales with the font.
			pageExpect(`--${token}`, token === "line-height" ? actual : normalize(property, actual),
				token === "line-height" ? literal : approved(token));
		}
		pageExpect("body font size", bodyStyle.fontSize, approved("font-size"));
		pageExpect("body line height", bodyStyle.lineHeight, approved("line-height"));
		pageExpect("body system font", bodyStyle.fontFamily, approved("font-family"));
		pageExpect("body text", bodyStyle.color, approved("text"));
		pageExpect("body background", bodyStyle.backgroundColor, approved("bg"));
		pageExpect("html background", rootStyle.backgroundColor, approved("bg"));
		// The contract specifies the grain's SVG and rendered effect, not its URL
		// encoding. Match the first layer separately from the approved glow.
		const grain = /^url\("data:image\/svg\+xml[^"]+"\), /.exec(bodyStyle.backgroundImage);
		if (!grain) result.pageErrors.push("body background layers: missing first-layer SVG grain data: URL");
		pageExpect("body glow gradient", grain ? bodyStyle.backgroundImage.slice(grain[0].length) : bodyStyle.backgroundImage,
			approved("glow"));
		pageExpect("body background repeat", bodyStyle.backgroundRepeat, "repeat, no-repeat");
		for (const [property, value] of Object.entries(backgroundGeometry)) {
			pageExpect(`body ${property}`, bodyStyle.getPropertyValue(property), normalize(property, value));
		}
		const flat = document.querySelector(".fixture-flat");
		pageExpect("flat panel background", flat && getComputedStyle(flat).backgroundColor, approved("surface"));
		for (const el of document.querySelectorAll("button:disabled, input:disabled, select:disabled, textarea:disabled")) {
			for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
				componentExpect(`${el.dataset.spec} opacity on ${ancestor.tagName}`, getComputedStyle(ancestor).opacity, "1");
			}
		}
	}
	for (const { id, spec, state, ink, fill, border, outerOnly, needsCard } of specs) {
		const el = document.querySelector(id);
		const box = visibleBox(el);
		const label = `${id} (${state})`;
		const classes = [];
		if (ink) classes.push("text");
		if (border && !["divider", "card-outline"].includes(border)) classes.push("border");
		if (state.includes("focus")) classes.push("focus");
		if (spec === "graphic") classes.push("graphic");
		const missing = (kind, reason) => result.coverage.push({ kind, label, reason });
		if (!box) {
			const reason = el ? "component is invisible or has an empty box" : "component is missing";
			result.errors.push(`${label}: ${reason}`);
			for (const kind of classes) missing(kind, reason);
			continue;
		}
		const style = getComputedStyle(el);
		const bg = context(el);
		const isHover = state.includes("hover");
		const mappedPosition = !needsCard || (bg !== "page" && Boolean(el.closest(".lb-card, dialog")));
		if (!mappedPosition) result.errors.push(`${label}: requires a card or dialog surface`);
		if (["secondary", "advanced", "help"].includes(spec)) inspectTextCommand(el, `${el.textContent} ${label}`);
		const raised = spec === "card" || spec === "dialog";
		const shadow = isHover ? approved("elev-hover") : raised ? approved("elev-raised") : "none";
		if (fill) componentExpect(`${label} fill`, style.backgroundColor, approved(fill));
		componentExpect(`${label} background image`, style.backgroundImage, "none");
		if (border) {
			componentExpect(`${label} border radius`, style.borderRadius, approved("radius"));
			for (const side of ["top", "right", "bottom", "left"]) {
				componentExpect(`${label} ${side} border color`, style.getPropertyValue(`border-${side}-color`), approved(border));
				componentExpect(`${label} ${side} border width`, style.getPropertyValue(`border-${side}-width`), "1px");
				componentExpect(`${label} ${side} border style`, style.getPropertyValue(`border-${side}-style`), "solid");
			}
		}
		componentExpect(`${label} shadow`, style.boxShadow, shadow);
		componentExpect(`${label} lift`, style.transform, isHover ? approved("hover-lift") : "none");
		if (raised || spec.startsWith("alert-")) componentExpect(`${label} padding`, style.padding, approved("space"));
		if (spec.startsWith("disabled-")) componentExpect(`${label} native disabled state`, el.matches(":disabled"), true);
		if (spec === "dialog") {
			componentExpect(`${label} opacity`, style.opacity, "1");
			componentExpect(`${label} backdrop`, getComputedStyle(el, "::backdrop").backgroundColor, approved("scrim"));
		}
		const accentSurface = fill === "accent-soft" ? `accent-soft@${bg}` : fill;
		const outerBackground = isHover ? `${bg}+hover-shadow` : bg;
		function stroke(kind, foreground, width, offset, inner) {
			const expected = approved(foreground).match(/\d+/g).map(Number);
			result.strokes.push({ id, kind, rect: box, expected, width, offset, foreground,
				outer: outerBackground, inner, outerOnly: !inner, mappedPosition });
		}
		if (classes.includes("border")) stroke("border", border, 1, 0, outerOnly ? null : accentSurface);
		if (classes.includes("focus")) {
			componentExpect(`${label} focus style`, style.outlineStyle, "solid");
			componentExpect(`${label} focus width`, style.outlineWidth, "3px");
			componentExpect(`${label} focus offset`, style.outlineOffset, "2px");
			componentExpect(`${label} focus color`, style.outlineColor, approved("focus"));
			stroke("focus", "focus", 3, 5, outerBackground);
		}
		if (spec === "graphic") {
			const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(style.backgroundColor);
			result.graphics.push({ id, rect: box, ink: rgb?.slice(1).map(Number), foreground: fill, background: bg, mappedPosition });
		}
		if (!ink) continue;
		const textStyle = spec === "placeholder" ? getComputedStyle(el, "::placeholder") : style;
		componentExpect(`${label} text color`, textStyle.color, approved(ink));
		const runs = el.matches("[data-text]") ? [el] : [...el.querySelectorAll("[data-text]")]
			.filter(run => run.closest("[data-spec]") === el.closest("[data-spec]"));
		if (!runs.length) missing("text", "required [data-text] run is missing");
		const textRuns = runs.map(run => ({ run, foreground: ink, background: accentSurface || bg }));
		if (spec === "section") {
			const details = getComputedStyle(el.parentElement);
			componentExpect(`${label} section background`, details.backgroundColor, normalize("background-color", "transparent"));
			componentExpect(`${label} section background image`, details.backgroundImage, "none");
		}
		if (spec === "section" && state === "open") {
			const contents = el.parentElement.querySelector(".fixture-section-content");
			const pseudo = getComputedStyle(el.parentElement, "::details-content");
			const transparent = normalize("background-color", "transparent");
			componentExpect(`${label} details content background`, pseudo.backgroundColor, transparent);
			componentExpect(`${label} details content background image`, pseudo.backgroundImage, "none");
			if (contents) {
				componentExpect(`${label} section content background`, getComputedStyle(contents).backgroundColor, transparent);
				componentExpect(`${label} section content background image`, getComputedStyle(contents).backgroundImage, "none");
			}
			if (!contents?.matches("[data-text]")) missing("text", "required [data-text] run in section content is missing");
			else textRuns.push({ run: contents, foreground: "text", background: bg });
		}
		for (const { run, foreground, background } of textRuns) {
			const runBox = visibleBox(run);
			if (!runBox) {
				missing("text", "required [data-text] run is invisible or has an empty box");
				continue;
			}
			const native = run.matches("input, select, textarea");
			const css = native ? textStyle : getComputedStyle(run);
			componentExpect(`${label} [data-text] color`, css.color, approved(foreground));
			let boxes;
			if (native) {
				const fieldStyle = getComputedStyle(run);
				const inset = side => parseFloat(fieldStyle[`padding${side}`]) + parseFloat(fieldStyle[`border${side}Width`]);
				boxes = [{
					left: runBox.left + inset("Left"),
					right: runBox.right - inset("Right") - (run.matches("select") ? 16 : 0),
					top: runBox.top + inset("Top"),
					bottom: runBox.bottom - inset("Bottom"),
				}];
			} else {
				const range = document.createRange();
				range.selectNodeContents(run);
				boxes = [...range.getClientRects()].map(rect);
			}
			const nonempty = boxes.filter(box => box.right > box.left && box.bottom > box.top);
			if (!nonempty.length) missing("text", "required [data-text] run has no measurable text box");
			for (const rect of nonempty) result.text.push({ id, rect, foreground, background, mappedPosition });
		}
	}
	probe.remove();
	return result;
}
