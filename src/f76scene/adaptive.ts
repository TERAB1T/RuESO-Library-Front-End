// How cheaply the viewer draws while the model moves, picked from the frame times on this device.
// At rest the viewer draws one full frame, so this only ever costs sharpness in motion.
// Only rAF timestamps are used: no GPU timer (Safari has none) and no guess from the device name.

/**
 * Steps from full quality down, most saved for least seen first. None of them changes a shader
 * (shadows would: every material recompiles, a stall of seconds on a phone), so a step is free.
 */
export const MOTION_LEVELS = [
	{ scale: 1, msaa: true, ao: true },
	{ scale: 1, msaa: false, ao: true },
	{ scale: 0.8, msaa: false, ao: true },
	{ scale: 0.65, msaa: false, ao: true },
	{ scale: 0.65, msaa: false, ao: false },
	{ scale: 0.5, msaa: false, ao: false },
	{ scale: 0.4, msaa: false, ao: false },
] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];

// a verdict every ~0.4 s whatever the frame rate: in frames, a slow device would wait seconds per step
const WINDOW_MS = 400;
const MIN_FRAMES = 6;
// a frame interval past this is a pause (tab switch, a texture upload), not the drawing speed
const HITCH_MS = 250;
const FIRST_BACKOFF_MS = 1500;
const MAX_BACKOFF_MS = 30_000;

/** The display's frame interval: the low end of a few idle frames (busy ones only run longer). */
export function measureRefresh(frames = 30): Promise<number> {
	return new Promise((resolve) => {
		const d: number[] = [];
		let last = -1;
		const step = (t: number) => {
			if (last >= 0) d.push(t - last);
			last = t;
			if (d.length < frames) requestAnimationFrame(step);
			else resolve(d.sort((a, b) => a - b)[Math.floor(frames * 0.2)]!);
		};
		requestAnimationFrame(step);
	});
}

export class MotionGovernor {
	/** display frame interval, ms; 30 Hz under iOS Low Power Mode or Android battery saver */
	refreshMs = 1000 / 60;
	enabled = true;
	/** index into MOTION_LEVELS */
	level = 0;
	onChange?: (level: number) => void;
	private intervals: number[] = [];
	private smoothMs = 0;
	private trying = false;
	private backoffMs = FIRST_BACKOFF_MS;

	/** Interval between two frames drawn one after the other while the model moved. */
	frame(ms: number) {
		if (!this.enabled || ms > HITCH_MS) return;
		this.intervals.push(ms);
		const total = this.intervals.reduce((a, b) => a + b, 0);
		if (total < WINDOW_MS || this.intervals.length < MIN_FRAMES) return;
		const sorted = [...this.intervals].sort((a, b) => a - b);
		const n = sorted.length;
		this.intervals = [];
		// the probe ran while the page was busy: the display is evidently faster
		this.refreshMs = Math.min(this.refreshMs, sorted[n >> 1]!);
		// 60 fps is the aim: a 90/120 Hz screen has no need to be filled, a 30 Hz one cannot be beaten.
		// A frame counts as slow once it missed its vsync.
		const limit = Math.max(this.refreshMs, 1000 / 60 - 0.5) * 1.4;
		const slow = sorted.filter((x) => x > limit).length / n;
		if (slow > 0.2) {
			// a step up that did not hold: wait longer before the next try
			if (this.trying) this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
			this.trying = false;
			this.smoothMs = 0;
			// most frames two vsyncs late or worse: one step will not do
			this.set(this.level + (sorted[n >> 1]! > limit * 1.8 ? 2 : 1));
		} else if (slow <= 0.05) {
			if (this.trying) this.backoffMs = FIRST_BACKOFF_MS;
			this.trying = false;
			this.smoothMs += total;
			// at the vsync cap a frame shows no headroom: the only way to learn is to try a step up
			if (this.level > 0 && this.smoothMs >= this.backoffMs) {
				this.trying = true;
				this.smoothMs = 0;
				this.set(this.level - 1);
			}
		} else this.smoothMs = 0;
	}

	set(level: number) {
		level = Math.min(Math.max(Math.round(level) || 0, 0), MOTION_LEVELS.length - 1);
		if (level === this.level) return;
		this.level = level;
		this.intervals = [];
		this.onChange?.(level);
	}
}
