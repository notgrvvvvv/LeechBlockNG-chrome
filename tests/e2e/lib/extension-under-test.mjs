/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at http://mozilla.org/MPL/2.0/. */

import { statSync } from "node:fs";
import { join, resolve } from "node:path";

const directory = process.env.LEECHBLOCK_EXTENSION_DIR;
export const extensionUnderTest = directory ? resolve(directory) : undefined;
if (extensionUnderTest) {
	if (!statSync(extensionUnderTest, { throwIfNoEntry: false })?.isDirectory()) {
		throw new Error("LEECHBLOCK_EXTENSION_DIR is not a directory: " + extensionUnderTest);
	}
	if (!statSync(join(extensionUnderTest, "manifest.json"), { throwIfNoEntry: false })?.isFile()) {
		throw new Error("LEECHBLOCK_EXTENSION_DIR does not contain manifest.json: " + extensionUnderTest);
	}
}
