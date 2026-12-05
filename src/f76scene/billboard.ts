// Meshes under a NiBillboardNode turn to the camera, as the Blender importer does it
// (fo76utils/fo76import/billboard.py, constraint method). The export gives each such mesh the
// node's mode, its point and its local axes (metres, the vertices' coordinates):
//   0, 2, 3, 4  card in the node's XY plane, Z faces the viewer (NifSkope BillboardNode::viewTrans);
//               0/2 FACE_CAMERA (parallel to the view), 3/4 FACE_CENTER (at the camera point);
//               "rigid" 2/4 keep Y along the camera's up, "always" 0/3 turn the least;
//   1           ROTATE_ABOUT_UP: long effects along Y, turn about Y, Z faces the camera;
//   5           BSROTATE_ABOUT_UP: flame tongues in XZ, turn about Z, Y faces the camera.
// The side that faces the camera follows the mesh's mean normal, so a one-sided card never
// shows its back.
import * as THREE from 'three';

export interface BillboardRecord {
	mode: number;
	pivot: [number, number, number];
	/** the node's three axes, one after another, with their scale */
	axes: number[];
}

export interface BillboardState {
	mode: number;
	/** axis that faces the camera, axis kept fixed (or -1) */
	face: number;
	lock: number;
	sign: number;
	pivot: THREE.Vector3;
	/** unit axes of the node at rest */
	axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
	lengths: [number, number, number];
}

/** Moves the geometry into the node's frame (once per geometry) and returns the node's state;
 *  null when its axes are degenerate (the mesh then stays as exported). */
export function bakeBillboard(g: THREE.BufferGeometry, bb: BillboardRecord): BillboardState | null {
	const cols = [0, 1, 2].map((i) => new THREE.Vector3().fromArray(bb.axes, i * 3));
	const lengths = cols.map((c) => c.length()) as [number, number, number];
	if (Math.abs(cols[0]!.dot(new THREE.Vector3().crossVectors(cols[1]!, cols[2]!))) < 1e-12) return null;
	const axes = cols.map((c) => c.clone().normalize()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
	const pivot = new THREE.Vector3(...bb.pivot);
	const Binv = new THREE.Matrix4()
		.makeBasis(...axes)
		.scale(new THREE.Vector3(...lengths))
		.setPosition(pivot)
		.invert();
	const Ut = new THREE.Matrix4().makeBasis(...axes).transpose();
	const v = new THREE.Vector3();
	const pos = g.attributes.position as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) {
		v.fromBufferAttribute(pos, i).applyMatrix4(Binv);
		pos.setXYZ(i, v.x, v.y, v.z);
	}
	pos.needsUpdate = true;
	const sum = new THREE.Vector3();
	const nrm = g.attributes.normal as THREE.BufferAttribute | undefined;
	if (nrm) {
		for (let i = 0; i < nrm.count; i++) {
			v.fromBufferAttribute(nrm, i).transformDirection(Ut);
			nrm.setXYZ(i, v.x, v.y, v.z);
			sum.add(v);
		}
		nrm.needsUpdate = true;
	}
	g.computeBoundingBox();
	g.computeBoundingSphere();
	const [face, lock] = bb.mode === 1 ? [2, 1] : bb.mode === 5 ? [1, 2] : [2, -1];
	return { mode: bb.mode, face, lock, sign: sum.getComponent(face) < 0 ? -1 : 1, pivot, axes, lengths };
}

/** The node as a group for the baked meshes, at rest until updateBillboards turns it. */
export function billboardGroup(s: BillboardState) {
	const group = new THREE.Group();
	group.name = 'billboard';
	group.matrixAutoUpdate = false;
	group.matrix
		.makeBasis(...s.axes.map((a, i) => a.clone().multiplyScalar(s.lengths[i]!)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])
		.setPosition(s.pivot);
	group.userData.fo76Billboard = s;
	return group;
}

const camPos = new THREE.Vector3();
const camUp = new THREE.Vector3();
const camBack = new THREE.Vector3();
const f = new THREE.Vector3();
const tmp = new THREE.Vector3();
const q = new THREE.Quaternion();

/** Turns every billboard of the list to the camera; the groups sit directly in the scene root,
 *  whose world matrix is the identity (the camera moves, never the model). */
export function updateBillboards(groups: THREE.Group[], camera: THREE.Camera) {
	if (!groups.length) return;
	camera.updateMatrixWorld();
	camPos.setFromMatrixPosition(camera.matrixWorld);
	camUp.set(0, 1, 0).transformDirection(camera.matrixWorld);
	camBack.set(0, 0, 1).transformDirection(camera.matrixWorld);
	for (const grp of groups) {
		const s = grp.userData.fo76Billboard as BillboardState;
		if (s.mode === 1 || s.mode === 3 || s.mode === 4 || s.mode === 5) f.copy(camPos).sub(s.pivot).normalize();
		else f.copy(camBack);
		f.multiplyScalar(s.sign);
		const c = s.axes.map((a) => a.clone()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
		if (s.lock >= 0) {
			const a = c[s.lock]!;
			const d = tmp.copy(f).addScaledVector(a, -f.dot(a));
			if (d.lengthSq() < 1e-12) continue;
			c[s.face] = d.clone().normalize();
			c[0] = new THREE.Vector3().crossVectors(c[1], c[2]);
		} else if (s.mode === 2 || s.mode === 4) {
			const up = tmp.copy(camUp).addScaledVector(f, -camUp.dot(f));
			if (up.lengthSq() < 1e-12) up.copy(c[1]).addScaledVector(f, -c[1].dot(f));
			up.normalize();
			c[1] = up.clone();
			c[2] = f.clone();
			c[0] = new THREE.Vector3().crossVectors(c[1], c[2]);
		} else {
			q.setFromUnitVectors(c[2], f);
			for (const v of c) v.applyQuaternion(q);
		}
		grp.matrix
			.makeBasis(c[0].multiplyScalar(s.lengths[0]), c[1].multiplyScalar(s.lengths[1]), c[2].multiplyScalar(s.lengths[2]))
			.setPosition(s.pivot);
		grp.matrixWorldNeedsUpdate = true;
	}
}
