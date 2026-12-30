<script setup lang="ts">
import { computed, onServerPrefetch } from 'vue';
import { RouterLink } from 'vue-router';
import { useHead } from '@unhead/vue';
import { useFetchLibraryGames } from '@/composables/useApi';
import { formatAtoms, pluralizeRu } from '@/utils';
import { LIBRARY_GAMES, gameCard } from '@/libraryGames';

const metaTitle = 'Библиотека The Elder Scrolls | RuESO';
const metaDescription = 'Книги, дневники и письма из игр The Elder Scrolls на русском и английском: Daggerfall, Battlespire, Redguard, Morrowind, Shadowkey, Oblivion, Skyrim и ESO.';
const metaLink = 'https://rueso.ru/library';
const metaIcon = 'https://rueso.ru/public/img/main-card-library.jpg';

useHead({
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
});

const { data, suspense, isPending, isError } = useFetchLibraryGames();
onServerPrefetch(async () => { await suspense(); });

// Newest first, except that Daggerfall stays with the main games and the tiny Shadowkey is last.
const CARD_ORDER = ['eso', 'skyrim', 'oblivion', 'morrowind', 'daggerfall', 'redguard', 'battlespire', 'shadowkey'];
const games = computed(() => data.value && [...data.value].sort((a, b) => CARD_ORDER.indexOf(a.code) - CARD_ORDER.indexOf(b.code)));

const booksCount = (count: number) => `${formatAtoms(count)} ${pluralizeRu(count, ['текст', 'текста', 'текстов'])}`;
</script>

<template>
	<div class="container-xl">
		<h1>Библиотека The Elder Scrolls</h1>
		<p class="library-intro">Книги, дневники, письма и свитки из игр серии TES на русском и английском языках.</p>

		<div v-if="isError && !games" class="alert alert-danger">
			<h5>Ошибка загрузки списка игр</h5>
			<p class="mb-0">Попробуйте обновить страницу или вернуться позже.</p>
		</div>

		<div v-else-if="isPending" class="games-grid skeleton placeholder-glow">
			<span class="visually-hidden" role="status">Загрузка…</span>
			<div v-for="index in Object.keys(LIBRARY_GAMES).length" :key="index" class="game-card" aria-hidden="true">
				<div class="game-card-body"><span class="placeholder col-7"></span><span class="placeholder col-4"></span></div>
			</div>
		</div>

		<div v-else class="games-grid">
			<RouterLink v-for="game in games" :key="game.code" class="game-card" :class="`game-card-${game.code}`" :to="`/library/${game.code}`">
				<img class="game-card-image" :src="gameCard(game.code)" width="600" height="334" alt="">
				<div class="game-card-body">
					<h2 class="game-card-title">{{ game.title }}</h2>
					<div class="game-card-meta">{{ game.year }} год, {{ booksCount(game.booksCount) }}</div>
				</div>
			</RouterLink>
		</div>
	</div>
</template>

<style scoped lang="scss">
h1 {
	margin: 20px 0 4px;
	font-size: 2rem;
}

.library-intro {
	margin: 0 0 24px;
	line-height: 1.55;
	color: var(--bs-secondary-color);
}

@media (max-width: 991.98px) {
	h1 {
		font-size: calc(1.325rem + .9vw);
	}
}

/* ESO, the biggest catalog, takes two cells, so that the eight games fill three rows of three. */
.games-grid {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 1rem;
	padding-bottom: 40px;
}

.game-card {
	position: relative;
	display: flex;
	min-height: 210px;
	border: 1px solid #2a2a30;
	border-radius: var(--bs-block-border-radius);
	background: var(--bs-block-bg);
	overflow: hidden;
	color: #fff;
	text-decoration: none;

	&:first-of-type {
		grid-column: span 2;
	}

	&:hover .game-card-image,
	&:focus-visible .game-card-image {
		filter: brightness(1.35);
	}
}

.game-card-image {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
	object-position: 50% 30%;
	transition: filter 0.2s ease;
}

.game-card-body {
	position: relative;
	display: flex;
	flex-direction: column;
	justify-content: flex-end;
	gap: 4px;
	width: 100%;
	padding: 14px 18px;
	background: linear-gradient(to top, rgba(12, 12, 14, 0.92) 0%, rgba(12, 12, 14, 0.45) 45%, rgba(12, 12, 14, 0.05) 100%);
}

.game-card-title {
	margin: 0;
	font-size: 1.1rem;
	font-weight: 600;
	line-height: 1.3;
}

.game-card-meta {
	font-size: 0.875rem;
	color: #c9ccd1;
}

@media (max-width: 991.98px) {
	.games-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.game-card:first-of-type {
		grid-column: auto;
	}
}

@media (max-width: 575.98px) {
	.games-grid {
		grid-template-columns: minmax(0, 1fr);
	}

	.game-card {
		min-height: 150px;
	}
}

@media (prefers-reduced-motion: reduce) {
	.game-card-image {
		transition: none;
	}
}
</style>
