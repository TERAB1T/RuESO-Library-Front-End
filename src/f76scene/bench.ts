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
	/** ?bench3d=adb: the script is to drag with real touches while this is set */
	dragging?: boolean;
}

declare global {
	interface Window {
		__f76bench?: BenchResult;
	}
}

export const benchRequested = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('bench3d');

const WARMUP_MS = 1000;
const MEASURE_MS = 4000;

// Close up the model fills the screen: every pixel pays for SSAO, transparency and MSAA, the case
// that stutters. 'drag' turns the model with a finger instead of auto-rotation: real touches when
// scripts/bench-3d.ts drives the page (?bench3d=adb), synthetic pointer events otherwise.
const CLOSE = 0.45;
type Setup = { name: string; close: boolean; drag?: boolean; ao?: false; shadows?: false; noMsaa?: true; dpr?: number };
const CASES: Setup[] = [
	{ name: 'обзор', close: false },
	{ name: 'крупно', close: true },
	{ name: 'крупно, пальцем', close: true, drag: true },
	{ name: 'крупно без SSAO', close: true, ao: false },
	{ name: 'крупно без теней', close: true, shadows: false },
	{ name: 'крупно без MSAA', close: true, noMsaa: true },
	{ name: 'крупно, DPR ×1', close: true, dpr: 1 },
];

/** Back-and-forth horizontal drags with synthetic pointer events until stop() (OrbitControls listens to pointers). */
function syntheticDrag(canvas: HTMLCanvasElement) {
	const r = canvas.getBoundingClientRect();
	const y = r.top + r.height / 2;
	const id = 9001;
	// OrbitControls captures the pointer; a synthetic pointer id is unknown to the browser and would throw
	const capture = canvas.setPointerCapture;
	const release = canvas.releasePointerCapture;
	canvas.setPointerCapture = () => {};
	canvas.releasePointerCapture = () => {};
	const ev = (type: string, x: number) =>
		canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
	const t0 = performance.now();
	const xAt = (t: number) => r.left + r.width * (0.5 + 0.3 * Math.sin(((t - t0) / 1200) * Math.PI * 2));
	ev('pointerdown', xAt(t0));
	// touch screens report ~120 moves a second, more than the frames
	const timer = setInterval(() => ev('pointermove', xAt(performance.now())), 8);
	return () => {
		clearInterval(timer);
		ev('pointerup', xAt(performance.now()));
		canvas.setPointerCapture = capture;
		canvas.releasePointerCapture = release;
	};
}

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
	const external = new URLSearchParams(location.search).get('bench3d') === 'adb';
	window.__f76bench = result;
	const saved = { ao: v.ambientOcclusion, shadows: v.shadows, msaa: v.msaa, autoRotate: v.autoRotate, speed: v.controls.autoRotateSpeed, view: v.getView() };
	const timer = gpuTimer(v);
	try {
		// idle: the refresh interval the frame times are compared with
		result.refreshMs = await refreshInterval();
		v.controls.autoRotateSpeed = 12;
		for (const c of CASES) {
			v.ambientOcclusion = c.ao ?? saved.ao;
			v.shadows = c.shadows ?? saved.shadows;
			v.msaa = c.noMsaa ? 0 : saved.msaa;
			v.applyOptions();
			fit(c.dpr);
			v.setView(saved.view);
			if (c.close) {
				const t = v.controls.target;
				v.camera.position.sub(t).multiplyScalar(CLOSE).add(t);
				v.controls.update();
			}
			let stopDrag: (() => void) | null = null;
			if (c.drag && external) {
				// the script sees this and sends real touches while it is set
				result.dragging = true;
				onProgress({ ...result, cases: [...result.cases] });
			} else if (c.drag) stopDrag = syntheticDrag(canvas);
			else v.autoRotate = true;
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
			v.autoRotate = false;
			stopDrag?.();
			result.dragging = false;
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
		v.setView(saved.view);
	}
	result.done = true;
	window.__f76bench = result;
	console.log('[bench3d]', JSON.stringify(result));
	onProgress(result);
	return result;
}
