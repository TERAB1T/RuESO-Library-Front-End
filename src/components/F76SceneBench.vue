<script setup lang="ts">
// The ?bench3d table over the viewer (f76scene/bench.ts). Dev server only: the build leaves it out.
import type { BenchResult } from '@/f76scene/bench';

defineProps<{ bench: BenchResult }>();
</script>

<template>
	<div class="fo76-bench" aria-hidden="true">
		<div>bench3d · кадр экрана {{ bench.refreshMs.toFixed(1) }} мс{{ bench.stress > 1 ? ` · нагрузка ×${bench.stress}` : '' }}{{ bench.done ? '' : ' · идёт…' }}</div>
		<table>
			<tr><th></th><th>fps</th><th>p95</th><th>max</th><th>долгих</th><th>GPU</th><th>буфер</th><th>ступень</th></tr>
			<tr v-for="c in bench.cases" :key="c.name">
				<td>{{ c.name }}</td><td>{{ c.fps }}</td><td>{{ c.p95Ms }}</td><td>{{ c.maxMs }}</td><td>{{ c.longFrames }}/{{ c.frames }}</td><td>{{ c.gpuMs ?? '—' }}</td><td>{{ c.buffer }}</td><td>{{ c.level ?? '' }}</td>
			</tr>
		</table>
	</div>
</template>

<style scoped>
.fo76-bench {
	position: absolute;
	top: 0.5rem;
	left: 0.5rem;
	z-index: 5;
	padding: 0.5rem;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.75);
	color: #e6e6e6;
	font: 11px/1.4 ui-monospace, monospace;
	pointer-events: none;
}
.fo76-bench td,
.fo76-bench th {
	padding: 0 0.4rem 0 0;
	text-align: right;
	font-weight: normal;
}
.fo76-bench td:first-child {
	text-align: left;
}
</style>
