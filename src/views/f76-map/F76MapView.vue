<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, onServerPrefetch, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useHead } from '@unhead/vue';
import { faCheck, faChevronDown, faChevronLeft, faChevronRight, faCircleInfo, faExpand, faFont, faLayerGroup, faLink, faMagnifyingGlass, faMinus, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useFetchMapData, useFetchMapItemCatalog, useFetchMapItemPoints, useFetchMapLayers, useFetchMapMarkerArea, useFetchMapUpdated } from '@/composables/useApi';
import { formatDateTime, pluralizeRu } from '@/utils';
import F76MapCanvas from '@/components/F76MapCanvas.vue';
import { COLLECTABLE_NAMES, ITEM_CATEGORY_NAMES, NUKE_FLUX, POINT_COLORS, REPEATABLE_LAYERS, ZONE_ALLOWED, ZONE_ALLOWED_LEGEND, ZONE_BLOCKED, ZONE_COLORS, ZONE_LOCATION, ZONE_NEAR_BLOCKED, ZONE_NUKE_PROTECTED, ZONE_WATER, FIND_COLOR_COUNT, FISH_COLORS, SPAWN_CHANCE_DEFAULT, fishMonth, fishName, formatChance, fishPointColor, fishZoneColor, itemColorIndex, layerColorIndex, regionZoneColor, treasureLabel } from '@/f76Map';

import type { FunctionalComponent } from 'vue';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import type { ReactiveHead } from '@unhead/vue';
import type { F76MapFishZones, F76MapItem, F76MapItemGroup, F76MapItemPoints } from '@/types';
import type { F76MapPoint, F76MapStyle, F76MapZone } from '@/f76Map';

const TITLE = 'Интерактивная карта Fallout 76';
const DESCRIPTION = 'Интерактивная карта Аппалачии из Fallout 76: локации с игровыми значками, пупсы, журналы, торговцы, зоны запрета C.A.M.P., поиск хлама и ресурсов. Данные берутся прямо из файлов игры.';
const SKELETON_ROWS = 14;
const MAP_STYLES: F76MapStyle[] = ['paper', 'military', 'satellite'];
const MAP_STYLE_TITLES: Record<F76MapStyle, string> = { paper: 'Обычная карта', military: 'Топографическая карта', satellite: 'Спутник' };
// Search results shown before "show all"
const ITEM_RESULTS_SHORT = 8;
const TREASURE_RESULTS_SHORT = 5;
const TREASURE_LAYER = 'treasure-maps';
const ITEM_RESULTS_MAX = 100;
// The map texture's size, in the pixels points are given in
const MAP_SIZE = 4096;
// White, like the first find: the coordinate point opens selected, under the pin, so the two aren't confused
const COORDINATE_COLOR = POINT_COLORS.indexOf('#ffffff');

const route = useRoute();
const router = useRouter();

const { data: mapData, suspense: mapSuspense, isPending: isMapPending, isError: isMapError } = useFetchMapData();
const { data: updatedData } = useFetchMapUpdated();

onServerPrefetch(async () => {
	await mapSuspense();
});

// State from the URL is applied after mount: the SSR cache ignores these query params, so the server
// render and hydration always use the defaults.
const mapStyle = ref<F76MapStyle>('paper');
// Offered once the canvas has checked it: the files are there and the browser decodes AVIF
const satelliteAvailable = ref(false);
const shownStyles = computed(() => MAP_STYLES.filter(s => s !== 'satellite' || satelliteAvailable.value));
const regionId = ref<string | null>(null);
const selectedId = ref<string | null>(null);
const highlightId = ref<string | null>(null);
const activeLayers = ref<string[]>([]);
// Items, resources and fish on the map: 'i-<item id>', 'c-<component id>', 'g-<challenge group id>', 'f-<fish id>'; each has its own color, so there are
// as many as colors, and fish (colored apart) as many as fish colors
const activeFinds = ref<string[]>([]);
const MAX_FINDS = FIND_COLOR_COUNT;
// Past either limit the oldest find (or fish) goes
const capFinds = (keys: string[]) => {
	const fish = keys.filter(key => key.startsWith('f-'));
	const dropped = new Set(fish.slice(0, Math.max(0, fish.length - FISH_COLORS.length)));
	return keys.filter(key => !dropped.has(key)).slice(-MAX_FINDS);
};
const showIcons = ref(true);
const showLabels = ref(true);
const showRegionLabels = ref(true);
const search = ref('');
const showAllItemResults = ref(false);
const showAllTreasureResults = ref(false);
// Icons as plain inline SVG sized in em: the FontAwesome component's styles are injected from JS, so in the SSR
// markup (slow connection, page refresh) its icons rendered at full size until the script ran
const Icon: FunctionalComponent<{ icon: IconDefinition }> = ({ icon }) => {
	const [width, height, , , path] = icon.icon;
	return h('svg', {
		viewBox: `0 0 ${width} ${height}`, width: `${width / height}em`, height: '1em',
		fill: 'currentColor', 'aria-hidden': 'true', style: 'overflow: visible; vertical-align: -0.125em',
	}, (Array.isArray(path) ? path : [path]).map(d => h('path', { d })));
};
Icon.props = ['icon'];

const tab = ref<'layers' | 'locations'>('layers');
const isObjectsOpen = ref(true);
// Long lists, opened on demand
const isOresOpen = ref(false);
const isJunkOpen = ref(false);
// Mobile: the panel covers the map; desktop: it can be collapsed to give the map the whole width
const isPanelOpen = ref(false);
const isPanelCollapsed = ref(false);
// The panel lies over the map, so collapsing it never resizes the canvas; the map keeps its center clear of it.
// Must match $panel-width and the mobile breakpoint in the styles.
const PANEL_WIDTH = 480;
const mobileQuery = import.meta.env.SSR ? null : window.matchMedia('(max-width: 767.98px)');
const isMobile = ref(false);
// Below this width the open legend (bottom left, right of the panel) reaches under the point card (top right)
const narrowQuery = import.meta.env.SSR ? null : window.matchMedia('(max-width: 1119.98px)');
const isNarrow = ref(false);
const onMobileChange = () => {
	isMobile.value = mobileQuery!.matches;
	isNarrow.value = narrowQuery!.matches;
};
const coveredLeft = computed(() => isMobile.value || isPanelCollapsed.value ? 0 : PANEL_WIDTH);

const canvas = ref<InstanceType<typeof F76MapCanvas>>();

// The map menu opens on click, like the navbar dropdowns; a choice, a click elsewhere or Esc closes it
const styleMenu = ref<HTMLElement>();
const isStyleMenuOpen = ref(false);
// Search results drop down over the panel instead of replacing it: the tabs and filters stay reachable while a query
// is typed. A tap elsewhere or Esc closes them, focusing the field brings them back.
const searchBox = ref<HTMLElement>();
const isResultsOpen = ref(false);
// Arrows walk the rows as in the Bootstrap docs search: down from the field to the first row, up from it back to the field
const onResultsArrow = (e: KeyboardEvent) => {
	const box = searchBox.value;
	if (!box || !isResultsOpen.value) return;
	const rows = [...box.querySelectorAll<HTMLElement>('.map-search-results button:not(:disabled)')];
	if (!rows.length) return;
	e.preventDefault();
	const i = rows.indexOf(document.activeElement as HTMLElement);
	if (e.key === 'ArrowDown') rows[Math.min(i + 1, rows.length - 1)]!.focus();
	else if (i <= 0) box.querySelector('input')!.focus();
	else rows[i - 1]!.focus();
};
// Esc from a row too: the row goes away with the list, so the focus returns to the field
// Closing by keyboard leaves no mouseleave: a location row's map highlight would stay on
const hideResults = (focusField: boolean) => {
	// Focus first: the field's focus handler opens the list
	if (focusField) searchBox.value?.querySelector('input')!.focus();
	isResultsOpen.value = false;
	highlightId.value = null;
};
const closeResults = () => {
	if (isResultsOpen.value) hideResults(true);
};
// The first Esc closes the list and keeps the query; with the list closed, the field's own Esc clears it
const onSearchEsc = (e: KeyboardEvent) => {
	if (isResultsOpen.value && query.value) e.preventDefault();
};
// Tab out of the field and the list: the list would hide the tabs that take the focus next
const onSearchFocusOut = (e: FocusEvent) => {
	if (isResultsOpen.value && !searchBox.value?.contains(e.relatedTarget as Node | null)) hideResults(false);
};
// The picked row leaves with the list: on desktop the focus goes back to the field instead of the page;
// on a phone the panel closes and a focused field would bring up the keyboard
const pickLocation = (formId: string) => {
	selectMarker(formId, true);
	hideResults(!isMobile.value);
};
// Esc returns the focus to the button: the list it was in goes away
const closeStyleMenu = () => {
	if (!isStyleMenuOpen.value) return;
	isStyleMenuOpen.value = false;
	styleMenu.value?.querySelector<HTMLElement>('.map-style-button')?.focus();
};
const onDocumentPointerDown = (e: PointerEvent) => {
	if (isStyleMenuOpen.value && !styleMenu.value?.contains(e.target as Node)) isStyleMenuOpen.value = false;
	if (isResultsOpen.value && !searchBox.value?.contains(e.target as Node)) isResultsOpen.value = false;
	if (isResetCollectedAsked.value && !resetCollectedBox.value?.contains(e.target as Node)) isResetCollectedAsked.value = false;
};

// Esc closes the innermost open thing wherever the focus is: after a click on the map it sits on the page
// (Safari does not focus a clicked button either). The search field handles its own Esc
const onDocumentKeydown = (e: KeyboardEvent) => {
	if (e.key !== 'Escape' || e.defaultPrevented) return;
	if (searchBox.value?.contains(e.target as Node)) return;
	if (isStyleMenuOpen.value) closeStyleMenu();
	else if (isResetCollectedAsked.value) cancelResetCollected();
	else if (isPointPopup.value || isCardShown.value || selectedGroup.value) closeCard();
};

const normalize = (s: string) => s.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/["«»“”'’]/g, '');
const query = computed(() => normalize(search.value.trim()));

const locations = computed(() => (mapData.value?.markers ?? [])
	.filter(m => m.kind === 'location')
	.map(m => ({ marker: m, key: normalize(m.nameRu) }))
	.sort((a, b) => a.key.localeCompare(b.key, 'ru'))
	.map(({ marker }) => marker));
const regionLabels = computed(() => (mapData.value?.markers ?? []).filter(m => m.kind === 'region'));
const regions = computed(() => mapData.value?.regions ?? []);
const regionNames = computed(() => new Map(regions.value.map(r => [r.formId, r.nameRu])));

const mapMarkers = computed(() => regionId.value
	? locations.value.filter(m => m.regionFormId === regionId.value)
	: locations.value);

// World coordinates typed into the search (as in the card or a datamine): "x, y", "x y z", "X: … Y: …"
const COORDINATE_POINT_ID = 'xy';
const coordinatePoint = ref<{ x: number; y: number } | null>(null);
// Numbers need a separator between them (comma, semicolon, space or an axis name): "45-70" is an item's name, not a point
const COORDINATE_NUMBER = String.raw`(?:[xyz]\s*[:=]?\s*)?-?\d+(?:\.\d+)?`;
const COORDINATES_RE = new RegExp(String.raw`^${COORDINATE_NUMBER}(?:(?:\s*[,;]\s*|\s+)${COORDINATE_NUMBER}){1,2}$`, 'i');
const parseCoordinates = (text: string) => {
	if (!COORDINATES_RE.test(text)) return null;
	const numbers = text.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
	return { x: numbers[0]!, y: numbers[1]! };
};
// World to map pixels and back: a least-squares line per axis through the location markers (the game's mapping is linear)
const coordinateFit = computed(() => {
	const fit = (pairs: [number, number][]) => {
		const n = pairs.length;
		const sx = pairs.reduce((s, [a]) => s + a, 0), sy = pairs.reduce((s, [, b]) => s + b, 0);
		const sxx = pairs.reduce((s, [a]) => s + a * a, 0), sxy = pairs.reduce((s, [a, b]) => s + a * b, 0);
		const k = (n * sxy - sx * sy) / (n * sxx - sx * sx);
		return { k, b: (sy - k * sx) / n };
	};
	if (locations.value.length < 2) return null;
	return { x: fit(locations.value.map(m => [m.x, m.mapX])), y: fit(locations.value.map(m => [m.y, m.mapY])) };
});
const worldToMap = computed(() => {
	const f = coordinateFit.value;
	return f && ((p: { x: number; y: number }) => ({ mapX: f.x.k * p.x + f.x.b, mapY: f.y.k * p.y + f.y.b }));
});
const mapToWorld = (p: { mapX: number; mapY: number }) => {
	const f = coordinateFit.value;
	return f && { x: (p.mapX - f.x.b) / f.x.k, y: (p.mapY - f.y.b) / f.y.k };
};
const typedCoordinates = computed(() => {
	const c = parseCoordinates(search.value.trim());
	if (!c || !worldToMap.value) return null;
	const { mapX, mapY } = worldToMap.value(c);
	return { ...c, onMap: mapX >= 0 && mapX <= MAP_SIZE && mapY >= 0 && mapY <= MAP_SIZE };
});

const listMarkers = computed(() => {
	const q = query.value;
	if (!q) return mapMarkers.value;
	return mapMarkers.value.filter(m => normalize(m.nameRu).includes(q) || normalize(m.nameEn).includes(q));
});

const layers = computed(() => (mapData.value?.layers ?? [])
	.map(l => COLLECTABLE_NAMES[l.id] ? { ...l, nameRu: COLLECTABLE_NAMES[l.id]!.many } : l));
// Without the regions: their button stands apart, next to the region names
const zoneLayers = computed(() => layers.value.filter(l => l.kind === 'zones' && l.id !== 'regions'));
const regionsLayer = computed(() => layers.value.find(l => l.id === 'regions'));
// The API sorts layers by name; object layers go in this order, unlisted ones after them by name
const POINT_LAYER_ORDER = ['magazines', 'bobbleheads', 'treasure-maps', 'lucky-strike-dig-sites', 'abraxodyne-intel', 'pint-sized-slasher-masks', 'brains-in-jars'];
const pointLayerRank = (id: string) => {
	const i = POINT_LAYER_ORDER.indexOf(id);
	return i < 0 ? POINT_LAYER_ORDER.length : i;
};
const pointLayers = computed(() => layers.value
	.filter(l => l.kind !== 'zones')
	.sort((a, b) => pointLayerRank(a.id) - pointLayerRank(b.id)));
const layerQueries = useFetchMapLayers(computed(() => activeLayers.value));

// Collected objects, { layer id: { object form ID: copies } }: kept in this browser only, so the first mark warns about it
const COLLECTED_KEY = 'f76-map-collected';
const COLLECTED_NOTICE_KEY = 'f76-map-collected-notice';
const collected = ref<Record<string, Record<string, number>>>({});
const isCollectedNoticeShown = ref(false);
const isCollected = (layerId: string, formId: string) => !!collected.value[layerId]?.[formId];
const collectedCount = (layerId: string) => Object.values(collected.value[layerId] ?? {}).reduce((sum, n) => sum + n, 0);

const loadCollected = () => {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(COLLECTED_KEY) ?? '{}');
		if (saved && typeof saved === 'object' && !Array.isArray(saved)) 
			collected.value = Object.fromEntries(Object.entries(saved).filter(([id]) => !REPEATABLE_LAYERS.has(id)));
	} catch {
		// A broken value is dropped with the next mark
	}
};

const toggleCollected = (point: F76MapPoint) => {
	if (!point.layerId || !point.formId) return;
	const layer = { ...collected.value[point.layerId] };
	if (layer[point.formId]) delete layer[point.formId];
	else {
		layer[point.formId] = point.count;
		// Shown once: whether it is read or the popup just closes over it
		if (!localStorage.getItem(COLLECTED_NOTICE_KEY)) {
			isCollectedNoticeShown.value = true;
			localStorage.setItem(COLLECTED_NOTICE_KEY, '1');
		}
	}
	collected.value = { ...collected.value, [point.layerId]: layer };
	localStorage.setItem(COLLECTED_KEY, JSON.stringify(collected.value));
};

const hasCollected = computed(() => Object.values(collected.value).some(layer => Object.keys(layer).length));

// The marks live nowhere else, so a stray click must not wipe them: the link asks again in a popover
const isResetCollectedAsked = ref(false);
const resetCollectedBox = ref<HTMLElement>();
const objectsToggle = ref<HTMLButtonElement>();
const resetCollectedLink = ref<HTMLButtonElement>();
const resetCollectedConfirm = ref<HTMLElement>();

const toggleResetCollected = async () => {
	isResetCollectedAsked.value = !isResetCollectedAsked.value;
	// The panel scrolls: with the link near its top, the popover above it would open out of sight
	await nextTick();
	resetCollectedConfirm.value?.scrollIntoView({ block: 'nearest' });
};

const cancelResetCollected = () => {
	isResetCollectedAsked.value = false;
	resetCollectedLink.value?.focus();
};
const resetCollected = async () => {
	isResetCollectedAsked.value = false;
	collected.value = {};
	localStorage.removeItem(COLLECTED_KEY);
	// The link goes away with the marks: keep the keyboard focus in the group
	await nextTick();
	objectsToggle.value?.focus();
};
watch([isObjectsOpen, hasCollected], () => { isResetCollectedAsked.value = false; });

// Marking points one after another: the popup gets out of the way, unless the first mark's notice has to be read
const toggleCollectedInPopup = (point: F76MapPoint) => {
	toggleCollected(point);
	if (isCollectedNoticeShown.value && isCollected(point.layerId!, point.formId!)) return;
	isCollectedNoticeShown.value = false;
	closeCard();
};

const acceptCollectedNotice = () => {
	isCollectedNoticeShown.value = false;
};

const cardClose = ref<HTMLButtonElement>();
const openPointDetails = async () => {
	isPointDetailsOpen.value = true;
	// The popup with the focused button is gone: the focus moves into the card
	await nextTick();
	cardClose.value?.focus();
};
const openGroupPoint = (point: F76MapPoint, ids: string[]) => {
	selectMarker(point.id);
	groupCardIds.value = ids;
	openPointDetails();
};
const layerColor = (id: string) => {
	const layer = layers.value.find(l => l.id === id);
	if (layer?.kind !== 'zones') return POINT_COLORS[layerColorIndex(id, layers.value.indexOf(layer!))];
	if (id === 'camp') return `linear-gradient(135deg, ${ZONE_ALLOWED_LEGEND} 50%, ${ZONE_COLORS[ZONE_BLOCKED]![1]} 50%)`;
	if (id === 'fishing') return ZONE_COLORS[ZONE_WATER]![1];
	if (id === 'nuke-zones') return `conic-gradient(${Object.values(NUKE_FLUX).map(f => ZONE_COLORS[f.color]![1]).join(', ')})`;
	return `conic-gradient(${regions.value.map((r, i) => ZONE_COLORS[regionZoneColor(r.formId, i)]![1]).join(', ')})`;
};

// Points of the turned-on layers, filtered by region like the markers
const layerPoints = computed((): F76MapPoint[] => activeLayers.value.flatMap((id, i) => {
	const contents = layerQueries.value[i]?.data;
	if (contents?.kind !== 'points') return [];
	const position = layers.value.findIndex(l => l.id === id);
	const layerName = layers.value[position]?.nameRu ?? '';
	const colorIndex = layerColorIndex(id, position);
	return contents.objects
		.filter(o => !regionId.value || o.regionFormId === regionId.value)
		.map(o => ({
			id: o.formId,
			nameEn: o.nameEn ?? undefined,
			name: o.nameRu ?? (o.count > 1 ? COLLECTABLE_NAMES[id]?.many : COLLECTABLE_NAMES[id]?.one) ?? layerName,
			group: o.nameRu ? layerName : null,
			placeNameRu: o.placeNameRu,
			inside: o.inside,
			count: o.count,
			regionFormId: o.regionFormId,
			mapX: o.mapX,
			mapY: o.mapY,
			isPts: o.isPts,
			formId: o.formId,
			colorIndex,
			layerId: REPEATABLE_LAYERS.has(id) ? null : id,
			collected: isCollected(id, o.formId),
			label: id === TREASURE_LAYER && o.nameRu ? treasureLabel(o.nameRu) : undefined,
		}));
}));

// Area layers: regions at the bottom, then water, nuke zones, and C.A.M.P. zones on top
const ZONE_LAYER_ORDER = ['regions', 'fishing', 'nuke-zones', 'camp'];
const regionIndex = computed(() => new Map(regions.value.map((r, i) => [r.formId, i])));

const layerZones = computed((): F76MapZone[] => activeLayers.value
	.map((id, i) => ({ id, contents: layerQueries.value[i]?.data }))
	.sort((a, b) => ZONE_LAYER_ORDER.indexOf(a.id) - ZONE_LAYER_ORDER.indexOf(b.id))
	.flatMap(({ id, contents }) => contents?.kind !== 'zones' ? [] : contents.zones.flatMap((z): F76MapZone[] => {
		// Regions and fishing waters carry the region's form ID as their kind
		const region = regionNames.value.get(z.kind);
		if (id === 'camp') {
			if (z.kind === 'blocked') return [{ rings: z.rings, color: ZONE_BLOCKED, tooltip: 'Здесь нельзя поставить C.A.M.P.' }];
			if (z.kind === 'near') return [{ rings: z.rings, color: ZONE_NEAR_BLOCKED, tooltip: 'Здесь нельзя поставить C.A.M.P.: ее граница заденет запретную зону' }];
			return [{ rings: z.rings, color: ZONE_ALLOWED, tooltip: null }];
		}
		if (id === 'nuke-zones') {
			if (z.kind === 'protected')
				return [{ rings: z.rings, color: ZONE_NUKE_PROTECTED, tooltip: 'Защищенная зона: сюда нельзя нанести ядерный удар' }];
			// A strike: "<flux color>:<plants inside>"; a flux added in a game update has no color here yet and is skipped
			const [fluxId, count] = z.kind.split(':');
			const flux = NUKE_FLUX[fluxId!];
			return flux ? [{ rings: z.rings, color: flux.color, tooltip: flux.name, label: count }] : [];
		}
		if (id === 'fishing')
			return [{ rings: z.rings, color: ZONE_WATER, tooltip: region ? `Рыбалка: рыба региона «${region}»` : 'Рыбалка' }];
		return [{ rings: z.rings, color: regionZoneColor(z.kind, regionIndex.value.get(z.kind) ?? 0), tooltip: region ?? null }];
	})));

// Water of the found fish and the picked marker's location, over the layers
const overlayZones = computed((): F76MapZone[] => [
	...activeFinds.value.flatMap((_, i) => {
		const data = findFishData(i);
		const color = fishZoneColor(fishPosition(i));
		return data ? fishZones(data).map(z => ({ rings: z.rings, color, tooltip: `Клюет: ${fishName(data.fish)}` })) : [];
	}),
	...(selected.value && markerArea.value ? markerArea.value.zones.map(z => ({ rings: z.rings, color: ZONE_LOCATION, tooltip: null })) : []),
]);

// Items: the catalog is only needed to search, so it loads with the first search (or for a group's name from the URL)
const { data: catalog, isPending: isCatalogPending } = useFetchMapItemCatalog(computed(() => query.value !== '' || activeFinds.value.some(key => key.startsWith('g-'))));
const components = computed(() => mapData.value?.components ?? []);
const ores = computed(() => mapData.value?.ores ?? []);
const findQueries = useFetchMapItemPoints(computed(() => activeFinds.value));

const itemResults = computed((): F76MapItem[] => {
	const q = query.value;
	if (!q || !catalog.value) return [];
	return catalog.value.items
		.map(item => {
			const ru = normalize(item.nameRu);
			const rank = ru.startsWith(q) ? 0 : ru.includes(q) ? 1 : normalize(item.nameEn).includes(q) ? 2 : -1;
			return { item, rank };
		})
		.filter(r => r.rank >= 0)
		.sort((a, b) => a.rank - b.rank || b.item.count - a.item.count)
		.slice(0, ITEM_RESULTS_MAX)
		.map(r => r.item);
});
const visibleItemResults = computed(() => showAllItemResults.value ? itemResults.value : itemResults.value.slice(0, ITEM_RESULTS_SHORT));
const componentResults = computed(() => query.value
	? components.value.filter(c => normalize(c.nameRu).startsWith(query.value) || normalize(c.nameEn).startsWith(query.value))
	: []);
watch(query, () => { showAllItemResults.value = false; showAllTreasureResults.value = false; });

// Challenge groups: endings change ("довоенная пища" — "Съесть довоенную пищу", "bone" — "bones"), so a typed word matches
// a word that is its stem plus an ending ("кости" — "костей", not "костюм"). In a group name the last typed word may also
// be a plain prefix: it may still be being typed. Whole-word name matches go first ("чай" before "Керамические чайники")
const words = (s: string) => normalize(s).split(/[^a-zа-я0-9]+/).filter(Boolean);
const ENDINGS = '(?:ыми|ими|ами|ями|ого|его|ому|ему|ой|ей|ий|ый|ая|яя|ое|ее|ые|ие|ую|юю|ым|им|ом|ем|ам|ям|ах|ях|ов|ев|ью|ию|ия|ии|ых|их|ою|ею|[аяоеиыуюьй]|es|s|e)';
const ENDING = new RegExp(`${ENDINGS}$`);
const ENDING_ONLY = new RegExp(`^${ENDINGS}?$`);
const stem = (w: string) => {
	const cut = w.replace(ENDING, '');
	return cut.length >= 2 ? cut : w;
};
// 0: every typed word found whole; 1: the last one only as a prefix; -1: not found
const wordsRank = (typed: string[], text: string[], prefix: boolean) => {
	let rank = 0;
	for (const [i, t] of typed.entries()) {
		const s = stem(t);
		if (text.some(w => w.startsWith(s) && ENDING_ONLY.test(w.slice(s.length)))) continue;
		if (prefix && i === typed.length - 1 && text.some(w => w.startsWith(t))) { rank = 1; continue; }
		return -1;
	}
	return rank;
};
const groupIndex = computed(() => (catalog.value?.groups ?? []).map(group => ({
	group,
	names: [words(group.nameRu), words(group.nameEn)],
	challenges: [...group.challengesRu, ...group.challengesEn].map(words),
})));
const groupResults = computed((): F76MapItemGroup[] => {
	const typed = words(query.value);
	if (query.value.length < 3 || !typed.length) return [];
	return groupIndex.value
		.map(g => {
			// The name typed in full ("кукуруза") before the names that contain it ("Кукуруза, бритвозлак и тошка")
			const exact = g.names.some(n => n.join(' ') === typed.join(' '));
			const nameRanks = g.names.map(n => wordsRank(typed, n, true)).filter(r => r >= 0);
			const rank = exact ? -1 : nameRanks.length ? Math.min(...nameRanks) : g.challenges.some(c => wordsRank(typed, c, false) === 0) ? 2 : -2;
			return { group: g.group, rank };
		})
		.filter(r => r.rank > -2)
		.sort((a, b) => a.rank - b.rank || b.group.count - a.group.count)
		.map(r => r.group);
});
const groupName = (id: string) => catalog.value?.groups.find(g => g.id === id)?.nameRu ?? '…';

// Object layers by name: the row turns the layer on
const layerResults = computed(() => {
	const typed = words(query.value);
	if (query.value.length < 3 || !typed.length) return [];
	return pointLayers.value.filter(l => [l.nameRu, l.nameEn].some(name => wordsRank(typed, words(name), true) >= 0));
});

// Treasure maps by the name in the player's inventory or the map label; the layer's points load with the first search
const treasureQueries = useFetchMapLayers(computed(() =>
	query.value.length >= 3 && layers.value.some(l => l.id === TREASURE_LAYER) ? [TREASURE_LAYER] : []));
const treasureIndex = computed(() => {
	const contents = treasureQueries.value[0]?.data;
	if (contents?.kind !== 'points') return [];
	return contents.objects.flatMap(o => {
		if (!o.nameRu || !o.nameEn) return [];
		const label = treasureLabel(o.nameRu);
		return [{ object: o, label, number: Number(label.match(/\d+$/)?.[0]), names: [words(o.nameRu), words(label), words(o.nameEn)] }];
	}).sort((a, b) => a.label.localeCompare(b.label, 'ru', { numeric: true }));
});
const treasureResults = computed(() => {
	const typed = words(query.value);
	// The game writes some numbers with a leading zero and some without: compared as numbers, and whole (1 is not 10)
	const numbers = typed.filter(w => /^\d+$/.test(w)).map(Number);
	const text = typed.filter(w => !/^\d+$/.test(w));
	if (query.value.length < 3 || !text.length) return [];
	return treasureIndex.value.filter(t => numbers.every(n => n === t.number)
		&& t.names.some(name => wordsRank(text, name, true) >= 0));
});
const visibleTreasureResults = computed(() => showAllTreasureResults.value ? treasureResults.value : treasureResults.value.slice(0, TREASURE_RESULTS_SHORT));

const fishResults = computed(() => query.value && catalog.value
	? catalog.value.fish.filter(f => normalize(f.nameRu).includes(query.value) || normalize(f.nameEn).includes(query.value))
	: []);

const componentName = (id: string) => components.value.find(c => c.formId === id)?.nameRu ?? '';

const findPointsData = (i: number) => {
	const data = findQueries.value[i]?.data;
	return data && 'points' in data ? data : null;
};
const fishPosition = (i: number) => activeFinds.value.slice(0, i).filter(key => key.startsWith('f-')).length;
const findFishData = (i: number): F76MapFishZones | null => {
	const data = findQueries.value[i]?.data;
	return data && 'zones' in data ? data : null;
};
// Set on the client only: the SSR cache would freeze the month
const currentFishMonth = ref<number | null>(null);
// A fish biting in several months (the Gold Axolotl) shows only this month's water
const fishZones = (data: F76MapFishZones) => {
	if (data.months.length < 2) return data.zones;
	const areas = new Set(data.months.find(m => m.month === currentFishMonth.value)?.areas);
	return data.zones.filter(z => areas.has(z.kind));
};
const monthAxolotlKey = computed(() => {
	const fish = mapData.value?.monthFish.find(f => f.month === currentFishMonth.value);
	return fish ? `f-${fish.formId}` : null;
});

const fishNameById = (i: number, id: string) => {
	const fish = findFishData(i)?.fish ?? catalog.value?.fish.find(f => f.formId === id);
	return fish ? fishName(fish) : '…';
};
// Creature spawn points: only those with at least the chosen chance (percent)
// Points are refiltered on release (change), not on every step of a drag: each refilter rebuilds every find's points
const spawnChanceMin = ref(SPAWN_CHANCE_DEFAULT);
const spawnChanceShown = ref(SPAWN_CHANCE_DEFAULT);
// Rounded like the tooltip shows it: a 44.9% point stays at "from 45%". Plants that grow by chance have one too,
// but the filter is for creatures only
const isCreaturePoint = (data: F76MapItemPoints, p: F76MapItemPoints['points'][number]) =>
	p[7] != null && data.items[p[2]]?.category === 'creature';
const isPointShown = (data: F76MapItemPoints, p: F76MapItemPoints['points'][number]) =>
	!isCreaturePoint(data, p) || Math.round(p[7]! * 100) >= spawnChanceMin.value;
const hasCreatureFind = computed(() => activeFinds.value.some((_, i) => {
	const data = findPointsData(i);
	return data?.points.some(p => isCreaturePoint(data, p));
}));
// What the panel shows for a find: its name and how many points it has on the map (a fish has water, not points)
const finds = computed(() => activeFinds.value.map((key, i) => {
	const data: F76MapItemPoints | null = findPointsData(i);
	const id = key.slice(2);
	const isComponent = key.startsWith('c-');
	const isFish = key.startsWith('f-');
	const name = isComponent
		? componentName(id)
		: isFish
			? fishNameById(i, id)
			: key.startsWith('g-')
				? groupName(id)
				: data?.items[0]?.nameRu ?? catalog.value?.items.find(item => item.id === id)?.nameRu ?? ores.value.find(o => o.id === id)?.nameRu ?? '…';
	const count = data ? data.points.filter(p => isPointShown(data, p)).reduce((sum, p) => sum + p[4], 0) : null;
	const color = isFish ? FISH_COLORS[fishPosition(i) % FISH_COLORS.length]! : POINT_COLORS[itemColorIndex(i)]!;
	return { key, name, isComponent, isFish, count, color };
}));
// Legend of the area layers that are on and of the found fish, in a box over the map's bottom left
type LegendRow = { background: string; border?: string; text: string };
// Swatches drop the map colors' alpha: a small half-transparent square on the dark box turned every red into one
const opaque = (color: string) => color.replace(/^rgba\((\d+), (\d+), (\d+), [\d.]+\)$/, 'rgb($1, $2, $3)');
const zoneSwatch = (color: number): Pick<LegendRow, 'background'> => ({ background: opaque(ZONE_COLORS[color]![1]) });
const legend = computed(() => {
	const sections: { id: string; title: string; rows: LegendRow[]; note?: string }[] = [];
	const on = (id: string) => activeLayers.value.includes(id);
	const title = (id: string) => layers.value.find(l => l.id === id)?.nameRu ?? id;
	if (on('camp')) sections.push({ id: 'camp', title: title('camp'), rows: [
		{ background: opaque(ZONE_ALLOWED_LEGEND), text: 'можно установить C.A.M.P.' },
		// Both no-build kinds in one square split corner to corner
		{ background: `linear-gradient(135deg, ${opaque(ZONE_COLORS[ZONE_BLOCKED]![1])} 50%, ${opaque(ZONE_COLORS[ZONE_NEAR_BLOCKED]![1])} 50%)`, text: 'нельзя установить C.A.M.P.' },
	] });
	if (on('nuke-zones')) sections.push({ id: 'nuke-zones', title: title('nuke-zones'), rows: [
		// The map darkened under a white outline, as drawn
		{ background: ZONE_COLORS[ZONE_NUKE_PROTECTED]![0], border: ZONE_COLORS[ZONE_NUKE_PROTECTED]![1], text: 'нельзя нанести ядерный удар' },
		// The names start with a capital elsewhere (map tooltips); in the legend's rows, lowercase like the rest
		...Object.values(NUKE_FLUX).map(f => ({ ...zoneSwatch(f.color), text: f.name.charAt(0).toLocaleLowerCase('ru') + f.name.slice(1) })),
	], note: 'Число — количество растений в области, с которых после ядерного удара можно собрать флюс указанного типа.' });
	if (on('fishing')) sections.push({ id: 'fishing', title: title('fishing'), rows: [
		{ ...zoneSwatch(ZONE_WATER), text: 'можно ловить рыбу' },
	] });
	if (on('regions')) sections.push({ id: 'regions', title: title('regions'),
		rows: regions.value.map((r, i) => ({ ...zoneSwatch(regionZoneColor(r.formId, i)), text: r.nameRu })) });
	const fish = finds.value.filter(f => f.isFish);
	if (fish.length) sections.push({ id: 'fish', title: 'Рыба', rows: fish.map(f => ({ background: f.color, text: f.name })),
		note: 'Вода, где рыба может клюнуть. Погода, наживка и сезон не учитываются: местные легенды и сезонные рыбы клюют только в свое время.' });
	return sections;
});
const isLegendOpen = ref(true);

// Finds from the search: ores and junk components have their own toggles in the panel
const searchFinds = computed(() => finds.value.filter(f => !f.isComponent && !ores.value.some(o => `i-${o.id}` === f.key)));
const activeObjects = computed(() => pointLayers.value.filter(l => activeLayers.value.includes(l.id)).length
	+ (monthAxolotlKey.value && activeFinds.value.includes(monthAxolotlKey.value) ? 1 : 0));
const activeOres = computed(() => ores.value.filter(o => activeFinds.value.includes(`i-${o.id}`)).length);
const activeJunk = computed(() => activeFinds.value.filter(key => key.startsWith('c-')).length);
const activeCount = computed(() => activeLayers.value.length + activeFinds.value.length);

const findPoints = computed((): F76MapPoint[] => activeFinds.value.flatMap((key, i) => {
	const fish = findFishData(i);
	if (fish) return fish.places.map((p, j) => ({
		id: `${key}-${j}`,
		name: fishName(fish.fish),
		group: null,
		placeNameRu: p.placeNameRu,
		inside: true,
		count: 1,
		regionFormId: null,
		mapX: p.mapX,
		mapY: p.mapY,
		isPts: fish.fish.isPts,
		formId: null,
		colorIndex: fishPointColor(fishPosition(i)),
		layerId: null,
		collected: false,
	}));
	const data = findPointsData(i);
	if (!data) return [];
	const group = key.startsWith('c-') ? componentName(key.slice(2)) : key.startsWith('g-') ? groupName(key.slice(2)) : null;
	const colorIndex = itemColorIndex(i);
	return data.points.flatMap(([mapX, mapY, item, place, count, inside, isPts, chance], j): F76MapPoint[] => !isPointShown(data, data.points[j]!) ? [] : [{
		id: `${key}-${j}`,
		name: data.items[item]?.nameRu ?? '',
		nameEn: data.items[item]?.nameEn,
		category: data.items[item]?.category,
		itemFormIds: data.items[item]?.formIds,
		group,
		placeNameRu: place >= 0 ? data.places[place]?.nameRu ?? null : null,
		inside: inside === 1,
		count,
		// Items aren't tied to regions; the region filter applies to locations and layers
		regionFormId: null,
		mapX,
		mapY,
		isPts: isPts === 1,
		formId: null,
		colorIndex,
		layerId: null,
		collected: false,
		chance,
	}]);
}));

const coordinatePoints = computed((): F76MapPoint[] => {
	if (!coordinatePoint.value || !worldToMap.value) return [];
	return [{
		id: COORDINATE_POINT_ID,
		name: 'Точка по координатам',
		group: null,
		placeNameRu: null,
		inside: false,
		count: 1,
		regionFormId: null,
		...worldToMap.value(coordinatePoint.value),
		isPts: false,
		formId: null,
		colorIndex: COORDINATE_COLOR,
		layerId: null,
		collected: false,
		alone: true,
	}];
});

const points = computed(() => [...layerPoints.value, ...findPoints.value, ...coordinatePoints.value]);

const selected = computed(() => locations.value.find(m => m.formId === selectedId.value) ?? null);
const { data: markerArea } = useFetchMapMarkerArea(computed(() => selected.value?.formId ?? null));
const selectedPoint = computed(() => selected.value ? null : points.value.find(o => o.id === selectedId.value) ?? null);
// A collectable point first opens a small popup by itself: name and the checkbox; its info button opens the full card
const isPointDetailsOpen = ref(false);
const isPointPopup = computed(() => !!selectedPoint.value?.layerId && !isPointDetailsOpen.value);
const isCardShown = computed(() => !!(selected.value || selectedPoint.value) && !isPointPopup.value);
// Opened from a numbered circle or a list row: the card stands for all the copies there, not just its own point's.
// Counted from the points still shown: a spawn chance filter may hide some of them while the card is open
const groupCardIds = ref<string[] | null>(null);
const cardCopies = computed(() => {
	const ids = new Set(groupCardIds.value);
	return ids.size ? groupCopies(points.value.filter(p => ids.has(p.id))) : selectedPoint.value?.count ?? 1;
});
// The copies behind one card may differ in chance (a plant next to one that always grows): a range then
const cardChance = computed(() => {
	const ids = new Set(groupCardIds.value);
	const chances = (ids.size ? points.value.filter(p => ids.has(p.id)) : selectedPoint.value ? [selectedPoint.value] : [])
		.map(p => p.chance ?? 1);
	if (!chances.length) return null;
	const min = formatChance(Math.min(...chances));
	const max = formatChance(Math.max(...chances));
	if (min === formatChance(1)) return null;
	return min === max ? min : `${min}–${max}`;
});

// Points under one numbered circle that no zoom separates, listed in the popup at the circle
const selectedGroup = ref<{ ids: string[]; mapX: number; mapY: number } | null>(null);
const groupPoints = computed(() => {
	const ids = new Set(selectedGroup.value?.ids);
	return ids.size ? points.value.filter(p => ids.has(p.id)) : [];
});
const groupCopies = (ps: F76MapPoint[]) => ps.reduce((sum, p) => sum + p.count, 0);
const pointsName = (ps: F76MapPoint[]) => {
	const layerId = ps[0]?.layerId;
	if (layerId && COLLECTABLE_NAMES[layerId]) return COLLECTABLE_NAMES[layerId].many;
	const names = [...new Set(ps.map(p => p.name))];
	return names.length === 1 ? names[0]! : ps[0]?.group ?? names.join(', ');
};
const groupTitle = (ps: F76MapPoint[]) => `${pointsName(ps)} (${groupCopies(ps)} шт.)`;
// The same place for all is said once, under the title
const groupPlace = computed(() => {
	const places = new Set(groupPoints.value.map(pointPlace));
	return places.size === 1 ? [...places][0] : null;
});
// The same found item in the same place (and both inside or both outside): one row, one card
const isSameItem = (a: F76MapPoint, b: F76MapPoint) => !a.layerId && !b.layerId && a.name === b.name && a.nameEn === b.nameEn
	&& a.placeNameRu === b.placeNameRu && a.inside === b.inside;
// Collectables one row each, to mark one by one
const groupRows = computed(() => {
	const rows: { point: F76MapPoint; ids: string[]; count: number }[] = [];
	for (const p of groupPoints.value) {
		const same = rows.find(r => isSameItem(r.point, p));
		if (same) {
			same.ids.push(p.id);
			same.count += p.count;
		}
		else rows.push({ point: p, ids: [p.id], count: p.count });
	}
	return rows;
});
// Collectables without names of their own (a layer point gets a group only with its own name): the title already says
// what they are, so a row is just the checkbox, numbered to tell it apart on hover
const isGroupUnnamed = computed(() => groupPoints.value.every(p => p.layerId && !p.group));
const openGroup = (ids: string[], at: { mapX: number; mapY: number }) => {
	const idSet = new Set(ids);
	const ps = points.value.filter(p => idSet.has(p.id));
	// One item in one place would be a list of one row: its card instead
	const first = ps[0];
	if (first && ps.every(p => isSameItem(first, p))) {
		// A found item opens its card at once, like a click on a single point: the focus stays where it was
		selectMarker(first.id);
		groupCardIds.value = ids;
		return;
	}
	selectMarker(null);
	selectedGroup.value = { ids, ...at };
};
// A layer turned off takes its points out of the list
watch(groupPoints, ps => {
	if (selectedGroup.value && !ps.length) selectedGroup.value = null;
});
// The card opening where the open legend would go under it (phone, narrow window with the panel open): the legend folds
watch(isCardShown, isCardOpen => {
	if (isCardOpen && (isMobile.value || (isNarrow.value && !isPanelCollapsed.value))) isLegendOpen.value = false;
});

const prefetchOtherStyles = () => {
	for (const style of MAP_STYLES) if (style !== mapStyle.value) void canvas.value?.prefetchStyle(style);
};
const onSatellite = (available: boolean) => {
	satelliteAvailable.value = available;
	// A link to the satellite map in a browser that can't show it
	if (!available && mapStyle.value === 'satellite') setStyle('paper');
};

const iconUrl = (icon: string) => `/public/img/f76/map/icons/${icon}.svg`;

const updateQuery = () => {
	const query = { ...route.query };
	const set = (key: string, value: string | null) => {
		if (value) query[key] = value;
		else delete query[key];
	};
	set('m', selectedId.value);
	set('region', regionId.value);
	set('layers', activeLayers.value.length ? activeLayers.value.join(',') : null);
	set('find', activeFinds.value.length ? activeFinds.value.join(',') : null);
	set('xy', coordinatePoint.value ? `${coordinatePoint.value.x},${coordinatePoint.value.y}` : null);
	set('style', mapStyle.value === 'paper' ? null : mapStyle.value);
	set('icons', showIcons.value ? null : '0');
	set('labels', !showLabels.value && labelsFromLink ? '0' : null);
	router.replace({ query });
};

const selectMarker = (formId: string | null, fly = false) => {
	// A group's popup has no selected id, but it is left all the same
	if (formId !== selectedId.value || selectedGroup.value) {
		isPointDetailsOpen.value = false;
		isCollectedNoticeShown.value = false;
	}
	selectedGroup.value = null;
	groupCardIds.value = null;
	selectedId.value = formId;
	// The user's choice wins over a selection still waiting from the URL
	pendingSelect = null;
	// A tap gives a list row mouseenter but no mouseleave
	highlightId.value = null;
	const point = selected.value ?? selectedPoint.value;
	if (fly && point) {
		canvas.value?.flyTo(point);
		isPanelOpen.value = false;
	}
	updateQuery();
};

const showCoordinates = (c: { x: number; y: number }) => {
	coordinatePoint.value = { x: c.x, y: c.y };
	selectMarker(COORDINATE_POINT_ID, true);
};

// Closing its card takes the coordinate point off the map: it is there only to be looked at
const closeCard = () => {
	if (selectedId.value === COORDINATE_POINT_ID) coordinatePoint.value = null;
	selectMarker(null);
};

const setRegion = (formId: string | null) => {
	regionId.value = formId;
	// The region filter takes some of its points away, and its circle may be drawn elsewhere or not at all
	selectedGroup.value = null;
	if (selected.value && regionId.value && selected.value.regionFormId !== regionId.value) selectedId.value = null;
	updateQuery();
};

// Layers a challenge group turned on (not the user), to turn off with the group
const layersOnForGroups = new Set<string>();

const toggleLayer = (id: string) => {
	layersOnForGroups.delete(id);
	activeLayers.value = activeLayers.value.includes(id)
		? activeLayers.value.filter(l => l !== id)
		: [...activeLayers.value, id];
	updateQuery();
};

// A fish just turned on: once its water loads, a small area (a local legend) is flown to, it is hard to spot otherwise
let fishToFly: string | null = null;
watch(findQueries, () => {
	const i = fishToFly ? activeFinds.value.indexOf(fishToFly) : -1;
	const data = i < 0 ? null : findFishData(i);
	if (!data) return;
	fishToFly = null;
	const xs = [...fishZones(data).flatMap(z => z.rings[0]!.filter((_, j) => j % 2 === 0)), ...data.places.map(p => p.mapX)];
	const ys = [...fishZones(data).flatMap(z => z.rings[0]!.filter((_, j) => j % 2 === 1)), ...data.places.map(p => p.mapY)];
	if (!xs.length || Math.max(...xs) - Math.min(...xs) > 400 || Math.max(...ys) - Math.min(...ys) > 400) return;
	canvas.value?.flyTo({ mapX: (Math.min(...xs) + Math.max(...xs)) / 2, mapY: (Math.min(...ys) + Math.max(...ys)) / 2 });
	isPanelOpen.value = false;
});

const toggleFind = (key: string) => {
	const adding = !activeFinds.value.includes(key);
	activeFinds.value = adding
		? capFinds([...activeFinds.value, key])
		: activeFinds.value.filter(k => k !== key);
	fishToFly = adding && key.startsWith('f-') ? key : null;
	// Bobbleheads and magazines spawn from lists and have no item points: a group with them turns their layers on,
	// and off with it, unless the layer was on before or another group on the map has it
	const groupLayers = (k: string) => k.startsWith('g-') ? catalog.value?.groups.find(g => g.id === k.slice(2))?.layers ?? [] : [];
	const ownLayers = groupLayers(key).filter(id => layers.value.some(l => l.id === id));
	if (adding) {
		const turnedOn = ownLayers.filter(id => !activeLayers.value.includes(id));
		turnedOn.forEach(id => layersOnForGroups.add(id));
		activeLayers.value = [...activeLayers.value, ...turnedOn];
	} else {
		const stillUsed = new Set(activeFinds.value.flatMap(groupLayers));
		const turnOff = ownLayers.filter(id => layersOnForGroups.has(id) && !stillUsed.has(id));
		turnOff.forEach(id => layersOnForGroups.delete(id));
		activeLayers.value = activeLayers.value.filter(id => !turnOff.includes(id));
	}
	updateQuery();
};

const pickTreasure = async (object: { formId: string; regionFormId: string | null }) => {
	// Not filtered by region in the results: a map's name may point to another region than the one it leads to
	if (regionId.value && regionId.value !== object.regionFormId) setRegion(null);
	if (!activeLayers.value.includes(TREASURE_LAYER)) toggleLayer(TREASURE_LAYER);
	hideResults(!isMobile.value);
	// The layer's point exists only after its query is picked up
	await nextTick();
	selectMarker(object.formId, true);
};

const resetLayers = () => {
	activeLayers.value = [];
	layersOnForGroups.clear();
	activeFinds.value = [];
	updateQuery();
};

const findColor = (key: string) => {
	const i = activeFinds.value.indexOf(key);
	return i < 0 ? null : finds.value[i]!.color;
};

const setStyle = (style: F76MapStyle) => {
	mapStyle.value = style;
	isStyleMenuOpen.value = false;
	updateQuery();
};

const toggleIcons = () => {
	showIcons.value = !showIcons.value;
	updateQuery();
};

// The visitor's choice outlives the page. A link's ?labels=0 shows the map that way without changing it;
// the stored choice stays out of the URL, or a copied link would pass it on
const LABELS_KEY = 'f76-map-labels';
let labelsFromLink = false;

const toggleLabels = () => {
	showLabels.value = !showLabels.value;
	labelsFromLink = false;
	if (showLabels.value) localStorage.removeItem(LABELS_KEY);
	else localStorage.setItem(LABELS_KEY, '0');
	updateQuery();
};

const REGION_LABELS_KEY = 'f76-map-region-labels';
const toggleRegionLabels = () => {
	showRegionLabels.value = !showRegionLabels.value;
	if (showRegionLabels.value) localStorage.removeItem(REGION_LABELS_KEY);
	else localStorage.setItem(REGION_LABELS_KEY, '0');
};

// Enter takes the typed coordinates, else the first of: a resource, an item typed by its exact name, the only treasure map
// found, a layer whose name starts with the query, a group, a fish, an item, any other layer, a location
const onSearchEnter = () => {
	if (typedCoordinates.value?.onMap) {
		hideResults(false);
		showCoordinates(typedCoordinates.value);
		return;
	}
	const component = componentResults.value[0];
	// An item typed by its exact name ("кукуруза") is meant itself, not a group it is in
	const exactItem = itemResults.value.find(i => normalize(i.nameRu) === query.value || normalize(i.nameEn) === query.value);
	const treasures = treasureResults.value;
	const namedLayer = layerResults.value.find(l => [l.nameRu, l.nameEn].some(name => normalize(name).startsWith(query.value)));
	const group = groupResults.value[0];
	const fish = fishResults.value[0];
	const item = itemResults.value[0];
	const layer = layerResults.value[0];
	const first = listMarkers.value[0];
	// Several treasure maps on top of the list: which one, only the visitor knows, and the list stays open for that
	if (!component && !exactItem && !namedLayer && treasures.length > 1) return;
	hideResults(false);
	if (component) toggleFind(`c-${component.formId}`);
	else if (exactItem) toggleFind(`i-${exactItem.id}`);
	else if (treasures[0] && !namedLayer) pickTreasure(treasures[0].object);
	else if (namedLayer) toggleLayer(namedLayer.id);
	else if (group) toggleFind(`g-${group.id}`);
	else if (fish) toggleFind(`f-${fish.formId}`);
	else if (item) toggleFind(`i-${item.id}`);
	else if (layer) toggleLayer(layer.id);
	else if (first) selectMarker(first.formId, true);
};

const onCanvasReady = () => {
	const point = selected.value ?? selectedPoint.value;
	if (point) canvas.value?.flyTo(point);
};

// Region, layers, finds and the selected point from the URL wait for the data: on client-side navigation it
// arrives after mount, and a point of a layer or a find only exists once it has loaded.
let pendingQuery: { region?: unknown; layers?: unknown; find?: unknown } | null = null;
let pendingSelect: string | null = null;

const applyPendingQuery = () => {
	if (pendingQuery && mapData.value) {
		const { region, layers: layerParam, find } = pendingQuery;
		pendingQuery = null;
		if (typeof region === 'string' && regions.value.some(r => r.formId === region)) regionId.value = region;
		if (typeof layerParam === 'string')
			activeLayers.value = layerParam.split(',').filter(id => layers.value.some(l => l.id === id));
		if (typeof find === 'string')
			activeFinds.value = capFinds(find.split(',').filter(key => /^([icf]-[0-9a-f]{8}|g-[a-z0-9-]{1,64})$/.test(key)));
	}
	if (pendingSelect && (locations.value.some(l => l.formId === pendingSelect) || points.value.some(o => o.id === pendingSelect))) {
		selectedId.value = pendingSelect;
		pendingSelect = null;
		onCanvasReady();
	}
	// Everything from the URL has loaded and the id is nowhere: a stale link, forget it. The query lists must
	// already match the layers and finds just set, or a query not created yet would count as settled
	else if (pendingSelect && mapData.value && !pendingQuery
		&& layerQueries.value.length === activeLayers.value.length && findQueries.value.length === activeFinds.value.length
		&& [...layerQueries.value, ...findQueries.value].every(q => !q.isPending)) {
		pendingSelect = null;
		updateQuery();
	}
};

onBeforeUnmount(() => {
	mobileQuery?.removeEventListener('change', onMobileChange);
	narrowQuery?.removeEventListener('change', onMobileChange);
	document.removeEventListener('pointerdown', onDocumentPointerDown);
	document.removeEventListener('keydown', onDocumentKeydown);
});

onMounted(() => {
	onMobileChange();
	currentFishMonth.value = fishMonth(Date.now());
	// Open, it covers half of a phone's map
	isLegendOpen.value = !isMobile.value;
	loadCollected();
	mobileQuery!.addEventListener('change', onMobileChange);
	narrowQuery!.addEventListener('change', onMobileChange);
	document.addEventListener('pointerdown', onDocumentPointerDown);
	document.addEventListener('keydown', onDocumentKeydown);
	const { m, region, style, layers: layerParam, find, xy, icons, labels } = route.query;
	if (typeof xy === 'string') coordinatePoint.value = parseCoordinates(xy);
	if (style === 'military' || style === 'satellite') mapStyle.value = style;
	if (icons === '0') showIcons.value = false;
	labelsFromLink = labels === '0';
	if (labelsFromLink || localStorage.getItem(LABELS_KEY) === '0') showLabels.value = false;
	if (localStorage.getItem(REGION_LABELS_KEY) === '0') showRegionLabels.value = false;
	pendingQuery = { region, layers: layerParam, find };
	pendingSelect = typeof m === 'string' ? m : null;
	applyPendingQuery();
});

watch([mapData, points, layerQueries, findQueries], applyPendingQuery);

// A point leaves the map when its layer or find is turned off or the region changes; the card and ?m= go with it.
// (A location stays in `locations` across regions, so setRegion drops it itself.)
watch([selected, selectedPoint], ([marker, point]) => {
	if (selectedId.value && !pendingSelect && !marker && !point) selectMarker(null);
});

// The selected marker scrolls into view in the list
watch(selectedId, async id => {
	if (!id) return;
	await nextTick();
	document.getElementById(`map-item-${id}`)?.scrollIntoView({ block: 'nearest' });
});

const coordinates = (p: { x: number; y: number }) => `${Math.round(p.x)}, ${Math.round(p.y)}`;

const pointPlace = (p: F76MapPoint) => {
	if (!p.inside) return p.placeNameRu;
	return p.placeNameRu ? `В помещении: ${p.placeNameRu}` : 'В помещении';
};

const linkCopied = ref(false);
const copyLink = async () => {
	await navigator.clipboard.writeText(window.location.href);
	linkCopied.value = true;
	setTimeout(() => { linkCopied.value = false; }, 1500);
};

const headInput = computed((): ReactiveHead => {
	const link = 'https://rueso.ru/f76-map/';
	const image = 'https://rueso.ru/public/img/main-card-map.jpg';

	return {
		title: TITLE,
		meta: [
			{ name: 'description', content: DESCRIPTION },
			{ name: 'robots', content: 'index, follow' },
			{ property: 'og:title', content: TITLE },
			{ property: 'og:description', content: DESCRIPTION },
			{ property: 'og:image', content: image },
			{ property: 'og:url', content: link },
			{ property: 'og:locale', content: 'ru_RU' },
			{ property: 'og:type', content: 'website' },
			{ property: 'og:site_name', content: 'RuESO' },
			{ name: 'twitter:title', content: TITLE },
			{ name: 'twitter:description', content: DESCRIPTION },
			{ name: 'twitter:image', content: image },
			{ name: 'twitter:card', content: 'summary_large_image' },
			{ name: 'twitter:creator', content: '@TERAB1T' },
		],
		link: [
			{ rel: 'canonical', href: link },
		],
	};
});

useHead(headInput);
</script>

<template>
	<div class="map-page" :class="{ 'panel-collapsed': isPanelCollapsed }">
		<aside class="map-panel" :class="{ open: isPanelOpen }">
			<header class="map-panel-header">
				<h1>{{ TITLE }}</h1>
				<p v-if="updatedData?.lastModified" class="map-panel-meta">
					Последнее обновление: <time :datetime="formatDateTime(updatedData.lastModified)">{{ updatedData.lastModified }}</time>
				</p>
			</header>

			<div ref="searchBox" class="map-search-box" @keydown.esc="closeResults" @keydown.down="onResultsArrow" @keydown.up="onResultsArrow" @focusout="onSearchFocusOut">
				<div class="map-search">
					<Icon :icon="faMagnifyingGlass" class="map-search-icon" />
					<input :value="search" type="search" class="form-control" placeholder="Локация, предмет, ресурс или координаты" aria-label="Поиск локаций, предметов и координат" @focus="isResultsOpen = true" @click="isResultsOpen = true" @input="search = ($event.target as HTMLInputElement).value; isResultsOpen = true" @keydown.enter.prevent="onSearchEnter" @keydown.esc="onSearchEsc">
					<button v-if="search" type="button" class="map-search-clear" aria-label="Очистить поиск" @click="search = ''">
						<Icon :icon="faXmark" />
					</button>
				</div>
				<div v-if="isResultsOpen && query" class="map-search-results" role="region" aria-label="Результаты поиска">
					<section v-if="typedCoordinates" class="map-group">
						<h2 class="map-group-title">Координаты</h2>
						<ul class="map-list">
							<li>
								<button type="button" class="map-list-item" :disabled="!typedCoordinates.onMap" @click="showCoordinates(typedCoordinates)">
									<span class="map-mark" :style="{ background: POINT_COLORS[COORDINATE_COLOR] }"></span>
									<span class="map-list-name">
										{{ typedCoordinates.onMap ? 'Показать точку' : 'Точка за краем карты' }}
										<span class="map-list-sub">{{ coordinates(typedCoordinates) }}</span>
									</span>
								</button>
							</li>
						</ul>
					</section>

					<section v-if="layerResults.length || treasureResults.length" class="map-group">
						<h2 class="map-group-title">
							Объекты
							<span class="map-group-count">{{ layerResults.length + treasureResults.length }}</span>
						</h2>
						<ul class="map-list">
							<li v-for="l in layerResults" :key="l.id">
								<button type="button" class="map-list-item" :aria-pressed="activeLayers.includes(l.id)" @click="toggleLayer(l.id)">
									<span class="map-mark" :class="{ off: !activeLayers.includes(l.id) }" :style="{ background: activeLayers.includes(l.id) ? layerColor(l.id) : undefined }"></span>
									<span class="map-list-name">
										{{ l.nameRu }}
										<span class="map-list-sub">Слой, {{ l.count }} шт. на карте</span>
									</span>
									<span v-if="l.isPts" class="map-pts">PTS</span>
								</button>
							</li>
							<li v-for="t in visibleTreasureResults" :key="t.object.formId">
								<button type="button" class="map-list-item" :class="{ active: t.object.formId === selectedId }" @click="pickTreasure(t.object)">
									<span class="map-mark" :style="{ background: layerColor(TREASURE_LAYER) }"></span>
									<span class="map-list-name">
										{{ t.object.nameRu }}
										<span class="map-list-sub">{{ t.object.nameEn }}</span>
									</span>
									<span v-if="t.object.isPts" class="map-pts">PTS</span>
								</button>
							</li>
							<li v-if="treasureResults.length > visibleTreasureResults.length">
								<button type="button" class="map-list-more" @click="showAllTreasureResults = true">Показать еще {{ treasureResults.length - visibleTreasureResults.length }}</button>
							</li>
						</ul>
					</section>

					<section class="map-group">
						<h2 class="map-group-title">
							Предметы
							<span v-if="catalog" class="map-group-count">{{ componentResults.length + groupResults.length + fishResults.length + itemResults.length }}</span>
						</h2>

						<ul class="map-list">
							<li v-for="c in componentResults" :key="c.formId">
								<button type="button" class="map-list-item" :aria-pressed="!!findColor(`c-${c.formId}`)" @click="toggleFind(`c-${c.formId}`)">
									<span class="map-mark" :class="{ off: !findColor(`c-${c.formId}`) }" :style="{ background: findColor(`c-${c.formId}`) ?? undefined }"></span>
									<span class="map-list-name">
										{{ c.nameRu }}
										<span class="map-list-sub">Ресурс: весь хлам, из которого он разбирается</span>
									</span>
								</button>
							</li>
						</ul>

						<ul class="map-list">
							<li v-for="g in groupResults" :key="g.id">
								<button type="button" class="map-list-item" :aria-pressed="!!findColor(`g-${g.id}`)" @click="toggleFind(`g-${g.id}`)">
									<span class="map-mark" :class="{ off: !findColor(`g-${g.id}`) }" :style="{ background: findColor(`g-${g.id}`) ?? undefined }"></span>
									<span class="map-list-name">
										{{ g.nameRu }}
										<span class="map-list-sub">Группа для испытания, {{ g.creatures ? `${g.count} ${pluralizeRu(g.count, ['точка', 'точки', 'точек'])} появления` : `${g.count} шт. на карте` }}</span>
									</span>
								</button>
							</li>
						</ul>

						<ul class="map-list">
							<li v-for="f in fishResults" :key="f.formId">
								<button type="button" class="map-list-item" :aria-pressed="!!findColor(`f-${f.formId}`)" @click="toggleFind(`f-${f.formId}`)">
									<span class="map-mark" :class="{ off: !findColor(`f-${f.formId}`) }" :style="{ background: findColor(`f-${f.formId}`) ?? undefined }"></span>
									<span class="map-list-name">
										{{ fishName(f) }}
										<span class="map-list-sub">{{ f.months.length > 1 ? 'Рыба: клюет там же, где аксолотль месяца' : 'Рыба: вода, где она клюет' }}</span>
									</span>
									<span v-if="f.isPts" class="map-pts">PTS</span>
								</button>
							</li>
						</ul>

						<div v-if="isCatalogPending" class="skeleton placeholder-glow">
							<span class="visually-hidden" role="status">Загрузка…</span>
							<div v-for="n in 3" :key="n" class="map-list-item" aria-hidden="true">
								<span class="placeholder map-mark"></span>
								<span class="placeholder col-7"></span>
							</div>
						</div>

						<ul v-else class="map-list">
							<li v-for="item in visibleItemResults" :key="item.id">
								<button type="button" class="map-list-item" :aria-pressed="!!findColor(`i-${item.id}`)" @click="toggleFind(`i-${item.id}`)">
									<span class="map-mark" :class="{ off: !findColor(`i-${item.id}`) }" :style="{ background: findColor(`i-${item.id}`) ?? undefined }"></span>
									<span class="map-list-name">
										{{ item.nameRu }}
										<span class="map-list-sub">{{ ITEM_CATEGORY_NAMES[item.category] ?? item.category }}, {{ item.category === 'creature' ? `${item.count} ${pluralizeRu(item.count, ['точка', 'точки', 'точек'])} появления` : `${item.count} шт. на карте` }}</span>
									</span>
									<span v-if="item.isPts" class="map-pts">PTS</span>
								</button>
							</li>
							<li v-if="itemResults.length > visibleItemResults.length">
								<button type="button" class="map-list-more" @click="showAllItemResults = true">Показать еще {{ itemResults.length - visibleItemResults.length }}</button>
							</li>
							<li v-if="catalog && !itemResults.length && !componentResults.length && !groupResults.length && !fishResults.length" class="map-list-empty">Предметов не найдено</li>
						</ul>
					</section>

					<section class="map-group">
						<h2 class="map-group-title">
							Локации
							<span class="map-group-count">{{ listMarkers.length }}</span>
						</h2>

						<div v-if="isMapPending" class="skeleton placeholder-glow">
							<span class="visually-hidden" role="status">Загрузка…</span>
							<div v-for="n in SKELETON_ROWS" :key="n" class="map-list-item" aria-hidden="true">
								<span class="placeholder map-list-icon"></span>
								<span class="placeholder col-8"></span>
							</div>
						</div>

						<div v-else-if="isMapError" class="alert alert-danger mt-2">
							Не удалось загрузить карту. Попробуйте обновить страницу.
						</div>

						<ul v-else class="map-list">
							<li v-for="m in listMarkers" :key="m.formId">
								<button
									type="button"
									class="map-list-item"
									:class="{ active: m.formId === selectedId }"
									@click="pickLocation(m.formId)"
									@mouseenter="highlightId = m.formId"
									@mouseleave="highlightId = null"
								>
									<img :src="iconUrl(m.icon)" alt="" width="24" height="24" class="map-list-icon" loading="lazy">
									<span class="map-list-name">
										{{ m.nameRu }}
										<span v-if="m.nameEn !== m.nameRu" class="map-list-sub">{{ m.nameEn }}</span>
									</span>
									<span v-if="m.isPts" class="map-pts">PTS</span>
								</button>
							</li>
							<li v-if="!listMarkers.length" class="map-list-empty">Локаций не найдено</li>
						</ul>
					</section>
				</div>
			</div>

			<ul class="nav nav-tabs nav-fill map-tabs" role="tablist">
				<li class="nav-item" role="presentation">
					<button type="button" class="nav-link" :class="{ active: tab === 'layers' }" role="tab" :aria-selected="tab === 'layers'" @click="tab = 'layers'">
						Слои<span v-if="activeCount" class="map-tab-count">{{ activeCount }}</span>
					</button>
				</li>
				<li class="nav-item" role="presentation">
					<button type="button" class="nav-link" :class="{ active: tab === 'locations' }" role="tab" :aria-selected="tab === 'locations'" @click="tab = 'locations'">
						Локации<span v-if="locations.length" class="map-tab-count">{{ mapMarkers.length }}</span>
					</button>
				</li>
			</ul>

			<div class="map-panel-scroll">
				<!-- Both tabs: the region filters locations and layer points alike -->
				<label class="visually-hidden" for="map-region">Регион</label>
				<select id="map-region" class="form-select map-region" :value="regionId ?? ''" @change="setRegion(($event.target as HTMLSelectElement).value || null)">
					<option value="">Вся Аппалачия</option>
					<option v-for="r in regions" :key="r.formId" :value="r.formId">{{ r.nameRu }}</option>
				</select>

				<template v-if="tab === 'layers'">
					<!-- Always shown: appearing on the first toggle, it pushed the clicked row down -->
					<div class="map-active">
						<template v-if="activeCount">Включено на карте: {{ activeCount }}</template>
						<span v-else class="map-active-none">Слои не включены</span>
						<button type="button" class="map-reset" :class="{ hidden: !activeCount }" :tabindex="activeCount ? undefined : -1" @click="resetLayers">Выключить все</button>
					</div>

					<section class="map-group">
						<h2 class="map-group-title">Основное</h2>
						<div class="map-grid">
							<button type="button" class="map-toggle" :aria-pressed="showIcons" @click="toggleIcons">
								<img :src="iconUrl('TownMarker')" alt="" width="16" height="16" class="map-toggle-icon">
								<span class="map-toggle-name">Значки локаций</span>
							</button>
							<button type="button" class="map-toggle" :aria-pressed="showLabels" @click="toggleLabels">
								<Icon :icon="faFont" class="map-toggle-icon" />
								<span class="map-toggle-name">Названия локаций</span>
							</button>
							<button v-if="regionsLayer" type="button" class="map-toggle" :aria-pressed="activeLayers.includes('regions')" @click="toggleLayer('regions')">
								<span class="map-mark zone" :style="{ background: layerColor('regions') }"></span>
								<span class="map-toggle-name">Границы регионов<span v-if="regionsLayer.isPts" class="map-pts">PTS</span></span>
							</button>
							<button type="button" class="map-toggle" :aria-pressed="showRegionLabels" @click="toggleRegionLabels">
								<Icon :icon="faFont" class="map-toggle-icon" />
								<span class="map-toggle-name">Названия регионов</span>
							</button>
							<!-- No count: an area layer's count is the number of its source pieces, which means nothing to a visitor -->
							<button v-for="l in zoneLayers" :key="l.id" type="button" class="map-toggle" :aria-pressed="activeLayers.includes(l.id)" @click="toggleLayer(l.id)">
								<span class="map-mark zone" :style="{ background: layerColor(l.id) }"></span>
								<span class="map-toggle-name">{{ l.nameRu }}<span v-if="l.isPts" class="map-pts">PTS</span></span>
							</button>
						</div>
					</section>

					<section v-if="searchFinds.length" class="map-group">
						<h2 class="map-group-title">Из поиска</h2>
						<div class="map-grid">
							<button v-for="f in searchFinds" :key="f.key" type="button" class="map-toggle" aria-pressed="true" :title="`Убрать «${f.name}» с карты`" @click="toggleFind(f.key)">
								<span class="map-mark" :style="{ background: f.color }"></span>
								<span class="map-toggle-name">{{ f.name }}</span>
								<span class="map-toggle-count">{{ f.count ?? '' }}</span>
							</button>
						</div>
						<div v-if="hasCreatureFind" class="map-chance">
							<label for="map-spawn-chance" class="map-chance-head">
								<span>Шанс появления существ</span>
								<span class="map-chance-value">{{ !spawnChanceShown ? 'любой' : spawnChanceShown === 100 ? '100%' : `от ${spawnChanceShown}%` }}</span>
							</label>
							<input id="map-spawn-chance" :value="spawnChanceShown" type="range" @input="spawnChanceShown = +($event.target as HTMLInputElement).value" @change="spawnChanceMin = spawnChanceShown" class="form-range" min="0" max="100" step="5">
						</div>
					</section>

					<section v-if="pointLayers.length" class="map-group">
						<h2 class="map-group-title">
							<button ref="objectsToggle" type="button" class="map-group-toggle" :aria-expanded="isObjectsOpen" @click="isObjectsOpen = !isObjectsOpen">
								Объекты<span v-if="activeObjects" class="map-group-count">включено: {{ activeObjects }}</span>
								<Icon :icon="faChevronDown" class="map-group-chevron" />
							</button>
						</h2>
						<div v-if="isObjectsOpen" class="map-grid">
							<button v-for="l in pointLayers" :key="l.id" type="button" class="map-toggle" :aria-pressed="activeLayers.includes(l.id)" @click="toggleLayer(l.id)">
								<span class="map-mark" :style="{ background: layerColor(l.id) }"></span>
								<span class="map-toggle-name">{{ l.nameRu }}<span v-if="l.isPts" class="map-pts">PTS</span></span>
								<span class="map-toggle-count">{{ collectedCount(l.id) ? `${collectedCount(l.id)} / ${l.count}` : l.count }}</span>
							</button>
							<button v-if="monthAxolotlKey" type="button" class="map-toggle" :aria-pressed="!!findColor(monthAxolotlKey)" @click="toggleFind(monthAxolotlKey)">
								<span class="map-mark" :style="{ background: findColor(monthAxolotlKey) ?? undefined }"></span>
								<span class="map-toggle-name">Аксолотль месяца</span>
							</button>
						</div>
						<p v-if="isObjectsOpen" class="map-hint">Нажмите на точку на карте, чтобы отметить ее собранной. Сокровища и насыпи не отмечаются.</p>
						<div v-if="isObjectsOpen && hasCollected" ref="resetCollectedBox" class="map-reset-collected">
							<button ref="resetCollectedLink" type="button" class="map-reset" aria-haspopup="dialog" :aria-expanded="isResetCollectedAsked" @click="toggleResetCollected">Сбросить собранное</button>
							<div v-if="isResetCollectedAsked" ref="resetCollectedConfirm" class="map-confirm" role="dialog" aria-label="Сбросить собранное">
								<p class="map-confirm-text">Снять отметки со всех собранных объектов?</p>
								<div class="map-confirm-actions">
									<button type="button" class="btn btn-primary btn-sm" @click="resetCollected">Снять</button>
									<button type="button" class="btn btn-outline-secondary btn-sm" @click="cancelResetCollected">Отмена</button>
								</div>
							</div>
						</div>
					</section>

					<section v-if="ores.length" class="map-group">
						<h2 class="map-group-title">
							<button type="button" class="map-group-toggle" :aria-expanded="isOresOpen" @click="isOresOpen = !isOresOpen">
								Рудные жилы<span v-if="activeOres" class="map-group-count">включено: {{ activeOres }}</span>
								<Icon :icon="faChevronDown" class="map-group-chevron" />
							</button>
						</h2>
						<div v-if="isOresOpen" class="map-grid">
							<button v-for="o in ores" :key="o.id" type="button" class="map-toggle" :aria-pressed="!!findColor(`i-${o.id}`)" @click="toggleFind(`i-${o.id}`)">
								<span class="map-mark" :style="{ background: findColor(`i-${o.id}`) ?? undefined }"></span>
								<span class="map-toggle-name">{{ o.nameRu }}</span>
								<span class="map-toggle-count">{{ o.count }}</span>
							</button>
						</div>
					</section>

					<section v-if="components.length" class="map-group">
						<h2 class="map-group-title">
							<button type="button" class="map-group-toggle" :aria-expanded="isJunkOpen" @click="isJunkOpen = !isJunkOpen">
								Хлам<span v-if="activeJunk" class="map-group-count">включено: {{ activeJunk }}</span>
								<Icon :icon="faChevronDown" class="map-group-chevron" />
							</button>
						</h2>
						<div v-if="isJunkOpen" class="map-grid">
							<button v-for="c in components" :key="c.formId" type="button" class="map-toggle" :aria-pressed="!!findColor(`c-${c.formId}`)" @click="toggleFind(`c-${c.formId}`)">
								<span class="map-mark" :style="{ background: findColor(`c-${c.formId}`) ?? undefined }"></span>
								<span class="map-toggle-name">{{ c.nameRu }}</span>
							</button>
						</div>
						<p v-if="isJunkOpen" class="map-hint">Любой предмет из мира можно найти поиском: «чайник», «мешок цемента», «секач».</p>
					</section>
				</template>

				<section v-else class="map-group">
					<div v-if="isMapPending" class="skeleton placeholder-glow">
						<span class="visually-hidden" role="status">Загрузка…</span>
						<div v-for="n in SKELETON_ROWS" :key="n" class="map-list-item" aria-hidden="true">
							<span class="placeholder map-list-icon"></span>
							<span class="placeholder col-8"></span>
						</div>
					</div>

					<div v-else-if="isMapError" class="alert alert-danger mt-2">
						Не удалось загрузить карту. Попробуйте обновить страницу.
					</div>

					<ul v-else class="map-list">
						<li v-for="m in mapMarkers" :id="`map-item-${m.formId}`" :key="m.formId">
							<button
								type="button"
								class="map-list-item"
								:class="{ active: m.formId === selectedId }"
								@click="selectMarker(m.formId, true)"
								@mouseenter="highlightId = m.formId"
								@mouseleave="highlightId = null"
							>
								<img :src="iconUrl(m.icon)" alt="" width="24" height="24" class="map-list-icon" loading="lazy">
								<span class="map-list-name">
									{{ m.nameRu }}
									<span v-if="m.nameEn !== m.nameRu" class="map-list-sub">{{ m.nameEn }}</span>
								</span>
								<span v-if="m.isPts" class="map-pts">PTS</span>
							</button>
						</li>
						<li v-if="!mapMarkers.length" class="map-list-empty">Локаций не найдено</li>
					</ul>
				</section>
			</div>

			<button type="button" class="map-panel-collapse" :aria-label="isPanelCollapsed ? 'Показать панель' : 'Скрыть панель'" @click="isPanelCollapsed = !isPanelCollapsed">
				<Icon :icon="isPanelCollapsed ? faChevronRight : faChevronLeft" />
			</button>
		</aside>

		<div class="map-main">
			<F76MapCanvas
				ref="canvas"
				:markers="mapMarkers"
				:objects="points"
				:zones="layerZones"
				:overlay-zones="overlayZones"
				:region-labels="regionLabels"
				:map-style="mapStyle"
				@satellite="onSatellite"
				:selected-id="selectedId"
				:highlight-id="highlightId"
				:show-icons="showIcons"
				:show-labels="showLabels"
				:show-region-labels="showRegionLabels"
				:covered-left="coveredLeft"
				:popup-at="selectedGroup ?? (isPointPopup ? selectedPoint : null)"
				:group-title="groupTitle"
				@select="id => id ? selectMarker(id) : closeCard()"
				@select-group="openGroup"
				@ready="onCanvasReady"
			>
				<template #popup="{ below }">
					<div v-if="isPointPopup && selectedPoint" class="map-popup" :class="{ below }" role="dialog" :aria-label="selectedPoint.name">
						<div class="map-popup-head">
							<span class="map-popup-name">{{ selectedPoint.name }}<span v-if="selectedPoint.count > 1" class="map-popup-count"> ({{ selectedPoint.count }} шт.)</span></span>
							<button type="button" class="map-popup-info" aria-label="Подробнее" title="Подробнее" @click="openPointDetails">
								<Icon :icon="faCircleInfo" />
							</button>
						</div>
						<div v-if="selectedPoint.inside" class="map-popup-place">{{ pointPlace(selectedPoint) }}</div>
						<label class="map-collected map-popup-collected">
							<input type="checkbox" class="map-collected-input" :checked="selectedPoint.collected" @change="toggleCollectedInPopup(selectedPoint)">
							<span class="map-collected-box"><Icon :icon="faCheck" /></span>
							Собрано
						</label>
						<div v-if="isCollectedNoticeShown && selectedPoint.collected" class="alert alert-info map-card-alert map-popup-alert" role="alert">
							<strong>Внимание!</strong> Отметки хранятся только в этом браузере. Не очищайте кэш и данные сайта, иначе они пропадут.
							<button type="button" class="btn btn-primary btn-sm" @click="acceptCollectedNotice(); closeCard()">Понятно</button>
						</div>
					</div>
					<div v-else-if="selectedGroup && groupPoints.length" class="map-popup" :class="{ below }" role="dialog" :aria-label="groupTitle(groupPoints)">
						<div class="map-popup-head">
							<span class="map-popup-name">{{ pointsName(groupPoints) }}<span class="map-popup-count"> ({{ groupCopies(groupPoints) }} шт.)</span></span>
						</div>
						<div v-if="groupPlace" class="map-popup-place">{{ groupPlace }}</div>
						<ul class="map-popup-list">
							<li v-for="({ point, ids, count }, i) in groupRows" :key="point.id" class="map-popup-row" @mouseenter="highlightId = point.id" @mouseleave="highlightId = null">
								<label v-if="point.layerId" class="map-collected map-popup-collected">
									<input type="checkbox" class="map-collected-input" :checked="point.collected" @change="toggleCollected(point)">
									<span class="map-collected-box"><Icon :icon="faCheck" /></span>
									<span>
										{{ isGroupUnnamed ? 'Собрано' : point.name }}<span v-if="count > 1" class="map-popup-count"> ({{ count }} шт.)</span>
										<span v-if="!groupPlace && pointPlace(point)" class="map-popup-place">{{ pointPlace(point) }}</span>
									</span>
									<span v-if="isGroupUnnamed" class="map-popup-index">№ {{ i + 1 }}</span>
								</label>
								<button v-else type="button" class="map-popup-row-link" @click="openGroupPoint(point, ids)">
									{{ point.name }}<span v-if="count > 1" class="map-popup-count"> ({{ count }} шт.)</span>
									<span v-if="!groupPlace && pointPlace(point)" class="map-popup-place">{{ pointPlace(point) }}</span>
								</button>
								<button v-if="point.layerId" type="button" class="map-popup-info" :aria-label="`Подробнее: ${point.name}, № ${i + 1}`" title="Подробнее" @click="openGroupPoint(point, ids)">
									<Icon :icon="faCircleInfo" />
								</button>
							</li>
						</ul>
						<div v-if="isCollectedNoticeShown" class="alert alert-info map-card-alert map-popup-alert" role="alert">
							<strong>Внимание!</strong> Отметки хранятся только в этом браузере. Не очищайте кэш и данные сайта, иначе они пропадут.
							<button type="button" class="btn btn-primary btn-sm" @click="acceptCollectedNotice">Понятно</button>
						</div>
					</div>
				</template>
			</F76MapCanvas>

			<section v-if="legend.length" class="map-legend-box" aria-label="Обозначения">
				<button type="button" class="map-legend-head" :aria-expanded="isLegendOpen" @click="isLegendOpen = !isLegendOpen">
					Обозначения
					<Icon :icon="faChevronDown" class="map-legend-chevron" />
				</button>
				<div v-if="isLegendOpen" class="map-legend-body">
					<div v-for="s in legend" :key="s.id" class="map-legend-section">
						<h3 class="map-legend-title">{{ s.title }}</h3>
						<ul class="map-legend-rows">
							<li v-for="(r, i) in s.rows" :key="i">
								<span class="map-legend-swatch" :style="{ background: r.background, boxShadow: r.border ? `inset 0 0 0 1.5px ${r.border}` : undefined }"></span>
								{{ r.text }}
							</li>
						</ul>
						<p v-if="s.note" class="map-legend-note">{{ s.note }}</p>
					</div>
				</div>
			</section>

			<div ref="styleMenu" class="map-style-menu" :class="{ open: isStyleMenuOpen }" @pointerenter="prefetchOtherStyles">
				<button type="button" class="map-style-button" aria-label="Подложка карты" aria-haspopup="true" :aria-expanded="isStyleMenuOpen" @click="isStyleMenuOpen = !isStyleMenuOpen" @focus="prefetchOtherStyles">
					<Icon :icon="faLayerGroup" />
				</button>
				<ul class="map-style-list dropdown-menu">
					<li v-for="style in shownStyles" :key="style">
						<button type="button" class="dropdown-item py-2 px-3" :class="{ active: mapStyle === style }" :aria-current="mapStyle === style ? 'true' : undefined" @click="setStyle(style)">
							{{ MAP_STYLE_TITLES[style] }}
						</button>
					</li>
				</ul>
			</div>

			<div class="map-controls" role="group" aria-label="Масштаб">
				<button type="button" aria-label="Приблизить" @click="canvas?.zoomBy(1)"><Icon :icon="faPlus" /></button>
				<button type="button" aria-label="Отдалить" @click="canvas?.zoomBy(-1)"><Icon :icon="faMinus" /></button>
				<button type="button" aria-label="Вся карта" @click="canvas?.resetView()"><Icon :icon="faExpand" /></button>
			</div>

			<button type="button" class="map-panel-toggle" @click="isPanelOpen = !isPanelOpen">
				<Icon :icon="isPanelOpen ? faXmark : faMagnifyingGlass" />
				{{ isPanelOpen ? 'Карта' : 'Поиск и слои' }}
			</button>

			<div v-if="isCardShown" class="map-card">
				<button ref="cardClose" type="button" class="map-card-close" aria-label="Закрыть" @click="closeCard">
					<Icon :icon="faXmark" />
				</button>

				<template v-if="selected">
					<div class="map-card-title">
						<img :src="iconUrl(selected.icon)" alt="" width="36" height="36">
						<div>
							<div class="map-card-name">{{ selected.nameRu }}</div>
							<div v-if="selected.nameEn !== selected.nameRu" class="map-card-name-en">{{ selected.nameEn }}</div>
						</div>
					</div>

					<div class="map-card-chips">
						<span v-if="selected.regionFormId" class="map-chip">{{ regionNames.get(selected.regionFormId) }}</span>
						<span v-if="selected.isPts" class="map-chip map-chip-pts">Новое на PTS</span>
						<span v-if="selected.initiallyDisabled" class="map-chip">Появляется по сюжету или событию</span>
					</div>
					<p v-if="markerArea?.zones.length" class="map-card-note">Обведены границы локации: здесь игра считает, что вы в ней.</p>

					<dl class="map-card-details">
						<dt>Координаты</dt>
						<dd>{{ coordinates(selected) }}</dd>
						<dt>Form ID</dt>
						<dd><code>{{ selected.formId }}</code></dd>
					</dl>
				</template>

				<template v-else-if="selectedPoint">
					<div class="map-card-title">
						<span class="map-card-dot" :style="{ background: POINT_COLORS[selectedPoint.colorIndex] }"></span>
						<div>
							<div class="map-card-name">{{ selectedPoint.name }}<span v-if="!selectedPoint.inside && cardCopies > 1" class="map-popup-count"> ({{ cardCopies }} шт.)</span></div>
							<div v-if="selectedPoint.nameEn && selectedPoint.nameEn !== selectedPoint.name" class="map-card-name-en">{{ selectedPoint.nameEn }}</div>
						</div>
					</div>

					<div class="map-card-chips">
						<span v-if="selectedPoint.category" class="map-chip">{{ ITEM_CATEGORY_NAMES[selectedPoint.category] ?? selectedPoint.category }}</span>
						<span v-if="selectedPoint.group" class="map-chip">{{ selectedPoint.group }}</span>
						<span v-if="selectedPoint.regionFormId" class="map-chip">{{ regionNames.get(selectedPoint.regionFormId) }}</span>
						<span v-if="selectedPoint.inside && cardCopies > 1" class="map-chip">Внутри: {{ cardCopies }}</span>
						<span v-if="selectedPoint.isPts" class="map-chip map-chip-pts">Новое на PTS</span>
					</div>

					<p v-if="selectedPoint.inside" class="map-card-note">Точка стоит у входа в помещение.</p>

					<dl v-if="selectedPoint.placeNameRu || selectedPoint.itemFormIds || selectedPoint.formId || (selectedPoint.id === COORDINATE_POINT_ID && coordinatePoint)" class="map-card-details">
						<template v-if="selectedPoint.placeNameRu">
							<dt>{{ selectedPoint.inside ? 'Помещение' : 'Локация' }}</dt>
							<dd>{{ selectedPoint.placeNameRu }}</dd>
						</template>
						<template v-if="cardChance">
							<dt>{{ cardCopies > 1 ? 'Шанс у каждой' : 'Шанс появления' }}</dt>
							<dd>{{ cardChance }}</dd>
						</template>
						<template v-if="selectedPoint.id === COORDINATE_POINT_ID && coordinatePoint">
							<dt>Координаты</dt>
							<dd>{{ coordinates(coordinatePoint) }}</dd>
						</template>
						<template v-else-if="selectedPoint.itemFormIds && mapToWorld(selectedPoint)">
							<dt>Координаты</dt>
							<dd>{{ coordinates(mapToWorld(selectedPoint)!) }}</dd>
						</template>
						<template v-if="selectedPoint.itemFormIds">
							<dt>Form ID</dt>
							<dd><code>{{ selectedPoint.itemFormIds.join(', ') }}</code></dd>
						</template>
						<template v-else-if="selectedPoint.formId">
							<dt>Form ID</dt>
							<dd><code>{{ selectedPoint.formId }}</code></dd>
						</template>
					</dl>
				</template>

				<label v-if="selectedPoint?.layerId" class="map-collected">
					<input type="checkbox" class="map-collected-input" :checked="selectedPoint.collected" @change="toggleCollected(selectedPoint)">
					<span class="map-collected-box"><Icon :icon="faCheck" /></span>
					Собрано
				</label>

				<div v-if="isCollectedNoticeShown && selectedPoint?.collected" class="alert alert-info map-card-alert" role="alert">
					<strong>Внимание!</strong> Отметки хранятся только в этом браузере. Не очищайте кэш и данные сайта, иначе они пропадут.
					<button type="button" class="btn btn-primary btn-sm" @click="acceptCollectedNotice">Понятно</button>
				</div>

				<div class="map-card-actions">
					<button type="button" class="btn btn-primary btn-sm map-card-action" @click="copyLink">
						<Icon :icon="faLink" />
						{{ linkCopied ? 'Ссылка скопирована' : 'Скопировать ссылку' }}
					</button>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
// The site's own palette (main.scss, the catalogs' sidebar and fields)
$panel-width: 480px;
$panel-pad: 1.25rem;
$muted: #a1a1aa;
$line: #3f3f46;
$field-bg: #21222d;
$field-hover-bg: #2c2d33;
$field-focus-bg: #2b2b36;
$control-bg: #22222b;
$pts-bg: #a2295f;

.map-page {
	position: relative;
	display: flex;
	// Navbar height: brand logo 50px + paddings
	height: calc(100dvh - 66px);
	min-height: 420px;
}

// Over the map and moved by transform: the map never changes size, so collapsing costs no redraws
.map-panel {
	position: absolute;
	top: 0;
	bottom: 0;
	left: 0;
	display: flex;
	flex-direction: column;
	width: $panel-width;
	border-right: 1px solid $line;
	background: var(--bs-block-bg);
	// The floating boxes' shadow (map-floating): the panel lies over the map like them
	box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
	transition: transform 0.25s cubic-bezier(0, 0, 0.2, 1);
	z-index: 20;

	.panel-collapsed & {
		transform: translateX(-100%);
	}
}

.map-panel-header {
	padding: 1.25rem $panel-pad 1rem;

	h1 {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 500;
	}
}

.map-panel-meta {
	margin: 0.3rem 0 0;
	font-size: 0.85rem;
	font-style: italic;
	color: $muted;
}

// The catalogs' "Фильтр по названию" field
.map-search {
	position: relative;
	margin: 0 $panel-pad 0.5rem;

	.form-control {
		padding-left: 40px;
		padding-right: 2.25rem;
		background-color: $field-bg;

		&:hover {
			background-color: $field-hover-bg;
		}

		&:focus {
			background-color: $field-focus-bg;
		}
	}

	// The browser's own clear button would duplicate ours
	input::-webkit-search-cancel-button {
		display: none;
	}
}

.map-search-icon {
	position: absolute;
	left: 13px;
	top: 50%;
	transform: translateY(-50%);
	color: #9aa0a6;
	pointer-events: none;
}

.map-search-clear {
	position: absolute;
	right: 0.4rem;
	top: 50%;
	transform: translateY(-50%);
	width: 1.75rem;
	height: 1.75rem;
	border: 0;
	background: transparent;
	color: $muted;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}
}

// The site's tabs (main.scss), flat inside the panel
.map-tabs {
	flex-shrink: 0;
	border-radius: 0;
	border-bottom: 1px solid $line;

	.nav-link {
		padding: 0.75rem 1rem;
	}
}

.map-tab-count {
	margin-left: 0.4rem;
	color: $muted;
}

.map-panel-scroll {
	flex: 1;
	min-height: 0;
	padding: 0 $panel-pad 1.25rem;
	overflow-y: auto;
	// Reserve the scrollbar's space: otherwise the layer hints that appear make it show up and narrow the content
	scrollbar-gutter: stable;
	scrollbar-width: thin;
	scrollbar-color: rgba(255, 255, 255, 0.25) transparent;
}

.map-group {
	margin-top: 1.25rem;

	// Full-width rules between groups, as between the panel's header and tabs
	& + & {
		margin: 1.25rem (-$panel-pad) 0;
		padding: 1.25rem $panel-pad 0;
		border-top: 1px solid $line;
	}
}

// Caps set the group titles apart from the rows under them
.map-group-title {
	margin: 0 0 0.5rem;
	font-size: 0.75rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
	color: $muted;
}

.map-group-count {
	margin-left: 0.4rem;
	font-weight: 400;
	letter-spacing: normal;
	text-transform: none;
}

.map-group-toggle {
	display: flex;
	align-items: center;
	width: 100%;
	padding: 0.25rem 0;
	border: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	letter-spacing: inherit;
	// Bootstrap resets it on buttons
	text-transform: inherit;
	text-align: left;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}

	&:focus-visible {
		outline: 2px solid var(--bs-primary);
		outline-offset: 2px;
	}
}

.map-group-chevron {
	margin-left: auto;
	font-size: 0.7rem;
	transition: transform 0.15s;

	[aria-expanded="true"] > & {
		transform: rotate(180deg);
	}
}

.map-active {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	margin-top: 1rem;
	font-size: 0.9rem;
}

.map-active-none {
	color: $muted;
}

.map-reset {
	padding: 0;
	border: 0;
	background: transparent;
	color: var(--bs-link-color);
	transition: color 0.2s;

	&:hover {
		color: var(--bs-link-hover-color);
	}

	&.hidden {
		visibility: hidden;
	}
}

// Two columns of toggles, the whole row turns a layer on: off rows are dimmed
.map-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 2px 0.5rem;
}

.map-toggle {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	min-width: 0;
	min-height: 2.25rem;
	padding: 0.3rem 0.5rem;
	border: 0;
	border-radius: 6px;
	background: transparent;
	color: $muted;
	font-size: 0.875rem;
	line-height: 1.2;
	text-align: left;
	transition: color 0.15s, background-color 0.15s;

	// Takes the icon's 0.9rem, so names line up across rows with an icon and rows with a mark
	.map-mark {
		margin: 0 0.1rem;
		opacity: 0.45;
	}

	&:hover {
		color: var(--bs-primary);
	}

	&[aria-pressed="true"] {
		background: $control-bg;
		color: var(--bs-body-color);

		.map-mark {
			opacity: 1;
		}

		&:hover {
			color: var(--bs-primary);
		}
	}

	&:focus-visible {
		outline: 2px solid var(--bs-primary);
		outline-offset: -2px;
	}
}

.map-toggle-name {
	flex: 1;
	min-width: 0;
	hyphens: auto;

	.map-pts {
		margin-left: 0.3rem;
		vertical-align: 1px;
	}
}

.map-toggle-count {
	flex: none;
	font-size: 0.8rem;
	color: $muted;
}

.map-toggle-icon {
	flex: none;
	width: 0.9rem;
	height: 0.9rem;
	object-fit: contain;
	opacity: 0.45;

	[aria-pressed="true"] > & {
		opacity: 1;
	}
}

// One marker for every row: a dot for points, a square for areas; no color yet is an empty ring
.map-mark {
	flex: none;
	width: 0.7rem;
	height: 0.7rem;
	border-radius: 50%;
	background: transparent;
	box-shadow: inset 0 0 0 1.5px $muted;

	&[style*="background"] {
		box-shadow: none;
	}

	&.zone {
		border-radius: 2px;
	}

	.map-list-item & {
		margin: 0 0.4rem;
	}
}

.map-chance-head {
	display: flex;
	justify-content: space-between;
	gap: 0.5rem;
	font-size: 0.9rem;
}

.map-chance-value {
	font-variant-numeric: tabular-nums;
	color: var(--bs-link-color);
}

.map-chance {
	margin-top: 0.75rem;

	// The site's accent instead of Bootstrap's default blue
	.form-range {
		--map-range-accent: var(--bs-link-color);

		&::-webkit-slider-thumb {
			background: var(--map-range-accent);
		}

		&::-moz-range-thumb {
			background: var(--map-range-accent);
		}

		&:focus::-webkit-slider-thumb {
			box-shadow: 0 0 0 1px #212529, 0 0 0 0.25rem rgba(var(--bs-link-color-rgb), 0.25);
		}

		&:focus::-moz-range-thumb {
			box-shadow: 0 0 0 1px #212529, 0 0 0 0.25rem rgba(var(--bs-link-color-rgb), 0.25);
		}
	}
}

.map-reset-collected {
	position: relative;
	margin-top: 0.5rem;
	font-size: 0.85rem;
}

.map-confirm {
	position: absolute;
	bottom: calc(100% + 10px);
	left: -0.5rem;
	z-index: 5;
	width: 16rem;
	padding: 0.75rem;
	border: 1px solid $line;
	border-radius: 8px;
	background: $field-bg;
	box-shadow: 0 0.5rem 1.5rem rgba(0, 0, 0, 0.45);

	// The arrow: the outline's color, then the fill 1px higher
	&::before,
	&::after {
		content: '';
		position: absolute;
		top: 100%;
		left: 1.5rem;
		border: 7px solid transparent;
		border-top-color: $line;
	}

	&::after {
		margin-top: -1px;
		border-top-color: $field-bg;
	}
}

.map-confirm-text {
	margin: 0 0 0.65rem;
	color: var(--bs-body-color);
	line-height: 1.4;
}

.map-confirm-actions {
	display: flex;
	gap: 0.5rem;
}

.map-hint {
	margin: 0.6rem 0 0;
	font-size: 0.85rem;
	line-height: 1.4;
	color: $muted;
}

// The catalogs' PTS color, at the size of a list row
.map-pts {
	flex: none;
	padding: 0.1rem 0.35rem;
	border-radius: 4px;
	background: $pts-bg;
	color: #fff;
	font-size: 0.65rem;
	font-weight: 700;
	line-height: 1.3;
}

.map-region {
	margin-top: 1.25rem;

	// The location list right under it, as it was inside its group
	& + .map-group {
		margin-top: 0.75rem;
	}
}

.map-list {
	list-style: none;
	margin: 0 -0.5rem;
	padding: 0;

	// ~480 locations, a dozen of them on screen: the browser skips the layout of the rest.
	// 45px is an item with an English subtitle; `auto` keeps the real size once an item has been shown.
	> li {
		content-visibility: auto;
		contain-intrinsic-size: auto 45px;
	}
}

// Rows like the catalogs' category list: gold text on hover, a gold row when active
.map-list-item {
	display: flex;
	align-items: center;
	gap: 0.65rem;
	width: 100%;
	padding: 0.4rem 0.5rem;
	border: 0;
	border-radius: 6px;
	background: transparent;
	color: var(--bs-body-color);
	text-align: left;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}

	&.active {
		background: var(--bs-primary);
		color: #000;

		.map-list-sub {
			color: rgba(0, 0, 0, 0.65);
		}
	}

	.map-pts {
		margin-left: auto;
	}
}

.map-list-icon {
	width: 24px;
	height: 24px;
	flex-shrink: 0;
}

.map-list-name {
	display: flex;
	flex-direction: column;
	line-height: 1.25;
}

.map-list-sub {
	font-size: 0.8rem;
	color: $muted;
}

.map-list-more {
	width: 100%;
	padding: 0.4rem 0.5rem;
	border: 0;
	background: transparent;
	color: var(--bs-link-color);
	font-size: 0.9rem;
	text-align: left;
	transition: color 0.2s;

	&:hover {
		color: var(--bs-link-hover-color);
	}
}

.map-list-empty {
	padding: 0.4rem 0.5rem;
	color: $muted;
}

.skeleton .map-list-item {
	.col-8,
	.col-7 {
		height: 1rem;
	}
}

.map-panel-collapse {
	position: absolute;
	top: 50%;
	right: -1.5rem;
	transform: translateY(-50%);
	width: 1.5rem;
	height: 3rem;
	border: 1px solid $line;
	border-left: 0;
	border-radius: 0 6px 6px 0;
	background: var(--bs-block-bg);
	// The panel's shadow, to the right only: leftward it would fall on the panel itself
	box-shadow: 6px 2px 12px -4px rgba(0, 0, 0, 0.5);
	color: $muted;
	font-size: 0.75rem;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}
}

.map-main {
	position: relative;
	flex: 1;
	min-width: 0;
}

// Floating controls over the map: the site's blocks, with a shadow to stand off the map
@mixin map-floating {
	border: 0;
	background: var(--bs-block-bg);
	color: var(--bs-body-color);
	box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
}

@mixin map-icon-button {
	width: 2.5rem;
	height: 2.5rem;
	border: 0;
	background: transparent;
	color: var(--bs-body-color);
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}
}

.map-style-menu {
	position: absolute;
	right: 0.75rem;
	// Above the zoom buttons: the top right belongs to the point card
	bottom: calc(0.75rem + 3 * 2.5rem + 0.5rem);
	z-index: 11;
}

.map-style-button {
	@include map-icon-button;
	// After the icon button's transparent background
	@include map-floating;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 8px;
	font-size: 1.1rem;

	.open > & {
		color: var(--bs-primary);
	}
}

// The navbar's dropdown, beside the button: the map edge is to its right
.map-style-list {
	right: calc(100% + 0.5rem);
	bottom: 0;
	margin: 0;
	white-space: nowrap;

	.open > & {
		display: block;
	}
}

.map-controls {
	@include map-floating;
	position: absolute;
	right: 0.75rem;
	bottom: 0.75rem;
	display: flex;
	flex-direction: column;
	border-radius: 8px;
	overflow: hidden;
	z-index: 10;

	button {
		@include map-icon-button;

		& + button {
			border-top: 1px solid rgba(255, 255, 255, 0.08);
		}
	}
}

.map-panel-toggle {
	display: none;
}

.map-popup {
	@include map-floating;
	position: relative;
	width: max-content;
	min-width: 13rem;
	max-width: 18rem;
	padding: 0.6rem 0.75rem 0.75rem;
	border-radius: var(--bs-block-border-radius);
	// Cast away from the point: towards it, it would darken the point the popup is for
	box-shadow: 0 -2px 12px rgba(0, 0, 0, 0.5);
	font-size: 0.875rem;

	&::after {
		content: '';
		position: absolute;
		top: 100%;
		left: 50%;
		margin-left: -7px;
		border: 7px solid transparent;
		border-top-color: var(--bs-block-bg);
	}
}

.map-popup.below {
	box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);

	&::after {
		top: auto;
		bottom: 100%;
		border-top-color: transparent;
		border-bottom-color: var(--bs-block-bg);
	}
}

.map-popup-head {
	display: flex;
	align-items: center;
	gap: 0.5rem;
}

.map-popup-name {
	flex: 1;
	font-weight: 600;
	line-height: 1.3;
}

.map-popup-info {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	// A finger-sized target that doesn't grow the header
	width: 2rem;
	height: 2rem;
	margin: -0.45rem -0.55rem -0.45rem 0;
	padding: 0;
	border: 0;
	background: transparent;
	color: $muted;
	font-size: 1rem;
	line-height: 1;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-body-color);
	}
}

.map-popup-count {
	color: $muted;
	font-weight: 400;
	white-space: nowrap;
}

.map-popup-place {
	margin-top: 0.2rem;
	color: $muted;
	font-size: 0.8rem;
}

.map-popup-alert {
	margin: 0.6rem 0 0;
}

.map-card {
	@include map-floating;
	position: absolute;
	top: 0.75rem;
	right: 0.75rem;
	width: 320px;
	max-width: calc(100% - 1.5rem);
	padding: 1rem 1.2rem 1.2rem;
	border-radius: var(--bs-block-border-radius);
	z-index: 10;
}

.map-card-close {
	position: absolute;
	top: 0.6rem;
	right: 0.6rem;
	width: 1.9rem;
	height: 1.9rem;
	border: 0;
	background: transparent;
	color: $muted;
	transition: color 0.15s;

	&:hover {
		color: var(--bs-primary);
	}
}

.map-card-title {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	padding-right: 1.75rem;
	margin-bottom: 0.75rem;
}

.map-card-name {
	font-size: 1.1rem;
	font-weight: 500;
	line-height: 1.25;
}

.map-card-name-en {
	font-size: 0.85rem;
	color: $muted;
}

.map-card-dot {
	width: 1.1rem;
	height: 1.1rem;
	flex-shrink: 0;
	margin: 0 0.4rem;
	border-radius: 50%;
	box-shadow: 0 0 0 2px rgba(10, 18, 24, 0.9);
}

.map-card-chips {
	display: flex;
	flex-wrap: wrap;
	gap: 0.4rem;
	margin-bottom: 0.75rem;

	&:empty {
		display: none;
	}
}

// The item pages' placement badges
.map-chip {
	padding: 0.3rem 0.65rem;
	border-radius: 6px;
	background: rgba(255, 255, 255, 0.04);
	color: $muted;
	font-size: 0.8rem;
}

.map-chip-pts {
	background: $pts-bg;
	color: #fff;
}

.map-card-note {
	margin: -0.25rem 0 0.75rem;
	font-size: 0.85rem;
	color: $muted;
}

// The item pages' info card rows
.map-card-details {
	display: grid;
	grid-template-columns: auto 1fr;
	gap: 0.25rem 0.75rem;
	padding-top: 0.75rem;
	margin-bottom: 1rem;
	border-top: 1px solid rgba(255, 255, 255, 0.1);
	font-size: 0.9rem;

	dt {
		font-weight: 500;
		font-size: 13px;
		line-height: 1.5rem;
		color: $muted;
	}

	dd {
		margin: 0;
	}

	code {
		color: inherit;
	}
}

.map-card-action {
	display: inline-flex;
	align-items: center;
	gap: 0.5rem;
}

.map-collected {
	position: relative;
	display: flex;
	align-items: center;
	gap: 0.65rem;
	margin-bottom: 0.75rem;
	padding: 0.6rem 0.75rem;
	border: 1px solid $line;
	border-radius: 6px;
	background: rgba(255, 255, 255, 0.02);
	color: var(--bs-body-color);
	font-size: 0.875rem;
	cursor: pointer;
	user-select: none;
	transition: background-color 0.15s;

	&:hover {
		background: $field-hover-bg;
	}
}

// The native box can't be styled; it stays for the keyboard and screen readers
.map-collected-input {
	position: absolute;
	opacity: 0;
	pointer-events: none;
}

.map-collected-box {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	width: 1.125rem;
	height: 1.125rem;
	border: 2px solid $muted;
	border-radius: 4px;
	color: #000;
	font-size: 0.7rem;
	transition: background-color 0.15s, border-color 0.15s;

	svg {
		visibility: hidden;
	}

	.map-collected-input:checked + & {
		border-color: var(--bs-primary);
		background: var(--bs-primary);

		svg {
			visibility: visible;
		}
	}

	.map-collected-input:focus-visible + & {
		outline: 2px solid var(--bs-primary);
		outline-offset: 2px;
	}
}

.map-popup-collected {
	margin: 0.6rem 0 0;
	padding: 0.45rem 0.6rem;
}

.map-popup-list {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
	max-height: 16rem;
	margin: 0.6rem 0 0;
	padding: 0;
	overflow-y: auto;
	list-style: none;
}

.map-popup-row {
	display: flex;
	align-items: center;
	gap: 0.25rem;

	.map-popup-collected {
		flex: 1;
		margin: 0;
	}

	.map-popup-info {
		margin: 0;
	}

	.map-popup-place {
		display: block;
		margin-top: 0.1rem;
	}
}

.map-popup-index {
	margin-left: auto;
	color: $muted;
	font-size: 0.8rem;
	white-space: nowrap;
}

.map-popup-row-link {
	flex: 1;
	padding: 0.45rem 0.6rem;
	border: 1px solid $line;
	border-radius: 6px;
	background: rgba(255, 255, 255, 0.02);
	color: var(--bs-body-color);
	text-align: left;
	transition: background-color 0.15s;

	&:hover {
		background: $field-hover-bg;
	}
}

.map-card-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem;
}

.map-card-alert {
	margin-bottom: 0.75rem;
	font-size: 0.85rem;

	.btn {
		display: block;
		margin-top: 0.5rem;
	}
}

// Legend of the layers that are on: the map's free bottom left corner, right of the panel and of its collapse tab
// (1.5rem out of the panel's edge, halfway down: a tall legend covered it)
.map-legend-box {
	@include map-floating;
	position: absolute;
	left: calc($panel-width + 1.5rem + 0.5rem);
	bottom: 0.75rem;
	display: flex;
	flex-direction: column;
	width: 260px;
	// Clear of the map buttons' column on the right
	max-width: calc(100% - #{$panel-width} - 2rem - 2.5rem - 1.5rem);
	max-height: calc(100% - 1.5rem);
	border-radius: 8px;
	font-size: 0.8125rem;
	line-height: 1.35;
	transition: left 0.25s cubic-bezier(0, 0, 0.2, 1);
	z-index: 10;

	.panel-collapsed & {
		left: calc(1.5rem + 0.5rem);
		max-width: calc(100% - 2rem - 2.5rem - 1.5rem);
	}
}

.map-legend-head {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	flex: none;
	padding: 0.6rem 0.85rem 0.85rem;
	border: 0;
	background: transparent;
	color: var(--bs-body-color);
	font-size: 0.75rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
	text-align: left;

	&:hover {
		color: var(--bs-primary);
	}
}

.map-legend-chevron {
	margin-left: auto;
	font-size: 0.7rem;
	transition: transform 0.15s;

	[aria-expanded="true"] > & {
		transform: rotate(180deg);
	}
}

.map-legend-body {
	min-height: 0;
	padding: 0 0.85rem 0.75rem;
	overflow-y: auto;
	scrollbar-width: thin;
	scrollbar-color: rgba(255, 255, 255, 0.25) transparent;
}

.map-legend-section + .map-legend-section {
	margin-top: 0.75rem;
	padding-top: 0.75rem;
	border-top: 1px solid $line;
}

.map-legend-title {
	margin: 0 0 0.6rem;
	font-size: 0.8125rem;
	font-weight: 600;
}

.map-legend-rows {
	margin: 0;
	padding: 0;
	list-style: none;

	li {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;

		& + li {
			margin-top: 0.25rem;
		}
	}
}

.map-legend-swatch {
	flex: none;
	width: 0.875rem;
	height: 0.875rem;
	border-radius: 2px;
	// On the text's baseline
	transform: translateY(0.15rem);
}

.map-legend-note {
	margin: 0.4rem 0 0;
	color: $muted;
}

.map-search-box {
	position: relative;
	// Over the tabs and the panel's list
	z-index: 5;
}

// A Bootstrap dropdown menu over the panel: its own card a few px under the field, a step lighter than the panel,
// rows lit on hover and keyboard focus. What is left of the panel below stays visible and clickable.
.map-search-results {
	position: absolute;
	// The field's bottom margin, then Bootstrap's dropdown spacer
	top: calc(100% - 0.5rem + 2px);
	left: $panel-pad;
	right: $panel-pad;
	max-height: min(60vh, 34rem);
	padding: 0.25rem 0.375rem;
	border: 1px solid $line;
	border-radius: 8px;
	background: #222229;
	// Downward only (negative spread): a shadow above lifted the top edge off the field
	box-shadow: 0 20px 32px -12px rgba(0, 0, 0, 0.75), 0 8px 12px -6px rgba(0, 0, 0, 0.5);
	overflow: hidden auto;
	overscroll-behavior: contain;
	scrollbar-width: thin;
	scrollbar-color: rgba(255, 255, 255, 0.25) transparent;

	.map-group {
		margin: 0;
		padding: 0.5rem 0 0.25rem;
	}

	// Full-width dividers between the groups (the panel's own margins made the list scroll sideways)
	.map-group + .map-group {
		margin: 0.25rem -0.375rem 0;
		padding: 0.75rem 0.375rem 0.25rem;
		border-top: 1px solid $line;
	}

	.map-group-title {
		padding: 0 0.625rem;
	}

	.map-list {
		margin: 0;
	}

	.map-list-item,
	.map-list-more,
	.map-list-empty {
		padding: 0.45rem 0.625rem;
		border-radius: 6px;
	}

	.map-list-item,
	.map-list-more {
		transition: background-color 0.1s, color 0.1s;

		&:hover:not(:disabled),
		&:focus-visible {
			background: rgba(255, 255, 255, 0.07);
			outline: 0;
		}
	}
}

@media (max-width: 767.98px) {
	.map-panel {
		width: 100%;
		border-right: 0;
		transform: none !important;
		transition: none;
		visibility: hidden;

		&.open {
			visibility: visible;
		}
	}

	.map-panel-collapse {
		display: none;
	}

	.map-panel-toggle {
		@include map-floating;
		position: fixed;
		left: 50%;
		bottom: 0.75rem;
		transform: translateX(-50%);
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 1.2rem;
		border-radius: 8px;
		font-weight: 500;
		z-index: 30;
	}

	// Under the one zoom button left at the top; the bottom belongs to the card and the panel button
	.map-style-menu {
		bottom: auto;
		top: calc(0.75rem + 2.5rem + 0.5rem);
	}

	.map-style-list {
		top: 0;
		bottom: auto;
	}

	.map-controls {
		top: 0.75rem;
		bottom: auto;

		button:not(:last-child) {
			display: none;
		}

		button:last-child {
			border-top: 0;
		}
	}

	// Room for the floating panel button
	.map-panel-scroll {
		padding-bottom: 4.5rem;
	}

	// The bottom belongs to the card and the panel button, the top right to the map buttons.
	// With .panel-collapsed too: the desktop rule for it is more specific
	.map-legend-box,
	.panel-collapsed .map-legend-box {
		top: 0.75rem;
		bottom: auto;
		left: 0.75rem;
		width: 220px;
		max-width: calc(100% - 4.5rem);
		max-height: calc(100% - 6rem);
	}

	.map-card {
		top: auto;
		bottom: 4.25rem;
		left: 0.75rem;
		right: 0.75rem;
		width: auto;
	}
}
</style>
