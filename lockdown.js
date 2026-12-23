/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

const browser = chrome;
const getElement = id => document.getElementById(id);
const message = (key, substitutions) => browser.i18n.getMessage(key, substitutions);

let gStorage;
let gOptions;
let gSets = [];
let gRefresh = 0;
let gClosing = false;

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

function lockdownDuration() {
	return getElement("hours").value * 3600 + getElement("mins").value * 60;
}

function validEndTime(now, duration) {
	return duration > 0 && Number.isFinite(new Date((now + duration) * 1000).getTime());
}

function makeSet(options, set) {
	const checkbox = document.createElement("input");
	checkbox.type = "checkbox";
	checkbox.id = `blockSet${set}`;
	checkbox.checked = options[`lockdown${set}`];
	const name = options[`setName${set}`] || message("confirmNumberedSet", String(set));
	const label = document.createElement("label");
	label.className = "confirm-choice";
	label.append(checkbox, name);
	return { set, name, checkbox, label };
}

function renderSummary() {
	if (!gOptions || gClosing) return;
	const now = currentTime();
	const duration = lockdownDuration();
	const endTime = now + duration;
	const valid = validEndTime(now, duration);
	const time = valid ? formatEndTime(endTime, now) : "";
	getElement("endLine").hidden = !valid;
	if (getElement("endTime").textContent !== time) getElement("endTime").textContent = time;

	const lines = gSets.filter(({ checkbox }) => checkbox.checked).map(({ set, name }) => {
		const existing = gOptions[`timedata${set}`]?.[4];
		if (existing > now && (!valid || existing > endTime)) {
			return message("confirmLockdownRetained", [name, formatEndTime(existing, now, true)]);
		}
		return name;
	});
	const list = getElement("selectedSets");
	if (list.children.length !== lines.length || lines.some((line, i) => line !== list.children[i].textContent)) {
		list.replaceChildren(...lines.map(line => {
			const item = document.createElement("li");
			item.textContent = line;
			return item;
		}));
	}
	list.hidden = lines.length === 0;
	getElement("noneSelected").hidden = lines.length > 0;

	if (valid && getElement("durationError").textContent) setDurationError("");
	if (lines.length > 0 && getElement("setsError").textContent) getElement("setsError").textContent = "";
}

function setDurationError(text) {
	getElement("durationError").textContent = text;
	for (const id of ["hours", "mins"]) {
		if (text) getElement(id).setAttribute("aria-invalid", "true");
		else getElement(id).removeAttribute("aria-invalid");
	}
}

async function refreshPage() {
	if (gClosing) return;
	const refresh = ++gRefresh;
	try {
		const { sync } = await browser.storage.local.get("sync");
		const storage = sync ? browser.storage.sync : browser.storage.local;
		const options = await storage.get();
		if (refresh !== gRefresh || gClosing) return;
		cleanOptions(options);
		applyTheme(options.theme);
		gStorage = storage;
		gOptions = options;

		const focusedSet = document.activeElement?.id ?? "";
		gSets = Array.from({ length: +options.numSets }, (_, index) => makeSet(options, index + 1));
		getElement("blockSets").replaceChildren(...gSets.map(({ label }) => label));
		getElement("hours").value = options.lockdownHours > 0 ? options.lockdownHours : "";
		getElement("mins").value = options.lockdownMins > 0 ? options.lockdownMins : "";
		setDurationError("");
		getElement("setsError").textContent = "";
		getElement("retrieveError").textContent = "";
		getElement("closeOnError").hidden = true;
		getElement("form").hidden = false;
		if (focusedSet.startsWith("blockSet")) getElement(focusedSet)?.focus();
		renderSummary();
	} catch {
		if (refresh !== gRefresh || gClosing) return;
		getElement("form").hidden = true;
		getElement("retrieveError").textContent = message("confirmRetrieveError");
		getElement("closeOnError").hidden = false;
	}
}

async function activateLockdown(event) {
	event.preventDefault();
	if (!gOptions || gClosing) return;
	const duration = lockdownDuration();
	const now = currentTime();
	if (!validEndTime(now, duration)) {
		setDurationError(message("confirmInvalidDuration"));
		getElement("hours").focus();
		return;
	}

	const selected = gSets.filter(({ checkbox }) => checkbox.checked);
	if (selected.length === 0) {
		getElement("setsError").textContent = message("confirmSelectSets");
		gSets[0]?.checkbox.focus();
		return;
	}

	gClosing = true;
	const endTime = now + duration;
	for (const { set } of selected) {
		browser.runtime.sendMessage({ type: "lockdown", endTime, set });
	}
	const options = {
		lockdownHours: getElement("hours").value,
		lockdownMins: getElement("mins").value,
	};
	for (const { set, checkbox } of gSets) {
		options[`lockdown${set}`] = checkbox.checked;
	}
	try {
		await gStorage.set(options);
	} catch (error) {
		console.warn("[LBNG] Cannot save lockdown selections:", error);
	}
	closePage();
}

function closePage() {
	gClosing = true;
	browser.runtime.sendMessage({ type: "close" });
}

getElement("form").addEventListener("input", renderSummary);
getElement("form").addEventListener("submit", activateLockdown);
for (const button of document.querySelectorAll("[data-close]")) {
	button.addEventListener("click", closePage);
}
window.addEventListener("focus", refreshPage);
browser.storage.onChanged.addListener((changes, area) => {
	if (!gOptions || gClosing || browser.storage[area] !== gStorage) return;
	for (const { set } of gSets) {
		const key = `timedata${set}`;
		if (changes[key]) gOptions[key] = changes[key].newValue;
	}
	renderSummary();
});
window.setInterval(renderSummary, 1000);
refreshPage();
