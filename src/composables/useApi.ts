import { useQuery, useQueries, keepPreviousData } from '@tanstack/vue-query';
import { prepareURL, getAtomicShopSortOrder, getCampSortOrder } from '@/utils';
import { useDebounceFn } from '@vueuse/core';

import type {
	Book,
	Category,
	Patch,
	PatchBooksExport,
	BooksResponse,
	LastModified,
	GlossaryUpdated,
	Updated,
	AtomicShopCategoryWithSubcategories,
	AtomicShopItem,
	AtomicShopItemsResponse,
	AcquisitionSourcesByType,
	AcquisitionTypeItemsResponse,
	AcquisitionSourceItemsResponse,
	CampCategoryWithSubcategories,
	CampItem,
	CampItemWithRelations,
	CampItemsResponse,
	CampSubItem,
	CrownCrate,
	CrownCrateListItem,
	F76MapData,
	F76MapFishZones,
	F76MapItemCatalog,
	F76MapItemPoints,
	F76MapLayerContents,
	F76MapMarkerArea,
	ServerFilter,
	LibraryAddon,
	LibraryGame,
	LibrarySection
} from '@/types';
import type { UseQueryReturnType } from '@tanstack/vue-query'
import type { ComputedRef, MaybeRef, Ref } from 'vue';
import { computed, toValue } from 'vue';

const DEBOUNCE_DELAY = 200;
const DEFAULT_STALE_TIME = 5 * 60 * 1000;
const LIBRARY_PAGE_SIZE = 50;
const ATX_PAGE_SIZE = 18;

export class ApiError extends Error {
	status: number;

	constructor(url: string, status: number) {
		super(`Request to ${url} failed with status ${status}`);
		this.name = 'ApiError';
		this.status = status;
	}
}

const fetchApi = async (url: string) => {
	const fetchParams: Record<string, string> = {};

	if (import.meta.env.SSR) {
		// @ts-ignore
		const isWindows = process.platform === 'win32';
		if (!isWindows) fetchParams['unix'] = '/tmp/apiRueso.sock';
	}

	// console.time(`fetching: ${url}`);
	const response = await fetch(url, fetchParams);
	// console.timeEnd(`fetching: ${url}`);

	// A missing book or item is a valid answer, not a failure: views render their 404 page for null
	// data, and a thrown error would be retried and turn the SSR response into a 503.
	if (response.status === 404) {
		return null;
	}

	if (!response.ok) {
		throw new ApiError(url, response.status);
	}
	return response.json();
}

type MaybeRefBoolean = ComputedRef<boolean> | boolean | undefined;

const toBool = (value: MaybeRefBoolean): boolean => (typeof value === 'object' ? value.value : value) === true;

interface ListUrlParams {
	page: number;
	pageSize: number;
	filter?: string;
	sortOrder: string;
	server: ServerFilter;
	hasSupport?: boolean;
}

// The query string every Atomic Shop / C.A.M.P. list endpoint takes. `filter` is left out
// (not sent empty) when undefined, which is what the first-page prefetches rely on.
const listUrl = (path: string, { page, pageSize, filter, sortOrder, server, hasSupport }: ListUrlParams): string => {
	let url = `${path}?page=${page}&page_size=${pageSize}`;
	if (filter !== undefined) url += `&filter=${encodeURIComponent(filter)}`;
	url += `&sort_order=${sortOrder}`;
	if (server !== 'all') url += `&is_pts=${server === 'pts' ? 1 : 0}`;
	if (hasSupport) url += `&has_support=1`;
	return url;
}

const atomicShopListPath = (categoryFormId: string, subcategoryFormId: string): string => {
	if (subcategoryFormId !== '-1') return `/api/f76/atomicshop/subcategories/${subcategoryFormId}`;
	if (categoryFormId !== '-1') return `/api/f76/atomicshop/categories/${categoryFormId}`;
	return '/api/f76/atomicshop/items';
}

const campListPath = (categoryFormId: string, subcategoryFormId: string): string => {
	if (subcategoryFormId !== '-1') return `/api/f76/camp/subcategories/${subcategoryFormId}`;
	if (categoryFormId !== '-1') return `/api/f76/camp/categories/${categoryFormId}`;
	return '/api/f76/camp/items';
}

// Each prefetch hook builds its own query key: it must match the key of the corresponding
// useFetch* hook exactly, or the prefetched page is never reused.
const prefetchFirstPage = (queryClient: any, queryKey: unknown[], path: string, sortOrder: string, server: ServerFilter, hasSupport?: boolean) => {
	queryClient.prefetchQuery({
		queryKey,
		queryFn: () => fetchApi(prepareURL(listUrl(path, { page: 1, pageSize: ATX_PAGE_SIZE, sortOrder, server, hasSupport }))),
		staleTime: DEFAULT_STALE_TIME
	});
}

// Fetches

// Library. ESO has its own endpoints; those of the other games mirror them under /games/:game.
const libraryPath = (game: string) => game === 'eso' ? '/api/library' : `/api/library/games/${game}`;

const booksUrl = (game: string, section: LibrarySection, page: number, filter: string) =>
	`${libraryPath(game)}/${section}?page=${page}&page_size=${LIBRARY_PAGE_SIZE}&filter=${encodeURIComponent(filter)}`;

export const useFetchLibraryGames = (): UseQueryReturnType<LibraryGame[], Error> => {
	return useQuery({
		queryKey: ['library_games'],
		queryFn: () => fetchApi(prepareURL('/api/library/games')),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchBook = (game: ComputedRef<string>, bookId: ComputedRef<string>): UseQueryReturnType<Book | null, Error> => {
	return useQuery({
		queryKey: ['book', game, bookId],
		queryFn: () => fetchApi(prepareURL(`${libraryPath(game.value)}/books/${bookId.value}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchBooks = (game: ComputedRef<string>, section: ComputedRef<LibrarySection>, currentPage: ComputedRef<number>, filter: Ref<string>): UseQueryReturnType<BooksResponse | null, Error> => {
	return useQuery({
		queryKey: ['books', game, section, { currentPage, filter }],
		queryFn: () => fetchApi(prepareURL(booksUrl(game.value, section.value, currentPage.value, filter.value))),
		staleTime: DEFAULT_STALE_TIME,
		placeholderData: keepPreviousData
	});
}

export const useFetchCategories = (game: ComputedRef<string>): UseQueryReturnType<Category[], Error> => {
	return useQuery({
		queryKey: ['categories', game],
		queryFn: () => fetchApi(prepareURL(`${libraryPath(game.value)}/categories`)),
		staleTime: Infinity,
	});
}

/** Patches of ESO, add-ons of the other games. */
export const useFetchReleases = (game: ComputedRef<string>): UseQueryReturnType<Patch[] | LibraryAddon[], Error> => {
	return useQuery({
		queryKey: ['releases', game],
		queryFn: () => fetchApi(prepareURL(`${libraryPath(game.value)}/${game.value === 'eso' ? 'patches' : 'addons'}`)),
		staleTime: Infinity,
	});
}

export const useFetchPatches = (): UseQueryReturnType<Patch[], Error> => {
	return useQuery({
		queryKey: ['patches'],
		queryFn: () => fetchApi(prepareURL('/api/library/patches')),
		staleTime: Infinity,
	});
}

export const useFetchPatchBooksExport = (patchVersion: ComputedRef<string>): UseQueryReturnType<PatchBooksExport, Error> => {
	return useQuery({
		queryKey: ['patches', 'export', patchVersion],
		queryFn: () => fetchApi(prepareURL(`/api/library/patches/${patchVersion.value}/export`)),
		enabled: computed(() => patchVersion.value !== '-1'),
		staleTime: Infinity,
	});
}

export const useFetchAtomicShopItem = (itemFormId: ComputedRef<string>): UseQueryReturnType<AtomicShopItem, Error> => {
	return useQuery({
		queryKey: ['f76_atx_item', itemFormId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/atomicshop/items/${itemFormId.value}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchAtomicShopItems = (categoryFormId: ComputedRef<string>, subcategoryFormId: ComputedRef<string>, currentPage: ComputedRef<number>, pageSize: number, filter: ComputedRef<string>, sortOrder: ComputedRef<string>, server: ComputedRef<ServerFilter>, hasSupport: ComputedRef<boolean>, enabled?: ComputedRef<boolean>): UseQueryReturnType<AtomicShopItemsResponse, Error> => {
	return useQuery({
		queryKey: ['f76_atx_items', categoryFormId, subcategoryFormId, { currentPage, pageSize, filter, sortOrder, server, hasSupport }],
		queryFn: () => fetchApi(prepareURL(listUrl(atomicShopListPath(categoryFormId.value, subcategoryFormId.value), {
			page: currentPage.value, pageSize, filter: filter.value, sortOrder: sortOrder.value, server: server.value, hasSupport: hasSupport.value
		}))),
		staleTime: DEFAULT_STALE_TIME,
		placeholderData: keepPreviousData,
		enabled: enabled ?? computed(() => true)
	});
}

export const useFetchAtomicShopCategories = (): UseQueryReturnType<AtomicShopCategoryWithSubcategories[], Error> => {
	return useQuery({
		queryKey: ['f76_atx_categories'],
		queryFn: () => fetchApi(prepareURL('/api/f76/atomicshop/categories')),
		staleTime: Infinity,
	});
}

export const useFetchAtomicShopAcquisition = (): UseQueryReturnType<AcquisitionSourcesByType[], Error> => {
	return useQuery({
		queryKey: ['f76_atx_acquisition'],
		queryFn: () => fetchApi(prepareURL('/api/f76/atomicshop/acquisition')),
		staleTime: Infinity,
	});
}

export const useFetchAtomicShopAcquisitionTypeItems = (type: ComputedRef<string>, currentPage: ComputedRef<number>, pageSize: number, filter: ComputedRef<string>, sortOrder: ComputedRef<string>, server: ComputedRef<ServerFilter>, hasSupport: ComputedRef<boolean>, enabled?: ComputedRef<boolean>): UseQueryReturnType<AcquisitionTypeItemsResponse, Error> => {
	return useQuery({
		queryKey: ['f76_atx_acquisition_items', type, { currentPage, pageSize, filter, sortOrder, server, hasSupport }],
		queryFn: () => fetchApi(prepareURL(listUrl(`/api/f76/atomicshop/acquisition/${type.value}`, {
			page: currentPage.value, pageSize, filter: filter.value, sortOrder: sortOrder.value, server: server.value, hasSupport: hasSupport.value
		}))),
		staleTime: DEFAULT_STALE_TIME,
		placeholderData: keepPreviousData,
		enabled: enabled ?? computed(() => true)
	});
}

export const useFetchAtomicShopAcquisitionSourceItems = (type: ComputedRef<string>, number: ComputedRef<number>, currentPage: ComputedRef<number>, pageSize: number, filter: ComputedRef<string>, sortOrder: ComputedRef<string>, server: ComputedRef<ServerFilter>, hasSupport: ComputedRef<boolean>, enabled?: ComputedRef<boolean>): UseQueryReturnType<AcquisitionSourceItemsResponse, Error> => {
	return useQuery({
		queryKey: ['f76_atx_acquisition_items', type, number, { currentPage, pageSize, filter, sortOrder, server, hasSupport }],
		queryFn: () => fetchApi(prepareURL(listUrl(`/api/f76/atomicshop/acquisition/${type.value}/${number.value}`, {
			page: currentPage.value, pageSize, filter: filter.value, sortOrder: sortOrder.value, server: server.value, hasSupport: hasSupport.value
		}))),
		staleTime: DEFAULT_STALE_TIME,
		placeholderData: keepPreviousData,
		enabled: enabled ?? computed(() => true)
	});
}

export const useFetchCampItem = (itemFormId: ComputedRef<string>): UseQueryReturnType<CampItemWithRelations, Error> => {
	return useQuery({
		queryKey: ['f76_camp_item', itemFormId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/camp/items/${itemFormId.value}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchCampItems = (categoryFormId: ComputedRef<string>, subcategoryFormId: ComputedRef<string>, currentPage: ComputedRef<number>, pageSize: number, filter: ComputedRef<string>, sortOrder: ComputedRef<string>, server: ComputedRef<ServerFilter>): UseQueryReturnType<CampItemsResponse, Error> => {
	return useQuery({
		queryKey: ['f76_camp_items', categoryFormId, subcategoryFormId, { currentPage, pageSize, filter, sortOrder, server }],
		queryFn: () => fetchApi(prepareURL(listUrl(campListPath(categoryFormId.value, subcategoryFormId.value), {
			page: currentPage.value, pageSize, filter: filter.value, sortOrder: sortOrder.value, server: server.value
		}))),
		staleTime: DEFAULT_STALE_TIME,
		placeholderData: keepPreviousData
	});
}

export const useFetchCrownCrates = (): UseQueryReturnType<CrownCrateListItem[], Error> => {
	return useQuery({
		queryKey: ['eso_crown_crates'],
		queryFn: () => fetchApi(prepareURL('/api/eso/crown-crates')),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchCrownCrate = (crateId: ComputedRef<number>): UseQueryReturnType<CrownCrate, Error> => {
	return useQuery({
		queryKey: ['eso_crown_crate', crateId],
		queryFn: () => fetchApi(prepareURL(`/api/eso/crown-crates/${crateId.value}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}

export const useFetchCampCategories = (): UseQueryReturnType<CampCategoryWithSubcategories[], Error> => {
	return useQuery({
		queryKey: ['f76_camp_categories'],
		queryFn: () => fetchApi(prepareURL('/api/f76/camp/categories')),
		staleTime: Infinity,
	});
}

export const useFetchMapData = (): UseQueryReturnType<F76MapData, Error> => {
	return useQuery({
		queryKey: ['f76_map_markers'],
		queryFn: () => fetchApi(prepareURL('/api/f76/map/markers')),
		staleTime: DEFAULT_STALE_TIME,
	});
}

// Contents of the turned-on map layers, one query per layer: turning one on doesn't refetch the others.
export const useFetchMapLayers = (layerIds: ComputedRef<string[]>) => {
	return useQueries({
		queries: computed(() => layerIds.value.map(id => ({
			queryKey: ['f76_map_layer', id],
			queryFn: (): Promise<F76MapLayerContents | null> => fetchApi(prepareURL(`/api/f76/map/layers/${id}`)),
			staleTime: DEFAULT_STALE_TIME,
		}))),
	});
}

// Every item that lies in the world, for the map search; loaded once the search or the URL needs it.
export const useFetchMapItemCatalog = (enabled: ComputedRef<boolean>): UseQueryReturnType<F76MapItemCatalog, Error> => {
	return useQuery({
		queryKey: ['f76_map_items'],
		queryFn: () => fetchApi(prepareURL('/api/f76/map/items')),
		staleTime: DEFAULT_STALE_TIME,
		enabled,
	});
}

// Borders of the picked marker's location
export const useFetchMapMarkerArea = (markerId: ComputedRef<string | null>): UseQueryReturnType<F76MapMarkerArea | null, Error> => {
	return useQuery({
		queryKey: ['f76_map_marker_area', markerId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/map/markers/${markerId.value}/area`)),
		staleTime: DEFAULT_STALE_TIME,
		enabled: computed(() => markerId.value !== null),
	});
}

// What the search puts on the map: points of an item ('i-<id>'), of every item that scraps into a component ('c-<id>')
// or of a challenge group ('g-<id>'), or the water where a fish bites ('f-<id>')
const FIND_SOURCES: Record<string, string> = { c: 'components', g: 'groups', i: 'items' };
const findUrl = (key: string) => key.startsWith('f-')
	? `/api/f76/map/fish/${key.slice(2)}/zones`
	: `/api/f76/map/${FIND_SOURCES[key[0]!]}/${key.slice(2)}/points`;

export const useFetchMapItemPoints = (keys: ComputedRef<string[]>) => {
	return useQueries({
		queries: computed(() => keys.value.map(key => ({
			queryKey: ['f76_map_item_points', key],
			queryFn: (): Promise<F76MapItemPoints | F76MapFishZones | null> => fetchApi(prepareURL(findUrl(key))),
			staleTime: DEFAULT_STALE_TIME,
		}))),
	});
}

// Updates

// One request for every section. App.vue awaits it during SSR on any page, so it is always in the
// hydration state and section pages never wait for their date on client-side navigation.
const useUpdatedQuery = <T>(select: (updated: Updated) => T): UseQueryReturnType<T, Error> => {
	return useQuery({
		queryKey: ['updated'],
		queryFn: () => fetchApi(prepareURL('/api/updated')),
		staleTime: Infinity,
		select,
	});
}

export const useFetchUpdated = () => useUpdatedQuery(updated => updated);

export const useFetchGlossaryUpdated = (type: string) => useUpdatedQuery<GlossaryUpdated | undefined>(updated => updated.glossary[type]);

export const useFetchAtomicShopUpdated = () => useUpdatedQuery<LastModified>(updated => updated.f76AtomicShop);

export const useFetchCampUpdated = () => useUpdatedQuery<LastModified>(updated => updated.f76Camp);

export const useFetchMapUpdated = () => useUpdatedQuery<LastModified>(updated => updated.f76Map);

export const useFetchCrownCratesUpdated = () => useUpdatedQuery<LastModified>(updated => updated.esoCrownCrates);

// Prefetches

export const usePrefetchBook = useDebounceFn((queryClient: any, game: string, bookId: number | string) => {
	queryClient.prefetchQuery({
		queryKey: ['book', game, String(bookId)],
		queryFn: () => fetchApi(prepareURL(`${libraryPath(game)}/books/${bookId}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}, DEBOUNCE_DELAY);

export const usePrefetchBooks = useDebounceFn((queryClient: any, game: string, section: LibrarySection) => {
	queryClient.prefetchQuery({
		queryKey: ['books', game, section, { currentPage: 1, filter: '' }],
		queryFn: () => fetchApi(prepareURL(booksUrl(game, section, 1, ''))),
		staleTime: DEFAULT_STALE_TIME
	});
}, DEBOUNCE_DELAY);

export const usePrefetchCrownCrate = useDebounceFn((queryClient: any, crateId: number) => {
	queryClient.prefetchQuery({
		queryKey: ['eso_crown_crate', crateId],
		queryFn: () => fetchApi(prepareURL(`/api/eso/crown-crates/${crateId}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}, DEBOUNCE_DELAY);

export const usePrefetchAtomicShopItem = useDebounceFn((queryClient: any, itemFormId: string) => {
	queryClient.prefetchQuery({
		queryKey: ['f76_atx_item', itemFormId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/atomicshop/items/${itemFormId}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}, DEBOUNCE_DELAY);

export const usePrefetchAtomicShopCategory = useDebounceFn((queryClient: any, categoryFormId: string | undefined, server: MaybeRef<ServerFilter> = 'all', hasSupport: MaybeRefBoolean = false) => {
	if (categoryFormId === undefined || categoryFormId === '-1') return;
	const sortOrder = getAtomicShopSortOrder();

	prefetchFirstPage(queryClient,
		['f76_atx_items', categoryFormId, '-1', { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server, hasSupport }],
		atomicShopListPath(categoryFormId, '-1'), sortOrder, toValue(server), toBool(hasSupport));
}, DEBOUNCE_DELAY);

export const usePrefetchAtomicShopSubcategory = useDebounceFn((queryClient: any, subcategoryFormId: string | undefined, server: MaybeRef<ServerFilter> = 'all', hasSupport: MaybeRefBoolean = false) => {
	if (subcategoryFormId === undefined || subcategoryFormId === '-1') return;
	const sortOrder = getAtomicShopSortOrder();

	prefetchFirstPage(queryClient,
		['f76_atx_items', '-1', subcategoryFormId, { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server, hasSupport }],
		atomicShopListPath('-1', subcategoryFormId), sortOrder, toValue(server), toBool(hasSupport));
}, DEBOUNCE_DELAY);

export const usePrefetchAtomicShopAcquisitionType = useDebounceFn((queryClient: any, type: string | undefined, server: MaybeRef<ServerFilter> = 'all', hasSupport: MaybeRefBoolean = false) => {
	if (type === undefined) return;
	const sortOrder = getAtomicShopSortOrder();

	prefetchFirstPage(queryClient,
		['f76_atx_acquisition_items', type, { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server, hasSupport }],
		`/api/f76/atomicshop/acquisition/${type}`, sortOrder, toValue(server), toBool(hasSupport));
}, DEBOUNCE_DELAY);

export const usePrefetchAtomicShopAcquisitionSource = useDebounceFn((queryClient: any, type: string | undefined, number: number | undefined, server: MaybeRef<ServerFilter> = 'all', hasSupport: MaybeRefBoolean = false) => {
	if (type === undefined || number === undefined) return;
	const sortOrder = getAtomicShopSortOrder();

	prefetchFirstPage(queryClient,
		['f76_atx_acquisition_items', type, number, { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server, hasSupport }],
		`/api/f76/atomicshop/acquisition/${type}/${number}`, sortOrder, toValue(server), toBool(hasSupport));
}, DEBOUNCE_DELAY);

export const usePrefetchCampItem = useDebounceFn((queryClient: any, itemFormId: string) => {
	queryClient.prefetchQuery({
		queryKey: ['f76_camp_item', itemFormId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/camp/items/${itemFormId}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}, DEBOUNCE_DELAY);

export const usePrefetchCampCategory = useDebounceFn((queryClient: any, categoryFormId: string | undefined, server: MaybeRef<ServerFilter> = 'all') => {
	if (categoryFormId === undefined || categoryFormId === '-1') return;
	const sortOrder = getCampSortOrder();

	prefetchFirstPage(queryClient,
		['f76_camp_items', categoryFormId, '-1', { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server }],
		campListPath(categoryFormId, '-1'), sortOrder, toValue(server));
}, DEBOUNCE_DELAY);

export const usePrefetchCampSubcategory = useDebounceFn((queryClient: any, subcategoryFormId: string | undefined, server: MaybeRef<ServerFilter> = 'all') => {
	if (subcategoryFormId === undefined || subcategoryFormId === '-1') return;
	const sortOrder = getCampSortOrder();

	prefetchFirstPage(queryClient,
		['f76_camp_items', '-1', subcategoryFormId, { currentPage: 1, pageSize: ATX_PAGE_SIZE, filter: '', sortOrder, server }],
		campListPath('-1', subcategoryFormId), sortOrder, toValue(server));
}, DEBOUNCE_DELAY);

export const useFetchCampSubItem = (formId: Ref<string | null>): UseQueryReturnType<CampSubItem, Error> => {
	return useQuery({
		queryKey: ['f76_camp_subitem', formId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/camp/subitems/${formId.value}`)),
		staleTime: DEFAULT_STALE_TIME,
		enabled: computed(() => !!formId.value)
	});
}

export const usePrefetchCampSubItem = useDebounceFn((queryClient: any, formId: string) => {
	queryClient.prefetchQuery({
		queryKey: ['f76_camp_subitem', formId],
		queryFn: () => fetchApi(prepareURL(`/api/f76/camp/subitems/${formId}`)),
		staleTime: DEFAULT_STALE_TIME,
	});
}, DEBOUNCE_DELAY);
