/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { posix } from "node:path";
import { pageFiles, themeFiles, themeScripts } from "./package-policy.mjs";

function isExternal(url) {
	return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url);
}

function resourcePath(owner, url) {
	const resource = url.trim().split(/[?#]/, 1)[0];
	if (!resource || isExternal(resource)) return undefined;
	let decoded;
	try {
		decoded = decodeURIComponent(resource).replaceAll("\\", "/");
	} catch (error) {
		throw new Error(owner + ": invalid percent encoding in resource URL " + url, { cause: error });
	}
	const path = decoded.startsWith("/") ? posix.normalize(decoded.slice(1))
		: posix.join(posix.dirname(owner), decoded);
	if (path === ".." || path.startsWith("../") || path.startsWith("/")) {
		throw new Error(owner + ": resource escapes the package: " + url);
	}
	return path;
}

function manifestReferences(manifest) {
	const paths = [];
	const add = (...values) => paths.push(...values.filter(value => typeof value === "string"));
	const icons = value => add(...(typeof value === "string" ? [value] : Object.values(value ?? {})));
	icons(manifest.icons);
	for (const action of [manifest.action, manifest.browser_action, manifest.page_action]) {
		icons(action?.default_icon);
		add(action?.default_popup);
	}
	const background = manifest.background;
	add(background?.service_worker, background?.page, ...(background?.scripts ?? []));
	for (const script of manifest.content_scripts ?? []) add(...(script.js ?? []), ...(script.css ?? []));
	add(manifest.options_page, manifest.options_ui?.page, manifest.devtools_page, manifest.side_panel?.default_path);
	add(...Object.values(manifest.chrome_url_overrides ?? {}), ...(manifest.sandbox?.pages ?? []));
	add(...Object.values(manifest.theme?.images ?? {}).flat());
	for (const rules of manifest.declarative_net_request?.rule_resources ?? []) add(rules.path);
	return paths;
}

function webResources(manifest) {
	return (manifest.web_accessible_resources ?? []).flatMap(entry =>
		typeof entry === "string" ? [entry] : entry.resources ?? []);
}

function cssReferences(css) {
	const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const urls = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)|@import\s+(?:"([^"]+)"|'([^']+)')/gi;
	return Array.from(uncommented.matchAll(urls), match => match.slice(1).find(value => value !== undefined));
}

function htmlReferences(html) {
	const urls = [];
	const uncommented = html.replace(/<!--[\s\S]*?-->/g, "");
	for (const [, style] of uncommented.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
		urls.push(...cssReferences(style));
	}
	const tags = /<[a-z][\w:-]*\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
	const attributes = /\s([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
	for (const [, tag] of uncommented.matchAll(tags)) {
		for (const [, name, double, single, bare] of tag.matchAll(attributes)) {
			const value = double ?? single ?? bare;
			if (value === undefined) continue;
			if (/^(?:src|href)$/i.test(name)) urls.push(value.replaceAll("&amp;", "&"));
			if (name.toLowerCase() === "style") urls.push(...cssReferences(value));
		}
	}
	return urls;
}

const jsPath = /^(?:[\w@%+./-]*\/[\w@%+.-]+\.[a-z][\w-]*|[\w@%+.-]+\.(?:html?|css|[cm]?js|json|map|svg|ico|png|jpe?g|gif|webp|avif|bmp|woff2?|ttf|otf|wasm|txt|xml|pdf|mp[34]|webm))(?:[?#].*)?$/i;
const pathCalls = new Set(["getURL", "importScripts", "openExtensionPage"]);
const controlHeads = new Set(["if", "while", "for", "with", "switch", "catch"]);
const blockHeads = new Set(["control)", "declaration)", ";", "{", "block}", "else", "try", "finally", "do", "catch"]);
const expressionKeywords = new Set(["await", "case", "delete", "do", "else", "in", "instanceof", "new", "of",
	"return", "throw", "typeof", "void", "yield"]);

function regexpEnd(source, start) {
	let inClass = false;
	for (let cursor = start + 1; cursor < source.length; cursor++) {
		const character = source[cursor];
		if (/[\r\n\u2028\u2029]/.test(character)) break;
		if (character === "\\") cursor++;
		else if (character === "[") inClass = true;
		else if (character === "]") inClass = false;
		else if (character === "/" && !inClass) {
			while (/[a-z]/i.test(source[cursor + 1] ?? "")) cursor++;
			return cursor + 1;
		}
	}
	return start;
}

export function jsReferences(source, owner) {
	const urls = [];
	const whitespace = /\s+/y;
	const lineComment = /\/\/[^\r\n\u2028\u2029]*/y;
	const word = /[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*|(?:\d|\.\d)[\w.]*/uy;
	let usesThemes = false;
	let cursor = 0;

	function add(value, call) {
		if (!value || isExternal(value)) return;
		if (value === "/themes/" && themeScripts.includes(owner)) usesThemes = true;
		if (!call && !jsPath.test(value)) return;
		urls.push(call && call !== "importScripts" ? "/" + value.replace(/^\//, "") : value);
	}

	function scanLiteral(quote, call) {
		const start = ++cursor;
		let interpolated = false;
		while (cursor < source.length) {
			const character = source[cursor++];
			if (character === "\\") {
				cursor++;
			} else if (character === quote) {
				if (!interpolated) add(source.slice(start, cursor - 1), call);
				return;
			} else if (quote === "`" && character === "$" && source[cursor] === "{") {
				// A substitution in the query or fragment leaves the path static.
				const prefix = source.slice(start, cursor - 1);
				if (!interpolated && /[?#]/.test(prefix)) add(prefix, call);
				interpolated = true;
				cursor++;
				scanCode(true);
			}
		}
	}

	function scanCode(interpolation = false) {
		const parens = [];
		const braces = [];
		let previous = interpolation ? "" : "block}";
		let beforePrevious = "";
		let functionHead;
		let call;
		let canStartRegexp = true;
		while (cursor < source.length) {
			const character = source[cursor];
			const pair = source.slice(cursor, cursor + 2);
			whitespace.lastIndex = lineComment.lastIndex = word.lastIndex = cursor;
			if (whitespace.test(source)) {
				cursor = whitespace.lastIndex;
				continue;
			}
			if (pair === "//") {
				lineComment.test(source);
				cursor = lineComment.lastIndex;
				continue;
			}
			if (pair === "/*") {
				const end = source.indexOf("*/", cursor + 2);
				cursor = end === -1 ? source.length : end + 2;
				continue;
			}

			let token = character;
			let startsRegexp = false;
			const match = word.exec(source);
			const regexEnd = character === "/" && canStartRegexp ? regexpEnd(source, cursor) : cursor;
			if (regexEnd > cursor) {
				cursor = regexEnd;
			} else if (character === '"' || character === "'" || character === "`") {
				scanLiteral(character, previous === "(" ? call : undefined);
			} else if (match) {
				[token] = match;
				cursor = word.lastIndex;
				const afterDot = previous === "." || previous === "?.";
				startsRegexp = !afterDot && expressionKeywords.has(token);
				if (token === "function" && !afterDot) {
					const context = previous === "async" ? beforePrevious : previous;
					functionHead = blockHeads.has(context) || context === "export" || context === "default"
						? "declaration)" : ")";
				}
			} else {
				if (source.startsWith("...", cursor)) token = "...";
				else if (["++", "--", "?.", "=>"].includes(pair)) token = pair;
				cursor += token.length;
				if (token !== "(" && token !== "*") functionHead = undefined;
				switch (token) {
				case "(": {
					// A control header opens a statement. Calls and grouped
					// expressions can instead be followed by division.
					const method = beforePrevious === "." || beforePrevious === "?.";
					const control = !method && (controlHeads.has(previous) || (beforePrevious === "for" && previous === "await"));
					parens.push(functionHead ?? (control ? "control)" : ")"));
					functionHead = undefined;
					call = pathCalls.has(previous) ? previous : undefined;
					startsRegexp = true;
					break;
				}
				case ")":
					token = parens.pop() ?? token;
					startsRegexp = token === "control)";
					break;
				case "{":
					braces.push(blockHeads.has(previous));
					startsRegexp = true;
					break;
				case "}":
					if (interpolation && !braces.length) return;
					if (braces.pop()) {
						token = "block}";
						startsRegexp = true;
					}
					break;
				case "++":
				case "--":
					startsRegexp = canStartRegexp;
					break;
				default:
					startsRegexp = !["]", ".", "?."].includes(token);
				}
			}
			beforePrevious = previous;
			previous = token;
			canStartRegexp = startsRegexp;
		}
	}

	scanCode();
	if (!usesThemes) return urls;
	// Theme setters join the fallback to /themes/ at runtime.
	return [...urls.filter(value => value !== "default.css"), ...themeFiles.map(file => "/" + file)];
}

export function checkResources(files, manifest, catalogs, intentionalFiles, legacyLocalization) {
	const edges = new Map();
	for (const [file, contents] of files) {
		let urls = [];
		const webAccessible = file === "manifest.json" ? webResources(manifest) : [];
		if (file === "manifest.json") urls = manifestReferences(manifest);
		if (file.endsWith(".html")) urls = htmlReferences(contents.toString("utf8"));
		if (file.endsWith(".css")) urls = cssReferences(contents.toString("utf8"));
		if (/\.[cm]?js$/.test(file)) urls = jsReferences(contents.toString("utf8"), file);
		if (catalogs.has(file)) {
			const locale = file.split("/")[1];
			const localePath = catalogs.get(file).localePath?.message;
			if (legacyLocalization && localePath === "/" + locale + "/") {
				urls = pageFiles.map(page => localePath + page);
			} else if (localePath !== "/") {
				throw new Error(file + ": unexpected localePath " + JSON.stringify(localePath));
			}
		}
		const references = new Set();
		for (const url of [...urls, ...webAccessible]) {
			const path = resourcePath(file, url);
			if (!path && file === "manifest.json") throw new Error(file + ": expected a packaged resource path: " + url);
			if (!path) continue;
			// Chrome Web Store resource patterns use asterisks. They must match
			// an allowlisted file and cannot bring additional files into the ZIP.
			const pattern = webAccessible.includes(url) && path.includes("*")
				? new RegExp("^" + path.split("*").map(part => part.replace(/[|\\{}()[\]^$+?.]/g, "\\$&")).join(".*") + "$")
				: undefined;
			const matches = pattern ? [...files.keys()].filter(candidate => pattern.test(candidate))
				: files.has(path) ? [path] : [];
			if (!matches.length) throw new Error(file + ": missing referenced resource " + path + " from package");
			for (const match of matches) references.add(match);
		}
		edges.set(file, references);
	}

	// Starting from Chrome's entry points also detects orphaned groups of
	// files that reference one another but never load from the extension.
	const reachable = new Set(["manifest.json", ...catalogs.keys(), ...intentionalFiles]);
	for (const file of reachable) {
		for (const target of edges.get(file)) reachable.add(target);
	}
	const unused = [...files.keys()].filter(file => !reachable.has(file));
	if (unused.length) throw new Error("Unreferenced allowlisted files: " + unused.join(", "));
}
