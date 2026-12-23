/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Normalize a theme option value to "light", "dark", or "" (Automatic)
//
function normalizeTheme(value) {
	return (value === "light" || value === "dark") ? value : "";
}

// Apply a theme to the current document and return the normalized value
//
function applyTheme(value) {
	let theme = normalizeTheme(value);

	let link = document.getElementById("themeLink");
	if (link) {
		link.href = "/themes/" + (theme ? `${theme}.css` : "default.css");
	}

	let root = document.documentElement;
	if (root) {
		if (theme) {
			root.setAttribute("data-theme", theme);
		} else {
			root.removeAttribute("data-theme");
		}
	}

	return theme;
}
