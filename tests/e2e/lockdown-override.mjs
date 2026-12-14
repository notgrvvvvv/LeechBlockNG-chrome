/* This Source Code Form is subject to the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { exerciseConfirmation } from "./lib/confirm-browser.mjs";
import { exerciseConfirmationVisuals } from "./lib/confirm-visuals.mjs";
import { extensionUnderTest } from "./lib/extension-under-test.mjs";
import { playwrightCLI } from "./lib/playwright-session.mjs";
import { readPixels } from "./lib/token-pixels.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = fs.mkdtempSync(join(tmpdir(), "lbng-confirm-"));
const selfTest = process.argv.includes("--self-test");
const baseline = "8ec19598146541ce455863b9d443d3b922f0e876";
console.log(`Evidence: ${out}`);

function extractBase() {
	const dir = join(out, "baseline");
	const archive = join(out, "baseline.tar");
	fs.mkdirSync(dir);
	execFileSync("git", ["archive", "--format=tar", "-o", archive, baseline], { cwd: root });
	const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
	execFileSync(tar, ["-xf", archive, "-C", dir]);
	fs.cpSync(join(root, "jquery-ui"), join(dir, "jquery-ui"), { recursive: true });
	return dir;
}

async function run({ lang, scale, extension, base = false, site }) {
	const name = base ? "base" : `${lang}-${scale}x`;
	const session = `lbng-confirm-${name}-${crypto.randomUUID().slice(0, 8)}`;
	const locale = lang === "it" ? "it-IT" : "en-US";
	const catalog = JSON.parse(fs.readFileSync(join(root, "_locales", lang, "messages.json"), "utf8"));
	const config = join(out, `${name}.json`);
	const code = join(out, `${name}.js`);
	fs.writeFileSync(config, JSON.stringify({
		browser: {
			browserName: "chromium",
			launchOptions: {
				channel: "chromium", executablePath: chromium.executablePath(), headless: true,
				args: [
					`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
					`--lang=${lang}`, `--accept-lang=${locale}`,
					"--force-color-profile=srgb", "--font-render-hinting=none",
					"--disable-sync", "--disable-background-networking", "--disable-quic",
					"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
					"--proxy-server=http://127.0.0.1:9",
				],
			},
			contextOptions: { locale, timezoneId: "UTC", viewport: { width: 1280, height: 900 }, deviceScaleFactor: scale },
		},
	}));
	const input = { name, out, base, site, lang, scale, catalog, selfTest: selfTest && name === "en-1x" };
	fs.writeFileSync(code, `async page => (${exerciseConfirmation})(page, ${JSON.stringify(input)},
		${exerciseConfirmationVisuals}, ${readPixels})`);
	try {
		await playwrightCLI(out, session, "open", "about:blank", `--profile=${name}-profile`, `--config=${config}`);
		const { result } = await playwrightCLI(out, session, "run-code", `--filename=${code}`);
		return { name, ...JSON.parse(result) };
	} finally {
		await playwrightCLI(out, session, "close");
	}
}

const server = createServer((_, response) => {
	response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
	response.end("<!doctype html><title>Fixture</title>");
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const site = `http://127.0.0.1:${server.address().port}`;
let passes = 0;
let failures = 0;
let measurements = [];
let screenshots = 0;
function report(name, passed, detail = "") {
	if (passed) passes++;
	else failures++;
	console.log(`${passed ? "PASS" : "FAIL"} [${name}]${detail ? ` — ${detail}` : ""}`);
}

try {
	const jobs = [{ lang: "en", scale: 1, extension: extractBase(), base: true }];
	for (const scale of [1, 2]) {
		for (const lang of ["en", "it"]) jobs.push({ lang, scale, extension: extensionUnderTest ?? root });
	}
	const runs = [];
	for (const job of jobs) {
		try {
			const result = await run({ ...job, site });
			runs.push(result);
			measurements.push(...result.measurements);
			screenshots += result.screenshots;
			for (const { name, passed, detail } of result.results) report(`${result.name}/${name}`, passed, detail);
		} catch (error) {
			report(`driver/${job.base ? "base" : `${job.lang}-${job.scale}x`}`, false, error.message);
		}
	}

	const base = runs.find(run => run.name === "base")?.payloads;
	for (const name of ["en-1x", "it-1x"]) {
		const current = runs.find(run => run.name === name)?.payloads;
		for (const scenario of ["lockdown-one", "lockdown-several", "override-entered", "override-preset"]) {
			try {
				assert.ok(base?.[scenario]?.length > 1, "Missing baseline messages");
				assert.deepEqual(current?.[scenario], base[scenario]);
				report(`${name}/baseline payloads/${scenario}`, true, JSON.stringify(current[scenario]));
			} catch (error) {
				report(`${name}/baseline payloads/${scenario}`, false, error.message);
			}
		}
	}
} finally {
	await new Promise(resolve => server.close(resolve));
}
fs.writeFileSync(join(out, "measurements.json"), JSON.stringify(measurements, null, 2));
console.log(`${passes} passed, ${failures} failed. ${measurements.length} pixel measurements, ${screenshots} screenshots in ${out}`);
process.exitCode = failures ? 1 : 0;
