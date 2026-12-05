// Multipliers fitted against Blender renders (Fallout Suite SceneViewer/tools/compare.ts); the dev page can override them.
export const tune = {
	studio: 1,
	env: 0.85,
	/** reflections of the studio HDRI, relative to the importer */
	envRefl: 1,
	sceneLight: 1,
	ao: 1,
	/** SSAO radius as a share of the scene size */
	aoRadius: 0.3,
	/** studio shadow normal offset as a share of the scene size */
	shadowNormalBias: 0,
	shadowBias: 0.002,
};

// Dev page only: material indices to leave out (?hide=1,2)
export const debug = {
	hide: new Set<number>(),
	/** pack mode: largest texture size per material slot (?texcap=1:512,9:256) */
	texCap: new Map<number, number>(),
	/** camera up turned by TRNS too: the exact Blender frame, for comparisons (?exact=1) */
	exactView: false,
	/** emission zeroes Base Color even when a texture is linked, as the importer intends (?zerobase=1) */
	zeroLinkedBase: false,
};
