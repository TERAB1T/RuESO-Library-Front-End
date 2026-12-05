// Scene graph from a SceneSource: meshes with FO76 materials, ESM lights, TRNS rotation.
// Coordinates: the file is (X right, Y up, Z −forward) in metres = three world;
// the game is (X right, Y forward, Z up): game (x, y, z) = file (x, −z, y).
import * as THREE from 'three';
import { GAME_TO_M, type LightRecord, type NodeRecord } from './format';
import { bakeBillboard, billboardGroup, type BillboardState } from './billboard';
import { EXCLUDED_LIGHTS, fallbackTransform } from './exceptions';
import { buildMaterial, srgbToLinear, type BuiltMaterial } from './materials';
import type { SceneSource } from './source';
import { debug, tune } from './tune';

// config.py: lights from the ESM
const LIGHT_ENERGY_K = 0.57;
const LIGHT_SPOT_BLEND = 0.15;
const LIGHT_SPOT_ENERGY = 1.0;
// three point light (cd) = Blender power / 4π: both give a white diffuse P / (4π² d²)
const BLENDER_W_TO_CD = 1 / (4 * Math.PI);

export interface BuiltScene {
	root: THREE.Group;
	/** World-space corners of each mesh's own box (camera.py frames these, not a world AABB) */
	corners: THREE.Vector3[];
	/** Vertices thinned to one per grid cell: frame() centres the silhouette on these. Box corners
	 *  overshoot slanted and round parts, and such models sat off centre (freight wagon 0x005a1c52). */
	points: THREE.Vector3[];
	/** NiBillboardNode groups; studio.ts turns them to the camera before each frame */
	billboards: THREE.Group[];
	/** Exact box of the model's solid parts, for the dimensions: no glows, decals or billboards */
	box: THREE.Box3;
	/** Preview rotation TRNS. The model stays as in the game (orbiting keeps its real up axis);
	 *  the viewer turns the camera and studio by the inverse to get the Blender framing. */
	view: THREE.Matrix4;
	stats: { nodes: number; materials: number; triangles: number; lights: number };
	dispose(): void;
}

export interface BuildOptions {
	onProgress?: (done: number, total: number) => void;
	/** Place lights from the scene (ESM and NIF); off = studio only */
	sceneLights?: boolean;
}

export async function buildScene(src: SceneSource, opt: BuildOptions = {}): Promise<BuiltScene> {
	const j = src.json;
	const formId = src.id.toLowerCase();
	const root = new THREE.Group();
	root.name = 'fo76scene';

	// vertex colours change the material (vertex colour paths), so key by both
	const matKeys = new Map<string, Promise<BuiltMaterial | null>>();
	const geoms = new Map<number, THREE.BufferGeometry>();
	const geometry = (i: number) => {
		let g = geoms.get(i);
		if (!g) {
			const a = src.mesh(i);
			g = new THREE.BufferGeometry();
			g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
			g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
			g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
			if (a.color) g.setAttribute('color', new THREE.BufferAttribute(a.color, 4));
			g.setIndex(new THREE.BufferAttribute(a.index, 1));
			addTangents(g);
			g.computeBoundingBox();
			g.computeBoundingSphere();
			geoms.set(i, g);
		}
		return g;
	};
	const material = (mi: number, hasColors: boolean) => {
		const key = `${mi}|${hasColors}`;
		let p = matKeys.get(key);
		if (!p) {
			const md = j.materials[mi]!;
			const repeat = md.flags.tileU !== false || md.flags.tileV !== false;
			p = buildMaterial(md, {
				formId,
				hasColors,
				isTree: !!md.flags.isTree,
				texture: (ti, role, slot) => src.texture(ti, { role, repeat, slot }),
			});
			matKeys.set(key, p);
		}
		return p;
	};

	// a muzzle flash shows in the game only at the shot; standing, it hid the model and pulled
	// the framing up (artillery 0x003381a9, the only one in the C.A.M.P. export)
	const shown = (n: NodeRecord) => !/muzzleflash/i.test(n.name ?? '');
	const nodes = j.nodes.filter(
		(n) => n.mesh >= 0 && n.mesh < j.meshes.length && !debug.hide.has(n.material) && shown(n),
	);
	let done = 0;
	const built = await Promise.all(
		nodes.map(async (n) => {
			const hasColors = !!j.meshes[n.mesh]!.hasColors;
			const m = j.materials[n.material] ? await material(n.material, hasColors) : null;
			opt.onProgress?.(++done, nodes.length);
			return m;
		}),
	);

	const corners: THREE.Vector3[] = [];
	const nodeMeshes: THREE.Mesh[][] = [];
	let triangles = 0;
	nodes.forEach((n, k) => {
		const bm = built[k];
		if (bm === null || bm === undefined) {
			if (!j.materials[n.material]) console.warn('node without material', n);
			return;
		}
		const g = geometry(n.mesh);
		triangles += (g.index?.count ?? 0) / 3;
		bm.passes.forEach((mat, pass) => {
			const mesh = new THREE.Mesh(g, mat);
			mesh.name = n.name ?? `node${k}`;
			mesh.castShadow = pass === 0 && bm.castShadow;
			mesh.receiveShadow = true;
			if (bm.depthMaterial) mesh.customDepthMaterial = bm.depthMaterial;
			// glass: the background multiply must land before its colour
			if (bm.kind === 'glass') mesh.renderOrder = pass;
			// transparent sort key (studio.ts): scene order, glass passes back to back
			mesh.userData.fo76Order = k * 2 + pass;
			mesh.userData.fo76Kind = bm.kind;
			root.add(mesh);
			(nodeMeshes[k] ??= []).push(mesh);
		});
	});

	let lights = 0;
	if (opt.sceneLights !== false && !EXCLUDED_LIGHTS.has(formId)) {
		const positions = (i: number) => (geoms.get(i)?.attributes.position?.array as Float32Array | undefined) ?? src.mesh(i).position;
		const pts = gamePoints(
			positions,
			nodes.map((n) => n.mesh),
		);
		for (const l of j.lights ?? []) {
			const light = makeLight(l, pts);
			if (light) {
				root.add(light);
				if ((light as THREE.SpotLight).target) root.add((light as THREE.SpotLight).target);
				lights++;
			}
		}
		await Promise.all(
			root.children.map(async (o) => {
				const g = o.userData.fo76Gobo as GoboSpot | undefined;
				if (g) g.map = await src.gobo(g.path);
			}),
		);
	}

	// after the lights: they read the vertices as exported, the bake moves them into the node frame
	const billboards: THREE.Group[] = [];
	const baked = new Map<number, BillboardState | null>();
	nodes.forEach((n, k) => {
		const bb = j.meshes[n.mesh]?.billboard;
		const meshes = nodeMeshes[k];
		if (!bb || !meshes) return;
		if (!baked.has(n.mesh)) baked.set(n.mesh, bakeBillboard(geometry(n.mesh), bb));
		const s = baked.get(n.mesh);
		if (!s) return;
		const grp = billboardGroup(s);
		root.add(grp);
		for (const m of meshes) grp.add(m);
		billboards.push(grp);
	});

	const view = trnsMatrix(j.transform, formId, !!j.npc);
	root.updateMatrixWorld(true);
	root.traverse((o) => {
		const m = o as THREE.Mesh;
		const b = m.isMesh ? m.geometry.boundingBox : null;
		if (!b) return;
		for (let i = 0; i < 8; i++)
			corners.push(
				new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(
					m.matrixWorld,
				),
			);
	});

	const box = new THREE.Box3();
	const inBillboard = new Set(billboards.flatMap((g) => g.children));
	root.traverse((o) => {
		const m = o as THREE.Mesh;
		const kind = m.userData.fo76Kind as string | undefined;
		if (!m.isMesh || kind === 'additive' || kind === 'multiply' || inBillboard.has(m)) return;
		const pos = m.geometry.attributes.position as THREE.BufferAttribute;
		const v = new THREE.Vector3();
		for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
	});

	const points: THREE.Vector3[] = [];
	if (corners.length) {
		const cell = new THREE.Box3().setFromPoints(corners).getSize(new THREE.Vector3()).toArray().reduce((a, b) => Math.max(a, b)) / 64 || 1;
		const seen = new Set<string>();
		const geomsSeen = new Set<string>();
		const v = new THREE.Vector3();
		root.traverse((o) => {
			const m = o as THREE.Mesh;
			const pos = m.isMesh ? (m.geometry.attributes.position as THREE.BufferAttribute | undefined) : undefined;
			if (!pos) return;
			// the passes of one node share geometry and place
			const gk = m.geometry.uuid + m.matrixWorld.elements.join(',');
			if (geomsSeen.has(gk)) return;
			geomsSeen.add(gk);
			for (let i = 0; i < pos.count; i++) {
				v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
				const key = `${Math.floor(v.x / cell)},${Math.floor(v.y / cell)},${Math.floor(v.z / cell)}`;
				if (seen.has(key)) continue;
				seen.add(key);
				points.push(v.clone());
			}
		});
	}

	return {
		root,
		corners,
		points,
		billboards,
		box,
		view,
		stats: { nodes: nodes.length, materials: j.materials.length, triangles, lights },
		dispose() {
			for (const g of geoms.values()) g.dispose();
			root.traverse((o) => {
				const m = o as THREE.Mesh;
				if (!m.isMesh) return;
				const mats = Array.isArray(m.material) ? m.material : [m.material];
				for (const x of mats) x.dispose();
				m.customDepthMaterial?.dispose();
			});
			src.dispose();
		},
	};
}

// Preview rotation TRNS as camera.py applies it (nif_rotation_matrix in game coordinates),
// carried into three by conjugation with game -> file.
function trnsMatrix(transform: number[] | undefined, formId: string, npc: boolean): THREE.Matrix4 {
	let trns = transform ?? [0, 0, 0];
	if (!trns.some((v) => Math.abs(v) > 1e-6)) trns = fallbackTransform(formId) ?? trns;
	if (!trns.some((v) => Math.abs(v) > 1e-6) && npc) trns = [0, 0, Math.PI];
	if (!trns.some((v) => Math.abs(v) > 1e-6)) return new THREE.Matrix4();
	const [rx, ry, rz] = trns as [number, number, number];
	const sx = Math.sin(rx),
		cx = Math.cos(rx),
		sy = Math.sin(ry),
		cy = Math.cos(ry),
		sz = Math.sin(rz),
		cz = Math.cos(rz);
	const R = new THREE.Matrix4().set(
		cy * cz,
		cy * sz,
		-sy,
		0,
		sx * sy * cz - cx * sz,
		sx * sy * sz + cx * cz,
		sx * cy,
		0,
		cx * sy * cz + sx * sz,
		cx * sy * sz - sx * cz,
		cx * cy,
		0,
		0,
		0,
		0,
		1,
	);
	const C = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
	const Ci = C.clone().transpose();
	return C.multiply(R).multiply(Ci);
}

/** Vertices of all meshes in game coordinates (scene.py _scene_points_game). */
function gamePoints(positions: (mesh: number) => Float32Array, meshes: number[]): Float32Array {
	const seen = new Set<number>();
	const parts: Float32Array[] = [];
	for (const i of meshes) {
		if (seen.has(i)) continue;
		seen.add(i);
		parts.push(positions(i));
	}
	const n = parts.reduce((s, p) => s + p.length, 0);
	const out = new Float32Array(n);
	let o = 0;
	for (const p of parts) {
		for (let k = 0; k < p.length; k += 3) {
			out[o++] = p[k]!;
			out[o++] = -p[k + 2]!;
			out[o++] = p[k + 1]!;
		}
	}
	return out;
}

const gameToFile = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

/**
 * Per-vertex tangents for the normal maps. Without them three.js builds the frame from screen
 * derivatives, constant over a triangle: on curved low-poly parts with stretched UVs the lighting
 * showed the triangles (the CRT bezel of 0x006c3eab). Blender uses per-vertex tangents too.
 * A vertex with degenerate UVs gets no tangent (~0.3% of them); any one across the normal keeps
 * the shader's normalize() off zero.
 */
function addTangents(g: THREE.BufferGeometry) {
	g.computeTangents();
	const t = g.getAttribute('tangent').array as Float32Array;
	const n = g.getAttribute('normal').array as Float32Array;
	for (let i = 0, j = 0; i < t.length; i += 4, j += 3) {
		if (t[i]! * t[i]! + t[i + 1]! * t[i + 1]! + t[i + 2]! * t[i + 2]! > 0.25) continue;
		const nx = n[j]!, ny = n[j + 1]!, nz = n[j + 2]!;
		// cross(normal, axis least aligned with it)
		const [x, y, z] = Math.abs(nx) < 0.9 ? [0, nz, -ny] : [-nz, 0, nx];
		const l = Math.hypot(x, y, z) || 1;
		t[i] = x / l;
		t[i + 1] = y / l;
		t[i + 2] = z / l;
		t[i + 3] = 1;
	}
}

function makeLight(l: LightRecord, pts: Float32Array): THREE.Light | null {
	const color = new THREE.Color(srgbToLinear(l.r), srgbToLinear(l.g), srgbToLinear(l.b));
	const g = l.ligh;
	const flags = g?.flags ?? 0;
	const isSpot = !!(flags & 0x4400);
	let energy = l.dimmer;
	let cutoff = 0;
	let spotAngle = 0;
	let spotBlend = LIGHT_SPOT_BLEND;
	let goboEnergy = 0;
	if (g) {
		const near = (g.nearClip ?? 0) * GAME_TO_M;
		const fexp = g.falloffExp ?? 1;
		if (fexp <= 4) {
			// DFLight: E = (1 / max(NearClip, d))^FalloffExp, fitted over all lit geometry
			const dd = geomDists(l, pts);
			if (dd) {
				let s = 0;
				for (const d of dd) s += Math.log(Math.pow(1 / Math.max(d, Math.max(near, 1e-3)), fexp) * d * d);
				energy = LIGHT_ENERGY_K * Math.exp(s / dd.length) * 4 * Math.PI * Math.PI;
			}
		}
		if ((g.radius ?? 0) > 0) cutoff = g.radius! * GAME_TO_M;
		if (isSpot) {
			spotAngle = (Math.min(Math.max(g.fov ?? 90, 1), 180) * Math.PI) / 180;
			energy *= LIGHT_SPOT_ENERGY;
			goboEnergy = energy;
			if (g.goboRadial) {
				const fit = fitGoboSpot(g.goboRadial, g.fov ?? 90);
				if (fit) {
					spotAngle = Math.min(fit[0], Math.PI);
					spotBlend = fit[1];
					energy *= fit[2];
				}
			}
		}
	}
	const pos = gameToFile(l.x, l.y, l.z);
	const intensity = energy * BLENDER_W_TO_CD * tune.sceneLight;
	let light: THREE.PointLight | THREE.SpotLight;
	if (isSpot && g?.axes) {
		// Blender's blend is a share of (1 − cos α) in cosine space; three's penumbra is a share of the angle
		const half = spotAngle / 2;
		const ca = Math.cos(half);
		const inner = Math.acos(Math.min(ca + (1 - ca) * spotBlend, 1));
		const penumbra = half > 0 ? 1 - inner / half : 0;
		const s = new THREE.SpotLight(color, intensity, cutoff, half, penumbra, 2);
		const ax = g.axes;
		const dir = gameToFile(ax[0]!, ax[1]!, ax[2]!);
		s.position.copy(pos);
		s.target.position.copy(pos).add(dir);
		if (g.gobo && ax.length >= 9)
			s.userData.fo76Gobo = goboFrame(g.gobo, ax, false, spotAngleFull(g.fov), goboEnergy * BLENDER_W_TO_CD * tune.sceneLight);
		light = s;
	} else {
		light = new THREE.PointLight(color, intensity, cutoff, 2);
		light.position.copy(pos);
		if (g?.gobo && g.axes && g.axes.length >= 9) light.userData.fo76Gobo = goboFrame(g.gobo, g.axes, true, 0, intensity);
	}
	light.castShadow = false;
	light.userData.fo76SceneLight = true;
	light.userData.fo76Shadow = !!g && !!(flags & 0x1c00);
	return light;
}

const spotAngleFull = (fov?: number) => (Math.min(Math.max(fov ?? 90, 1), 180) * Math.PI) / 180;

function goboFrame(path: string, ax: number[], omni: boolean, angle: number, intensity: number): GoboSpot {
	const fwd = gameToFile(ax[0]!, ax[1]!, ax[2]!).normalize();
	// the game's up (Z), or its Y for a lamp pointing straight up or down
	const ref = Math.abs(ax[2]!) > 0.999 ? gameToFile(0, 1, 0) : gameToFile(0, 0, 1);
	const right = ref.addScaledVector(fwd, -ref.dot(fwd)).normalize();
	return {
		path,
		map: null,
		omni,
		fwd,
		up: right.clone().cross(fwd),
		right,
		tanHalf: omni ? 0 : Math.tan(Math.min(angle, Math.PI * 0.98) / 2),
		intensity,
	};
}

/**
 * A spot light's gobo as the floor projects it (contactShadow.ts). The lamp's own light on the
 * model keeps the cone fitted to the gobo's radial profile. The picture's u axis follows the
 * game's up projected across the beam (its Y for a lamp pointing straight down), not the lamp
 * node's roll: so both jack-o'-lantern faces (0x0079877d, 0x005831c9) stand upright, and the
 * moths of the smoke machine 0x0054a931 lie wings toward its panel, as in an in-game top view.
 *
 * An omni lamp's gobo is a dual paraboloid, two square halves one above the other: the top one
 * looks along fwd (the first axis row), the bottom one against it. Read off the ceiling fan
 * 0x0050e51a, whose first row points up and whose top half holds the blades' cross (the bulb
 * hangs under them) over a blank bottom one. The pattern's turn inside a half follows the spot
 * rule; not checked against the game.
 */
export interface GoboSpot {
	path: string;
	map: THREE.Texture | null;
	/** omni: dual paraboloid, no cone */
	omni: boolean;
	fwd: THREE.Vector3;
	right: THREE.Vector3;
	up: THREE.Vector3;
	tanHalf: number;
	/** candela on the axis, before the radial fit (the picture carries the falloff) */
	intensity: number;
}

function geomDists(l: LightRecord, pts: Float32Array): number[] | null {
	const g = l.ligh!;
	const R = (g.radius ?? 0) * GAME_TO_M;
	const isSpot = !!(g.flags & 0x4400);
	let ax: number[] | null = null;
	let cosHalf = 0;
	if (isSpot && g.axes) {
		ax = g.axes.slice(0, 3);
		cosHalf = Math.cos(((Math.min(g.fov ?? 90, 179) * Math.PI) / 180) * 0.5);
	}
	const out: number[] = [];
	for (let k = 0; k < pts.length; k += 3) {
		const dx = pts[k]! - l.x,
			dy = pts[k + 1]! - l.y,
			dz = pts[k + 2]! - l.z;
		const r = Math.hypot(dx, dy, dz);
		if (!(r > 0.15 && r < R)) continue;
		if (ax && dx * ax[0]! + dy * ax[1]! + dz * ax[2]! <= cosHalf * r) continue;
		out.push(r);
	}
	return out.length >= 10 ? out : null;
}

/** scene._fit_gobo_spot: EEVEE cone fitted to the gobo's radial profile -> (2α, blend, A). */
function fitGoboSpot(profile: number[], fovDeg: number): [number, number, number] | null {
	const t = Math.tan(((Math.min(Math.max(fovDeg, 1), 179) * Math.PI) / 180) * 0.5);
	const rs = profile.map((_, k) => (k + 0.5) / 16);
	const th = rs.map((r) => Math.atan(r * t));
	let best: [number, number, number, number] | null = null;
	for (let ai = 4; ai < 180; ai++) {
		const al = (ai * 0.5 * Math.PI) / 180;
		const ca = Math.cos(al);
		for (let bi = 1; bi <= 50; bi++) {
			const b = bi * 0.02;
			const den = Math.max((1 - ca) * b, 1e-6);
			const m = th.map((x) => {
				const v = Math.min(Math.max((Math.cos(x) - ca) / den, 0), 1);
				return v * v * (3 - 2 * v);
			});
			let sw = 0;
			for (let i = 0; i < rs.length; i++) sw += rs[i]! * m[i]! * m[i]!;
			if (sw <= 0) continue;
			let A = 0;
			for (let i = 0; i < rs.length; i++) A += rs[i]! * m[i]! * profile[i]!;
			A /= sw;
			let err = 0;
			for (let i = 0; i < rs.length; i++) err += rs[i]! * (A * m[i]! - profile[i]!) ** 2;
			if (!best || err < best[0]) best = [err, 2 * al, b, A];
		}
	}
	return best ? [best[1], best[2], best[3]] : null;
}
