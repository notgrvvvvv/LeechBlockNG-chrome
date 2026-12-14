/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

// Serialized for playwright-cli run-code. All options and credentials are fixtures.
export async function exerciseConfirmation(page, config, visuals, readPixels) {
	const { base, lang, scale, catalog, site, selfTest } = config;
	const context = page.context();
	context.setDefaultTimeout(5000);
	const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 15000 });
	const origin = worker.url().replace(/\/[^/]+$/, "");
	const stamp = Date.UTC(2026, 2, 16, 14, 11);
	const seconds = stamp / 1000;
	const offset = 120 * 60;
	const now = seconds + offset;
	const longer = now + 8000;
	const password = "fixture-password-9";
	const results = [];
	const payloads = {};
	const errors = [];
	const violations = [];
	const requests = [];
	const msg = (key, ...args) => catalog[key].message.replace(/\$(\d+)/g, (_, index) => args[index - 1]);
	const time = (end, hour12 = false, second = undefined) =>
		new Intl.DateTimeFormat(lang, { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12, second }).format(end * 1000);
	const equal = (actual, expected, label) => {
		if (JSON.stringify(actual) !== JSON.stringify(expected)) {
			throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
		}
	};
	const check = (condition, label) => { if (!condition) throw new Error(label); };
	const report = (name, passed, detail = "") => results.push({ name, passed, detail });
	async function scenario(name, run, defect) {
		try {
			await run();
			report(name, !defect, defect ? "The injected defect escaped detection" : "");
		} catch (error) {
			report(name, Boolean(defect?.test(error.message)), error.message);
		} finally {
			for (const tab of context.pages()) if (tab !== page) await tab.close();
		}
	}

	if (!base) {
		const isConfirmation = url => /^\/(?:lockdown|override)\.html$/.test(new URL(url, origin).pathname);
		context.on("weberror", error => {
			if (isConfirmation(error.page()?.url())) errors.push(error.error().message);
		});
		context.on("console", event => {
			if (event.type() === "error" && isConfirmation(event.page()?.url())) errors.push(event.text());
		});
		context.on("request", request => {
			const url = request.url();
			if (!url.startsWith(`${origin}/`) && !url.startsWith(`${site}/`) && !/^(data|about|blob):/.test(url)) {
				requests.push(url);
			}
		});
		await context.exposeBinding("reportConfirmationCsp", (_, violation) => violations.push(violation));
		await context.addInitScript(() => {
			if (location.protocol !== "chrome-extension:") return;
			addEventListener("securitypolicyviolation", event => {
				window.reportConfirmationCsp({ directive: event.violatedDirective, blocked: event.blockedURI });
			});
		});
	}
	await worker.evaluate(stamp => {
		Date.now = () => stamp;
		self.confirmMessages = [];
		chrome.runtime.onMessage.addListener((message, sender) => {
			if (/\/(lockdown|override)\.html$/.test(sender.url ?? "")) self.confirmMessages.push(message);
		});
	}, stamp);

	async function seed(overrides = {}, sync = false) {
		const options = await worker.evaluate(async ({ overrides, now, sync }) => {
			const timedata = [now - 100, 0, 0, 0, 0, 0, 0, 0, 0];
			const options = {
				sync, numSets: "3", theme: "light", clockOffset: "120", clockTimeFormat: "2",
				setName1: "Research", setName2: "", setName3: "Reading",
				lockdownHours: "", lockdownMins: "", lockdown1: false, lockdown2: false, lockdown3: false,
				allowOverride1: false, allowOverride2: false, allowOverride3: false,
				allowOverLock1: true, allowOverLock2: true, allowOverLock3: true,
				disable1: false, disable2: false, disable3: false,
				oret: 0, orlc: 0, orln: "", orlp: "", orlps: 0, orc: false,
				orm: "", ora: "0", orp: "", orcode: "", password: "", hpp: false, prevPastePassword: false,
				accessCodeImage: false, autoExportSync: false,
				timedata1: timedata.slice(), timedata2: timedata.slice(), timedata3: timedata.slice(),
				sites1: "", sites2: "", sites3: "", times1: "", times2: "", times3: "",
				blockURL1: DEFAULT_BLOCK_URL, blockURL2: DEFAULT_BLOCK_URL, blockURL3: DEFAULT_BLOCK_URL,
				...overrides,
			};
			for (let set = 1; set <= 3; set++) {
				const regexps = getRegExpSites(options[`sites${set}`], false);
				for (const key of ["block", "allow", "refer", "keyword"]) options[`${key}RE${set}`] = regexps[key];
			}
			if (options.orlp && options.orlps === 0) options.orlps = getTimePeriodStart(now, options.orlp);
			gSaveSecsCount = 0;
			for (let set = 1; set <= gNumSets; set++) {
				if (gOptions[`timedata${set}`]) gSavedTimeData[set] = gOptions[`timedata${set}`].toString();
			}
			await chrome.storage.local.clear();
			if (sync) await chrome.storage.sync.set(options);
			await chrome.storage.local.set(sync ? { sync } : options);
			self.confirmMessages = [];
			gGotOptions = false;
			retrieveOptions(false);
			return options;
		}, { overrides, now, sync });
		await waitWorker(options => gGotOptions && Object.keys(options).every(key =>
			JSON.stringify(gOptions[key]) === JSON.stringify(options[key])), options);
	}

	async function waitWorker(predicate, arg) {
		const deadline = Date.now() + 5000;
		while (Date.now() < deadline) {
			const value = await worker.evaluate(predicate, arg);
			if (value) return value;
			await new Promise(resolve => setTimeout(resolve, 30));
		}
		throw new Error("Worker state did not reach the expected value");
	}

	function state() {
		return worker.evaluate(async () => ({
			oret: gOptions.oret, count: gOptions.orlc, timedata: [1, 2, 3].map(set => gOptions[`timedata${set}`][4]),
			minimum: gOptions.timedata2[8],
			messages: self.confirmMessages.slice(),
			saved: await gStorage.get(["lockdownHours", "lockdownMins", "lockdown1", "lockdown2", "lockdown3",
				"timedata1", "timedata2", "timedata3", "oret", "orlc"]),
		}));
	}

	async function open(name, options = {}) {
		const tab = await context.newPage();
		await tab.setViewportSize({ width: options.width ?? 1280, height: 900 });
		await tab.emulateMedia({ colorScheme: options.system ?? "light", reducedMotion: options.reduced ?? "no-preference" });
		await tab.clock.setFixedTime(stamp);
		if (options.init) await tab.addInitScript(options.init);
		await tab.goto(`${origin}/${name}.html`);
		if (options.selector !== false) await tab.locator(options.selector ?? "#form").waitFor();
		if (!base) {
			equal(await tab.locator("html").getAttribute("lang"), lang, "Document language");
			equal(await tab.title(), msg(name === "lockdown" ? "popupLockdown" : "popupOverride"), "Localized title");
		}
		return tab;
	}

	const td = (lockdownEnd = 0, minimumEnd = 0) => [now - 100, 0, 0, 0, lockdownEnd, 0, 0, 0, minimumEnd];
	const close = { type: "close" };
	const lockdown = (set, minutes) => ({ type: "lockdown", endTime: now + minutes * 60, set });
	const override = minutes => ({ type: "override", endTime: now + minutes * 60 });
	async function afterClose(tab, action = () => {}) {
		try {
			await action();
		} catch (error) {
			// A tab can close on keydown, before Playwright sends keyup.
			if (!tab.isClosed() || !error.message.includes("has been closed")) throw error;
		}
		if (!tab.isClosed()) await tab.waitForEvent("close");
		await waitWorker(() => self.confirmMessages.at(-1)?.type === "close");
		return state();
	}

	async function verifyLockdown(several, theme, mutant = false) {
		const name = several ? "lockdown-several" : "lockdown-one";
		await seed({ theme, timedata1: td(longer), lockdownMins: "10" }, !base && several && !mutant);
		const tab = await open("lockdown", mutant ? { init: () => {
			const send = chrome.runtime.sendMessage.bind(chrome.runtime);
			chrome.runtime.sendMessage = message => send(message.type === "lockdown"
				? { ...message, endTime: message.endTime + 60 } : message);
		} } : {});
		await tab.locator("#blockSet1").check();
		if (several) await tab.locator("#blockSet3").check();
		if (!base) {
			equal(await tab.locator("#selectedSets li").allTextContents(), [
				msg("confirmLockdownRetained", "Research", time(longer, false, "2-digit")),
				...(several ? ["Reading"] : []),
			], "Selected sets and actual later end");
			equal(await tab.locator("#endTime").textContent(), time(now + 600), "Lockdown preview time");
			equal(await tab.locator(".confirm-summary .confirm-note").textContent(), msg("confirmLockdownCancel"), "Options cancellation line");
		}
		const actual = await afterClose(tab, async () => {
			await tab.locator("#activate").click();
			// The legacy page closes after a jQuery fade driven by Date.now().
			if (base) await tab.clock.setFixedTime(stamp + 1000);
		});
		equal(actual.messages, [lockdown(1, 10), ...(several ? [lockdown(3, 10)] : []), close], "Lockdown payload");
		equal(actual.timedata, [longer, 0, several ? now + 600 : 0], "Worker lockdown ends");
		const stored = await waitWorker(async ({ several, ends }) => {
			const saved = await gStorage.get(["lockdownHours", "lockdownMins", "lockdown1", "lockdown2", "lockdown3", "timedata1", "timedata3"]);
			return saved.lockdown3 === several && saved.timedata3?.[4] === ends && saved;
		}, { several, ends: several ? now + 600 : 0 });
		equal([stored.lockdownHours, stored.lockdownMins, stored.lockdown1, stored.lockdown2, stored.lockdown3],
			["", "10", true, false, several], "Saved lockdown selections");
		equal([stored.timedata1[4], stored.timedata3[4]], [longer, several ? now + 600 : 0], "Saved lockdown ends");
		if (!mutant) payloads[name] = actual.messages;
	}

	async function verifyOverride({ preset = false, theme = "light", fault } = {}) {
		await seed({ theme, orm: preset ? "15" : "", allowOverride1: true, allowOverride3: true, clockTimeFormat: "1" });
		const init = fault === "early" ? () => {
			addEventListener("DOMContentLoaded", () => {
				chrome.runtime.sendMessage({ type: "override", endTime: Math.floor(Date.now() / 1000) + 8100 });
			});
		} : undefined;
		const tab = await open("override", { init, selector: base && preset ? false : "#form" });
		if (!base) {
			if (fault === "sets") await tab.locator("#affectedSets").evaluate(el => { el.style.display = "none"; });
			check(await tab.locator("#affectedSets").isVisible(), "Affected-set line is missing");
			equal(await tab.locator("#affectedSets li").allTextContents(), ["Research", "Reading"], "Affected sets");
			if (preset) {
				equal(await tab.locator("#presetMinutes").textContent(), "15", "Preset duration");
				check(!await tab.locator("#mins").isVisible(), "Preset minutes must be read-only");
				// Exceed the legacy 100 ms delay after the access dialog.
				await tab.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
			}
		}
		if (!preset) await tab.locator("#mins").fill("15");
		if (!base) {
			equal(await tab.locator("#endTime").textContent(), time(now + 900, true), "Override preview time");
			const before = await state();
			equal([before.oret, before.messages], [0, []], "Activation before confirmation");
		}
		const after = await afterClose(tab, () => !base || !preset ? tab.locator("#activate").click() : undefined);
		equal(after.messages, [override(15), close], "Override payload");
		equal([after.oret, after.count], [now + 900, 0], "Worker override without limit");
		if (!fault) payloads[preset ? "override-preset" : "override-entered"] = after.messages;
	}

	// Expected sentences chosen here by count, independently of override.js.
	const periodWords = period => msg({ 3600: "confirmPeriodHour", 86400: "confirmPeriodDay", 604800: "confirmPeriodWeek" }[period]);
	const remainingText = (count, period) => count === 0 ? msg("confirmRemainingNone", periodWords(period))
		: count === 1 ? msg("confirmRemainingOne", periodWords(period))
		: msg("confirmRemainingMany", count, periodWords(period));
	const limitText = (limit, period) => limit === 1 ? msg("confirmLimitReachedOne", periodWords(period))
		: msg("confirmLimitReachedMany", limit, periodWords(period));

	// One override is already used, so `limit - 2` remain after this one.
	async function verifyLimit(theme, period, limit, fault = false) {
		await seed({ theme, orln: String(limit), orlc: 1, orlp: period, orm: "15", orc: true });
		// The "form" fault restores the pre-fix count-agnostic sentence.
		const tab = await open("override", fault === "form" ? { init: () => {
			const get = chrome.i18n.getMessage.bind(chrome.i18n);
			chrome.i18n.getMessage = (key, substitutions) => /^confirmRemaining(?:None|One)$/.test(key)
				? get("confirmRemainingMany", [key.endsWith("None") ? "0" : "1", substitutions].flat())
				: get(key, substitutions);
		} } : {});
		if (fault === "count") await tab.locator("#limitRemaining").evaluate(el => { el.textContent = "9"; });
		equal(await tab.locator("#limitRemaining").textContent(), remainingText(limit - 2, period),
			"Remaining count and period");
		equal(await tab.locator("#noOverrideSets").textContent(), msg("confirmNoOverrideSets"), "No sets copy");
		check(await tab.locator("#noOverrideSets").isVisible(), "No sets message is visible");
		await tab.locator("#activate").press("Space");
		await tab.locator("#result[open]").waitFor();
		equal(await tab.locator("#resultHeading").textContent(), msg("confirmOverrideActivated"), "orc success message");
		const beforeClose = await waitWorker(async expected => {
			const saved = await gStorage.get(["oret", "orlc"]);
			return saved.oret === expected && saved.orlc === 2 && { saved, worker: [gOptions.oret, gOptions.orlc] };
		}, now + 900);
		equal(beforeClose.worker, [now + 900, 2], "Worker override with no sets increments the limit");
		equal((await state()).messages, [override(15)], "orc waits for acknowledgment");
		const after = await afterClose(tab, () => tab.keyboard.press("Escape"));
		equal(after.messages, [override(15), close], "orc acknowledgment closes tab");
	}

	async function verifyPassword(theme, mode, hidden, pasteBlocked, fault) {
		await seed({ theme, ora: mode, orm: "15", password, orp: password, hpp: hidden, prevPastePassword: pasteBlocked });
		// The "repeat" fault hides auto-repeat from the page, like a page without the guard.
		const tab = await open("override", { selector: "#accessForm", init: fault === "repeat" ? () => {
			Object.defineProperty(KeyboardEvent.prototype, "repeat", { get: () => false });
		} : undefined });
		const input = tab.locator("#promptPasswordInput");
		equal(await input.getAttribute("type"), hidden || mode === "9" ? "password" : "text", "Password visibility");
		equal(await input.evaluate(el => document.activeElement === el), true, "Password focus");
		equal(await input.evaluate(el => !el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }))),
			pasteBlocked, "Password paste handling");
		check(!await tab.locator("#form").isVisible(), "Confirmation must wait for access");
		if (fault === "hash") await tab.evaluate(password => {
			const hash = hashCode32(password);
			hashCode32 = () => hash;
		}, password);
		await input.fill("wrong-fixture");
		await input.press("Enter");
		check(await tab.locator("#accessForm").isVisible(), "Password check accepted a wrong password");
		equal(await tab.locator("#accessError").textContent(), msg("passwordIncorrect"), "Announced password error");
		equal(await input.inputValue(), "", "Wrong password cleared");
		equal(await input.getAttribute("aria-invalid"), "true", "Password error associated with its field");
		equal((await state()).messages, [], "Wrong password never activates override");
		await input.fill(password);
		// Hold Enter: the first keydown passes the access step and moves focus
		// to Activate; the auto-repeated keydowns then reach Activate.
		try {
			await input.focus();
			for (let press = 0; press < 4; press++) await tab.keyboard.down("Enter");
			await tab.keyboard.up("Enter");
		} catch (error) {
			if (!tab.isClosed() || !error.message.includes("has been closed")) throw error;
		}
		await new Promise(resolve => setTimeout(resolve, 300));
		equal((await state()).messages, [], "Held Enter must not activate the override");
		await tab.locator("#form").waitFor();
		check(await tab.locator("#activate").evaluate(el => el === document.activeElement), "Activate has focus after access");
		await tab.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
		equal(await tab.locator("#accessError").textContent(), "", "Password error cleared on edit");
		equal((await state()).messages, [], "Passing the access step still requires explicit activation");
		const after = await afterClose(tab, () => tab.locator("#activate").press("Enter"));
		equal(after.messages, [override(15), close], "Password-gated override payload");
	}

	async function verifyCode(theme, mode, image) {
		const fixedCode = "this is a fixture access code";
		const length = { 2: 32, 3: 64, 4: 128, 8: fixedCode.length }[Number(mode)];
		await seed({ theme, ora: mode, orcode: mode === "8" ? fixedCode : "", accessCodeImage: image });
		const tab = await open("override", { selector: "#accessForm", width: image ? 360 : 1280, init: () => {
			window.codeInk = [];
			const draw = CanvasRenderingContext2D.prototype.fillText;
			CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
				if (this.canvas.id === "promptAccessCodeCanvas") {
					if (y === 17) window.codeInk = [];
					window.codeInk.push(text);
				}
				draw.call(this, text, x, y);
			};
		} });
		const input = tab.locator("#promptAccessCodeInput");
		equal(await input.evaluate(el => el.tagName), mode === "4" || mode === "8" ? "TEXTAREA" : "INPUT", "Access code input type");
		check(await input.evaluate(el => !el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }))),
			"Access code paste was not blocked");
		let code;
		// Line breaks replace the spaces of a fixed code and split random codes.
		const separator = mode === "8" ? " " : "";
		if (image) {
			await tab.waitForFunction(({ length, separator }) => codeInk.join(separator).length === length, { length, separator });
			check(await tab.locator("#promptAccessCodeCanvas").isVisible(), "The access code canvas is visible");
			check(!await tab.locator("#promptAccessCodeText").isVisible(), "The access code is image-only");
			const painted = await tab.locator("#promptAccessCodeCanvas").evaluate(canvas =>
				canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value >= 200));
			check(painted, "No glyph pixels in the code canvas");
			check(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Code image overflows the narrow page");
			code = await tab.evaluate(separator => codeInk.join(separator), separator);
		} else {
			check(await tab.locator("#promptAccessCodeText").isVisible(), "Text access code is visible");
			const lines = await tab.locator("#promptAccessCodeText").textContent();
			code = lines.replaceAll("\n", separator);
		}
		check(code.length === length && (mode !== "8" || code === fixedCode), "Incorrect access code length or rendering");
		await input.fill("wrong-code");
		await input.press("Enter");
		equal(await tab.locator("#accessError").textContent(), msg("confirmCodeIncorrect"), "Wrong access code error");
		equal((await state()).messages, [], "Wrong code has no side effects");
		await input.fill(code);
		await input.press("Enter");
		await tab.locator("#form").waitFor();
		equal((await state()).messages, [], "Correct code opens confirmation");
		await tab.locator("#mins").fill("7");
		const after = await afterClose(tab, () => tab.locator("#mins").press("Enter"));
		equal(after.messages, [override(7), close], "Code-gated override payload");
	}

	// Reveal the confirmation form through the DOM while the access prompt is
	// still pending, then try every activation path. The "flag" fault sets the
	// page's access flag, which is equivalent to activation without that check.
	async function verifyGate(theme, mode, preset, fault = false) {
		await seed({ theme, ora: mode, orm: preset ? "15" : "", password, orp: password,
			orcode: mode === "8" ? "fixture gate code" : "", allowOverride1: true, orln: "3", orlp: "86400", orlc: 1 });
		const tab = await open("override", { selector: "#accessForm" });
		const before = await state();
		equal([before.oret, before.count, before.saved.oret, before.saved.orlc], [0, 1, 0, 1], "Seeded override state");
		if (fault) await tab.evaluate(() => { gAccessConfirmed = true; });
		await tab.locator("#form").evaluate(form => { form.hidden = false; });
		check(await tab.locator("#activate").isVisible(), "Revealed Activate button is visible");
		if (!preset) await tab.locator("#mins").fill("15");
		const attempts = [
			() => tab.locator("#activate").click(),
			() => tab.locator("#activate").press("Enter"),
			() => tab.locator("#form").evaluate(form => form.requestSubmit(document.getElementById("activate"))),
			...(preset ? [] : [() => tab.locator("#mins").press("Enter")]),
		];
		for (const attempt of attempts) {
			try {
				await attempt();
			} catch (error) {
				if (!tab.isClosed() || !error.message.includes("has been closed")) throw error;
			}
			await new Promise(resolve => setTimeout(resolve, 200));
			const after = await state();
			check(!after.messages.some(({ type }) => type === "override"), "Revealed form bypassed the access check");
			equal([after.oret, after.count, after.saved.oret, after.saved.orlc], [0, 1, 0, 1], "Override state after bypass attempt");
		}
		check(await tab.locator("#accessForm").isVisible(), "Access prompt still pending");
		const after = await afterClose(tab, () => tab.locator("#accessForm [data-close]").click());
		equal(after.messages, [close], "Cancel after bypass attempts closes without override");
	}

	if (base || scale === 1) {
		const theme = lang === "en" ? "light" : "dark";
		await scenario("lockdown one set", () => verifyLockdown(false, theme));
		await scenario("lockdown several sets", () => verifyLockdown(true, theme));
		await scenario("override with entered duration", () => verifyOverride({ theme }));
		await scenario("override preset", () => verifyOverride({ preset: true, theme }));
	}

	if (base) return { results, payloads, measurements: [], screenshots: 0 };
	if (scale === 1) {
		const theme = lang === "en" ? "light" : "dark";
		await scenario("lockdown inline errors, live selections and keyboard activation", async () => {
			await seed({ theme });
			const tab = await open("lockdown");
			await tab.keyboard.press("Tab");
			equal(await tab.evaluate(() => document.activeElement.id), "hours", "First Tab focuses hours");
			for (const id of ["mins", "blockSet1", "blockSet2", "blockSet3", "activate"]) {
				await tab.keyboard.press("Tab");
				equal(await tab.evaluate(() => document.activeElement.id), id, "Lockdown Tab order");
			}
			await tab.keyboard.press("Tab");
			check(await tab.locator("#form [data-close]").evaluate(el => el === document.activeElement), "Cancel is next");
			await tab.keyboard.press("Shift+Tab");
			await tab.keyboard.press("Enter");
			equal(await tab.locator("#durationError").textContent(), msg("confirmInvalidDuration"), "Duration validation");
			await tab.locator("#hours").fill("1");
			await tab.locator("#activate").press("Space");
			equal(await tab.locator("#setsError").textContent(), msg("confirmSelectSets"), "No sets validation");
			check(await tab.locator("#noneSelected").isVisible(), "No sets selected shown inline");
			equal((await state()).messages, [], "No valid submit yet");
			await tab.locator("#blockSet2").press("Space");
			equal(await tab.locator("#selectedSets").textContent(), msg("confirmNumberedSet", "2"), "Numbered set shown live");
			const after = await afterClose(tab, () => tab.locator("#activate").press("Enter"));
			equal(after.messages, [lockdown(2, 60), close], "Keyboard lockdown");
		});
		await scenario("lockdown refresh on focus and Cancel", async () => {
			await seed({ theme });
			const tab = await open("lockdown");
			const edited = { setName1: "Renamed", lockdownHours: "2", lockdown1: true };
			await worker.evaluate(edited => chrome.storage.local.set(edited), edited);
			await tab.evaluate(() => dispatchEvent(new FocusEvent("focus")));
			await tab.waitForFunction(() => document.querySelector("#hours").value === "2");
			equal(await tab.locator("#selectedSets").textContent(), "Renamed", "Refreshed set name and selection");
			const after = await afterClose(tab, () => tab.locator("#form [data-close]").press("Space"));
			equal(after.messages, [close], "Cancel closes without lockdown");
		});
		// Remaining after this override: none, one and two, one period each.
		for (const [period, limit] of [["3600", 2], ["86400", 3], ["604800", 4]]) {
			await scenario(`override with no sets, limit ${limit} and period ${period}`, () => verifyLimit(theme, period, limit));
		}
		for (const [limit, period] of [[1, "3600"], [3, "604800"]]) {
			await scenario(`limit of ${limit} reached gives notice and closes without activation`, async () => {
				await seed({ theme, orm: "15", ora: "9", orp: password, orln: String(limit), orlp: period, orlc: limit });
				const tab = await open("override", { selector: "#result[open]" });
				equal(await tab.locator("#resultMessage").textContent(), limitText(limit, period), "Limit reached text");
				check(!await tab.locator("#form").isVisible() && !await tab.locator("#accessForm").isVisible(), "Limit reached disallows access and activation");
				const after = await afterClose(tab, () => tab.keyboard.press("Enter"));
				equal([after.oret, after.count, after.messages], [0, limit, [close]], "Limit reached has no activation");
			});
		}
		await scenario("sets disabled after opening are excluded from the override", async () => {
			await seed({ theme, allowOverride1: true, orm: "15" });
			const tab = await open("override");
			equal(await tab.locator("#affectedSets").textContent(), "Research", "Enabled set allows override");
			await worker.evaluate(() => chrome.storage.local.set({ disable1: true }));
			await tab.locator("#noAvailableSets").waitFor();
			check(!await tab.locator("#affectedSets").isVisible(), "Disabled set has no current effect");
			const after = await afterClose(tab, () => tab.locator("#form [data-close]").press("Space"));
			equal(after.messages, [close], "Cancel closes the confirmation");
		});
		for (const [mode, hidden, paste] of [["1", true, true], ["1", false, false], ["9", false, true]]) {
			await scenario(`password mode ${mode}, hpp=${hidden}, paste blocked=${paste}`,
				() => verifyPassword(theme, mode, hidden, paste));
		}
		for (const [mode, image] of [["8", false], ["8", true], ["2", false], ["02", false], ["3", true], ["4", false], ["4", true]]) {
			await scenario(`code mode ${mode}, image=${image}`, () => verifyCode(theme, mode, image));
		}
		for (const mode of ["1", "9", "8", "2"]) {
			for (const preset of [false, true]) {
				await scenario(`access mode ${mode}, preset=${preset}: revealing the form through the DOM cannot activate`,
					() => verifyGate(theme, mode, preset));
			}
		}
		await scenario("cancel access control with the keyboard", async () => {
			await seed({ theme, ora: "1", password });
			const tab = await open("override", { selector: "#accessForm" });
			await tab.keyboard.press("Tab");
			equal(await tab.evaluate(() => document.activeElement.id), "continue", "Continue follows password");
			await tab.keyboard.press("Tab");
			check(await tab.locator("#accessForm [data-close]").evaluate(el => document.activeElement === el), "Cancel follows Continue");
			const after = await afterClose(tab, () => tab.keyboard.press("Space"));
			equal(after.messages, [close], "Access cancellation closes without override");
		});
		await scenario("lockdown exception, allowOverLock and minimum block time in the real engine", async () => {
			const blockURL = `${site}/fixture-block?set=$S`;
			await seed({ theme, allowOverride1: true, allowOverride2: true, allowOverride3: true, allowOverLock1: false,
				sites1: "127.0.0.1*/locked", sites2: "127.0.0.1*/minimum", sites3: "127.0.0.1*/can-override",
				blockURL1: blockURL, blockURL2: blockURL, blockURL3: blockURL,
				timedata1: td(longer), timedata2: td(0, longer), timedata3: td(longer), orm: "15" });
			async function visit(path, expected) {
				const tab = await context.newPage();
				await tab.goto(`${site}/ready`);
				await tab.bringToFront();
				const info = await worker.evaluate(async ({ current, target }) => {
					const tab = (await chrome.tabs.query({})).find(tab => tab.url === current);
					await chrome.tabs.update(tab.id, { url: target });
					return tab.id;
				}, { current: tab.url(), target: `${site}/${path}` });
				try {
					await tab.waitForFunction(url => location.href === url && document.title === "Fixture", expected, { timeout: 15000 });
				} catch {
					const engine = await worker.evaluate(id => ({ tab: gTabs[id]?.url, blockable: gTabs[id]?.blockable }), info);
					throw new Error(`${path} expected ${expected}, last URL ${tab.url()}, worker ${JSON.stringify(engine)}`);
				}
				await tab.close();
			}
			await visit("minimum", `${site}/fixture-block?set=2`);
			await visit("can-override", `${site}/fixture-block?set=3`);
			const tab = await open("override");
			equal(await tab.locator("#affectedSets li").allTextContents(), [msg("confirmNumberedSet", "2"), "Reading"],
				"Affected includes minimum and permitted lockdown sets");
			equal(await tab.locator("#lockedSets").textContent(), msg("confirmOverrideLocked", "Research", time(longer)),
				"Current lockdown exception");
			const after = await afterClose(tab, () => tab.locator("#activate").press("Enter"));
			equal([after.oret, after.timedata, after.minimum], [now + 900, [longer, 0, longer], longer],
				"Lockdown and minimum end remain present in worker");
			await visit("locked", `${site}/fixture-block?set=1`);
			await visit("minimum", `${site}/minimum`);
			await visit("can-override", `${site}/can-override`);
		});
		await scenario("lockdown exception ending within the current minute shows seconds", async () => {
			await seed({ theme, allowOverride1: true, allowOverride3: true, allowOverLock1: false, timedata1: td(now + 30), orm: "15" });
			const tab = await open("override");
			equal(await tab.locator("#lockedSets").textContent(),
				msg("confirmOverrideLocked", "Research", time(now + 30, false, "2-digit")), "Exception end with seconds");
			equal(await tab.locator("#affectedSets li").allTextContents(), ["Reading"], "Affected sets beside the exception");
			const after = await afterClose(tab, () => tab.locator("#form [data-close]").click());
			equal(after.messages, [close], "Cancel closes without override");
		});
	}

	if (selfTest) {
		await scenario("detect wrong message payload", () => verifyLockdown(true, "light", true), /^Lockdown payload:/);
		await scenario("detect missing affected-set line", () => verifyOverride({ fault: "sets" }), /^Affected-set line is missing$/);
		await scenario("detect wrong remaining count", () => verifyLimit("light", "86400", 4, "count"), /^Remaining count and period:/);
		await scenario("detect a count-agnostic remaining sentence for none left", () => verifyLimit("light", "3600", 2, "form"),
			/^Remaining count and period:/);
		await scenario("detect a count-agnostic remaining sentence for one left", () => verifyLimit("light", "86400", 3, "form"),
			/^Remaining count and period:/);
		await scenario("detect activation before preset confirmation", () => verifyOverride({ preset: true, fault: "early" }),
			/^Activation before confirmation:/);
		await scenario("detect password check bypass", () => verifyPassword("light", "1", true, true, "hash"),
			/^Password check accepted a wrong password$/);
		await scenario("detect activation through a revealed form without the access flag", () => verifyGate("light", "1", true, true),
			/^Revealed form bypassed the access check$/);
		await scenario("detect activation through a revealed form with an entered duration", () => verifyGate("light", "2", false, true),
			/^Revealed form bypassed the access check$/);
		await scenario("detect a held Enter that repeats into activation", () => verifyPassword("light", "9", false, true, "repeat"),
			/^Held Enter must not activate the override:/);
	}

	const visual = await visuals({ config, open, seed, scenario, check, equal, report, readPixels, td, longer, password });
	report("no page or console errors", errors.length === 0, errors.join("\n"));
	report("no CSP violations", violations.length === 0, violations.map(JSON.stringify).join("\n"));
	report("no external requests", requests.length === 0, requests.join("\n"));
	return { results, payloads, ...visual };
}
