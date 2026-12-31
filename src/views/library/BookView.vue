<script setup lang="ts">
import { computed, onServerPrefetch, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useHead } from '@unhead/vue';
import { useQueryClient } from '@tanstack/vue-query';
import Breadcrumb from '@/components/Breadcrumb.vue';
import BookInfo from '@/components/BookInfo.vue';
import NotFoundView from '@/views/NotFoundView.vue';
import { useFetchBook, useFetchCategories, useFetchReleases, usePrefetchBook } from '@/composables/useApi';
import { useDelegatedTooltips } from '@/composables/useDelegatedTooltips';
import { generateMetaDescription } from '@/utils';
import { LIBRARY_GAMES, bookHtml, bookIcon, bookPlainText } from '@/libraryGames';

import type { ReactiveHead } from '@unhead/vue';
import type { BreadcrumbItem } from '@/types';

type Tab = 'ru' | 'en' | 'info';

// Loading skeleton: line widths of the text, two short paragraphs.
const SKELETON_TEXT_LINES = ['col-12', 'col-11', 'col-12', 'col-10', 'col-4', 'col-12', 'col-11', 'col-12', 'col-7'];

const route = useRoute();
// Vue Router matches paths case-insensitively.
const game = computed(() => (route.params.game as string).toLowerCase());
const bookId = computed(() => (route.params.bookId as string).toLowerCase());
const gameInfo = computed(() => LIBRARY_GAMES[game.value]!);

const { data: book, suspense, isPending, isError } = useFetchBook(game, bookId);
onServerPrefetch(async () => { await suspense(); });

// Warms up the menu of the catalog, the usual next page. Not awaited during SSR.
useFetchCategories(game);
useFetchReleases(game);

const languages = computed(() => {
	const { textRu, textEn } = book.value ?? {};
	// Scrolls and tomes without a text still have a page: one tab with the title.
	return ([textRu || !textEn ? 'ru' : null, textEn ? 'en' : null] as const).filter(language => language !== null);
});
const pickedTab = ref<Tab>('ru');
const pickedLanguage = ref<'ru' | 'en'>('ru');
const language = computed(() => languages.value.includes(pickedLanguage.value) ? pickedLanguage.value : languages.value[0]!);
const isInfoOpen = computed(() => pickedTab.value === 'info');

const pickTab = (tab: Tab) => {
	pickedTab.value = tab;
	if (tab !== 'info') pickedLanguage.value = tab;
};
// Arrow keys move between the visible tabs, as in Bootstrap's own tabs.
const onTabKeydown = (event: KeyboardEvent) => {
	const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
	if (!step) return;
	event.preventDefault();
	const tabs = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')].filter(tab => tab.offsetParent);
	const next = tabs[(tabs.indexOf(event.target as HTMLElement) + step + tabs.length) % tabs.length];
	next?.focus();
	next?.click();
};
watch([game, bookId], () => { pickedTab.value = pickedLanguage.value; });

const html = computed(() => ({ ru: bookHtml(game.value, book.value?.textRu ?? ''), en: bookHtml(game.value, book.value?.textEn ?? '') }));

const neighbours = computed(() => {
	const books = book.value?.series?.books ?? book.value?.group ?? [];
	const index = books.findIndex(({ id }) => String(id) === bookId.value);
	return { prev: books[index - 1], next: index === -1 ? undefined : books[index + 1] };
});

const breadcrumbItems = computed<BreadcrumbItem[]>(() => {
	const items: BreadcrumbItem[] = [
		{ label: 'Библиотека TES', to: '/library' },
		{ label: gameInfo.value.short, to: `/library/${game.value}` },
	];
	const category = book.value?.category;
	if (category) items.push({ label: category.titleRu, to: `/library/${game.value}/category/${category.id}-${category.slug}` });
	return [...items, { label: book.value?.titleRu ?? 'Загрузка...' }];
});

// A computed rather than a getter: during SSR unhead unwraps only refs.
const headInput = computed((): ReactiveHead => {
	if (!book.value) return {};

	const { titleRu, titleEn, textRu, textEn, id, slug, icon, category, created, updated } = book.value;
	const metaTitle = `${titleRu} | Библиотека ${gameInfo.value.short}`;
	const metaDescription = generateMetaDescription(bookPlainText(game.value, textRu ?? textEn ?? '')) || `«${titleRu}» (${titleEn}) из игры ${gameInfo.value.title}. Категория: ${category?.titleRu}.`;
	const metaLink = `https://rueso.ru/library/${game.value}/${id}-${slug}`;
	const metaIcon = `https://rueso.ru${bookIcon(game.value, icon)}`;

	return {
		title: metaTitle,
		meta: [
			{ name: 'description', content: metaDescription },
			{ name: 'robots', content: 'index, follow' },

			{ property: 'og:title', content: metaTitle },
			{ property: 'og:description', content: metaDescription },
			{ property: 'og:image', content: metaIcon },
			{ property: 'og:url', content: metaLink },
			{ property: 'og:locale', content: 'ru_RU' },
			{ property: 'og:type', content: 'book' },
			{ property: 'og:site_name', content: 'RuESO' },

			{ name: 'twitter:title', content: metaTitle },
			{ name: 'twitter:description', content: metaDescription },
			{ name: 'twitter:image', content: metaIcon },
			{ name: 'twitter:card', content: 'summary' },
			{ name: 'twitter:creator', content: '@TERAB1T' },
		],
		link: [
			{ rel: 'canonical', href: metaLink },
		],
		script: [
			{
				type: 'application/ld+json',
				innerHTML: JSON.stringify({
					'@context': 'https://schema.org',
					'@type': 'CreativeWork',
					name: titleRu,
					alternateName: titleEn,
					description: metaDescription,
					...(created && { datePublished: created.date }),
					...(updated && { dateModified: updated.date }),
					image: metaIcon,
					inLanguage: textRu ? 'ru' : 'en',
					url: metaLink
				}).replace(/</g, '\\u003c')
			},
			{
				type: 'application/ld+json',
				innerHTML: JSON.stringify({
					'@context': 'https://schema.org',
					'@type': 'BreadcrumbList',
					itemListElement: breadcrumbItems.value.map((item, index) => ({
						'@type': 'ListItem',
						position: index + 1,
						name: item.label,
						...(item.to && { item: `https://rueso.ru${item.to}` })
					}))
				}).replace(/</g, '\\u003c')
			}
		]
	};
});

useHead(headInput);
useDelegatedTooltips();

const queryClient = useQueryClient();
const prefetchBook = (id: number | string) => usePrefetchBook(queryClient, game.value, id);
</script>

<template>
	<div class="container-xl">
		<Breadcrumb v-if="isPending || book" :items="breadcrumbItems" />
		<div v-if="isPending" class="skeleton placeholder-glow">
			<span class="visually-hidden" role="status">Загрузка…</span>
			<div class="row" aria-hidden="true">
				<div class="col-lg-8">
					<ul class="nav nav-tabs">
						<li class="nav-item"><span class="nav-link active">Русская<span class="hide-mobile"> версия</span></span></li>
						<li class="nav-item"><span class="nav-link">Английская<span class="hide-mobile"> версия</span></span></li>
						<li class="nav-item d-lg-none"><span class="nav-link">Информация</span></li>
					</ul>
					<div class="tab-content">
						<div class="p-3">
							<h1 class="book-title"><span class="placeholder col-6"></span></h1>
							<div class="book-main">
								<div v-for="(width, index) in SKELETON_TEXT_LINES" :key="index"><span class="placeholder" :class="width"></span></div>
							</div>
						</div>
					</div>
				</div>
				<div class="col-lg-4 d-none d-lg-block"><BookInfo :game="game" /></div>
			</div>
		</div>

		<div v-else-if="isError && !book" class="alert alert-danger mt-4">
			<h5>Ошибка загрузки книги</h5>
			<p class="mb-0">Попробуйте обновить страницу или вернуться позже.</p>
		</div>

		<NotFoundView v-else-if="!book" />

		<template v-else>
			<div class="row">
				<div class="col-lg-8">
					<ul class="nav nav-tabs" role="tablist" @keydown="onTabKeydown">
						<li v-if="languages.includes('ru')" class="nav-item" role="presentation">
							<button class="nav-link" :class="{ active: language === 'ru', 'inactive-on-mobile': isInfoOpen }" id="russian-tab" type="button" role="tab" :tabindex="language === 'ru' && !isInfoOpen ? 0 : -1" aria-controls="russian-pane" :aria-selected="language === 'ru' && !isInfoOpen" @click="pickTab('ru')">Русская<span class="hide-mobile"> версия</span></button>
						</li>
						<li v-if="languages.includes('en')" class="nav-item" role="presentation">
							<button class="nav-link" :class="{ active: language === 'en', 'inactive-on-mobile': isInfoOpen }" id="english-tab" type="button" role="tab" :tabindex="language === 'en' && !isInfoOpen ? 0 : -1" aria-controls="english-pane" :aria-selected="language === 'en' && !isInfoOpen" @click="pickTab('en')">Английская<span class="hide-mobile"> версия</span></button>
						</li>
						<li class="nav-item d-lg-none" role="presentation">
							<button class="nav-link" :class="{ active: isInfoOpen }" id="info-tab" type="button" role="tab" :tabindex="isInfoOpen ? 0 : -1" :aria-controls="isInfoOpen ? 'info-pane' : undefined" :aria-selected="isInfoOpen" @click="pickTab('info')">Информация</button>
						</li>
					</ul>

					<div class="tab-content">
						<div class="p-3" :class="{ 'd-none d-lg-block': isInfoOpen }">
							<div v-if="languages.includes('ru')" v-show="language === 'ru'" id="russian-pane" role="tabpanel" aria-labelledby="russian-tab">
								<h1 class="book-title">{{ book.titleRu }}</h1>
								<div v-if="book.textRu" class="book-main" v-html="html.ru"></div>
								<p v-else class="book-notice">У этого предмета в игре нет текста.</p>
							</div>

							<div v-if="languages.includes('en')" v-show="language === 'en'" id="english-pane" role="tabpanel" aria-labelledby="english-tab" lang="en">
								<h1 class="book-title">{{ book.titleEn }}</h1>
								<p v-if="!book.textRu" class="book-notice" lang="ru">Русского перевода этой книги в игре нет.</p>
								<div class="book-main" v-html="html.en"></div>
							</div>
						</div>

						<div v-if="isInfoOpen" id="info-pane" class="p-3 d-lg-none" role="tabpanel" aria-labelledby="info-tab">
							<BookInfo :game="game" :book="book" />
						</div>
					</div>

					<div v-if="neighbours.prev || neighbours.next" class="prev-next-container">
						<RouterLink v-if="neighbours.prev" :to="`/library/${game}/${neighbours.prev.id}-${neighbours.prev.slug}`" class="btn btn-link" @mouseenter="prefetchBook(neighbours.prev.id)">← {{ neighbours.prev.titleRu }}</RouterLink>
						<RouterLink v-if="neighbours.next" :to="`/library/${game}/${neighbours.next.id}-${neighbours.next.slug}`" class="btn btn-link ms-auto" @mouseenter="prefetchBook(neighbours.next.id)">{{ neighbours.next.titleRu }} →</RouterLink>
					</div>
				</div>
				<div class="col-lg-4 d-none d-lg-block">
					<BookInfo :game="game" :book="book" />
				</div>
			</div>
		</template>
	</div>
</template>

<style scoped lang="scss">
.tab-content {
	padding: 0.5rem 1.2rem 0.2rem;
}

.book-title {
	margin: 0 0 1.7rem;
	font-size: 2rem;
	font-weight: 600;
	line-height: 1.3;
}

.book-notice {
	color: var(--bs-secondary-color);
}

/* The tes-* classes come from the texts themselves (see TesMarkup in ESO Suite); ESO has none. */
.book-main {
	font-size: 1.0325rem;
	line-height: 1.6;
	overflow-wrap: break-word;
	container-type: inline-size;

	:deep(.tes-center) {
		text-align: center;
	}

	:deep(.tes-right) {
		text-align: right;
	}

	/* ESO pictures carry their size in an inline style, see replaceImage in utils.ts. */
	:deep(img) {
		max-width: 100%;
		height: auto !important;
	}

	/* Most pictures are dark ink on a transparent background. */
	:deep(.tes-pic img) {
		padding: 12px;
		border-radius: 4px;
		background: #ddcfb0;
	}

	:deep(.tes-page) {
		text-align: center;
	}

	:deep(.tes-page img) {
		padding: 0;
		background: none;
	}

	/* Two pages in a row lie side by side, like an open book. */
	@container (min-width: 640px) {
		:deep(.tes-page:has(+ .tes-page)),
		:deep(.tes-page + .tes-page) {
			display: inline-block;
			width: 50%;
			vertical-align: top;
		}

		:deep(.tes-page:has(+ .tes-page)) {
			padding-right: 4px;
			text-align: right;
		}

		:deep(.tes-page + .tes-page) {
			padding-left: 4px;
			text-align: left;
		}
	}

	:deep(.tes-icon) {
		width: 40px;
		margin-right: 10px;
	}

	:deep(.tes-var) {
		color: #a1a1aa;
	}

	:deep(.tes-script) {
		border-bottom: 1px dotted #a1a1aa;
		cursor: help;
	}

	/* Words that can hardly be made out in the game's picture of the page. */
	:deep(.tes-unsure) {
		text-decoration: underline dashed #a1a1aa 1px;
		text-underline-offset: 0.25em;
		cursor: help;

		&::after {
			content: '\a0[?]';
			display: inline-block;
			color: var(--bs-secondary-color);
			font-size: 0.8em;
		}
	}

	:deep(hr) {
		margin: 1.5rem 0;
	}
}

.prev-next-container {
	display: flex;
	justify-content: space-between;
	gap: 1rem;
	margin: 1.2rem 0 1.5rem;

	.btn {
		text-align: left;
		text-decoration: none;
		font-weight: 500;

		&:hover {
			color: var(--bs-primary);
			background: color-mix(in srgb, var(--bs-primary), transparent 96%);
		}
	}
}

@media (max-width: 991.98px) {
	/* The language tab stays picked under the open info tab, which only narrow screens have. */
	.inactive-on-mobile.active {
		background: none;
		color: #a1a1aa;
		box-shadow: none;
		border-color: transparent;
	}
}

@media (max-width: 767.98px) {
	.book-title {
		font-size: 1.6rem;
	}

	.prev-next-container {
		flex-direction: column;
		gap: 0.25rem;
	}
}

@media (max-width: 575.98px) {
	.nav-tabs {
		justify-content: space-between;
		flex-wrap: nowrap;
	}

	.nav-tabs .nav-item {
		flex: 0 1 auto;
		min-width: 0;
	}

	.nav-tabs .nav-link {
		min-width: 0;
		white-space: normal;
		padding: 15px clamp(5px, 5vw, 25px);
	}

	.hide-mobile {
		display: none;
	}
}
</style>
