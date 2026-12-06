<script setup lang="ts">
// 3D view of one FO76 scene. Client-only: three.js touches WebGL on mount. On a page, load it
// through F76SceneWidget, which shows a poster and imports this component on demand.
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue';
import type { BenchResult } from '@/f76scene/bench';
import type { BackdropColors } from '@/f76scene/backdrop';
import { buildScene, type BuiltScene } from '@/f76scene/build';
import { CAMP_AREA_M, dimensionCorners, drawDimensions, formatLength, measureBox, type Dimension, type LengthUnit } from '@/f76scene/dimensions';
import type { TextureQuality } from '@/f76scene/packed';
import type { SceneSource } from '@/f76scene/source';
import { Fo76Viewer, loadMannequin, loadStudioAssets, type StudioAssets, type StudioUrls } from '@/f76scene/studio';
import type { BufferGeometry } from 'three';

const props = withDefaults(
	defineProps<{
		/** Creates the scene source; called again when it changes */
		load: (() => Promise<SceneSource>) | null;
		/** studio files (the widget imports them as assets) */
		studio: StudioUrls;
		background?: string;
		/** gradient behind the model (display colours) in place of the flat background */
		backdrop?: BackdropColors;
		shadows?: boolean;
		sceneLights?: boolean;
		environment?: boolean;
		ambientOcclusion?: boolean;
		autoRotate?: boolean;
		maxPixelRatio?: number;
		/** reset and fullscreen buttons */
		buttons?: boolean;
		/** texture quality; with it the bar gets an SD/HD switch (v-model:quality, the parent reloads) */
		quality?: TextureQuality;
		/** file name of a saved snapshot, without the extension */
		snapshotName?: string;
	}>(),
	{
		background: '#2b2d30',
		backdrop: undefined,
		shadows: true,
		sceneLights: true,
		environment: true,
		ambientOcclusion: true,
		autoRotate: false,
		maxPixelRatio: 2,
		buttons: true,
		quality: undefined,
		snapshotName: 'model',
	},
);

export interface LoadedInfo {
	id: string;
	ms: number;
	bytes: number;
	missing: string[];
	stats: BuiltScene['stats'];
}

const emit = defineEmits<{
	loaded: [info: LoadedInfo];
	error: [message: string];
	'update:quality': [quality: TextureQuality];
}>();

const host = ref<HTMLDivElement>();
const canvas = ref<HTMLCanvasElement>();
const status = ref<'idle' | 'loading' | 'ready' | 'error' | 'unsupported'>('idle');
const progress = ref(0);
const errorText = ref('');
const fullscreen = ref(false);
/** iPhone Safari has no element fullscreen: the viewer covers the window instead */
const pseudoFull = ref(false);
const viewer = shallowRef<Fo76Viewer | null>(null);
const scaleShown = ref(false);
const scaleLoading = ref(false);
const dimsShown = ref(false);
const dims = shallowRef<Dimension[]>([]);
const LENGTH_UNITS: { value: LengthUnit; label: string }[] = [
	{ value: 'm', label: 'Метры' },
	{ value: 'foundation', label: 'Фундаменты' },
	{ value: 'game', label: 'Игровые единицы' },
];
// the visitor's choice, for every model
const LENGTH_UNIT_KEY = 'f76scene.lengthUnit';
const UNITS_COLLAPSED_KEY = 'f76scene.unitsCollapsed';
// on a phone collapsed until the visitor opens it: the dimensions alone are what most look for
const unitsCollapsed = ref(true);
const unitsFolded = computed(() => narrow.value && unitsCollapsed.value);
const lengthUnit = ref<LengthUnit>('m');
const unitsName = useId();
// every unit at once: the conversion in front of the eyes ("фунд.", "ед." keep it to one line)
const CAMP_AREA = LENGTH_UNITS.map((u) => formatLength(CAMP_AREA_M, u.value, true)).join(' / ');
/** narrower than this, the units panel moves above the buttons (the @container rule in the styles) */
const NARROW_PX = 440;
const corner = ref<HTMLDivElement>();
/** the @container layout: units above the buttons, and only there they fold (a computer has the room) */
const narrow = ref(false);
let mannequin: Promise<BufferGeometry> | null = null;

const urls = (): StudioUrls => props.studio;
const assetsCache = new Map<string, Promise<StudioAssets>>();
function studioAssets(u: StudioUrls) {
	const key = u.lut + '|' + u.env;
	let p = assetsCache.get(key);
	if (!p) {
		p = loadStudioAssets(u);
		assetsCache.set(key, p);
		// a failed load is not kept: "retry" fetches again
		p.catch(() => assetsCache.delete(key));
	}
	return p;
}

// on a canvas of its own: the first getContext fixes the context attributes, and the renderer
// asks for its own (no antialias, preserveDrawingBuffer)
function hasWebGL2() {
	const gl = document.createElement('canvas').getContext('webgl2');
	gl?.getExtension('WEBGL_lose_context')?.loseContext();
	return !!gl;
}

let token = 0;
/** id of the scene on screen: reloading the same one (SD/HD) keeps the camera */
let shownId: string | null = null;
/** a scene is on screen: the bar stays while another one (or other textures) loads */
const hasScene = ref(false);
const QUALITIES: { value: TextureQuality; label: string; title: string }[] = [
	{ value: 'sd', label: 'SD', title: 'Облегчённые текстуры (до 512 px)' },
	{ value: 'hd', label: 'HD', title: 'Текстуры высокого качества (до 2048 px)' },
];
const MOTION_LEVEL_KEY = 'f76scene.motionLevel';
function storedMotionLevel(): number | null {
	try {
		const v = localStorage.getItem(MOTION_LEVEL_KEY);
		return v === null || !/^\d$/.test(v) ? null : Number(v);
	} catch {
		return null;
	}
}
let resizeObserver: ResizeObserver | null = null;
let visObserver: IntersectionObserver | null = null;
let onScreen = true;

async function open() {
	const v = viewer.value;
	if (!v || !props.load) return;
	const my = ++token;
	status.value = 'loading';
	progress.value = 0;
	errorText.value = '';
	const t0 = performance.now();
	let src: SceneSource | null = null;
	try {
		src = await props.load();
		if (my !== token) return src.dispose();
		let built: BuiltScene;
		try {
			built = await buildScene(src, {
				onProgress: (d, n) => {
					if (my === token) progress.value = d / n;
				},
			});
		} catch (e) {
			src.dispose();
			throw e;
		}
		if (my !== token) return built.dispose();
		const keep = shownId === src.id && v.scene3d ? v.getView() : null;
		await v.setSceneCompiled(built);
		if (my !== token) return;
		shownId = src.id;
		hasScene.value = true;
		if (keep) v.setView(keep);
		status.value = 'ready';
		if (import.meta.env.DEV && !benchStarted && new URLSearchParams(location.search).has('bench3d')) void startBench();
		emit('loaded', {
			id: src.id,
			ms: performance.now() - t0,
			bytes: src.bytesLoaded,
			missing: [...src.missing],
			stats: built.stats,
		});
	} catch (e) {
		if (my !== token) return;
		status.value = 'error';
		errorText.value = e instanceof Error ? e.message : String(e);
		emit('error', errorText.value);
	}
}

// ?bench3d: frame times on this device (f76scene/bench.ts), on the dev server only (scripts/bench-3d.ts);
// behind import.meta.env.DEV the build drops the code and the table
const BenchTable = import.meta.env.DEV ? defineAsyncComponent(() => import('./F76SceneBench.vue')) : null;
const bench = ref<BenchResult | null>(null);
let benchStarted = false;
let fitTo: ((dpr?: number) => void) | null = null;
async function startBench() {
	benchStarted = true;
	const v = viewer.value;
	if (!v || !fitTo) return;
	// full window without a gesture: the case that stuttered on phones
	setPseudoFull(true);
	await nextTick();
	await new Promise((res) => setTimeout(res, 500));
	const { runBench } = await import('@/f76scene/bench');
	bench.value = await runBench(v, canvas.value!, fitTo, (r) => (bench.value = r));
}

function syncOptions() {
	const v = viewer.value;
	if (!v) return;
	v.shadows = props.shadows;
	v.sceneLights = props.sceneLights;
	v.environment = props.environment;
	v.ambientOcclusion = props.ambientOcclusion;
	v.autoRotate = props.autoRotate;
	v.applyOptions();
}

function updatePaused() {
	viewer.value?.setPaused(!onScreen || document.hidden);
}

async function toggleScale() {
	const v = viewer.value;
	if (!v || scaleLoading.value) return;
	if (scaleShown.value) {
		v.setMannequin(null);
		scaleShown.value = false;
		fitDims();
		return;
	}
	scaleLoading.value = true;
	try {
		mannequin ??= loadMannequin(urls().mannequin);
		const g = await mannequin;
		if (viewer.value !== v) return;
		v.setMannequin(g);
		scaleShown.value = true;
		fitDims();
	} catch (e) {
		mannequin = null;
		emit('error', e instanceof Error ? e.message : String(e));
	} finally {
		scaleLoading.value = false;
	}
}

// after every frame: the edges they sit on change as the model turns
function updateDims() {
	const v = viewer.value;
	const el = host.value;
	const box = v?.scene3d?.box;
	dims.value = dimsShown.value && v && el && box ? measureBox(box, v.camera, el.clientWidth, el.clientHeight, lengthUnit.value) : [];
}
// framing() fits the model alone: the lines stand off it and ran out of the view or under the bar
function fitDims() {
	const v = viewer.value;
	const box = v?.scene3d?.box;
	if (!v || !box || !dimsShown.value) return;
	// narrow, the units panel sits above the buttons (the @container rule): clear of it, at whatever height it wrapped to
	const el = host.value;
	const top = props.quality ? 56 : 16;
	let bottom = el && corner.value && narrow.value ? el.clientHeight - corner.value.offsetTop + 16 : 62;
	// a small phone with the panel open: fitTo gives up below a fifth of the height, so the model goes under the panel
	if (el) bottom = Math.min(bottom, el.clientHeight * 0.75 - top);
	v.fitTo(dimensionCorners(box), { top, right: 16, bottom, left: 16 });
}
// the panel moved above the buttons or back
watch(narrow, async () => {
	await nextTick();
	fitDims();
});
watch(lengthUnit, (u) => {
	updateDims();
	try {
		localStorage.setItem(LENGTH_UNIT_KEY, u);
	} catch {
		// private mode or storage off: the choice lasts for this model only
	}
});
const unitLabel = computed(() => LENGTH_UNITS.find((u) => u.value === lengthUnit.value)!.label);
async function toggleUnits() {
	unitsCollapsed.value = !unitsCollapsed.value;
	try {
		localStorage.setItem(UNITS_COLLAPSED_KEY, unitsCollapsed.value ? '1' : '0');
	} catch {
		// storage off: for this model only
	}
	// the model is fitted above the panel (narrow only, where it folds): its height just changed
	await nextTick();
	fitDims();
}
async function toggleDims() {
	dimsShown.value = !dimsShown.value;
	updateDims();
	// the units panel has to be on the page to be measured
	await nextTick();
	fitDims();
}
function resetView() {
	viewer.value?.frame();
	fitDims();
}

// the view on a transparent background (the floor shadow kept), dimensions included, at the canvas resolution
async function saveSnapshot() {
	const v = viewer.value;
	const el = host.value;
	if (!v || !el) return;
	const cv = v.renderTransparent();
	const ctx = cv.getContext('2d')!;
	if (dims.value.length) {
		const css = getComputedStyle(el);
		const accent = css.getPropertyValue('--fo76-viewer-accent').trim() || '#e0b44c';
		drawDimensions(ctx, dims.value, cv.width / el.clientWidth, accent, `600 12px ${css.fontFamily}`);
	}
	const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
	if (!blob) return;
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = props.snapshotName.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.png';
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function toggleFullscreen() {
	if (pseudoFull.value) setPseudoFull(false);
	else if (document.fullscreenElement) void document.exitFullscreen();
	else if (host.value?.requestFullscreen) void host.value.requestFullscreen();
	else setPseudoFull(true);
}
function onFullscreenChange() {
	fullscreen.value = document.fullscreenElement === host.value;
}
function setPseudoFull(on: boolean) {
	pseudoFull.value = on;
	fullscreen.value = on;
	document.documentElement.style.overflow = on ? 'hidden' : '';
}
function onKey(e: KeyboardEvent) {
	if (e.key === 'Escape' && pseudoFull.value) setPseudoFull(false);
}

// Site tooltips (Bootstrap), delegated from the viewer itself and drawn inside it: in full
// screen only the fullscreen element is shown, a tooltip on <body> would be hidden.
let tooltips: { dispose(): void } | null = null;
let Tooltip: typeof import('bootstrap').Tooltip | null = null;
async function initTooltips() {
	({ Tooltip } = await import('bootstrap'));
	if (!mounted || !host.value) return;
	tooltips = new Tooltip(host.value, {
		selector: '[data-bs-toggle="tooltip"]',
		container: host.value,
		trigger: 'hover',
		// dark, as the map's hover tips; no sideways flip, it covered the next switch option
		customClass: 'tooltip-dark',
		fallbackPlacements: ['bottom', 'top'],
	});
}
// a click changes some titles (person, full screen): the next hover builds the tooltip anew
function onButtonClick(e: MouseEvent) {
	const el = (e.target as Element).closest('[data-bs-toggle="tooltip"]');
	if (el) Tooltip?.getInstance(el)?.dispose();
}

let mounted = false;
onMounted(() => {
	mounted = true;
	try {
		const u = localStorage.getItem(LENGTH_UNIT_KEY);
		if (LENGTH_UNITS.some((x) => x.value === u)) lengthUnit.value = u as LengthUnit;
		unitsCollapsed.value = localStorage.getItem(UNITS_COLLAPSED_KEY) !== '0';
	} catch {
		// storage off: metres
	}
	void initTooltips();
	host.value?.addEventListener('click', onButtonClick, true);
	if (!hasWebGL2()) {
		status.value = 'unsupported';
		return;
	}
	document.addEventListener('visibilitychange', updatePaused);
	document.addEventListener('fullscreenchange', onFullscreenChange);
	document.addEventListener('keydown', onKey);
	void init();
});

async function init() {
	status.value = 'loading';
	errorText.value = '';
	let assets: StudioAssets;
	try {
		assets = await studioAssets(urls());
	} catch (e) {
		if (!mounted) return;
		status.value = 'error';
		errorText.value = e instanceof Error ? e.message : String(e);
		emit('error', errorText.value);
		return;
	}
	if (!mounted || !host.value || viewer.value) return;
	let v: Fo76Viewer;
	try {
		// Phones: every frame of a drag is an MSAA HDR pass plus SSAO, and a full-screen canvas at 2x
		// (~1.5 Mpx) stuttered. ~1 Mpx keeps the in-page block at 2x and the full screen near 1.6x.
		const coarse = matchMedia('(pointer: coarse)').matches;
		v = new Fo76Viewer(canvas.value!, assets, {
			background: props.background,
			backdrop: props.backdrop,
			maxPixelRatio: props.maxPixelRatio,
			maxPixels: coarse ? 1_000_000 : undefined,
		});
	} catch (e) {
		status.value = 'error';
		errorText.value = e instanceof Error ? e.message : String(e);
		emit('error', errorText.value);
		return;
	}
	viewer.value = v;
	v.onRender = updateDims;
	// the next model starts where this device ended up; a first visit on a phone starts without MSAA
	v.motion.set(storedMotionLevel() ?? (matchMedia('(pointer: coarse)').matches ? 1 : 0));
	v.motion.onChange = (level) => {
		try {
			localStorage.setItem(MOTION_LEVEL_KEY, String(level));
		} catch {
			// private mode or storage off: the level is found again on the next model
		}
	};
	const el = host.value;
	// computers render at 2x and the browser scales down: MSAA resolves before the tone curve,
	// so bright edges (lamp rims, highlights) stayed stepped at 1x. Capped by maxPixels.
	const fine = !matchMedia('(pointer: coarse)').matches;
	const fit = (dpr?: number) =>
		v.setSize(el.clientWidth || 1, el.clientHeight || 1, dpr ?? (fine ? Math.max(window.devicePixelRatio || 1, 2) : undefined));
	fitTo = fit;
	fit();
	// unrounded, as the @container rule sees it: clientWidth rounded 439.6 up to 440
	const isNarrow = () => el.getBoundingClientRect().width < NARROW_PX;
	narrow.value = isNarrow();
	resizeObserver = new ResizeObserver(() => {
		fit();
		narrow.value = isNarrow();
	});
	resizeObserver.observe(el);
	visObserver = new IntersectionObserver((entries) => {
		onScreen = entries.some((e) => e.isIntersecting);
		updatePaused();
	});
	visObserver.observe(el);
	syncOptions();
	await open();
}

function retry() {
	if (viewer.value) void open();
	else void init();
}

onBeforeUnmount(() => {
	mounted = false;
	host.value?.removeEventListener('click', onButtonClick, true);
	tooltips?.dispose();
	host.value?.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((el) => Tooltip?.getInstance(el)?.dispose());
	token++;
	if (pseudoFull.value) setPseudoFull(false);
	document.removeEventListener('keydown', onKey);
	resizeObserver?.disconnect();
	visObserver?.disconnect();
	document.removeEventListener('visibilitychange', updatePaused);
	document.removeEventListener('fullscreenchange', onFullscreenChange);
	viewer.value?.dispose();
	viewer.value = null;
	void mannequin?.then((g) => g.dispose()).catch(() => {});
});

watch(() => props.load, open);
watch(() => [props.shadows, props.sceneLights, props.environment, props.ambientOcclusion, props.autoRotate], syncOptions);
watch(
	() => props.background,
	(b) => viewer.value?.setBackground(b),
);
watch(
	() => props.backdrop,
	(b) => viewer.value?.setBackdrop(b ?? null),
);

defineExpose({
	viewer,
	reframe: () => viewer.value?.frame(),
	toggleScale,
	snapshot: (type?: string) => viewer.value?.snapshot(type),
	saveSnapshot,
});
</script>

<template>
	<div ref="host" class="fo76-viewer" :class="{ 'fo76-viewer--full': pseudoFull }" :style="{ background }">
		<canvas ref="canvas" class="fo76-viewer__canvas" role="img" :aria-label="`3D-модель: ${snapshotName}`" />
		<component :is="BenchTable" v-if="BenchTable && bench" :bench="bench" />
		<template v-if="dims.length && status === 'ready'">
			<svg class="fo76-viewer__dims" aria-hidden="true">
				<g v-for="(d, i) in dims" :key="i">
					<line v-for="(e, k) in d.ext" :key="k" class="fo76-viewer__dim-ext" :x1="e[0][0]" :y1="e[0][1]" :x2="e[1][0]" :y2="e[1][1]" />
					<line class="fo76-viewer__dim-line" :x1="d.a[0]" :y1="d.a[1]" :x2="d.b[0]" :y2="d.b[1]" />
					<circle class="fo76-viewer__dim-end" :cx="d.a[0]" :cy="d.a[1]" r="2.5" />
					<circle class="fo76-viewer__dim-end" :cx="d.b[0]" :cy="d.b[1]" r="2.5" />
				</g>
			</svg>
			<div v-for="(d, i) in dims" :key="i" class="fo76-viewer__dim-label" :style="{ left: d.at[0] + 'px', top: d.at[1] + 'px' }">
				{{ d.label }}
			</div>
		</template>
		<div v-if="status === 'loading'" class="fo76-viewer__overlay">
			<div class="fo76-viewer__bar"><div :style="{ width: Math.round(progress * 100) + '%' }" /></div>
		</div>
		<div v-else-if="status === 'error'" class="fo76-viewer__overlay fo76-viewer__overlay--text">
			<div>
				<p class="fo76-viewer__error">Не удалось загрузить модель: {{ errorText }}</p>
				<button type="button" class="fo76-viewer__retry" @click="retry">Повторить</button>
			</div>
		</div>
		<div v-else-if="status === 'unsupported'" class="fo76-viewer__overlay fo76-viewer__overlay--text">
			<slot name="unsupported">Браузер не поддерживает WebGL 2</slot>
		</div>
		<Transition name="fo76-viewer-fade">
		</Transition>
		<div v-if="status === 'ready'" ref="corner" class="fo76-viewer__corner" :class="{ 'fo76-viewer__corner--units': dimsShown }">
			<div v-if="dimsShown" class="fo76-viewer__units">
				<button v-if="narrow" type="button" class="fo76-viewer__units-title" :aria-expanded="!unitsCollapsed" :aria-controls="unitsFolded ? undefined : unitsName + '-body'" @click="toggleUnits">
					<span :id="unitsName + '-title'">Единицы измерения<template v-if="unitsFolded">: {{ unitLabel.toLowerCase() }}</template></span>
					<svg viewBox="0 0 12 12" aria-hidden="true" :class="{ 'fo76-viewer__units-chevron--up': unitsCollapsed }">
						<path d="M3 4.5 6 7.5 9 4.5" />
					</svg>
				</button>
				<div v-else :id="unitsName + '-title'" class="fo76-viewer__units-title">Единицы измерения</div>
				<div v-if="!unitsFolded" :id="unitsName + '-body'">
					<div class="fo76-viewer__units-options" role="radiogroup" :aria-labelledby="unitsName + '-title'">
						<label v-for="u in LENGTH_UNITS" :key="u.value">
							<input v-model="lengthUnit" type="radio" :name="unitsName" :value="u.value" />
							{{ u.label }}
						</label>
					</div>
					<div class="fo76-viewer__units-camp">
						Размер области C.A.M.P.: <br />
						<span>{{ CAMP_AREA }}</span>
					</div>
				</div>
			</div>
			<!-- the page's own overlay (controls legend); inside the host so it stays in full screen -->
			<slot name="overlay" />
		</div>
		<div
			v-if="quality && buttons && (status === 'ready' || (status === 'loading' && hasScene))"
			class="fo76-viewer__quality"
			role="group"
			aria-label="Качество текстур"
		>
			<button
				v-for="q in QUALITIES"
				:key="q.value"
				type="button"
				class="fo76-viewer__quality-option"
				:class="{ 'fo76-viewer__quality-option--on': quality === q.value }"
				data-bs-toggle="tooltip"
				:data-bs-title="q.title"
				data-bs-placement="bottom"
				:aria-pressed="quality === q.value"
				:disabled="status === 'loading'"
				@click="quality !== q.value && emit('update:quality', q.value)"
			>
				{{ q.label }}
			</button>
		</div>
		<div v-if="buttons && (status === 'ready' || (status === 'loading' && hasScene))" class="fo76-viewer__buttons">
			<button
				type="button"
				class="fo76-viewer__button"
				:class="{ 'fo76-viewer__button--on': scaleShown }"
				data-bs-toggle="tooltip"
				:data-bs-title="scaleShown ? 'Убрать человека' : 'Человек рядом для масштаба'"
				:aria-label="scaleShown ? 'Убрать человека' : 'Человек рядом для масштаба'"
				:aria-pressed="scaleShown"
				:disabled="scaleLoading"
				@click="toggleScale"
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<circle cx="12" cy="4.5" r="2" />
					<path d="M12 8v7M8 10.5l4-2.5 4 2.5M10 21l2-6 2 6" />
				</svg>
			</button>
			<button
				type="button"
				class="fo76-viewer__button"
				:class="{ 'fo76-viewer__button--on': dimsShown }"
				data-bs-toggle="tooltip"
				:data-bs-title="dimsShown ? 'Скрыть размеры' : 'Показать размеры'"
				:aria-label="dimsShown ? 'Скрыть размеры' : 'Показать размеры'"
				:aria-pressed="dimsShown"
				@click="toggleDims"
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M3 16.5 16.5 3 21 7.5 7.5 21z" />
					<path d="M7 13l1.5 1.5M10 10l2 2M13 7l1.5 1.5" />
				</svg>
			</button>
			<button type="button" class="fo76-viewer__button" data-bs-toggle="tooltip" data-bs-title="Сохранить снимок (PNG)" aria-label="Сохранить снимок (PNG)" @click="saveSnapshot">
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<path d="M4 8h3l2-3h6l2 3h3v11H4z" />
					<circle cx="12" cy="13" r="3.5" />
				</svg>
			</button>
			<button type="button" class="fo76-viewer__button" data-bs-toggle="tooltip" data-bs-title="Исходный ракурс" aria-label="Исходный ракурс" @click="resetView">
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" /></svg>
			</button>
			<button
				type="button"
				class="fo76-viewer__button"
				data-bs-toggle="tooltip"
				:data-bs-title="fullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'"
				:aria-label="fullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'"
				@click="toggleFullscreen"
			>
				<svg v-if="!fullscreen" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
				<svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" /></svg>
			</button>
		</div>
	</div>
</template>

<style scoped>
.fo76-viewer {
	container-type: inline-size;
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden;
}
.fo76-viewer--full {
	position: fixed;
	inset: 0;
	z-index: 2000;
	width: auto;
	height: auto;
}
.fo76-viewer__canvas {
	display: block;
	width: 100%;
	height: 100%;
	outline: none;
	cursor: grab;
}
.fo76-viewer__canvas:active {
	cursor: grabbing;
}
.fo76-viewer__dims {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	pointer-events: none;
	overflow: visible;
}
.fo76-viewer__dim-line,
.fo76-viewer__dim-ext {
	stroke: var(--fo76-viewer-accent, #e0b44c);
	stroke-linecap: round;
}
.fo76-viewer__dim-line {
	stroke-width: 1.5;
}
.fo76-viewer__dim-ext {
	stroke-width: 1;
	opacity: 0.55;
}
.fo76-viewer__dim-end {
	fill: var(--fo76-viewer-accent, #e0b44c);
}
/* the look drawDimensions gives the snapshot */
.fo76-viewer__dim-label {
	position: absolute;
	transform: translate(-50%, -50%);
	height: 20px;
	padding: 0 7px;
	border-radius: 4px;
	background: rgba(0, 0, 0, 0.7);
	color: #fff;
	font-size: 12px;
	font-weight: 600;
	line-height: 20px;
	white-space: nowrap;
	pointer-events: none;
}
.fo76-viewer__overlay {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	pointer-events: none;
}
.fo76-viewer__overlay--text {
	color: #c9c9c9;
	font-size: 0.9rem;
	padding: 1rem;
	text-align: center;
}
.fo76-viewer-fade-enter-active,
.fo76-viewer-fade-leave-active {
	transition: opacity 0.25s;
}
.fo76-viewer-fade-enter-from,
.fo76-viewer-fade-leave-to {
	opacity: 0;
}
.fo76-viewer__error {
	margin: 0 0 0.75rem;
}
.fo76-viewer__retry {
	pointer-events: auto;
	padding: 0.35rem 0.9rem;
	border: 1px solid rgba(255, 255, 255, 0.25);
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.35);
	color: #ddd;
	cursor: pointer;
}
.fo76-viewer__retry:hover,
.fo76-viewer__retry:focus-visible {
	background: rgba(0, 0, 0, 0.55);
	color: #fff;
}
.fo76-viewer__bar {
	width: 40%;
	height: 3px;
	background: rgba(255, 255, 255, 0.12);
	border-radius: 2px;
	overflow: hidden;
}
.fo76-viewer__bar > div {
	height: 100%;
	background: var(--fo76-viewer-accent, #e0b44c);
	transition: width 0.15s;
}
.fo76-viewer__buttons {
	position: absolute;
	right: 14px;
	bottom: 14px;
	display: flex;
	gap: 8px;
}
/* flex centring: the site's button and svg styles (line-height, vertical-align) shifted the icons */
.fo76-viewer__button {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 36px;
	height: 36px;
	padding: 0;
	border: 0;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.35);
	color: #ddd;
	cursor: pointer;
}
/* touch screens keep :hover on the last tapped element */
@media (hover: hover) {
	.fo76-viewer__button:hover {
		background: rgba(0, 0, 0, 0.55);
		color: #fff;
	}
}
.fo76-viewer__button:focus-visible {
	background: rgba(0, 0, 0, 0.55);
	color: #fff;
}
.fo76-viewer__button.fo76-viewer__button--on {
	background: rgba(0, 0, 0, 0.6);
	color: var(--fo76-viewer-accent, #e0b44c);
}
.fo76-viewer__corner {
	position: absolute;
	left: 14px;
	bottom: 14px;
	display: flex;
	flex-direction: column;
	/* the units panel and the legend under it, one width */
	align-items: stretch;
	gap: 8px;
	pointer-events: none;
}
/* in the dark glass of the legend under it */
.fo76-viewer__units {
	padding: 8px 10px;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.35);
	color: #ddd;
	font-size: 0.75rem;
	line-height: 1;
	pointer-events: auto;
	user-select: none;
}
.fo76-viewer__units-title {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	width: 100%;
	padding: 0;
	border: 0;
	background: none;
	color: #fff;
	font: inherit;
	font-weight: 600;
	line-height: inherit;
	text-align: left;
}
button.fo76-viewer__units-title {
	cursor: pointer;
}
.fo76-viewer__units-title:not([aria-expanded='false']) {
	margin-bottom: 8px;
}
.fo76-viewer__units-title svg {
	flex: none;
	width: 12px;
	height: 12px;
	fill: none;
	stroke: currentColor;
	stroke-width: 1.5;
	stroke-linecap: round;
	stroke-linejoin: round;
	transition: transform 0.15s;
}
.fo76-viewer__units-chevron--up {
	transform: rotate(180deg);
}
.fo76-viewer__units-camp {
	margin-top: 12px;
	line-height: 1.4;
}
.fo76-viewer__units-camp span {
	white-space: nowrap;
	color: #fff;
	font-weight: 600;
}
.fo76-viewer__units-options {
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.fo76-viewer__units label {
	display: flex;
	align-items: center;
	gap: 8px;
	white-space: nowrap;
	cursor: pointer;
}
/* NARROW_PX: no room beside the five buttons, so above them in one line */
@container (width < 440px) {
	/* from edge to edge of the buttons row, never wider; the legend alone keeps its place beside them */
	.fo76-viewer__corner--units {
		right: 14px;
		bottom: 58px;
	}
	.fo76-viewer__units {
		font-size: 0.6875rem;
	}
	.fo76-viewer__units-camp br {
		display: none;
	}
	.fo76-viewer__units-options {
		flex-direction: row;
		flex-wrap: wrap;
		gap: 8px 12px;
	}
}
.fo76-viewer__units input {
	width: 12px;
	height: 12px;
	margin: 0;
	accent-color: var(--fo76-viewer-accent, #e0b44c);
	cursor: pointer;
}
.fo76-viewer__quality {
	position: absolute;
	top: 14px;
	right: 14px;
	display: flex;
	padding: 3px;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.35);
}
.fo76-viewer__quality-option {
	min-width: 36px;
	height: 28px;
	padding: 0 8px;
	border: 0;
	border-radius: 4px;
	background: none;
	color: #ddd;
	font-size: 0.75rem;
	font-weight: 600;
	letter-spacing: 0.02em;
	cursor: pointer;
}
@media (hover: hover) {
	.fo76-viewer__quality-option:hover:not(.fo76-viewer__quality-option--on) {
		color: #fff;
		background: rgba(255, 255, 255, 0.08);
	}
}
.fo76-viewer__quality-option:focus-visible {
	color: #fff;
	background: rgba(255, 255, 255, 0.08);
}
.fo76-viewer__quality-option--on {
	background: var(--fo76-viewer-accent, #e0b44c);
	color: #111;
	cursor: default;
}
.fo76-viewer__quality-option:disabled:not(.fo76-viewer__quality-option--on) {
	cursor: progress;
	opacity: 0.6;
}
.fo76-viewer__button:disabled {
	opacity: 0.6;
	cursor: progress;
}
.fo76-viewer__button svg {
	display: block;
	width: 20px;
	height: 20px;
	fill: none;
	stroke: currentColor;
	stroke-width: 2;
	stroke-linecap: round;
	stroke-linejoin: round;
}
</style>
