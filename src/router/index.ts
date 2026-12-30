import { createRouter, createMemoryHistory, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'
import PartnersView from '@/views/PartnersView.vue'
import RuesoView from '@/views/RuesoView.vue'
import LibraryGamesView from '@/views/library/LibraryGamesView.vue'
import LibraryView from '@/views/library/LibraryView.vue'
import BookView from '@/views/library/BookView.vue'
import GlossaryTESView from '@/views/glossaries/GlossaryTESView.vue'
import GlossaryFalloutView from '@/views/glossaries/GlossaryFalloutView.vue'
import BooksExportView from '@/views/library/BooksExportView.vue'
import CrownCratesView from '@/views/eso-crown-crates/CrownCratesView.vue'
import CrownCrateView from '@/views/eso-crown-crates/CrownCrateView.vue'
import F76AtomicShopView from '@/views/f76-atomic-shop/F76AtomicShopView.vue'
import F76AtomicShopItemView from '@/views/f76-atomic-shop/F76AtomicShopItemView.vue'
import F76CampView from '@/views/f76-camp/F76CampView.vue'
import F76CampItemView from '@/views/f76-camp/F76CampItemView.vue'
import F76MapView from '@/views/f76-map/F76MapView.vue'
import NotFoundView from '@/views/NotFoundView.vue'
import { LIBRARY_GAMES } from '@/libraryGames'

const LIBRARY_PATH = `/library/:game(${Object.keys(LIBRARY_GAMES).join('|')})`;

export default function createAppRouter() {
	const router = createRouter({
		history: import.meta.env.SSR
			? createMemoryHistory()
			: createWebHistory(import.meta.env.BASE_URL),
		routes: [
			{
				path: '/',
				name: 'home',
				component: HomeView,
			},
			{
				path: '/rueso',
				name: 'rueso',
				component: RuesoView,
			},
			{
				path: '/library',
				name: 'library-games',
				component: LibraryGamesView,
			},
			{
				path: LIBRARY_PATH,
				name: 'library',
				component: LibraryView,
				children: [
					{
						path: 'category/:categoryId(\\d+):slug?',
						name: 'category',
						component: LibraryView,
					},
					{
						path: 'patch/:patchVersion(\\d{1,2}\\.\\d{1,2}):slug?',
						name: 'patch',
						component: LibraryView,
					},
					{
						path: 'addon/:addonId(\\d+):slug?',
						name: 'addon',
						component: LibraryView,
					},
				],
			},
			{
				path: `${LIBRARY_PATH}/:bookId(\\w+):slug?`,
				name: 'book',
				component: BookView,
			},
			{
				path: '/eso-crown-crates',
				name: 'crown-crates',
				component: CrownCratesView,
			},
			{
				path: '/eso-crown-crates/:crateId(\\d+):slug?',
				name: 'crown-crate',
				component: CrownCrateView,
			},
			{
				path: '/glossary-tes',
				name: 'glossary-tes',
				component: GlossaryTESView,
			},
			{
				path: '/glossary-fallout',
				name: 'glossary-fallout',
				component: GlossaryFalloutView,
			},
			{
				path: '/f76-atomic-shop',
				name: 'atomic-shop',
				component: F76AtomicShopView,
				children: [
					{
						path: 'category/:categoryFormId([a-f0-9]{8}):slug?',
						name: 'atomic-shop-category',
						component: F76AtomicShopView,
					},
					{
						path: 'subcategory/:subcategoryFormId([a-f0-9]{8}):slug?',
						name: 'atomic-shop-subcategory',
						component: F76AtomicShopView,
					},
					{
						path: ':acquisitionType(atx|season|miniseason)',
						name: 'atomic-shop-acquisition-type',
						component: F76AtomicShopView,
					},
					{
						path: ':acquisitionType(atx|season|miniseason)/:acquisitionNumber(\\d+):slug?',
						name: 'atomic-shop-acquisition-source',
						component: F76AtomicShopView,
					}
				],
			},
			{
				path: '/f76-atomic-shop/:itemFormId([a-fA-F0-9]{8}):slug?',
				name: 'atomic-shop-item',
				component: F76AtomicShopItemView,
			},
			{
				path: '/f76-camp',
				name: 'camp',
				component: F76CampView,
				children: [
					{
						path: 'category/:categoryFormId([a-f0-9]{8}):slug?',
						name: 'camp-category',
						component: F76CampView,
					},
					{
						path: 'subcategory/:subcategoryFormId([a-f0-9]{8}):slug?',
						name: 'camp-subcategory',
						component: F76CampView,
					}
				],
			},
			{
				path: '/f76-camp/:itemFormId([a-fA-F0-9]{8}):slug?',
				name: 'camp-item',
				component: F76CampItemView,
			},
			{
				path: '/f76-map',
				name: 'f76-map',
				component: F76MapView,
			},
			{
				path: '/books-export',
				name: 'books-export',
				component: BooksExportView,
			},
			{
				path: '/partners',
				name: 'partners',
				component: PartnersView,
			},
			// test bench of the 3D pack; never in a production build
			...(import.meta.env.DEV
				? [{ path: '/dev/3d', name: 'dev-3d', component: () => import('@/views/dev/F76SceneLabView.vue') }]
				: []),
			{
				path: '/:catchAll(.*)',
				name: 'not-found',
				component: NotFoundView,
				alias: '/404',
			}
		],
		scrollBehavior(to, from, savedPosition) {
			if (savedPosition) {
				return savedPosition;
			} else {
				return { top: 0 };
			}
		}
	});

	return router;
}
