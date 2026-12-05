// Frame-time benchmark of the viewer, for comparing changes on a real phone instead of by eye.
// Opened with ?bench3d on an item page: the widget loads the model, the viewer goes full window
// and runs every case below with the model turning on its own, the same path each time.
// The difference between cases shows what each part costs. Results: an overlay in the viewer,
// window.__f76bench (read over adb by scripts/bench-3d.ts) and the console.
import type { Fo76Viewer } from './studio';

export interface BenchCase {
	name: string;
	fps: number;
	/** intervals between frames, ms */
	avgMs: number;
	p95Ms: number;
	maxMs: number;
	/** frames that took longer than two refresh intervals */
	longFrames: number;
	frames: number;
	/** GPU time of one frame (EXT_disjoint_timer_query_webgl2), null where the browser hides it */
	gpuMs: number | null;
	buffer: string;
}
export interface BenchResult {
	done: boolean;
	userAgent: string;
	refreshMs: number;
	cases: BenchCase[];
}

declare global {
	interface Window {
		__f76bench?: BenchResult;
	}
}

export const benchRequested = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('bench3d');

const WARMUP_MS = 1000;
const MEASURE_MS = 4000;

type Setup = { name: string; ao: boolean; shadows: boolean; dpr?: number; noMsaa?: boolean };
const CASES: Setup[] = [
	{ name: 'как есть', ao: true, shadows: true },
	{ name: 'без SSAO', ao: false, shadows: true },
	{ name: 'без теней', ao: true, shadows: false },
	{ name: 'без MSAA', ao: true, shadows: true, noMsaa: true },
	{ name: 'DPR ×1', ao: true, shadows: true, dpr: 1 },
	{ name: 'без SSAO, DPR ×1', ao: false, shadows: true, dpr: 1 },
];

const frame = () => new Promise<number>((res) => requestAnimationFrame(res));
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** GPU time of each render() call, read back asynchronously. */
function gpuTimer(v: Fo76Viewer) {
	const gl = v.renderer.getContext() as WebGL2RenderingContext;
	const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
	const own = Object.prototype.hasOwnProperty.call(v, 'render');
	const original = v.render;
	const pending: WebGLQuery[] = [];
	let samples: number[] = [];
	if (ext) {
		v.render = function (this: Fo76Viewer) {
			const q = gl.createQuery()!;
			gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
			original.call(this);
			gl.endQuery(ext.TIME_ELAPSED_EXT);
			pending.push(q);
		};
	}
	const poll = () => {
		while (pending.length && gl.getQueryParameter(pending[0]!, gl.QUERY_RESULT_AVAILABLE)) {
			const q = pending.shift()!;
			if (!gl.getParameter(ext!.GPU_DISJOINT_EXT)) samples.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
			gl.deleteQuery(q);
		}
	};
	return {
		available: !!ext,
		reset() {
			if (ext) poll();
			samples = [];
		},
		read(): number | null {
			if (!ext) return null;
			poll();
			return samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : null;
		},
		dispose() {
			if (!ext) return;
			if (own) v.render = original;
			else delete (v as { render?: unknown }).render;
			for (const q of pending) gl.deleteQuery(q);
		},
	};
}

async function refreshInterval() {
	let last = await frame();
	const d: number[] = [];
	for (let i = 0; i < 30; i++) {
		const t = await frame();
		d.push(t - last);
		last = t;
	}
	d.sort((a, b) => a - b);
	return d[d.length >> 1]!;
}

/** fit(dpr): sizes the viewer to its box as the viewer does, with the given pixel ratio or its own */
export async function runBench(
	v: Fo76Viewer,
	canvas: HTMLCanvasElement,
	fit: (dpr?: number) => void,
	onProgress: (r: BenchResult) => void,
): Promise<BenchResult> {
	const result: BenchResult = { done: false, userAgent: navigator.userAgent, refreshMs: 0, cases: [] };
	window.__f76bench = result;
	const saved = { ao: v.ambientOcclusion, shadows: v.shadows, msaa: v.msaa, autoRotate: v.autoRotate, speed: v.controls.autoRotateSpeed };
	const timer = gpuTimer(v);
	try {
		// idle: the refresh interval the frame times are compared with
		result.refreshMs = await refreshInterval();
		v.controls.autoRotateSpeed = 12;
		for (const c of CASES) {
			v.ambientOcclusion = c.ao;
			v.shadows = c.shadows;
			v.msaa = c.noMsaa ? 0 : saved.msaa;
			v.applyOptions();
			fit(c.dpr);
			v.autoRotate = true;
			await sleep(WARMUP_MS);
			timer.reset();
			const intervals: number[] = [];
			let last = await frame();
			const end = last + MEASURE_MS;
			while (last < end) {
				const t = await frame();
				intervals.push(t - last);
				last = t;
			}
			// queries finish a few frames late
			await frame();
			await frame();
			const sorted = [...intervals].sort((a, b) => a - b);
			const total = intervals.reduce((a, b) => a + b, 0);
			const round = (x: number) => Math.round(x * 10) / 10;
			result.cases.push({
				name: c.name,
				fps: round((intervals.length * 1000) / total),
				avgMs: round(total / intervals.length),
				p95Ms: round(sorted[Math.floor(sorted.length * 0.95)]!),
				maxMs: round(sorted[sorted.length - 1]!),
				longFrames: intervals.filter((x) => x > result.refreshMs * 2).length,
				frames: intervals.length,
				gpuMs: (() => {
					const g = timer.read();
					return g === null ? null : round(g);
				})(),
				buffer: `${canvas.width}×${canvas.height}`,
			});
			onProgress({ ...result, cases: [...result.cases] });
		}
	} finally {
		timer.dispose();
		v.autoRotate = saved.autoRotate;
		v.controls.autoRotateSpeed = saved.speed;
		v.ambientOcclusion = saved.ao;
		v.shadows = saved.shadows;
		v.msaa = saved.msaa;
		v.applyOptions();
		fit();
	}
	result.done = true;
	window.__f76bench = result;
	console.log('[bench3d]', JSON.stringify(result));
	onProgress(result);
	return result;
}
