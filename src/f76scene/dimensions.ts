// Width, depth and height of the model drawn as drafting dimensions: each on the box edge that
// faces the viewer, moved out from the box with extension lines, picked again every frame so
// the lines stay outside the model while it turns. Screen coordinates in CSS pixels; the viewer
// draws them as SVG, the snapshot onto its canvas.
import * as THREE from 'three';
import { pluralizeRu } from '@/utils';
import { GAME_TO_M } from './format';

export type Pt = [number, number];

export interface Dimension {
	/** the dimension line */
	a: Pt;
	b: Pt;
	/** extension lines, from the box corners to just past the dimension line */
	ext: [Pt, Pt][];
	label: string;
	/** label centre, on the line */
	at: Pt;
}

export type LengthUnit = 'm' | 'foundation' | 'game';
// a C.A.M.P. foundation is 256 units square
const FOUNDATION_M = 256 * GAME_TO_M;
/** across the C.A.M.P. build area: a circle of 1500 units radius */
export const CAMP_AREA_M = 3000 * GAME_TO_M;

/** Metres as on the site: "45 см" under a metre, "1,23 м" above; or foundations, or game units. */
export function formatLength(m: number, unit: LengthUnit = 'm', short = false) {
	if (unit === 'game') {
		const n = Math.max(1, Math.round(m / GAME_TO_M));
		return `${n} ${short ? 'ед.' : pluralizeRu(n, ['единица', 'единицы', 'единиц'])}`;
	}
	if (unit === 'foundation') {
		const raw = m / FOUNDATION_M;
		// rounded before the word is picked, trailing zeros dropped: a foundation is "1 фундамент", not "1,00"
		const f = Math.max(0.01, Number(raw.toFixed(raw < 1 ? 2 : 1)));
		return `${String(f).replace('.', ',')} ${short ? 'фунд.' : pluralizeRu(f, ['фундамент', 'фундамента', 'фундаментов'])}`;
	}
	if (m < 0.995) return `${Math.max(1, Math.round(m * 100))} см`;
	return `${m.toFixed(m < 10 ? 2 : 1).replace('.', ',')} м`;
}

/** shorter on screen, the label would cover the whole line; a long label ("6,4 фундамента") needs more */
const MIN_PX = 72;
const minLinePx = (label: string) => Math.max(MIN_PX, label.length * 7 + 16);

/** how far the dimension lines stand off the box */
const offset = (box: THREE.Box3) => box.getSize(new THREE.Vector3()).toArray().reduce((a, b) => Math.max(a, b)) * 0.07;

/** Corners of everything measureBox can draw, from any angle: the camera fits these. */
export function dimensionCorners(box: THREE.Box3): THREE.Vector3[] {
	const r = offset(box) * 1.25;
	const out: THREE.Vector3[] = [];
	for (const x of [box.min.x - r, box.max.x + r])
		for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z - r, box.max.z + r]) out.push(new THREE.Vector3(x, y, z));
	return out;
}

export function measureBox(box: THREE.Box3, camera: THREE.Camera, w: number, h: number, unit: LengthUnit = 'm'): Dimension[] {
	if (box.isEmpty()) return [];
	const size = box.getSize(new THREE.Vector3());
	const c = box.getCenter(new THREE.Vector3());
	const off = offset(box);
	const v = new THREE.Vector3();
	let behind = false;
	const px = (p: THREE.Vector3): Pt => {
		v.copy(p).project(camera);
		if (v.z > 1 || v.z < -1) behind = true;
		return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
	};
	const { min, max } = box;

	const out: Dimension[] = [];
	// p0..p1 a box edge, dir the way it moves out
	const add = (p0: THREE.Vector3, p1: THREE.Vector3, dir: THREE.Vector3, length: number) => {
		behind = false;
		const q0 = p0.clone().addScaledVector(dir, off);
		const q1 = p1.clone().addScaledVector(dir, off);
		const a = px(q0);
		const b = px(q1);
		const label = formatLength(length, unit);
		if (behind || Math.hypot(b[0] - a[0], b[1] - a[1]) < minLinePx(label)) return;
		const ext: [Pt, Pt][] = [
			[px(p0.clone().addScaledVector(dir, off * 0.25)), px(p0.clone().addScaledVector(dir, off * 1.25))],
			[px(p1.clone().addScaledVector(dir, off * 0.25)), px(p1.clone().addScaledVector(dir, off * 1.25))],
		];
		if (behind) return;
		// as on a drawing: the label breaks the line in its middle
		out.push({ a, b, ext, label, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
	};
	const lower = (e: [THREE.Vector3, THREE.Vector3]) => px(e[0])[1] + px(e[1])[1];
	const midX = (e: [THREE.Vector3, THREE.Vector3]) => px(e[0])[0] + px(e[1])[0];

	// along X and along Z: of the two bottom edges, the one lower on screen (the near one)
	for (const axis of ['x', 'z'] as const) {
		const other = axis === 'x' ? 'z' : 'x';
		const edges = [min[other], max[other]].map((k) => {
			const p0 = new THREE.Vector3(min.x, min.y, min.z);
			const p1 = new THREE.Vector3(min.x, min.y, min.z);
			p0[other] = p1[other] = k;
			p1[axis] = max[axis];
			return [p0, p1] as [THREE.Vector3, THREE.Vector3];
		});
		const e = lower(edges[0]!) >= lower(edges[1]!) ? edges[0]! : edges[1]!;
		const dir = new THREE.Vector3();
		dir[other] = Math.sign(e[0][other] - c[other]) || 1;
		add(e[0], e[1], dir, size[axis]);
	}

	// height: the vertical edge furthest right, moved out along whichever face side shows more
	const verticals = [min.x, max.x].flatMap((x) =>
		[min.z, max.z].map((z) => [new THREE.Vector3(x, min.y, z), new THREE.Vector3(x, max.y, z)] as [THREE.Vector3, THREE.Vector3]),
	);
	const e = verticals.reduce((best, cur) => (midX(cur) > midX(best) ? cur : best));
	const dx = new THREE.Vector3(Math.sign(e[0].x - c.x) || 1, 0, 0);
	const dz = new THREE.Vector3(0, 0, Math.sign(e[0].z - c.z) || 1);
	const shift = (d: THREE.Vector3) => px(e[0].clone().addScaledVector(d, off))[0];
	add(e[0], e[1], shift(dx) >= shift(dz) ? dx : dz, size.y);
	return out;
}

/** Draws the dimensions onto a 2D canvas whose pixels are `scale` CSS pixels each. */
export function drawDimensions(ctx: CanvasRenderingContext2D, dims: Dimension[], scale: number, accent: string, font: string) {
	ctx.save();
	ctx.scale(scale, scale);
	ctx.lineCap = 'round';
	for (const d of dims) {
		ctx.strokeStyle = accent;
		ctx.globalAlpha = 0.55;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (const [p, q] of d.ext) {
			ctx.moveTo(...p);
			ctx.lineTo(...q);
		}
		ctx.stroke();
		ctx.globalAlpha = 1;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(...d.a);
		ctx.lineTo(...d.b);
		ctx.stroke();
		for (const p of [d.a, d.b]) {
			ctx.beginPath();
			ctx.arc(p[0], p[1], 2.5, 0, Math.PI * 2);
			ctx.fillStyle = accent;
			ctx.fill();
		}
	}
	ctx.font = font;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	for (const d of dims) {
		const tw = ctx.measureText(d.label).width;
		const [x, y] = d.at;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
		ctx.beginPath();
		ctx.roundRect(x - tw / 2 - 7, y - 10, tw + 14, 20, 4);
		ctx.fill();
		ctx.fillStyle = '#fff';
		ctx.fillText(d.label, x, y + 0.5);
	}
	ctx.restore();
}
