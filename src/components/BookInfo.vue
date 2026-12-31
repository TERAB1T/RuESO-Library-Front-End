<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Book, BookEdition, LibrarySection } from '@/types';
import { antiquityQualityColor, ANTIQUITY_DIFFICULTIES, pluralizeRu } from '@/utils';
import { LIBRARY_GAMES, bookIcon, gameIcon } from '@/libraryGames';
import { useQueryClient } from '@tanstack/vue-query';
import { usePrefetchBook, usePrefetchBooks } from '@/composables/useApi';

const props = defineProps<{
	game: string
	/** Not set while the book is loading. */
	book?: Book
}>()

const EXTENT_NOTES = { same: '', part: 'часть текста', fuller: 'более полный текст' };

const MAX_PLACES = 8;
const places = computed(() => props.book?.places?.slice(0, MAX_PLACES) ?? []);
const morePlaces = computed(() => (props.book?.placesCount ?? 0) - places.value.length);

const related = computed(() => props.book?.series?.books ?? props.book?.group ?? []);

// A long series is folded to the neighbours of the current book.
const MAX_RELATED = 12;
const RELATED_WINDOW = 7;
const isExpanded = ref(false);
watch(() => related.value[0]?.id, () => { isExpanded.value = false; });
const relatedBooks = computed(() => {
	const books = related.value;
	const isFolded = !isExpanded.value && books.length > MAX_RELATED;
	const current = books.findIndex(({ id }) => id === props.book?.id);
	const start = Math.max(0, Math.min(current - 3, books.length - RELATED_WINDOW));
	return books.map((book, index) => ({ ...book, isVisible: !isFolded || (index >= start && index < start + RELATED_WINDOW) }));
});
const lastVisibleId = computed(() => relatedBooks.value.filter(({ isVisible }) => isVisible).pop()?.id);
const foldedCount = computed(() => relatedBooks.value.filter(({ isVisible }) => !isVisible).length);

// A card with places can be taller than the window, and a sticky one would hide its bottom.
const isSticky = computed(() => !related.value.length && !props.book?.editions?.length && !places.value.length);

const queryClient = useQueryClient();
const prefetchBook = (bookId: number | string) => usePrefetchBook(queryClient, props.game, bookId);
const prefetchEdition = ({ game, id }: BookEdition) => usePrefetchBook(queryClient, game, id);
const prefetchBooks = (section: LibrarySection) => usePrefetchBooks(queryClient, props.game, section);

// Loading skeleton: the labels of the card are static.
const SKELETON_LABELS = computed(() => ['Категория', 'Оригинальное название', props.game === 'eso' ? 'Добавлена' : 'Вес и цена']);

</script>

<template>
	<template v-if="book">
		<div class="p-3 card-wrapper" :class="{ 'book-info-card-sticky': isSticky }">
			<div class="card" :class="{ 'card-quality': antiquityQualityColor(book.quality) }" :style="antiquityQualityColor(book.quality) ? { borderColor: antiquityQualityColor(book.quality) } : undefined">
				<div class="card-element book-icon">
					<img :src="bookIcon(game, book.icon)" width="64" height="64" :alt="book.titleRu">
				</div>
				<div v-if="book.category" class="card-element">
					<div class="card-subtitle">Категория</div>
					<RouterLink :to="`/library/${game}/category/${book.category.id}-${book.category.slug}`" @mouseenter="prefetchBooks(`categories/${book.category.id}`)">
						{{ book.category.titleRu }}
					</RouterLink>
				</div>
				<div v-if="book.titleEn !== book.titleRu" class="card-element">
					<div class="card-subtitle">Оригинальное название</div>
					{{ book.titleEn }}
				</div>
				<div v-if="book.author" class="card-element">
					<div class="card-subtitle">Автор</div>
					{{ book.author }}
				</div>
				<div v-if="book.addon" class="card-element">
					<div class="card-subtitle">Дополнение</div>
					<RouterLink :to="`/library/${game}/addon/${book.addon.id}-${book.addon.slug}`" @mouseenter="prefetchBooks(`addons/${book.addon.id}`)">{{ book.part }}</RouterLink>
				</div>
				<div v-if="book.skill" class="card-element">
					<div class="card-subtitle">Повышает навык</div>
					{{ book.skill }}
				</div>
				<div v-if="book.effects?.length" class="card-element">
					<div class="card-subtitle">{{ book.effects.length > 1 ? 'Эффекты' : 'Эффект' }}</div>
					<div v-for="effect in book.effects" :key="effect">{{ effect }}</div>
				</div>
				<div v-if="book.weight != null && book.price != null" class="card-element">
					<div class="card-subtitle">Вес и цена</div>
					{{ String(book.weight).replace('.', ',') }} / {{ book.price }}
				</div>
				<div v-else-if="book.price != null" class="card-element">
					<div class="card-subtitle">Цена</div>
					{{ book.price }}
				</div>
				<div v-if="places.length" class="card-element">
					<div class="card-subtitle">Где найти</div>
					<div v-for="place in places" :key="place">{{ place }}</div>
					<div v-if="morePlaces > 0" class="card-more">и еще {{ morePlaces }} {{ pluralizeRu(morePlaces, ['место', 'места', 'мест']) }}</div>
				</div>
				<div v-if="book.difficulty != null && ANTIQUITY_DIFFICULTIES[book.difficulty]" class="card-element">
					<div class="card-subtitle">Уровень</div>
					{{ ANTIQUITY_DIFFICULTIES[book.difficulty] }}
				</div>
				<div v-if="book.created" class="card-element">
					<div class="card-subtitle">Добавлена</div>
					<RouterLink :to="`/library/${game}/patch/${book.created.version}-${book.created.slug}`" @mouseenter="prefetchBooks(`patches/${book.created.version}`)">
						Патч <time :datetime="`${book.created.date} 00:00`">{{ book.created.version }}</time> ({{ book.created.nameRu }})
					</RouterLink>
				</div>
				<div v-if="book.updated && book.created?.version !== book.updated.version" class="card-element">
					<div v-if="book.category?.id === 2000" class="card-subtitle">Удалена</div>
					<div v-else class="card-subtitle">Обновлена</div>
					<RouterLink :to="`/library/${game}/patch/${book.updated.version}-${book.updated.slug}`" @mouseenter="prefetchBooks(`patches/${book.updated.version}`)">
						Патч <time :datetime="`${book.updated.date} 00:00`">{{ book.updated.version }}</time> ({{ book.updated.nameRu }})
					</RouterLink>
				</div>
			</div>
		</div>

		<div v-if="related.length || book.editions?.length" class="p-3 card-related-books-wrapper">
			<div class="card card-book-group">
				<section v-if="related.length">
					<h5>Связанные книги</h5>
					<div class="series">
						<!-- v-show, not v-if: folded books stay in the HTML as links for search engines. -->
						<RouterLink v-for="relatedBook in relatedBooks" v-show="relatedBook.isVisible" :key="relatedBook.id" :to="`/library/${game}/${relatedBook.id}-${relatedBook.slug}`" class="series-book" :class="{ 'current': book.id === relatedBook.id, 'last': relatedBook.id === lastVisibleId }" @mouseenter="prefetchBook(relatedBook.id)">
							{{ relatedBook.titleRu }}
						</RouterLink>
					</div>
					<button v-if="foldedCount" type="button" class="series-more" @click="isExpanded = true">Вся серия, еще {{ foldedCount }}</button>
				</section>
				<section v-if="book.editions?.length">
					<h5>В других играх</h5>
					<RouterLink v-for="edition in book.editions" :key="`${edition.game}-${edition.id}`" :to="`/library/${edition.game}/${edition.id}-${edition.slug}`" class="edition" @mouseenter="prefetchEdition(edition)">
						<img :src="bookIcon(edition.game, edition.icon)" width="40" height="40" alt="">
						<span>{{ edition.titleRu }}<span v-if="EXTENT_NOTES[edition.extent]" class="edition-note">{{ EXTENT_NOTES[edition.extent] }}</span></span>
						<img class="edition-game" :src="gameIcon(edition.game)" width="24" height="24" :alt="LIBRARY_GAMES[edition.game]!.short" data-bs-toggle="tooltip" data-bs-placement="top" :data-bs-title="LIBRARY_GAMES[edition.game]!.short">
					</RouterLink>
				</section>
			</div>
		</div>
	</template>

	<div v-else class="p-3 card-wrapper book-info-card-sticky placeholder-glow" aria-hidden="true">
		<div class="card">
			<div class="card-element book-icon"><span class="placeholder skeleton-icon"></span></div>
			<div v-for="label in SKELETON_LABELS" :key="label" class="card-element">
				<div class="card-subtitle">{{ label }}</div>
				<span class="placeholder col-7"></span>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
.card-wrapper {
	padding-top: 0 !important;
}

.card {
	padding: 1.25rem !important;
	text-align: center;
	margin: 0 0 0 15px;
	border: none;
	background: var(--bs-block-bg);
}

.card-quality {
	border: 1px solid;
}

.card-book-group {
	text-align: left;

	h5 {
		margin-bottom: 1rem;
		font-size: 1.125rem;
		text-align: center;
	}

	section + section {
		margin-top: 1.5rem;
		padding-top: 1.25rem;
		border-top: 1px solid rgba(255, 255, 255, 0.1);
	}
}

.card-element {
	padding: 1rem 0;
	border-bottom: 1px solid rgba(255, 255, 255, 0.1);
	text-align: center;
}

.card-element:last-child {
	border-bottom: none;
}

.card-subtitle {
	font-size: 13px;
	margin-bottom: 0.3rem;
	color: #a1a1aa;
	font-weight: 500;
}

.card-more {
	font-size: 0.875rem;
	color: #a1a1aa;
}

.card-related-books-wrapper {
	padding-top: 0 !important;
}

.series {
	isolation: isolate;
}

.series-book {
	position: relative;
	display: block;
	padding: 0.45rem 0 0.45rem 1.75rem;
	font-size: 0.9375rem;
	line-height: 1.35;
	color: #a1a1aa;
	text-decoration: none;
	transition: color 0.2s;

	&::before {
		content: '';
		position: absolute;
		left: 2px;
		top: 0.85rem;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #52525b;
	}

	// The line from this dot to the next one; titles can take several lines.
	&:not(.last)::after {
		content: '';
		position: absolute;
		z-index: -1;
		left: 5px;
		top: 1rem;
		bottom: -1rem;
		width: 2px;
		background: rgba(255, 255, 255, 0.12);
	}

	&:hover {
		color: var(--bs-primary);
	}

	&.current {
		color: #fff;
		font-weight: 600;
		pointer-events: none;

		&::before {
			left: 1px;
			top: 0.6rem;
			width: 10px;
			height: 18px;
			border-radius: 0;
			background: var(--bs-primary);
			clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
		}
	}
}

.series-more {
	padding: 0.6rem 0 0;
	border: none;
	background: none;
	font-size: 0.875rem;
	color: #a1a1aa;

	&:hover {
		color: #fff;
	}
}

.edition {
	display: flex;
	align-items: center;
	gap: 0.85rem;
	padding: 0.4rem 0;
	font-size: 0.9375rem;
	line-height: 1.3;
	color: #d4d4d8;
	text-decoration: none;
	transition: color 0.2s;

	&:hover {
		color: var(--bs-primary);
	}

	img {
		flex: none;
	}
}

.edition-note {
	display: block;
	font-size: 0.8125rem;
	color: #a1a1aa;
}

.edition-game {
	margin-left: auto;
	opacity: 0.75;
}

.book-icon {
	border: none;
}

.book-info-card-sticky {
	position: sticky;
	top: 90px;
}

@media (max-width: 991.98px) {
	.card-wrapper {
		margin-top: 0;
		padding: 0 0 10px !important;
		border-bottom: 1px solid rgba(255, 255, 255, 0.1);
	}

	.card-related-books-wrapper {
		margin-top: 20px;
		padding: 0 !important;
	}

	.card {
		margin: 0;
		padding: 0 !important;
	}

	.card-quality {
		padding: 0 1rem !important;
	}
}
</style>
