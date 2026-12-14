import * as THREE from "three";

// Extra shading for the anatomy's materials, added to three.js's physical material:
// - baked ambient occlusion (the presentation stores each vertex's openness in its colour), which
//   darkens folds and grooves in ambient light and reflections;
// - tissue: mottled colour and fine bumps under the wet clear coat, and on the heart's surface the
//   yellow fat that lies in its grooves. The pattern is computed from each vertex's resting
//   position, so it moves with the tissue as the heart beats;
// - light scattering in the tissue: the edge between light and shadow warms to red, and thin edges
//   glow red where a light behind them shines through, as in real flesh (a quick stand-in for
//   subsurface scattering, which three.js does not do);
// - the inside of a cut ("Look inside") drawn darker than the outside;
// - the quiver of a heart in fibrillation: its surface ripples in a fast, chaotic twitch;
// - a heart attack's starved patch of the main pump's wall: dusky, and still while the rest beats.

export type Tissue = "heart" | "muscle" | "vessel";

export interface Shading {
  cut: boolean;
  openness: boolean; // the geometry carries baked occlusion in its colour attribute
  tissue: Tissue | null;
  quiver?: boolean; // the heart's outer surface, which twitches in fibrillation (needs `rest`)
  infarct?: boolean; // part of the main pump's wall, which a blocked artery starves (needs `rest`)
  rest?: THREE.Matrix4; // from the mesh's stored positions to millimetres (gltfpack's dequantization)
}

// Shared by every quivering material: how far the surface ripples (mm), and the time it ripples in.
const QUIVER = { value: 0 };
const QUIVER_TIME = { value: 0 };

// Shared by every part a heart attack can starve: how far it has (0 to 1), and the patch: a wedge
// of the wall, out from the main pump's middle (scene mm) towards a direction, as wide as an angle.
// Through the wall's whole thickness, so its layers stay together.
const INFARCT = { value: 0 };
const INFARCT_ORIGIN = { value: new THREE.Vector3() };
const INFARCT_TOWARD = { value: new THREE.Vector3(0, 1, 0) };
const INFARCT_COS = { value: 1 }; // cosine of the wedge's half-angle
const INFARCT_REST = { value: 0 }; // the moment of the beat the starved wall stays at: the fullest
const DUSKY = new THREE.Color(0.11, 0.05, 0.13); // starved muscle: dark and bluish

/**
 * A heart attack's starved patch now: `amount` of the way (0 none), the wedge from `origin` towards
 * `toward`, `angle` radians either side, stiff at the beat's moment `rest`.
 */
export function infarct(amount: number, origin: THREE.Vector3, toward: THREE.Vector3, angle: number, rest: number): void {
  INFARCT.value = amount;
  INFARCT_REST.value = Math.round(rest);
  INFARCT_ORIGIN.value.copy(origin);
  INFARCT_TOWARD.value.copy(toward).normalize();
  INFARCT_COS.value = Math.cos(angle);
}

/** The heart's quiver now: `amount` in millimetres (0 still), moved on `dt` seconds. */
export function quiver(amount: number, dt: number): void {
  QUIVER.value = amount;
  if (amount > 0) QUIVER_TIME.value = (QUIVER_TIME.value + dt) % 1000;
}

const BUMP: Record<Tissue, number> = { heart: 0.32, muscle: 0.3, vessel: 0.22 };
const SCATTER: Record<Tissue, number> = { heart: 1, muscle: 0.9, vessel: 0.55 };
const FAT = new THREE.Color(0xe0bd72);
const SCATTER_COLOR = new THREE.Color(0.62, 0.07, 0.045); // light that went through flesh comes out deep red
const DARK_COLOR = new THREE.Color(0.55, 0.32, 0.42); // the bluer, darker red where blood shows less

// 3D simplex noise by Ian McEwan and Stefan Gustavson (MIT licence), -1..1.
const NOISE = /* glsl */ `
vec4 tissuePermute( vec4 x ) { return mod( ( ( x * 34.0 ) + 10.0 ) * x, 289.0 ); }
float snoise( vec3 v ) {
	const vec2 C = vec2( 1.0 / 6.0, 1.0 / 3.0 );
	const vec4 D = vec4( 0.0, 0.5, 1.0, 2.0 );
	vec3 i = floor( v + dot( v, C.yyy ) );
	vec3 x0 = v - i + dot( i, C.xxx );
	vec3 g = step( x0.yzx, x0.xyz );
	vec3 l = 1.0 - g;
	vec3 i1 = min( g.xyz, l.zxy );
	vec3 i2 = max( g.xyz, l.zxy );
	vec3 x1 = x0 - i1 + C.xxx;
	vec3 x2 = x0 - i2 + C.yyy;
	vec3 x3 = x0 - D.yyy;
	i = mod( i, 289.0 );
	vec4 p = tissuePermute( tissuePermute( tissuePermute( i.z + vec4( 0.0, i1.z, i2.z, 1.0 ) ) + i.y + vec4( 0.0, i1.y, i2.y, 1.0 ) ) + i.x + vec4( 0.0, i1.x, i2.x, 1.0 ) );
	vec3 ns = 0.142857142857 * D.wyz - D.xzx;
	vec4 j = p - 49.0 * floor( p * ns.z * ns.z );
	vec4 x_ = floor( j * ns.z );
	vec4 y_ = floor( j - 7.0 * x_ );
	vec4 x = x_ * ns.x + ns.yyyy;
	vec4 y = y_ * ns.x + ns.yyyy;
	vec4 h = 1.0 - abs( x ) - abs( y );
	vec4 b0 = vec4( x.xy, y.xy );
	vec4 b1 = vec4( x.zw, y.zw );
	vec4 s0 = floor( b0 ) * 2.0 + 1.0;
	vec4 s1 = floor( b1 ) * 2.0 + 1.0;
	vec4 sh = - step( h, vec4( 0.0 ) );
	vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
	vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
	vec3 p0 = vec3( a0.xy, h.x );
	vec3 p1 = vec3( a0.zw, h.y );
	vec3 p2 = vec3( a1.xy, h.z );
	vec3 p3 = vec3( a1.zw, h.w );
	vec4 norm = inversesqrt( vec4( dot( p0, p0 ), dot( p1, p1 ), dot( p2, p2 ), dot( p3, p3 ) ) );
	p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
	vec4 m = max( 0.5 - vec4( dot( x0, x0 ), dot( x1, x1 ), dot( x2, x2 ), dot( x3, x3 ) ), 0.0 );
	m = m * m;
	return 105.0 * dot( m * m, vec4( dot( p0, x0 ), dot( p1, x1 ), dot( p2, x2 ), dot( p3, x3 ) ) );
}
`;

// Fragment shaders only: it needs screen-space derivatives.
const BUMP_GLSL = /* glsl */ `
// three.js's bump mapping (perturbNormalArb), with the slope already per unit of surface length.
vec3 tissueBump( vec3 surf_pos, vec3 surf_norm, vec2 slope, float faceDirection ) {
	vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
	vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
	vec3 R1 = cross( vSigmaY, surf_norm );
	vec3 R2 = cross( surf_norm, vSigmaX );
	float fDet = dot( vSigmaX, R1 ) * faceDirection;
	vec3 vGrad = sign( fDet ) * ( slope.x * R1 + slope.y * R2 );
	return normalize( abs( fDet ) * surf_norm - vGrad );
}
`;

/** Add the extra shading a part needs to one of its materials. */
export function shade(material: THREE.MeshPhysicalMaterial, shading: Shading): void {
  const { cut, openness, tissue } = shading;
  const quivers = Boolean(shading.quiver && shading.rest);
  const starves = Boolean(shading.infarct && shading.rest);
  if (!cut && !openness && !tissue && !quivers && !starves) return;
  const defines = [
    cut && "#define CUT_INTERIOR",
    openness && "#define VERTEX_OPENNESS",
    tissue && "#define TISSUE",
    tissue && `#define TISSUE_BUMP ${BUMP[tissue].toFixed(2)}`,
    tissue && `#define TISSUE_SCATTER ${SCATTER[tissue].toFixed(2)}`,
    tissue === "heart" && openness && "#define TISSUE_FAT",
    quivers && "#define QUIVER",
    starves && "#define INFARCT",
  ]
    .filter(Boolean)
    .join("\n");
  const uniforms = {
    uRest: { value: shading.rest ?? new THREE.Matrix4() },
    uFat: { value: FAT.clone() },
    uScatter: { value: SCATTER_COLOR.clone() },
    uDark: { value: DARK_COLOR.clone() },
    uQuiver: QUIVER,
    uQuiverTime: QUIVER_TIME,
    uInfarct: INFARCT,
    uInfarctOrigin: INFARCT_ORIGIN,
    uInfarctToward: INFARCT_TOWARD,
    uInfarctCos: INFARCT_COS,
    uInfarctRest: INFARCT_REST,
    uDusky: { value: DUSKY.clone() },
    uOcclusion: { value: 0.85 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `${defines}\n${shader.vertexShader}`
      .replace(
        "#include <common>",
        `#include <common>
#ifdef VERTEX_OPENNESS
	#ifndef USE_COLOR
		attribute vec3 color;
	#endif
	varying float vOpenness;
#endif
#if defined( TISSUE ) || defined( QUIVER ) || defined( INFARCT )
	uniform mat4 uRest;
#endif
#ifdef INFARCT
	uniform float uInfarct;
	uniform vec3 uInfarctOrigin;
	uniform vec3 uInfarctToward;
	uniform float uInfarctCos;
	uniform int uInfarctRest;
	varying float vInfarct;
#endif
#ifdef TISSUE
	varying vec3 vRest;
#endif
#ifdef QUIVER
	uniform float uQuiver;
	uniform float uQuiverTime;
	${NOISE}
#endif`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
#ifdef VERTEX_OPENNESS
	vOpenness = color.r;
#endif
#ifdef TISSUE
	vRest = ( uRest * vec4( position, 1.0 ) ).xyz; // before morphing: the pattern stays on the tissue
#endif
#ifdef QUIVER
	if ( uQuiver > 0.0 ) {
		// Patches of muscle twitching out of step with each other, a few times a second. Only
		// outwards, so nothing under the surface shows through it.
		vec3 at = ( uRest * vec4( position, 1.0 ) ).xyz * 0.055;
		float twitch = 0.5 + 0.5 * snoise( at + vec3( uQuiverTime * 3.1, uQuiverTime * 2.3, uQuiverTime * 1.7 ) );
		transformed += normalize( objectNormal ) * uQuiver * twitch * twitch / length( mat3( uRest ) * vec3( 0.57735 ) );
	}
#endif
#ifdef INFARCT
	// The starved wall does not squeeze in from its shape at the beat's fullest moment, though the
	// healthy muscle around it still pulls it up and down and round: it moves only along the wall.
	vec3 stiff = position;
	#ifdef USE_MORPHTARGETS
		stiff = position * morphTargetBaseInfluence + getMorph( gl_VertexID, uInfarctRest, 0 ).xyz;
	#endif
	stiff += transformed - position; // with any quiver
	vec3 inward = normalize( ( uRest * vec4( stiff, 1.0 ) ).xyz - uInfarctOrigin ); // out from the main pump's middle
	{
		// Fully starved in the wedge's middle 55%, fading out to its edge.
		float across = acos( clamp( dot( inward, uInfarctToward ), -1.0, 1.0 ) );
		float edge = acos( uInfarctCos );
		vInfarct = uInfarct * ( 1.0 - smoothstep( 0.55 * edge, edge, across ) );
	}
#endif`,
      )
      .replace(
        "#include <morphtarget_vertex>",
        `#include <morphtarget_vertex>
#ifdef INFARCT
	transformed -= vInfarct * dot( transformed - stiff, inward ) * inward; // starved muscle does not squeeze
#endif`,
      );
    shader.fragmentShader = `${defines}\n${shader.fragmentShader}`
      .replace(
        "#include <common>",
        `#include <common>
#ifdef VERTEX_OPENNESS
	varying float vOpenness;
	uniform float uOcclusion;
#endif
#ifdef INFARCT
	varying float vInfarct;
	uniform vec3 uDusky;
#endif
#ifdef TISSUE
	varying vec3 vRest;
	uniform vec3 uFat;
	uniform vec3 uScatter;
	uniform vec3 uDark;
	${NOISE}
	${BUMP_GLSL}
#endif`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
#ifdef CUT_INTERIOR
	if ( ! gl_FrontFacing ) diffuseColor.rgb *= 0.5;
#endif
#ifdef INFARCT
	diffuseColor.rgb = mix( diffuseColor.rgb, uDusky, 0.9 * vInfarct );
#endif
	float tissueFat = 0.0;
#ifdef TISSUE
	float tissueLarge = snoise( vRest * 0.07 );
	float tissueFine = snoise( vRest * 0.29 );
	float tissueBroad = snoise( vRest * 0.025 + 11.0 );
	diffuseColor.rgb *= 0.9 + 0.1 * tissueFine + 0.06 * tissueLarge;
	diffuseColor.rgb *= mix( vec3( 1.0 ), uDark, 0.45 * smoothstep( -0.2, 0.8, tissueBroad ) ); // patches where blood shows less
	#ifdef TISSUE_FAT
		float groove = smoothstep( 0.97, 0.8, vOpenness );
		tissueFat = smoothstep( 0.32, 0.75, groove + 0.32 * tissueLarge + 0.12 * tissueFine );
		diffuseColor.rgb = mix( diffuseColor.rgb, uFat * ( 0.9 + 0.15 * tissueFine ), 0.9 * tissueFat );
	#endif
#endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
	roughnessFactor = mix( roughnessFactor, 0.55, tissueFat ); // fat is less glossy`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
#ifdef TISSUE
	{
		// Soft undulations under the wet coat, finer and lumpier in the fat.
		float height = 0.35 * snoise( vRest * 0.16 ) + 0.12 * snoise( vRest * 0.3 ) + 0.02 * snoise( vRest * 0.9 ) + 0.35 * tissueFat * snoise( vRest * 0.6 );
		vec2 pixel = vec2( length( dFdx( vViewPosition ) ), length( dFdy( vViewPosition ) ) );
		vec2 slope = vec2( dFdx( height ), dFdy( height ) ) / max( pixel, vec2( 1e-4 ) );
		normal = tissueBump( - vViewPosition, normal, slope * TISSUE_BUMP, faceDirection );
	}
#endif`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
#ifdef VERTEX_OPENNESS
	{
		float open = mix( 1.0, vOpenness * vOpenness, uOcclusion );
		reflectedLight.indirectDiffuse *= open;
		reflectedLight.indirectSpecular *= open;
		reflectedLight.directDiffuse *= mix( 1.0, open, 0.5 );
		#if defined( USE_CLEARCOAT )
			clearcoatSpecularIndirect *= open;
		#endif
		#if defined( USE_SHEEN )
			sheenSpecularIndirect *= open;
		#endif
	}
#endif
#if defined( TISSUE ) && NUM_DIR_LIGHTS > 0
	{
		vec3 toEye = normalize( vViewPosition );
		float edge = pow( 1.0 - saturate( dot( normal, toEye ) ), 2.0 );
		vec3 scattered = vec3( 0.0 );
		for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
			vec3 toLight = directionalLights[ i ].direction;
			float facing = dot( normal, toLight );
			// Light wraps past the shadow line, reddened by the tissue it travelled through...
			float wrap = saturate( ( facing + 0.45 ) / 1.45 ) - saturate( facing );
			// ...and comes out of thin edges with a light behind them.
			float through = pow( saturate( dot( toEye, - normalize( toLight + normal * 0.3 ) ) ), 3.0 ) * edge;
			scattered += directionalLights[ i ].color * ( 0.32 * wrap + 0.9 * through );
		}
		reflectedLight.directDiffuse += TISSUE_SCATTER * uScatter * scattered * ( 1.0 - 0.7 * tissueFat );
	}
#endif`,
      );
  };
  material.customProgramCacheKey = () => `anatomy-${defines}`;
}
