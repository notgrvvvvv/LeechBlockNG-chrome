/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const browser = chrome;

var gBlockedURL;
var gBlockedSet;
var gHashCode;
var gCountdown;
var gClosing = false;

// Create 32-bit integer hash code from string
//
function hashCode32(str) {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
	}
	return hash;
}

// Processes info for blocking page
//
function processBlockInfo(info) {
	if (!info) return;

	gBlockedURL = info.blockedURL;
	gBlockedSet = info.blockedSet;
	gHashCode = info.password ? hashCode32(info.password) : 0;

	// Set theme (extension pages only; external custom pages have no theme.js)
	if (location.protocol === "chrome-extension:") {
		applyTheme(info.theme);
	}

	// Set custom style
	let customStyle = document.getElementById("customStyle");
	if (customStyle) {
		customStyle.innerText = info.customStyle;
	}

	let blockedURL = document.getElementById("lbBlockedURL");
	if (info.blockedURL && blockedURL) {
		if (info.blockedURL.length > 60) {
			blockedURL.innerText = info.blockedURL.substring(0, 57) + "...";
		} else {
			blockedURL.innerText = info.blockedURL;
		}
	}

	let blockedURLLink = document.getElementById("lbBlockedURLLink");
	if (info.blockedURL && blockedURLLink && !info.disableLink) {
		blockedURLLink.setAttribute("href", info.blockedURL);
	}

	let blockedSet = document.getElementById("lbBlockedSet");
	if (info.blockedSet && blockedSet) {
		if (info.blockedSetName) {
			blockedSet.innerText = info.blockedSetName;
		} else {
			blockedSet.innerText += " " + info.blockedSet;
		}
		document.title += " (" + blockedSet.innerText + ")";
	}

	let keywordMatched = document.getElementById("lbKeywordMatched");
	let keywordMatch = document.getElementById("lbKeywordMatch");
	if (keywordMatched && keywordMatch) {
		if (info.keywordMatch) {
			keywordMatch.innerText = info.keywordMatch;
			keywordMatched.style.display = "";
		} else {
			keywordMatched.style.display = "none";
		}
	}

	let passwordInput = document.getElementById("lbPasswordInput");
	let passwordSubmit = document.getElementById("lbPasswordSubmit");
	if (passwordInput && passwordSubmit) {
		let passwordForm = document.getElementById("lbPasswordForm");
		let passwordError = document.getElementById("lbPasswordError");
		if (passwordForm && passwordError) {
			passwordForm.onsubmit = event => {
				event.preventDefault();
				onSubmitPassword();
			};
		} else {
			// External custom pages may only provide the input and button.
			passwordSubmit.onclick = onSubmitPassword;
		}
		if (passwordError) {
			passwordSubmit.disabled = false;
			passwordInput.oninput = () => {
				passwordInput.classList.remove("error");
				passwordInput.removeAttribute("aria-invalid");
				passwordInput.removeAttribute("aria-describedby");
				passwordError.hidden = true;
			};
		}
		passwordInput.focus();
	}

	let customMsgDiv = document.getElementById("lbCustomMsgDiv");
	let customMsg = document.getElementById("lbCustomMsg");
	if (customMsgDiv && customMsg) {
		if (info.customMsg) {
			customMsg.innerText = info.customMsg;
			customMsgDiv.style.display = "";
		} else {
			customMsgDiv.style.display = "none";
		}
	}

	let unblockTime = document.getElementById("lbUnblockTime");
	if (info.unblockTime && unblockTime) {
		unblockTime.innerText = info.unblockTime;
		let delayUnblock = document.getElementById("lbDelayUnblock");
		if (delayUnblock) delayUnblock.hidden = false;
	}

	let delaySecs = document.getElementById("lbDelaySeconds");
	if (info.delaySecs && delaySecs) {
		startCountdown(delaySecs, info.delaySecs, info.delayCancel);
		let restart = document.getElementById("lbDelayRestart");
		if (restart) {
			// Reload this page so the worker provides the current block settings.
			restart.onclick = () => location.reload();
		}
	}

	if (info.reloadSecs) {
		// Reload blocked page after specified time
		window.setTimeout(reloadBlockedPage, info.reloadSecs * 1000);
	}
}

// Start the countdown for this page load
//
function startCountdown(display, delaySecs, delayCancel) {
	// The close command may be used before the block info arrives
	if (gClosing) return;
	display.innerText = delaySecs;
	let countdown = { delaySecs, delayCancel };
	countdown.interval = window.setInterval(onCountdownTimer, 1000, countdown);
	gCountdown = countdown;
}

// Handle countdown on delaying page
//
function onCountdownTimer(countdown) {
	// Cancel countdown if document not focused
	if (countdown.delayCancel && !document.hasFocus()) {
		// Clear countdown timer
		window.clearInterval(countdown.interval);

		let countdownText = document.getElementById("lbCountdownText");
		let interruption = document.getElementById("lbDelayInterruption");
		if (countdownText && interruption) {
			countdownText.hidden = true;
			interruption.hidden = false;
		} else if (countdownText) {
			// Preserve the cancelled state on external custom pages.
			countdownText.style.textDecoration = "line-through";
		}

		return;
	}

	countdown.delaySecs--;

	// Update countdown seconds on page
	let delaySecs = document.getElementById("lbDelaySeconds");
	if (delaySecs) {
		delaySecs.innerText = countdown.delaySecs;
	}

	if (countdown.delaySecs == 0) {
		// Clear countdown timer
		window.clearInterval(countdown.interval);

		// Notify extension that delay countdown has completed
		let message = {
			type: "delayed",
			blockedURL: gBlockedURL,
			blockedSet: gBlockedSet
		};
		browser.runtime.sendMessage(message);
	}
}

// Handle submit button on password page
//
function onSubmitPassword() {
	let passwordInput = document.getElementById("lbPasswordInput");
	if (!passwordInput) return;

	if (hashCode32(passwordInput.value) == gHashCode) {
		// Notify extension that password was successfully entered
		let message = {
			type: "password",
			blockedURL: gBlockedURL,
			blockedSet: gBlockedSet
		};
		browser.runtime.sendMessage(message);
	} else {
		// Keep the error visible until the user edits the field.
		passwordInput.value = "";
		passwordInput.classList.add("error");
		let passwordError = document.getElementById("lbPasswordError");
		if (passwordError) {
			passwordInput.setAttribute("aria-invalid", "true");
			passwordInput.setAttribute("aria-describedby", passwordError.id);
			passwordError.hidden = false;
			passwordInput.focus();
		} else {
			window.setTimeout(() => { passwordInput.classList.remove("error"); }, 400);
		}
	}
}

// Attempt to reload blocked page
//
function reloadBlockedPage() {
	// No automatic retry once the user chose to close the tab
	if (gBlockedURL && !gClosing) {
		document.location.href = gBlockedURL;
	}
}

// Handle close button on delaying page: give up waiting.
// Stop the countdown and the automatic retry so neither can run while the tab
// closes; the worker
// only removes the tab for "close", granting no access and changing no counters.
//
function onCloseTab() {
	gClosing = true;
	if (gCountdown) {
		window.clearInterval(gCountdown.interval);
	}
	browser.runtime.sendMessage({ type: "close" });
}

// Only the internal delay page offers the command; external custom pages
// (lb-custom) keep their own controls even with an element of the same ID.
let closeTab = document.getElementById("lbDelayClose");
if (closeTab && location.protocol === "chrome-extension:") {
	closeTab.onclick = onCloseTab;
}

// Request block info from extension
browser.runtime.sendMessage({ type: "blocked" }).then(processBlockInfo);
