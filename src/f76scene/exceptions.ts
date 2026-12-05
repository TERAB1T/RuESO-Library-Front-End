// Point exceptions of the Blender importer (fo76utils/fo76import/config.py, materials.py,
// effects.py, scene.py). Each one is a decision made against the game; keep them in sync.

// config.VC_IGNORE_MATERIALS: vertex colours of these BGSM are not applied
export const VC_IGNORE_MATERIALS = ['stormcutter.bgsm'];

// config.ALPHA_TEST_FORCE: substring -> threshold 0..1
export const ALPHA_TEST_FORCE: Record<string, number> = {
	atx_feasttable_food: 128 / 255,
};

// config.HIDDEN_MATERIALS: shapes with these materials are not created
export const HIDDEN_MATERIALS = ['neontube_hiddenhighlight.bgsm'];

// config.TWO_SIDED_KEEP_BLENDED
export const TWO_SIDED_KEEP_BLENDED = ['hottub_bubblesheet'];

// binio.BCS_LINEAR_MATERIALS: baseColorScale stays linear
export const BCS_LINEAR_MATERIALS = ['bustedradio/bustedradio_glass_01.bgem', 'bustedradio/bustedradio_glass_02.bgem'];

// config.MATERIAL_SPEC_SCALE: suffix of the material path -> reflection multiplier
export const MATERIAL_SPEC_SCALE: Record<string, number> = {
	'modusterminal/modusterminal_front.bgsm': 0.25,
};

// config.EYE_REFLECTION_SCALE
export const EYE_REFLECTION_SCALE = 0.25;

// config.CAST_SHADOWS_FORCE: substring -> casts a shadow despite bCastShadows = 0
export const CAST_SHADOWS_FORCE = ['atx_bos_steel_barricade_01', 'dotmatrixprinterpaper01', 'lobstercagewire01', 'clothwrapepipe01'];

// config.EFFECT_CUBEMAP_SCENE_REFLECT: scenes whose effects reflect the studio, not their cubemap
export const EFFECT_CUBEMAP_SCENE_REFLECT = new Set(['0x0066df0c']);

// config.excluded_lights: scenes whose ESM lights are not placed
export const EXCLUDED_LIGHTS = new Set([
	'0x00477995',
	'0x003ec7cf',
	'0x003f6c20',
	'0x004df71a',
	'0x004df71b',
	'0x004df718',
	'0x005ee140',
	'0x005ee141',
	'0x005ee142',
	'0x005ee143',
	'0x005ee144',
	'0x005ee145',
	'0x005ee146',
	'0x005ee147',
	'0x007b28ee',
	'0x008b24b1',
	'0x0077b59e',
	'0x0083eaf3',
	'0x00475be7',
	'0x004122c3',
	'0x005831c9',
	'0x005831ca',
	'0x005831cb',
	'0x008623db',
	'0x0077468d',
	'0x00110106',
	'0x006c3eab',
	'0x00773e39',
	'0x00783bbc',
	'0x005554f5',
	'0x00111e5a',
	'0x00111e5b',
	'0x00111e5c',
	'0x00111e5d',
	'0x00111e5e',
	'0x00111e5f',
	'0x00111e53',
	'0x00111e54',
	'0x00111e55',
	'0x00111e56',
	'0x00111e57',
	'0x00111e59',
	'0x007461fc',
]);

// scene.try_get_transform: plants exported without TRNS
const VEGETATION_TRNS = new Set([
	'0x004ee30e',
	'0x004efea9',
	'0x0017e899',
	'0x0017cbbb',
	'0x0017a547',
	'0x007ae272',
	'0x007ae270',
	'0x007ae271',
	'0x0016fb34',
	'0x00178b3f',
]);
export function fallbackTransform(formId: string): number[] | null {
	if (!VEGETATION_TRNS.has(formId.toLowerCase())) return null;
	const r = Math.PI / 180;
	return [330 * r, 0, 30 * r];
}

// materials.build_material: forced render method
export const FORCE_DITHERED = ['materials/setdressing/fancy_brazier/fancy_brazier01.bgsm'];

// effects._build_effect_shader / materials.build_material: baseColor overrides per scene
export function effectBaseColorOverride(formId: string, name: string, additive: boolean): number[] | null {
	if (additive) {
		if (formId === '0x0078db6d' && name.includes('atx_zetan_stasischamber_energygreen.bgem')) return [0.337255, 1.0, 0.286275, 1.0];
		if (formId === '0x00644859' && name.includes('atx_zetan_stasischamber_energy.bgem')) return [0.290196, 0.372549, 1.0, 1.0];
		return null;
	}
	if (formId === '0x0078db6d' && (name.includes('atx_zetan_stasischamber_pad') || name.includes('_base_ring')))
		return [0.458824, 1, 0.286275, 1];
	if (formId === '0x00644859') {
		if (name.includes('atx_zetan_stasischamber_pad')) return [0.290196, 0.372549, 0.996079, 1];
		if (name.includes('inner_base_ring')) return [0.658823, 0.992157, 0.776471, 1];
		if (name.includes('outer_base_ring')) return [0, 0.988235, 0.070588, 1];
	}
	return null;
}

// materials.build_material: additive baseColor applied after effect_color (already linear)
export function additiveLinearColorOverride(formId: string, name: string): number[] | null {
	if ((formId === '0x0062fee1' || formId === '0x0062fee2') && name.includes('enclavelaserdoorbeams')) return [1, 0.165, 0, 1];
	if (formId === '0x006c3eab' && name.includes('fire_candle_flame')) return [1, 0.165, 0, 1];
	return null;
}

// materials.build_material: film projectors let only 10% of the background through their beam
export const ADDITIVE_BG_SCALE: Record<string, number> = {
	'0x007cf78f': 0.1,
	'0x0076c7b6': 0.1,
	'0x006a436c': 0.1,
};

// materials._build_emissive_bgsm: atomic chandelier emission colour (sRGB)
export function bgsmEmissionColorOverride(formId: string, name: string): number[] | null {
	if ((formId === '0x0079aa0d' || formId === '0x00787f6c') && name.includes('atx_light_ceiling_atomic.bgsm'))
		return [0.113725, 0.819608, 0.972549];
	return null;
}

// config.excluded_emission: BGSM emission left out entirely (materials._build_emissive_bgsm)
export const EXCLUDED_EMISSION = new Set([
	'0x005d7a70',
	'0x005f2f30',
	'0x005f1128',
	'0x005f1129',
	'0x006c8d58',
	'0x006eb2b3',
	'0x004122c3',
	'0x00477996',
	'0x002377bd',
	'0x003ec7cf',
]);
