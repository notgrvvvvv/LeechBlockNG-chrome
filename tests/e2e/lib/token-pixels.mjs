/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the extension page. Decode PNGs without inserting an image URL or
// changing the page's CSP. The second PNG has the same layout without ink.
export async function readPixels({ visible, background, barePage, unfilled, scale, text, strokes, graphics, grainPatch }) {
	async function decode(encoded) {
		const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
		const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const context = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
		context.drawImage(bitmap, 0, 0);
		bitmap.close();
		const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
		return (x, y) => {
			if (x < 0 || y < 0 || x >= width || y >= height) {
				throw new Error(`Sample (${x}, ${y}) outside ${width} × ${height} PNG`);
			}
			const index = (y * width + x) * 4;
			return [data[index], data[index + 1], data[index + 2]];
		};
	}

	const [pixel, cleanPixel, pagePixel, unfilledPixel] = await Promise.all([
		decode(visible), decode(background), barePage && decode(barePage), unfilled && decode(unfilled),
	]);
	const linear = Array.from({ length: 256 }, (_, channel) => {
		const value = channel / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	const luminance = ([r, g, b]) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
	const distance = (a, b) => a.reduce((sum, channel, index) => sum + (channel - b[index]) ** 2, 0);
	const matchesColor = (a, b) => a.every((channel, index) => Math.abs(channel - b[index]) <= 2);
	const contrast = (a, b) => {
		const left = luminance(a) + 0.05;
		const right = luminance(b) + 0.05;
		return Math.max(left, right) / Math.min(left, right);
	};

	function area({ left, top, right, bottom }, visit, includeEdges = false) {
		const start = includeEdges ? Math.floor : Math.ceil;
		const end = includeEdges ? Math.ceil : Math.floor;
		for (let y = start(top * scale); y < end(bottom * scale); y++) {
			for (let x = start(left * scale); x < end(right * scale); x++) {
				visit(x, y);
			}
		}
	}

	function textRatio({ rect, checkPageBackground }) {
		const neighbours = [];
		area(rect, (x, y) => {
			// Pixels already matching their ink-free sample are around the glyphs.
			const bg = cleanPixel(x, y);
			if (distance(pixel(x, y), bg) === 0) neighbours.push(bg);
		});
		if (!neighbours.length) return { ratio: 1 };
		neighbours.sort((a, b) => luminance(a) - luminance(b));
		const median = neighbours[Math.floor(neighbours.length / 2)];
		let foreground = median;
		let farthest = 0;
		let unexpectedBackground;
		const underGlyphs = new Set();
		area(rect, (x, y) => {
			const ink = pixel(x, y);
			const bg = cleanPixel(x, y);
			if (distance(ink, bg) === 0) return;
			// Allow small RGB rounding differences between rasterizations of the grain.
			if (checkPageBackground && !matchesColor(bg, pagePixel(x, y))) unexpectedBackground ??= bg;
			underGlyphs.add(bg.join(","));
			const difference = distance(ink, median);
			if (difference > farthest) {
				farthest = difference;
				foreground = ink;
			}
		});
		let ratio = contrast(foreground, median);
		for (const rgb of underGlyphs) {
			ratio = Math.min(ratio, contrast(foreground, rgb.split(",").map(Number)));
		}
		return { ratio, unexpectedBackground };
	}

	function strokeRatios({ rect, width, offset, expected, outerOnly, inset = 14 }) {
		let outer = Infinity;
		let inner = Infinity;
		const thickness = width * scale;
		for (const [edge, start, end, inward, horizontal] of [
			[rect.top, rect.left, rect.right, 1, true],
			[rect.bottom, rect.left, rect.right, -1, true],
			[rect.left, rect.top, rect.bottom, 1, false],
			[rect.right, rect.top, rect.bottom, -1, false],
		]) {
			const edgePixel = (edge - inward * offset) * scale - (inward < 0 ? 1 : 0);
			const nearest = Math.round(edgePixel);
			for (let along = Math.ceil((start + inset) * scale); along < (end - inset) * scale; along++) {
				const at = across => horizontal ? pixel(along, across) : pixel(across, along);
				// Find the stroke within one CSS pixel of its computed edge. Fit
				// the full width so sampling starts just outside both sides.
				let first = nearest;
				let error = Infinity;
				for (let candidate = nearest - scale; candidate <= nearest + scale; candidate++) {
					let score = Math.abs(candidate - edgePixel) / 10;
					for (let within = 0; within < thickness; within++) {
						score += distance(at(candidate + inward * within), expected);
					}
					if (score < error) {
						first = candidate;
						error = score;
					}
				}
				const ink = at(first + inward * Math.floor((thickness - 1) / 2));
				if (outerOnly) {
					// Matching fill and border have no internal color boundary.
					// The paint-free comparison locates the first covered pixel,
					// including partial coverage at a fractional box edge.
					let edge = nearest - inward * scale;
					for (let trial = 0; trial <= 2 * scale; trial++, edge += inward) {
						const bg = horizontal ? unfilledPixel(along, edge) : unfilledPixel(edge, along);
						if (distance(at(edge), bg) > 0) break;
					}
					outer = Math.min(outer, contrast(ink, at(edge - inward)));
					continue;
				}
				outer = Math.min(outer, contrast(ink, at(first - inward)));
				inner = Math.min(inner, contrast(ink, at(first + inward * thickness)));
			}
		}
		return { outer: Number.isFinite(outer) ? outer : 1, inner: outerOnly ? null : Number.isFinite(inner) ? inner : 1 };
	}

	function graphicRatio({ rect, ink }) {
		if (!ink) return 1;
		let minimum = Infinity;
		area(rect, (x, y) => {
			const painted = pixel(x, y);
			if (!matchesColor(painted, ink)) return;
			// The ink-free image reveals the surface at this exact pixel, including
			// the card's one-pixel highlight. Nearby rows can have a different color.
			minimum = Math.min(minimum, contrast(painted, cleanPixel(x, y)));
		}, true);
		return Number.isFinite(minimum) ? minimum : 1;
	}

	const grainColors = new Set();
	if (grainPatch) area(grainPatch, (x, y) => grainColors.add(pixel(x, y).join(",")));
	return {
		text: text.map(textRatio),
		strokes: strokes.map(strokeRatios),
		graphics: graphics.map(graphicRatio),
		grainColors: grainColors.size,
	};
}
