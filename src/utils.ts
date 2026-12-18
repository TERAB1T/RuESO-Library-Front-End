import type { ServerFilter } from '@/types';

/**
 * Escapes HTML-sensitive characters so a string is safe to interpolate into
 * an HTML attribute value or as element text content.
 * @param str The string to escape.
 * @returns The escaped string.
 */
export const escapeHtml = (str: string): string => {
	if (!str) return '';
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Escapes only double quotes, so a string can't break out of a
 * double-quoted HTML attribute. Unlike escapeHtml(), this leaves
 * &, <, > untouched — for text that may already contain its own
 * HTML entities (e.g. book text using &lt;/&gt; for literal angle
 * brackets), where full escaping would double-encode them.
 * @param str The string to escape.
 * @returns The escaped string.
 */
export const escapeAttrQuotes = (str: string): string => {
	if (!str) return '';
	return str.replace(/"/g, '&quot;');
}

/**
 * Prepares a URL based on the environment and platform.
 *
 * - In a server-side rendering (SSR) environment:
 *   - If the platform is Windows, it prefixes the URL with `http://localhost:8000`
 *     and removes the `/api` prefix from the path.
 *   - Otherwise, it prefixes the URL with `http://localhost` and removes the `/api` prefix.
 * - In a non-SSR environment, it returns the original URL unchanged.
 *
 * @param url The URL to be prepared.
 * @returns The prepared URL based on the environment and platform.
 */
export const prepareURL = (url: string) => {
	if (import.meta.env.SSR) {
		// @ts-ignore
		const isWindows = process.platform === 'win32';

		if (isWindows) return `http://localhost:8000${url.replace(/^\/api/, '')}`;
		else return `http://localhost${url.replace(/^\/api/, '')}`;
	}

	return url;
}

/**
 * Converts the first letter of a string to uppercase.
 * @param str The string to convert the first letter of to uppercase.
 * @returns The string with the first letter converted to uppercase, or an empty string if the input string is empty or null.
 */
export const uppercaseFirstLetter = (str: string): string =>
	str ? str.charAt(0).toUpperCase() + str.slice(1) : '';


/**
 * Converts the first letter of a string to lowercase.
 * @param str The string to convert the first letter of to lowercase.
 * @returns The string with the first letter converted to lowercase, or an empty string if the input string is empty or null.
 */
export const lowercaseFirstLetter = (str: string): string =>
	str ? str.charAt(0).toLowerCase() + str.slice(1) : '';

/**
 * Replaces the ESO UI icon URL with a PNG image URL.
 * @param icon The URL of the icon to convert.
 * @returns The converted URL of the icon in PNG format.
 */
export const prepareIcon = (icon: string) => {
	if (!icon) return '';
	return icon.replace(/\/?esoui\/(.*?)\.dds/gi, '/public/img/eso/esoui/$1.png').toLowerCase();
}

export const prepareCrownCrateImage = (path: string) => `/public/img/eso-crowncrates/${path}`;

export const CROWN_GEMS_ICON = '/public/img/eso/esoui/art/currency/currency_crown_gems.png';

// Section headings of the old elderscrolls.net pages; colors are brightened GetCrownCrateTierQualityColor values.
// chance — the odds (%) of getting a reward of the tier from one crate, as the game's help shows them;
// chanceText overrides how it is printed.
export const CROWN_CRATE_TIERS: Record<number, { ru: string; en: string; color: string; chance: number; chanceText?: string }> = {
	7: { ru: 'Исключительные награды', en: 'Radiant Apex', color: '#ff6a4d', chance: 2, chanceText: '<2%' },
	6: { ru: 'Блистательные награды', en: 'Apex', color: '#ff9533', chance: 2 },
	5: { ru: 'Легендарные награды', en: 'Legendary', color: '#f2cc2e', chance: 14 },
	4: { ru: 'Эпические награды', en: 'Epic', color: '#b05cf2', chance: 21 },
	3: { ru: 'Превосходные награды', en: 'Superior', color: '#4d9bff', chance: 86 },
	2: { ru: 'Хорошие награды', en: 'Fine', color: '#4fd12e', chance: 72 },
	1: { ru: 'Обычные награды', en: 'Common', color: '#d9d9d9', chance: 98 },
};

export const crownCrateTier = (tier: number) => CROWN_CRATE_TIERS[tier] ?? { ru: `Тир ${tier}`, en: `Tier ${tier}`, color: 'inherit', chance: 0 };

// Item quality 1..5 (Normal..Legendary) shares the crown crate tier palette.
export const antiquityQualityColor = (quality: number | null | undefined) =>
	quality && quality <= 5 ? CROWN_CRATE_TIERS[quality]?.color : undefined;

// SI_ANTIQUITYDIFFICULTY0..5 from the game's ru_client.lua
export const ANTIQUITY_DIFFICULTIES = ['Простейший', 'Простой', 'Средний', 'Продвинутый', 'Мастерский', 'Легендарный'];

// Game text → HTML: escaped, |cRRGGBB…|r colors (|r may be missing at the end), line breaks.
export const formatEsoText = (text: string | null | undefined): string => {
	if (!text) return '';
	return escapeHtml(text)
		.replace(/\|c([0-9a-f]{6})(.*?)(?:\|r|$)/gis, '<span style="color: #$1">$2</span>')
		.replace(/\r?\n/g, '<br>');
}

const SALE_SEASONS_RU: Record<string, string> = { spring: 'весной', summer: 'летом', autumn: 'осенью', winter: 'зимой' };

// «весной 2019 года», «зимой 2018–2019 годов» (winter of saleYear lasts until February of the next year).
export const formatCrownCrateSale = (season: string | null, year: number | null): string | null => {
	if (!season || !year) return null;
	return season === 'winter'
		? `${SALE_SEASONS_RU[season]} ${year}–${year + 1} годов`
		: `${SALE_SEASONS_RU[season]} ${year} года`;
}

export const prepareAtomicShopVideo = (video: string) => `/public/video/f76/${video}`;

export const prepareAtomicShopImage = (icon: any) => {
	if (!icon) return `/public/img/f76/atx/notfound.webp`;
	return `/public/img/f76/atx/${icon}`;
}

export const prepareCampImage = (icon: any, thumbSize?: number) => {
	if (!icon) return `/public/img/f76/atx/notfound.webp`;

	if (thumbSize) {
		const ext = icon.split('.').pop();
		const baseName = icon.slice(0, -(ext.length + 1));
		return `/public/img/f76/camp/${baseName}-${thumbSize}px.${ext}`;
	}

	return `/public/img/f76/camp/${icon}`;
}

/**
 * Returns a debounced version of the given function. The function will be
 * invoked after `timeout` milliseconds have passed since the last time it was
 * invoked. The arguments passed to the debounced function will be passed to the
 * original function.
 *
 * @param fn The function to debounce.
 * @param timeout The number of milliseconds to wait before invoking the function.
 * @returns A debounced version of the given function.
 */
export const debounceFn = <T extends (...args: any[]) => void>(fn: T, timeout: number = 250) => {
	let timer: ReturnType<typeof setTimeout>;

	return function (this: any, ...args: Parameters<T>) {
		clearTimeout(timer);
		timer = setTimeout(() => fn.apply(this, args), timeout);
	};
};

/**
 * Parses and transforms pseudo-code tags into HTML elements.
 * @param text The pseudo-code text to parse.
 * @returns The HTML string with parsed elements.
 */
export const parsePseudoCode = (text: string): string => {
	const replaceColor = (match: string, colorCode: string, text: string): string => {
		switch (colorCode.toLowerCase()) {
			case 'b30000':
			case '990000':
			case 'ff0000':
				colorCode = 'ff7575';
				break;
			case '0d5820':
				colorCode = '75ff9f';
				break;
			case '0000ff':
				colorCode = '86c6ff';
				break;
		}

		return `<span style="color: #${colorCode}">${text}</span>`;
	}

	const replaceAntiquity = (match: string, icon: string, text: string): string =>
		`<h3><img src="${escapeHtml(prepareIcon(icon))}" style="margin:10px 0;" alt="${escapeAttrQuotes(text)}">  ${text}</h3>`;

	const replaceHireling = (match: string, icon: string, text: string): string =>
		`<h5><img src="${escapeHtml(prepareIcon(icon))}" width="40" alt="${escapeAttrQuotes(text)}">  ${text}</h5>`;

	// [IMG=path:w:h] — images inside book texts; [IMG=path] — natural size (books the game shows as an image).
	const replaceImage = (match: string, image: string, width?: string, height?: string): string =>
		width && height
			? `<img src="${escapeHtml(prepareIcon(image))}" style="width: ${escapeHtml(width)}px; height: ${escapeHtml(height)}px;">`
			: `<img src="${escapeHtml(prepareIcon(image))}" style="max-width: 100%;">`;

	text = text
		.replace(/\[BR\]/gi, '<br>')
		.replace(/\[P\]/gi, '<p>')
		.replace(/\[P=center\]/gi, '<p style="text-align: center;">')
		.replace(/\[P=right\]/gi, '<p style="text-align: right;">')
		.replace(/\[\/P\]/gi, '</p>')
		.replace(/\[H3\](.*?)\[\/H3\]/gi, '<h5>$1</h5>')
		.replace(/\[FLAVOR\](.*?)\[\/FLAVOR\]/gi, '<div class="alert alert-dark">$1</div>')
		.replace(/\[S\](.*?)\[\/S\]/gi, '<s>$1</s>')
		.replace(/\[U\](.*?)\[\/U\]/gi, '<u>$1</u>')
		.replace(/\[C=([0-9a-f]{6})\](.*?)\[\/C\]/gi, replaceColor)
		.replace(/\[ANTIQUITY=(.*?)\](.*?)\[\/ANTIQUITY\]/gi, replaceAntiquity)
		.replace(/\[HIRELING=(.*?)\](.*?)\[\/HIRELING\]/gi, replaceHireling)
		.replace(/\[IMG=([^:\]]+)(?::(.*?):(.*?))?\]/gi, replaceImage);

	return text;
}

/**
 * Generates a meta description by cleaning and truncating the input text.
 *
 * - Strips pseudo-code tags and reduces multiple spaces to a single space.
 * - If the cleaned text is 160 characters or less, returns it as is.
 * - If longer than 160 characters, truncates to the last full sentence
 *   within the first 160 characters if possible, otherwise adds an ellipsis.
 *
 * @param text The input text to process.
 * @returns A string suitable for use as a meta description, with a maximum
 *          length of 160 characters.
 */
export const generateMetaDescription = (text: string): string => {
	if (!text || text === '') return '';

	let cleanText = text.replace(/\[.*?\]/g, ' ').replace(/\s+/g, ' ').trim();

	if (cleanText.length <= 160) return cleanText;

	let cutText = cleanText.slice(0, 160);
	let lastDot = cutText.lastIndexOf('.');

	if (lastDot > 100) {
		cleanText = cutText.slice(0, lastDot + 1);
	} else {
		cleanText = cutText.trim() + '…';
	}

	return cleanText;
}

/**
 * Generates a meta description for an Atomic Shop item by cleaning and truncating the input text.
 *
 * - If the input text is empty or null, returns an empty string.
 * - Splits the input text into lines and takes the first line.
 * - If the first line is empty, returns an empty string.
 * - Otherwise, calls generateMetaDescription with the first line and returns the result.
 *
 * @param text The input text to process.
 * @returns A string suitable for use as a meta description, with a maximum
 *          length of 160 characters.
 */
export const generateMetaDescriptionAtomicShop = (text: string): string => {
	if (!text || text === '') return '';
	return generateMetaDescription(text.split('\n')[0] || '');
}

/**
 * Formats a given date string into a Russian string in the format "выйдет/вышел в [month] [year] года".
 * @param dateString The date string to format, in the ISO 8601 format.
 * @returns A string in the format "выйдет/вышел в [month] [year] года", where [month] is the month name in Russian and [year] is the year.
 */
export const formatDateToMonthYear = (dateString: string): string => {
	const months = [
		"январе", "феврале", "марте", "апреле", "мае", "июне",
		"июле", "августе", "сентябре", "октябре", "ноябре", "декабре"
	];

	const date = new Date(dateString);
	const month = date.getMonth();
	const year = date.getFullYear();

	const patchStatus = date > new Date() ? "выйдет" : "вышел";

	return `${patchStatus} в ${months[month]} ${year} года`;
}

const MONTHS_GENITIVE = [
	'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
	'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

/**
 * Formats a unix timestamp (seconds) into a Russian date string in genitive
 * case, e.g. "1 сентября 2020 года".
 * @param timestamp The unix timestamp in seconds.
 * @returns A string in the format "[day] [month] [year] года".
 */
const formatFullDateGenitive = (timestamp: number): string => {
	const date = new Date(timestamp * 1000);
	return `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]} ${date.getFullYear()} года`;
}

/**
 * The same format for an ISO date ("2026-09-29" → "29 сентября 2026 года"). Parsed as text, not with Date:
 * a time zone could shift the day, and the server and the browser must render the same string.
 */
export const formatIsoDateGenitive = (iso: string): string => {
	const [year, month, day] = iso.split('-');
	return `${Number(day)} ${MONTHS_GENITIVE[Number(month) - 1]} ${year} года`;
}

/**
 * Builds the descriptive sentence for a season/miniseason acquisition source,
 * covering every combination of known/unknown start and end dates relative to
 * the current moment: already ended, currently running with a known end,
 * currently running with no announced end, announced but not yet started,
 * and not yet announced at all. When there's no name, seasons fall back to
 * an ordinal ("17-го сезона"); miniseasons fall back to a generic label, or
 * "будущего мини-сезона" specifically when the start date isn't announced.
 * @param type Whether this is a "season" or "miniseason" source.
 * @param number The source's sequential number, used for the nameless season fallback.
 * @param nameRu The source's Russian name, or null/empty if not yet announced.
 * @param nameEn The source's English name, shown in parentheses after the Russian one.
 * @param startDate Unix timestamp (seconds) of the start date, or null if unannounced.
 * @param endDate Unix timestamp (seconds) of the end date, or null if unknown/open-ended.
 * @returns A ready-to-display Russian sentence describing the source's timing.
 */
export const formatSeasonDescription = (
	type: 'season' | 'miniseason',
	number: number,
	nameRu: string | null,
	nameEn: string | null,
	startDate: number | null,
	endDate: number | null
): string => {
	const isSeason = type === 'season';
	const now = Date.now() / 1000;

	const subject = nameRu
		? `${isSeason ? 'сезона' : 'мини-сезона'} «${nameRu}»${nameEn ? ` (${nameEn})` : ''}`
		: !startDate && !isSeason
			? 'будущего мини-сезона'
			: isSeason
				? `${number}-го сезона`
				: 'мини-сезона';

	if (!startDate) {
		return `Награды ${subject} с необъявленной датой начала.`;
	}

	if (endDate && endDate <= now) {
		return `Награды ${subject}, который продлился с ${formatFullDateGenitive(startDate)} по ${formatFullDateGenitive(endDate)}.`;
	}

	if (startDate > now) {
		return endDate
			? `Награды ${subject}, который начнется ${formatFullDateGenitive(startDate)} и продлится до ${formatFullDateGenitive(endDate)}.`
			: `Награды ${subject}, который начнется ${formatFullDateGenitive(startDate)}.`;
	}

	return endDate
		? `Награды ${subject}, который начался ${formatFullDateGenitive(startDate)} и продлится до ${formatFullDateGenitive(endDate)}.`
		: `Награды ${subject}, который начался ${formatFullDateGenitive(startDate)}.`;
}

export const ACQUISITION_TYPE_LABELS: Record<string, string> = {
	atx: 'Атомная лавка',
	season: 'Сезоны',
	miniseason: 'Мини-сезоны'
};

// By hand rather than toLocaleString: the server (Bun) and the browser may format with different ICU data, breaking hydration.
export const formatAtoms = (value: number): string =>
	String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

/** "2026-12-22T17:00:02Z" or "2026-12-22" → "22.12.2026" (the UTC date: offers end at 17:00 UTC). */
export const formatIsoDate = (input: string): string => {
	const [yyyy, mm, dd] = input.slice(0, 10).split('-');
	return `${dd}.${mm}.${yyyy}`;
}

/**
 * Converts a given date string from "DD.MM.YYYY" format to "YYYY-MM-DD 00:00" format.
 * @param input The date string to convert.
 * @returns A string in the format "YYYY-MM-DD 00:00", where [YYYY] is the year, [MM] is the month, and [DD] is the day.
 */
export const formatDateTime = (input: string): string => {
	const [dd, mm, yyyy] = input.split(".");
	return `${yyyy}-${mm}-${dd} 00:00`;
}

const VALID_SORT_ORDERS = ['date_desc', 'date_asc', 'name_desc', 'name_asc'];
const DEFAULT_SORT_ORDER = 'date_desc';

/**
 * Returns the sort order saved under the given localStorage key. If nothing valid is saved,
 * saves the default ("date_desc") and returns it. Always "date_desc" during SSR.
 */
const getSavedSortOrder = (storageKey: string): string => {
	if (import.meta.env.SSR) return DEFAULT_SORT_ORDER;

	const saved = localStorage.getItem(storageKey);
	if (saved && VALID_SORT_ORDERS.includes(saved)) return saved;

	localStorage.setItem(storageKey, DEFAULT_SORT_ORDER);
	return DEFAULT_SORT_ORDER;
}

const saveSortOrder = (storageKey: string, order: string) => {
	if (!import.meta.env.SSR) {
		localStorage.setItem(storageKey, order);
	}
}

const atomicShopLocalStorageKey = 'atomic-shop-sort-order';
const campLocalStorageKey = 'camp-sort-order';

export const getAtomicShopSortOrder = (): string => getSavedSortOrder(atomicShopLocalStorageKey);
export const setAtomicShopSortOrder = (order: string) => saveSortOrder(atomicShopLocalStorageKey, order);

export const getCampSortOrder = (): string => getSavedSortOrder(campLocalStorageKey);
export const setCampSortOrder = (order: string) => saveSortOrder(campLocalStorageKey, order);

// `isPTS=1` links predate the Live option, so the URL keeps that param: 1 = PTS only, 0 = Live only, none = both.
export const getServerFilter = (isPTS: unknown): ServerFilter => isPTS === '1' ? 'pts' : isPTS === '0' ? 'live' : 'all';
export const serverFilterParam = (server: ServerFilter): string | undefined =>
	server === 'pts' ? '1' : server === 'live' ? '0' : undefined;

const IMAGE_FALLBACK = '/public/img/f76/atx/notfound.webp';

/**
 * For the head of a page with Onest headings (.fo-h3, the home and RuESO pages). Onest is display: swap;
 * fetched only after the CSS, it arrived after the first paint and re-wrapped the large headings (layout shift).
 * Plain paths, as in custom-fonts.css: public/fonts is not in git, so the server build can't import or hash
 * the files (an import broke the deploy), and a preload of another URL than the CSS's is wasted.
 */
export const ONEST_PRELOAD = [
	{ rel: 'preload', href: '/public/fonts/onest-cyrillic.woff2', as: 'font', type: 'font/woff2', crossorigin: '' },
	{ rel: 'preload', href: '/public/fonts/onest-latin.woff2', as: 'font', type: 'font/woff2', crossorigin: '' },
] as const;

export const atomicShopHandleImageError = (event: Event) => {
	const target = event.target as HTMLImageElement;
	// If the fallback fails too (offline, 5xx), setting it again fires another error: an endless request loop.
	if (target.src.endsWith(IMAGE_FALLBACK)) return;
	target.src = IMAGE_FALLBACK;
};


export const joinWithAnd = (arr: string[], separator?: string): string => {
	if (arr.length === 0) return '';
	if (arr.length === 1) return arr[0] || '';
	return arr.slice(0, -1).join(', ') + (separator ? ` ${separator} ` : ' и ') + arr[arr.length - 1];
}

/**
 * Returns the correct Russian plural form for a given count.
 * @param count The number
 * @param forms Three forms: [1 item, 2-4 items, 5-20 items] — e.g. ['минута', 'минуты', 'минут']
 */
export const pluralizeRu = (count: number, forms: [string, string, string]): string => {
	// a fraction takes the genitive singular, the same word as the 2-4 form: "2,5 фундамента"
	if (!Number.isInteger(count)) return forms[1];
	const n = Math.abs(count) % 100;
	const n1 = n % 10;

	if (n > 10 && n < 20) return forms[2];
	if (n1 > 1 && n1 < 5) return forms[1];
	if (n1 === 1) return forms[0];

	return forms[2];
};

/**
 * Formats a duration in seconds as a short human-readable span:
 * "2 ч. 30 мин." / "2 h 30 min". Zero-valued units are omitted.
 *
 * @param totalSeconds Duration in seconds.
 * @param lang Output language.
 * @returns The formatted span, or "0 сек." / "0 sec" for a zero duration.
 */
export const formatDurationSeconds = (totalSeconds: number, lang: 'ru' | 'en'): string => {
	const rounded = Math.round(totalSeconds);
	const hours = Math.floor(rounded / 3600);
	const minutes = Math.floor((rounded % 3600) / 60);
	const seconds = rounded % 60;

	const parts: string[] = [];

	if (lang === 'ru') {
		if (hours > 0) parts.push(`${hours} ч.`);
		if (minutes > 0) parts.push(`${minutes} мин.`);
		if (seconds > 0) parts.push(`${seconds} сек.`);
		return parts.length > 0 ? parts.join(' ') : '0 сек.';
	}

	if (hours > 0) parts.push(`${hours} h`);
	if (minutes > 0) parts.push(`${minutes} min`);
	if (seconds > 0) parts.push(`${seconds} sec`);
	return parts.length > 0 ? parts.join(' ') : '0 sec';
};

/**
 * Converts a distance in Creation Engine game units to meters, rounded to 1 decimal place.
 *
 * @param units - Distance in game units.
 * @returns Distance in meters, rounded to 1 decimal place.
 */
export const gameUnitsToMeters = (units: number): number => {
	const UNITS_PER_METER = 1 / 0.0142875; // ≈ 69.99 meters
	return Math.round((units / UNITS_PER_METER) * 10) / 10;
}
