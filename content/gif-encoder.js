"use strict";

/**
 * csTimer++ — Lightweight 100% Offline GIF89a Encoder
 *
 * - Builds a crisp 256-color Global Color Table seeded with exact csTimer theme + 6 cube sticker colors
 *   followed by a 6x6x6 uniform RGB cube + grayscale ramp
 * - Uses a fast 15-bit RGB555 LUT for instant frame quantization (~5-10ms per 640x360 frame)
 * - Encodes standard variable-width LZW (9..12 bits) with ClearCode resets and NETSCAPE2.0 infinite loop.
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	function parseHexOrRgb(col) {
		if (!col) return null;
		if (Array.isArray(col) && col.length >= 3) {
			return [col[0] & 255, col[1] & 255, col[2] & 255];
		}
		if (typeof col === 'number') {
			return [(col >> 16) & 255, (col >> 8) & 255, col & 255];
		}
		var s = String(col).trim();
		var hm = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
		if (hm) {
			var h = hm[1];
			if (h.length === 3) {
				return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
			}
			return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
		}
		var rm = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
		if (rm) return [parseInt(rm[1], 10) & 255, parseInt(rm[2], 10) & 255, parseInt(rm[3], 10) & 255];
		return null;
	}

	function buildPalette(seedColors) {
		var pal = new Uint8Array(256 * 3);
		var count = 0;
		var seen = {};
		function addColor(r, g, b) {
			if (count >= 256) return;
			r &= 255; g &= 255; b &= 255;
			var key = (r << 16) | (g << 8) | b;
			if (seen[key]) return;
			seen[key] = 1;
			pal[count * 3] = r;
			pal[count * 3 + 1] = g;
			pal[count * 3 + 2] = b;
			count++;
		}
		// 1) Exact priority colors (csTimer theme + cube stickers + stage timeline colors)
		if (Array.isArray(seedColors)) {
			for (var i = 0; i < seedColors.length && count < 32; i++) {
				var rgb = parseHexOrRgb(seedColors[i]);
				if (rgb) addColor(rgb[0], rgb[1], rgb[2]);
			}
		}
		// 2) 6x6x6 uniform RGB cube (216 colors)
		var steps = [0, 51, 102, 153, 204, 255];
		for (var r = 0; r < 6; r++) {
			for (var g = 0; g < 6; g++) {
				for (var b = 0; b < 6; b++) {
					addColor(steps[r], steps[g], steps[b]);
				}
			}
		}
		// 3) Fill remaining slots with smooth grayscale ramp
		var rem = 256 - count;
		for (var gr = 1; gr <= rem && count < 256; gr++) {
			var v = Math.round((gr / (rem + 1)) * 255);
			addColor(v, v, v);
		}
		return pal;
	}

	var cachedLutPal = null;
	var cachedLut = null;

	function isSamePalette(a, b) {
		if (!a || !b || a.length !== b.length) return false;
		for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
		return true;
	}

	function buildRgb555Lut(pal) {
		if (cachedLut && isSamePalette(cachedLutPal, pal)) return cachedLut;
		var lut = new Uint8Array(32768);
		var palR = new Uint8Array(256);
		var palG = new Uint8Array(256);
		var palB = new Uint8Array(256);
		for (var pi = 0, pj = 0; pi < 256; pi++, pj += 3) {
			palR[pi] = pal[pj];
			palG[pi] = pal[pj + 1];
			palB[pi] = pal[pj + 2];
		}
		var dr2 = new Int32Array(256);
		var drg = new Int32Array(256);
		var prevBest = 0;
		for (var r5 = 0; r5 < 32; r5++) {
			var r = (r5 << 3) | (r5 >> 2);
			for (var i0 = 0; i0 < 256; i0++) {
				var dr0 = r - palR[i0];
				dr2[i0] = (dr0 * dr0) << 1;
			}
			for (var g5 = 0; g5 < 32; g5++) {
				var g = (g5 << 3) | (g5 >> 2);
				var base = (r5 << 10) | (g5 << 5);
				for (var i1 = 0; i1 < 256; i1++) {
					var dg0 = g - palG[i1];
					drg[i1] = dr2[i1] + ((dg0 * dg0) << 2);
				}
				for (var b5 = 0; b5 < 32; b5++) {
					var b = (b5 << 3) | (b5 >> 2);
					var bestIdx = prevBest;
					var dbInit = b - palB[bestIdx];
					var bestDist = drg[bestIdx] + dbInit * dbInit;
					if (bestDist > 0) {
						for (var i = 0; i < 256; i++) {
							var rg = drg[i];
							if (rg > bestDist) continue;
							var db = b - palB[i];
							var d = rg + db * db;
							if (d < bestDist || (d === bestDist && i < bestIdx)) {
								bestDist = d;
								bestIdx = i;
								if (d === 0) break;
							}
						}
					}
					prevBest = bestIdx;
					lut[base | b5] = bestIdx;
				}
			}
		}
		cachedLutPal = pal.slice();
		cachedLut = lut;
		return lut;
	}

	function quantizeRgba(rgba, pixelCount, lut, outIndices) {
		for (var i = 0, p = 0; i < pixelCount; i++, p += 4) {
			var key = ((rgba[p] & 0xf8) << 7) | ((rgba[p + 1] & 0xf8) << 2) | (rgba[p + 2] >> 3);
			outIndices[i] = lut[key];
		}
		return outIndices;
	}

	function createByteWriter(initialCap) {
		var buf = new Uint8Array(initialCap || 65536);
		var pos = 0;
		function ensure(extra) {
			var need = pos + extra;
			if (need <= buf.length) return;
			var nextCap = buf.length;
			while (nextCap < need) nextCap <<= 1;
			var next = new Uint8Array(nextCap);
			next.set(buf.subarray(0, pos));
			buf = next;
		}
		return {
			push1: function (a) { ensure(1); buf[pos++] = a; },
			push2: function (a, b) { ensure(2); buf[pos++] = a; buf[pos++] = b; },
			push3: function (a, b, c) { ensure(3); buf[pos++] = a; buf[pos++] = b; buf[pos++] = c; },
			pushU16: function (v) { ensure(2); buf[pos++] = v & 0xff; buf[pos++] = (v >> 8) & 0xff; },
			pushStr: function (s) {
				ensure(s.length);
				for (var i = 0; i < s.length; i++) buf[pos++] = s.charCodeAt(i);
			},
			pushSlice: function (arr, len) {
				ensure(len);
				buf.set(arr.subarray(0, len), pos);
				pos += len;
			},
			finish: function () { return buf.slice(0, pos); }
		};
	}

	function lzwEncode(indices, minCodeSize, writer, keys, vals, subBlock) {
		var clearCode = 1 << minCodeSize;
		var eoiCode = clearCode + 1;
		var nextCode = eoiCode + 1;
		var codeSize = minCodeSize + 1;
		var maxCode = (1 << codeSize) - 1;

		// Open-addressing hash table for (prefix << 8 | suffix) -> code (size 8192, reused across frames)
		var TABLE_MASK = 8191;
		keys.fill(-1);

		var bitBuf = 0;
		var bitCnt = 0;
		var subLen = 0;

		function flushSubBlock() {
			if (subLen === 0) return;
			writer.push1(subLen);
			writer.pushSlice(subBlock, subLen);
			subLen = 0;
		}

		function emitCode(code) {
			bitBuf |= (code << bitCnt);
			bitCnt += codeSize;
			while (bitCnt >= 8) {
				subBlock[subLen++] = bitBuf & 0xff;
				if (subLen === 255) flushSubBlock();
				bitBuf >>>= 8;
				bitCnt -= 8;
			}
		}

		writer.push1(minCodeSize);
		emitCode(clearCode);

		if (indices.length > 0) {
			var prefix = indices[0];
			for (var i = 1; i < indices.length; i++) {
				var k = indices[i];
				var combined = (prefix << 8) | k;
				var slot = ((combined * 2654435761) >>> 19) & TABLE_MASK;
				var found = -1;
				while (keys[slot] !== -1) {
					if (keys[slot] === combined) { found = vals[slot]; break; }
					slot = (slot + 1) & TABLE_MASK;
				}
				if (found !== -1) {
					prefix = found;
				} else {
					emitCode(prefix);
					if (nextCode < 4096) {
						keys[slot] = combined;
						vals[slot] = nextCode++;
						if (nextCode - 1 > maxCode && codeSize < 12) {
							codeSize++;
							maxCode = (1 << codeSize) - 1;
						}
					} else {
						emitCode(clearCode);
						keys.fill(-1);
						nextCode = eoiCode + 1;
						codeSize = minCodeSize + 1;
						maxCode = (1 << codeSize) - 1;
					}
					prefix = k;
				}
			}
			emitCode(prefix);
		}
		emitCode(eoiCode);
		if (bitCnt > 0) {
			subBlock[subLen++] = bitBuf & 0xff;
		}
		flushSubBlock();
		writer.push1(0); // block terminator
	}

	function encodeGif(width, height, frames, seedColors) {
		var w = width | 0;
		var h = height | 0;
		if (w <= 0 || h <= 0 || !frames || !frames.length) return new Uint8Array(0);

		var pal = buildPalette(seedColors);
		var lut = buildRgb555Lut(pal);
		var writer = createByteWriter(Math.max(65536, frames.length * 8192));

		// GIF89a Header
		writer.pushStr('GIF89a');
		// Logical Screen Descriptor
		writer.pushU16(w);
		writer.pushU16(h);
		writer.push3(0xf7, 0x00, 0x00); // GCT flag=1, color res=7, sort=0, size=7 (256 colors)
		// Global Color Table (768 bytes)
		writer.pushSlice(pal, 768);

		// NETSCAPE2.0 Application Extension (infinite loop)
		writer.push3(0x21, 0xff, 0x0b);
		writer.pushStr('NETSCAPE2.0');
		writer.push3(0x03, 0x01, 0x00);
		writer.push2(0x00, 0x00);

		var pixelCount = w * h;
		var idxBuf = new Uint8Array(pixelCount);
		var lzwKeys = new Int32Array(8192);
		var lzwVals = new Int16Array(8192);
		var lzwSubBlock = new Uint8Array(256);

		for (var fi = 0; fi < frames.length; fi++) {
			var fr = frames[fi];
			var delayCs = Math.max(2, Math.round(fr.delayCs || 12));
			// Graphic Control Extension
			writer.push3(0x21, 0xf9, 0x04);
			writer.push1(0x04); // disposal = 1 (do not dispose)
			writer.pushU16(delayCs);
			writer.push2(0x00, 0x00);
			// Image Descriptor
			writer.push1(0x2c);
			writer.pushU16(0);
			writer.pushU16(0);
			writer.pushU16(w);
			writer.pushU16(h);
			writer.push1(0x00); // no local color table, not interlaced
			// LZW Image Data
			quantizeRgba(fr.rgba, pixelCount, lut, idxBuf);
			lzwEncode(idxBuf, 8, writer, lzwKeys, lzwVals, lzwSubBlock);
		}

		// GIF Trailer
		writer.push1(0x3b);
		return writer.finish();
	}

	CSTPP.gifEncoder = {
		encodeGif: encodeGif,
		buildPalette: buildPalette
	};
})();
