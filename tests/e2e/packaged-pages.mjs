/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { extensionUnderTest } from "./lib/extension-under-test.mjs";

assert.ok(extensionUnderTest, "Set LEECHBLOCK_EXTENSION_DIR to the unpacked package.");
const root = await mkdtemp(join(tmpdir(), "lbng-packaged-pages-"));
const pages = ["options", "stats", "add-sites", "diagnostics"];

async function checkPages(label, directory, names, runWorkerProbe) {
	const profile = join(root, label + "-profile");
	const context = await chromium.launchPersistentContext(profile, {
		channel: "chromium", headless: true,
		args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory],
	});
	const errors = [];
	const failedResource = Promise.withResolvers();
	try {
		context.setDefaultTimeout(10000);
		context.on("console", message => {
			if (message.type() !== "error") return;
			const owner = message.worker()?.url() ?? message.location().url;
			errors.push("Console error at " + owner + ": " + message.text());
		});
		context.on("weberror", error => errors.push(error.error().message));
		context.on("requestfailed", request => {
			errors.push("Failed request: " + request.url() + " " + (request.failure()?.errorText ?? "unknown error"));
			failedResource.resolve();
		});
		context.on("response", response => {
			if (response.status() < 400) return;
			errors.push("Failed response: " + response.url() + " " + response.status());
			failedResource.resolve();
		});

		// Playwright exposes worker console messages, but page errors alone
		// cannot report an uncaught exception in the extension service worker.
		const monitor = context.pages()[0] ?? await context.newPage();
		const session = await context.newCDPSession(monitor);
		session.on("ServiceWorker.workerErrorReported", ({ errorMessage }) => {
			errors.push("Service worker error: " + errorMessage.errorMessage);
		});
		await session.send("ServiceWorker.enable");
		const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
		const origin = "chrome-extension://" + new URL(worker.url()).host;

		async function visit() {
			for (const name of names) {
				const page = await context.newPage();
				const response = await page.goto(origin + "/" + name + ".html");
				assert.ok(response?.ok(), name + " page did not load");
				await page.locator("#form").waitFor({ state: "visible" });
				await page.waitForFunction(() => window.jQuery?.ui && !jQuery(":animated").length
					&& document.querySelector("#themeLink")?.sheet);
				await page.close();
			}
			await runWorkerProbe?.(worker);
		}

		await Promise.race([visit(), failedResource.promise]);
	} catch (error) {
		assert.deepEqual(errors, [], "Packaged browser errors or failed resources");
		throw error;
	} finally {
		await context.close();
	}
	assert.deepEqual(errors, [], "Packaged browser errors or failed resources");
}

try {
	await checkPages("positive", extensionUnderTest, pages);
	for (const name of pages) console.log("PASS " + name + " (initialized without browser errors or failed resources)");

	if (process.argv.includes("--self-test")) {
		const cases = [
			["missing-theme", /Failed request: .*\/themes\/default\.css/, directory => unlink(join(directory, "themes/default.css"))],
			["console-error", /Console error .*packaging console probe/, directory =>
				appendFile(join(directory, "options.js"), '\nconsole.error("packaging console probe");\n')],
			["missing-image", /Failed request: .*\/packaging-missing\.png/, directory =>
				appendFile(join(directory, "options.html"), '\n<img src="packaging-missing.png" alt="">\n')],
		];
		for (const [label, expected, inject] of cases) {
			const directory = join(root, label);
			await cp(extensionUnderTest, directory, { recursive: true });
			await inject(directory);
			await assert.rejects(checkPages(label, directory, ["options"]), expected);
			console.log("PASS self-test detected " + label);
		}
		await assert.rejects(checkPages("worker-exception", extensionUnderTest, [], worker => worker.evaluate(() =>
			new Promise(resolve => {
				setTimeout(() => { throw new Error("packaging worker probe"); }, 0);
				setTimeout(resolve, 1000);
			}))), /Service worker error: .*packaging worker probe/);
		console.log("PASS self-test detected worker exception");
	}
} finally {
	await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
