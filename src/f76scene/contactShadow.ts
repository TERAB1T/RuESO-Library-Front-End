// The floor under the model: a soft pool slightly lighter than the background, fading into it,
// with a contact shadow as product viewers make it (three.js contact shadows, <model-viewer>
// shadow-intensity): the shadow casters seen from below by an orthographic camera, darker the
// nearer they are to the floor, blurred. On the site's near-black background a shadow alone has
// nothing to darken; the pool gives it a surface. Independent of the studio lights: their spot
// cones follow the view and only cover the model, so their own shadows on a floor would be cut
// off and move with the camera.
// Baked once per scene (and when the person beside it comes or goes); costs nothing per frame.
import * as THREE from 'three';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';

const RES = 512;
const DARKNESS = 1.6;
const SHADOW_OPACITY = 0.85;
const BLUR = 2.5;
/** the pool's centre relative to the background (linear) */
const POOL_GAIN = 2.2;

/** the floor takes at most this many gobo spots (a scene has up to two) */
const MAX_GOBOS = 4;
/** grey of the floor where a lamp lights it */
const FLOOR_ALBEDO = 0.35;
// The lamps' energy is fitted to the model's own surfaces; on the floor at full strength the
// moths of 0x0054a931 burnt white and the gobo's dark disc showed. In the game they are faint.
const GOBO_GAIN = 0.07;

export interface FloorGobo {
	map: THREE.Texture;
	/** dual paraboloid (an omni lamp): top half along fwd, bottom half against it */
	omni: boolean;
	position: THREE.Vector3;
	fwd: THREE.Vector3;
	right: THREE.Vector3;
	up: THREE.Vector3;
	tanHalf: number;
	/** colour times candela (linear) */
	color: THREE.Color;
	/** range, 0 = none */
	cutoff: number;
}

const FLOOR_VS = /* glsl */ `
varying vec2 vXZ;
varying vec3 vW;
void main() {
	vec4 w = modelMatrix * vec4( position, 1.0 );
	vXZ = w.xz;
	vW = w.xyz;
	gl_Position = projectionMatrix * viewMatrix * w;
}`;
// premultiplied: what lies behind keeps (1 - pool) * (1 - shadow), so the shadow also darkens
// the background past the pool's edge
const FLOOR_FS = /* glsl */ `
uniform sampler2D tShadow;
uniform vec4 shadowRect;
uniform vec3 poolColor;
uniform vec2 centre;
uniform vec2 poolRadius;
uniform float shadowOpacity;
// 1: no floor, only its shadow (the transparent snapshot)
uniform float cutout;
varying vec2 vXZ;
varying vec3 vW;
#if GOBOS > 0
struct Gobo { vec3 position; vec3 fwd; vec3 right; vec3 up; float tanHalf; vec3 color; float cutoff; float omni; };
uniform Gobo gobos[ GOBOS ];
uniform sampler2D goboMaps[ GOBOS ];
uniform float floorAlbedo;
uniform vec2 lightFade;
// a projector: the picture across the frustum, upright (image top = up), lit as three lights
// a Lambert floor (inverse square with the cutoff window). An omni lamp: a dual paraboloid,
// the back half's v mirrored so that the halves meet at their rims.
vec3 goboLight( Gobo g, sampler2D map ) {
	vec3 d = vW - g.position;
	float dist = length( d );
	vec2 uv;
	if ( g.omni > 0.5 ) {
		vec3 n = d / max( dist, 1e-6 );
		float z = dot( n, g.fwd );
		float back = z < 0.0 ? 1.0 : 0.0;
		uv = vec2( dot( n, g.right ), ( back > 0.5 ? 1.0 : -1.0 ) * dot( n, g.up ) ) / ( 1.0 + abs( z ) ) * 0.5 + 0.5;
		uv.y = ( uv.y + back ) * 0.5;
	} else {
		float z = dot( d, g.fwd );
		if ( z <= 0.0 ) return vec3( 0.0 );
		uv = vec2( dot( d, g.right ), -dot( d, g.up ) ) / ( z * g.tanHalf ) * 0.5 + 0.5;
		if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) ) return vec3( 0.0 );
	}
	float cosF = max( -d.y / dist, 0.0 );
	float att = 1.0 / max( dist * dist, 1e-4 );
	if ( g.cutoff > 0.0 ) att *= pow( clamp( 1.0 - pow( dist / g.cutoff, 4.0 ), 0.0, 1.0 ), 2.0 );
	return texture2D( map, uv ).rgb * g.color * ( att * cosF * floorAlbedo / 3.14159265 );
}
#endif
void main() {
	vec2 st = ( vXZ - shadowRect.xy ) / shadowRect.zw + 0.5;
	float k = all( greaterThan( st, vec2( 0.0 ) ) ) && all( lessThan( st, vec2( 1.0 ) ) )
		? clamp( texture2D( tShadow, st ).a, 0.0, 1.0 ) * shadowOpacity : 0.0;
	float p = 1.0 - smoothstep( poolRadius.x, poolRadius.y, distance( vXZ, centre ) );
	p *= p * ( 1.0 - cutout );
	vec3 lit = vec3( 0.0 );
#if GOBOS > 0
	GOBO_SUM
	lit *= ( 1.0 - smoothstep( lightFade.x, lightFade.y, distance( vXZ, centre ) ) ) * ( 1.0 - cutout );
#endif
	// the lamp's light adds to what is behind; the casters' shadow takes it away as well
	gl_FragColor = vec4( ( poolColor * p + lit ) * ( 1.0 - k ), 1.0 - ( 1.0 - p ) * ( 1.0 - k ) );
}`;

export class ContactShadow {
	readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private rt = new THREE.WebGLRenderTarget(RES, RES);
	private rtBlur = new THREE.WebGLRenderTarget(RES, RES);
	private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	private depth = new THREE.MeshDepthMaterial();
	private blurH = new THREE.ShaderMaterial(HorizontalBlurShader);
	private blurV = new THREE.ShaderMaterial(VerticalBlurShader);
	private blurPlane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
	private blurScene = new THREE.Scene();
	private blurCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

	constructor() {
		this.rt.texture.generateMipmaps = false;
		this.rtBlur.texture.generateMipmaps = false;
		this.plane = new THREE.Mesh(
			new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
			new THREE.ShaderMaterial({
				vertexShader: FLOOR_VS,
				fragmentShader: FLOOR_FS,
				uniforms: {
					tShadow: { value: this.rt.texture },
					shadowRect: { value: new THREE.Vector4() },
					poolColor: { value: new THREE.Color() },
					centre: { value: new THREE.Vector2() },
					poolRadius: { value: new THREE.Vector2(0, 1) },
					shadowOpacity: { value: SHADOW_OPACITY },
					cutout: { value: 0 },
					gobos: { value: [] },
					goboMaps: { value: [] },
					floorAlbedo: { value: FLOOR_ALBEDO * GOBO_GAIN },
					lightFade: { value: new THREE.Vector2(0, 1) },
				},
				defines: { GOBOS: 0 },
				transparent: true,
				premultipliedAlpha: true,
				depthWrite: false,
			}),
		);
		// before the model's glass and glows, which are transparent too
		this.plane.renderOrder = -1;
		this.plane.visible = false;
		this.plane.name = 'floor';
		this.depth.depthTest = false;
		this.depth.depthWrite = false;
		this.depth.onBeforeCompile = (sh) => {
			sh.uniforms.darkness = { value: DARKNESS };
			// appended as the last statement of main: whatever the depth packing wrote, the
			// output is darkness in alpha
			const end = sh.fragmentShader.lastIndexOf('}');
			sh.fragmentShader =
				'uniform float darkness;\n' +
				sh.fragmentShader.slice(0, end) +
				'\tgl_FragColor = vec4( vec3( 0.0 ), ( 1.0 - fragCoordZ ) * darkness );\n}\n';
		};
		this.blurPlane.frustumCulled = false;
		// inside the blur camera's near..far, not on its near plane
		this.blurPlane.position.z = -0.5;
		this.blurScene.add(this.blurPlane);
	}

	/** The background as the HDR pass clears to it (linear); the pool is a little lighter. */
	setBackground(linear: THREE.Color) {
		(this.plane.material.uniforms.poolColor!.value as THREE.Color).copy(linear).multiplyScalar(POOL_GAIN);
	}

	/**
	 * The contact shadow on or off; the pool stays. Off is the viewer's default since 2026-12-05:
	 * the shadow looked poor, and models whose lowest point is a stray part (a hose end) hovered
	 * over it.
	 */
	setShadow(on: boolean) {
		this.shadow = on;
		this.plane.material.uniforms.shadowOpacity!.value = on ? SHADOW_OPACITY : 0;
	}
	private shadow = true;
	get shadowOn() {
		return this.shadow;
	}

	/** Only the shadow, no floor: for a picture on a transparent background. */
	setCutout(on: boolean) {
		this.plane.material.uniforms.cutout!.value = on ? 1 : 0;
	}

	/** The scene's gobo spots that shine on the floor (none: the lamps are off). */
	setGobos(list: FloorGobo[]) {
		const gs = list.slice(0, MAX_GOBOS);
		const m = this.plane.material;
		m.uniforms.gobos!.value = gs.map((g) => ({
			position: g.position,
			fwd: g.fwd,
			right: g.right,
			up: g.up,
			tanHalf: g.tanHalf,
			color: g.color,
			cutoff: g.cutoff,
			omni: g.omni ? 1 : 0,
		}));
		m.uniforms.goboMaps!.value = gs.map((g) => g.map);
		if (m.defines.GOBOS !== gs.length) {
			// sampler arrays take constant indices only: one line per gobo
			m.defines.GOBOS = gs.length;
			m.fragmentShader = FLOOR_FS.replace(
				'GOBO_SUM',
				gs.map((_, i) => `lit += goboLight( gobos[ ${i} ], goboMaps[ ${i} ] );`).join(' '),
			);
			m.needsUpdate = true;
		}
	}

	/** Places the floor under `box` and, with the shadow on, bakes the casters' shadow (meshes with castShadow). */
	update(r: THREE.WebGLRenderer, scene: THREE.Scene, box: THREE.Box3) {
		this.plane.visible = !box.isEmpty();
		if (!this.plane.visible) return;
		const size = box.getSize(new THREE.Vector3());
		const margin = Math.max(size.x, size.z, size.y * 0.5) * 0.35;
		const w = size.x + 2 * margin;
		const d = size.z + 2 * margin;
		const c = box.getCenter(new THREE.Vector3());
		// how high above the floor a part still darkens it
		const reach = THREE.MathUtils.clamp(size.y * 0.5, 0.15, 1.5);
		const r0 = Math.hypot(size.x, size.z) / 2;
		const r1 = r0 * 2.2 + size.y * 0.3;

		const u = this.plane.material.uniforms;
		(u.shadowRect!.value as THREE.Vector4).set(c.x, c.z, w, d);
		(u.centre!.value as THREE.Vector2).set(c.x, c.z);
		(u.poolRadius!.value as THREE.Vector2).set(r0 * 0.4, r1);
		// a lamp's light reaches further out than the pool before it fades
		(u.lightFade!.value as THREE.Vector2).set(r1 * 0.8, r1 * 1.6);
		this.plane.position.set(c.x, box.min.y + 1e-4 * r1, c.z);
		this.plane.scale.set(3.2 * r1, 1, 3.2 * r1);
		if (!this.shadow) return;

		// looking up from the floor; up = +Z, so the image's v runs along world +Z as st.y does
		this.cam.left = -w / 2;
		this.cam.right = w / 2;
		this.cam.top = d / 2;
		this.cam.bottom = -d / 2;
		this.cam.near = 0;
		this.cam.far = reach;
		this.cam.position.set(c.x, box.min.y, c.z);
		this.cam.up.set(0, 0, 1);
		this.cam.lookAt(c.x, box.min.y + 1, c.z);
		this.cam.updateProjectionMatrix();
		this.cam.updateMatrixWorld();

		// only the casters; the floor itself, glows and glass stay out
		const hidden: THREE.Object3D[] = [];
		scene.traverse((o) => {
			const m = o as THREE.Mesh;
			if (m.isMesh && o.visible && !m.castShadow) {
				o.visible = false;
				hidden.push(o);
			}
		});
		const prev = {
			target: r.getRenderTarget(),
			bg: scene.background,
			override: scene.overrideMaterial,
			clear: r.getClearColor(new THREE.Color()),
			alpha: r.getClearAlpha(),
		};
		// the studio shadow maps are rendered on demand; this pass must not use the request up
		const shadowsPending = r.shadowMap.needsUpdate;
		r.shadowMap.needsUpdate = false;
		scene.background = null;
		scene.overrideMaterial = this.depth;
		r.setClearColor(0x000000, 0);
		r.setRenderTarget(this.rt);
		r.clear();
		r.render(scene, this.cam);
		scene.overrideMaterial = prev.override;
		scene.background = prev.bg;
		r.shadowMap.needsUpdate = shadowsPending;
		for (const o of hidden) o.visible = true;

		this.blur(r, BLUR);
		this.blur(r, BLUR * 0.4);

		r.setRenderTarget(prev.target);
		r.setClearColor(prev.clear, prev.alpha);
	}

	private blur(r: THREE.WebGLRenderer, amount: number) {
		this.blurPlane.material = this.blurH;
		this.blurH.uniforms.tDiffuse!.value = this.rt.texture;
		this.blurH.uniforms.h!.value = amount / RES;
		r.setRenderTarget(this.rtBlur);
		r.render(this.blurScene, this.blurCam);
		this.blurPlane.material = this.blurV;
		this.blurV.uniforms.tDiffuse!.value = this.rtBlur.texture;
		this.blurV.uniforms.v!.value = amount / RES;
		r.setRenderTarget(this.rt);
		r.render(this.blurScene, this.blurCam);
	}

	hide() {
		this.plane.visible = false;
	}

	dispose() {
		this.rt.dispose();
		this.rtBlur.dispose();
		this.depth.dispose();
		this.blurH.dispose();
		this.blurV.dispose();
		this.blurPlane.geometry.dispose();
		this.plane.geometry.dispose();
		this.plane.material.dispose();
	}
}
