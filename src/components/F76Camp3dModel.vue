<script setup lang="ts">
import { computed } from 'vue';
import { prepareCampImage } from '@/utils';
import F76SceneWidget from '@/components/F76SceneWidget.vue';

const props = defineProps<{
	formId: string;
	mainImage: string | null;
	name: string;
	lang: 'ru' | 'en';
}>();

const TEXT = {
	ru: {
		title: '3D-просмотр',
		controls: { rotate: 'Вращение', pan: 'Перемещение', zoom: 'Масштаб' },
	},
	en: {
		title: '3D view',
		controls: { rotate: 'Rotate', pan: 'Pan', zoom: 'Zoom' },
	},
};

const t = computed(() => TEXT[props.lang]);
</script>

<template>
	<div class="model-block">
		<div class="fo-sect-h">
			<span class="fo-bar"></span>
			<h3 class="fo-h3">{{ t.title }}</h3>
		</div>
		<div class="model-stage">
			<F76SceneWidget :id="`0x${formId}`" :poster="mainImage ? prepareCampImage(mainImage, 512) : undefined" :poster-alt="name" :snapshot-name="name || formId" :controls="t.controls" />
		</div>
	</div>
</template>

<style scoped lang="scss">
.model-block {
	margin-top: 2.25rem;
}

// Square on phones; on wider screens a landscape stage, the poster stays centred.
.model-stage {
	aspect-ratio: 1 / 1;
	border-radius: 8px;
	overflow: hidden;

	@media (min-width: 576px) {
		aspect-ratio: 4 / 3;
	}
}
</style>
