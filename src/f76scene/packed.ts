// Reads the web pack (packFormat.ts): one scene file with meshopt geometry, textures from
// the shared pool at the size the tier allows.
import * as THREE from 'three';
import { MeshoptDecoder } from 'meshoptimizer';
import type { SceneJson } from './format';
import {
	NORMAL_STRIDE,
	PACK_MAGIC,
	PACK_VERSION,
	POS_STRIDE,
	UV_STRIDE,
	pickSize,
	sceneFile,
	textureFile,
	type PackedMesh,
	type PackedTexture,
	type PackedSceneJson,
} from './packFormat';
import { debug } from './tune';
import { GOBO, setupTexture, type MeshArrays, type SceneSource, type SourceOptions, type TextureOptions } from './source';

export type { PackIndex } from './packFormat';

/** Largest texture side per position of the viewer's SD/HD switch (HD: the pack's best). */
export const TEXTURE_SIZE = { sd: 512, hd: 2048 } as const;
export type TextureQuality = keyof typeof TEXTURE_SIZE;

/** Where the switch starts: SD on phones and with data saving, HD elsewhere. */
export function chooseTextureQuality(): TextureQuality {
	const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
	if (nav.connection?.saveData) return 'sd';
	if (!matchMedia('(pointer: coarse)').matches) return 'hd';
	return Math.min(screen.width, screen.height) < 600 ? 'sd' : 'hd';
}

const AVIF_1PX =
	'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAABoAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAibWRhdBIACgc4AAaQENBpMg0ZQmMEwAA0AASQQM1A';
let avif: Promise<boolean> | null = null;
/** The pack's textures are AVIF (Chrome 85, Firefox 93, Safari 16.4). */
export function supportsAvif() {
	avif ??= createImageBitmap(new Blob([Uint8Array.from(atob(AVIF_1PX), (c) => c.charCodeAt(0))], { type: 'image/avif' })).then(
		(b) => (b.close(), true),
		() => false,
	);
	return avif;
}

export class PackedSceneSource implements SceneSource {
	readonly missing: string[] = [];
	bytesLoaded = 0;
	private textures = new Map<string, Promise<THREE.Texture | null>>();
	private blobs = new Map<string, Promise<Blob | null>>();
	private bitmaps = new Map<string, Promise<ImageBitmap | null>>();
	private created: THREE.Texture[] = [];
	readonly json: SceneJson;

	private constructor(
		readonly id: string,
		private pj: PackedSceneJson,
		private bin: Uint8Array,
		private base: string,
		private maxTexture: number,
		private opt: SourceOptions,
	) {
		// build.ts reads texture paths (messages) and each mesh's hasColors (material variant)
		this.json = {
			...pj,
			textures: pj.textures.map((t) => t?.path ?? ''),
			meshes: pj.meshes.map((m) => ({ hasColors: !!m.color, billboard: m.billboard })) as never,
		} as SceneJson;
	}

	/** base: pack root URL ending in '/'; maxTexture: largest texture side to load (see chooseMaxTexture). */
	static async load(base: string, id: string, maxTexture: number, opt: SourceOptions = {}) {
		const file = sceneFile(id);
		const f = opt.fetch ?? fetch;
		const [res] = await Promise.all([f(base + file), MeshoptDecoder.ready]);
		if (res.status === 404) throw new Error(`${id}: no 3D model`);
		if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
		const buf = await res.arrayBuffer();
		const u8 = new Uint8Array(buf);
		if (String.fromCharCode(...u8.subarray(0, 4)) !== PACK_MAGIC) throw new Error(`${file}: not a pack scene`);
		const dv = new DataView(buf);
		// a pack from a newer packer than this reader would be misread silently
		if (buf.byteLength < 12 || dv.getUint32(4, true) !== PACK_VERSION) throw new Error(`${file}: pack version ${buf.byteLength < 12 ? '?' : dv.getUint32(4, true)}, expected ${PACK_VERSION}`);
		const jsonLen = dv.getUint32(8, true);
		const pj = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + jsonLen))) as PackedSceneJson;
		const binStart = 12 + jsonLen + ((4 - ((12 + jsonLen) % 4)) % 4);
		const s = new PackedSceneSource(id, pj, u8.subarray(binStart), base, maxTexture, opt);
		s.bytesLoaded += buf.byteLength;
		return s;
	}

	mesh(i: number): MeshArrays {
		const m = this.pj.meshes[i] as PackedMesh;
		const vc = m.vertexCount;
		const dec = (span: [number, number], count: number, stride: number, mode: 'ATTRIBUTES' | 'TRIANGLES', filter: string) => {
			const out = new Uint8Array(count * stride);
			MeshoptDecoder.decodeGltfBuffer(out, count, stride, this.bin.subarray(span[0], span[0] + span[1]), mode, filter);
			return out;
		};
		const position = new Float32Array(dec(m.position, vc, POS_STRIDE, 'ATTRIBUTES', 'EXPONENTIAL').buffer);
		const uv = new Float32Array(dec(m.uv, vc, UV_STRIDE, 'ATTRIBUTES', 'EXPONENTIAL').buffer);
		const n8 = new Int8Array(dec(m.normal, vc, NORMAL_STRIDE, 'ATTRIBUTES', 'OCTAHEDRAL').buffer);
		const normal = new Float32Array(vc * 3);
		for (let k = 0; k < vc; k++) {
			normal[k * 3] = n8[k * 4]! / 127;
			normal[k * 3 + 1] = n8[k * 4 + 1]! / 127;
			normal[k * 3 + 2] = n8[k * 4 + 2]! / 127;
		}
		const ib = dec(m.index, m.indexCount, m.indexSize, 'TRIANGLES', 'NONE');
		const index = m.indexSize === 4 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer);
		const arrays: MeshArrays = { position, normal, uv, index };
		if (m.color) {
			const c8 = dec(m.color, vc, 4, 'ATTRIBUTES', 'NONE');
			const color = new Float32Array(vc * 4);
			for (let k = 0; k < color.length; k++) color[k] = c8[k]! / 255;
			arrays.color = color;
		}
		return arrays;
	}

	private blob(file: string) {
		let p = this.blobs.get(file);
		if (!p) {
			p = (async () => {
				const f = this.opt.fetch ?? fetch;
				for (let attempt = 0; ; attempt++) {
					try {
						const res = await f(this.base + file);
						if (!res.ok) return null;
						const blob = await res.blob();
						this.bytesLoaded += blob.size;
						this.opt.onBytes?.(blob.size);
						return blob;
					} catch (e) {
						if (attempt >= 1) {
							console.warn(`${file}:`, e);
							return null;
						}
					}
				}
			})();
			this.blobs.set(file, p);
		}
		return p;
	}

	private bitmap(file: string) {
		let p = this.bitmaps.get(file);
		if (!p) {
			// a texture that fails to load or decode is reported missing; the model still shows
			p = (async () => {
				const blob = await this.blob(file);
				if (!blob) return null;
				try {
					return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
				} catch (e) {
					console.warn(`${file}:`, e);
					return null;
				}
			})();
			this.bitmaps.set(file, p);
		}
		return p;
	}

	/** Downloads every texture the viewer will ask for, without decoding: decoded bitmaps would
	 *  hold memory for a model that may never be opened. */
	prefetch() {
		for (const t of [...this.pj.textures, ...Object.values(this.pj.gobos ?? {})])
			if (t) void this.blob(textureFile(t, pickSize(t, this.maxTexture)));
	}

	texture(i: number, opt: TextureOptions): Promise<THREE.Texture | null> {
		const t = this.pj.textures[i];
		if (!t) {
			const path = this.json.textures[i];
			if (path && !this.missing.includes(path)) this.missing.push(path);
			return Promise.resolve(null);
		}
		return this.load(`${i}|${opt.role}|${opt.repeat}`, t, opt);
	}

	gobo(path: string) {
		const t = this.pj.gobos?.[path];
		return t ? this.load('gobo|' + path, t, GOBO) : Promise.resolve(null);
	}

	private load(key: string, t: PackedTexture, opt: TextureOptions): Promise<THREE.Texture | null> {
		let p = this.textures.get(key);
		if (!p) {
			p = (async () => {
				const cap = Math.min(this.maxTexture, (opt.slot != null && debug.texCap.get(opt.slot)) || Infinity);
				const bmp = await this.bitmap(textureFile(t, pickSize(t, cap)));
				if (!bmp) {
					if (!this.missing.includes(t.path)) this.missing.push(t.path);
					return null;
				}
				const tex = new THREE.Texture(bmp);
				tex.generateMipmaps = true;
				tex.minFilter = THREE.LinearMipmapLinearFilter;
				tex.magFilter = THREE.LinearFilter;
				tex.name = t.path;
				if (t.ga) tex.userData.fo76NormalGA = true;
				setupTexture(tex, opt, this.opt.anisotropy ?? 8);
				this.created.push(tex);
				return tex;
			})();
			this.textures.set(key, p);
		}
		return p;
	}

	dispose() {
		for (const t of this.created) t.dispose();
		this.created = [];
		this.textures.clear();
		for (const p of this.bitmaps.values()) void p.then((b) => b?.close());
		this.bitmaps.clear();
		this.blobs.clear();
	}
}
