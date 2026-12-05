// FO76 materials for three.js. The reference is the Blender importer
// (fo76utils/fo76import/materials.py, effects.py; formulas in fo76utils/MATERIALS.md):
// its node graphs are reduced here to a "recipe" (multipliers and switches) computed in JS
// and one shared patch of MeshStandardMaterial. Everything is rendered linear into an HDR
// target; tone mapping is a separate pass (studio.ts), so additive and multiplicative
// blending happen in linear light, as in EEVEE.
import * as THREE from 'three';
import { ssaoUniforms, type SsaoCut } from './ssao';
import { debug, tune } from './tune';
import { SLOT, type MaterialData } from './format';
import {
	ADDITIVE_BG_SCALE,
	ALPHA_TEST_FORCE,
	BCS_LINEAR_MATERIALS,
	CAST_SHADOWS_FORCE,
	EFFECT_CUBEMAP_SCENE_REFLECT,
	EXCLUDED_EMISSION,
	EYE_REFLECTION_SCALE,
	FORCE_DITHERED,
	HIDDEN_MATERIALS,
	MATERIAL_SPEC_SCALE,
	TWO_SIDED_KEEP_BLENDED,
	VC_IGNORE_MATERIALS,
	additiveLinearColorOverride,
	bgsmEmissionColorOverride,
	effectBaseColorOverride,
} from './exceptions';

export type TexRole = 'color' | 'data';
/** texture index in the scene, its role, and the material slot it fills */
export type TextureGetter = (index: number, role: TexRole, slot: number) => Promise<THREE.Texture | null>;

export interface MaterialContext {
	formId: string;
	hasColors: boolean;
	isTree?: boolean;
	texture: TextureGetter;
}

export interface BuiltMaterial {
	/** Rendered in this order on the same geometry (glass: background multiply, then colour). */
	passes: THREE.Material[];
	castShadow: boolean;
	depthMaterial?: THREE.Material;
	kind: RenderKind;
}

type RenderKind = 'opaque' | 'blend' | 'additive' | 'multiply' | 'glass';

// config.py values the formulas depend on
const BGSM_EMISSIVE_CAP = 4.0;
const ADAPTIVE_EMISSIVE_EXPOSURE = 1.0;
const LMAP_ALPHA_EMIT_STRENGTH = 1.0;
const WORLD_REFLECTION_SCALE = 0.75;
const GLASS_ADAPTIVE_SCALE = 1.0;
const GLASS_ADDITIVE_BG_SCALE = 1.0;

export const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const gammaScale = (x: number) => (x > 0 ? Math.pow(x, 2.2) : x);
const v3 = (r: number, g: number, b: number) => new THREE.Vector3(r, g, b);

/** binio.bcs_in_gamma */
function bcsInGamma(md: MaterialData): boolean {
	if (md.grayscaleColor) return false;
	const name = md.name.replace(/\\/g, '/').toLowerCase();
	if (BCS_LINEAR_MATERIALS.some((k) => name.endsWith(k))) return false;
	const f = md.flags;
	return !!f.isEffect && (!!f.isAdditive || !f.effectLighting);
}

const MODE = { opaque: 0, blend: 0, additive: 1, multiply: 2, glassBg: 3, glassColor: 4 } as const;

/**
 * Alpha of a custom-blended pass as coverage (the shader's alpha over what is behind), for the
 * transparent snapshot; the colour factors stay as they are. With the colour factors on alpha
 * too, One/One added a whole 1: glass over the empty background came out opaque black.
 */
function coverAlpha(m: THREE.Material) {
	m.blendSrcAlpha = THREE.OneFactor;
	m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
}

interface Recipe {
	defines: Record<string, string | number>;
	uniforms: Record<string, THREE.IUniform>;
	kind: RenderKind;
	side: THREE.Side;
	alphaTest: number;
	castShadow: boolean;
	depthWrite: boolean;
	decal: boolean;
	bgScale: number;
	additiveGlass: boolean;
	/** alpha cut of an opaque material, for the SSAO pre-pass (ssao.ts) */
	cut?: SsaoCut;
}

export async function buildMaterial(src: MaterialData, ctx: MaterialContext): Promise<BuiltMaterial | null> {
	let md = src;
	const lname = md.name.toLowerCase();
	let flags = md.flags;
	let hasColors = ctx.hasColors;
	if (hasColors && VC_IGNORE_MATERIALS.some((k) => lname.includes(k))) hasColors = false;
	for (const [key, thr] of Object.entries(ALPHA_TEST_FORCE)) {
		if (lname.includes(key) && !flags.alphaTest) {
			flags = { ...flags, alphaTest: true, alphaMask: !flags.alphaBlend };
			md = { ...md, flags, alphaThreshold: thr };
			break;
		}
	}
	if (HIDDEN_MATERIALS.some((k) => lname.includes(k))) return null;
	// refraction-only shapes distort the screen behind them and have no colour of their own
	if (flags.isRefraction && !flags.isGlass && !flags.isWater) return null;

	const isEffect = !!flags.isEffect;
	const additive = !!flags.isAdditive;

	// embedded effect: transparency is baseColor.a
	const bcA = isEffect ? ((md.baseColor ?? [1, 1, 1, 1])[3] ?? 1) : 1;
	if (bcA > 0 && bcA < 1) md = { ...md, alpha: (md.alpha ?? 1) * bcA };
	// lit effects: alpha squared (EFFECT_ALPHA_SQUARED = "lit")
	{
		const a = md.alpha ?? 1;
		if (flags.effectLighting && isEffect && !additive && !flags.isGlass && a > 0 && a < 1) md = { ...md, alpha: a * a };
	}

	const tx = async (slot: number, role: TexRole) => {
		const i = md.textures[slot] ?? -1;
		return i >= 0 ? ctx.texture(i, role, slot) : null;
	};
	const [diffuse, normal, lmap, refl, glow, gradient, env, envMask, scratch, dirt] = await Promise.all([
		tx(SLOT.DIFFUSE, 'color'),
		tx(SLOT.NORMAL, 'data'),
		isEffect ? null : tx(SLOT.LIGHTING, 'data'),
		isEffect ? null : tx(SLOT.REFL, md.reflectanceSRGB === false ? 'data' : 'color'),
		flags.hasGlow ? tx(SLOT.GLOW, 'color') : null,
		md.grayscaleColor || md.grayscaleAlpha ? tx(SLOT.GRADIENT, 'color') : null,
		isEffect ? tx(SLOT.ENV_MAP, 'color') : null,
		isEffect ? tx(SLOT.ENV_MASK, 'data') : null,
		isEffect && flags.isGlass ? tx(SLOT.GLASS_SCRATCH, 'data') : null,
		isEffect && flags.isGlass ? tx(SLOT.GLASS_DIRT, 'color') : null,
	]);
	if (gradient) gradient.wrapS = gradient.wrapT = THREE.ClampToEdgeWrapping;

	const r = recipe(md, ctx.formId, hasColors, !!ctx.isTree, {
		diffuse,
		normal,
		lmap,
		refl,
		glow,
		gradient,
		env,
		envMask,
		scratch,
		dirt,
	});

	const make = (mode: number) => {
		const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
		m.name = md.name;
		m.side = r.side;
		m.vertexColors = hasColors;
		m.normalMap = normal;
		m.defines = { ...r.defines, USE_UV: '', FO76_MODE: mode };
		if (normal) m.defines.USE_PACKED_NORMALMAP = '';
		if (normal?.userData.fo76NormalGA) m.defines.FO76_NORMAL_GA = '';
		m.alphaTest = r.alphaTest;
		if (r.decal) {
			m.polygonOffset = true;
			m.polygonOffsetFactor = -1;
			m.polygonOffsetUnits = -1;
		}
		const uniforms = r.uniforms;
		m.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, uniforms, ssaoUniforms);
			patchShader(shader);
		};
		m.customProgramCacheKey = () => 'fo76:' + JSON.stringify(m.defines);
		return m;
	};

	const passes: THREE.Material[] = [];
	switch (r.kind) {
		case 'opaque': {
			const m = make(MODE.opaque);
			m.defines!.FO76_SSAO = '';
			if (r.cut) m.userData.fo76Cut = r.cut;
			passes.push(m);
			break;
		}
		case 'blend': {
			const m = make(MODE.blend);
			m.transparent = true;
			m.depthWrite = r.depthWrite;
			passes.push(m);
			break;
		}
		case 'additive': {
			const m = make(MODE.additive);
			m.transparent = true;
			m.depthWrite = false;
			m.blending = THREE.CustomBlending;
			m.blendEquation = THREE.AddEquation;
			m.blendSrc = THREE.OneFactor;
			if (r.bgScale !== 1) {
				m.blendDst = THREE.ConstantColorFactor;
				m.blendColor = new THREE.Color(r.bgScale, r.bgScale, r.bgScale);
			} else m.blendDst = THREE.OneFactor;
			coverAlpha(m);
			passes.push(m);
			break;
		}
		case 'multiply': {
			const m = make(MODE.multiply);
			m.transparent = true;
			m.depthWrite = false;
			m.blending = THREE.CustomBlending;
			m.blendEquation = THREE.AddEquation;
			m.blendSrc = THREE.ZeroFactor;
			m.blendDst = THREE.SrcColorFactor;
			passes.push(m);
			break;
		}
		case 'glass': {
			// out = background × K + colour: a multiplicative pass, then an additive one
			const bg = make(MODE.glassBg);
			bg.transparent = true;
			bg.depthWrite = false;
			bg.blending = THREE.CustomBlending;
			bg.blendEquation = THREE.AddEquation;
			bg.blendSrc = THREE.ZeroFactor;
			bg.blendDst = THREE.SrcColorFactor;
			coverAlpha(bg);
			const col = make(MODE.glassColor);
			col.transparent = true;
			col.depthWrite = false;
			col.blending = THREE.CustomBlending;
			col.blendEquation = THREE.AddEquation;
			col.blendSrc = THREE.OneFactor;
			col.blendDst = THREE.OneFactor;
			col.blendSrcAlpha = THREE.ZeroFactor;
			col.blendDstAlpha = THREE.OneFactor;
			passes.push(bg, col);
			break;
		}
	}

	let depthMaterial: THREE.Material | undefined;
	if (r.castShadow && r.alphaTest > 0 && diffuse) {
		depthMaterial = new THREE.MeshDepthMaterial({
			depthPacking: THREE.RGBADepthPacking,
			map: diffuse,
			alphaTest: r.alphaTest,
			side: r.side,
		});
	}
	return { passes, castShadow: r.castShadow, depthMaterial, kind: r.kind };
}

interface Texs {
	diffuse: THREE.Texture | null;
	normal: THREE.Texture | null;
	lmap: THREE.Texture | null;
	refl: THREE.Texture | null;
	glow: THREE.Texture | null;
	gradient: THREE.Texture | null;
	env: THREE.Texture | null;
	envMask: THREE.Texture | null;
	scratch: THREE.Texture | null;
	dirt: THREE.Texture | null;
}

function recipe(md: MaterialData, formId: string, hasColors: boolean, isTree: boolean, t: Texs): Recipe {
	const f = md.flags;
	const isEffect = !!f.isEffect;
	const additive = !!f.isAdditive;
	const lname = md.name.toLowerCase();
	const defines: Record<string, string | number> = {};
	const U: Record<string, THREE.IUniform> = {};
	const set = (name: string, value: unknown) => (U[name] = { value });

	// ── colour c (materials._build_diffuse) ────────────────────────────────
	const hasDiffuse = !!t.diffuse;
	const palette = !!(t.gradient && md.grayscaleColor && hasDiffuse);
	if (hasDiffuse) {
		defines.FO76_DIFFUSE = '';
		set('fo76Diffuse', t.diffuse);
	}
	if (hasColors) defines.FO76_VC = '';
	const vcAlpha = hasColors && !isTree;
	if (palette) {
		defines.FO76_PALETTE = '';
		set('fo76Palette', t.gradient);
	} else if (hasDiffuse && hasColors) defines.FO76_VC_POW = '';
	else if (!hasDiffuse && isEffect && hasColors) defines.FO76_VC_RAW = '';
	// linked colour source: without one Principled keeps its default 0.8 grey
	const cLinked = hasDiffuse || (isEffect && hasColors);

	// palette row: v = A + B × (vertex red) × (falloff)
	const gmv = md.gradientMapV ?? 0.5;
	let palA = 0;
	let palB = 0;
	if (palette && !isEffect) {
		if (hasColors) {
			palA = gmv - 1;
			palB = 1;
		} else palA = gmv;
	}

	// ── falloff (effects._build_falloff) ───────────────────────────────────
	const falloff = isEffect && !!f.falloffEnabled;
	if (falloff) {
		defines.FO76_FALLOFF = '';
		const fp = md.falloffParams ?? [0, 1, 0, 1];
		// smoothstep from |n·v| = x (start) to y (stop), result lerped from z to w
		let lo = fp[0]!,
			hi = fp[1]!,
			z = fp[2]!,
			w = fp[3]!;
		if (hi > lo + 1e-6) {
			/* as is */
		} else if (lo > hi + 1e-6) {
			[lo, hi] = [hi, lo];
			[z, w] = [w, z];
		} else {
			// equal angles: the importer takes the middle (FALLOFF_EQUAL_ANGLES_ENGINE off)
			lo = 0;
			hi = 1;
			z = w = z + (w - z) * 0.5;
		}
		set('fo76Falloff', new THREE.Vector4(lo, hi, z, w));
	}

	// ── alpha (materials._build_alpha) ─────────────────────────────────────
	let threshold = md.alphaThreshold ?? 0;
	if (Math.abs(threshold - 1.003922) < 1e-5) threshold = 0;
	const alphaTest = !!f.alphaTest;
	const alphaBlend = !!f.alphaBlend;
	let alphaSrc = 0; // 0 none, 1 texture × vertex, 2 vertex only, 3 palette
	let alphaLinked = false;
	let clip = false;
	let clipPreserve = false;
	if (md.grayscaleAlpha && hasDiffuse && t.gradient) {
		alphaSrc = 3;
		alphaLinked = true;
		set('fo76Palette', t.gradient);
		if (alphaTest && threshold > 0) {
			clip = true;
			clipPreserve = alphaBlend;
		}
		defines.FO76_PAL_ALPHA_VC = vcAlpha ? 1 : 0;
		defines.FO76_PAL_ALPHA_FALLOFF = falloff && isEffect ? 1 : 0;
	} else if (!hasDiffuse) {
		if (vcAlpha) {
			alphaSrc = 2;
			alphaLinked = true;
		}
	} else if (alphaTest) {
		alphaSrc = 1;
		alphaLinked = true;
		if (threshold > 0) {
			clip = true;
			clipPreserve = alphaBlend;
		}
	} else if (alphaBlend) {
		alphaSrc = 1;
		alphaLinked = true;
	}
	defines.FO76_ALPHA_SRC = alphaSrc;
	if (alphaSrc === 1 && vcAlpha) defines.FO76_ALPHA_VC = '';
	if (clip) {
		defines.FO76_CLIP = '';
		if (clipPreserve) defines.FO76_CLIP_PRESERVE = '';
		set('fo76Thr', threshold);
	}
	if (falloff && (f.falloffAlpha ?? true)) {
		defines.FO76_FALLOFF_ALPHA = '';
		alphaLinked = true;
	}
	let overall = md.alpha ?? 1;
	if (overall === 0) overall = 1;
	let alphaMul = 1;
	if (overall < 1 || (additive && overall > 1)) {
		alphaMul = overall;
		alphaLinked = true;
	}
	set('fo76AlphaMul', alphaMul);

	// ── render method (materials.build_material) ───────────────────────────
	const hasRealAlpha = (md.diffuseHasAlpha ?? true) || hasColors || !!f.falloffEnabled || (md.alpha ?? 1) < 1 || !!md.grayscaleAlpha;
	let blended = (alphaBlend && hasRealAlpha) || !!f.isDecal || additive;
	const forcedDither = FORCE_DITHERED.some((k) => lname.includes(k));
	if (forcedDither) blended = false;
	const twoSided = !!f.twoSided;
	// two-sided transparent → DITHERED in Blender (depth-correct): here blended with depth writes
	let depthWrite = false;
	if (blended && twoSided && !additive && !TWO_SIDED_KEEP_BLENDED.some((k) => lname.includes(k))) depthWrite = true;
	// DITHERED with a soft alpha (no clip): EEVEE averages the dither into translucency, a 0.5 cut
	// erased it (light beams of the chem lab 0x0091c628, alpha mostly below 0.5)
	if (!blended && !forcedDither && alphaLinked && !clip) {
		blended = true;
		depthWrite = true;
	}
	const multiply = alphaBlend && md.alphaBlendSrc === 'DEST_COLOR' && md.alphaBlendDst === 'ZERO';
	const glass = isEffect && !!f.isGlass && !f.effectLighting;
	let kind: RenderKind = glass ? 'glass' : multiply ? 'multiply' : additive ? 'additive' : blended ? 'blend' : 'opaque';

	let castShadow = f.castShadows !== false || CAST_SHADOWS_FORCE.some((k) => lname.includes(k));
	if (kind !== 'opaque') castShadow = false;

	// ── base, emission, specular ───────────────────────────────────────────
	let cMul = v3(1, 1, 1); // colour c × cMul (tint, default grey)
	let baseMul = v3(1, 1, 1);
	let emitMul = v3(0, 0, 0); // emission += c × emitMul
	let emitAdd = v3(0, 0, 0); // emission += const
	let glowMul = v3(0, 0, 0);
	let emitBaseMul = 0; // BGSM: emission += base (after AO) × k
	let emitLMask = false;
	let f0Scale = 1;
	let falloffColor = false;
	let envScale = 0;
	let effectSpec = false;
	const bgScale = ADDITIVE_BG_SCALE[formId] ?? 1;

	if (!cLinked && !isEffect) cMul = v3(0.8, 0.8, 0.8);

	if (!isEffect) {
		// BGSM: _l, _r (materials._spec_group)
		if (t.lmap) {
			defines.FO76_LMAP = '';
			set('fo76Lmap', t.lmap);
			if (md.lightingMapHasAlpha) defines.FO76_LMAP_MASK = '';
		}
		if (t.refl) {
			defines.FO76_REFL = '';
			set('fo76Refl', t.refl);
			if (md.reflectanceSRGB === false) defines.FO76_REFL_MONO = '';
		}
		const base = lname.split('/').pop() ?? '';
		if (base.includes('eyes') && !base.includes('lash')) f0Scale *= EYE_REFLECTION_SCALE;
		const low = md.name.replace(/\\/g, '/').toLowerCase();
		for (const [k, s] of Object.entries(MATERIAL_SPEC_SCALE)) if (low.endsWith(k)) f0Scale *= s;
		effectSpec = true;

		// emission (materials._build_emissive_bgsm)
		const ecOverride = bgsmEmissionColorOverride(formId, md.name);
		const ecSrgb = md.emissiveColor ?? [0, 0, 0];
		const ec = ecSrgb.map(srgbToLinear) as [number, number, number];
		let es = md.emissiveScale ?? 0;
		const ad = md.adaptiveEmissive;
		if (ad && ad[0] !== 0 && !md.emissiveOverridden)
			es = Math.min(Math.max(Math.pow(2, ad[0]!) * ADAPTIVE_EMISSIVE_EXPOSURE, ad[1]!), ad[2]!);
		es = Math.min(es, BGSM_EMISSIVE_CAP);
		const emit = !!md.emitEnabled;
		const hasMask = !!t.lmap && !!md.lightingMapHasAlpha;
		const overridden = !!md.emissiveOverridden;
		const ecNonZero = ec.some((c) => c > 0.01);
		const ecTint = ecNonZero && !ec.every((c) => c > 0.99);
		if (EXCLUDED_EMISSION.has(formId)) {
			/* no emission */
		} else if (t.glow) {
			defines.FO76_GLOW = '';
			set('fo76Glow', t.glow);
			const k = es > 0.01 ? es : 5.0;
			glowMul = emit && ecTint ? v3(ec[0] * k, ec[1] * k, ec[2] * k) : v3(k, k, k);
			// Blender zeroes Base Color by default_value, which a linked socket ignores
			if (overridden && emit && es > 0.01 && (!cLinked || debug.zeroLinkedBase)) baseMul = v3(0, 0, 0);
		} else if (overridden && emit && es > 0.01 && (ecNonZero || hasMask)) {
			if (ecTint) emitAdd = v3(ec[0] * es, ec[1] * es, ec[2] * es);
			else if (cLinked) emitBaseMul = es;
			else emitAdd = v3(es, es, es);
			emitLMask = hasMask;
			if (!cLinked || debug.zeroLinkedBase) baseMul = v3(0, 0, 0);
		} else if (emit && hasMask && es > 0.01 && ecNonZero) {
			emitAdd = v3(ec[0] * es, ec[1] * es, ec[2] * es);
			emitLMask = true;
		} else if (!emit && hasMask && cLinked) {
			// emission switched off in the BGSM, yet _l.a lights it in the game: colour = diffuse
			emitBaseMul = Math.min(md.emitMult ?? LMAP_ALPHA_EMIT_STRENGTH, BGSM_EMISSIVE_CAP);
			emitLMask = true;
		}
		if (ecOverride) {
			const c = ecOverride.map(srgbToLinear);
			// the chandelier sets the emission colour node, which only the constant branches read
			if (emitAdd.lengthSq() > 0) {
				const k = Math.max(emitAdd.x, emitAdd.y, emitAdd.z);
				emitAdd = v3(c[0]! * k, c[1]! * k, c[2]! * k);
			}
		}
		if (md.translucency) {
			// DFLight type 2: light from behind, colour × scale × (1 − 0.5·turbulence) × _l.b
			defines.FO76_TRANSLUCENCY = '';
			const tc = md.translucencyColor ?? [1, 1, 1];
			const ts = md.translucencyScale ?? 1;
			const turb = md.translucencyTurbulence;
			const k = ts * (turb != null ? 1 - 0.5 * turb : 0.75);
			set('fo76TransColor', v3(tc[0]! * k, tc[1]! * k, tc[2]! * k));
			if (md.translucencyMixAlbedo) defines.FO76_TRANS_ALBEDO = '';
		}
	} else if (!glass) {
		// effects (effects._build_effect_shader)
		let bc = md.baseColor ?? [1, 1, 1, 1];
		bc = effectBaseColorOverride(formId, md.name, additive) ?? bc;
		let bcl = [srgbToLinear(bc[0]!), srgbToLinear(bc[1]!), srgbToLinear(bc[2]!)];
		if (additive) bcl = additiveLinearColorOverride(formId, md.name)?.slice(0, 3) ?? bcl;
		const bcs = md.baseColorScale ?? 1;
		const bcsLin = bcsInGamma(md) ? gammaScale(bcs) : bcs;
		const grayscale = !!md.grayscaleColor && (md.textures[SLOT.GRADIENT] ?? -1) !== -1;

		if (palette) {
			// V = BaseColor.r × vertex red × falloff (effects._wire_gradient_v)
			palB = bc[0]!;
			palA = 0;
			if (!hasColors && !falloff) {
				palA = bc[0]!;
				palB = 0;
			}
			if (falloff) defines.FO76_PAL_FALLOFF = '';
		}

		if (additive) {
			// emission = c × tint × falloff × alpha × strength; the background passes through
			const strength = bcsLin > 0 ? bcsLin : 1;
			const tint = grayscale ? [1, 1, 1] : bcl;
			if (cLinked) emitMul = v3(tint[0]! * strength, tint[1]! * strength, tint[2]! * strength);
			else emitAdd = v3(bcl[0]! * strength, bcl[1]! * strength, bcl[2]! * strength);
			falloffColor = falloff && !!f.falloffColor;
			baseMul = v3(0, 0, 0);
			defines.FO76_EMIT_TIMES_ALPHA = '';
		} else {
			const li = md.lightingInfluence ?? 1;
			const overridden = !!md.emissiveOverridden;
			const bcBlack = bcl.every((c) => c < 0.001);
			let tint = [bcl[0]! * bcsLin, bcl[1]! * bcsLin, bcl[2]! * bcsLin];
			const gradLitBcs = grayscale && !!f.effectLighting && !overridden && Math.abs(bcs - 1) > 0.001;
			if (gradLitBcs) tint = [bcs, bcs, bcs];
			const tintApplied = tint.some((x) => Math.abs(x - 1) > 1e-6) && !(overridden && bcBlack) && (!grayscale || gradLitBcs);
			if (tintApplied) cMul = v3(tint[0]!, tint[1]!, tint[2]!);
			else if (!cLinked) cMul = v3(0.8, 0.8, 0.8);
			const cIsConst = !cLinked;

			// emittanceColor of lit effects (EFFECT_EMITTANCE = "srgb", added to the colour)
			const em = md.emittanceColor;
			let emitE: number[] | null = null;
			let emitLin: number[] = [];
			if (em && Math.max(...em) > 0.001 && f.effectLighting && !f.effectPbrSpecular) {
				emitLin = em.map(srgbToLinear);
				emitE = [emitLin[0]! * bcl[0]!, emitLin[1]! * bcl[1]!, emitLin[2]! * bcl[2]!];
			}

			if (bcs < 0.01 || overridden) {
				// pure emissive: diffuse × baseColor drives emission, the surface is black
				const s = overridden ? bcsLin : 0;
				if (hasDiffuse) {
					const k = overridden && bcBlack ? [1, 1, 1] : bcl;
					emitMul = v3(k[0]! * s, k[1]! * s, k[2]! * s);
					// cMul is not part of this branch: emission takes the raw diffuse
					defines.FO76_EMIT_RAW_C = '';
				} else emitAdd = v3(bcl[0]! * s, bcl[1]! * s, bcl[2]! * s);
				// default_value only: a linked Base Color (colour source or tint node) stays lit
				if ((!cLinked && !tintApplied) || debug.zeroLinkedBase) baseMul = v3(0, 0, 0);
			} else if (!f.effectLighting) {
				// unlit: colour goes to emission; without a colour source it is the tint itself
				if (cIsConst) cMul = v3(tint[0]!, tint[1]!, tint[2]!);
				emitMul = v3(1, 1, 1);
				baseMul = v3(0, 0, 0);
				if (t.glow) {
					defines.FO76_GLOW = '';
					set('fo76Glow', t.glow);
					glowMul = v3(1, 1, 1);
				}
				defines.FO76_UNLIT = '';
			} else if (li < 0.999 || emitE) {
				// lerp(c, c × light, li): Base = c × li, Emission = c × (1 − li) (+ E × li)
				baseMul = v3(li, li, li);
				if (emitE && !cIsConst) {
					emitMul = v3(1 - li, 1 - li, 1 - li);
					emitAdd = v3(emitE[0]! * li, emitE[1]! * li, emitE[2]! * li);
				} else if (emitE) {
					const k = emitLin.map((e) => 1 - li + li * e);
					emitMul = v3(k[0]!, k[1]!, k[2]!);
				} else emitMul = v3(1 - li, 1 - li, 1 - li);
			} else if (t.glow) {
				defines.FO76_GLOW = '';
				set('fo76Glow', t.glow);
				glowMul = v3(1, 1, 1);
			}
			falloffColor = falloff && !!f.falloffColor && !grayscale;
		}

		// own cubemap reflection (effects._env_cubemap, ENGINE_EFFECT_ENV): e = cube × envMapScale × mask.r
		const es = md.envMapScale ?? 0;
		const envImg = t.env?.image as { width?: number; height?: number } | undefined;
		if (t.env && es > 0 && envImg?.width === 2 * (envImg?.height ?? 0) && !EFFECT_CUBEMAP_SCENE_REFLECT.has(formId)) {
			defines.FO76_ENV = '';
			set('fo76Env', t.env);
			envScale = es;
			if (t.envMask) {
				defines.FO76_ENV_MASK = '';
				set('fo76EnvMask', t.envMask);
			}
		}
	} else {
		// glass (effects._glass_group_engine)
		let bc = md.baseColor ?? [1, 1, 1, 1];
		bc = effectBaseColorOverride(formId, md.name, false) ?? bc;
		const bcs = md.baseColorScale ?? 1;
		const bcsLin = bcsInGamma(md) ? gammaScale(bcs) : bcs;
		cMul = v3(srgbToLinear(bc[0]!) * bcsLin, srgbToLinear(bc[1]!) * bcsLin, srgbToLinear(bc[2]!) * bcsLin);
		// a diffuse referenced but missing in the game data → white (GLASS_MISSING_DIFFUSE)
		if (!hasDiffuse) defines.FO76_GLASS_WHITE = '';
		const fc = md.glass?.fresnelColor ?? [1, 1, 1];
		set('fo76FresnelColor', v3(srgbToLinear(fc[0]!), srgbToLinear(fc[1]!), srgbToLinear(fc[2]!)));
		set('fo76GlassScale', GLASS_ADAPTIVE_SCALE);
		falloffColor = falloff && !!f.falloffColor;
		const envImg = t.env?.image as { width?: number; height?: number } | undefined;
		if (t.env && envImg?.width === 2 * (envImg?.height ?? 0)) {
			defines.FO76_ENV = '';
			set('fo76Env', t.env);
			envScale = md.envMapScale ?? 0;
		}
		if (t.envMask) {
			defines.FO76_ENV_MASK = '';
			set('fo76EnvMask', t.envMask);
		}
		if (t.scratch) {
			defines.FO76_SCRATCH = '';
			set('fo76Scratch', t.scratch);
		}
		if (t.dirt) {
			defines.FO76_DIRT = '';
			set('fo76Dirt', t.dirt);
		}
		set('fo76GlassBg', additive ? GLASS_ADDITIVE_BG_SCALE : 1);
		if (additive) defines.FO76_GLASS_ADDITIVE = '';
		// glass takes the material alpha as is: no "0 → 1" (effects.build_glass)
		set('fo76AlphaMul', md.alpha ?? 1);
	}

	if (kind === 'multiply') {
		if (isEffect) {
			const bc = md.baseColor ?? [1, 1, 1, 1];
			defines.FO76_MULT_EFFECT = '';
			set('fo76MultTint', v3(2 * bc[0]!, 2 * bc[1]!, 2 * bc[2]!));
			if (!cLinked) defines.FO76_MULT_CONST = '';
		} else if (!cLinked) defines.FO76_MULT_WHITE = '';
	}

	if (falloffColor) defines.FO76_FALLOFF_COLOR = '';
	if (emitLMask) defines.FO76_EMIT_LMASK = '';
	if (emitBaseMul > 0) defines.FO76_EMIT_BASE = '';
	if (!effectSpec) defines.FO76_NO_SPEC = '';
	set('fo76CMul', cMul);
	set('fo76BaseMul', baseMul);
	set('fo76EmitMul', emitMul);
	set('fo76EmitAdd', emitAdd);
	set('fo76GlowMul', glowMul);
	set('fo76EmitBaseMul', emitBaseMul);
	set('fo76F0Scale', f0Scale);
	set('fo76EnvScale', envScale);
	set('fo76PalV', new THREE.Vector2(palA, palB));
	// tune.env is fitted on the diffuse: reflections keep the importer's strength
	set('fo76WorldRefl', (WORLD_REFLECTION_SCALE * tune.envRefl) / tune.env);

	// DITHERED in Blender: a cut at 0.5 where the alpha is not already binary
	let alphaTestValue = 0;
	if (kind === 'opaque' && alphaLinked) alphaTestValue = 0.5;
	const cut =
		alphaTestValue > 0 && alphaSrc === 1 && t.diffuse
			? { map: t.diffuse, thr: clip ? threshold : -1, mul: alphaMul, vc: vcAlpha }
			: undefined;

	return {
		defines,
		uniforms: U,
		kind,
		side: twoSided ? THREE.DoubleSide : THREE.FrontSide,
		alphaTest: alphaTestValue,
		castShadow,
		depthWrite,
		decal: !!f.isDecal,
		bgScale,
		additiveGlass: glass && additive,
		cut,
	};
}

// ── shader patch ───────────────────────────────────────────────────────────

const PARS = /* glsl */ `
uniform sampler2D fo76Ssao;
uniform vec2 fo76SsaoTexel;
uniform float fo76SsaoK;
uniform vec3 fo76CMul;
uniform vec3 fo76BaseMul;
uniform vec3 fo76EmitMul;
uniform vec3 fo76EmitAdd;
uniform vec3 fo76GlowMul;
uniform float fo76EmitBaseMul;
uniform float fo76AlphaMul;
uniform float fo76F0Scale;
uniform float fo76EnvScale;
uniform float fo76WorldRefl;
uniform vec2 fo76PalV;
#ifdef FO76_DIFFUSE
uniform sampler2D fo76Diffuse;
#endif
#if defined( FO76_PALETTE ) || FO76_ALPHA_SRC == 3
uniform sampler2D fo76Palette;
#endif
#ifdef FO76_LMAP
uniform sampler2D fo76Lmap;
#endif
#ifdef FO76_REFL
uniform sampler2D fo76Refl;
#endif
#ifdef FO76_GLOW
uniform sampler2D fo76Glow;
#endif
#ifdef FO76_ENV
uniform sampler2D fo76Env;
#endif
#ifdef FO76_ENV_MASK
uniform sampler2D fo76EnvMask;
#endif
#ifdef FO76_SCRATCH
uniform sampler2D fo76Scratch;
#endif
#ifdef FO76_DIRT
uniform sampler2D fo76Dirt;
#endif
#ifdef FO76_CLIP
uniform float fo76Thr;
#endif
#ifdef FO76_FALLOFF
uniform vec4 fo76Falloff;
#endif
#ifdef FO76_TRANSLUCENCY
uniform vec3 fo76TransColor;
vec3 fo76Trans;
#endif
#if FO76_MODE >= 3
uniform vec3 fo76FresnelColor;
uniform float fo76GlassScale;
uniform float fo76GlassBg;
#endif
#ifdef FO76_MULT_EFFECT
uniform vec3 fo76MultTint;
#endif

// direction (three world, Y up) -> uv of an equirectangular image as Blender samples it
// (Blender world = (x, -z, y); u = 0.5 - atan(y, x) / 2π, v = 0.5 + asin(z) / π, image rows top down)
vec2 fo76EquirectUv( vec3 d ) {
	vec3 b = normalize( vec3( d.x, - d.z, d.y ) );
	float u = 0.5 - atan( b.y, b.x ) * RECIPROCAL_PI2;
	float v = 0.5 + asin( clamp( b.z, - 1.0, 1.0 ) ) * RECIPROCAL_PI;
	return vec2( u, 1.0 - v );
}

// Blender's Fresnel node: dielectric, cosine against the shading normal
float fo76FresnelDielectric( float cosi, float eta ) {
	float c = abs( cosi );
	float g = eta * eta - 1.0 + c * c;
	if ( g > 0.0 ) {
		g = sqrt( g );
		float A = ( g - c ) / ( g + c );
		float B = ( c * ( g + c ) - 1.0 ) / ( c * ( g - c ) + 1.0 );
		return 0.5 * A * A * ( 1.0 + B * B );
	}
	return 1.0;
}
`;

// replaces <map_fragment>: colour, alpha, _l, emission (before lighting)
const BASE = /* glsl */ `
vec4 fTex = vec4( 1.0 );
#ifdef FO76_DIFFUSE
	fTex = texture2D( fo76Diffuse, vUv );
#endif
#ifdef FO76_GLASS_WHITE
	fTex = vec4( 1.0 );
#endif
vec4 fVc = vec4( 1.0 );
#ifdef FO76_VC
	fVc = vColor;
#endif
float fFall = 1.0;
#ifdef FO76_FALLOFF
{
	float nv = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
	float k = smoothstep( fo76Falloff.x, fo76Falloff.y, nv );
	fFall = mix( fo76Falloff.z, fo76Falloff.w, k );
}
#endif
vec3 fC;
#ifdef FO76_PALETTE
{
	float pu = pow( max( fTex.g, 0.0 ), 1.0 / 2.2 );
	float pk = 1.0;
	#ifdef FO76_VC
		pk *= fVc.r;
	#endif
	#ifdef FO76_PAL_FALLOFF
		pk *= fFall;
	#endif
	fC = texture2D( fo76Palette, vec2( pu, fo76PalV.x + fo76PalV.y * pk ) ).rgb;
}
#else
	fC = fTex.rgb;
	#if defined( FO76_VC_POW )
		fC *= pow( max( fVc.rgb, 0.0 ), vec3( 2.2 ) );
	#elif defined( FO76_VC_RAW )
		fC = fVc.rgb;
	#endif
#endif
vec3 fCRaw = fC;
fC *= fo76CMul;
#if defined( FO76_FALLOFF_COLOR ) && FO76_MODE >= 3
	fC *= fFall;
#endif

float fA = 1.0;
#if FO76_ALPHA_SRC == 1
	fA = fTex.a;
	#ifdef FO76_ALPHA_VC
		fA *= fVc.a;
	#endif
#elif FO76_ALPHA_SRC == 2
	fA = fVc.a;
#elif FO76_ALPHA_SRC == 3
{
	float pk = 1.0;
	#if FO76_PAL_ALPHA_VC == 1
		pk *= fVc.a;
	#endif
	#if FO76_PAL_ALPHA_FALLOFF == 1
		pk *= fFall;
	#endif
	fA = texture2D( fo76Palette, vec2( fTex.a, pk ) ).a;
}
#endif
#ifdef FO76_CLIP
{
	float cv = fA > fo76Thr ? 1.0 : 0.0;
	#ifdef FO76_CLIP_PRESERVE
		fA *= cv;
	#else
		fA = cv;
	#endif
}
#endif
#ifdef FO76_FALLOFF_ALPHA
	fA *= fFall;
#endif
fA *= fo76AlphaMul;

vec4 fL = vec4( 66.0 / 255.0, 1.0, 0.0, 0.0 );
#ifdef FO76_LMAP
	fL = texture2D( fo76Lmap, vUv );
	#ifndef FO76_LMAP_MASK
		fL.a = 0.0;
	#endif
#endif
// AO darkens the diffuse except under the emission mask (materials._spec_group)
float fAO = fL.g + ( 1.0 - fL.g ) * fL.a;
vec3 fBase = fC * fAO;
#ifdef FO76_FALLOFF_COLOR
	fBase *= fFall;
#endif

vec3 fE = fC * fo76EmitMul + fo76EmitAdd;
#ifdef FO76_EMIT_RAW_C
	fE = fCRaw * fo76EmitMul + fo76EmitAdd;
#endif
#ifdef FO76_GLOW
	fE += texture2D( fo76Glow, vUv ).rgb * fo76GlowMul;
#endif
#ifdef FO76_EMIT_BASE
	fE += fBase * fo76EmitBaseMul;
#endif
#ifdef FO76_EMIT_LMASK
	fE *= fL.a;
#endif
#ifdef FO76_FALLOFF_COLOR
	fE *= fFall;
#endif

diffuseColor = vec4( fBase * fo76BaseMul, fA );
`;

const ROUGHNESS = /* glsl */ `
// G-buffer writes 0.25 + 0.74 × smoothness, lighting takes 1 − that
float roughnessFactor = 0.75 - 0.74 * fL.r;
`;

const EMISSIVE = /* glsl */ `
totalEmissiveRadiance = fE;
#ifdef FO76_ENV
{
	vec3 rv = inverseTransformDirection( reflect( - normalize( vViewPosition ), normal ), viewMatrix );
	vec3 envC = textureLod( fo76Env, fo76EquirectUv( rv ), 0.0 ).rgb * fo76EnvScale;
	#ifdef FO76_ENV_MASK
		envC *= texture2D( fo76EnvMask, vUv ).r;
	#endif
	#ifdef FO76_SCRATCH
		envC *= 1.0 - texture2D( fo76Scratch, vUv ).g;
	#endif
	#if FO76_MODE >= 3
		fC += envC;
	#else
		totalEmissiveRadiance += envC;
	#endif
}
#endif
#ifdef FO76_EMIT_TIMES_ALPHA
	totalEmissiveRadiance *= diffuseColor.a;
#endif
`;

const PHYSICAL = /* glsl */ `
#include <lights_physical_fragment>
{
	// FO76 has no metalness: _r is F0 and the diffuse stays (materials._spec_group)
	vec3 fF0 = vec3( 0.04 );
	#ifdef FO76_REFL
		vec4 fR = texture2D( fo76Refl, vUv );
		#ifdef FO76_REFL_MONO
			fF0 = fR.rrr;
		#else
			fF0 = fR.rgb;
		#endif
	#endif
	float fMax = max( max( fF0.r, fF0.g ), fF0.b );
	fF0 *= clamp( fMax, 0.015625, 0.95 ) / max( fMax, 1e-6 );
	// specular level 0.5 × AO: the reflection follows the AO, not the emission mask
	fF0 *= fL.g * fo76F0Scale;
	#ifdef FO76_NO_SPEC
		fF0 = vec3( 0.0 );
		material.specularF90 = 0.0;
	#else
		material.specularF90 = 1.0;
	#endif
	material.specularColor = fF0;
	material.specularColorBlended = fF0;
	material.diffuseContribution = diffuseColor.rgb;
	material.diffuseColor = diffuseColor.rgb;
	#ifdef FO76_TRANSLUCENCY
		fo76Trans = fo76TransColor * fL.b * diffuseColor.a;
		#ifdef FO76_TRANS_ALBEDO
			fo76Trans *= diffuseColor.rgb;
		#endif
	#endif
}
`;

const OUTPUT = /* glsl */ `
#if FO76_MODE == 2
{
	// multiply the background: lerp(1, colour, alpha) (materials._multiply_blend)
	vec3 col = fCRaw;
	#ifdef FO76_MULT_WHITE
		col = vec3( 1.0 );
	#endif
	#ifdef FO76_MULT_EFFECT
		#ifdef FO76_MULT_CONST
			col = fo76MultTint;
		#else
			col = pow( max( col, 0.0 ), vec3( 1.0 / 2.2 ) ) * fo76MultTint;
		#endif
		outgoingLight = pow( max( mix( vec3( 1.0 ), col, clamp( diffuseColor.a, 0.0, 1.0 ) ), 0.0 ), vec3( 2.2 ) );
	#else
		outgoingLight = mix( vec3( 1.0 ), col, clamp( diffuseColor.a, 0.0, 1.0 ) );
	#endif
	diffuseColor.a = 1.0;
}
#elif FO76_MODE >= 3
{
	// glass (effects._glass_group_engine): out = lerp(bg, c3, a) × lerp(1, fresnel colour, F), dirt on top
	float a = diffuseColor.a;
	vec3 c3 = fC * fo76GlassScale;
	float F = fo76FresnelDielectric( dot( normal, normalize( vViewPosition ) ), 1.5 );
	vec3 tint = mix( vec3( 1.0 ), fo76FresnelColor, F );
	float da = 0.0;
	vec3 dirt = vec3( 0.0 );
	#ifdef FO76_DIRT
		vec4 d = texture2D( fo76Dirt, vUv );
		dirt = d.rgb;
		da = d.a;
	#endif
	#if FO76_MODE == 3
		vec3 keep = tint * ( ( 1.0 - a ) * ( 1.0 - da ) * fo76GlassBg );
		#ifdef FO76_GLASS_ADDITIVE
			keep += vec3( 1.0 );
		#endif
		outgoingLight = keep;
		// coverage for the transparent snapshot: what the glass does not let through
		diffuseColor.a = clamp( 1.0 - dot( keep, vec3( 1.0 / 3.0 ) ), 0.0, 1.0 );
	#else
		outgoingLight = c3 * a * tint * ( 1.0 - da ) + dirt * da;
		diffuseColor.a = 1.0;
	#endif
}
#elif FO76_MODE == 1
	outgoingLight = totalEmissiveRadiance;
	// coverage for the transparent snapshot: light over nothing stays as bright as it is
	diffuseColor.a = clamp( dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0, 1.0 );
#endif
#include <opaque_fragment>`;

function patchShader(shader: THREE.WebGLProgramParametersWithUniforms) {
	let fs = shader.fragmentShader;
	const rep = (from: string, to: string) => {
		if (!fs.includes(from)) throw new Error(`fo76 shader patch: ${from} not found`);
		fs = fs.replace(from, to);
	};
	rep('#include <common>', '#include <common>\n' + PARS);
	rep('#include <map_fragment>', BASE);
	rep('#include <color_fragment>', '');
	rep('#include <roughnessmap_fragment>', ROUGHNESS);
	rep('#include <emissivemap_fragment>', EMISSIVE);
	rep('#include <lights_physical_fragment>', PHYSICAL);
	// the studio HDRI is 0.75 as bright in reflections as in diffuse light (WORLD_REFLECTION_SCALE)
	rep(
		'#include <lights_fragment_maps>',
		'#include <lights_fragment_maps>\n#if defined( RE_IndirectSpecular )\nradiance *= fo76WorldRefl;\n#endif',
	);
	// EEVEE fast GI shadows the world light: SSAO on the indirect terms of opaque surfaces
	rep(
		'#include <aomap_fragment>',
		`#ifdef FO76_SSAO
if ( fo76SsaoK > 0.0 ) {
	float fSsao = mix( 1.0, texture2D( fo76Ssao, gl_FragCoord.xy * fo76SsaoTexel ).r, fo76SsaoK );
	reflectedLight.indirectDiffuse *= fSsao;
	reflectedLight.indirectSpecular *= fSsao;
}
#endif`,
	);
	rep('#include <opaque_fragment>', OUTPUT);
	// pack normal maps hold x in luma and y in alpha (Fallout Suite SceneViewer/tools/pack.ts)
	rep(
		'#include <normal_fragment_maps>',
		THREE.ShaderChunk.normal_fragment_maps.replace(
			'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz',
			`vec3 mapN = texture2D( normalMap, vNormalMapUv )
#ifdef FO76_NORMAL_GA
	.xwz
#else
	.xyz
#endif
	`,
		),
	);
	if (!fs.includes('FO76_NORMAL_GA')) throw new Error('fo76 shader patch: normal map sampling not found');
	fs = patchTranslucency(fs);
	shader.fragmentShader = fs;
}

// Light from behind for translucent BGSM: Translucent BSDF = Lambert against the reversed normal
function patchTranslucency(fs: string): string {
	// the function lives inside an include that is resolved only after onBeforeCompile
	const inc = '#include <lights_physical_pars_fragment>';
	if (!fs.includes(inc)) throw new Error(`fo76 shader patch: ${inc} not found`);
	fs = fs.replace(inc, THREE.ShaderChunk.lights_physical_pars_fragment);
	const marker = 'void RE_Direct_Physical(';
	const i = fs.indexOf(marker);
	if (i < 0) throw new Error('fo76 shader patch: RE_Direct_Physical not found');
	const body = fs.indexOf('{', i) + 1;
	const inject = `
	#ifdef FO76_TRANSLUCENCY
		reflectedLight.directDiffuse += saturate( dot( - geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( fo76Trans );
	#endif`;
	return fs.slice(0, body) + inject + fs.slice(body);
}
