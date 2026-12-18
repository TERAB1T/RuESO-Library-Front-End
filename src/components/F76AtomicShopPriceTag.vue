<script setup lang="ts">
import { formatAtoms } from '@/utils';

defineProps<{
	regular: number;
	sale?: number | null;
}>();
</script>

<template>
	<span class="price-tag">
		<template v-if="sale != null">
			<s class="price-old">{{ formatAtoms(regular) }}</s>
			<span class="support-item-price price-sale">{{ formatAtoms(sale) }}</span>
		</template>
		<span v-else class="support-item-price">{{ formatAtoms(regular) }}</span>
	</span>
</template>

<style scoped>
.price-tag {
	display: inline-flex;
	align-items: baseline;
	gap: 0.45rem;
	white-space: nowrap;
}

.price-old {
	color: #fefeca;
	font-size: 0.9em;
}

.price-sale {
	font-weight: 600;
}
</style>
