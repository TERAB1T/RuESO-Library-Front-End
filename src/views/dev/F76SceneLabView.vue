<script setup lang="ts">
// Dev-only test bench for the 3D pack (route registered only in dev): every scene of the pack
// with a search on the left, the site's own viewer on the right. ↑/↓ step through the list.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import lutUrl from '@/assets/f76scene/filmic_hc.lut?url';
import envUrl from '@/assets/f76scene/studio_env.webp?url';
import mannequinUrl from '@/assets/f76scene/mannequin.bin?url';
import type { LoadedInfo } from '@/components/F76SceneViewer.vue';
import type { PackIndex } from '@/f76scene/packFormat';
import type { SceneSource } from '@/f76scene/source';

// three.js only in the browser, as on the item page
const F76SceneViewer = defineAsyncComponent(() => import('@/components/F76SceneViewer.vue'));
const PACK = '/public/3d/f76/camp/';
const STUDIO = { lut: lutUrl, env: envUrl, mannequin: mannequinUrl };
const TIERS = { desktop: 'ПК', mobile: 'телефон' } as const;

type Entry = PackIndex['scenes'][number];

const route = useRoute();
const router = useRouter();
const entries = ref<Entry[]>([]);
const indexError = ref('');
const filter = ref('');
const tier = ref<keyof typeof TIERS>('desktop');
const selected = ref<string | null>(typeof route.query.id === 'string' ? route.query.id : null);
const info = ref<LoadedInfo | null>(null);
const loadError = ref('');
const load = shallowRef<(() => Promise<SceneSource>) | null>(null);
const listEl = ref<HTMLDivElement>();
const mounted = ref(false);
let maxTexture: Record<string, number> = {};

const filtered = computed(() => {
	const f = filter.value.trim().toLowerCase();
	if (!f) return entries.value;
	return entries.value.filter(
		(e) => e.id.includes(f) || e.name?.toLowerCase().includes(f) || e.nameEn?.toLowerCase().includes(f),
	);
});
// thousands of rows would slow every keystroke; the search narrows it down anyway
const shown = computed(() => filtered.value.slice(0, 400));
const current = computed(() => entries.value.find((e) => e.id === selected.value) ?? null);
const mb = (b: number) => (b / 1048576).toFixed(2) + ' МБ';

function open() {
	info.value = null;
	loadError.value = '';
	const id = selected.value;
	if (!id) return;
	const max = maxTexture[tier.value] ?? 2048;
	load.value = async () => {
		const { PackedSceneSource } = await import('@/f76scene/packed');
		return PackedSceneSource.load(PACK, id, max);
	};
}

function select(id: string) {
	selected.value = id;
	void router.replace({ query: { ...route.query, id } });
}

function step(d: number) {
	const list = filtered.value;
	if (!list.length) return;
	const i = list.findIndex((e) => e.id === selected.value);
	const next = list[Math.max(0, Math.min(list.length - 1, i + d))]!;
	select(next.id);
	listEl.value?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
}

function onKey(e: KeyboardEvent) {
	if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
	e.preventDefault();
	step(e.key === 'ArrowDown' ? 1 : -1);
}

watch([selected, tier], open);

onMounted(async () => {
	mounted.value = true;
	window.addEventListener('keydown', onKey);
	try {
		const res = await fetch(PACK + 'index.json');
		if (!res.ok) throw new Error(`index.json: HTTP ${res.status}`);
		// the dev server answers a missing file with the app's HTML
		if (!res.headers.get('content-type')?.includes('json')) throw new Error(`${PACK}index.json не найден: пакет не собран или ссылка public/3d/f76/camp не туда`);
		const idx = (await res.json()) as PackIndex;
		maxTexture = Object.fromEntries(Object.entries(idx.tiers).map(([k, t]) => [k, t.maxTexture]));
		entries.value = [...idx.scenes].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id, 'ru'));
		if (!selected.value && entries.value[0]) select(entries.value[0].id);
		else open();
	} catch (e) {
		indexError.value = e instanceof Error ? e.message : String(e);
	}
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
	<div class="lab">
		<aside class="lab-list">
			<input v-model="filter" class="form-control" type="search" placeholder="Название или FormID" />
			<div class="lab-count">{{ filtered.length }} из {{ entries.length }}<template v-if="filtered.length > shown.length">, показаны первые {{ shown.length }}</template></div>
			<p v-if="indexError" class="lab-error">{{ indexError }}</p>
			<div ref="listEl" class="lab-rows">
				<button
					v-for="e in shown"
					:key="e.id"
					type="button"
					class="lab-row"
					:class="{ active: e.id === selected }"
					:data-id="e.id"
					@click="select(e.id)"
				>
					<span class="lab-name">{{ e.name || e.nameEn || '—' }}</span>
					<span class="lab-id">{{ e.id }} · {{ mb(e.bytes[tier] ?? 0) }}</span>
				</button>
			</div>
		</aside>
		<section class="lab-main">
			<header class="lab-head">
				<div>
					<div class="lab-title">{{ current?.name || current?.nameEn || selected || '—' }}</div>
					<div class="lab-meta">
						<template v-if="current">{{ current.nameEn }} · {{ current.id }}</template>
						<template v-if="info"> · загрузка {{ Math.round(info.ms) }} мс · {{ mb(info.bytes) }}</template>
						<span v-if="info?.missing.length" class="lab-warn"> · нет текстур: {{ info.missing.length }}</span>
						<span v-if="loadError" class="lab-warn"> · {{ loadError }}</span>
					</div>
				</div>
				<div class="lab-tools">
					<div class="btn-group btn-group-sm" role="group" aria-label="Уровень текстур">
						<button
							v-for="(label, key) in TIERS"
							:key="key"
							type="button"
							class="btn"
							:class="tier === key ? 'btn-primary' : 'btn-outline-secondary'"
							@click="tier = key"
						>
							{{ label }}
						</button>
					</div>
					<RouterLink v-if="current" :to="`/f76-camp/${current.id.slice(2)}`" class="btn btn-sm btn-outline-secondary">Страница предмета</RouterLink>
				</div>
			</header>
			<div class="lab-stage">
				<F76SceneViewer v-if="mounted" :load="load" :studio="STUDIO" background="#1f1f22" @loaded="info = $event" @error="loadError = $event" />
			</div>
			<p class="lab-hint">↑/↓ — следующая модель списка</p>
		</section>
	</div>
</template>

<style scoped lang="scss">
.lab {
	display: grid;
	grid-template-columns: 320px 1fr;
	gap: 1rem;
	height: calc(100vh - 8rem);
	min-height: 480px;
	margin: 1rem 0;
}

.lab-list {
	display: flex;
	flex-direction: column;
	min-height: 0;
}

.lab-count {
	margin: 0.4rem 0;
	font-size: 0.85rem;
	color: #a1a1aa;
}

.lab-rows {
	flex: 1;
	overflow-y: auto;
	border-radius: 8px;
	background: rgba(255, 255, 255, 0.03);
}

.lab-row {
	display: block;
	width: 100%;
	padding: 0.4rem 0.75rem;
	border: 0;
	background: none;
	color: inherit;
	text-align: left;

	&:hover {
		background: rgba(255, 255, 255, 0.05);
	}

	&.active {
		background: rgba(var(--bs-primary-rgb), 0.15);
		color: var(--bs-primary);
	}
}

.lab-name {
	display: block;
	font-size: 0.9rem;
	line-height: 1.3;
}

.lab-id {
	font-size: 0.75rem;
	color: #71717a;
}

.lab-main {
	display: flex;
	flex-direction: column;
	min-width: 0;
	min-height: 0;
}

.lab-head {
	display: flex;
	justify-content: space-between;
	align-items: flex-start;
	gap: 1rem;
	margin-bottom: 0.5rem;
}

.lab-title {
	font-size: 1.1rem;
	font-weight: 600;
}

.lab-meta {
	font-size: 0.85rem;
	color: #a1a1aa;
}

.lab-warn,
.lab-error {
	color: #f87171;
}

.lab-tools {
	display: flex;
	gap: 0.5rem;
	flex-shrink: 0;
}

.lab-stage {
	flex: 1;
	min-height: 0;
	border-radius: 8px;
	overflow: hidden;
}

.lab-hint {
	margin: 0.4rem 0 0;
	font-size: 0.8rem;
	color: #71717a;
}
</style>
