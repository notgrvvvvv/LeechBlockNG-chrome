/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the unpacked extension document, after entry and hover motion settles.
export function blockPaintGeometry() {
	const root = document.querySelector(".block-card");
	const text = [];
	const strokes = [];
	const rectOf = ({ left, top, right, bottom }) => ({ left, top, right, bottom });
	const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (!node.textContent.trim() || !node.parentElement.checkVisibility({ visibilityProperty: true })) continue;
		const range = document.createRange();
		range.setStart(node, node.textContent.length - node.textContent.trimStart().length);
		range.setEnd(node, node.textContent.trimEnd().length);
		const id = node.parentElement.closest("[id]")?.id || node.parentElement.localName;
		for (const box of range.getClientRects()) {
			if (box.width && box.height) text.push({ id, rect: rectOf(box) });
		}
	}
	const input = root.querySelector("#lbPasswordInput");
	if (input?.value) {
		const { left, top, right, bottom } = input.getBoundingClientRect();
		// Native password masking is rendered inside the input's content box.
		text.push({ id: input.id, rect: { left: left + 2, top: top + 2, right: right - 2, bottom: bottom - 2 } });
	}
	for (const element of root.querySelectorAll(".lb-button, .lb-field, .lb-alert, :focus-visible")) {
		if (!element.checkVisibility({ visibilityProperty: true })) continue;
		const rect = rectOf(element.getBoundingClientRect());
		const id = element.id || element.className;
		const style = getComputedStyle(element);
		if (element.matches(".lb-button, .lb-field, .lb-alert") && !element.disabled) {
			strokes.push({
				id, rect, width: parseFloat(style.borderTopWidth), offset: 0, expected: rgb(style.borderTopColor),
				outerOnly: element.matches(".lb-button--primary") && style.borderTopColor === style.backgroundColor,
			});
		}
		if (element.matches(":focus-visible")) {
			const width = parseFloat(style.outlineWidth);
			strokes.push({
				id: `${id}/focus`, rect, width, offset: parseFloat(style.outlineOffset) + width,
				expected: rgb(style.outlineColor), outline: true,
			});
		}
	}
	return { text, strokes };
}

export function blockMotionExceptions() {
	const violations = [];
	for (const element of document.querySelectorAll("*")) {
		for (const pseudo of [null, "::before", "::after", "::backdrop"]) {
			const style = getComputedStyle(element, pseudo);
			const times = [style.transitionDuration, style.transitionDelay, style.animationDuration, style.animationDelay];
			if (times.some(list => list.split(",").some(value => parseFloat(value) !== 0))
				|| style.animationName.split(",").some(name => name.trim() !== "none")) {
				violations.push(`${element.id || element.localName}${pseudo ?? ""}`);
			}
		}
	}
	return violations;
}
