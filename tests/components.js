/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const params = new URLSearchParams(location.search);
applyTheme(params.get("theme"));

if (params.get("layers") === "glow-over-grain") {
	document.body.style.backgroundImage = "var(--glow), var(--grain)";
	document.body.style.backgroundSize = "100% min(520px, 70vh), auto";
	document.body.style.backgroundRepeat = "no-repeat, repeat";
}

for (const context of ["page", "surface-raised"]) {
	const target = document.querySelector(`[data-context="${context}"]`);
	target.append(document.querySelector("#controls").content.cloneNode(true));
	target.querySelector('[data-spec="open-dialog"]').addEventListener("click", () => {
		target.querySelector("dialog").showModal();
	});
}

for (const [kind, label, message] of [
	["info", "Informazione", "La regola è pronta per la revisione."],
	["success", "Salvato", "Le modifiche sono state salvate."],
	["warning", "Attenzione", "La regola entrerà in vigore domani."],
	["danger", "Errore", "Le modifiche non sono state salvate."],
]) {
	for (const [id, component, messageText] of [
		["alerts", "alert", message], ["labels", "status", label],
	]) {
		const element = document.createElement(component === "alert" ? "div" : "span");
		element.className = `lb-${component} lb-${component}--${kind}`;
		element.dataset.spec = `${component}-${kind}`;
		const run = document.createElement("span");
		run.dataset.text = "";
		run.textContent = messageText;
		element.append(run);
		document.getElementById(id).append(element);
	}
}

// Keep a real specimen at the peak of the glow for each page-background capture.
const controls = document.querySelector('[data-context="page"]');
const specimen = [...controls.children].find(element =>
	element !== controls.querySelector("dialog") && element.dataset.spec === (params.get("spotlight") || "secondary"));
if (specimen) {
	document.querySelector("#spotlight").append(specimen);
}
