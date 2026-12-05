// TGA as render.exe writes it (type 10: RLE, 32-bit, bottom-left origin), plus the
// uncompressed and greyscale variants. Returns RGBA rows top to bottom: exported UVs
// have a top-left origin (like DDS), so textures go to WebGL without flipY.
export interface DecodedImage {
	width: number;
	height: number;
	data: Uint8Array;
}

export function decodeTga(buffer: ArrayBuffer | Uint8Array): DecodedImage {
	const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
	const idLen = b[0]!;
	const cmType = b[1]!;
	const type = b[2]!;
	const w = b[12]! | (b[13]! << 8);
	const h = b[14]! | (b[15]! << 8);
	const bpp = b[16]!;
	const desc = b[17]!;
	if (cmType !== 0 || ![2, 3, 10, 11].includes(type)) throw new Error(`TGA: type ${type}/${cmType} not supported`);
	const bytes = bpp >> 3;
	const gray = type === 3 || type === 11;
	const n = w * h;
	const px = new Uint8Array(n * 4);
	let p = 18 + idLen;

	const put = (i: number, o: number) => {
		const d = i * 4;
		if (gray) {
			px[d] = px[d + 1] = px[d + 2] = b[o]!;
			px[d + 3] = bytes === 2 ? b[o + 1]! : 255;
		} else {
			px[d] = b[o + 2]!;
			px[d + 1] = b[o + 1]!;
			px[d + 2] = b[o]!;
			px[d + 3] = bytes === 4 ? b[o + 3]! : 255;
		}
	};

	// A cut-off file (writer killed) must fail, not decode into a texture of zeros
	const truncated = () => new Error(`TGA: data ends early (${b.length} bytes, ${w}x${h})`);
	if (type >= 9) {
		let i = 0;
		while (i < n) {
			if (p >= b.length) throw truncated();
			const c = b[p++]!;
			const cnt = Math.min((c & 0x7f) + 1, n - i);
			if (c & 0x80) {
				if (p + bytes > b.length) throw truncated();
				for (let k = 0; k < cnt; k++) put(i++, p);
				p += bytes;
			} else {
				if (p + cnt * bytes > b.length) throw truncated();
				for (let k = 0; k < cnt; k++, p += bytes) put(i++, p);
			}
		}
	} else {
		if (p + n * bytes > b.length) throw truncated();
		for (let i = 0; i < n; i++, p += bytes) put(i, p);
	}

	if (!(desc & 0x20)) {
		const row = w * 4;
		const tmp = new Uint8Array(row);
		for (let y = 0; y < h >> 1; y++) {
			const a = y * row;
			const z = (h - 1 - y) * row;
			tmp.set(px.subarray(a, a + row));
			px.copyWithin(a, z, z + row);
			px.set(tmp, z);
		}
	}
	return { width: w, height: h, data: px };
}
