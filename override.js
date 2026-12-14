/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const browser = chrome;
const getElement = id => document.getElementById(id);
const message = (key, substitutions) => browser.i18n.getMessage(key, substitutions);

const LIMIT_PERIOD = {
	3600: "confirmPeriodHour",
	86400: "confirmPeriodDay",
	604800: "confirmPeriodWeek",
};

let gOptions;
let gStorageArea;
let gPresetMins;
// Set only after a successful access check, or when no access control applies.
// The confirmation and activation never rely on the visibility of #form alone.
let gAccessConfirmed = false;
let gFinished = false;

function currentTime() {
	return Math.floor(Date.now() / 1000) + gOptions.clockOffset * 60;
}

function formatEndTime(endTime, now, showSeconds = false) {
	const end = new Date(endTime * 1000);
	const format = { hour: "numeric", minute: "2-digit" };
	if (showSeconds) format.second = "2-digit";
	if (gOptions.clockTimeFormat > 0) format.hour12 = gOptions.clockTimeFormat == 1;
	const locale = document.documentElement.lang;
	const time = end.toLocaleTimeString(locale, format);
	if (end.toDateString() === new Date(now * 1000).toDateString()) return time;
	const date = end.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
	return `${time} (${date})`;
}

function overrideEndTime(now) {
	const minutes = gPresetMins || getElement("mins").value;
	if (!gPresetMins && !checkPosIntFormat(minutes)) return null;
	const endTime = now + minutes * 60;
	return minutes > 0 && Number.isFinite(new Date(endTime * 1000).getTime()) ? endTime : null;
}

function overridesLeft(now) {
	const { orln, orlp, orlps, orlc } = gOptions;
	if (!orln || !orlp) return null;
	const used = orlps == getTimePeriodStart(now, orlp) ? orlc : 0;
	return Math.max(0, orln - used);
}

function limitPeriod() {
	return message(Object.hasOwn(LIMIT_PERIOD, gOptions.orlp) ? LIMIT_PERIOD[gOptions.orlp] : "confirmPeriodOther");
}

// Catalogs have separate zero, one and many sentences so that each language
// can phrase the count naturally.
function remainingMessage(count) {
	if (count === 0) return message("confirmRemainingNone", limitPeriod());
	if (count === 1) return message("confirmRemainingOne", limitPeriod());
	return message("confirmRemainingMany", [String(count), limitPeriod()]);
}

function limitReachedMessage() {
	const limit = Number(gOptions.orln);
	if (limit === 1) return message("confirmLimitReachedOne", limitPeriod());
	return message("confirmLimitReachedMany", [String(limit), limitPeriod()]);
}

function updateText(id, text) {
	const element = getElement(id);
	if (element.textContent !== text) element.textContent = text;
}

function updateSetList(id, lines) {
	const list = getElement(id);
	if (list.children.length !== lines.length || lines.some((line, i) => line !== list.children[i].textContent)) {
		list.replaceChildren(...lines.map(line => {
			const item = document.createElement("li");
			item.textContent = line;
			return item;
		}));
	}
}

function renderSummary() {
	if (!gOptions || !gAccessConfirmed || gFinished || getElement("form").hidden) return;
	const now = currentTime();
	const endTime = overrideEndTime(now);
	getElement("endLine").hidden = endTime === null;
	updateText("endTime", endTime === null ? "" : formatEndTime(endTime, now));

	const affected = [];
	const locked = [];
	let allowed = false;
	for (let set = 1; set <= +gOptions.numSets; set++) {
		if (!gOptions[`allowOverride${set}`]) continue;
		allowed = true;
		if (gOptions[`disable${set}`]) continue;
		const name = gOptions[`setName${set}`] || message("confirmNumberedSet", String(set));
		const lockdownEnd = gOptions[`timedata${set}`]?.[4];
		if (lockdownEnd > now && !gOptions[`allowOverLock${set}`]) {
			// Within the current minute, the minutes alone would read as already past.
			const showSeconds = Math.floor(lockdownEnd / 60) === Math.floor(now / 60);
			locked.push(message("confirmOverrideLocked", [name, formatEndTime(lockdownEnd, now, showSeconds)]));
		} else {
			affected.push(name);
		}
	}
	getElement("noOverrideSets").hidden = allowed;
	getElement("noAvailableSets").hidden = affected.length > 0 || !allowed;
	getElement("affectedSets").hidden = affected.length === 0;
	getElement("exceptions").hidden = locked.length === 0;
	updateSetList("affectedSets", affected);
	updateSetList("lockedSets", locked);

	const left = overridesLeft(now);
	if (left === 0) {
		showLimitReached();
		return;
	}
	getElement("limitRemaining").hidden = left === null;
	if (left !== null) updateText("limitRemaining", remainingMessage(left - 1));
}

function grantAccess() {
	gAccessConfirmed = true;
	showConfirmation();
}

function showConfirmation() {
	if (!gOptions || !gAccessConfirmed || gFinished) return;
	getElement("accessForm").hidden = true;
	getElement("durationField").hidden = Boolean(gPresetMins);
	getElement("presetLine").hidden = !gPresetMins;
	if (gPresetMins) updateText("presetMinutes", gPresetMins);
	getElement("form").hidden = false;
	renderSummary();
	if (!gFinished) getElement(gPresetMins ? "activate" : "mins").focus();
}

function showResult(heading, detail) {
	gFinished = true;
	updateText("resultHeading", message(heading));
	updateText("resultMessage", detail);
	getElement("result").showModal();
	getElement("form").hidden = true;
	getElement("accessForm").hidden = true;
}

function showLimitReached() {
	showResult("confirmLimitHeading", limitReachedMessage());
}

function accessCodeLines(code, maxLength) {
	const lines = [];
	for (let offset = 0; offset < code.length;) {
		const chunk = code.substring(offset, offset + maxLength);
		const space = chunk.lastIndexOf(" ");
		lines.push(space < 0 ? chunk : chunk.substring(0, space));
		offset += space < 0 ? maxLength : space + 1;
	}
	return lines;
}

function showCodeImage(code) {
	const container = getElement("promptAccessCodeImage");
	const canvas = getElement("promptAccessCodeCanvas");
	const ctx = canvas.getContext("2d");
	container.hidden = false;

	function draw() {
		const font = "14px monospace";
		ctx.font = font;
		const charWidth = ctx.measureText("M").width;
		const charsPerLine = Math.max(1, Math.min(64, Math.floor((container.clientWidth - 8) / charWidth)));
		const lines = accessCodeLines(code, charsPerLine);
		const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width)) + 8);
		const height = lines.length * 20 + 4;
		canvas.width = width * devicePixelRatio;
		canvas.height = height * devicePixelRatio;
		canvas.style.width = `${width}px`;
		canvas.style.height = `${height}px`;
		ctx.scale(devicePixelRatio, devicePixelRatio);
		ctx.font = font;
		ctx.fillStyle = getComputedStyle(canvas).color;
		lines.forEach((line, index) => ctx.fillText(line, 4, 17 + 20 * index));
	}

	const observer = new ResizeObserver(draw);
	observer.observe(container, { box: "border-box" });
	const scheme = matchMedia("(prefers-color-scheme: dark)");
	scheme.addEventListener("change", draw);
	return () => {
		observer.disconnect();
		scheme.removeEventListener("change", draw);
	};
}

function showAccessPrompt(value, isCode, hidePassword) {
	const form = getElement("accessForm");
	const key = isCode ? "confirmCodeIncorrect" : "passwordIncorrect";
	const hash = hashCode32(value);
	let input;
	let stopDrawing;

	form.hidden = false;
	if (isCode) {
		getElement("codeField").hidden = false;
		input = getElement("promptAccessCodeInput");
		const lines = accessCodeLines(value, 64);
		if (lines.length > 1) {
			const multiline = document.createElement("textarea");
			for (const { name, value } of input.attributes) {
				if (name !== "type") multiline.setAttribute(name, value);
			}
			multiline.rows = lines.length;
			input.replaceWith(multiline);
			input = multiline;
			input.addEventListener("keydown", event => {
				if (event.key === "Enter" && !event.isComposing) {
					event.preventDefault();
					form.requestSubmit();
				}
			});
		}
		if (gOptions.accessCodeImage) {
			stopDrawing = showCodeImage(value);
		} else {
			const text = getElement("promptAccessCodeText");
			text.textContent = lines.join("\n");
			text.hidden = false;
		}
	} else {
		getElement("passwordField").hidden = false;
		input = getElement("promptPasswordInput");
		input.type = hidePassword ? "password" : "text";
	}
	if (isCode || gOptions.prevPastePassword) {
		input.addEventListener("paste", event => event.preventDefault());
	}

	input.addEventListener("input", () => {
		input.removeAttribute("aria-invalid");
		updateText("accessError", "");
	});
	form.addEventListener("submit", event => {
		event.preventDefault();
		if (gFinished || gAccessConfirmed || form.hidden) return;
		if (hashCode32(input.value) === hash) {
			input.value = "";
			stopDrawing?.();
			grantAccess();
		} else {
			input.value = "";
			input.setAttribute("aria-invalid", "true");
			updateText("accessError", message(key));
			input.focus();
		}
	});
	input.focus();
}

function confirmAccess() {
	const { ora, orp, orcode, password, hpp } = gOptions;
	if (ora == 1 && password) {
		showAccessPrompt(password, false, hpp);
	} else if (ora == 9 && orp) {
		showAccessPrompt(orp, false, true);
	} else if (ora == 8 && orcode) {
		showAccessPrompt(orcode, true);
	} else if (ora >= 2 && ora <= 4) {
		let code = createAccessCode(32);
		if (ora > 2) code += createAccessCode(32);
		if (ora > 3) code += createAccessCode(64);
		showAccessPrompt(code, true);
	} else {
		grantAccess();
	}
}

async function initializePage() {
	try {
		const { sync } = await browser.storage.local.get("sync");
		gStorageArea = sync ? "sync" : "local";
		gOptions = await browser.storage[gStorageArea].get();
		cleanOptions(gOptions);
		applyTheme(gOptions.theme);
		gPresetMins = gOptions.orm;
		const now = currentTime();
		if (gPresetMins && overrideEndTime(now) === null) gPresetMins = "";
		if (overridesLeft(now) === 0) showLimitReached();
		else confirmAccess();
	} catch {
		updateText("retrieveError", message("confirmRetrieveError"));
		getElement("closeOnError").hidden = false;
	}
}

function activateOverride(event) {
	event.preventDefault();
	if (!gOptions || !gAccessConfirmed || gFinished || getElement("form").hidden) return;
	const now = currentTime();
	const endTime = overrideEndTime(now);
	if (endTime === null) {
		const mins = getElement("mins");
		mins.value = "";
		getElement("endLine").hidden = true;
		mins.setAttribute("aria-invalid", "true");
		updateText("durationError", message("confirmInvalidDuration"));
		mins.focus();
		return;
	}
	if (overridesLeft(now) === 0) {
		showLimitReached();
		return;
	}

	browser.runtime.sendMessage({ type: "override", endTime });
	if (gOptions.orc) {
		showResult("confirmOverrideActivated", message("confirmOverrideActivatedUntil", formatEndTime(endTime, now)));
	} else {
		closePage();
	}
}

function closePage() {
	gFinished = true;
	browser.runtime.sendMessage({ type: "close" });
}

getElement("form").addEventListener("submit", activateOverride);
// Focus moves to Activate when a preset duration follows the access step.
// A held Enter key must not repeat into an activation.
getElement("activate").addEventListener("keydown", event => {
	if (event.repeat) event.preventDefault();
});
getElement("mins").addEventListener("input", event => {
	event.target.removeAttribute("aria-invalid");
	updateText("durationError", "");
	renderSummary();
});
getElement("result").addEventListener("close", closePage);
for (const button of document.querySelectorAll("[data-close]")) {
	button.addEventListener("click", closePage);
}
browser.storage.onChanged.addListener((changes, area) => {
	if (area !== gStorageArea || !gOptions || gFinished) return;
	let relevant = false;
	for (const [key, change] of Object.entries(changes)) {
		if (/^(allowOverride\d+|allowOverLock\d+|disable\d+|setName\d+|timedata\d+|numSets|orln|orlp|orlps|orlc)$/.test(key)) {
			gOptions[key] = change.newValue;
			relevant = true;
		}
	}
	if (!relevant) return;
	cleanOptions(gOptions);
	renderSummary();
});
window.setInterval(renderSummary, 1000);
initializePage();
