// Where a scene's data comes from. RawSceneSource reads an export folder as render.exe
// writes it (.fo76scene + textures/*.tga); PackedSceneSource (packed.ts) reads the web pack.
import * as THREE from 'three';
import { exportedTextureName, parseFo76Scene, type RawScene, type SceneJson } from './format';
import { decodeTga } from './tga';
import type { TexRole } from './materials';

export interface MeshArrays {
	position: Float32Array;
	normal: Float32Array;
	uv: Float32Array;
	/** RGBA 0..1 as stored (no colour space conversion) */
	color?: Float32Array;
	index: Uint32Array | Uint16Array;
}

export interface TextureOptions {
	role: TexRole;
	repeat: boolean;
	/** material slot (format.ts SLOT) */
	slot?: number;
}

export interface SceneSource {
	readonly id: string;
	readonly json: SceneJson;
	mesh(i: number): MeshArrays;
	texture(i: number, opt: TextureOptions): Promise<THREE.Texture | null>;
	/** A light's gobo (LighBlock.gobo): not among the material textures; sRGB, clamped */
	gobo(path: string): Promise<THREE.Texture | null>;
	/** Paths of textures that were referenced but could not be loaded */
	readonly missing: string[];
	/** Bytes fetched so far (for the stats line) */
	readonly bytesLoaded: number;
	dispose(): void;
}

export interface SourceOptions {
	anisotropy?: number;
	fetch?: typeof fetch;
	onBytes?: (n: number) => void;
}

export const GOBO: TextureOptions = { role: 'color', repeat: false };

export function setupTexture(t: THREE.Texture, opt: TextureOptions, anisotropy: number) {
	t.flipY = false;
	t.wrapS = t.wrapT = opt.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	t.colorSpace = opt.role === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	t.anisotropy = anisotropy;
	t.needsUpdate = true;
}

/** Raw export folder: fo76sceneUrl and textures under <folder>/textures/. */
export class RawSceneSource implements SceneSource {
	readonly missing: string[] = [];
	bytesLoaded = 0;
	private images = new Map<string, Promise<{ data: Uint8Array; width: number; height: number } | null>>();
	private textures = new Map<string, Promise<THREE.Texture | null>>();
	private created: THREE.Texture[] = [];

	private constructor(
		readonly id: string,
		private raw: RawScene,
		private texBase: string,
		private opt: SourceOptions,
	) {}

	get json(): SceneJson {
		return this.raw.json;
	}

	static async load(url: string, opt: SourceOptions = {}): Promise<RawSceneSource> {
		const f = opt.fetch ?? fetch;
		const res = await f(url);
		if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
		const buf = await res.arrayBuffer();
		const base = url.slice(0, url.lastIndexOf('/') + 1);
		const file = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
		const id = file.replace(/\.fo76scene$/i, '');
		const s = new RawSceneSource(id, parseFo76Scene(buf), base + 'textures/', opt);
		s.bytesLoaded += buf.byteLength;
		return s;
	}

	mesh(i: number): MeshArrays {
		const { buffer, binOffset, json } = this.raw;
		const m = json.meshes[i]!;
		const vc = m.vertexCount;
		const f32 = (off: number, n: number) => new Float32Array(buffer.slice(binOffset + off, binOffset + off + n * 4));
		const arrays: MeshArrays = {
			position: f32(m.vertexOffset, vc * 3),
			normal: f32(m.normalOffset, vc * 3),
			uv: f32(m.uvOffset, vc * 2),
			index: new Uint32Array(buffer.slice(binOffset + m.indexOffset, binOffset + m.indexOffset + m.indexCount * 4)),
		};
		if (m.hasColors && m.colorOffset != null) {
			// stored as 0..255 in floats
			const c = f32(m.colorOffset, vc * 4);
			for (let k = 0; k < c.length; k++) c[k]! /= 255;
			arrays.color = c;
		}
		return arrays;
	}

	private image(name: string) {
		let p = this.images.get(name);
		if (!p) {
			p = (async () => {
				const f = this.opt.fetch ?? fetch;
				const res = await f(this.texBase + encodeURIComponent(name));
				if (!res.ok) return null;
				const buf = await res.arrayBuffer();
				this.bytesLoaded += buf.byteLength;
				this.opt.onBytes?.(buf.byteLength);
				return decodeTga(buf);
			})();
			this.images.set(name, p);
		}
		return p;
	}

	texture(i: number, opt: TextureOptions): Promise<THREE.Texture | null> {
		const path = this.raw.json.textures[i];
		return path ? this.load(path, opt) : Promise.resolve(null);
	}

	gobo(path: string) {
		return this.load(path, GOBO);
	}

	private load(path: string, opt: TextureOptions): Promise<THREE.Texture | null> {
		const key = `${path}|${opt.role}|${opt.repeat}`;
		let p = this.textures.get(key);
		if (!p) {
			p = (async () => {
				const name = exportedTextureName(path);
				const img = await this.image(name);
				if (!img) {
					if (!this.missing.includes(path)) this.missing.push(path);
					return null;
				}
				const t = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat, THREE.UnsignedByteType);
				t.generateMipmaps = true;
				t.minFilter = THREE.LinearMipmapLinearFilter;
				t.magFilter = THREE.LinearFilter;
				t.name = name;
				setupTexture(t, opt, this.opt.anisotropy ?? 8);
				this.created.push(t);
				return t;
			})();
			this.textures.set(key, p);
		}
		return p;
	}

	dispose() {
		for (const t of this.created) t.dispose();
		this.created = [];
		this.textures.clear();
		this.images.clear();
	}
}
