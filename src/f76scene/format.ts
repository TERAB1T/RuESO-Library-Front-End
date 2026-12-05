// .fo76scene as written by fo76utils render.exe (src/fo76scene_export.cpp).
// Header: 'F76S', version, jsonOffset, jsonSize, binOffset, binSize (u32 LE).
import type { BillboardRecord } from './billboard';

export const SLOT = {
	DIFFUSE: 0,
	NORMAL: 1,
	GLOW: 2,
	GRADIENT: 3,
	ENV_MAP: 4,
	ENV_MASK: 5,
	GLASS_SCRATCH: 6,
	GLASS_DIRT: 7,
	REFL: 8,
	LIGHTING: 9,
} as const;

export interface MaterialFlags {
	twoSided?: boolean;
	isDecal?: boolean;
	isEffect?: boolean;
	falloffEnabled?: boolean;
	falloffAlpha?: boolean;
	falloffColor?: boolean;
	isGlass?: boolean;
	effectPbrSpecular?: boolean;
	castShadows?: boolean;
	isRefraction?: boolean;
	isWater?: boolean;
	isBillboard?: boolean;
	hasGlow?: boolean;
	alphaBlend?: boolean;
	isAdditive?: boolean;
	alphaMask?: boolean;
	alphaTest?: boolean;
	tileU?: boolean;
	tileV?: boolean;
	effectLighting?: boolean;
	hasSpecular?: boolean;
	isTree?: boolean;
	isHair?: boolean;
	skinTint?: boolean;
}

export interface MaterialData {
	name: string;
	type: 'BGSM' | 'BGEM';
	textures: number[];
	flags: MaterialFlags;
	alpha?: number;
	alphaThreshold?: number;
	alphaBlendSrc?: string;
	alphaBlendDst?: string;
	grayscaleColor?: boolean;
	grayscaleAlpha?: boolean;
	gradientMapV?: number;
	envMapScale?: number;
	specularSmoothness?: number;
	// BGSM
	emissiveColor?: number[];
	emissiveScale?: number;
	emitMult?: number;
	emissiveOverridden?: boolean;
	emitEnabled?: boolean;
	adaptiveEmissive?: number[];
	lightingMapHasAlpha?: boolean;
	diffuseHasAlpha?: boolean;
	reflectanceSRGB?: boolean;
	translucency?: boolean;
	translucencyMixAlbedo?: boolean;
	translucencyColor?: number[];
	translucencyScale?: number;
	translucencyTurbulence?: number;
	// BGEM
	baseColor?: number[];
	baseColorScale?: number;
	lightingInfluence?: number;
	falloffParams?: number[];
	emittanceColor?: number[];
	glass?: { fresnelColor?: number[]; refractionScale?: number; blurScale?: number; blurFactor?: number };
}

export interface MeshRecord {
	vertexCount: number;
	indexCount: number;
	vertexOffset: number;
	normalOffset: number;
	uvOffset: number;
	tangentOffset?: number;
	colorOffset?: number;
	hasColors?: boolean;
	indexOffset: number;
	/** the mesh sits under a NiBillboardNode (billboard.ts) */
	billboard?: BillboardRecord;
}

export interface NodeRecord {
	mesh: number;
	material: number;
	name?: string;
}

export interface LighBlock {
	formID?: string;
	flags: number;
	radius?: number;
	falloffExp?: number;
	fov?: number;
	nearClip?: number;
	axes?: number[];
	gobo?: string;
	goboMean?: number;
	goboRadial?: number[];
}

export interface LightRecord {
	x: number;
	y: number;
	z: number;
	r: number;
	g: number;
	b: number;
	dimmer: number;
	fromESM?: boolean;
	geomDist?: number;
	ligh?: LighBlock;
}

export interface SceneJson {
	version?: number;
	textures: string[];
	texSRGB?: boolean[];
	materials: MaterialData[];
	meshes: MeshRecord[];
	nodes: NodeRecord[];
	lights?: LightRecord[];
	transform?: number[];
	npc?: unknown;
}

export interface RawScene {
	json: SceneJson;
	buffer: ArrayBuffer;
	binOffset: number;
}

export function parseFo76Scene(buffer: ArrayBuffer): RawScene {
	if (buffer.byteLength < 24) throw new Error('not a .fo76scene file');
	const dv = new DataView(buffer);
	const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
	if (magic !== 'F76S') throw new Error('not a .fo76scene file');
	const jsonOffset = dv.getUint32(8, true);
	const jsonSize = dv.getUint32(12, true);
	const binOffset = dv.getUint32(16, true);
	const binSize = dv.getUint32(20, true);
	// a cut-off file would otherwise give zero-filled geometry
	if (jsonOffset + jsonSize > binOffset || binOffset + binSize !== buffer.byteLength)
		throw new Error(`.fo76scene: sections do not match the file size (${buffer.byteLength} bytes)`);
	const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, jsonOffset, jsonSize))) as SceneJson;
	return { json, buffer, binOffset };
}

/** textures/<dir>/<name>.dds -> <dir>__<name>.tga, as fo76scene_export.cpp names the exported files. */
export function exportedTextureName(path: string): string {
	const parts = path.split(/[\\/]/);
	let name = parts[parts.length - 1]!;
	if (parts.length > 1) name = parts[parts.length - 2] + '__' + name;
	const dot = name.lastIndexOf('.');
	return (dot >= 0 ? name.slice(0, dot) : name) + '.tga';
}

// Game units (inches) to metres, as in the exporter.
export const GAME_TO_M = 0.9144 / 64;
