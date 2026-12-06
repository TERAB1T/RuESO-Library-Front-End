// The studio around a scene, as the Blender importer sets it up (fo76import/scene.py,
// camera.py): HDRI world, Key and Fill area lights placed by the scene's size, the camera
// framed on the mesh boxes, Filmic "High Contrast" +0.25 EV (baked LUT, Fallout Suite SceneViewer/tools/bake_filmic_lut.py).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { MOTION_LEVELS, MotionGovernor, measureRefresh } from './adaptive';
import { Backdrop, type BackdropColors } from './backdrop';
import { updateBillboards } from './billboard';
import type { BuiltScene, GoboSpot } from './build';
import { ContactShadow, type FloorGobo } from './contactShadow';
import { Ssao } from './ssao';
import { debug, tune } from './tune';

export interface StudioAssets {
	lut: THREE.Data3DTexture;
	lutRange: [number, number];
	env: THREE.Texture;
}

export interface ViewerOptions {
	/** display-referred background colour */
	background?: string;
	maxPixelRatio?: number;
	/** largest drawing buffer in pixels: the HDR target is RGBA16F with MSAA, a 4K fullscreen
	 *  at full DPR would take ~0.5 GB of video memory */
	maxPixels?: number;
	msaa?: number;
	shadowMapSize?: number;
	/** gradient behind the model instead of the flat background */
	backdrop?: BackdropColors | null;
}

// scene.py
const HDRI_STRENGTH = 0.5;
const STUDIO = [
	{ name: 'Key', offset: [0.8, -0.5, 0.7], color: [1.0, 0.88, 0.7], mult: 1.0 },
	{ name: 'Fill', offset: [-0.6, -0.3, 0.4], color: [1.0, 0.95, 0.85], mult: 0.4 },
] as const;
// Blender area light of power P: intensity along its axis P / π (Lambertian emitter)
const AREA_W_TO_CD = 1 / Math.PI;
const CAMERA_FOV = 2 * Math.atan(18 / 50); // 50 mm lens on a 36 mm sensor
const FRAME_TARGET = 0.9;

/** Scale figure (Fallout Suite SceneViewer/tools/mannequin.ts): feet on y = 0, facing +Z, in scene units (metres). */
export async function loadMannequin(url: string): Promise<THREE.BufferGeometry> {
	const [res] = await Promise.all([fetch(url), MeshoptDecoder.ready]);
	if (!res.ok) throw new Error(`mannequin: HTTP ${res.status}`);
	const u8 = new Uint8Array(await res.arrayBuffer());
	if (String.fromCharCode(...u8.subarray(0, 4)) !== 'F76M') throw new Error('bad mannequin file');
	const dv = new DataView(u8.buffer, u8.byteOffset);
	const [vc, ic, pl, il] = [4, 8, 12, 16].map((o) => dv.getUint32(o, true)) as [number, number, number, number];
	const pos = new Uint8Array(vc * 12);
	MeshoptDecoder.decodeGltfBuffer(pos, vc, 12, u8.subarray(20, 20 + pl), 'ATTRIBUTES', 'EXPONENTIAL');
	const idx = new Uint8Array(ic * 4);
	MeshoptDecoder.decodeGltfBuffer(idx, ic, 4, u8.subarray(20 + pl, 20 + pl + il), 'TRIANGLES', 'NONE');
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos.buffer), 3));
	g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.buffer), 1));
	g.computeVertexNormals();
	g.computeBoundingBox();
	return g;
}

// The bytes of an image as stored. Not through a 2D canvas: it keeps colour premultiplied by
// alpha, and here alpha is the RGBE exponent, so dark texels lost their low bits.
function rawPixels(bmp: ImageBitmap) {
	const cv = document.createElement('canvas');
	const gl = cv.getContext('webgl2');
	if (!gl) throw new Error('WebGL 2 is not available');
	try {
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
		const fb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
		const px = new Uint8Array(bmp.width * bmp.height * 4);
		gl.readPixels(0, 0, bmp.width, bmp.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
		return px;
	} finally {
		gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}

/** Studio files: the tone-mapping LUT, the HDRI and the scale figure. */
export interface StudioUrls {
	lut: string;
	env: string;
	mannequin: string;
}

/** The studio files under one folder URL (ending in '/'), as in SceneViewer public/studio/. */
export function studioUrls(base: string): StudioUrls {
	return { lut: base + 'filmic_hc.lut', env: base + 'studio_env.webp', mannequin: base + 'mannequin.bin' };
}

export async function loadStudioAssets(urls: Pick<StudioUrls, 'lut' | 'env'>): Promise<StudioAssets> {
	const [lutBuf, envBlob] = await Promise.all([
		fetch(urls.lut).then((r) => {
			if (!r.ok) throw new Error(`LUT: HTTP ${r.status}`);
			return r.arrayBuffer();
		}),
		fetch(urls.env).then((r) => {
			if (!r.ok) throw new Error(`environment: HTTP ${r.status}`);
			return r.blob();
		}),
	]);
	const dv = new DataView(lutBuf);
	if (String.fromCharCode(...new Uint8Array(lutBuf, 0, 4)) !== 'F76L') throw new Error('bad LUT file');
	const n = dv.getUint32(4, true);
	const l0 = dv.getFloat32(8, true);
	const l1 = dv.getFloat32(12, true);
	const src = new Uint16Array(lutBuf, 16, n * n * n * 3);
	const half = new Uint16Array(n * n * n * 4);
	for (let i = 0, o = 0; i < src.length; i += 3, o += 4) {
		half[o] = THREE.DataUtils.toHalfFloat(src[i]! / 65535);
		half[o + 1] = THREE.DataUtils.toHalfFloat(src[i + 1]! / 65535);
		half[o + 2] = THREE.DataUtils.toHalfFloat(src[i + 2]! / 65535);
		half[o + 3] = THREE.DataUtils.toHalfFloat(1);
	}
	const lut = new THREE.Data3DTexture(half, n, n, n);
	lut.format = THREE.RGBAFormat;
	lut.type = THREE.HalfFloatType;
	lut.minFilter = lut.magFilter = THREE.LinearFilter;
	lut.wrapS = lut.wrapT = lut.wrapR = THREE.ClampToEdgeWrapping;
	lut.unpackAlignment = 1;
	lut.needsUpdate = true;

	// RGBE in a lossless WebP, rows bottom up (Fallout Suite SceneViewer/tools/bake_studio_env.py)
	const bmp = await createImageBitmap(envBlob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
	const px = rawPixels(bmp);
	const hdr = new Uint16Array(bmp.width * bmp.height * 4);
	for (let i = 0; i < px.length; i += 4) {
		const e = px[i + 3]!;
		const f = e ? Math.pow(2, e - 136) : 0;
		hdr[i] = THREE.DataUtils.toHalfFloat(px[i]! * f);
		hdr[i + 1] = THREE.DataUtils.toHalfFloat(px[i + 1]! * f);
		hdr[i + 2] = THREE.DataUtils.toHalfFloat(px[i + 2]! * f);
		hdr[i + 3] = THREE.DataUtils.toHalfFloat(1);
	}
	const env = new THREE.DataTexture(hdr, bmp.width, bmp.height, THREE.RGBAFormat, THREE.HalfFloatType);
	env.mapping = THREE.EquirectangularReflectionMapping;
	env.colorSpace = THREE.LinearSRGBColorSpace;
	env.minFilter = env.magFilter = THREE.LinearFilter;
	env.flipY = false;
	env.needsUpdate = true;
	bmp.close();
	return { lut, lutRange: [l0, l1], env };
}

const TONEMAP_VS = /* glsl */ `
out vec2 vUv;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;
const TONEMAP_FS = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler2D tHdr;
uniform sampler3D tLut;
uniform float lutN;
uniform vec2 lutRange;
// 1: the HDR target was cleared to transparent; its colour is premultiplied by coverage, and
// the curve has to see the colour itself or soft edges come out dark
uniform float keepAlpha;
in vec2 vUv;
out vec4 outColor;
void main() {
	vec4 h = texture( tHdr, vUv );
	float a = keepAlpha > 0.5 ? clamp( h.a, 0.0, 1.0 ) : 1.0;
	vec3 c = keepAlpha > 0.5 ? h.rgb / max( a, 1e-4 ) : h.rgb;
	vec3 s = ( log2( max( c, vec3( 1e-12 ) ) / 0.18 ) - lutRange.x ) / ( lutRange.y - lutRange.x );
	s = clamp( s, 0.0, 1.0 );
	vec3 uvw = ( s * ( lutN - 1.0 ) + 0.5 ) / lutN;
	outColor = vec4( texture( tLut, uvw ).rgb, a );
}`;

export class Fo76Viewer {
	readonly renderer: THREE.WebGLRenderer;
	readonly scene = new THREE.Scene();
	readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
	readonly controls: OrbitControls;
	private hdr: THREE.WebGLRenderTarget;
	private post: THREE.Mesh;
	private postScene = new THREE.Scene();
	private postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	private pmrem: THREE.PMREMGenerator;
	private envMap: THREE.Texture | null = null;
	private studio: THREE.SpotLight[] = [];
	private ssao = new Ssao();
	/** what moving frames draw into below full quality (MOTION_LEVELS): no MSAA, a smaller size */
	private low: { target: THREE.WebGLRenderTarget; ssao: Ssao } | null = null;
	/** picks the quality of moving frames (adaptive.ts); a stopped model gets one full frame */
	readonly motion = new MotionGovernor();
	private drewLow = false;
	private lastMotionFrame = -1;
	/** the benchmark's stand-in for a slower GPU: the scene pass is drawn this many times (dev server only) */
	declare benchStress?: number;
	private contact = new ContactShadow();
	private backdrop: Backdrop;
	private current: BuiltScene | null = null;
	private mannequin: THREE.Mesh | null = null;
	private mannequinView: THREE.Matrix4 | null = null;
	private holdRender = 0;
	private pending = false;
	private moving = false;
	private looping = false;
	private dirty = false;
	private paused = false;
	private lastTick = 0;
	private disposed = false;
	private bgLinear = new THREE.Color();
	private size = { w: 1, h: 1, dpr: 1 };
	/** half extents (at distance 1) of what frame() fitted; kept in view when the canvas changes shape */
	private fit: { fx: number; fy: number } | null = null;
	private opt: Required<ViewerOptions>;
	private assets: StudioAssets;
	shadows = true;
	sceneLights = true;
	environment = true;
	/** screen-space occlusion of the environment light (EEVEE fast GI stand-in) */
	ambientOcclusion = true;
	/** soft contact shadow on the floor under the model (the lighter pool is always there) */
	floorShadow = false;
	onRender?: () => void;

	constructor(canvas: HTMLCanvasElement, assets: StudioAssets, opt: ViewerOptions = {}) {
		this.opt = {
			background: opt.background ?? '#2b2d30',
			maxPixelRatio: opt.maxPixelRatio ?? 2,
			maxPixels: opt.maxPixels ?? 2560 * 1440,
			msaa: opt.msaa ?? 4,
			shadowMapSize: opt.shadowMapSize ?? 2048,
			backdrop: opt.backdrop ?? null,
		};
		this.assets = assets;
		this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true });
		this.renderer.toneMapping = THREE.NoToneMapping;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFShadowMap;
		this.renderer.shadowMap.autoUpdate = false;
		// three.js sorts blended meshes by bounding-sphere centre; nested shells (jar glass, liquid)
		// have near-equal centres, so the order flipped while orbiting. EEVEE sorts by object origin
		// (shared within a scene), ties by scene order: the same here, stable from any angle.
		const camPos = new THREE.Vector3();
		const pa = new THREE.Vector3();
		const pb = new THREE.Vector3();
		this.renderer.setTransparentSort((a, b) => {
			if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
			// below zero only: the floor, before every transparent of the model. Its origin is not
			// the model's, so by distance it went after the tank's fluid at some angles and fogged
			// it over (0x0078e69d). The glass passes' renderOrder (0/1) stays out of it.
			const ra = Math.min(a.renderOrder, 0);
			const rb = Math.min(b.renderOrder, 0);
			if (ra !== rb) return ra - rb;
			// A billboard (plasma) inside a two-sided glass shell, which writes depth: drawn after the shell
			// it vanished whenever its own origin came nearer than the model's (0x005dcaef from above).
			// EEVEE dithers such a shell, so what is inside shows. A billboard that writes depth itself
			// is dithered there too and keeps its place (0x00752073's lightning).
			const ea = a.object.parent?.userData.fo76Billboard && !a.material.depthWrite ? 0 : 1;
			const eb = b.object.parent?.userData.fo76Billboard && !b.material.depthWrite ? 0 : 1;
			if (ea !== eb) return ea - eb;
			camPos.setFromMatrixPosition(this.camera.matrixWorld);
			const da = pa.setFromMatrixPosition(a.object.matrixWorld).distanceToSquared(camPos);
			const db = pb.setFromMatrixPosition(b.object.matrixWorld).distanceToSquared(camPos);
			if (Math.abs(da - db) > 1e-6 * Math.max(da, db)) return db - da;
			const oa = (a.object.userData.fo76Order as number | undefined) ?? a.id;
			const ob = (b.object.userData.fo76Order as number | undefined) ?? b.id;
			return oa - ob;
		});
		this.hdr = new THREE.WebGLRenderTarget(1, 1, {
			type: THREE.HalfFloatType,
			samples: this.opt.msaa,
			colorSpace: THREE.LinearSRGBColorSpace,
			depthBuffer: true,
		});
		const tri = new THREE.BufferGeometry();
		tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
		const post = new THREE.RawShaderMaterial({
			glslVersion: THREE.GLSL3,
			vertexShader: 'in vec3 position;\n' + TONEMAP_VS,
			fragmentShader: TONEMAP_FS,
			uniforms: {
				tHdr: { value: this.hdr.texture },
				tLut: { value: assets.lut },
				lutN: { value: assets.lut.image.width },
				lutRange: { value: new THREE.Vector2(...assets.lutRange) },
				keepAlpha: { value: 0 },
			},
			depthTest: false,
			depthWrite: false,
		});
		this.post = new THREE.Mesh(tri, post);
		this.post.frustumCulled = false;
		this.postScene.add(this.post);

		this.pmrem = new THREE.PMREMGenerator(this.renderer);
		this.envMap = this.pmrem.fromEquirectangular(assets.env).texture;
		this.scene.environment = this.envMap;
		this.scene.environmentIntensity = HDRI_STRENGTH * tune.env;
		this.setBackground(this.opt.background);
		this.scene.add(this.contact.plane);
		this.backdrop = new Backdrop((v) => this.toLinear(v));
		this.backdrop.set(this.opt.backdrop);
		this.scene.add(this.backdrop.mesh);

		for (const s of STUDIO) {
			const l = new THREE.SpotLight(new THREE.Color(...s.color), 0, 0, Math.PI / 4, 0, 2);
			l.name = 'Studio_' + s.name;
			l.castShadow = true;
			l.shadow.mapSize.set(this.opt.shadowMapSize, this.opt.shadowMapSize);
			l.userData.offset = new THREE.Vector3(s.offset[0], s.offset[2], -s.offset[1]);
			l.userData.mult = s.mult;
			this.scene.add(l, l.target);
			this.studio.push(l);
		}

		this.camera.fov = 40;
		this.controls = new OrbitControls(this.camera, canvas);
		this.controls.enableDamping = true;
		// right button (or Shift/Ctrl + left) and, full screen, two fingers; the reset button brings it back
		this.controls.enablePan = true;
		this.controls.addEventListener('change', () => {
			this.dirty = true;
			this.kick();
		});
		this.controls.addEventListener('start', () => {
			this.moving = true;
			this.kick();
		});
		this.controls.addEventListener('end', () => {
			this.moving = false;
		});
		canvas.addEventListener('webglcontextlost', this.onContextLost);
		canvas.addEventListener('webglcontextrestored', this.onContextRestored);
		void measureRefresh().then((ms) => (this.motion.refreshMs = ms));
	}

	// three re-uploads textures and geometry by itself after a restore; what lived only on the GPU
	// (the PMREM environment, shadow maps) has to be made again
	private contextLost = false;
	private onContextLost = (e: Event) => {
		e.preventDefault();
		this.contextLost = true;
		this.abortCompile?.();
	};
	private onContextRestored = () => {
		this.contextLost = false;
		this.envMap?.dispose();
		this.envMap = this.pmrem.fromEquirectangular(this.assets.env).texture;
		this.bakeFloor();
		this.applyOptions();
	};

	/** Background as a display colour: the linear clear value that the LUT maps onto it. */
	setBackground(css: string) {
		const disp = new THREE.Color(css).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
		this.bgLinear.setRGB(this.toLinear(disp.r), this.toLinear(disp.g), this.toLinear(disp.b), THREE.LinearSRGBColorSpace);
		this.contact.setBackground(this.bgLinear);
		this.requestRender();
	}

	/** Backdrop gradient behind the model (display colours); null: the flat background. */
	setBackdrop(colors: BackdropColors | null) {
		this.opt.backdrop = colors;
		this.backdrop.set(colors);
		this.requestRender();
	}

	/** The linear value the tone curve maps onto display value `want` (0..1, neutral grey). */
	private toLinear(want: number) {
		const lut = this.assets.lut;
		const n = lut.image.width;
		const data = lut.image.data as Uint16Array;
		const [l0, l1] = this.assets.lutRange;
		// neutral axis of the LUT (trilinear along the diagonal)
		const grey = (x: number) => {
			const s = Math.min(Math.max((Math.log2(Math.max(x, 1e-12) / 0.18) - l0) / (l1 - l0), 0), 1) * (n - 1);
			const i = Math.min(Math.floor(s), n - 2);
			const f = s - i;
			const at = (k: number) => THREE.DataUtils.fromHalfFloat(data[((k * n + k) * n + k) * 4]!);
			return at(i) * (1 - f) + at(i + 1) * f;
		};
		let lo = 1e-6;
		let hi = 64;
		for (let k = 0; k < 60; k++) {
			const mid = Math.sqrt(lo * hi);
			if (grey(mid) < want) lo = mid;
			else hi = mid;
		}
		return want <= grey(1e-6) ? 0 : (lo + hi) / 2;
	}

	/** MSAA samples of the HDR target; the benchmark (bench.ts) compares the cost */
	get msaa() {
		return this.hdr.samples;
	}
	set msaa(samples: number) {
		this.hdr.samples = samples;
		// the GPU buffers are recreated with the new sample count on the next render
		this.hdr.dispose();
		this.requestRender();
	}

	setSize(w: number, h: number, dpr = window.devicePixelRatio || 1) {
		dpr = Math.min(dpr, this.opt.maxPixelRatio, Math.sqrt(this.opt.maxPixels / Math.max(w * h, 1)));
		this.size = { w, h, dpr };
		this.renderer.setPixelRatio(dpr);
		this.renderer.setSize(w, h, false);
		this.hdr.setSize(Math.round(w * dpr), Math.round(h * dpr));
		this.ssao.setSize(Math.round(w * dpr), Math.round(h * dpr));
		this.camera.aspect = w / h;
		this.updateFov();
		this.camera.updateProjectionMatrix();
		this.requestRender();
	}

	private updateFov() {
		// sensor fit AUTO: the 39.6° lens covers the larger side
		const a = this.camera.aspect;
		const tanH = Math.tan(CAMERA_FOV / 2);
		let fy = a >= 1 ? tanH / a : tanH;
		// after framing, a new shape (full screen, rotated phone) widens the lens instead of
		// cropping: the framed area stays whole, as with object-fit: contain
		if (this.fit) fy = Math.max(this.fit.fy, this.fit.fx / a);
		this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(fy));
	}

	setScene(s: BuiltScene | null) {
		if (this.current) {
			this.scene.remove(this.current.root);
			this.current.dispose();
		}
		this.current = s;
		if (s) {
			this.scene.add(s.root);
			this.placeMannequin();
			this.frame();
		}
		this.bakeFloor();
		this.applyOptions();
	}

	/**
	 * setScene with the shaders compiled first, off the main thread where the browser allows
	 * (KHR_parallel_shader_compile): a synchronous first frame froze the page for ~1 s on scenes
	 * with ~20 materials (ANGLE/D3D11 links each program for ~45 ms).
	 */
	async setSceneCompiled(s: BuiltScene) {
		// one at a time: the next setScene disposes materials that compileAsync still polls, and its
		// poll then throws inside a timer and never settles (three r187)
		const prev = this.compiling;
		const run = (async () => {
			await prev;
			if (this.disposed) return s.dispose();
			this.holdRender++;
			try {
				this.setScene(s);
				// the program key includes the output colour space: compile for the HDR target it draws to
				this.renderer.setRenderTarget(this.hdr);
				// a lost context or dispose drops the programs being polled: stop waiting for them
				await Promise.race([
					this.renderer.compileAsync(this.scene, this.camera),
					new Promise<void>((r) => (this.abortCompile = r)),
				]);
			} finally {
				this.abortCompile = null;
				this.renderer.setRenderTarget(null);
				this.holdRender--;
			}
			this.requestRender();
		})();
		this.compiling = run.catch(() => {});
		await run;
	}
	private compiling: Promise<void> | null = null;
	private abortCompile: (() => void) | null = null;

	/** Show a person-sized figure beside the model (null hides it) and reframe on both. */
	setMannequin(g: THREE.BufferGeometry | null) {
		if (this.mannequin) {
			this.scene.remove(this.mannequin);
			(this.mannequin.material as THREE.Material).dispose();
			this.mannequin = null;
		}
		if (g) {
			const mat = new THREE.MeshStandardMaterial({ color: 0x2e3135, roughness: 0.8, metalness: 0 });
			this.mannequin = new THREE.Mesh(g, mat);
			this.mannequin.castShadow = true;
			this.mannequin.receiveShadow = true;
			this.scene.add(this.mannequin);
			this.placeMannequin();
		}
		this.frame();
		this.bakeFloor();
		this.applyOptions();
	}

	get mannequinShown() {
		return !!this.mannequin;
	}

	// The figure turns the view into a straight front one: the side of the box nearest to the
	// initial camera, no tilt (frame() uses mannequinView). It stands on the model's lowest point,
	// right beside the box, facing the camera. A tilted 3/4 view left it looking askew.
	private placeMannequin() {
		const m = this.mannequin;
		const s = this.current;
		if (!m || !s || !s.points.length) return;
		const v = new THREE.Vector3(0, 0, 1).transformDirection(s.view.clone().invert());
		const toCam =
			Math.abs(v.x) > Math.abs(v.z) ? new THREE.Vector3(Math.sign(v.x), 0, 0) : new THREE.Vector3(0, 0, Math.sign(v.z) || 1);
		this.mannequinView = new THREE.Matrix4().makeRotationY(-Math.atan2(toCam.x, toCam.z));
		const right = new THREE.Vector3(0, 1, 0).cross(toCam).normalize();
		const box = new THREE.Box3().setFromPoints(s.points);
		const c = box.getCenter(new THREE.Vector3());
		let reach = 0;
		for (const p of s.points) reach = Math.max(reach, p.clone().sub(c).dot(right));
		const bb = m.geometry.boundingBox!;
		const halfW = (bb.max.x - bb.min.x) / 2;
		const gap = 0.1;
		m.position.copy(c).addScaledVector(right, reach + gap + halfW);
		m.position.y = box.min.y;
		m.rotation.set(0, Math.atan2(toCam.x, toCam.z), 0);
		m.updateMatrixWorld(true);
	}

	private mannequinCorners(): THREE.Vector3[] {
		const m = this.mannequin;
		if (!m) return [];
		const b = m.geometry.boundingBox!;
		const out: THREE.Vector3[] = [];
		for (const x of [b.min.x, b.max.x])
			for (const y of [b.min.y, b.max.y])
				for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z).applyMatrix4(m.matrixWorld));
		return out;
	}

	private bakeFloor() {
		const pts = [...(this.current?.points ?? []), ...this.mannequinCorners()];
		if (!this.current || this.contextLost) return this.contact.hide();
		// the billboards' quads cast as they face the current camera
		updateBillboards(this.current.billboards, this.camera);
		this.contact.update(this.renderer, this.scene, new THREE.Box3().setFromPoints(pts));
	}

	/** The camera as the visitor left it; setView puts it back after the scene is replaced (SD/HD). */
	getView() {
		return { pos: this.camera.position.clone(), target: this.controls.target.clone(), fit: this.fit && { ...this.fit } };
	}
	// the lens too: frame() fits it to the canvas shape of now, and full screen had widened it
	// for the shape it was framed in, so only the position kept made the model jump closer
	setView(v: ReturnType<Fo76Viewer['getView']>) {
		this.glideId++;
		this.fit = v.fit;
		this.updateFov();
		this.camera.updateProjectionMatrix();
		this.camera.position.copy(v.pos);
		this.controls.target.copy(v.target);
		this.controls.update();
		this.requestRender();
	}

	get scene3d() {
		return this.current;
	}

	private floorGobos(): FloorGobo[] {
		const out: FloorGobo[] = [];
		if (!this.sceneLights) return out;
		this.current?.root.traverse((o) => {
			const g = o.userData.fo76Gobo as GoboSpot | undefined;
			const l = o as THREE.SpotLight | THREE.PointLight;
			if (!g?.map || !l.isLight) return;
			out.push({
				map: g.map,
				omni: g.omni,
				position: l.getWorldPosition(new THREE.Vector3()),
				fwd: g.fwd,
				right: g.right,
				up: g.up,
				tanHalf: g.tanHalf,
				color: l.color.clone().multiplyScalar(g.intensity),
				cutoff: l.distance,
			});
		});
		return out;
	}

	applyOptions() {
		this.contact.setGobos(this.floorGobos());
		if (this.floorShadow !== this.contact.shadowOn) {
			this.contact.setShadow(this.floorShadow);
			this.bakeFloor();
		}
		this.renderer.shadowMap.enabled = this.shadows;
		for (const l of this.studio) l.castShadow = this.shadows;
		this.scene.environment = this.environment ? this.envMap : null;
		this.current?.root.traverse((o) => {
			if ((o as THREE.Light).isLight && o.userData.fo76SceneLight) o.visible = this.sceneLights;
		});
		this.scene.traverse((o) => {
			const m = o as THREE.Mesh;
			if (m.isMesh) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => (x.needsUpdate = true));
		});
		this.renderer.shadowMap.needsUpdate = true;
		this.requestRender();
	}

	/** camera.py setup_camera_trns: centre the projected box corners, fill 90% of the frame. */
	frame() {
		this.glideId++;
		// framed as camera.py does on the rotated model, then camera and studio turned back by
		// the inverse, so the model keeps its orientation and orbits around its own up axis
		const view = (this.mannequin && this.mannequinView) || this.current?.view || new THREE.Matrix4();
		const inv = view.clone().invert();
		const corners = [...(this.current?.points ?? []), ...this.mannequinCorners()].map((c) => c.clone().applyMatrix4(view));
		if (!corners.length) return;
		const all = new THREE.Box3().setFromPoints(corners);
		const center = all.getCenter(new THREE.Vector3());
		const sz = all.getSize(new THREE.Vector3());
		const size = Math.max(sz.x, sz.y, sz.z);

		const aspect = this.camera.aspect;
		const tanH = Math.tan(CAMERA_FOV / 2);
		// half extents of the frame at distance 1 (sensor fit AUTO)
		const fx = aspect >= 1 ? tanH : tanH * aspect;
		const fy = aspect >= 1 ? tanH / aspect : tanH;
		this.fit = { fx, fy };
		this.updateFov();
		const cam = new THREE.Vector3(center.x, center.y, center.z + size * 2);
		let prevDu: number | null = null;
		let prevDv: number | null = null;
		let stepX = 0.1;
		let stepZ = 0.1;
		for (let it = 0; it < 60; it++) {
			let uMin = Infinity,
				uMax = -Infinity,
				vMin = Infinity,
				vMax = -Infinity;
			for (const p of corners) {
				const z = cam.z - p.z;
				if (z <= 1e-9) continue;
				const u = 0.5 + (p.x - cam.x) / z / (2 * fx);
				const v = 0.5 + (p.y - cam.y) / z / (2 * fy);
				uMin = Math.min(uMin, u);
				uMax = Math.max(uMax, u);
				vMin = Math.min(vMin, v);
				vMax = Math.max(vMax, v);
			}
			const du = 0.5 - (uMin + uMax) / 2;
			const dv = 0.5 - (vMin + vMax) / 2;
			const scale = Math.max((uMax - uMin) / FRAME_TARGET, (vMax - vMin) / FRAME_TARGET);
			const centered = Math.abs(du) < 0.01 && Math.abs(dv) < 0.01;
			const scaled = Math.abs(scale - 1) <= 0.01;
			if (centered && scaled) break;
			const realDist = cam.distanceTo(center);
			const frameW = 2 * realDist * Math.tan(CAMERA_FOV / 2);
			const frameH = frameW / Math.max(aspect, 1e-6);
			if (!scaled) cam.z = center.z + realDist * scale;
			if (!centered) {
				if (prevDu !== null && du * prevDu < 0) stepX *= 0.5;
				if (prevDv !== null && dv * prevDv < 0) stepZ *= 0.5;
				if (Math.abs(du) > 0.01) cam.x -= du * frameW * stepX;
				if (Math.abs(dv) > 0.01) cam.y -= dv * frameH * stepZ;
				prevDu = du;
				prevDv = dv;
			}
		}
		const target = new THREE.Vector3(cam.x, cam.y, center.z);
		this.camera.position.copy(cam).applyMatrix4(inv);
		this.camera.near = 0.05;
		this.camera.far = 1000;
		// the HDRI turns with the camera, as the studio around Blender's camera
		this.scene.environmentRotation.setFromRotationMatrix(inv);
		this.camera.up.set(0, 1, 0);
		if (debug.exactView) this.camera.up.transformDirection(inv);
		this.camera.lookAt(target.clone().applyMatrix4(inv));
		this.camera.updateProjectionMatrix();
		this.controls.target.copy(target).applyMatrix4(inv);
		const dist = cam.distanceTo(this.controls.target);
		this.controls.minDistance = dist * 0.25;
		this.controls.maxDistance = dist * 2.5;
		this.controls.update();

		// studio lights around the box centre, power by its size (scene.py)
		this.ssao.radius = size * tune.aoRadius;
		const d = size * 1.2;
		const radius = sz.length() / 2;
		for (const l of this.studio) {
			const off = l.userData.offset as THREE.Vector3;
			l.position.copy(center).addScaledVector(off, d).applyMatrix4(inv);
			l.target.position.copy(center).applyMatrix4(inv);
			const dist = off.length() * d;
			l.angle = Math.min(Math.atan(radius / Math.max(dist - radius, 1e-3)) * 1.25, Math.PI / 2.2);
			l.penumbra = 0;
			l.intensity = size * size * 10 * (l.userData.mult as number) * AREA_W_TO_CD * tune.studio;
			const sc = l.shadow.camera;
			sc.near = Math.max(dist - radius * 1.5, dist * 0.05);
			sc.far = dist + radius * 1.5;
			l.shadow.bias = -tune.shadowBias;
			l.shadow.normalBias = size * tune.shadowNormalBias;
			l.shadow.radius = 3;
			l.shadow.needsUpdate = true;
		}
		this.renderer.shadowMap.needsUpdate = true;
		this.requestRender();
	}

	/**
	 * Keeps the direction of view and moves the camera (sideways and back or forth) so that the
	 * model and `extra` fill the canvas minus `inset` (CSS pixels): frame()'s fit, from any angle.
	 */
	fitTo(extra: THREE.Vector3[], inset: { top: number; right: number; bottom: number; left: number }) {
		const s = this.current;
		if (!s) return;
		const rot = new THREE.Matrix4().makeRotationFromQuaternion(this.camera.quaternion);
		const toView = rot.clone().invert();
		const pts = [...s.points, ...this.mannequinCorners(), ...extra].map((p) => p.clone().applyMatrix4(toView));
		const { w, h } = this.size;
		const fy = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
		const fx = fy * this.camera.aspect;
		const u0 = inset.left / w;
		const u1 = 1 - inset.right / w;
		const v0 = inset.bottom / h;
		const v1 = 1 - inset.top / h;
		if (u1 - u0 < 0.2 || v1 - v0 < 0.2) return;
		const box = new THREE.Box3().setFromPoints(pts);
		const centre = box.getCenter(new THREE.Vector3());
		// start where the camera is now, in the same view-aligned frame
		const cam = this.camera.position.clone().applyMatrix4(toView);
		if (cam.z <= box.max.z) cam.z = box.max.z + box.getSize(new THREE.Vector3()).length();
		for (let it = 0; it < 40; it++) {
			let uMin = Infinity,
				uMax = -Infinity,
				vMin = Infinity,
				vMax = -Infinity;
			for (const p of pts) {
				const z = cam.z - p.z;
				const u = 0.5 + (p.x - cam.x) / z / (2 * fx);
				const v = 0.5 + (p.y - cam.y) / z / (2 * fy);
				uMin = Math.min(uMin, u);
				uMax = Math.max(uMax, u);
				vMin = Math.min(vMin, v);
				vMax = Math.max(vMax, v);
			}
			const du = (u0 + u1) / 2 - (uMin + uMax) / 2;
			const dv = (v0 + v1) / 2 - (vMin + vMax) / 2;
			const scale = Math.max((uMax - uMin) / (u1 - u0), (vMax - vMin) / (v1 - v0));
			if (Math.abs(du) < 0.002 && Math.abs(dv) < 0.002 && Math.abs(scale - 1) < 0.005) break;
			const dist = cam.z - centre.z;
			cam.x -= du * 2 * fx * dist;
			cam.y -= dv * 2 * fy * dist;
			cam.z = centre.z + dist * scale;
		}
		const pos = cam.clone().applyMatrix4(rot);
		const target = new THREE.Vector3(cam.x, cam.y, centre.z).applyMatrix4(rot);
		this.controls.maxDistance = Math.max(this.controls.maxDistance, pos.distanceTo(target) * 1.5);
		this.controls.minDistance = Math.min(this.controls.minDistance, pos.distanceTo(target) * 0.5);
		this.glide(pos, target);
	}

	// a short ease to a new camera place; a drag in between stops it where it is
	private glide(pos: THREE.Vector3, target: THREE.Vector3) {
		const p0 = this.camera.position.clone();
		const t0 = this.controls.target.clone();
		const start = performance.now();
		const id = ++this.glideId;
		const stop = () => {
			if (id === this.glideId) this.glideId++;
			this.controls.removeEventListener('start', stop);
		};
		this.controls.addEventListener('start', stop);
		const step = (now: number) => {
			if (id !== this.glideId || this.disposed) return;
			const k = Math.min((now - start) / 350, 1);
			const e = 1 - Math.pow(1 - k, 3);
			this.camera.position.lerpVectors(p0, pos, e);
			this.controls.target.lerpVectors(t0, target, e);
			this.controls.update();
			this.render(k < 1);
			if (k < 1) requestAnimationFrame(step);
			else stop();
		};
		requestAnimationFrame(step);
	}
	private glideId = 0;

	requestRender() {
		if (this.pending || this.disposed) return;
		this.pending = true;
		requestAnimationFrame(() => {
			this.pending = false;
			this.render();
		});
	}

	set autoRotate(on: boolean) {
		this.controls.autoRotate = on;
		this.kick();
	}
	get autoRotate() {
		return this.controls.autoRotate;
	}

	/** Stop drawing while the canvas is off screen or the tab is hidden. */
	setPaused(p: boolean) {
		this.paused = p;
		if (!p) {
			this.kick();
			this.requestRender();
		}
	}

	// one animation loop at a time: runs while dragging, damping or auto-rotating
	private kick() {
		if (this.looping || this.paused || this.disposed) return;
		this.looping = true;
		this.lastTick = performance.now();
		requestAnimationFrame(this.tick);
	}

	private tick = (now: number) => {
		if (this.disposed || this.paused) {
			this.looping = false;
			return;
		}
		const dt = Math.min((now - this.lastTick) / 1000, 0.1);
		this.lastTick = now;
		const changed = this.controls.update(dt);
		if (changed || this.dirty) {
			// only back-to-back moving frames tell the drawing speed
			if (this.lastMotionFrame >= 0) this.motion.frame(now - this.lastMotionFrame);
			this.lastMotionFrame = now;
			this.render(true);
		} else this.lastMotionFrame = -1;
		this.dirty = false;
		if (this.moving || changed || this.controls.autoRotate) requestAnimationFrame(this.tick);
		else {
			this.looping = false;
			this.lastMotionFrame = -1;
			// stopped: the full picture, whatever it costs once
			if (this.drewLow) this.render();
		}
	};

	private lowTargets(w: number, h: number) {
		if (!this.low) {
			const target = new THREE.WebGLRenderTarget(w, h, {
				type: THREE.HalfFloatType,
				colorSpace: THREE.LinearSRGBColorSpace,
				depthBuffer: true,
			});
			this.low = { target, ssao: new Ssao() };
			this.low.ssao.setSize(w, h);
		} else if (this.low.target.width !== w || this.low.target.height !== h) {
			this.low.target.setSize(w, h);
			this.low.ssao.setSize(w, h);
		}
		return this.low;
	}

	/** motion: a frame of a moving model, drawn at the level the governor picked */
	render(motion = false) {
		if (this.disposed || this.paused || this.holdRender || this.contextLost) return;
		const r = this.renderer;
		const level = MOTION_LEVELS[motion ? this.motion.level : 0]!;
		let target = this.hdr;
		let ssao = this.ssao;
		this.drewLow = level.scale < 1 || !level.msaa;
		if (this.drewLow) {
			const low = this.lowTargets(Math.max(1, Math.round(this.hdr.width * level.scale)), Math.max(1, Math.round(this.hdr.height * level.scale)));
			target = low.target;
			ssao = low.ssao;
			ssao.radius = this.ssao.radius;
		}
		ssao.strength = level.ao && this.ambientOcclusion && this.environment ? tune.ao : 0;
		if (this.current) updateBillboards(this.current.billboards, this.camera);
		// the floor is no occluder for SSAO: its quad would darken whatever stands near it
		const floor = this.contact.plane.visible;
		const back = this.backdrop.mesh.visible;
		this.contact.plane.visible = this.backdrop.mesh.visible = false;
		ssao.render(r, this.scene, this.camera, this.current?.root ?? null);
		this.contact.plane.visible = floor;
		this.backdrop.mesh.visible = back;
		r.setRenderTarget(target);
		r.setClearColor(this.bgLinear, 1);
		const passes = import.meta.env.DEV ? (this.benchStress ?? 1) : 1;
		for (let i = 0; i < passes; i++) {
			r.clear();
			r.render(this.scene, this.camera);
		}
		r.setRenderTarget(null);
		// the smaller picture is stretched by the texture filter in the tone pass
		(this.post.material as THREE.RawShaderMaterial).uniforms.tHdr!.value = target.texture;
		r.render(this.postScene, this.postCamera);
		this.onRender?.();
	}

	/**
	 * The view at the canvas resolution on a transparent background, the floor's shadow kept
	 * (straight alpha). The canvas itself is opaque (alpha: false), so this draws offscreen.
	 */
	renderTransparent(): HTMLCanvasElement {
		const r = this.renderer;
		const { width: w, height: h } = this.hdr;
		const post = this.post.material as THREE.RawShaderMaterial;
		const out = new THREE.WebGLRenderTarget(w, h);
		const px = new Uint8Array(w * h * 4);
		this.contact.setCutout(true);
		try {
			this.ssao.strength = this.ambientOcclusion && this.environment ? tune.ao : 0;
			if (this.current) updateBillboards(this.current.billboards, this.camera);
			const floor = this.contact.plane.visible;
			const back = this.backdrop.mesh.visible;
			this.contact.plane.visible = this.backdrop.mesh.visible = false;
			this.ssao.render(r, this.scene, this.camera, this.current?.root ?? null);
			this.contact.plane.visible = floor;
			r.setRenderTarget(this.hdr);
			r.setClearColor(0x000000, 0);
			r.clear();
			r.render(this.scene, this.camera);
			this.backdrop.mesh.visible = back;
			post.uniforms.keepAlpha!.value = 1;
			post.uniforms.tHdr!.value = this.hdr.texture;
			r.setRenderTarget(out);
			r.render(this.postScene, this.postCamera);
			r.readRenderTargetPixels(out, 0, 0, w, h, px);
		} finally {
			this.backdrop.set(this.opt.backdrop);
			post.uniforms.keepAlpha!.value = 0;
			this.contact.setCutout(false);
			r.setRenderTarget(null);
			out.dispose();
		}
		this.render();
		const cv = document.createElement('canvas');
		cv.width = w;
		cv.height = h;
		const img = new ImageData(w, h);
		// GL rows run bottom up
		for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
		cv.getContext('2d')!.putImageData(img, 0, 0);
		return cv;
	}

	/** Render now at the canvas size and return the picture. */
	async snapshot(type = 'image/png'): Promise<Blob> {
		this.render();
		const canvas = this.renderer.domElement;
		return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type));
	}

	dispose() {
		this.disposed = true;
		this.abortCompile?.();
		this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
		this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
		this.setMannequin(null);
		this.setScene(null);
		this.controls.dispose();
		this.hdr.dispose();
		this.ssao.dispose();
		this.low?.target.dispose();
		this.low?.ssao.dispose();
		this.contact.dispose();
		this.backdrop.dispose();
		this.pmrem.dispose();
		this.envMap?.dispose();
		this.post.geometry.dispose();
		(this.post.material as THREE.Material).dispose();
		this.renderer.dispose();
		// dispose() keeps the context until GC; browsers cap live contexts (Chrome ~16) and drop the oldest
		this.renderer.forceContextLoss();
	}
}
