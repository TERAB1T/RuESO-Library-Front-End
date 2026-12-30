<script setup lang="ts">
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { watch, computed, onServerPrefetch, ref } from 'vue';
import Pagination from '@/components/Pagination.vue';
import { useFetchBooks, usePrefetchBook } from '@/composables/useApi';
import { useQueryClient } from '@tanstack/vue-query';
import { useDebounceFn } from '@vueuse/core';
import { trackCatalogFilter } from '@/analytics';
import { bookIcon } from '@/libraryGames';

import type { BookListItem, LibrarySection } from '@/types';

const props = defineProps<{
	game: string
	section: LibrarySection
	/** The add-on whose page this is: no need to repeat it next to every book. */
	releaseTitle?: string
}>();

const route = useRoute();
const router = useRouter();

const currentPage = computed(() => Number(route.query.page) || 1);
const filter = ref('');

// Loading skeleton: title widths of the placeholder rows, in rem.
const SKELETON_TITLE_WIDTHS = [14, 11, 16, 12, 15, 10, 13, 12];

const { data, suspense, isPending, isError } = useFetchBooks(computed(() => props.game), computed(() => props.section), currentPage, filter);
onServerPrefetch(async () => { await suspense(); });

const totalPages = computed(() => data.value?.pagination.total_pages ?? 1);

// Pre-grouped rather than v-if inside the v-for: the client TransitionGroup drops the empty v-if
// placeholders the server renders, which broke hydration.
const groups = computed<{ id: number; title?: string; books: BookListItem[] }[]>(() => {
	const { books = [], categories } = data.value ?? {};
	if (!categories?.length) return books.length ? [{ id: 0, books }] : [];
	return categories.map(({ id, titleRu }) => ({ id, title: titleRu, books: books.filter(({ catId }) => catId === id) }));
});

const partLabel = ({ part }: BookListItem) => part === props.releaseTitle ? null : part;

const scrollToTop = () => {
	if (!import.meta.env.SSR)
		window.scrollTo({ top: 0, behavior: 'smooth' });
};
watch(() => [props.section, route.query.page], scrollToTop, { immediate: true });

const changePage = (newPage: number) => {
	if (newPage > 0 && newPage <= totalPages.value) {
		router.push({ query: { ...route.query, page: newPage } });
		scrollToTop();
	}
};

const queryClient = useQueryClient();
const prefetchBook = (bookId: number | string) => usePrefetchBook(queryClient, props.game, bookId);

const onChangeFilter = useDebounceFn((textFilter: string) => {
	if (!textFilter || textFilter.length < 3) {
		filter.value = '';
	} else {
		filter.value = textFilter;
		trackCatalogFilter(props.game === 'eso' ? 'eso_library' : 'tes_library', filter.value);
	}

	if (currentPage.value !== 1) {
		router.push({ query: { ...route.query, page: 1 } });
	}
}, 300);
</script>

<template>
	<input type="search" class="form-control form-control-lg" id="library-filter" placeholder="Фильтр по названию" autocomplete="off" @input="onChangeFilter(($event.target as HTMLInputElement).value)">

	<div v-if="isError && !data" class="alert alert-danger mt-3">Не удалось загрузить список книг. Попробуйте обновить страницу или вернуться позже.</div>

	<div v-else-if="isPending" class="list-group list-group-flush skeleton placeholder-glow">
		<span class="visually-hidden" role="status">Загрузка…</span>
		<div v-for="(width, index) in SKELETON_TITLE_WIDTHS" :key="index" class="list-group-item" aria-hidden="true">
			<div class="row align-items-center g-3 booklist-row">
				<div class="col-auto booklist-left"><span class="placeholder skeleton-icon me-2"></span></div>
				<div class="col-auto d-flex flex-column justify-content-center booklist-right">
					<div class="box"><span class="placeholder mw-100" :style="{ width: `min(${width}rem, 45vw)` }"></span></div>
					<div class="box booklist-desc"><span class="placeholder mw-100" :style="{ width: `min(${width * 0.75}rem, 34vw)` }"></span></div>
				</div>
			</div>
		</div>
	</div>

	<p v-else-if="!groups.length" class="booklist-empty">Ничего не нашлось. Попробуйте другое название: русское или английское.</p>

	<template v-else v-for="group in groups" :key="group.id">
		<h4 v-if="group.title">{{ group.title }}</h4>
		<TransitionGroup class="list-group list-group-flush" name="list" tag="div">
			<RouterLink v-for="book in group.books" :key="book.id" class="list-group-item list-group-item-action" :to="`/library/${game}/${book.id}-${book.slug}`" @mouseenter="prefetchBook(book.id)">
				<div class="row align-items-center g-3 booklist-row">
					<div class="col-auto booklist-left"><img class="me-2" :src="bookIcon(game, book.icon)" width="64" height="64" :alt="book.titleRu"></div>
					<div class="col-auto d-flex flex-column justify-content-center booklist-right">
						<div class="box">{{ book.titleRu }}</div>
						<div v-if="book.titleEn !== book.titleRu || partLabel(book)" class="box booklist-desc">
							<span v-if="book.titleEn !== book.titleRu">{{ book.titleEn }}</span>
							<span v-if="partLabel(book)" class="booklist-part">{{ partLabel(book) }}</span>
						</div>
					</div>
				</div>
			</RouterLink>
		</TransitionGroup>
	</template>

	<Pagination :currentPage="currentPage" :totalPages="totalPages" @changePage="changePage" />
</template>

<style scoped lang="scss">
h4 {
	margin-top: 20px;
	border-bottom: #ffffff79 1px solid;
	padding-bottom: 10px;
}

.booklist-right {
	flex: 1 1 0;
}

.booklist-left {
	margin-right: 5px;
}

.booklist-desc {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.2rem 0.6rem;
	font-size: 13px;
	color: #ffffff79;
}

.booklist-part {
	padding: 0 0.4rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.07);
	color: #a1a1aa;
	font-size: 12px;
	line-height: 1.5;
}

.booklist-empty {
	margin: 1.5rem 0;
	color: var(--bs-secondary-color);
}
</style>
