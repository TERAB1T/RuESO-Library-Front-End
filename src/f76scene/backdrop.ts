// A studio backdrop behind the model, as in the site's emote videos (fo76utils
// fo76emote_render_all.py, STUDIO_GRADIENT_*): lighter a little above the centre of the frame,
// darker towards the edges, in frame coordinates (an ellipse on a wide frame, as there). The colours
// are display colours; a table of the inverse tone curve brings them into the HDR pass so the
// LUT gives them back exactly.
import * as THREE from 'three';

export interface BackdropColors {
	/** display colour at the centre of the spot */
	centre: string;
	/** display colour at the edges */
	edge: string;
}

const CURVE = 256;

const VS = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`;
// one 8-bit step of noise: a gradient this flat banded after the LUT
const FS = /* glsl */ `
uniform sampler2D curve;
uniform vec3 centre;
uniform vec3 edge;
varying vec2 vUv;
float lin( float d ) {
	return texture2D( curve, vec2( ( clamp( d, 0.0, 1.0 ) * ${CURVE - 1}.0 + 0.5 ) / ${CURVE}.0, 0.5 ) ).r;
}
void main() {
	vec3 disp = mix( centre, edge, smoothstep( 0.15, 0.75, length( vUv - vec2( 0.5, 0.55 ) ) ) );
	disp += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) / 255.0;
	gl_FragColor = vec4( lin( disp.r ), lin( disp.g ), lin( disp.b ), 1.0 );
}`;

export class Backdrop {
	readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private curve: THREE.DataTexture;

	/** toLinear: display value 0..1 → the linear value the tone curve maps onto it */
	constructor(toLinear: (display: number) => number) {
		const data = new Uint16Array(CURVE * 4);
		for (let i = 0; i < CURVE; i++) data[i * 4] = THREE.DataUtils.toHalfFloat(toLinear(i / (CURVE - 1)));
		this.curve = new THREE.DataTexture(data, CURVE, 1, THREE.RGBAFormat, THREE.HalfFloatType);
		this.curve.minFilter = this.curve.magFilter = THREE.LinearFilter;
		this.curve.needsUpdate = true;
		const tri = new THREE.BufferGeometry();
		tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
		this.mesh = new THREE.Mesh(
			tri,
			new THREE.ShaderMaterial({
				vertexShader: VS,
				fragmentShader: FS,
				uniforms: {
					curve: { value: this.curve },
					centre: { value: new THREE.Vector3() },
					edge: { value: new THREE.Vector3() },
				},
				depthTest: false,
				depthWrite: false,
			}),
		);
		this.mesh.frustumCulled = false;
		// drawn first among the opaque meshes, under everything
		this.mesh.renderOrder = -1e6;
		this.mesh.name = 'backdrop';
		this.mesh.visible = false;
	}

	set(colors: BackdropColors | null) {
		this.mesh.visible = !!colors;
		if (!colors) return;
		const u = this.mesh.material.uniforms;
		for (const k of ['centre', 'edge'] as const) {
			const c = new THREE.Color(colors[k]).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
			(u[k]!.value as THREE.Vector3).set(c.r, c.g, c.b);
		}
	}

	dispose() {
		this.curve.dispose();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}
