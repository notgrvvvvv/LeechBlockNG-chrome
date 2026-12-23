/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { crc32 } from "node:zlib";
import { blockRedesignCommit, libraries } from "../tools/package-policy.mjs";
import { jsReferences } from "../tools/package-resources.mjs";

const cleanup = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };
const repository = new URL("../", import.meta.url);
const historicalRef = "e88ef65";
const icon = "jquery-ui/images/ui-icons_444444_256x240.png";
const jquery = "jquery-ui/external/jquery/jquery.js";
const uiCSS = "jquery-ui/jquery-ui.min.css";
const uiJS = "jquery-ui/jquery-ui.min.js";
const manifest = {
	default_locale: "en", manifest_version: 3, name: "Fixture", version: "1.8",
	action: { default_popup: "popup.html" },
	background: { service_worker: "background.js" },
	web_accessible_resources: [{ resources: ["jquery-ui/images/*.png"] }],
};

function tempDirectory(t, label) {
	const root = fs.mkdtempSync(join(tmpdir(), "lbng-package-test-" + label + "-"));
	t.after(() => fs.rmSync(root, cleanup));
	return root;
}

function fixture(t) {
	const root = tempDirectory(t, "repo");
	fs.cpSync(new URL("../tools/", import.meta.url), join(root, "tools"), { recursive: true });
	function write(file, contents) {
		const path = join(root, file);
		fs.mkdirSync(dirname(path), { recursive: true });
		fs.writeFileSync(path, contents);
	}
	const inputs = {
		".gitignore": "*.txt\n",
		"manifest.json": JSON.stringify(manifest),
		"_locales/en/messages.json": '{"localePath":{"message":"/"}}',
		"_locales/it/messages.json": '{"localePath":{"message":"/"}}',
		"popup.html": '<link href="/jquery-ui/jquery-ui.min.css" rel="stylesheet">'
			+ '<script src="/jquery-ui/external/jquery/jquery.js"></script>'
			+ '<script src="/jquery-ui/jquery-ui.min.js"></script>',
		"background.js": '// "not-a-resource.html"\nchrome.runtime.getURL("popup.html?fixture=1");',
		LICENSE: "Extension license",
		"jquery-ui/LICENSE.txt": "Vendor license",
		"jquery-ui/AUTHORS.txt": "Vendor notice",
		"jquery-ui/index.html": '<script src="unused-demo.js"></script>',
		[uiJS]: "/*! jQuery UI - v1.14.2 - fixture */",
		[uiCSS]: "/*! jQuery UI - v1.14.2 - fixture */\n.x{background:url(images/ui-icons_444444_256x240.png)}",
		[jquery]: "/*!\n * jQuery JavaScript Library v3.7.1\n */",
		[icon]: "icon bytes",
	};
	for (const [file, contents] of Object.entries(inputs)) write(file, contents);
	const run = (...args) => spawnSync(process.execPath, ["tools/package.mjs", ...args], { cwd: root, encoding: "utf8" });
	function rejects(pattern, ...args) {
		const dist = join(root, "dist");
		const entries = () => fs.existsSync(dist) ? fs.readdirSync(dist) : undefined;
		const before = entries();
		const result = run(...args);
		assert.equal(result.status, 1, result.stdout + result.stderr);
		assert.match(result.stderr, pattern);
		assert.deepEqual(entries(), before, "A failed run changed dist");
	}
	return { root, inputs, write, run, rejects };
}

test("writes a reproducible root ZIP and hashes, overriding only the output manifest", t => {
	const { root, write, run } = fixture(t);
	const original = JSON.stringify(manifest, null, "\t").replaceAll("\n", "\r\n") + "\r\n";
	write("manifest.json", original);
	for (const name of ["first", "second"]) {
		const result = run("--out", "dist/" + name, "--version", "1.7.9");
		assert.equal(result.status, 0, result.stderr);
	}
	const first = join(root, "dist", "first");
	const second = join(root, "dist", "second");
	const zip = fs.readFileSync(join(first, "leechblock.zip"));
	assert.deepEqual(zip, fs.readFileSync(join(second, "leechblock.zip")));
	assert.deepEqual(fs.readFileSync(join(first, "files.json")), fs.readFileSync(join(second, "files.json")));
	const entries = new Map();
	const offsets = [];
	let cursor = 0;
	while (zip.readUInt32LE(cursor) === 0x04034b50) {
		offsets.push(cursor);
		assert.equal(zip.readUInt16LE(cursor + 8), 0, "Stored compression method");
		assert.equal(zip.readUInt16LE(cursor + 10), 0, "DOS time 00:00:00");
		assert.equal(zip.readUInt16LE(cursor + 12), 33, "DOS date 1980-01-01");
		const size = zip.readUInt32LE(cursor + 18);
		assert.equal(zip.readUInt32LE(cursor + 22), size);
		const nameEnd = cursor + 30 + zip.readUInt16LE(cursor + 26);
		const dataStart = nameEnd + zip.readUInt16LE(cursor + 28);
		const bytes = zip.subarray(dataStart, dataStart + size);
		assert.equal(zip.readUInt32LE(cursor + 14), crc32(bytes));
		entries.set(zip.toString("utf8", cursor + 30, nameEnd), bytes);
		cursor = dataStart + size;
	}
	const centralStart = cursor;
	for (const [index, [path]] of [...entries].entries()) {
		assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
		const offset = offsets[index];
		assert.equal(zip.readUInt32LE(cursor + 42), offset);
		assert.equal(zip.readUInt16LE(cursor + 12), 0, "Central DOS time");
		assert.equal(zip.readUInt16LE(cursor + 14), 33, "Central DOS date");
		assert.deepEqual(zip.subarray(cursor + 6, cursor + 32), zip.subarray(offset + 4, offset + 30));
		const nameEnd = cursor + 46 + zip.readUInt16LE(cursor + 28);
		assert.equal(zip.toString("utf8", cursor + 46, nameEnd), path);
		assert.equal(zip.readUInt16LE(cursor + 34), 0, "Central entry disk");
		cursor = nameEnd + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
	}
	assert.equal(zip.readUInt32LE(cursor), 0x06054b50);
	assert.equal(zip.readUInt32LE(cursor + 4), 0, "Single-disk archive");
	assert.equal(zip.readUInt16LE(cursor + 8), entries.size);
	assert.equal(zip.readUInt16LE(cursor + 10), entries.size);
	assert.equal(zip.readUInt32LE(cursor + 12), cursor - centralStart);
	assert.equal(zip.readUInt32LE(cursor + 16), centralStart);
	assert.equal(zip.readUInt16LE(cursor + 20), 0, "No archive comment");
	assert.equal(zip.length, cursor + 22);
	assert.deepEqual([...entries.keys()], [...entries.keys()].sort());
	assert.deepEqual(JSON.parse(entries.get("manifest.json")), { ...manifest, version: "1.7.9" });
	assert.equal(entries.get("manifest.json").toString(), original.replace('"1.8"', '"1.7.9"'));
	assert.equal(fs.readFileSync(join(root, "manifest.json"), "utf8"), original);
	assert.equal(entries.has(".gitignore"), false);
	assert.equal(entries.has("jquery-ui/index.html"), false);
	assert.ok(entries.has("jquery-ui/AUTHORS.txt"));
	const report = JSON.parse(fs.readFileSync(join(first, "files.json"), "utf8"));
	assert.equal(report.files.length, entries.size);
	for (const { path, sha256, bytes } of report.files) {
		const data = entries.get(path);
		assert.equal(data.length, bytes);
		assert.equal(createHash("sha256").update(data).digest("hex"), sha256);
		assert.deepEqual(data, fs.readFileSync(join(first, "extension", path)));
	}
});

test("documents the library versions enforced by packaging", () => {
	const docs = fs.readFileSync(new URL("DEVELOPMENT.md", repository), "utf8");
	const row = /^- \*\*jQuery UI\*\*: `([^`]+)` \(bundled jQuery `([^`]+)`\)/m.exec(docs);
	assert.ok(row, "Expected the jQuery UI and bundled jQuery versions in Development Setup");
	assert.deepEqual({ "jQuery UI": row[1], jQuery: row[2] },
		Object.fromEntries(libraries.map(({ name, version }) => [name, version])));
});

test("rejects a missing manifest resource", t => {
	const { write, rejects } = fixture(t);
	write("manifest.json", JSON.stringify({ ...manifest, side_panel: { default_path: "ghost.html" } }));
	rejects(/manifest\.json: missing referenced resource ghost\.html/);
});

test("reports a missing library before validating resource references", t => {
	const { root, rejects } = fixture(t);
	fs.unlinkSync(join(root, jquery));
	rejects(/Missing jQuery library file/);
});

test("rejects an HTML dependency excluded from the package", t => {
	const { write, inputs, rejects } = fixture(t);
	write("popup.html", inputs["popup.html"] + '<iframe src="jquery-ui/index.html"></iframe>');
	rejects(/popup\.html: missing referenced resource jquery-ui\/index\.html/);
});

test("rejects a missing CSS URL and resolves relative paths", t => {
	const { root, rejects } = fixture(t);
	fs.unlinkSync(join(root, icon));
	rejects(/jquery-ui\/jquery-ui\.min\.css: missing referenced resource jquery-ui\/images\/ui-icons_444444/);
});

test("rejects missing CSS imports in string and url() form", t => {
	const { write, inputs, rejects } = fixture(t);
	for (const declaration of ['@import "ghost.css";', "@import url('ghost.css');"]) {
		write(uiCSS, inputs[uiCSS] + "\n" + declaration);
		rejects(/jquery-ui\/jquery-ui\.min\.css: missing referenced resource jquery-ui\/ghost\.css/);
	}
});

test("rejects a missing JS literal resource", t => {
	const { write, inputs, rejects } = fixture(t);
	write("background.js", inputs["background.js"] + '\nchrome.offscreen.createDocument({url: \x60/ghost.html#\x24{section}\x60});');
	rejects(/background\.js: missing referenced resource ghost\.html/);
});

test("detects missing references after regular expressions and inside template expressions", async t => {
	const cases = [
		["escaped slash next to a quantifier", String.raw`const re = /\/*/;`
			+ '\nchrome.runtime.getURL("ghost.html");\n/* real comment */'],
		["escaped double slash", String.raw`const re = /https?:\/\//;`
			+ '\nchrome.runtime.getURL("ghost.html");'],
		["template interpolation", 'const url = \x60path=\x24{chrome.runtime.getURL("ghost.html")}\x60;'],
	];
	for (const [label, source] of cases) {
		await t.test(label, t => {
			const { write, inputs, rejects } = fixture(t);
			write("background.js", inputs["background.js"] + "\n" + source);
			rejects(/background\.js: missing referenced resource ghost\.html/);
		});
	}
});

test("distinguishes division, regex classes, comments and nested templates", () => {
	const source = [
		'const quotient = (size + 1) / scale / "division.html".length;',
		String.raw`if (quotient) /["'/*\]]+phantom.html/g.test(input);`,
		String.raw`async function probe() {} /https?:\/\//.test(input); "after-declaration.html";`,
		'const ratio = function () {} / "after-expression.html".length;',
		'// "line-comment.html"',
		'/* "block-comment.html" */',
		'const url = \x60not-a-path \x24{wrap({ p: \x60\x24{chrome.runtime.getURL(/* keep call */ "nested.html")}\x60 })}\x60;',
		'const path = \x60/static.html?\x24{chrome.runtime.getURL("query.html")}\x60;',
	].join("\n");
	assert.deepEqual(jsReferences(source, "background.js").sort(),
		["/nested.html", "/query.html", "/static.html?", "after-declaration.html", "after-expression.html", "division.html"]);
});

test("scans the shipped common.js after PARSE_URL and through the theme setter", () => {
	const source = fs.readFileSync(new URL("common.js", repository), "utf8");
	const instrumented = source.replace(/^(const PARSE_URL = [^\r\n]+)$/m, '$1\n"after-regexp.html";');
	assert.notEqual(instrumented, source);
	const references = jsReferences(instrumented, "common.js");
	assert.ok(references.includes("blocked.html"));
	assert.ok(references.includes("after-regexp.html"));
	assert.ok(references.includes("/themes/default.css"));
});

test("identifies the owner and URL of malformed resource encodings", t => {
	const { write, inputs, rejects } = fixture(t);
	write("popup.html", inputs["popup.html"] + '<img src="icons/%ZZ.png">');
	rejects(/popup\.html: invalid percent encoding in resource URL icons\/%ZZ\.png/);
});

test("rejects an unmatched web-accessible resource wildcard", t => {
	const { write, rejects } = fixture(t);
	write("manifest.json", JSON.stringify({ ...manifest, web_accessible_resources: [{ resources: ["missing/*"] }] }));
	rejects(/manifest\.json: missing referenced resource missing\/\*/);
});

test("rejects an unclassified file even when Git ignores its extension", t => {
	const { write, rejects } = fixture(t);
	write("surprise.txt", "unknown");
	rejects(/Unclassified path: surprise\.txt/);
});

test("rejects a localized page copy in the working tree", t => {
	const { write, rejects } = fixture(t);
	write("it/blocked.html", "old localized page");
	rejects(/Localized page copy: it\/blocked\.html/);
});

test("requires working-tree localePath to be the root path", t => {
	const { write, rejects } = fixture(t);
	for (const catalog of ['{"localePath":{"message":"/it/"}}', "{}"]) {
		write("_locales/it/messages.json", catalog);
		rejects(/_locales\/it\/messages\.json: unexpected localePath/);
	}
});

test("rejects invalid version overrides", t => {
	const { rejects } = fixture(t);
	for (const version of ["0.0.0", "1.8", "01.0.0", "1.65536.0"]) {
		rejects(/Invalid Chrome manifest version/, "--version", version);
	}
});

test("rejects an incorrect jQuery UI CSS version", t => {
	const { write, inputs, rejects } = fixture(t);
	write(uiCSS, inputs[uiCSS].replace("1.14.2", "1.14.1"));
	rejects(/expected jQuery UI 1\.14\.2, found 1\.14\.1/);
});

test("rejects an incorrect bundled jQuery version", t => {
	const { write, inputs, rejects } = fixture(t);
	write(jquery, inputs[jquery].replace("3.7.1", "3.6.4"));
	rejects(/expected jQuery 3\.7\.1, found 3\.6\.4/);
});

test("requires a key for CRX and rejects a repository key", t => {
	const { write, rejects } = fixture(t);
	rejects(/--crx requires --key.*outside the repository/, "--crx");
	write("dist-key.pem", "This fixture contains no private key.");
	rejects(/--key path must be outside the repository/, "--key", "dist-key.pem");
});

test("rejects dist keys via absolute, relative, parent and linked paths", t => {
	const { root, write, rejects } = fixture(t);
	write("dist/fixture.pem", "This fixture contains no private key.");
	const external = tempDirectory(t, "alias");
	const alias = join(external, "alias");
	fs.symlinkSync(root, alias, process.platform === "win32" ? "junction" : "dir");
	const paths = [
		join(root, "dist", "fixture.pem"),
		"dist/fixture.pem",
		"tools/../dist/fixture.pem",
		"../" + basename(root) + "/dist/fixture.pem",
	];
	if (process.platform === "win32") paths.push(join(root.toUpperCase(), "DIST", "FIXTURE.PEM"));
	for (const path of paths) rejects(/--key path must be outside the repository/, "--key", path);
	rejects(/--key path must resolve outside the repository/, "--key", join(alias, "dist", "fixture.pem"));
});

test("rejects a repository key and Git metadata output via NTFS 8.3 paths", {
	skip: process.platform !== "win32" && "NTFS 8.3 aliases require Windows",
}, t => {
	const { root, write, rejects } = fixture(t);
	fs.mkdirSync(join(root, ".git"));
	write("dist/fixture.pem", "This fixture contains no private key.");
	const result = spawnSync("cmd.exe", ["/d", "/v:off", "/c", 'for %I in ("%LB_TEST_PACKAGE_ROOT%") do @echo %~sI'], {
		windowsVerbatimArguments: true,
		encoding: "utf8",
		env: { ...process.env, LB_TEST_PACKAGE_ROOT: root },
	});
	assert.equal(result.status, 0, result.stderr);
	const short = result.stdout.trim();
	assert.equal(fs.realpathSync.native(short), fs.realpathSync.native(root));
	if (short.toLowerCase() === root.toLowerCase()) {
		t.skip("Windows supplied no 8.3 alias for the new fixture directory on the temporary volume");
		return;
	}
	t.diagnostic("Windows supplied an 8.3 alias; verified key and .git containment");
	rejects(/--key path must resolve outside the repository/, "--key", join(short, "dist", "fixture.pem"));
	rejects(/Output cannot be inside \.git/, "--out", join(short, ".git", "child", "package"));
});

test("rejects existing output and output inside Git metadata or an alias of it", t => {
	const { root, rejects } = fixture(t);
	const git = join(root, ".git");
	fs.mkdirSync(git);
	const external = tempDirectory(t, "output");
	const alias = join(external, "git-alias");
	fs.symlinkSync(git, alias, process.platform === "win32" ? "junction" : "dir");
	rejects(/Output folder already exists/, "--out", external);
	rejects(/Output cannot be inside \.git/, "--out", ".git/new/package");
	rejects(/Output cannot be inside \.git/, "--out", join(alias, "new", "package"));
	assert.deepEqual(fs.readdirSync(git), []);
});

test("a failed signer does not create the default dist directory", t => {
	const { rejects } = fixture(t);
	const external = tempDirectory(t, "signing");
	const key = join(external, "fixture.pem");
	fs.writeFileSync(key, "This fixture contains no private key.");
	rejects(/Chromium failed to sign/, "--crx", "--key", key, "--chrome", join(external, "missing-chromium"));
});

function borrowHistory(t, root) {
	const sourceGit = (...args) => execFileSync("git", args, { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	if (sourceGit("rev-parse", "--is-shallow-repository") === "true") {
		t.skip("The historical packaging tests require a full Git checkout");
		return;
	}
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	git("init", "--quiet");
	const objects = sourceGit("rev-parse", "--path-format=absolute", "--git-path", "objects");
	fs.writeFileSync(join(root, ".git", "objects", "info", "alternates"), objects + "\n");
	return git;
}

test("--ref applies the archived revision's rules and the current checkout's line endings", t => {
	const { root, write, run } = fixture(t);
	const git = borrowHistory(t, root);
	if (!git) return;
	for (const [ref, name, legacy, eol] of [
		[historicalRef, "historical", true, "\r\n"],
		[blockRedesignCommit, "current-rules", false, "\n"],
	]) {
		write("manifest.json", JSON.stringify(manifest) + eol);
		const result = run("--ref", ref, "--version", "1.7.9", "--out", "dist/" + name);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		const output = join(root, "dist", name);
		const report = JSON.parse(fs.readFileSync(join(output, "files.json"), "utf8"));
		assert.equal(report.source, git("rev-parse", ref));
		assert.equal(report.legacyLocalization, legacy);
		assert.equal(report.legacyAssets, legacy);
		const entries = new Set(report.files.map(file => file.path));
		assert.equal(entries.has("it/blocked.html"), legacy);
		assert.equal(entries.has("_locales/de/messages.json"), legacy);
		assert.equal(entries.has("fonts/LICENSE"), legacy);
		const readOutput = path => fs.readFileSync(join(output, "extension", path));
		for (const path of ["manifest.json", "blocked.html", "common.js"]) {
			const archived = readOutput(path).toString();
			assert.ok(archived.includes(eol));
			assert.equal(archived.replaceAll(eol, "").includes("\n"), false, path + " has mixed line endings");
		}
		assert.equal(JSON.parse(readOutput("manifest.json")).version, "1.7.9");
		assert.deepEqual(readOutput("icons/leechblock16.png"),
			execFileSync("git", ["show", ref + ":icons/leechblock16.png"], { cwd: root }));
		assert.deepEqual(readOutput(jquery), fs.readFileSync(join(root, jquery)));
	}
});

test("--ref rejects a historical archive that contains jquery-ui", t => {
	const { root, rejects } = fixture(t);
	const git = borrowHistory(t, root);
	if (!git) return;
	const originalTree = git("rev-parse", historicalRef + "^{tree}");
	git("read-tree", originalTree);
	const blob = git("rev-parse", historicalRef + ":LICENSE");
	git("update-index", "--add", "--cacheinfo", "100644," + blob + ",jquery-ui/extra.js");
	// Replace the tree for this disposable repository only. The real ref and
	// ancestry remain intact, so the CLI takes its normal historical path.
	git("replace", originalTree, git("write-tree"));
	rejects(/Historical tree already contains jquery-ui/, "--ref", historicalRef);
});

test("the browser extension override fails fast for invalid directories", t => {
	const root = tempDirectory(t, "browser-override");
	const module = new URL("tests/e2e/lib/extension-under-test.mjs", repository);
	for (const [path, message] of [
		[join(root, "missing"), /LEECHBLOCK_EXTENSION_DIR is not a directory/],
		[root, /LEECHBLOCK_EXTENSION_DIR does not contain manifest\.json/],
	]) {
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", "await import(" + JSON.stringify(module.href) + ")"], {
			encoding: "utf8",
			env: { ...process.env, LEECHBLOCK_EXTENSION_DIR: path },
		});
		assert.equal(result.status, 1, result.stdout + result.stderr);
		assert.match(result.stderr, message);
	}
});

test("rejects allowlisted files unreachable from any extension entry point", t => {
	const { write, rejects } = fixture(t);
	write("stats.html", '<script src="stats.js"></script>');
	write("stats.js", 'const page = "stats.html";');
	rejects(/Unreferenced allowlisted files: stats\.html, stats\.js/);
});

test("excludes rule-descriptor.js without shipping it", t => {
	const { root, write, run } = fixture(t);
	write("rule-descriptor.js", "// descriptor module\n");
	const result = run("--out", "dist/with-descriptor");
	assert.equal(result.status, 0, result.stdout + result.stderr);
	const report = JSON.parse(fs.readFileSync(join(root, "dist", "with-descriptor", "files.json"), "utf8"));
	assert.equal(report.files.some(file => file.path === "rule-descriptor.js"), false);
	assert.equal(fs.existsSync(join(root, "dist", "with-descriptor", "extension", "rule-descriptor.js")), false);
});
