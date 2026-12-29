<script setup lang="ts">
import { computed, toRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { prepareAtomicShopImage, atomicShopHandleImageError, formatIsoDate } from '@/utils';
import { usePrefetchAtomicShopCategory, usePrefetchAtomicShopSubcategory, usePrefetchAtomicShopAcquisitionSource } from '@/composables/useApi';
import F76AtomicShopPriceTag from '@/components/F76AtomicShopPriceTag.vue';
import { useSupportText } from '@/composables/useSupportText';
import { trackSupportGuideOpen } from '@/analytics';

import type { AtomicShopItem, AtomicShopOffer, AtomicShopCategoryWithSubcategories, AtomicShopSubcategory } from '@/types';

const props = defineProps<{
	item: AtomicShopItem;
	categoryInfo: AtomicShopCategoryWithSubcategories | null | undefined;
	subcategoryInfo: AtomicShopSubcategory | null | undefined;
	withImage?: boolean;
}>();

const { generateSupportUrlText } = useSupportText(toRef(props, 'item'));

const queryClient = useQueryClient();
const prefetchCategory = (categoryFormId: string | undefined) => usePrefetchAtomicShopCategory(queryClient, categoryFormId);
const prefetchSubcategory = (subcategoryFormId: string | undefined) => usePrefetchAtomicShopSubcategory(queryClient, subcategoryFormId);
const prefetchAcquisitionSource = (type: string | undefined, number: number | undefined) => usePrefetchAtomicShopAcquisitionSource(queryClient, type, number);

// Editor IDs are long snake_case: break them after underscores, not mid-word.
const editorIdParts = computed(() => (props.item.editorId ?? '').split('_'));

// A discount already says the item is on sale.
const offerNote = (offer: AtomicShopOffer) => {
	if (offer.sale == null) return 'Сейчас в продаже';
	const percent = Math.round((1 - offer.sale / offer.regular) * 100);
	return `Скидка ${percent}%${offer.saleUntil ? ` до ${formatIsoDate(offer.saleUntil)}` : ''}`;
};

interface PriceRow {
	bundleName?: string;
	regular: number;
	sale: number | null;
	note?: string;
}

// The current catalog wins over the price history. Unofficial history prices get no note.
const priceInfo = computed<{ heading?: string; rows: PriceRow[]; notes: string[]; fo1: boolean } | null>(() => {
	const { offer, price, bundles } = props.item;

	// A bundle-only item's own catalog price is a placeholder: show what the bundles it is sold in cost.
	if (offer?.bundleOnly) {
		const onSale = (bundles ?? []).filter(bundle => bundle.offer);
		if (!onSale.length) return { heading: 'Только в наборе', rows: [], notes: ['Сейчас в продаже'], fo1: offer.fo1 };

		const rows = onSale.map(bundle => ({
			bundleName: bundle.nameRu || bundle.nameEn,
			regular: bundle.offer!.regular,
			sale: bundle.offer!.sale,
			note: onSale.length > 1 ? offerNote(bundle.offer!) : undefined,
		}));
		const notes = onSale.length > 1 ? [] : [offerNote(onSale[0]!.offer!)];
		// The bundle's name already says the price is for a bundle.
		return { rows, notes, fo1: offer.fo1 };
	}

	if (offer) {
		return { rows: [{ regular: offer.regular, sale: offer.sale }], notes: [offerNote(offer)], fo1: offer.fo1 };
	}

	if (price) {
		const notes = price.reliable ? [`Последний раз в продаже: ${formatIsoDate(price.lastSeen)}`] : [];
		return { rows: [{ regular: price.regular, sale: null }], notes, fo1: false };
	}

	return null;
});

const acquisitionSourceInfo = computed(() => {
	const source = props.item.acquisitionSource;
	if (!source || (source.type !== 'season' && source.type !== 'miniseason')) return null;
	return source;
});

const acquisitionSourceTypeLabel = computed(() =>
	acquisitionSourceInfo.value?.type === 'miniseason' ? 'Мини-сезон' : 'Сезон'
);

const acquisitionSourceLabel = computed(() => {
	const source = acquisitionSourceInfo.value;
	if (!source) return '';
	if (source.nameRu) return source.nameRu;
	return source.type === 'season' ? `Сезон ${source.number}` : 'Мини-сезон';
});
</script>

<template>
	<div class="p-3 card-wrapper book-info-card-sticky">
		<div class="card">
			<div v-if="withImage" class="card-element book-icon">
				<a :href="prepareAtomicShopImage(item.mainImage)" class="screenshot-link">
					<img :src="prepareAtomicShopImage(item.mainImage)" :alt="item.nameRu || item.nameEn || 'Atomic Shop Item'" class="main-image" width="200" height="200" loading="lazy" @error="atomicShopHandleImageError">
				</a>
			</div>
			<div v-if="categoryInfo" class="card-element">
				<div class="card-subtitle">Категория</div>
				<div class="card-value">
					<RouterLink :to="`/f76-atomic-shop/category/${categoryInfo.formId}-${categoryInfo.slug}`" class="text-decoration-none" @mouseenter="prefetchCategory(categoryInfo.formId)">
						{{ categoryInfo.nameRu }}
					</RouterLink>
					<span v-if="subcategoryInfo">
						<svg class="breadcrumb-separator" viewBox="0 0 320 512" fill="currentColor">
							<path d="M310.6 233.4c12.5 12.5 12.5 32.8 0 45.3l-192 192c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3L242.7 256 73.4 86.6c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l192 192z" />
						</svg>
						<RouterLink :to="`/f76-atomic-shop/subcategory/${subcategoryInfo.formId}-${subcategoryInfo.slug}`" class="text-decoration-none" @mouseenter="prefetchSubcategory(subcategoryInfo.formId)">
							{{ subcategoryInfo.nameRu }}
						</RouterLink>
					</span>
				</div>
			</div>
			<div v-if="acquisitionSourceInfo" class="card-element">
				<div class="card-subtitle">{{ acquisitionSourceTypeLabel }}</div>
				<div class="card-value">
					<RouterLink :to="`/f76-atomic-shop/${acquisitionSourceInfo.type}/${acquisitionSourceInfo.number}-${acquisitionSourceInfo.slug}`" class="text-decoration-none" @mouseenter="prefetchAcquisitionSource(acquisitionSourceInfo.type, acquisitionSourceInfo.number)">
						{{ acquisitionSourceLabel }}
					</RouterLink>
				</div>
			</div>
			<div class="card-element">
				<div class="card-subtitle">Оригинальное название</div>
				<div class="card-value">{{ item.nameEn || '—' }}</div>
			</div>
			<div class="card-element">
				<div class="card-subtitle">Продается в службе поддержки</div>
				<div v-if="!item.supportItem && !item.supportBundles" class="card-value">
					Нет
				</div>
				<div v-else class="card-value">
					<button type="button" class="btn btn-link modal-trigger" data-bs-toggle="modal" data-bs-target="#supportModal" aria-haspopup="dialog" @click="trackSupportGuideOpen(item.formId)" v-html="generateSupportUrlText"></button>
				</div>
			</div>
			<div v-if="priceInfo" class="card-element">
				<div class="card-subtitle">Цена</div>
				<div class="card-value">
					<div v-if="priceInfo.heading" class="price-heading">{{ priceInfo.heading }}</div>
					<div v-for="(row, index) in priceInfo.rows" :key="index" class="price-row">
						<div v-if="row.bundleName" class="price-bundle">{{ row.bundleName }}</div>
						<F76AtomicShopPriceTag :regular="row.regular" :sale="row.sale" />
						<span v-if="priceInfo.fo1 && !index" class="fallout-first-icon" role="img" aria-label="Fallout 1st" title="Только для подписчиков Fallout 1st"></span>
						<div v-if="row.note" class="price-note">{{ row.note }}</div>
					</div>
					<div v-for="note in priceInfo.notes" :key="note" class="price-note">{{ note }}</div>
				</div>
			</div>
			<div class="card-element">
				<div class="card-subtitle">Form ID</div>
				<div class="card-value">{{ item.formId }}</div>
			</div>
			<div class="card-element">
				<div class="card-subtitle">Editor ID</div>
				<div class="card-value"><template v-for="(part, index) in editorIdParts" :key="index"><template v-if="index">_<wbr></template>{{ part }}</template></div>
			</div>
		</div>
	</div>
</template>

<style scoped lang="scss">
@use '@/assets/styles/f76-info-card';

.modal-trigger {
	text-decoration: underline dotted;
	text-decoration-color: currentColor;
	text-underline-offset: 4px;
	text-decoration-thickness: 0.5px;

	padding: 0;
	border: none;
	margin-top: -4px;
}

.price-heading {
	font-size: 13px;
	margin-bottom: 0.15rem;
}

.price-row + .price-row {
	margin-top: 0.5rem;
}

.price-note {
	margin-top: 0.2rem;
	font-size: 13px;
	font-style: italic;
}

.fallout-first-icon {
	display: inline-block;
	width: 1.3rem;
	height: 1.2rem;
	margin-left: 0.45rem;
	vertical-align: middle;
	position: relative;
	top: -1px;
	background: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="528.7 -329.95 784.5 716.45"><path fill="%23d9b206" fill-rule="evenodd" d="M1215.5 -329.9 Q1224.3 -329.9 1231 -328 1238.8 -325.7 1244.6 -320.5 1261 -305.9 1255 -282.8 L1194 -50.8 1124.7 212.9 1115.8 247.7 Q1110.5 268.3 1106.3 282.2 1100.6 301.5 1087.2 313.3 1074 324.9 1054 328.9 L1042.6 329.9 583.2 329.9 583.2 329.9 569.9 329.9 Q561 329.9 554.4 327.9 546.5 325.6 540.8 320.4 524.3 305.8 530.3 282.8 L591.4 50.8 660.7 -212.9 669.5 -247.7 Q674.9 -268.4 679 -282.2 684.8 -301.6 698.1 -313.4 711.3 -324.9 731.4 -329 L742.8 -329.9 759.6 -329.9 1195.4 -329.9 1215.5 -329.9 M779.4 -132 L740 -123 741.4 -129.8 751.5 -168.4 Q752.2 -171.2 753.6 -172.8 755 -174.3 757.8 -175.2 L899 -218.6 904.1 -219.8 902.6 -212.4 810.8 140.5 800.4 180.3 790 220.2 Q789.2 223.4 787.6 224.8 785.9 226.2 782.5 226.2 L737.8 226 693 226 690.4 225.8 687 225.3 779.4 -132 M979 -117.8 L980.9 -125.5 982.5 -132.8 983.5 -139.3 Q983.4 -142.9 980 -144.9 977.3 -146.7 971.6 -146.1 965.9 -145.4 963.5 -143.1 953.5 -133.8 955.5 -118.5 955.6 -116.9 957.5 -115 959.2 -113.5 961.2 -112.5 964.4 -110.8 970 -108.7 L978.8 -105.2 Q990 -100 994.1 -93.2 998.3 -86.3 996.9 -74.5 995.5 -62.5 991 -46.7 987.8 -35.2 980.3 -28.6 972.6 -21.8 961 -20.6 940 -18.4 925.8 -19.9 913.7 -21.1 907.6 -29.6 901.6 -37.9 903.7 -50.1 904.8 -56.4 906.9 -64.7 L910.6 -79.2 Q910.9 -80 911.9 -81 912.9 -82 913.5 -81.9 L943.2 -81 940.5 -72.2 Q939 -67.5 938.1 -64.2 936.4 -57.1 936.2 -51.9 936.1 -48.9 937.9 -47.2 939.5 -45.5 942.8 -45.3 950.4 -44.8 954.9 -47.5 959.3 -50.4 962.2 -57.4 L963.1 -59.8 Q966.4 -71 965.4 -74.5 963.8 -80 952.8 -83.9 949.4 -85.2 945 -87.3 943.8 -88 937.5 -91.2 927 -96.9 923.4 -104 919.8 -111.3 922.6 -122.3 926.4 -136.8 935.4 -152.3 939.9 -160.1 947.6 -164.2 955 -168.1 964.4 -168.3 974.2 -168.6 979.6 -168.4 L994.6 -167.2 Q1005.6 -165.3 1010.5 -158 1015.5 -150.8 1013.8 -139.6 1012.7 -132.1 1009.6 -120.5 1009.4 -119.4 1008.1 -118.2 1006.9 -116.9 1006 -116.9 1000.5 -116.9 992.7 -117.2 L979 -117.8 M1074.9 -162.6 L1090.5 -162.6 1088.1 -152.6 1085.6 -143.3 Q1085.4 -142.7 1083.8 -142.2 L1080.8 -141.7 Q1072 -141.4 1070 -139.9 1068.2 -138.4 1065.8 -129.8 L1045.7 -55.7 Q1045 -53.1 1045.2 -49.8 1045.5 -43.4 1051.8 -43.3 L1059 -42.8 1053.4 -20.6 Q1053.2 -19.9 1052.3 -19.4 1051.5 -18.8 1050.8 -18.7 L1037.8 -18.4 1025 -18.8 Q1018.9 -19.4 1015 -24 1011 -28.7 1011.5 -34.8 1012.8 -49 1017 -65.5 1020.7 -79.8 1026.5 -100.7 L1036.2 -135.8 1037.2 -141.3 1024.8 -142 1027.5 -151.6 Q1029 -156.9 1030.5 -160.6 1030.8 -161.3 1032.7 -161.9 L1035.9 -162.4 Q1041.7 -162.6 1042.8 -163.5 1044 -164.4 1045.4 -169.8 L1052.5 -198.4 Q1053 -200.9 1054.4 -202.6 1055.8 -204.2 1058.2 -205.3 1066.2 -208.9 1082 -216.8 1084 -217.8 1089.7 -220.3 L1074.9 -162.6"/></svg>') no-repeat center;
	background-size: contain;
}

@media (max-width: 991.98px) {
	.modal-trigger {
		margin-top: 0;
		text-align: left;
	}
}
</style>
