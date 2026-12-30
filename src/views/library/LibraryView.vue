<script setup lang="ts">
import { ref, computed, onServerPrefetch } from 'vue';
import { useRoute } from 'vue-router';
import BookCategories from '@/components/BookCategories.vue';
import BookList from '@/components/BookList.vue';
import NotFoundView from '@/views/NotFoundView.vue';
import { useHead } from '@unhead/vue';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { faDownload } from '@fortawesome/free-solid-svg-icons';
import { prepareIcon, lowercaseFirstLetter, formatDateToMonthYear, formatDateTime, uppercaseFirstLetter } from '@/utils';
import { useFetchCategories, useFetchReleases, useFetchUpdated } from '@/composables/useApi';
import { trackLibraryDownload } from '@/analytics';
import { LIBRARY_GAMES, gameCard, libraryFile } from '@/libraryGames';

import type { ReactiveHead } from '@unhead/vue';
import type { Category, LibraryAddon, LibraryMenuItem, LibraryMobileTab, LibrarySection, Patch } from '@/types';

const BASE_GAME_ID = 1;

const route = useRoute();

// Vue Router matches paths case-insensitively.
const game = computed(() => (route.params.game as string).toLowerCase());
const gameInfo = computed(() => LIBRARY_GAMES[game.value]!);
const section = computed<LibrarySection>(() => {
	const { categoryId, patchVersion, addonId } = route.params;
	if (categoryId) return `categories/${Number(categoryId)}`;
	if (patchVersion) return `patches/${patchVersion}`;
	return addonId ? `addons/${Number(addonId)}` : 'books';
});

const { data: categories, suspense: categoriesSuspense, isPending: isCategoriesPending } = useFetchCategories(game);
const { data: releases, suspense: releasesSuspense, isPending: isReleasesPending } = useFetchReleases(game);
const { data: updated, suspense: updatedSuspense, isPending: isUpdatedPending } = useFetchUpdated();

onServerPrefetch(async () => {
	await Promise.all([categoriesSuspense(), releasesSuspense(), updatedSuspense()]);
});

const lastUpdated = computed(() => (game.value === 'eso' ? updated.value?.library : updated.value?.libraryTes)?.lastModified ?? '');

// In ESO everything uncategorized goes last.
const categoryWeight = ({ id }: Category) => id === 2000 ? 2 : id === 1002 ? 1 : 0;
const sortedCategories = computed(() => {
	const list = [...(categories.value ?? [])];
	return game.value === 'eso' ? list.sort((a, b) => categoryWeight(a) - categoryWeight(b) || a.titleRu.localeCompare(b.titleRu)) : list;
});

const categoryMenu = computed<LibraryMenuItem[]>(() => sortedCategories.value.map(({ id, slug, titleRu, booksCount }) =>
	({ section: `categories/${id}`, path: `category/${id}-${slug}`, title: titleRu, count: booksCount })));

const releaseMenu = computed<LibraryMenuItem[]>(() => (releases.value ?? []).map((release: Patch | LibraryAddon) => 'version' in release
	? { section: `patches/${release.version}`, path: `patch/${release.version}-${release.slug}`, title: `${release.version} (${release.nameRu})` }
	: { section: `addons/${release.id}`, path: `addon/${release.id}-${release.slug}`, title: release.title, count: release.booksCount }));

const mobileTab = ref<LibraryMobileTab>('books');
const tabs = computed(() => {
	const list: { id: LibraryMobileTab; title: string }[] = [{ id: 'books', title: 'Книги' }, { id: 'categories', title: 'Категории' }];
	if (game.value === 'eso') list.push({ id: 'releases', title: 'Патчи' });
	else if (releaseMenu.value.length) list.push({ id: 'releases', title: 'Дополнения' });
	return list;
});

const category = computed(() => categories.value?.find(({ id }) => section.value === `categories/${id}`));
const patch = computed(() => (releases.value as Patch[] | undefined)?.find(({ version }) => section.value === `patches/${version}`));
const addon = computed(() => (releases.value as LibraryAddon[] | undefined)?.find(({ id }) => section.value === `addons/${id}`));
const menuItem = computed(() => [...categoryMenu.value, ...releaseMenu.value].find(item => item.section === section.value));

const isSection = computed(() => section.value !== 'books');
const isSectionPending = computed(() => isSection.value && !menuItem.value && (isCategoriesPending.value || isReleasesPending.value));
const isNotFound = computed(() => isSection.value && !menuItem.value && categories.value !== undefined && releases.value !== undefined);

const page = computed(() => {
	const { title, short } = gameInfo.value;

	if (category.value) {
		const { titleRu, titleEn, descRu, icon } = category.value;
		return {
			heading: `Библиотека ${short}: ${lowercaseFirstLetter(titleRu)}`,
			subtitle: titleEn,
			intro: descRu ?? `${titleRu} из игры ${title} на русском и английском языках.`,
			metaTitle: `${titleRu} | Библиотека ${short}`,
			image: icon ? prepareIcon(icon) : gameCard(game.value),
		};
	}

	if (patch.value) {
		const { version, nameRu, date } = patch.value;
		return {
			heading: `Библиотека ${short}: ${nameRu}`,
			intro: `Книги, добавленные в игру с патчем ${version}, который ${formatDateToMonthYear(date)}.`,
			metaTitle: `${uppercaseFirstLetter(nameRu)} | Библиотека ${short}`,
			image: gameCard(game.value),
		};
	}

	if (addon.value) {
		const { id, title: name } = addon.value;
		return {
			heading: `Библиотека ${short}: ${id === BASE_GAME_ID ? lowercaseFirstLetter(name) : name}`,
			intro: id === BASE_GAME_ID
				? `Книги, дневники и письма из ${title} без дополнений, на русском и английском языках.`
				: `Книги, дневники и письма из дополнения ${name} к игре ${title} на русском и английском языках.`,
			metaTitle: `${name} | Библиотека ${short}`,
			image: gameCard(game.value),
		};
	}

	return {
		heading: `Библиотека ${title}`,
		intro: game.value === 'eso' ? `Полное собрание книг из игры ${title}.` : `Книги, дневники и письма из игры ${title} на русском и английском языках.`,
		metaTitle: `Библиотека ${short} | RuESO`,
		image: gameCard(game.value),
	};
});

// A computed rather than a getter: during SSR unhead unwraps only refs.
const headInput = computed((): ReactiveHead => {
	if (isNotFound.value) return {};

	const { metaTitle, intro: metaDescription } = page.value;
	const metaLink = `https://rueso.ru/library/${game.value}${menuItem.value ? `/${menuItem.value.path}` : ''}`;
	const metaIcon = `https://rueso.ru${page.value.image}`;

	return {
		title: metaTitle,
		meta: [
			{ name: 'description', content: metaDescription },

			{ property: 'og:title', content: metaTitle },
			{ property: 'og:description', content: metaDescription },
			{ property: 'og:image', content: metaIcon },
			{ property: 'og:url', content: metaLink },
			{ property: 'og:locale', content: 'ru_RU' },
			{ property: 'og:site_name', content: 'RuESO' },

			{ name: 'twitter:title', content: metaTitle },
			{ name: 'twitter:description', content: metaDescription },
			{ name: 'twitter:image', content: metaIcon },
			{ name: 'twitter:card', content: 'summary' },
			{ name: 'twitter:creator', content: '@TERAB1T' },
		],
		link: [
			{ rel: 'canonical', href: metaLink },
		]
	};
});

useHead(headInput);

</script>

<template>
	<NotFoundView v-if="isNotFound" />
	<div v-else class="container-xl">
		<div class="library-grid" style="position: relative;">
			<div class="library-main">
				<div class="library-header">
					<template v-if="isSectionPending">
						<h1 class="skeleton placeholder-glow" aria-hidden="true"><span class="placeholder col-8"></span></h1>
						<p class="library-intro skeleton placeholder-glow" aria-hidden="true"><span class="placeholder col-10"></span></p>
					</template>
					<template v-else>
						<h1>{{ page.heading }}<div v-if="page.subtitle" class="h2-subtitle">{{ page.subtitle }}</div></h1>
						<p class="library-intro">{{ page.intro }}</p>
					</template>
				</div>

				<div class="d-lg-none d-flex justify-content-between align-items-center">
					<div class="text-muted small fst-italic">
						<span class="d-none d-md-inline">Последнее обновление: </span><span class="d-md-none">Обновлено: </span><time v-if="lastUpdated" :datetime="formatDateTime(lastUpdated)">{{ lastUpdated }}</time><span v-else-if="isUpdatedPending" class="skeleton placeholder-glow" aria-hidden="true"><span class="placeholder skeleton-date"></span></span>
					</div>

					<div class="d-flex mobile-download-links">
						<a :href="libraryFile(game, 'fb2')" class="download-link" aria-label="Скачать в .FB2" @click="trackLibraryDownload(game, 'fb2')">
							<FontAwesomeIcon :icon="faDownload" class="fa-dwnld-icon" />
							<span class="d-none d-md-inline">Скачать в .FB2</span>
							<span class="d-md-none">.FB2</span>
						</a>

						<a :href="libraryFile(game, 'epub')" class="download-link" aria-label="Скачать в .EPUB" @click="trackLibraryDownload(game, 'epub')">
							<FontAwesomeIcon :icon="faDownload" class="fa-dwnld-icon" />
							<span class="d-none d-md-inline">Скачать в .EPUB</span>
							<span class="d-md-none">.EPUB</span>
						</a>
					</div>
				</div>

				<ul class="nav nav-tabs d-lg-none mobile-library-tabs" :class="{ 'd-none': mobileTab !== 'books' }" role="tablist">
					<li v-for="tab in tabs" :key="tab.id" class="nav-item" role="presentation">
						<button class="nav-link" :class="{ active: mobileTab === tab.id }" type="button" @click="mobileTab = tab.id">{{ tab.title }}</button>
					</li>
				</ul>

				<div class="library-books mobile-books-content d-lg-block" :class="{ 'd-none': mobileTab !== 'books' }">
					<BookList :key="game" :game="game" :section="section" :release-title="addon?.title" />
				</div>
			</div>

			<div class="library-sidebar book-categories-column d-lg-block" :class="{ 'd-none': mobileTab === 'books' }">
				<BookCategories :game="game" :section="section" :tabs="tabs" :categories="categoryMenu" :releases="releaseMenu" :last-updated="lastUpdated" :categories-loading="isCategoriesPending" :releases-loading="isReleasesPending" :last-updated-loading="isUpdatedPending" v-model:mobile-tab="mobileTab" />
			</div>
		</div>
	</div>

</template>

<style scoped lang="scss">
.library-grid {
	display: grid;
	grid-template-columns: 1fr;
}

@media (min-width: 572.02px) and (max-width: 1400px) {
	.library-grid {
		padding-left: 1rem;
		padding-right: 1rem;
	}
}

@media (min-width: 992px) {
	.library-grid {
		grid-template-columns: 2fr 1fr;
		column-gap: 1.5rem;
	}
	.library-main {
		grid-column: 1;
		grid-row: 1;
	}
	.library-sidebar {
		grid-column: 2;
		grid-row: 1;
	}
}

.library-header {
	margin: 20px 0 24px;
}

h1 {
	margin: 0 0 4px;
	font-size: 2rem;
}

.library-intro {
	margin: 0;
	line-height: 1.55;
	color: var(--bs-secondary-color);
}

@media (max-width: 991.98px) {
	h1 {
		font-size: calc(1.325rem + .9vw);
	}

	.library-header {
		margin-bottom: 10px;
	}
}

.h2-subtitle {
	display: none;
}

@media (max-width: 991.98px) {
	.mobile-books-content {
		background: var(--bs-block-bg);
		border-bottom-left-radius: var(--bs-block-border-radius);
		border-bottom-right-radius: var(--bs-block-border-radius);
		padding: 1rem 1.2rem;
	}
	.mobile-books-content :deep(.list-group-item) {
		padding-left: 0;
		padding-right: 0;
	}
	.mobile-books-content :deep(.booklist-row) {
		margin-left: 0;
		margin-right: 0;
	}
	.mobile-books-content :deep(.list-group-item:not(:hover):not(:focus)) {
		background: none;
	}
	.mobile-library-tabs {
		position: sticky;
		top: 66px;
		z-index: 3;
	}
}

@media (max-width: 767.98px) {
	.mobile-library-tabs {
		top: 56px;
	}

	.mobile-library-tabs .nav-link {
		padding: 15px clamp(10px, 4.5vw, 25px);
	}
}

.mobile-library-tabs {
	margin-top: 1rem;
	margin-bottom: 0;
}

.mobile-download-links {
	gap: 20px;
}

.download-link {
	display: flex;
	align-items: center;
	gap: 5px;
	color: var(--bs-primary);
	text-decoration: none;
	font-size: 0.9rem;
	font-weight: 500;
	padding: 4px 8px;
	margin: -4px -8px;
	border-radius: var(--bs-border-radius, 0.375rem);

	&:hover {
		color: var(--bs-primary);
		text-decoration: none;
		background: color-mix(in srgb, var(--bs-primary), transparent 96%);
	}

	&:active {
		color: var(--bs-primary);
		background: color-mix(in srgb, var(--bs-primary), transparent 84%);
	}
}

.fa-dwnld-icon {
	height: 0.9em;
	width: 0.7875em;
}

.book-categories-column {
	position: sticky;
	top: 67px;
	height: calc(100vh - 67px);
}

@media (max-width: 991.98px) {
	.book-categories-column {
		height: auto;
		position: static;
	}
}
</style>
