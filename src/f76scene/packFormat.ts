// Web pack layout (Fallout Suite SceneViewer/tools/pack.ts writes it, packed.ts reads it):
//   index.json          PackIndex: scenes, tiers
//   s/<id>.f76w         'F76W', u32 version, u32 json length, PackedSceneJson, padding to 4, buffers
//   t/<hash>_<size>.<ext>  one texture at one size (longest side), shared by all scenes
// Geometry is meshoptimizer-encoded (glTF EXT_meshopt_compression modes and filters).
import type { BillboardRecord } from './billboard';
import type { LightRecord, MaterialData, NodeRecord } from './format';

// 2: meshes carry billboard; 3: gobo textures
export const PACK_VERSION = 3;
export const PACK_MAGIC = 'F76W';

export interface PackTier {
	/** largest texture side this tier loads */
	maxTexture: number;
}

export interface PackIndex {
	version: number;
	tiers: Record<string, PackTier>;
	scenes: PackIndexScene[];
}

export interface PackIndexScene {
	id: string;
	file: string;
	name?: string;
	nameEn?: string;
	slug?: string;
	/** bytes a viewer of that tier downloads (scene file + its textures, uncompressed transfer) */
	bytes: Record<string, number>;
}

/** [offset in the buffer section, byte length] */
export type Span = [number, number];

export interface PackedMesh {
	vertexCount: number;
	indexCount: number;
	/** 2 or 4 */
	indexSize: number;
	position: Span;
	/** octahedral, 4 bytes per vertex */
	normal: Span;
	uv: Span;
	/** RGBA8, as stored in the export (0..255) */
	color?: Span;
	index: Span;
	billboard?: BillboardRecord;
}

export interface PackedTexture {
	hash: string;
	ext: string;
	/** native size */
	width: number;
	height: number;
	/** longest sides available, descending */
	sizes: number[];
	/** original game path, for messages */
	path: string;
	/** normal map with x in luma (r = g = b) and y in alpha */
	ga?: boolean;
}

export interface PackedSceneJson {
	version: number;
	id: string;
	/** same indices as the export; null = missing in the export */
	textures: (PackedTexture | null)[];
	texSRGB?: boolean[];
	materials: MaterialData[];
	meshes: PackedMesh[];
	nodes: NodeRecord[];
	lights?: LightRecord[];
	/** the lights' gobo textures by LighBlock.gobo path; absent ones were not exported */
	gobos?: Record<string, PackedTexture>;
	transform?: number[];
	npc?: unknown;
}

/** POSITION and UV: exponential filter, shared exponent per component */
export const POS_STRIDE = 12;
export const UV_STRIDE = 8;
export const NORMAL_STRIDE = 4;

export function sceneFile(id: string) {
	return `s/${id.toLowerCase()}.f76w`;
}

export function textureFile(t: PackedTexture, size: number) {
	return `t/${t.hash}_${size}.${t.ext}`;
}

/** The largest size not above the tier's cap (the smallest one if all are larger). */
export function pickSize(t: PackedTexture, max: number) {
	return t.sizes.find((s) => s <= max) ?? t.sizes[t.sizes.length - 1]!;
}
