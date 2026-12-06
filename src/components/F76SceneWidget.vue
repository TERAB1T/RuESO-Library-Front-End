<script setup lang="ts">
// A poster with a "load the model" button. Nothing is drawn before the click: compiling the
// shaders stalls the page for up to a second. On computers the files are downloaded ahead,
// once the block is on screen and the browser is idle, so the click only has to build the scene.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import lutUrl from '@/assets/f76scene/filmic_hc.lut?url';
import envUrl from '@/assets/f76scene/studio_env.webp?url';
import mannequinUrl from '@/assets/f76scene/mannequin.bin?url';
import type { TextureQuality } from '@/f76scene/packed';
import type { SceneSource } from '@/f76scene/source';

const props = withDefaults(
	defineProps<{
		/** FormID, 0x… */
		id: string;
		/** pack root URL ending in '/' */
		packBase?: string;
		/** the item render under the button; the viewer opens on the same framing */
		poster?: string;
		posterAlt?: string;
		/** file name of a saved snapshot, without the extension */
		snapshotName?: string;
		/** mouse legend over the model (left button, right button, wheel); devices with a mouse only */
		controls?: { rotate: string; pan: string; zoom: string };
	}>(),
	{ packBase: '/public/3d/f76/camp/', poster: undefined, posterAlt: '', snapshotName: undefined, controls: undefined },
);

const controlItems = computed(() => {
	const c = props.controls;
	return c
		? [
				{ part: 'left', text: c.rotate },
				{ part: 'right', text: c.pan },
				{ part: 'wheel', text: c.zoom },
			]
		: [];
});

const STUDIO = { lut: lutUrl, env: envUrl, mannequin: mannequinUrl };
// as behind the emote videos (measured off a frame of one)
const BACKDROP = { centre: '#424342', edge: '#222322' };
// the same backdrop under the poster, so loading the model does not change it: an ellipse on the
// frame, centre 45% from the top, smoothstep(0.15, 0.75) of the distance (backdrop.ts) in a few stops
const POSTER_BACKGROUND = (() => {
	const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
	const [a, b] = [hex(BACKDROP.centre), hex(BACKDROP.edge)];
	const stops = Array.from({ length: 7 }, (_, k) => {
		const d = 0.15 + (0.6 * k) / 6;
		const x = (d - 0.15) / 0.6;
		const t = x * x * (3 - 2 * x);
		const c = a.map((v, i) => Math.round(v + (b[i]! - v) * t));
		return `rgb(${c.join(' ')}) ${(d * 100).toFixed(1)}%`;
	});
	return `radial-gradient(ellipse 100% 100% at 50% 45%, ${stops.join(', ')})`;
})();

const loadViewer = () => import('./F76SceneViewer.vue');
const Viewer = defineAsyncComponent(loadViewer);
const root = ref<HTMLDivElement>();
const active = ref(false);
const starting = ref(false);
const noAvif = ref(false);
const posterFailed = ref(false);
const loader = shallowRef<(() => Promise<SceneSource>) | null>(null);
const quality = ref<TextureQuality>('hd');
// the visitor's SD/HD choice, for every model
const QUALITY_KEY = 'f76scene.textureQuality';
function storedQuality(): TextureQuality | null {
	try {
		const v = localStorage.getItem(QUALITY_KEY);
		return v === 'sd' || v === 'hd' ? v : null;
	} catch {
		return null;
	}
}

let prefetched: { key: string; source: Promise<SceneSource> } | null = null;
let observer: IntersectionObserver | null = null;
const sourceKey = () => props.packBase + props.id;

// Phones and data saving: the traffic is not spent on a model that may never be opened.
function canPrefetch() {
	const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
	return !nav.connection?.saveData && !matchMedia('(pointer: coarse)').matches;
}

function prefetch() {
	if (prefetched || active.value) return;
	const { id, packBase } = props;
	const source = (async () => {
		void loadViewer();
		for (const url of [lutUrl, envUrl]) void fetch(url).then((r) => r.arrayBuffer()).catch(() => {});
		const { PackedSceneSource, TEXTURE_SIZE, chooseTextureQuality, supportsAvif } = await import('@/f76scene/packed');
		if (!(await supportsAvif())) throw new Error('no AVIF');
		return PackedSceneSource.load(packBase, id, TEXTURE_SIZE[storedQuality() ?? chooseTextureQuality()]);
	})();
	source.catch(() => {});
	prefetched = { key: packBase + id, source };
}

// Textures (dozens of files) only on a hover: a page view alone, crawlers included, fetches just the scene file
function prefetchTextures() {
	if (active.value || !canPrefetch()) return;
	prefetch();
	prefetched?.source.then((s) => (s as { prefetch?: () => void }).prefetch?.()).catch(() => {});
}

function watchVisible() {
	observer?.disconnect();
	observer = null;
	if (!root.value || !canPrefetch()) return;
	observer = new IntersectionObserver(
		(entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			observer?.disconnect();
			observer = null;
			if ('requestIdleCallback' in window) requestIdleCallback(prefetch, { timeout: 3000 });
			else setTimeout(prefetch, 500);
		},
		{ rootMargin: '200px' },
	);
	observer.observe(root.value);
}

onMounted(() => {
	watchVisible();
	// ?bench3d on the dev server (f76scene/bench.ts): load without the click, the viewer then runs the benchmark
	if (import.meta.env.DEV && new URLSearchParams(location.search).has('bench3d')) void start();
});
onBeforeUnmount(() => observer?.disconnect());

async function makeLoader(q?: TextureQuality) {
	const { PackedSceneSource, TEXTURE_SIZE, chooseTextureQuality } = await import('@/f76scene/packed');
	const fresh = q === undefined;
	quality.value = q ?? storedQuality() ?? chooseTextureQuality();
	const max = TEXTURE_SIZE[quality.value];
	const { id, packBase } = props;
	const load = () => PackedSceneSource.load(packBase, id, max);
	// the prefetched source (default quality) is handed over once; a retry loads afresh
	let first = fresh && prefetched?.key === sourceKey() ? prefetched.source.catch(load) : null;
	// the viewer may never take it (unmount, retry): its rejection must not surface as unhandled
	first?.catch(() => {});
	prefetched = null;
	return () => {
		const s = first ?? load();
		first = null;
		return s;
	};
}

async function start() {
	if (starting.value) return;
	starting.value = true;
	try {
		const { supportsAvif } = await import('@/f76scene/packed');
		if (!(await supportsAvif())) {
			noAvif.value = true;
			return;
		}
		loader.value = await makeLoader();
		active.value = true;
	} finally {
		starting.value = false;
	}
}

// the switch in the viewer: same scene, other textures (the viewer keeps the camera)
async function setQuality(q: TextureQuality) {
	if (q === quality.value || !active.value) return;
	try {
		localStorage.setItem(QUALITY_KEY, q);
	} catch {
		// private mode or storage off: the choice lasts for this model only
	}
	loader.value = await makeLoader(q);
}

// Another item in the same page component (client-side navigation): back to the poster.
watch(
	() => [props.id, props.packBase],
	() => {
		active.value = false;
		noAvif.value = false;
		posterFailed.value = false;
		loader.value = null;
		prefetched = null;
		watchVisible();
	},
);
</script>

<template>
	<div ref="root" class="scene-widget" :style="{ background: POSTER_BACKGROUND }" @pointerenter="prefetchTextures">
		<Viewer v-if="active" :load="loader" :studio="STUDIO" :background="BACKDROP.edge" :backdrop="BACKDROP" :quality="quality" :snapshot-name="snapshotName ?? id" @update:quality="setQuality">
			<template v-if="controls" #overlay>
				<ul class="scene-widget-controls">
					<li v-for="c in controlItems" :key="c.part">
						<svg class="scene-widget-mouse" viewBox="0 0 16 22" aria-hidden="true">
							<path :class="{ on: c.part === 'left' }" d="M8 1A7 7 0 0 0 1 8V9H8Z" />
							<path :class="{ on: c.part === 'right' }" d="M8 1A7 7 0 0 1 15 8V9H8Z" />
							<rect x="1" y="1" width="14" height="20" rx="7" />
							<path d="M1 9H15M8 1V9" />
							<rect :class="{ on: c.part === 'wheel' }" x="6.75" y="3" width="2.5" height="4.5" rx="1.25" />
						</svg>
						<span>{{ c.text }}</span>
					</li>
				</ul>
			</template>
		</Viewer>
		<!-- the whole poster starts it; the button is what the keyboard and screen readers get -->
		<div v-else class="scene-widget-idle" :class="{ 'scene-widget-idle--ready': !noAvif }" @click="!noAvif && start()">
			<img v-if="poster && !posterFailed" class="scene-widget-poster" :src="poster" :alt="posterAlt" width="512" height="512" loading="lazy" @error="posterFailed = true" />
			<p v-if="noAvif" class="scene-widget-note">Браузер не поддерживает формат текстур модели (AVIF). Обновите браузер, чтобы посмотреть её в 3D.</p>
			<button v-else type="button" class="btn btn-primary scene-widget-start" :disabled="starting" @click.stop="start">
				<svg class="scene-widget-cube me-2" width="16" height="16" viewBox="0 0 512 512" fill="currentColor" aria-hidden="true">
					<path d="M224.3-2.5c19.8-11.4 44.2-11.4 64 0L464.2 99c19.8 11.4 32 32.6 32 55.4l0 203c0 22.9-12.2 44-32 55.4L288.3 514.5c-19.8 11.4-44.2 11.4-64 0L48.5 413c-19.8-11.4-32-32.6-32-55.4l0-203c0-22.9 12.2-44 32-55.4L224.3-2.5zm207.8 360l0-166.1-143.8 83 0 166.1 143.8-83z" />
				</svg>Загрузить 3D-модель
			</button>
		</div>
	</div>
</template>

<style scoped lang="scss">
.scene-widget {
	--fo76-viewer-accent: var(--bs-primary);
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden;
}

.scene-widget-idle {
	width: 100%;
	height: 100%;
}

.scene-widget-idle--ready {
	cursor: pointer;
}

// blurred and dimmed so the button stands out; a little clearer under the pointer
.scene-widget-poster {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: contain;
	filter: blur(6px) brightness(0.5);
	transition: filter 0.2s;
}

.scene-widget-idle--ready:hover .scene-widget-poster {
	filter: blur(6px) brightness(0.6);
}

// the viewer puts it bottom left (the buttons take the right), in the same dark glass as SD/HD;
// never in the way of the pointer
.scene-widget-controls {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin: 0;
	padding: 8px 10px;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.35);
	list-style: none;
	color: #ddd;
	font-size: 0.75rem;
	line-height: 1;
	pointer-events: none;
	user-select: none;

	li {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	// phones and tablets: no mouse; the viewer shows its own two-finger hint
	@media (hover: none), (pointer: coarse) {
		display: none;
	}
}

.scene-widget-cube {
	width: 1em;
	height: 1em;
	overflow: visible;
	vertical-align: -0.125em;
}

.scene-widget-mouse {
	flex: none;
	width: 12px;
	height: 17px;
	fill: none;
	stroke: currentColor;
	stroke-width: 1.4;

	.on {
		fill: var(--fo76-viewer-accent);
		stroke: var(--fo76-viewer-accent);
	}
}

// main.scss recolours .btn-primary only for hover/focus/active; the disabled state (while three.js
// loads) and the focus ring would otherwise fall back to Bootstrap's blue.
.scene-widget-start {
	--bs-btn-disabled-bg: var(--bs-primary-hover);
	--bs-btn-disabled-border-color: var(--bs-primary-hover);
	--bs-btn-disabled-color: black;
	--bs-btn-disabled-opacity: 1;
	--bs-btn-focus-shadow-rgb: var(--bs-primary-rgb);
	position: absolute;
	left: 50%;
	top: 50%;
	transform: translate(-50%, -50%);
	white-space: nowrap;
}

.scene-widget-note {
	position: absolute;
	left: 1rem;
	right: 1rem;
	bottom: 1rem;
	margin: 0;
	padding: 0.75rem;
	border-radius: 8px;
	background: rgba(0, 0, 0, 0.6);
	color: #d4d4d8;
	font-size: 0.9rem;
	text-align: center;
}
</style>
