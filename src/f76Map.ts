export type F76MapStyle = 'paper' | 'military' | 'satellite';

// A point drawn over the map: a layer's point or a found item's. colorIndex picks its color from POINT_COLORS.
export interface F76MapPoint {
	// Feature id; also the ?m= value
	id: string;
	// Vendor or item name, or the layer's name
	name: string;
	// Where the point comes from when that differs from its name: the layer of a vendor, the resource of an item
	group: string | null;
	placeNameRu: string | null;
	// Inside an interior: the point is the entrance, count is the copies inside
	inside: boolean;
	count: number;
	regionFormId: string | null;
	mapX: number;
	mapY: number;
	isPts: boolean;
	formId: string | null;
	colorIndex: number;
	// Only in layers whose points the player can mark collected (see REPEATABLE_LAYERS)
	layerId: string | null;
	collected: boolean;
	// Creatures: the chance this species appears at the spawn point; items that appear only by chance: theirs. 0–1
	chance?: number;
	// Found items: what their card shows besides
	nameEn?: string;
	category?: string;
	itemFormIds?: string[];
	// Never merged with others into a numbered circle (the typed coordinates: it may share a found item's color)
	alone?: boolean;
	// Drawn under the point at any zoom (a numbered circle has none): the player looks for this very point
	label?: string;
}

// An area drawn over the map; color indexes ZONE_COLORS
export interface F76MapZone {
	// Outer ring and holes, map pixels: x0, y0, x1, y1, …
	rings: number[][];
	color: number;
	tooltip: string | null;
	// Text at the area's center (nuke strikes: plants inside)
	label?: string;
}

// Point colors. No blues or cyans: location icons are blue. The first nine belong to the layers,
// the rest go to found items and resources in turn.
// Found fish in turn: nuclear green first
export const FISH_COLORS = ['#39ff14', '#ff3df5', '#ffe600', '#ff7a00', '#ffffff'];
// Acid colors: white, brown, grey and dark red got lost among the map's icons and terrain
const FIND_COLORS = ['#ccff00', '#ff2bd6', '#00f0ff', '#7c4dff', '#39ff14', '#ffffff'];
export const POINT_COLORS = [
	'#ff4545', '#c38cff', '#9be15d', '#f7d154', '#ff9a3c', '#ff5fa2', '#3fe0b0', '#ff85ec', '#00c853',
	...FIND_COLORS,
	// Entrances of the interiors where a found fish bites
	...FISH_COLORS,
];
export const LAYER_COLOR_COUNT = 9;
export const FIND_COLOR_COUNT = FIND_COLORS.length;

// A layer keeps its color however the layer list is sorted or grows
const LAYER_COLOR_INDEX: Record<string, number> = {
	'pint-sized-slasher-masks': 0,
	'brains-in-jars': 1,
	'magazines': 2,
	'bobbleheads': 3,
	'animal-taming': 4,
	'vendors': 5,
	'abraxodyne-intel': 6,
	'treasure-maps': 7,
	'lucky-strike-dig-sites': 8,
};

// Names of the collectable objects: one copy in its popup and card, several (the layer list, an interior with
// copies) in the plural. The game names only some of them, and in one number or the other.
export const COLLECTABLE_NAMES: Record<string, { one: string; many: string }> = {
	'bobbleheads': { one: 'Пупс', many: 'Пупсы' },
	'magazines': { one: 'Журнал', many: 'Журналы' },
	'pint-sized-slasher-masks': { one: 'Маска Крохотного Убивца', many: 'Маски Крохотного Убивца' },
	'abraxodyne-intel': { one: 'Кейс «Абраксодин»', many: 'Кейсы «Абраксодин»' },
	'brains-in-jars': { one: 'Мозг в банке', many: 'Мозги в банках' },
	'treasure-maps': { one: 'Сокровище по карте', many: 'Сокровища по картам' },
	'lucky-strike-dig-sites': { one: 'Насыпь «С места в карьер»', many: 'Насыпи «С места в карьер»' },
};

// Dug up again and again, with the next copy of the map or run of the quest: nothing to mark collected.
// Their points work like found items
export const REPEATABLE_LAYERS = new Set(['treasure-maps', 'lucky-strike-dig-sites']);

// Treasure map names hold the region in the genitive («Карта сокровищ Леса #07»), odd on its own in a label: «Лес #07».
// Not the point's own region: two of the maps lead into a neighbouring one
const TREASURE_MAP_REGIONS: Record<string, string> = {
	'Леса': 'Лес',
	'Ядовитой долины': 'Ядовитая долина',
	'Шлаковой бездны': 'Шлаковая бездна',
	'Дикого рубежа': 'Дикий рубеж',
	'Топи': 'Топь',
	'Клюквенного болота': 'Клюквенное болото',
};
export const treasureLabel = (mapName: string) => {
	const [, region, number] = mapName.match(/^Карта сокровищ (.+) (#\d+)$/) ?? [];
	return region && TREASURE_MAP_REGIONS[region] ? `${TREASURE_MAP_REGIONS[region]} ${number}` : mapName;
};

// Layers without a fixed color take the layer colors in list order
export const layerColorIndex = (layerId: string, position: number) =>
	LAYER_COLOR_INDEX[layerId] ?? position % LAYER_COLOR_COUNT;

export const itemColorIndex = (position: number) => LAYER_COLOR_COUNT + position % FIND_COLOR_COUNT;
// position: among the found fish only
export const fishPointColor = (position: number) => LAYER_COLOR_COUNT + FIND_COLOR_COUNT + position % FISH_COLORS.length;

// Area colors: [fill, outline]
export const ZONE_COLORS: [string, string][] = [
	// C.A.M.P. zones; the allowed area has no outline (the legend uses ZONE_ALLOWED_LEGEND)
	['rgba(70, 200, 90, 0.2)', 'rgba(0, 0, 0, 0)'],
	['rgba(229, 72, 77, 0.35)', 'rgba(229, 72, 77, 0.85)'],
	// Fishing waters: water is the one blue thing allowed
	['rgba(40, 170, 255, 0.55)', 'rgba(120, 210, 255, 0.95)'],
	// Nuke protected zones: the map darkened, like the hatching on the game's targeting map
	['rgba(10, 10, 15, 0.5)', 'rgba(255, 255, 255, 0.85)'],
	// Nuke strikes, one per raw flux: a faint fill, so the circles stay readable where they overlap
	['rgba(255, 69, 69, 0.1)', 'rgba(255, 82, 82, 0.95)'],
	['rgba(64, 120, 255, 0.1)', 'rgba(96, 150, 255, 0.95)'],
	['rgba(255, 214, 0, 0.1)', 'rgba(255, 224, 51, 0.95)'],
	['rgba(255, 130, 20, 0.1)', 'rgba(255, 150, 50, 0.95)'],
	['rgba(176, 64, 255, 0.1)', 'rgba(196, 110, 255, 0.95)'],
	// Regions, in the order of the region list
	['rgba(76, 175, 80, 0.22)', 'rgba(76, 175, 80, 0.9)'],
	['rgba(255, 193, 7, 0.22)', 'rgba(255, 193, 7, 0.9)'],
	['rgba(156, 39, 176, 0.22)', 'rgba(186, 104, 200, 0.9)'],
	['rgba(244, 67, 54, 0.2)', 'rgba(244, 67, 54, 0.9)'],
	['rgba(255, 152, 0, 0.22)', 'rgba(255, 152, 0, 0.9)'],
	['rgba(0, 150, 136, 0.22)', 'rgba(77, 182, 172, 0.9)'],
	['rgba(158, 158, 158, 0.25)', 'rgba(224, 224, 224, 0.9)'],
	['rgba(121, 85, 72, 0.3)', 'rgba(161, 136, 127, 0.95)'],
	// Found fish: nearly opaque, the water strips are too thin to read through a faint fill
	...FISH_COLORS.map((c): [string, string] => [`${c}cc`, c]),
	// Around a C.A.M.P. no-build zone: a lighter red than the zone itself
	['rgba(240, 140, 140, 0.2)', 'rgba(245, 160, 160, 0.5)'],
	// The picked marker's location: an outline over whatever layers are on
	['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.95)'],
];
export const ZONE_ALLOWED = 0;
export const ZONE_BLOCKED = 1;
export const ZONE_WATER = 2;
export const ZONE_NUKE_PROTECTED = 3;
const ZONE_REGION_FIRST = 9;
const ZONE_REGION_COUNT = 8;
const ZONE_FISH_FIRST = ZONE_REGION_FIRST + ZONE_REGION_COUNT;
// position: among the found fish only
export const fishZoneColor = (position: number) => ZONE_FISH_FIRST + position % FISH_COLORS.length;

const MONTH_NAMES = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export const monthName = (month: number) => MONTH_NAMES[month - 1]!;

// A fish that bites in one month (an axolotl) carries the month in its name
export const fishName = (fish: { nameRu: string; months: number[] }) =>
	fish.months.length === 1 ? `${fish.nameRu} (${monthName(fish.months[0]!)})` : fish.nameRu;

// 12:00 in New York that day: 17:00 UTC under EST, 16:00 under EDT
const newYorkNoon = (year: number, month: number, day: number) => {
	const est = Date.UTC(year, month, day, 17);
	const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(est));
	return est - (hour - 12) * 3_600_000;
};

// The game's fishing month (1–12) starts with the weekly reset on the first Tuesday, 12:00 New York time
export const fishMonth = (now: number) => {
	const date = new Date(now);
	let year = date.getUTCFullYear();
	let month = date.getUTCMonth();
	const firstTuesday = (y: number, m: number) => 1 + (9 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7;
	if (now < newYorkNoon(year, month, firstTuesday(year, month))) {
		month = (month + 11) % 12;
		if (month === 11) year--;
	}
	return month + 1;
};
export const ZONE_NEAR_BLOCKED = ZONE_FISH_FIRST + FISH_COLORS.length;
export const ZONE_LOCATION = ZONE_NEAR_BLOCKED + 1;
export const ZONE_ALLOWED_LEGEND = 'rgba(70, 200, 90, 0.7)';

// Raw flux of the plants a nuke strike covers: the parser names it by the specimen jar's color
export const NUKE_FLUX: Record<string, { name: string; color: number }> = {
	red: { name: 'Алый флюс', color: 4 },
	blue: { name: 'Кобальтовый флюс', color: 5 },
	yellow: { name: 'Флюс уранового концентрата', color: 6 },
	orange: { name: 'Флуоресцентный флюс', color: 7 },
	purple: { name: 'Фиолетовый флюс', color: 8 },
};

// Each region keeps a color that suits it (by its LCTN form ID): the Forest green, the Toxic Valley yellow…
const REGION_ZONE_COLORS: Record<string, number> = {
	'00095004': 9, // Forest
	'00088aba': 10, // Toxic Valley
	'006923e8': 11, // Skyline Valley
	'000012a2': 12, // Cranberry Bog
	'007ae5a6': 13, // Burning Springs
	'000045e1': 14, // the Mire
	'001789f8': 15, // Savage Divide
	'000045d0': 16, // Ash Heap
};

// A region without a fixed color takes the region colors in list order
export const regionZoneColor = (formId: string, position: number) =>
	REGION_ZONE_COLORS[formId] ?? ZONE_REGION_FIRST + position % ZONE_REGION_COUNT;

export const ITEM_CATEGORY_NAMES: Record<string, string> = {
	junk: 'Хлам',
	misc: 'Разное',
	weapon: 'Оружие',
	apparel: 'Одежда и броня',
	aid: 'Еда и препараты',
	book: 'Книги и журналы',
	ammo: 'Боеприпасы',
	note: 'Записки и голозаписи',
	key: 'Ключи',
	flora: 'Растения',
	ore: 'Рудная жила',
	creature: 'Существо',
};

// Creature spawn points below this chance, in percent, are hidden by default: most critters are a few percent everywhere
export const SPAWN_CHANCE_DEFAULT = 25;

export const formatChance = (chance: number) => chance < 0.01 ? '<1%' : `${Math.round(chance * 100)}%`;
