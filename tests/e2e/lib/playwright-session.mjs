/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";

export async function playwrightCLI(out, session, ...args) {
	const command = ["--json", `-s=${session}`, ...args];
	const windows = process.platform === "win32";
	const flags = windows ? [
		"-NoProfile", "-NonInteractive", "-Command",
		`& playwright-cli ${command.map(arg => `'${arg.replaceAll("'", "''")}'`).join(" ")}`,
	] : command;
	const log = join(out, `${session}-${args[0]}`);
	const stdout = fs.openSync(`${log}.json`, "w");
	const stderr = fs.openSync(`${log}.stderr`, "w");
	let child;
	try {
		child = spawn(windows ? "powershell.exe" : "playwright-cli", flags, {
			cwd: out, stdio: ["ignore", stdout, stderr], windowsHide: true,
			env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
		});
	} finally {
		fs.closeSync(stdout);
		fs.closeSync(stderr);
	}
	// The detached Windows CLI daemon can inherit output handles.
	const status = await new Promise((resolveExit, reject) => {
		child.once("error", reject);
		child.once("exit", resolveExit);
	});
	const result = JSON.parse(fs.readFileSync(`${log}.json`, "utf8"));
	if (result.isError) throw new Error(result.error);
	if (status !== 0) throw new Error(`playwright-cli ${args[0]} exited with status ${status}; see ${log}.stderr`);
	return result;
}
