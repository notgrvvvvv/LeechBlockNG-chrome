/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { crc32 } from "node:zlib";
import {
	allowed, blockRedesignCommit, excluded, excludedDirectories, intentional, legacyFontNotice,
	legacyLocalizedIcon, legacyLocales, legacyPageAssets, libraries, locales, localizationCommit, pageFiles,
} from "./package-policy.mjs";
import { checkResources } from "./package-resources.mjs";

// The native implementation expands NTFS 8.3 aliases as well as symlinks.
const realpath = fs.realpathSync.native;
const root = realpath(fileURLToPath(new URL("../", import.meta.url)));
const gitMetadata = resolvedParent(join(root, ".git"));
const cleanup = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };
const localizations = /^(?:_locales\/)?[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*\/[^/]+\.html$/i;
const archiveText = /(?:^|\/)LICENSE$|\.(?:html|css|js|json|svg)$/;

function inside(parent, child) {
	const path = relative(parent, child);
	return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

function resolvedParent(path) {
	try {
		return realpath(path);
	} catch (error) {
		const parent = dirname(path);
		if (error.code !== "ENOENT" || parent === path) throw error;
		return join(resolvedParent(parent), basename(path));
	}
}

function temporaryDirectory(action) {
	const parent = realpath(tmpdir());
	if (inside(root, parent)) throw new Error("Configure an OS temporary directory outside the repository.");
	const directory = fs.mkdtempSync(join(parent, "lbng-package-"));
	try {
		return action(directory);
	} finally {
		fs.rmSync(directory, cleanup);
	}
}

function packKey(path) {
	if (!path) {
		throw new Error("--crx requires --key <external .pem>. To create a key, copy an unpacked package outside the repository, then run Chromium --pack-extension=<external copy>. Chromium writes <external copy>.pem beside it.");
	}
	const key = resolve(path);
	if (inside(root, key)) throw new Error("The --key path must be outside the repository.");
	let actual;
	try {
		actual = realpath(key);
	} catch {
		throw new Error("--key must point to an existing external .pem file.");
	}
	if (inside(root, actual)) throw new Error("The --key path must resolve outside the repository.");
	if (!key.toLowerCase().endsWith(".pem") || !fs.statSync(actual).isFile()) {
		throw new Error("--key must point to an existing external .pem file.");
	}
	return actual;
}

function git(...args) {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
}

function predates(commit, change) {
	const result = spawnSync("git", ["merge-base", "--is-ancestor", change, commit], { cwd: root, windowsHide: true });
	if (result.status !== 0 && result.status !== 1) {
		throw new Error("Cannot determine historical packaging rules. Fetch the T-011 and T-012 history for --ref.");
	}
	return result.status === 1;
}

function lineEnding(text) {
	return /\r?\n/.exec(text)?.[0] ?? "\n";
}

function readTree(source, legacyLocalization, legacyAssets, archiveEol) {
	const languages = legacyLocalization ? [...locales, ...legacyLocales] : locales;
	const catalogPaths = languages.map(locale => "_locales/" + locale + "/messages.json");
	const historicalPages = legacyLocalization
		? languages.flatMap(locale => pageFiles.map(file => locale + "/" + file))
		: [];
	const notices = new Map(Object.entries(intentional));
	if (legacyAssets) notices.set(legacyFontNotice, "Apache 2.0 license for Open Sans");
	const eligible = new Set([
		...allowed, ...catalogPaths, ...historicalPages, ...notices.keys(),
		...(legacyAssets ? legacyPageAssets : []),
		...(legacyLocalization ? [legacyLocalizedIcon] : []),
	]);
	const exclusions = new Map(Object.entries(excluded).flatMap(([reason, paths]) => paths.map(file => [file, reason])));
	const unusedLegacy = "Unused legacy styles, fonts and page icon";
	if (!legacyAssets) {
		for (const file of [...legacyPageAssets, legacyFontNotice]) {
			exclusions.set(file, unusedLegacy);
		}
	}
	if (!legacyLocalization) exclusions.set(legacyLocalizedIcon, unusedLegacy);

	const counts = new Map();
	const skip = category => counts.set(category, (counts.get(category) ?? 0) + 1);
	const files = new Map();
	const problems = [];
	function walk(directory, prefix = "", eol = archiveEol) {
		for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
			const file = prefix + entry.name;
			const full = join(directory, entry.name);
			// A checkout may have a .git file instead of a .git directory.
			if (Object.hasOwn(excludedDirectories, file) && (entry.isDirectory() || file === ".git")) {
				skip(excludedDirectories[file]);
			} else if (file === "jquery-ui" && archiveEol) {
				problems.push("Historical tree already contains jquery-ui; expected the local distribution instead.");
			} else if (entry.isDirectory()) {
				walk(full, file + "/", eol);
			} else if (localizations.test(file) && !historicalPages.includes(file)) {
				problems.push("Localized page copy: " + file);
			} else if (exclusions.has(file)) {
				skip(exclusions.get(file));
			} else if (!eligible.has(file)) {
				problems.push("Unclassified path: " + file);
			} else if (!entry.isFile()) {
				problems.push("Expected a regular file: " + file);
			} else {
				const bytes = fs.readFileSync(full);
				files.set(file, eol && archiveText.test(file)
					? Buffer.from(bytes.toString("utf8").replace(/\r?\n/g, eol)) : bytes);
			}
		}
	}
	walk(source);
	if (archiveEol) {
		const vendor = join(root, "jquery-ui");
		if (!fs.existsSync(vendor) || !fs.lstatSync(vendor).isDirectory()) {
			throw new Error("Missing local jquery-ui directory. See DEVELOPMENT.md.");
		}
		// In the archive case the vendor tree is sourced separately, but its
		// files go through the same classification and version checks.
		walk(vendor, "jquery-ui/", "");
	}
	if (problems.length) throw new Error(problems.join("\n"));
	const sorted = new Map([...files.keys()].sort().map(file => [file, files.get(file)]));
	return { files: sorted, counts, catalogPaths, notices };
}

function verifyVersions(files) {
	for (const { name, version, header, files: libraryFiles } of libraries) {
		for (const file of libraryFiles) {
			if (!files.has(file)) throw new Error("Missing " + name + " library file: " + file + ". See DEVELOPMENT.md.");
			const found = header.exec(files.get(file).toString("utf8", 0, 256))?.[1];
			if (found !== version) {
				throw new Error(file + ": expected " + name + " " + version + ", found " + (found ?? "no version header"));
			}
		}
	}
}

function jsonFile(files, name) {
	if (!files.has(name)) throw new Error("Missing required package file: " + name);
	try {
		return JSON.parse(files.get(name).toString("utf8"));
	} catch (error) {
		throw new Error(name + ": " + error.message);
	}
}

// These packages fit the standard ZIP limits. Store the bytes without
// compression and use a fixed DOS timestamp so ZIPs are byte-reproducible.
function writeZip(path, files) {
	const localRecords = [];
	const centralRecords = [];
	let offset = 0;
	let centralSize = 0;
	for (const [file, bytes] of files) {
		const name = Buffer.from(file);
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0);
		header.writeUInt16LE(20, 4);
		header.writeUInt16LE(0x800, 6); // UTF-8 filenames.
		header.writeUInt16LE(33, 12); // 1980-01-01.
		header.writeUInt32LE(crc32(bytes), 14);
		header.writeUInt32LE(bytes.length, 18);
		header.writeUInt32LE(bytes.length, 22);
		header.writeUInt16LE(name.length, 26);
		localRecords.push(header, name, bytes);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		header.copy(central, 6, 4, 30);
		central.writeUInt32LE(offset, 42);
		centralRecords.push(central, name);
		offset += header.length + name.length + bytes.length;
		centralSize += central.length + name.length;
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.size, 8);
	end.writeUInt16LE(files.size, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	fs.writeFileSync(path, Buffer.concat([...localRecords, ...centralRecords, end]));
}

async function chromiumPath(override) {
	if (override) return resolve(override);
	try {
		const { chromium } = await import("../tests/e2e/node_modules/playwright/index.mjs");
		return chromium.executablePath();
	} catch {
		throw new Error("Playwright Chromium is unavailable. See DEVELOPMENT.md or pass --chrome <path>.");
	}
}

function writeExtension(extension, data) {
	for (const [file, bytes] of data) {
		const destination = join(extension, file);
		fs.mkdirSync(dirname(destination), { recursive: true });
		fs.writeFileSync(destination, bytes);
	}
}

function signCrx(data, key, chrome) {
	return temporaryDirectory(directory => {
		const copy = join(directory, "extension");
		writeExtension(copy, data);
		const result = spawnSync(chrome, [
			"--headless=new", "--no-first-run", "--user-data-dir=" + join(directory, "profile"),
			"--pack-extension=" + copy, "--pack-extension-key=" + key,
		], { stdio: "ignore", windowsHide: true, timeout: 60000 });
		const path = copy + ".crx";
		if (result.status !== 0 || !fs.existsSync(path) || fs.existsSync(copy + ".pem")) {
			throw new Error("Chromium failed to sign the extension. Check the browser executable and external PEM.");
		}
		const crx = fs.readFileSync(path);
		if (crx.subarray(0, 4).toString() !== "Cr24") throw new Error("Chromium produced an invalid CRX header.");
		return crx;
	});
}

function writeBundle(output, data, report, crx) {
	const parent = dirname(output);
	fs.mkdirSync(parent, { recursive: true });
	const staging = fs.mkdtempSync(join(parent, ".lbng-package-"));
	try {
		writeExtension(join(staging, "extension"), data);
		const zip = join(staging, "leechblock.zip");
		writeZip(zip, data);
		fs.writeFileSync(join(staging, "files.json"), JSON.stringify(report, null, "\t") + "\n");
		if (crx) fs.writeFileSync(join(staging, "leechblock.crx"), crx);
		rejectExistingOutput(output);
		fs.renameSync(staging, output);
		return fs.statSync(join(output, "leechblock.zip")).size;
	} finally {
		fs.rmSync(staging, cleanup);
	}
}

function rejectExistingOutput(output) {
	try {
		fs.lstatSync(output);
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
	throw new Error("Output folder already exists. Choose a new --out path.");
}

async function main() {
	const { values: options } = parseArgs({ options: {
		out: { type: "string" },
		ref: { type: "string" },
		version: { type: "string" },
		crx: { type: "boolean" },
		key: { type: "string" },
		chrome: { type: "string" },
		help: { type: "boolean", short: "h" },
	} });
	if (options.help) {
		console.log("node tools/package.mjs [--out <new-directory>] [--ref <git-ref>] [--version <x.y.z>] [--crx --key <external.pem> [--chrome <path>]]");
		return;
	}
	const sign = options.crx || options.key !== undefined;
	const key = sign ? packKey(options.key) : undefined;
	if (options.chrome && !sign) throw new Error("--chrome requires a signed CRX output.");
	const commit = options.ref === undefined ? undefined : git("rev-parse", "--verify", "--end-of-options", options.ref + "^{commit}");
	const legacyLocalization = commit ? predates(commit, localizationCommit) : false;
	const legacyAssets = commit ? predates(commit, blockRedesignCommit) : false;
	const { files, counts, catalogPaths, notices } = commit
		? temporaryDirectory(directory => {
			const archive = join(directory, "source.tar");
			const source = join(directory, "source");
			fs.mkdirSync(source);
			git("archive", "--format=tar", "-o", archive, commit);
			const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
			execFileSync(tar, ["-xf", archive, "-C", source], { windowsHide: true });
			// Git archives contain repository bytes. Use the checked-out manifest
			// to select the line endings for archived text files.
			const eol = lineEnding(fs.readFileSync(join(root, "manifest.json"), "utf8"));
			return readTree(source, legacyLocalization, legacyAssets, eol);
		})
		: readTree(root, false, false);

	verifyVersions(files);
	for (const file of notices.keys()) {
		if (!files.has(file)) throw new Error("Missing required license or notice: " + file);
	}
	const manifest = jsonFile(files, "manifest.json");
	const catalogs = new Map(catalogPaths.filter(file => files.has(file)).map(file => [file, jsonFile(files, file)]));
	for (const locale of new Set([...locales, manifest.default_locale])) {
		const catalog = "_locales/" + locale + "/messages.json";
		if (!catalogs.has(catalog)) throw new Error("Missing required locale catalog: " + catalog);
	}
	checkResources(files, manifest, catalogs, notices.keys(), legacyLocalization);

	const version = options.version ?? manifest.version;
	const parts = typeof version === "string" ? version.split(".") : [];
	const invalidComponent = parts.some(part => {
		const number = Number(part);
		return !Number.isInteger(number) || number < 0 || number > 65535 || String(number) !== part;
	});
	if ((options.version !== undefined && parts.length !== 3) || parts.length > 4
		|| invalidComponent || !parts.some(part => Number(part) > 0)) {
		throw new Error("Invalid Chrome manifest version. --version expects x.y.z with components from 0 to 65535 and at least one nonzero component.");
	}
	if (options.version !== undefined) {
		const original = files.get("manifest.json").toString("utf8");
		manifest.version = version;
		const serialized = JSON.stringify(manifest, null, "\t") + (original.endsWith("\n") ? "\n" : "");
		files.set("manifest.json", Buffer.from(serialized.replaceAll("\n", lineEnding(original))));
	}

	const label = commit ? "archive-" + commit.slice(0, 8) : "leechblock";
	const requested = options.out === undefined ? join(root, "dist", label + "-" + version) : resolve(options.out);
	const output = join(resolvedParent(dirname(requested)), basename(requested));
	if (inside(gitMetadata, requested) || inside(gitMetadata, output)) throw new Error("Output cannot be inside .git.");
	rejectExistingOutput(output);
	const crx = key ? signCrx(files, key, await chromiumPath(options.chrome)) : undefined;
	const versions = Object.fromEntries(libraries.map(({ name, version }) => [name, version]));
	const report = {
		source: commit ?? "working tree",
		legacyLocalization,
		legacyAssets,
		version,
		libraries: versions,
		intentionalFiles: Object.fromEntries(notices),
		files: [...files].map(([path, bytes]) => ({
			path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
		})),
	};
	const size = report.files.reduce((sum, file) => sum + file.bytes, 0);
	const zipSize = writeBundle(output, files, report, crx);
	console.log("Packaged " + report.source + " as " + version + " in " + output);
	console.log(files.size + " files, " + size + " bytes unpacked, " + zipSize + " bytes in ZIP");
	console.log("Libraries: " + Object.entries(versions).map(([name, version]) => name + " " + version).join(", "));
	if (legacyLocalization) console.log("Historical localization: archived catalogs, localized HTML copies and old page icon retained.");
	if (legacyAssets) console.log("Historical page assets: legacy stylesheet and Open Sans retained.");
	console.log("Excluded (files or development folders): " + [...counts].sort().map(([reason, count]) => reason + " (" + count + ")").join(", "));
	if (crx) console.log("Signed CRX: " + join(output, "leechblock.crx"));
}

main().catch(error => {
	console.error("Packaging failed: " + error.message);
	process.exitCode = 1;
});
