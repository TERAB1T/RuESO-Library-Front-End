<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import 'ol/ol.css';

import type OlMap from 'ol/Map';
import type Feature from 'ol/Feature';
import type TileLayerType from 'ol/layer/Tile';
import type VectorLayer from 'ol/layer/Vector';
import type WebGLVectorLayer from 'ol/layer/WebGLVector';
import type { StyleLike } from 'ol/style/Style';
import type { F76MapMarker } from '@/types';
import { POINT_COLORS, ZONE_COLORS, formatChance } from '@/f76Map';
import { createTileLoader } from '@/mapTiles';
import type { F76MapPoint, F76MapStyle, F76MapZone } from '@/f76Map';

const props = defineProps<{
	markers: F76MapMarker[];
	objects: F76MapPoint[];
	// Area layers, and the areas over them (found fish, the picked location): apart, so a pick doesn't redraw the layers
	zones: F76MapZone[];
	overlayZones: F76MapZone[];
	regionLabels: F76MapMarker[];
	mapStyle: F76MapStyle;
	selectedId: string | null;
	// Marker or point under the cursor in the list: shown with a lighter ring
	highlightId: string | null;
	showIcons: boolean;
	showLabels: boolean;
	showRegionLabels: boolean;
	// Pixels of the map's left edge under the page's panel: the view keeps its center clear of them
	coveredLeft: number;
	// Where the popup slot opens, over or under the selected point (drawn without its pin then); null hides it
	popupAt: { mapX: number; mapY: number } | null;
	// What a numbered circle of several points is called, with the number of copies
	groupTitle: (points: F76MapPoint[]) => string;
}>();

const emit = defineEmits<{
	select: [formId: string | null];
	// Points drawn as one numbered circle that no zoom separates: the page lists them in the popup at `at`
	selectGroup: [ids: string[], at: { mapX: number; mapY: number }];
	ready: [];
	// Whether the satellite style can be shown: its files are there and the browser decodes AVIF
	satellite: [available: boolean];
}>();

// The map texture is 4096×4096; its pixels are the map's coordinate units (OpenLayers' y axis points up).
const MAP_SIZE = 4096;
const EXTENT = [0, 0, MAP_SIZE, MAP_SIZE];
// 512px tiles: level 0 is the whole map in one tile, level 3 is the paper texture at full size, level 8 the satellite
// render at about its own resolution.
const TILE_SIZE = 512;
const TILE_RESOLUTIONS = [8, 4, 2, 1, 0.5, 0.25, 0.125, 0.0625, 0.03125];
const STYLE_MAX_LEVEL: Record<F76MapStyle, number> = { paper: 3, military: 3, satellite: 8 };
// Decoded tiles OpenLayers keeps, 1 MB each: the browser can't discard them itself, and phones are short of memory.
// OpenLayers raises it for a screen that shows more
const TILE_CACHE_SIZE = 32;
// Paper stretches its last level 4×; the satellite stops at its own resolution (stretched, the render only blurs)
const VIEW_RESOLUTIONS = [16, ...TILE_RESOLUTIONS];
const STYLE_MIN_RESOLUTION: Record<F76MapStyle, number> = { paper: 0.25, military: 0.25, satellite: 0.03125 };
// Levels every style fetches whole once it is shown or expected: 85 tiles; deeper ones only as they come on screen
const PREFETCH_MAX_LEVEL = 3;
const MAP_STYLES: F76MapStyle[] = ['paper', 'military', 'satellite'];
// Location names appear from this resolution down; region names stay half a zoom level longer
const LABEL_MAX_RESOLUTION = 2;
const REGION_MIN_RESOLUTION = 1.4;
// Over the location names the region names are see-through, or they would hide them
const REGION_OPACITY_STOPS: [number, number][] = [[LABEL_MAX_RESOLUTION, 0.4], [2.4, 1]];
// Wheel zoom: one zoom level per this many pixels of scroll (a mouse notch is 100–120), eased with this time constant
const WHEEL_PIXELS_PER_ZOOM = 300;
const WHEEL_EASE_MS = 90;
// Icon scale by resolution, like in game: small on the whole map, full size up close (1 = 24px icon).
const ICON_SCALE_STOPS: [number, number][] = [[0.25, 1.5], [0.5, 1.35], [1, 1.1], [2, 0.9], [4, 0.73], [8, 0.59], [16, 0.48]];
// Layer point radius in pixels by resolution; a numbered circle is this much bigger to fit its number
const POINT_RADIUS_STOPS: [number, number][] = [[0.25, 9], [1, 7], [4, 5], [16, 4]];
const GROUP_RADIUS_EXTRA = 4;

const ASSETS = '/public/img/f76/map';
// The satellite set lives apart from the map's own files (the parser replaces their folder whole). Its version.json
// gives a version per level-4 block: a partial update changes the tiles' URLs only where they changed
const SATELLITE = '/public/img/f76/map-satellite';
interface SatelliteVersion {
	blockZoom: number;
	top: string;
	blocks: string[][];
}
let satelliteVersion: SatelliteVersion | null = null;
const tileUrl = (style: F76MapStyle, z: number, x: number, y: number) => {
	if (style !== 'satellite') return `${ASSETS}/tiles/${style}/${z}/${x}/${y}.webp`;
	const v = satelliteVersion!;
	const shift = z - v.blockZoom;
	return `${SATELLITE}/${z}/${x}/${y}.avif?v=${shift < 0 ? v.top : v.blocks[y >> shift]![x >> shift]}`;
};
const iconUrl = (icon: string) => `${ASSETS}/icons/${icon}.svg`;
const PIN_SVG = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="28" height="38" viewBox="0 0 28 38">'
	+ '<path d="M14 37s12-14.5 12-23a12 12 0 0 0-24 0c0 8.5 12 23 12 23z" fill="#e5484d" stroke="#2a0e0e" stroke-width="2"/>'
	+ '<circle cx="14" cy="14" r="4.5" fill="#fff"/></svg>',
);
const toMapCoordinate = (m: F76MapMarker) => [m.mapX, MAP_SIZE - m.mapY];

interface IconAtlas {
	scale: number;
	icons: Record<string, [number, number, number, number]>;
}

const container = ref<HTMLDivElement>();
const popup = ref<HTMLDivElement>();
let popupOverlay: import('ol/Overlay').default | null = null;
// Until the overlay takes the slot, its content would render as a block in the map's corner
const popupReady = ref(false);
// Under the point instead of above, where there's no room above
const popupBelow = ref(false);
const tooltip = ref<{ text: string; x: number; y: number } | null>(null);
const pointName = (point: F76MapPoint) => point.chance == null ? point.name : `${point.name}, шанс ${formatChance(point.chance)}`;
// Region names show on the zoomed-out map only, like location names show zoomed in
const showRegions = ref(true);
// Region names keep their size relative to the map, as in game (full size at resolution 3.5),
// but never shrink below readable
const regionScale = ref(1);
const regionOpacity = ref(1);
const REGION_FULL_SIZE_RESOLUTION = 3.5;
const REGION_MIN_SCALE = 0.45;

let map: OlMap | null = null;
let atlas: IconAtlas | null = null;
const tileLayers = new Map<F76MapStyle, TileLayerType>();
const tileGrids = new Map<F76MapStyle, import('ol/tilegrid/TileGrid').default>();
let markerLayer: WebGLVectorLayer | null = null;
let objectLayer: WebGLVectorLayer | null = null;
// WebGL draws no text: numbered circles (grouped points, interiors with several copies) are a canvas layer
let numberLayer: VectorLayer | null = null;
// Names of the points that have one to show (treasure maps)
let pointLabelLayer: VectorLayer | null = null;
let zoneLayer: WebGLVectorLayer | null = null;
let overlayZoneLayer: WebGLVectorLayer | null = null;
let zoneLabelLayer: VectorLayer | null = null;
let labelLayer: VectorLayer | null = null;
let OverlayClass: typeof import('ol/Overlay').default | null = null;
let regionOverlays: InstanceType<typeof import('ol/Overlay').default>[] = [];
let selectedLayer: VectorLayer | null = null;
let FeatureClass: typeof Feature | null = null;
let PointClass: typeof import('ol/geom/Point').default | null = null;
let PolygonClass: typeof import('ol/geom/Polygon').default | null = null;
let disposed = false;

let tiles: ReturnType<typeof createTileLoader> | null = null;
// Only while nothing draws the style, or right before it is drawn anew
const dropDecodedTiles = (style: F76MapStyle) => {
	tileLayers.get(style)?.clearRenderer();
	tiles?.release(style === 'satellite' ? `${SATELLITE}/` : `${ASSETS}/tiles/${style}/`);
};
// OpenLayers never asks again for a tile that failed: once the connection is back, its layer starts over
const failedStyles = new Set<F76MapStyle>();
const reloadFailedTiles = () => {
	for (const style of failedStyles) {
		dropDecodedTiles(style);
		tileLayers.get(style)?.changed();
	}
	failedStyles.clear();
};
const prefetchedStyles = new Set<F76MapStyle>();

let satelliteCheck: Promise<boolean> | null = null;
const checkSatellite = () => satelliteCheck ??= (async () => {
	try {
		const response = await fetch(`${SATELLITE}/version.json`, { cache: 'no-cache' });
		if (!response.ok) throw new Error(`Satellite map: ${response.status}`);
		satelliteVersion = await response.json() as SatelliteVersion;
		if (!tiles) return false;
		(await tiles.load(tileUrl('satellite', 0, 0, 0))).close();
		emit('satellite', true);
		return true;
	} catch (e) {
		console.warn('Satellite map unavailable', e);
		emit('satellite', false);
		// A network blip must not cost the style for the whole visit: the next hover of the menu, or the connection
		// coming back, asks again
		satelliteCheck = null;
		satelliteVersion = null;
		return false;
	}
})();

const retrySatellite = () => {
	if (satelliteCheck === null) void checkSatellite();
};

// Out no further than the first level at which the whole map fits the free part of the screen: the list's far levels
// are for small screens, on a big one they left a speck in the middle
const updateMinZoom = () => {
	const size = map?.getSize();
	if (!map || !size) return;
	const fit = MAP_SIZE / Math.max(1, Math.min(size[0]! - props.coveredLeft, size[1]!));
	let min = 0;
	while (min + 1 < VIEW_RESOLUTIONS.length && VIEW_RESOLUTIONS[min + 1]! >= fit) min++;
	if (map.getView().getMinZoom() !== min) map.getView().setMinZoom(min);
};

// Levels a style may show, closest last
const styleResolutions = (style: F76MapStyle) => VIEW_RESOLUTIONS.filter(r => r >= STYLE_MIN_RESOLUTION[style]);

const prefetchStyle = async (style: F76MapStyle) => {
	if (!tiles || prefetchedStyles.has(style)) return;
	if (style === 'satellite' && !await checkSatellite()) return;
	if (!tiles || prefetchedStyles.has(style)) return;
	prefetchedStyles.add(style);
	const urls: string[] = [];
	for (let z = 0; z <= Math.min(STYLE_MAX_LEVEL[style], PREFETCH_MAX_LEVEL); z++) {
		const count = 1 << z;
		for (let x = 0; x < count; x++)
			for (let y = 0; y < count; y++) urls.push(tileUrl(style, z, x, y));
	}
	tiles.prefetch(urls);
};

const loadImage = (src: string) => {
	const img = new Image();
	// As OpenLayers loads it: a different CORS mode would miss the cache and fetch it again
	img.crossOrigin = 'anonymous';
	img.src = src;
	return img.decode().then(() => img);
};

const buildFeatures = (markers: F76MapMarker[], withAtlas: boolean) => markers.map(m => {
	const feature = new FeatureClass!({ geometry: new PointClass!(toMapCoordinate(m)) });
	feature.setId(m.formId);
	feature.set('marker', m);
	if (withAtlas) {
		const [ax, ay, aw, ah] = atlas!.icons[m.icon] ?? [0, 0, 0, 0];
		feature.setProperties({ ax, ay, aw, ah });
	}
	return feature;
});

const setLayerMarkers = (layer: VectorLayer | WebGLVectorLayer | null, markers: F76MapMarker[]) => {
	const source = layer?.getSource();
	if (!source) return;
	source.clear(true);
	source.addFeatures(buildFeatures(markers, layer === markerLayer));
};

// Points that overlap at the current zoom are drawn as one circle with the number of copies there;
// a point with several copies (an interior's entrance) gets its number too
let groupedResolution = 0;
// The last grouping by point ids: a mark collected rebuilds the points, but the same points at the same zoom
// group the same way, and grouping a big junk search takes up to ~100 ms
let groupedIds = '';
let groupedLayout: string[][] = [];
const setLayerObjects = (objects: F76MapPoint[]) => {
	const source = objectLayer?.getSource();
	const numbers = numberLayer?.getSource();
	const resolution = map?.getView().getResolution();
	if (!source || !numbers || !resolution) return;
	const ids = objects.map(o => o.id).join(',');
	let groups: F76MapPoint[][];
	if (resolution === groupedResolution && ids === groupedIds) {
		const byId = new Map(objects.map(o => [o.id, o]));
		groups = groupedLayout.map(group => group.map(id => byId.get(id)!));
	}
	else {
		groups = groupPoints(objects, resolution);
		groupedResolution = resolution;
		groupedIds = ids;
		groupedLayout = groups.map(group => group.map(p => p.id));
	}
	const features: Feature[] = [];
	const numberFeatures: Feature[] = [];
	for (const group of groups) {
		const single = group.length === 1 ? group[0]! : null;
		const { mapX, mapY } = single ?? groupCenter(group);
		const feature = new FeatureClass!({ geometry: new PointClass!([mapX, MAP_SIZE - mapY]) });
		if (single) {
			feature.setId(single.id);
			feature.set('object', single);
		}
		else feature.set('group', group);
		feature.setProperties({ color: group[0]!.colorIndex, collected: group.every(p => p.collected) ? 1 : 0, number: groupNumber(group), total: copies(group) });
		(isNumbered(group) ? numberFeatures : features).push(feature);
	}
	source.clear(true);
	source.addFeatures(features);
	numbers.clear(true);
	numbers.addFeatures(numberFeatures);
	const labels = pointLabelLayer?.getSource();
	labels?.clear(true);
	labels?.addFeatures(features.filter(f => (f.get('object') as F76MapPoint | undefined)?.label).map(f => f.clone()));
};

// Any change to a WebGL source rebuilds all its buffers: thousands of C.A.M.P. and water areas took ~200 ms
const sameZones = (a: F76MapZone[], b: F76MapZone[]) => a.length === b.length
	&& a.every((z, i) => z.rings === b[i]!.rings && z.color === b[i]!.color && z.tooltip === b[i]!.tooltip && z.label === b[i]!.label);

const setAreas = (layer: WebGLVectorLayer | null, zones: F76MapZone[]) => {
	const source = layer?.getSource();
	if (!source) return;
	source.clear(true);
	source.addFeatures(zones.map((z, order) => {
		// Raw arrays: through the query data's reactive proxies every coordinate read cost about as much as all of OpenLayers' work
		const flat: number[] = [];
		const ends: number[] = [];
		for (const ring of toRaw(z.rings)) {
			const raw = toRaw(ring);
			for (let i = 0; i < raw.length; i += 2) flat.push(raw[i]!, MAP_SIZE - raw[i + 1]!);
			flat.push(raw[0]!, MAP_SIZE - raw[1]!);
			ends.push(flat.length);
		}
		return new FeatureClass!({ geometry: new PolygonClass!(flat, 'XY', ends), color: z.color, tooltip: z.tooltip, order });
	}));
};

const setZones = (zones: F76MapZone[]) => {
	setAreas(zoneLayer, zones);
	const labels = zoneLabelLayer?.getSource();
	if (!labels) return;
	labels.clear(true);
	labels.addFeatures(zones.filter(z => z.label).map(z => {
		const outer = z.rings[0]!;
		let x = 0, y = 0;
		for (let i = 0; i < outer.length; i += 2) {
			x += outer[i]!;
			y += outer[i + 1]!;
		}
		const n = outer.length / 2;
		return new FeatureClass!({ geometry: new PointClass!([x / n, MAP_SIZE - y / n]), label: z.label, color: z.color });
	}));
};

// Region names are plain HTML over the map, styled like the game's: the point is the label's top left corner
const setRegionLabels = (labels: F76MapMarker[]) => {
	if (!map || !OverlayClass) return;
	for (const overlay of regionOverlays) map.removeOverlay(overlay);
	regionOverlays = labels.map(label => {
		const element = document.createElement('div');
		element.className = 'map-region-label';
		element.textContent = label.nameRu;
		if (label.textColor) element.style.setProperty('--region-text', label.textColor);
		if (label.backgroundColor) element.style.setProperty('--region-band', label.backgroundColor);
		const overlay = new OverlayClass!({ element, position: toMapCoordinate(label), positioning: 'top-left', stopEvent: false });
		map!.addOverlay(overlay);
		return overlay;
	});
};

// As the layers' ['interpolate', ['linear'], ['resolution'], ...stops]
const interpolateStops = (stops: [number, number][], resolution: number) => {
	let [r0, s0] = stops[0]!;
	if (resolution <= r0) return s0;
	for (const [r1, s1] of stops) {
		if (resolution <= r1) return s0 + (s1 - s0) * (resolution - r0) / (r1 - r0);
		[r0, s0] = [r1, s1];
	}
	return s0;
};
const iconScale = (resolution: number) => interpolateStops(ICON_SCALE_STOPS, resolution);

const copies = (points: F76MapPoint[]) => points.reduce((sum, p) => sum + p.count, 0);
const isNumbered = (points: F76MapPoint[]) => points.length > 1 || points[0]!.count > 1;
// Pixel radius of a numbered circle: wider for each digit past two (a junk search on the whole map gives thousands).
// Sized by all copies, not the ones left: marking one collected must not move the circles around
const numberedRadius = (resolution: number, total: number) =>
	interpolateStops(POINT_RADIUS_STOPS, resolution) + GROUP_RADIUS_EXTRA + Math.max(0, String(total).length - 2) * 3.5;
// Copies still to collect; once all are collected, all of them (the circle fades then)
const groupNumber = (points: F76MapPoint[]) => copies(points.filter(p => !p.collected)) || copies(points);
const groupCenter = (points: F76MapPoint[]) => ({
	mapX: points.reduce((sum, p) => sum + p.mapX, 0) / points.length,
	mapY: points.reduce((sum, p) => sum + p.mapY, 0) / points.length,
});

// Points of one color whose circles overlap at this resolution are drawn as one numbered circle at their center.
// That circle is bigger and may then overlap a neighbour, so the merging repeats until no two circles overlap
const groupPoints = (objects: F76MapPoint[], resolution: number) => {
	const radius = interpolateStops(POINT_RADIUS_STOPS, resolution) * resolution;
	// Cells as wide as the biggest circle's diameter: two overlapping circles are always in neighbouring cells
	const cell = 2 * numberedRadius(resolution, copies(objects)) * resolution;
	const radiusOf = (points: F76MapPoint[]) => isNumbered(points) ? numberedRadius(resolution, copies(points)) * resolution : radius;
	const ungrouped = objects.filter(o => o.alone).map(o => [o]);
	let groups = objects.filter(o => !o.alone).map(o => ({ points: [o], center: { mapX: o.mapX, mapY: o.mapY }, radius: radiusOf([o]) }));
	for (let merged = true; merged;) {
		merged = false;
		const cells = new Map<number, typeof groups>();
		const kept: typeof groups = [];
		// Keys of color and cell in one number; the offsets keep cells off the map's edges positive
		const key = (color: number, cx: number, cy: number) => (color * 8192 + cx + 4096) * 8192 + cy + 4096;
		for (const g of groups) {
			const cx = Math.floor(g.center.mapX / cell);
			const cy = Math.floor(g.center.mapY / cell);
			const color = g.points[0]!.colorIndex;
			let into: (typeof groups)[number] | undefined;
			for (let dx = -1; dx <= 1 && !into; dx++)
				for (let dy = -1; dy <= 1 && !into; dy++)
					into = cells.get(key(color, cx + dx, cy + dy))?.find(k => {
						const x = k.center.mapX - g.center.mapX;
						const y = k.center.mapY - g.center.mapY;
						return x * x + y * y < (k.radius + g.radius) ** 2;
					});
			if (into) {
				into.points.push(...g.points);
				merged = true;
				continue;
			}
			const cellKey = key(color, cx, cy);
			const list = cells.get(cellKey);
			if (list) list.push(g);
			else cells.set(cellKey, [g]);
			kept.push(g);
		}
		for (const g of kept) {
			g.center = groupCenter(g.points);
			g.radius = radiusOf(g.points);
		}
		groups = kept;
	}
	return [...groups.map(g => g.points), ...ungrouped];
};

// Room kept around the popup: the map's edge, the page's panel on the left, the map buttons on the right
const POPUP_MARGIN = 16;
const POPUP_RIGHT_CLEAR = 64;
// From the point's center to the arrow's tip: a few pixels over the selected point's 9px circle
const POPUP_GAP = 16;

// The site's header sticks over the map once the page scrolls
const visibleTop = (area: DOMRect) => Math.max(area.top, document.querySelector('.navbar')?.getBoundingClientRect().bottom ?? 0);

const placePopup = () => {
	const at = props.popupAt;
	const box = popup.value?.firstElementChild?.getBoundingClientRect();
	const area = container.value?.getBoundingClientRect();
	if (!map || !popupOverlay || !at || !box || !area) return;
	const [, y] = map.getPixelFromCoordinate([at.mapX, MAP_SIZE - at.mapY]) as [number, number];
	popupBelow.value = area.top + y - POPUP_GAP - box.height < visibleTop(area) + POPUP_MARGIN;
	popupOverlay.setPositioning(popupBelow.value ? 'top-center' : 'bottom-center');
	popupOverlay.setOffset([0, popupBelow.value ? POPUP_GAP : -POPUP_GAP]);
};

// A pan waiting for the view's animation (the ?m= flight) to end; a drag or the wheel meanwhile cancels it
let panAfterMove = false;
let popupResize: ResizeObserver | null = null;

// Not the overlay's autoPan: it ignores the panel and the buttons over the map, and it would fight a flyTo
const panToPopup = () => {
	const view = map?.getView();
	if (!view || !props.popupAt) return;
	if (view.getAnimating()) {
		panAfterMove = true;
		return;
	}
	placePopup();
	const box = popup.value?.firstElementChild?.getBoundingClientRect();
	const area = container.value?.getBoundingClientRect();
	if (!box || !area) return;
	const left = area.left + props.coveredLeft + POPUP_MARGIN;
	const right = area.right - POPUP_RIGHT_CLEAR;
	const top = visibleTop(area) + POPUP_MARGIN;
	const bottom = area.bottom - POPUP_MARGIN;
	const dx = box.left < left ? box.left - left : box.right > right ? box.right - right : 0;
	const dy = box.top < top ? box.top - top : box.bottom > bottom ? box.bottom - bottom : 0;
	if (!dx && !dy) return;
	const resolution = view.getResolution()!;
	const [x, y] = view.getCenter()!;
	view.animate({ center: [x! + dx * resolution, y! - dy * resolution], duration: 200 });
};

const setPopup = () => {
	const at = props.popupAt;
	popupOverlay?.setPosition(at ? [at.mapX, MAP_SIZE - at.mapY] : undefined);
	selectedLayer?.changed();
	if (at) panToPopup();
};

const isPopupAt = (p: { mapX: number; mapY: number }) => props.popupAt?.mapX === p.mapX && props.popupAt.mapY === p.mapY;

// Zoom in just enough to split the circle; points that stay together even at the closest zoom are listed instead
const openGroup = (group: F76MapPoint[]) => {
	const view = map?.getView();
	const resolution = view?.getResolution();
	if (!view || !resolution) return;
	const center = groupCenter(group);
	const split = styleResolutions(props.mapStyle).find(r => r < resolution * 0.99 && groupPoints(group, r).length > 1);
	if (!split) {
		emit('selectGroup', group.map(p => p.id), center);
		return;
	}
	// Like a click on the empty map: whatever was open closes
	emit('select', null);
	view.animate({ center: [center.mapX, MAP_SIZE - center.mapY], resolution: split, duration: 400 });
};

const updateSelected = () => {
	const source = selectedLayer?.getSource();
	if (!source) return;
	source.clear(true);
	const ids = [props.highlightId, props.selectedId].filter((id, i, a) => id && a.indexOf(id) === i);
	for (const id of ids) {
		const marker = props.markers.find(m => m.formId === id);
		const object = marker ? undefined : props.objects.find(o => o.id === id);
		// A point under a numbered circle: the pin goes over the circle, which stays visible with its number
		const numbered = object && numberLayer?.getSource()?.getFeatures().find(f =>
			(f.get('object') as F76MapPoint | undefined)?.id === id || (f.get('group') as F76MapPoint[] | undefined)?.some(p => p.id === id));
		const feature = marker
			? buildFeatures([marker], false)[0]!
			: numbered ? new FeatureClass!({
				geometry: numbered.getGeometry()!.clone(),
				numberedTotal: numbered.get('total'),
				numberedAt: groupCenter(numbered.get('group') ?? [numbered.get('object')]),
			})
			: object ? new FeatureClass!({ geometry: new PointClass!([object.mapX, MAP_SIZE - object.mapY]), object }) : null;
		if (!feature) continue;
		feature.set('highlight', id !== props.selectedId);
		source.addFeature(feature);
	}
	labelLayer?.changed();
	pointLabelLayer?.changed();
};

onMounted(async () => {
	const [ol, atlasData] = await Promise.all([
		import('@/olMap'),
		// Without the atlas the map still works, just without marker icons.
		// The image is loaded first: OpenLayers draws icons whose texture is not loaded yet as black squares
		// and does not redraw when it arrives.
		Promise.all([
			fetch(`${ASSETS}/icons.json`).then(r => r.ok ? r.json() as Promise<IconAtlas> : null),
			loadImage(`${ASSETS}/icons.webp`),
		]).then(([data]) => data).catch(() => null),
	]);
	if (disposed || !container.value) return;
	const {
		Map, View, TileLayer, ImageTile, TileGrid, Projection, VectorLayer: VectorLayerClass, WebGLVectorLayer: WebGLVectorLayerClass,
		VectorSource, Feature: FeatureImport, Point, Polygon, Style, Icon, Text, Fill, Stroke, CircleStyle, Overlay,
		MouseWheelZoom, ViewHint, DEVICE_PIXEL_RATIO,
	} = ol;
	OverlayClass = Overlay;

	atlas = atlasData;
	FeatureClass = FeatureImport;
	PointClass = Point;
	PolygonClass = Polygon;

	const projection = new Projection({ code: 'f76-appalachia', units: 'pixels', extent: EXTENT });

	// One layer per style: a switch shows the new one under the old and drops the old once it has rendered.
	// preload keeps the lower levels drawn, so a tile not decoded yet shows blurry instead of a hole.
	tiles = createTileLoader();
	for (const style of MAP_STYLES) {
		// Each style its own levels: paper has none past 3, and asking would only fetch 404s
		const tileGrid = new TileGrid({
			extent: EXTENT, origin: [0, MAP_SIZE], resolutions: TILE_RESOLUTIONS.slice(0, STYLE_MAX_LEVEL[style] + 1), tileSize: TILE_SIZE,
		});
		tileGrids.set(style, tileGrid);
		const loader = style === 'satellite'
			? async (z: number, x: number, y: number) => {
				if (!await checkSatellite()) throw new Error('Satellite map unavailable');
				return tiles!.load(tileUrl(style, z, x, y));
			}
			: (z: number, x: number, y: number) => tiles!.load(tileUrl(style, z, x, y));
		tileLayers.set(style, new TileLayer({
			cacheSize: TILE_CACHE_SIZE,
			source: new ImageTile({ loader, projection, tileGrid, wrapX: false, transition: 0 }),
			preload: Infinity,
			visible: style === props.mapStyle,
		}));
	}

	// Markers are drawn by WebGL from one icon atlas: thousands of points cost about as much as a few hundred.
	if (!atlas) console.error('Map icon atlas failed to load');
	else markerLayer = new WebGLVectorLayerClass({
		source: new VectorSource(),
		style: {
			'icon-src': `${ASSETS}/icons.webp`,
			'icon-offset': ['array', ['get', 'ax'], ['get', 'ay']],
			'icon-size': ['array', ['get', 'aw'], ['get', 'ah']],
			'icon-scale': ['/', ['interpolate', ['linear'], ['resolution'], ...ICON_SCALE_STOPS.flat()], atlas.scale],
		},
		zIndex: 2,
	});

	// Layer points, also WebGL: a layer can hold thousands of them
	objectLayer = new WebGLVectorLayerClass({
		source: new VectorSource(),
		style: {
			'circle-radius': ['interpolate', ['linear'], ['resolution'], ...POINT_RADIUS_STOPS.flat()],
			'circle-fill-color': ['match', ['get', 'color'], ...POINT_COLORS.flatMap((color, i) => [i, color]), '#ffffff'],
			'circle-stroke-color': 'rgba(10, 18, 24, 0.9)',
			'circle-stroke-width': 1.5,
			'circle-opacity': ['match', ['get', 'collected'], 1, 0.3, 1],
		},
		zIndex: 3,
	});
	// Circle and number are one picture: drawn apart (WebGL circle, canvas text) the number sat up to a pixel off center
	const numberStyles = new globalThis.Map<string, InstanceType<typeof Style>>();
	numberLayer = new VectorLayerClass({
		source: new VectorSource(),
		style: (feature, resolution) => {
			const number = feature.get('number') as number;
			const color = feature.get('color') as number;
			const collected = feature.get('collected') === 1;
			// Half-pixel steps: a wheel zoom ends at any resolution, and each radius is a picture in the cache
			const radius = Math.round(numberedRadius(resolution, feature.get('total') as number) * 2) / 2;
			const bigFont = interpolateStops(POINT_RADIUS_STOPS, resolution) + GROUP_RADIUS_EXTRA >= 11;
			const ratio = DEVICE_PIXEL_RATIO;
			const key = `${number}|${color}|${collected}|${radius}|${bigFont}`;
			let style = numberStyles.get(key);
			if (!style) {
				const stroke = 1.5;
				const canvas = document.createElement('canvas');
				// Whole device pixels, and the circle at the canvas' exact middle, where the icon is anchored
				canvas.width = canvas.height = Math.ceil((radius + stroke) * 2 * ratio);
				const middle = canvas.width / 2 / ratio;
				// OpenLayers reads a pixel of every icon back: from a canvas on the GPU that took milliseconds per circle
				const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
				ctx.scale(ratio, ratio);
				// Faded like a collected point on the WebGL layer
				ctx.globalAlpha = collected ? 0.3 : 1;
				ctx.beginPath();
				ctx.arc(middle, middle, radius, 0, 2 * Math.PI);
				ctx.fillStyle = POINT_COLORS[color] ?? '#ffffff';
				ctx.fill();
				ctx.lineWidth = stroke;
				ctx.strokeStyle = 'rgba(10, 18, 24, 0.9)';
				ctx.stroke();
				ctx.globalAlpha = collected ? 0.45 : 1;
				ctx.font = `700 ${bigFont ? 12 : 10}px system-ui, -apple-system, "Segoe UI", sans-serif`;
				ctx.textAlign = 'center';
				ctx.fillStyle = '#0a1218';
				// Centered by the digits' own ink: a 'middle' baseline centers the font's em box, and digits sit low in it
				const ink = ctx.measureText(String(number));
				ctx.fillText(String(number), middle, middle + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
				style = new Style({ image: new Icon({ img: canvas, scale: 1 / ratio }) });
				numberStyles.set(key, style);
			}
			return style;
		},
		zIndex: 3,
	});

	// Areas (regions, water, C.A.M.P. zones) lie under the markers, in the order given
	const zoneStyle = {
		'fill-color': ['match', ['get', 'color'], ...ZONE_COLORS.flatMap(([fill], i) => [i, fill]), 'rgba(0, 0, 0, 0)'],
		'stroke-color': ['match', ['get', 'color'], ...ZONE_COLORS.flatMap(([, stroke], i) => [i, stroke]), 'rgba(0, 0, 0, 0)'],
		'stroke-width': 1.25,
	};
	zoneLayer = new WebGLVectorLayerClass({ source: new VectorSource(), style: zoneStyle, zIndex: 1 });
	overlayZoneLayer = new WebGLVectorLayerClass({ source: new VectorSource(), style: zoneStyle, zIndex: 1 });

	// The selected marker is drawn again on top, bigger and with a ring; a selected point gets just the ring.
	// A highlighted one (hovered in the list) gets a lighter ring.
	// A pin above the point (its tip just over the icon) leaves the icon itself readable
	const selectedStyle: StyleLike = (feature, resolution) => {
		const marker = feature.get('marker') as F76MapMarker | undefined;
		const object = feature.get('object') as F76MapPoint | undefined;
		const highlight = feature.get('highlight') === true;
		const numberedTotal = feature.get('numberedTotal') as number | undefined;
		const scale = iconScale(resolution) * 1.3;
		if (numberedTotal !== undefined) {
			// A popup at the circle already points at it, whichever of its rows is hovered
			if (isPopupAt(feature.get('numberedAt'))) return [];
			return new Style({
				image: new Icon({ src: PIN_SVG, anchor: [0.5, 1], displacement: [0, numberedRadius(resolution, numberedTotal) - 2], opacity: highlight ? 0.55 : 1 }),
			});
		}
		const point = marker
			? new Style({ image: new Icon({ src: iconUrl(marker.icon), scale }) })
			: new Style({
				image: new CircleStyle({
					radius: 9,
					// Faded like on the point layer below, or a point marked collected would look untouched until deselected
					fill: new Fill({ color: POINT_COLORS[object!.colorIndex] + (object!.collected ? '4d' : '') }),
					stroke: new Stroke({ color: `rgba(10, 18, 24, ${object!.collected ? 0.27 : 0.9})`, width: 2 }),
				}),
			});
		const halfHeight = marker ? 12 * scale : 9;
		const pin = new Style({
			image: new Icon({ src: PIN_SVG, anchor: [0.5, 1], displacement: [0, halfHeight - 2], opacity: highlight ? 0.55 : 1 }),
			zIndex: 1,
		});
		// The popup's arrow points at the selected point itself
		return props.popupAt && !highlight ? [point] : [point, pin];
	};

	const labelStyles = new globalThis.Map<string, InstanceType<typeof Style>>();
	const labelStyle: StyleLike = (feature) => {
		const marker = feature.get('marker') as F76MapMarker;
		const selected = marker.formId === props.selectedId;
		const key = `${marker.formId}|${selected}|${marker.nameRu}`;
		let style = labelStyles.get(key);
		if (!style) {
			style = new Style({
				text: new Text({
					text: marker.nameRu,
					font: `${selected ? 700 : 600} 12px system-ui, -apple-system, "Segoe UI", sans-serif`,
					offsetY: 22,
					fill: new Fill({ color: selected ? '#ffffff' : '#f1ead2' }),
					stroke: new Stroke({ color: 'rgba(0, 0, 0, 0.85)', width: 3 }),
				}),
				zIndex: selected ? 10 : 0,
			});
			labelStyles.set(key, style);
		}
		return style;
	};

	const pointLabelStyle: StyleLike = (feature, resolution) => {
		const object = feature.get('object') as F76MapPoint;
		return new Style({
			text: new Text({
				text: object.label,
				font: '700 12px system-ui, -apple-system, "Segoe UI", sans-serif',
				offsetY: interpolateStops(POINT_RADIUS_STOPS, resolution) + 10,
				fill: new Fill({ color: POINT_COLORS[object.colorIndex] + (object.collected ? '80' : '') }),
				stroke: new Stroke({ color: `rgba(0, 0, 0, ${object.collected ? 0.45 : 0.9})`, width: 3 }),
			}),
			// Of two colliding names the higher one stays
			zIndex: object.id === props.selectedId ? 2 : object.collected ? 0 : 1,
		});
	};

	// Above the labels: the pin must not hide under a neighbour's name
	selectedLayer = new VectorLayerClass({ source: new VectorSource(), style: selectedStyle, zIndex: 7 });
	labelLayer = new VectorLayerClass({ source: new VectorSource(), style: labelStyle, declutter: true, maxResolution: LABEL_MAX_RESOLUTION, zIndex: 5 });
	// Over the location names, so in a crowd it is the location that loses its name
	pointLabelLayer = new VectorLayerClass({ source: new VectorSource(), style: pointLabelStyle, declutter: true, zIndex: 6 });
	// Above the markers: an area's number is what the area is about
	zoneLabelLayer = new VectorLayerClass({
		source: new VectorSource(),
		style: feature => new Style({
			text: new Text({
				text: feature.get('label') as string,
				font: '700 14px system-ui, -apple-system, "Segoe UI", sans-serif',
				fill: new Fill({ color: ZONE_COLORS[feature.get('color') as number]![1] }),
				stroke: new Stroke({ color: 'rgba(0, 0, 0, 0.9)', width: 4 }),
			}),
		}),
		zIndex: 4,
	});

	const olMap = new Map({
		target: container.value,
		// Zoom buttons are the page's own (see zoomBy/resetView)
		controls: [],
		layers: [...tileLayers.values(), zoneLayer, overlayZoneLayer, ...(markerLayer ? [markerLayer] : []), objectLayer, numberLayer, zoneLabelLayer, selectedLayer, labelLayer, pointLabelLayer],
		view: new View({
			projection,
			center: [MAP_SIZE / 2, MAP_SIZE / 2],
			resolutions: VIEW_RESOLUTIONS,
			maxZoom: styleResolutions(props.mapStyle).length - 1,
			extent: EXTENT,
			constrainOnlyCenter: true,
			showFullExtent: true,
			enableRotation: false,
			padding: [0, 0, 0, props.coveredLeft],
		}),
	});
	map = olMap;
	updateMinZoom();
	olMap.on('change:size', updateMinZoom);

	for (const [style, layer] of tileLayers)
		layer.getSource()!.on('tileloaderror', () => { failedStyles.add(style); });
	window.addEventListener('online', reloadFailedTiles);
	window.addEventListener('online', retrySatellite);

	const interactions = olMap.getInteractions();
	// The stock wheel zoom restarts its easing on every notch, which reads as jerks; this one eases toward a
	// target that the notches move, so a spin of the wheel is one continuous motion.
	interactions.remove(interactions.getArray().find(interaction => interaction instanceof MouseWheelZoom)!);
	const view = olMap.getView();
	let wheelTarget: number | null = null;
	let wheelAnchor: number[] | undefined;
	let wheelTime = 0;
	const wheelStep = (time: number) => {
		if (wheelTarget === null || map !== olMap) return;
		const zoom = view.getZoom()!;
		const rest = wheelTarget - zoom;
		if (Math.abs(rest) < 0.002) {
			view.adjustZoom(rest, wheelAnchor);
			wheelTarget = null;
			view.setHint(ViewHint.INTERACTING, -1);
			return;
		}
		view.adjustZoom(rest * (1 - Math.exp((wheelTime - time) / WHEEL_EASE_MS)), wheelAnchor);
		wheelTime = time;
		requestAnimationFrame(wheelStep);
	};
	container.value.addEventListener('wheel', event => {
		event.preventDefault();
		view.cancelAnimations();
		const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : 1);
		// ctrlKey: a trackpad pinch, whose deltas are small
		const delta = -pixels / (event.ctrlKey ? WHEEL_PIXELS_PER_ZOOM / 4 : WHEEL_PIXELS_PER_ZOOM);
		const running = wheelTarget !== null;
		wheelTarget = Math.min(view.getMaxZoom(), Math.max(view.getMinZoom(), (wheelTarget ?? view.getZoom()!) + delta));
		wheelAnchor = olMap.getEventCoordinate(event);
		if (running) return;
		view.setHint(ViewHint.INTERACTING, 1);
		wheelTime = performance.now();
		requestAnimationFrame(wheelStep);
	}, { passive: false });
	olMap.getView().fit(EXTENT, { padding: [16, 16, 16, 16] });

	setLayerMarkers(markerLayer, props.markers);
	setLayerMarkers(labelLayer, props.markers);
	setRegionLabels(props.regionLabels);
	const updateRegions = () => {
		const resolution = olMap.getView().getResolution()!;
		showRegions.value = resolution >= REGION_MIN_RESOLUTION;
		regionScale.value = Math.min(1, Math.max(REGION_MIN_SCALE, REGION_FULL_SIZE_RESOLUTION / resolution));
		regionOpacity.value = interpolateStops(REGION_OPACITY_STOPS, resolution);
	};
	updateRegions();
	olMap.getView().on('change:resolution', updateRegions);
	setLayerObjects(props.objects);
	setZones(props.zones);
	setAreas(overlayZoneLayer, props.overlayZones);
	// OpenLayers creates its own atlas image on the layer's first render and does not redraw when it loads: icons first
	// shown later (after a hard reload, fetched again) stayed black squares. So the layer renders once at start, unseen.
	if (markerLayer && !props.showIcons) {
		markerLayer.setOpacity(0);
		markerLayer.once('postrender', () => {
			markerLayer!.setOpacity(1);
			markerLayer!.setVisible(props.showIcons);
		});
	}
	labelLayer.setVisible(props.showLabels);
	updateSelected();

	// Points lie on top of markers, so they win a hit
	const hitOptions = { layerFilter: (layer: unknown) => layer === markerLayer || layer === objectLayer || layer === numberLayer };

	olMap.on('pointermove', event => {
		// The map still gets moves over the popup and would name the points hidden under it
		if (event.dragging || popup.value?.contains(event.originalEvent.target as Node)) {
			tooltip.value = null;
			container.value!.style.cursor = '';
			return;
		}
		const feature = olMap.forEachFeatureAtPixel(event.pixel, f => f, hitOptions);
		container.value!.style.cursor = feature ? 'pointer' : '';
		const marker = feature?.get('marker') as F76MapMarker | undefined;
		const object = feature?.get('object') as F76MapPoint | undefined;
		const group = feature?.get('group') as F76MapPoint[] | undefined;
		const [x, y] = event.pixel as [number, number];
		// The name where the label layer is off or zoomed out past; a label hidden by declutter still gets no tooltip
		const labelShown = props.showLabels && olMap.getView().getResolution()! <= LABEL_MAX_RESOLUTION;
		if (marker) tooltip.value = labelShown ? null : { text: marker.nameRu, x, y };
		// The open popup already names its point, and the tooltip would cover it
		else if (object && props.popupAt && object.id === props.selectedId) tooltip.value = null;
		else if (object) tooltip.value = { text: object.placeNameRu ? `${pointName(object)} — ${object.placeNameRu}` : pointName(object), x, y };
		else if (group && !isPopupAt(groupCenter(group))) tooltip.value = { text: props.groupTitle(group), x, y };
		else if (props.zones.length || props.overlayZones.length) {
			// The topmost area with something to say. Not forEachFeatureAtPixel: WebGL hit detection gives only the
			// topmost area, and one without a tooltip (allowed C.A.M.P. zone, location outline) would hide the rest
			const topmost = (layer: WebGLVectorLayer) => {
				let text: string | undefined;
				let top = -1;
				for (const f of layer.getSource()!.getFeaturesAtCoordinate(event.coordinate)) {
					const order = f.get('order') as number;
					if (f.get('tooltip') && order > top) [top, text] = [order, f.get('tooltip') as string];
				}
				return text;
			};
			const text = topmost(overlayZoneLayer!) ?? topmost(zoneLayer!);
			tooltip.value = text ? { text, x, y } : null;
		}
		else tooltip.value = null;
	});

	container.value.addEventListener('pointerleave', () => { tooltip.value = null; });
	// iOS Safari zooms the page on a pinch whatever touch-action says
	container.value.addEventListener('gesturestart', event => event.preventDefault());

	popupOverlay = new Overlay({
		element: popup.value,
		positioning: 'bottom-center',
		offset: [0, -POPUP_GAP],
	});
	olMap.addOverlay(popupOverlay);
	popupReady.value = true;

	olMap.on('moveend', () => {
		if (view.getResolution() !== groupedResolution) {
			setLayerObjects(props.objects);
			updateSelected();
		}
		if (panAfterMove) {
			panAfterMove = false;
			panToPopup();
		}
		else if (props.popupAt) placePopup();
	});
	olMap.on('pointerdrag', () => { panAfterMove = false; });
	container.value.addEventListener('wheel', () => { panAfterMove = false; }, { passive: true });
	// The content changes under the same point (the first mark's notice): the popup grows past the edge
	popupResize = new ResizeObserver(() => {
		if (props.popupAt && popup.value?.firstElementChild) panToPopup();
	});
	popupResize.observe(popup.value!);

	olMap.on('click', event => {
		const feature = olMap.forEachFeatureAtPixel(event.pixel, f => f, hitOptions);
		// Else the hover tooltip stays over the popup the click opens until the pointer moves
		tooltip.value = null;
		const group = feature?.get('group') as F76MapPoint[] | undefined;
		if (group) openGroup(group);
		else emit('select', (feature?.getId() as string | undefined) ?? null);
	});

	// After the first frame: every tile of the current style. The other style is fetched only when the page
	// expects a switch (see prefetchStyle in defineExpose): ~2–4 MB per style, too much to take on every visit.
	olMap.once('rendercomplete', () => {
		void prefetchStyle(props.mapStyle);
		// Checked once the map shows, so the menu can offer it; the style itself loads only when picked
		if (props.mapStyle !== 'satellite') void checkSatellite();
	});
	// The deep levels are fetched only as they come on screen: when the map stops, the ring of tiles around it
	// comes in quietly, so a short pan finds them ready
	olMap.on('moveend', () => {
		const view = olMap.getView();
		const size = olMap.getSize();
		if (!size) return;
		const resolution = view.getResolution()!;
		// Half a screen on each side
		const [w, h] = [size[0]! * resolution, size[1]! * resolution];
		const center = view.getCenter()!;
		prefetchArea(props.mapStyle, [center[0]! - w, center[1]! - h, center[0]! + w, center[1]! + h], resolution, 'low', 'around');
	});

	emit('ready');
	// After 'ready': the page flies to a point from the URL then, and the popup waits for the flight to end before panning
	await nextTick();
	if (!disposed) setPopup();
});

onBeforeUnmount(() => {
	disposed = true;
	popupResize?.disconnect();
	map?.setTarget(undefined);
	// Map.dispose leaves its layers alone: each WebGL layer holds a context and GPU buffers until disposed
	for (const layer of map?.getAllLayers() ?? []) layer.dispose();
	map?.dispose();
	map = null;
	window.removeEventListener('online', reloadFailedTiles);
	window.removeEventListener('online', retrySatellite);
	tiles?.dispose();
	tiles = null;
});

const showStyle = (style: F76MapStyle) => {
	const next = tileLayers.get(style);
	if (!map || !next) return;
	map.getView().setMaxZoom(styleResolutions(style).length - 1);
	void prefetchStyle(style);
	next.setZIndex(-1);
	next.setVisible(true);
	map.once('rendercomplete', () => {
		// Another switch may have happened meanwhile
		if (props.mapStyle !== style) return;
		// Every other layer still shown: a quick second switch leaves more than one under the new style
		for (const [other, layer] of tileLayers)
			if (other !== style && layer.getVisible()) {
				layer.setVisible(false);
				dropDecodedTiles(other);
			}
		next.setZIndex(0);
	});
};

watch(() => props.mapStyle, style => {
	const view = map?.getView();
	if (!view) return;
	// Closer than the new style goes (paper past its texture): back out first, on the old style, then switch
	const limit = STYLE_MIN_RESOLUTION[style];
	if (view.getResolution()! < limit * 0.999)
		view.animate({ resolution: limit, duration: 300 }, () => {
			if (props.mapStyle === style) showStyle(style);
		});
	else showStyle(style);
});

watch(() => props.markers, markers => {
	setLayerMarkers(markerLayer, markers);
	setLayerMarkers(labelLayer, markers);
	updateSelected();
});

watch(() => props.objects, objects => {
	setLayerObjects(objects);
	updateSelected();
});

watch(() => props.zones, (zones, previous) => {
	if (!sameZones(zones, previous)) setZones(zones);
});
watch(() => props.overlayZones, (zones, previous) => {
	if (!sameZones(zones, previous)) setAreas(overlayZoneLayer, zones);
});

watch(() => props.regionLabels, setRegionLabels);

watch(() => [props.selectedId, props.highlightId], updateSelected);
// By value: marking the point collected rebuilds it, and a new position would pan the map again.
// After the render: the pan measures the popup's new content
watch(() => props.popupAt && `${props.popupAt.mapX},${props.popupAt.mapY}`, setPopup, { flush: 'post' });

watch(() => props.coveredLeft, covered => {
	if (map) map.getView().padding = [0, 0, 0, covered];
	updateMinZoom();
	panToPopup();
});

watch(() => props.showIcons, show => markerLayer?.setVisible(show));
watch(() => props.showLabels, show => labelLayer?.setVisible(show));

const flyTo = (point: { mapX: number; mapY: number }) => {
	const view = map?.getView();
	const size = map?.getSize();
	if (!view || !size) return;
	const center = [point.mapX, MAP_SIZE - point.mapY];
	const resolution = Math.min(view.getResolution() ?? 1, 1);
	// The landing's tiles first, while the flight goes: it ends on a sharp map more often than on blur
	const [w, h] = [size[0]! * resolution / 2, size[1]! * resolution / 2];
	prefetchArea(props.mapStyle, [center[0]! - w, center[1]! - h, center[0]! + w, center[1]! + h], resolution, 'high', 'landing');
	view.animate({ center, resolution, duration: 600 });
};

// Tiles of the style covering the area at the level the resolution draws
// The queue named by `queue` replaces the previous one: the view has moved on, its tiles are no longer wanted
const prefetchArea = (style: F76MapStyle, extent: number[], resolution: number, priority: RequestPriority, queue: string) => {
	const grid = tileGrids.get(style);
	if (!tiles || !grid || (style === 'satellite' && !satelliteVersion)) return;
	const z = grid.getZForResolution(resolution);
	const urls: string[] = [];
	const clipped = [Math.max(extent[0]!, 0), Math.max(extent[1]!, 0), Math.min(extent[2]!, MAP_SIZE), Math.min(extent[3]!, MAP_SIZE)];
	if (clipped[0]! >= clipped[2]! || clipped[1]! >= clipped[3]!) return;
	grid.forEachTileCoord(clipped, z, ([tz, x, y]) => { urls.push(tileUrl(style, tz!, x!, y!)); });
	tiles.prefetch(urls, priority, queue);
};

const zoomBy = (delta: number) => {
	const view = map?.getView();
	if (!view) return;
	view.animate({ zoom: (view.getZoom() ?? 0) + delta, duration: 200 });
};

const resetView = () => map?.getView().fit(EXTENT, { padding: [16, 16, 16, 16], duration: 400 });

defineExpose({ flyTo, zoomBy, resetView, prefetchStyle });
</script>

<template>
	<div class="map-canvas" :class="{ 'hide-regions': !showRegions || !showRegionLabels }" :style="{ '--region-scale': regionScale, '--region-opacity': showLabels ? regionOpacity : 1 }">
		<div ref="container" class="map-target"></div>
		<div ref="popup" @pointerenter="tooltip = null"><slot v-if="popupReady" name="popup" :below="popupBelow" /></div>
		<div v-if="tooltip" class="map-tooltip" :style="{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }">{{ tooltip.text }}</div>
	</div>
</template>

<style scoped lang="scss">
.map-canvas {
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden;
	background: #1b1a17;
}

.map-target {
	position: absolute;
	inset: 0;

	// OpenLayers leaves the browser's own gestures on (pan-x pan-y), and a pinch then zooms the page along with the map
	:deep(.ol-viewport) {
		touch-action: none !important;
	}
}

// Like the game's region name: Roboto Condensed Bold (the Russian game's Futura) on a band fading out to the sides,
// in the region's own colors (the game lays the band at ~80% over the map)
:deep(.map-region-label) {
	--region-band-fill: color-mix(in srgb, var(--region-band, #1b1d24) 80%, transparent);
	min-width: 174px;
	padding: 0.15rem 2rem;
	background: linear-gradient(90deg, transparent, var(--region-band-fill) 30%, var(--region-band-fill) 70%, transparent);
	color: var(--region-text, #a39a8f);
	font-family: "Roboto Condensed", "Arial Narrow", sans-serif;
	font-size: 20px;
	font-weight: 700;
	text-align: center;
	text-transform: uppercase;
	text-shadow: 1.5px 0.5px 0 rgba(0, 0, 0, 0.35);
	white-space: nowrap;
	pointer-events: none;
	user-select: none;
	// The point is the top left corner, so scale from there
	opacity: var(--region-opacity, 1);
	transform: scale(var(--region-scale, 1));
	transform-origin: 0 0;
}

.hide-regions :deep(.map-region-label) {
	display: none;
}

.map-tooltip {
	position: absolute;
	transform: translate(-50%, calc(-100% - 18px));
	// The site's .tooltip-dark
	padding: 5px 10px;
	border-radius: var(--bs-border-radius);
	background: rgba(0, 0, 0, 0.7);
	color: #fff;
	font-size: 0.8125rem;
	white-space: nowrap;
	pointer-events: none;
	z-index: 5;
}

</style>
