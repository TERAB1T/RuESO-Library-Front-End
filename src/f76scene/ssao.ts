// Screen-space ambient occlusion for the environment light only. The Blender renders use EEVEE
// with ray tracing and fast GI (scene.py), which darkens the HDRI light in cavities; three has
// nothing like it in WebGL. Opaque meshes render normals + depth, a hemisphere SSAO pass and
// a 4×4 blur follow, and FO76 materials multiply their indirect light by the result.
import * as THREE from 'three';

/** Shared by every FO76 material (materials.ts reads it in its shader patch). */
export const ssaoUniforms = {
	fo76Ssao: { value: null as THREE.Texture | null },
	fo76SsaoTexel: { value: new THREE.Vector2(1, 1) },
	fo76SsaoK: { value: 0 },
};

const KERNEL = 16;

/** Alpha cut of an opaque FO76 material (materials.ts): visible where the alpha is >= 0.5. */
export interface SsaoCut {
	map: THREE.Texture;
	/** FO76_CLIP threshold, -1 without */
	thr: number;
	mul: number;
	/** alpha times vertex alpha */
	vc: boolean;
}

// view normal like MeshNormalMaterial, with the material's alpha cut (materials.ts FO76_CLIP)
const CUT_VS = /* glsl */ `
varying vec3 vN;
varying vec2 vUv;
#ifdef CUT_VC
attribute vec4 color;
varying float vA;
#endif
void main() {
	vN = normalMatrix * normal;
	vUv = uv;
#ifdef CUT_VC
	vA = color.a;
#endif
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;
const CUT_FS = /* glsl */ `
uniform sampler2D map;
uniform float thr;
uniform float mul;
varying vec3 vN;
varying vec2 vUv;
#ifdef CUT_VC
varying float vA;
#endif
void main() {
	float a = texture2D( map, vUv ).a;
#ifdef CUT_VC
	a *= vA;
#endif
	if ( thr >= 0.0 ) a = a > thr ? 1.0 : 0.0;
	if ( a * mul < 0.5 ) discard;
	vec3 n = normalize( vN ) * ( gl_FrontFacing ? 1.0 : -1.0 );
	gl_FragColor = vec4( n * 0.5 + 0.5, 1.0 );
}`;

const VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

const AO_FS = /* glsl */ `
precision highp float;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform mat4 proj;
uniform mat4 projInv;
uniform float radius;
uniform vec3 kernel[ ${KERNEL} ];
in vec2 vUv;
out vec4 outColor;
vec3 viewPos( vec2 uv ) {
	float d = texture( tDepth, uv ).r;
	vec4 p = projInv * vec4( vec3( uv, d ) * 2.0 - 1.0, 1.0 );
	return p.xyz / p.w;
}
void main() {
	float d = texture( tDepth, vUv ).r;
	if ( d >= 1.0 ) { outColor = vec4( 1.0 ); return; }
	vec3 P = viewPos( vUv );
	vec3 N = normalize( texture( tNormal, vUv ).xyz * 2.0 - 1.0 );
	// 4×4 rotation pattern, removed by the blur
	ivec2 c = ivec2( gl_FragCoord.xy ) & 3;
	float a = ( float( c.x + c.y * 4 ) + 0.5 ) * ( 6.2831853 / 16.0 );
	vec3 r = vec3( cos( a ), sin( a ), 0.0 );
	vec3 T = normalize( r - N * dot( r, N ) );
	mat3 tbn = mat3( T, cross( N, T ), N );
	float occ = 0.0;
	for ( int i = 0; i < ${KERNEL}; i ++ ) {
		vec3 S = P + tbn * kernel[ i ] * radius;
		vec4 q = proj * vec4( S, 1.0 );
		vec2 uv = q.xy / q.w * 0.5 + 0.5;
		if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) ) continue;
		float sz = viewPos( uv ).z;
		float range = smoothstep( 0.0, 1.0, radius / max( abs( P.z - sz ), 1e-6 ) );
		occ += ( sz >= S.z + radius * 0.02 ? 1.0 : 0.0 ) * range;
	}
	outColor = vec4( vec3( 1.0 - occ / float( ${KERNEL} ) ), 1.0 );
}`;

const BLUR_FS = /* glsl */ `
precision highp float;
uniform sampler2D tAo;
uniform vec2 texel;
in vec2 vUv;
out vec4 outColor;
void main() {
	float s = 0.0;
	for ( int y = -2; y < 2; y ++ )
		for ( int x = -2; x < 2; x ++ )
			s += texture( tAo, vUv + ( vec2( x, y ) + 0.5 ) * texel ).r;
	outColor = vec4( vec3( s / 16.0 ), 1.0 );
}`;

export class Ssao {
	private normalRT: THREE.WebGLRenderTarget;
	private aoRT: THREE.WebGLRenderTarget;
	private blurRT: THREE.WebGLRenderTarget;
	// per side, as the real material: a culled back face must not occlude either
	private normalMats = {
		[THREE.FrontSide]: new THREE.MeshNormalMaterial({ side: THREE.FrontSide }),
		[THREE.BackSide]: new THREE.MeshNormalMaterial({ side: THREE.BackSide }),
		[THREE.DoubleSide]: new THREE.MeshNormalMaterial({ side: THREE.DoubleSide }),
	};
	private aoMat: THREE.RawShaderMaterial;
	private blurMat: THREE.RawShaderMaterial;
	private quad: THREE.Mesh;
	private quadScene = new THREE.Scene();
	private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	private cutMats = new Map<THREE.Material, THREE.ShaderMaterial>();
	private texel = new THREE.Vector2(1, 1);
	/** occlusion radius in metres (set from the scene size) */
	radius = 0.1;
	/** 0 = off, 1 = full */
	strength = 1;

	constructor() {
		this.normalRT = new THREE.WebGLRenderTarget(1, 1, {
			type: THREE.UnsignedByteType,
			depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
		});
		const rt = () =>
			new THREE.WebGLRenderTarget(1, 1, {
				type: THREE.UnsignedByteType,
				format: THREE.RGBAFormat,
				depthBuffer: false,
				minFilter: THREE.LinearFilter,
				magFilter: THREE.LinearFilter,
			});
		this.aoRT = rt();
		this.blurRT = rt();
		const kernel: THREE.Vector3[] = [];
		for (let i = 0; i < KERNEL; i++) {
			// fixed hemisphere set, denser near the point
			const u = (i + 0.5) / KERNEL;
			const phi = i * 2.399963;
			const z = Math.sqrt(1 - (((i * 7) % KERNEL) + 0.5) / KERNEL);
			const rxy = Math.sqrt(1 - z * z);
			const s = 0.1 + 0.9 * u * u;
			kernel.push(new THREE.Vector3(Math.cos(phi) * rxy * s, Math.sin(phi) * rxy * s, z * s));
		}
		this.aoMat = new THREE.RawShaderMaterial({
			glslVersion: THREE.GLSL3,
			vertexShader: VS,
			fragmentShader: AO_FS,
			uniforms: {
				tNormal: { value: this.normalRT.texture },
				tDepth: { value: this.normalRT.depthTexture },
				proj: { value: new THREE.Matrix4() },
				projInv: { value: new THREE.Matrix4() },
				radius: { value: 0.1 },
				kernel: { value: kernel },
			},
			depthTest: false,
			depthWrite: false,
		});
		this.blurMat = new THREE.RawShaderMaterial({
			glslVersion: THREE.GLSL3,
			vertexShader: VS,
			fragmentShader: BLUR_FS,
			uniforms: { tAo: { value: this.aoRT.texture }, texel: { value: new THREE.Vector2() } },
			depthTest: false,
			depthWrite: false,
		});
		const tri = new THREE.BufferGeometry();
		tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
		this.quad = new THREE.Mesh(tri, this.aoMat);
		this.quad.frustumCulled = false;
		this.quadScene.add(this.quad);
	}

	setSize(w: number, h: number) {
		this.normalRT.setSize(w, h);
		const hw = Math.max(1, Math.round(w / 2));
		const hh = Math.max(1, Math.round(h / 2));
		this.aoRT.setSize(hw, hh);
		this.blurRT.setSize(hw, hh);
		(this.blurMat.uniforms.texel!.value as THREE.Vector2).set(1 / hw, 1 / hh);
		this.texel.set(1 / w, 1 / h);
	}

	private cutMaterial(m: THREE.Material, cut: SsaoCut) {
		let c = this.cutMats.get(m);
		if (!c) {
			c = new THREE.ShaderMaterial({
				vertexShader: CUT_VS,
				fragmentShader: CUT_FS,
				uniforms: { map: { value: cut.map }, thr: { value: cut.thr }, mul: { value: cut.mul } },
				defines: cut.vc ? { CUT_VC: '' } : {},
				side: m.side,
			});
			this.cutMats.set(m, c);
			m.addEventListener('dispose', () => {
				c!.dispose();
				this.cutMats.delete(m);
			});
		}
		return c;
	}

	/** Renders the occlusion of the opaque meshes under root and publishes it to the materials. */
	render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, root: THREE.Object3D | null) {
		if (!root || this.strength <= 0) {
			ssaoUniforms.fo76SsaoK.value = 0;
			return;
		}
		const hidden: THREE.Object3D[] = [];
		const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
		scene.traverse((o) => {
			const m = o as THREE.Mesh;
			if (!m.isMesh || !m.visible) return;
			// opaque FO76 meshes and anything outside the model (the scale figure) occlude
			if (o !== root && isUnder(o, root) && m.userData.fo76Kind !== 'opaque') {
				m.visible = false;
				hidden.push(m);
				return;
			}
			const mat = m.material as THREE.Material;
			const cut = mat.userData?.fo76Cut as SsaoCut | undefined;
			swapped.push([m, m.material]);
			m.material = cut ? this.cutMaterial(mat, cut) : this.normalMats[mat.side];
		});
		const bg = scene.background;
		scene.background = null;
		const shadows = r.shadowMap.enabled;
		r.shadowMap.enabled = false;
		r.setRenderTarget(this.normalRT);
		r.setClearColor(0x8080ff, 1);
		r.clear();
		r.render(scene, camera);
		r.shadowMap.enabled = shadows;
		scene.background = bg;
		for (const m of hidden) m.visible = true;
		for (const [m, mat] of swapped) m.material = mat;

		const u = this.aoMat.uniforms;
		(u.proj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
		(u.projInv!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
		u.radius!.value = this.radius;
		this.quad.material = this.aoMat;
		r.setRenderTarget(this.aoRT);
		r.render(this.quadScene, this.quadCam);
		this.quad.material = this.blurMat;
		r.setRenderTarget(this.blurRT);
		r.render(this.quadScene, this.quadCam);
		r.setRenderTarget(null);
		// shared by every viewer on the page: set right before this viewer draws
		ssaoUniforms.fo76Ssao.value = this.blurRT.texture;
		ssaoUniforms.fo76SsaoTexel.value.copy(this.texel);
		ssaoUniforms.fo76SsaoK.value = this.strength;
	}

	dispose() {
		this.normalRT.depthTexture?.dispose();
		this.normalRT.dispose();
		this.aoRT.dispose();
		this.blurRT.dispose();
		for (const n of Object.values(this.normalMats)) n.dispose();
		for (const c of this.cutMats.values()) c.dispose();
		this.cutMats.clear();
		this.aoMat.dispose();
		this.blurMat.dispose();
		this.quad.geometry.dispose();
	}
}

function isUnder(o: THREE.Object3D, root: THREE.Object3D) {
	for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true;
	return false;
}
