import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BackSide,
  Color,
  DoubleSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type {
  Group,
  Mesh as ThreeMesh,
  PointLight as ThreePointLight,
  Sprite as ThreeSprite,
  Texture,
  WebGLProgramParametersWithUniforms,
} from 'three';
import { TIFFLoader } from 'three/examples/jsm/loaders/TIFFLoader.js';
import { getDeviceQuality } from '@/lib/devicePerf';
import type { FocusVisualProps } from './types';
import {
  clamp01,
  ConstellationPoints,
  createGlowTexture,
  ModelVisualFallback,
  preloadAssets,
  smoothstep,
  useReducedMotion,
  useTextureLoader,
} from './model-core';
import type { SurfacePoint } from './model-core';

/**
 * Starlight Solar System ΓÇö a cold deep-space void where a diffuse nebula
 * gradually forms into a full orbiting solar system as session progress
 * advances. Deliberately the opposite of the Butterfly visual: sparse
 * background, blue/violet/electric-white palette only, no text in-scene.
 *
 * Phase mapping (progress 0..1):
 *  0ΓÇô20%   diffuse nebula, ambient drift, no structure
 *  20ΓÇô50%  particles clump to the center; proto-star core glows faintly
 *  50ΓÇô75%  planets coalesce at their orbital radii; orbit guides fade in
 *  75ΓÇô95%  planets resolve into textured spheres; the star ignites (flash)
 *  95ΓÇô100% system settles; camera eases out; Kepler-like orbit speeds
 */

const TEX_BASE = '/visuals/solar-system';
const TEX = {
  sun: `${TEX_BASE}/2k_sun.jpg`,
  mercury: `${TEX_BASE}/2k_mercury.jpg`,
  venus: `${TEX_BASE}/2k_venus_surface.jpg`,
  earthDay: `${TEX_BASE}/2k_earth_daymap.jpg`,
  earthNight: `${TEX_BASE}/2k_earth_nightmap.jpg`,
  earthClouds: `${TEX_BASE}/2k_earth_clouds.jpg`,
  earthNormal: `${TEX_BASE}/2k_earth_normal_map.tif`,
  earthSpec: `${TEX_BASE}/2k_earth_specular_map.tif`,
  mars: `${TEX_BASE}/2k_mars.jpg`,
  jupiter: `${TEX_BASE}/2k_jupiter.jpg`,
  saturn: `${TEX_BASE}/2k_saturn.jpg`,
  saturnRing: `${TEX_BASE}/2k_saturn_ring_alpha.png`,
  uranus: `${TEX_BASE}/2k_uranus.jpg`,
  neptune: `${TEX_BASE}/2k_neptune.jpg`,
  galaxyWhirlpool: `${TEX_BASE}/galaxies/whirlpool-galaxy-tilted.png`,
  galaxyAndromeda: `${TEX_BASE}/galaxies/andromeda-galaxy-tilted.png`,
};

/** Sun pulse period (seconds) ΓÇö the timer-digit CSS pulse uses this same period. */
const SUN_PULSE_PERIOD = 4;
/** Ignition flash fires when progress crosses this value upward. */
const IGNITION_AT = 0.8;
/** Kepler-ish constant: angular speed = K / orbitR^1.5. */
const KEPLER_K = 0.85;

interface PlanetCfg {
  key: string;
  orbitR: number;
  size: number;
  spin: number;
  roughness: number;
}

const PLANETS: PlanetCfg[] = [
  { key: 'mercury', orbitR: 1.8, size: 0.12, spin: 0.1, roughness: 0.95 },
  { key: 'venus', orbitR: 2.5, size: 0.2, spin: 0.06, roughness: 0.8 },
  { key: 'earth', orbitR: 3.2, size: 0.23, spin: 0.22, roughness: 0.9 },
  { key: 'mars', orbitR: 3.9, size: 0.17, spin: 0.2, roughness: 0.95 },
  { key: 'jupiter', orbitR: 5.2, size: 0.58, spin: 0.5, roughness: 0.7 },
  { key: 'saturn', orbitR: 6.8, size: 0.48, spin: 0.45, roughness: 0.7 },
  { key: 'uranus', orbitR: 8.2, size: 0.34, spin: 0.35, roughness: 0.75 },
  { key: 'neptune', orbitR: 9.4, size: 0.32, spin: 0.33, roughness: 0.75 },
];

function orbitSpeed(orbitR: number): number {
  return KEPLER_K / Math.pow(orbitR, 1.5);
}

/** Planet world position for an orbit angle (slight inclination for depth). */
function orbitPos(orbitR: number, angle: number, out: Vector3): Vector3 {
  out.set(Math.cos(angle) * orbitR, Math.sin(angle) * orbitR * 0.05, Math.sin(angle) * orbitR);
  return out;
}

/** .tif maps (earth normal/specular) can't go through TextureLoader (<img> can't
 *  decode TIFF), so load them with three's TIFFLoader under the same contract. */
function useTiffTexture(url: string | null): {
  texture: Texture | null;
  isLoading: boolean;
  error: Error | null;
} {
  const [state, setState] = useState<{ texture: Texture | null; isLoading: boolean; error: Error | null }>({
    texture: null,
    isLoading: !!url,
    error: null,
  });
  useEffect(() => {
    if (!url) {
      setState({ texture: null, isLoading: false, error: null });
      return;
    }
    let cancelled = false;
    let live: Texture | null = null;
    setState({ texture: null, isLoading: true, error: null });
    new TIFFLoader()
      .loadAsync(url)
      .then((tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        live = tex as unknown as Texture;
        setState({ texture: live, isLoading: false, error: null });
      })
      .catch((cause: unknown) => {
        const message = cause instanceof Error ? cause.message : String(cause);
        const error = new Error(`Failed to load texture: ${url} ΓÇö ${message}`);
        console.error(error.message);
        if (!cancelled) setState({ texture: null, isLoading: false, error });
      });
    return () => {
      cancelled = true;
      if (live) live.dispose();
    };
  }, [url]);
  return state;
}

/** Camera basis mirror (depth 0.2 → k = 1.03) so stars sample inside the frustum. */
const STAR_CAM_POS = new Vector3(0, 8.5 * 1.03, 13 * 1.03);
const STAR_FORWARD = new Vector3(0, -8.5 * 1.03, -13 * 1.03).normalize();
const STAR_RIGHT = new Vector3(1, 0, 0);
const STAR_UP = new Vector3().crossVectors(STAR_RIGHT, STAR_FORWARD).normalize();

/** Sparse cold background starfield, always on (ambient backdrop, not progress-gated). */
function BackgroundStars({ reducedMotionRef }: { reducedMotionRef: React.MutableRefObject<boolean> }) {
  const stars = useMemo((): SurfacePoint[] => {
    const target = 100;
    const ranks = Array.from({ length: target }, (_, i) => i);
    for (let i = ranks.length - 1; i > 0; i -= 1) {
      const swap = Math.floor(Math.random() * (i + 1));
      [ranks[i], ranks[swap]] = [ranks[swap], ranks[i]];
    }
    const pts: SurfacePoint[] = [];
    const scratch = new Vector3();
    let guard = 0;
    // Rejection-sample the far shell against the real view frustum: a blind
    // full-sphere field wastes ~95% of its stars outside the 40° fov cone.
    while (pts.length < target && guard < 20000) {
      guard += 1;
      const theta = Math.random() * Math.PI * 2;
      const z = Math.random() * 2 - 1;
      const shell = 38 + Math.random() * 22;
      const xy = Math.sqrt(Math.max(0, 1 - z * z));
      scratch.set(
        Math.cos(theta) * xy * shell,
        z * shell * 0.6,
        Math.sin(theta) * xy * shell,
      );
      const cx = scratch.x - STAR_CAM_POS.x;
      const cy = scratch.y - STAR_CAM_POS.y;
      const cz = scratch.z - STAR_CAM_POS.z;
      const zc = cx * STAR_FORWARD.x + cy * STAR_FORWARD.y + cz * STAR_FORWARD.z;
      if (zc < 18 || zc > 80) continue;
      const xc = cx * STAR_RIGHT.x + cy * STAR_RIGHT.y + cz * STAR_RIGHT.z;
      const yc = cx * STAR_UP.x + cy * STAR_UP.y + cz * STAR_UP.z;
      if (Math.abs(xc) / zc > 0.55 || Math.abs(yc) / zc > 0.3) continue;
      pts.push({
        position: scratch.clone(),
        normal: new Vector3(0, 1, 0),
        uv: undefined as never,
        revealRank: ranks[pts.length],
        heightRank: 0,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.0003 + Math.random() * 0.0002, // Slower twinkling
      });
    }
    // Paranoid fallback (should never run): points on the view axis.
    while (pts.length < target) {
      pts.push({
        position: new Vector3(
          (Math.random() - 0.5) * 20,
          -29 + (Math.random() - 0.5) * 10,
          -(30 + Math.random() * 25),
        ),
        normal: new Vector3(0, 1, 0),
        uv: undefined as never,
        revealRank: ranks[pts.length],
        heightRank: 0,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.0003 + Math.random() * 0.0002,
      });
    }
    return pts;
  }, []);
  return (
    <ConstellationPoints
      points={stars}
      progress={1}
      color="#d4e6ff" // icy bluish-white
      accentColor="#ffffff" // pure white twinkle flash
      size={0.75}
      staticMode={reducedMotionRef.current}
      opacity={0.85}
    />
  );
}

/** 
 * Two real spiral galaxies far in the background. Rendered on flat planes.
 * (Images already contain perspective tilt and transparent background).
 */
/** Hardcoded placement for a background galaxy (values locked from tuner). */
interface GalaxyPlacement {
  x: number;
  y: number;
  z: number;
  size: number;
  opacity: number;
}

function FarBackgroundGalaxies({
  texWhirlpool,
  texAndromeda,
  left,
  center,
}: {
  texWhirlpool: Texture;
  texAndromeda: Texture;
  left: GalaxyPlacement;
  center: GalaxyPlacement;
}) {
  // Fully static: fixed planes, no drift, no camera-facing.
  return (
    <group>
      {/* Larger left galaxy (Whirlpool) */}
      <mesh position={[left.x, left.y, left.z]} rotation={[0, 0, 0.2]}>
        <planeGeometry args={[left.size, left.size]} />
        <meshBasicMaterial
          map={texWhirlpool}
          transparent
          opacity={left.opacity}
          depthWrite={false}
        />
      </mesh>

      {/* Smaller center galaxy (Andromeda) */}
      <mesh position={[center.x, center.y, center.z]} rotation={[0, 0, -0.1]}>
        <planeGeometry args={[center.size, center.size]} />
        <meshBasicMaterial
          map={texAndromeda}
          transparent
          opacity={center.opacity}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

/** The Sun: textured emissive sphere + pulsing halo + ignition flash. */
function Sun({
  map,
  progressRef,
  activeRef,
  reducedMotionRef,
  glowCool,
  glowHot,
}: {
  map: Texture;
  progressRef: React.MutableRefObject<number>;
  activeRef: React.MutableRefObject<boolean>;
  reducedMotionRef: React.MutableRefObject<boolean>;
  glowCool: Texture;
  glowHot: Texture;
}) {
  const groupRef = useRef<Group>(null);
  const matRef = useRef<ThreeMesh>(null);
  const haloCoolRef = useRef<ThreeSprite>(null);
  const haloHotRef = useRef<ThreeSprite>(null);
  const lightRef = useRef<ThreePointLight>(null);
  const pulseT = useRef(0);
  const flashT = useRef(99);
  const flashArmed = useRef(true);
  const prevP = useRef(0);

  useFrame((_state, delta) => {
    const p = progressRef.current;
    const reducedMotion = reducedMotionRef.current;
    if (!reducedMotion) {
      if (p >= IGNITION_AT && prevP.current < IGNITION_AT && flashArmed.current) {
        flashT.current = 0;
        flashArmed.current = false;
      }
      if (p < IGNITION_AT - 0.1) flashArmed.current = true;
    }
    prevP.current = p;
    if (activeRef.current && !reducedMotion) {
      pulseT.current += delta;
      if (!flashArmed.current) flashT.current += delta;
    }
    const pulse = reducedMotion ? 0 : Math.sin((pulseT.current * Math.PI * 2) / SUN_PULSE_PERIOD);
    const flash = !reducedMotion && !flashArmed.current ? Math.exp(-flashT.current * 1.7) : 0;
    const lit = smoothstep(0.05, 0.15, p);
    const core = smoothstep(0.2, 0.5, p);

    // Balloon growth: the Sun swells into place early, then stays constant.
    if (groupRef.current) groupRef.current.scale.setScalar(Math.max(0.0001, lit));
    const basic = matRef.current?.material as unknown as { color: Color } | undefined;
    if (basic) {
      const heat = 1 + 0.09 * pulse * core + flash * 0.9;
      basic.color.setRGB(heat, heat * (1 - flash * 0.12), heat * (1 - flash * 0.22));
    }
    if (lightRef.current) {
      lightRef.current.intensity = (30 + 7 * pulse) * lit + flash * 260;
    }
    const hc = haloCoolRef.current?.material as unknown as { opacity: number } | undefined;
    if (hc) hc.opacity = Math.min(1, (0.34 + 0.08 * pulse) * lit + flash * 0.5);
    const hh = haloHotRef.current?.material as unknown as { opacity: number } | undefined;
    if (hh) hh.opacity = Math.min(1, (0.5 + 0.12 * pulse) * lit + flash * 0.6);
  });

  return (
    <group ref={groupRef} scale={1}>
      <mesh ref={matRef}>
        <sphereGeometry args={[1, 48, 48]} />
        <meshBasicMaterial map={map} toneMapped={false} />
      </mesh>
      <sprite ref={haloHotRef} scale={[4.4, 4.4, 1]}>
        <spriteMaterial
          map={glowHot}
          transparent
          opacity={0}
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </sprite>
      <sprite ref={haloCoolRef} scale={[8.2, 8.2, 1]}>
        <spriteMaterial
          map={glowCool}
          transparent
          opacity={0}
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </sprite>
      <pointLight ref={lightRef} intensity={0} distance={0} decay={2} color="#d6e6ff" />
    </group>
  );
}

function SaturnRing({ inner, outer, map, opacityRef }: { inner: number; outer: number; map: Texture; opacityRef: React.MutableRefObject<number> }) {
  const meshRef = useRef<ThreeMesh>(null);

  const geometry = useMemo(() => {
    const geo = new RingGeometry(inner, outer, 160, 1);
    // Radial UVs: u runs innerΓåÆouter rim so the alpha strip maps correctly
    // (planar UVs would stretch the rings).
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i += 1) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, (r - inner) / Math.max(0.0001, outer - inner), 0.5);
    }
    uv.needsUpdate = true;
    return geo;
  }, [inner, outer]);

  useEffect(
    () => () => {
      geometry.dispose();
    },
    [geometry],
  );

  useFrame(() => {
    const mat = meshRef.current?.material as unknown as { opacity: number } | undefined;
    if (mat) mat.opacity = opacityRef.current;
  });

  return (
    <group rotation={[0.32, 0, 0.18]}>
      <mesh ref={meshRef} geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
        <meshBasicMaterial map={map} transparent opacity={0} side={DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

function EarthBody({
  size,
  dayTex,
  nightTex,
  cloudTex,
  normalTex,
  specTex,
  spinRef,
  rimOpacityRef,
  opacityRef,
}: {
  size: number;
  dayTex: Texture;
  nightTex: Texture;
  cloudTex: Texture;
  normalTex: Texture | null;
  specTex: Texture | null;
  spinRef: React.MutableRefObject<{ base: number; clouds: number }>;
  rimOpacityRef: React.MutableRefObject<number>;
  opacityRef: React.MutableRefObject<number>;
}) {
  const baseRef = useRef<ThreeMesh>(null);
  const cloudsRef = useRef<ThreeMesh>(null);
  const rimMatRef = useRef<ShaderMaterial>(null);

  const earthMat = useMemo(() => {
    const m = new MeshStandardMaterial({ map: dayTex, roughness: 0.9, metalness: 0, transparent: true });
    m.emissive = new Color('#ffffff');
    m.emissiveMap = nightTex;
    m.emissiveIntensity = 1.15;
    if (normalTex) {
      m.normalMap = normalTex;
      m.normalScale.set(0.55, 0.55);
    }
    if (specTex) {
      // Oceans (bright in the specular map) stay glossy, land stays matte.
      m.roughnessMap = specTex;
      m.roughness = 1;
    }
    m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uSunPos = { value: new Vector3(0, 0, 0) };
      shader.uniforms.uSolSpecMap = { value: specTex };
      shader.uniforms.uSolHasSpecMap = { value: specTex ? 1 : 0 };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vSolWorldPos;\nvarying vec3 vSolWorldNormal;\nvarying vec2 vSolUv;',
        )
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvSolWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSolWorldNormal = normalize(mat3(modelMatrix) * objectNormal);\nvSolUv = uv;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vSolWorldPos;\nvarying vec3 vSolWorldNormal;\nvarying vec2 vSolUv;\nuniform vec3 uSunPos;\nuniform sampler2D uSolSpecMap;\nuniform float uSolHasSpecMap;',
        )
        .replace(
          '#include <roughnessmap_fragment>',
          'float specSample = 0.0;\nif (uSolHasSpecMap > 0.5) {\n  specSample = texture2D(uSolSpecMap, vSolUv).g;\n}\nfloat roughnessFactor = uSolHasSpecMap > 0.5 ? mix(0.92, 0.24, smoothstep(0.35, 0.65, specSample)) : roughness;',
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float solFace = dot(normalize(vSolWorldNormal), normalize(uSunPos - vSolWorldPos));
          float solDay = smoothstep(-0.12, 0.3, solFace);
          diffuseColor.rgb *= mix(0.05, 1.0, solDay);
          totalEmissiveRadiance *= (1.0 - solDay);`,
        );
    };
    return m;
  }, [dayTex, nightTex, normalTex, specTex]);

  useEffect(
    () => () => {
      earthMat.dispose();
    },
    [earthMat],
  );

  const cloudMat = useMemo(
    () =>
      new MeshStandardMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.88,
        roughness: 1,
        metalness: 0,
        depthWrite: false,
      }),
    [cloudTex],
  );

  useEffect(
    () => () => {
      cloudMat.dispose();
    },
    [cloudMat],
  );

  const rimMat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uColor: { value: new Color('#6fb7ff') }, uOpacity: { value: 0 } },
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 3.0);
            gl_FragColor = vec4(uColor, rim * uOpacity);
          }
        `,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        side: BackSide,
      }),
    [],
  );

  useEffect(
    () => () => {
      rimMat.dispose();
    },
    [rimMat],
  );

  useFrame(() => {
    if (rimMatRef.current) {
      rimMatRef.current.uniforms.uOpacity.value = rimOpacityRef.current;
    }
    earthMat.opacity = opacityRef.current;
    cloudMat.opacity = opacityRef.current * 0.88;
  });

  return (
    <>
      <mesh ref={baseRef} material={earthMat}>
        <sphereGeometry args={[size, 48, 48]} />
      </mesh>
      <mesh ref={cloudsRef} material={cloudMat} scale={1.025}>
        <sphereGeometry args={[size, 48, 48]} />
      </mesh>
      <mesh material={rimMat} scale={1.1}>
        <sphereGeometry args={[size, 48, 48]} />
      </mesh>
      <SpinDriver baseRef={baseRef} cloudsRef={cloudsRef} spinRef={spinRef} />
    </>
  );
}

/** Applies differential rotation to the earth base + cloud spheres. */
function SpinDriver({
  baseRef,
  cloudsRef,
  spinRef,
}: {
  baseRef: React.RefObject<ThreeMesh>;
  cloudsRef: React.RefObject<ThreeMesh>;
  spinRef: React.MutableRefObject<{ base: number; clouds: number }>;
}) {
  useFrame(() => {
    if (baseRef.current) baseRef.current.rotation.y = spinRef.current.base;
    if (cloudsRef.current) cloudsRef.current.rotation.y = spinRef.current.clouds;
  });
  return null;
}

function Planet({
  cfg,
  index,
  map,
  textures,
  progressRef,
  activeRef,
  reducedMotionRef,
}: {
  cfg: PlanetCfg;
  index: number;
  map: Texture;
  textures: {
    earthDay: Texture | null;
    earthNight: Texture | null;
    earthClouds: Texture | null;
    earthNormal: Texture | null;
    earthSpec: Texture | null;
    saturnRing: Texture | null;
  };
  progressRef: React.MutableRefObject<number>;
  activeRef: React.MutableRefObject<boolean>;
  reducedMotionRef: React.MutableRefObject<boolean>;
}) {
  const posRef = useRef<Group>(null);
  const scaleRef = useRef<Group>(null);
  const spinRef = useRef<Group>(null);
  const angleRef = useRef(Math.random() * Math.PI * 2);
  const earthSpin = useRef({ base: 0, clouds: 0 });
  const opacityRef = useRef(0);
  const rimOpacityRef = useRef(0);
  const scratch = useMemo(() => new Vector3(), []);
  // One-by-one swift balloon growth: each planet gets its own short window,
  // in order (Mercury → Neptune). Never reveals in batches/rounds.
  const revealAt: [number, number] = useMemo(
    () => {
      const start = 0.18 + index * 0.075;
      return [start, start + 0.05] as [number, number];
    },
    [index],
  );

  const mat = useMemo(
    () => new MeshStandardMaterial({ map, roughness: cfg.roughness, metalness: 0, transparent: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map],
  );

  // Orbit ring appears instantly the moment this planet arrives (no delayed global fade).
  const orbitMat = useMemo(
    () =>
      new MeshBasicMaterial({
        color: '#5f7fc9',
        transparent: true,
        opacity: 0,
        side: DoubleSide,
        depthWrite: false,
      }),
    [],
  );

  useEffect(
    () => () => {
      mat.dispose();
      orbitMat.dispose();
    },
    [mat, orbitMat],
  );

  useFrame((_state, delta) => {
    const reducedMotion = reducedMotionRef.current;
    const p = progressRef.current;
    const reveal = smoothstep(revealAt[0], revealAt[1], p);
    opacityRef.current = reveal;
    rimOpacityRef.current = 0.8 * reveal;
    mat.opacity = reveal;
    orbitMat.opacity = reveal > 0.02 ? 0.32 : 0;
    if (activeRef.current && !reducedMotion) {
      angleRef.current += orbitSpeed(cfg.orbitR) * delta;
    }
    orbitPos(cfg.orbitR, angleRef.current, scratch);
    if (posRef.current) posRef.current.position.copy(scratch);
    // Balloon growth: swell from nothing to full size inside its own window.
    if (scaleRef.current) scaleRef.current.scale.setScalar(Math.max(0.0001, reveal));
    if (spinRef.current && activeRef.current && !reducedMotion) {
      spinRef.current.rotation.y += cfg.spin * delta;
      earthSpin.current.base += cfg.spin * delta;
      earthSpin.current.clouds += cfg.spin * 1.35 * delta;
    }
  });

  const isEarth = cfg.key === 'earth';
  const isSaturn = cfg.key === 'saturn';

  return (
    <>
      <group ref={posRef}>
        <group ref={scaleRef} scale={0.0001}>
          <group ref={spinRef}>
            {isEarth && textures.earthDay && textures.earthNight && textures.earthClouds ? (
              <EarthBody
                size={cfg.size}
                dayTex={textures.earthDay}
                nightTex={textures.earthNight}
                cloudTex={textures.earthClouds}
                normalTex={textures.earthNormal}
                specTex={textures.earthSpec}
                spinRef={earthSpin}
                rimOpacityRef={rimOpacityRef}
                opacityRef={opacityRef}
              />
            ) : (
              <mesh material={mat}>
                <sphereGeometry args={[cfg.size, 48, 48]} />
              </mesh>
            )}
          </group>
          {isSaturn && textures.saturnRing && (
            <SaturnRing inner={cfg.size * 1.28} outer={cfg.size * 2.15} map={textures.saturnRing} opacityRef={opacityRef} />
          )}
        </group>
      </group>
      {/* Orbit ring stays centered on the Sun (outside the planet's moving group). */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={orbitMat}>
        <ringGeometry args={[cfg.orbitR - 0.012, cfg.orbitR + 0.012, 160]} />
      </mesh>
    </>
  );
}

function LoadingSun() {
  return null;
}

/* Mirrors the exact media query that applies the generic rotated stage
   (index.css `.mob-sim.mob-sim`). Desktop never matches → zero-touch. */
const SOLAR_LOCKED_MEDIA = '(pointer: coarse) and (orientation: portrait) and (max-width: 1023.5px)';

function isSolarLockedContext(): boolean {
  try {
    return window.matchMedia(SOLAR_LOCKED_MEDIA).matches;
  } catch {
    return false;
  }
}

interface SolarSizeApi {
  setSize: ((w: number, h: number) => void) | null;
  camera: unknown;
  size: { width: number; height: number } | null;
}

/* Inside-Canvas bridge: stashes the R3F store setters for the parent's
   pre-paint force effect. Layout effect (not passive) so the stash exists
   before the parent's layout effect on the very first commit. */
function SolarSizeBridge({ apiRef }: { apiRef: { current: SolarSizeApi } }) {
  const setSize = useThree((s) => s.setSize);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useLayoutEffect(() => {
    apiRef.current = { setSize, camera, size: { width: size.width, height: size.height } };
  });
  return null;
}

/* Background galaxy placement (tuned via temporary panel, now hardcoded).
   Module-level so the memoized Canvas element never sees new identities. */
const SOLAR_GAL_LEFT: GalaxyPlacement = { x: -21.5, y: -8, z: -32, size: 14, opacity: 0.31 };
const SOLAR_GAL_CENTER: GalaxyPlacement = { x: 10, y: -10.5, z: -45, size: 20, opacity: 0.33 };

interface SolarSizeShare {
  expected: { w: number; h: number; aspect: number } | null;
  canvas: HTMLCanvasElement | null;
  onFirstGoodFrame: (() => void) | null;
}

/* R3F renders on its own only while no component claims the render loop;
   SolarRenderGate claims it (priority 1), so this keeps the two from both
   painting the same frame. */
function CanvasAutoRenderOff() {
  const setFrameloop = useThree((s) => s.setFrameloop);
  useLayoutEffect(() => {
    setFrameloop('never');
  }, [setFrameloop]);
  return null;
}

/* PART 2 safety net (locked mobile context only): takes over R3F's frame
   render at priority 1 and SKIPS frames whose camera aspect or backing
   buffer don't match the forced landscape size. A dropped frame is
   imperceptible; a wrong-aspect frame is not. Desktop: expected stays null
   → plain render every frame (identical to auto-render). */
function SolarRenderGate({ shareRef }: { shareRef: { current: SolarSizeShare } }) {
  const skipCountRef = useRef(0);
  const wasSkippingRef = useRef(false);
  useFrame(({ gl, scene, camera }) => {
    const exp = shareRef.current.expected;
    if (!exp) {
      gl.render(scene, camera);
      return;
    }
    let c = shareRef.current.canvas;
    if (!c || !c.isConnected) {
      c = document.querySelector('#solar-system-canvas-wrap canvas') as HTMLCanvasElement | null;
      shareRef.current.canvas = c;
    }
    const cam = camera as unknown as { aspect?: number };
    const aspectOk = typeof cam.aspect === 'number' && Math.abs(cam.aspect - exp.aspect) < 0.02;
    const backingOk = !c || c.width >= c.height;
    if (aspectOk && backingOk) {
      wasSkippingRef.current = false;
      skipCountRef.current = 0;
      gl.render(scene, camera);
      // First confirmed-correct painted frame → lift the mount cover (once).
      shareRef.current.onFirstGoodFrame?.();
      return;
    }
    skipCountRef.current += 1;
    wasSkippingRef.current = true;
  }, 1);
  return null;
}

export default function SolarSystemVisual({ progress, running = false, depth = 0.5 }: FocusVisualProps & { depth?: number }) {
  const reducedMotion = useReducedMotion();
  // While the media query is still being read (first paint) the hook reports
  // false; flipping it a tick later used to change a Canvas dependency and
  // rebuild the whole scene. The rows inside the Canvas now read this ref and
  // restyle in place when the setting actually changes.
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const value = clamp01(progress);
  const complete = value >= 1;
  // Reduced-motion users skip the formation entirely: settled system only.
  const p = reducedMotion ? 1 : value;
  const progressRef = useRef(p);
  progressRef.current = p;
  const depthRef = useRef(0.5);
  depthRef.current = depth;
  const activeRef = useRef(running || complete);
  activeRef.current = running || complete;

  // Perf: low-end budget phones get DPR 1.0, no antialiasing, and skip the
  // CPU-heavy TIFF normal/specular decodes. Desktop is always 'high' →
  // pixel-identical to before. Static per page load.
  const lowQ = useMemo(() => getDeviceQuality() === 'low', []);

  const [loop, setLoop] = useState(true);
  // Stable ref for the mobile-only size fix (layout-dims measurement).
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // Stashed R3F store setters (filled by SolarSizeBridge inside Canvas).
  const sizeApiRef = useRef<SolarSizeApi>({ setSize: null, camera: null, size: null });
  // Forced-size record for the render gate (written by forceSolarSize).
  const sizeShareRef = useRef<SolarSizeShare>({ expected: null, canvas: null, onFirstGoodFrame: null });

  // Mount cover (mobile locked context only): opaque until the first
  // confirmed-correct frame, then smooth fade — once, mount only.
  const [coverMounted, setCoverMounted] = useState(() => {
    try {
      return isSolarLockedContext();
    } catch {
      return false;
    }
  });
  const [coverLifted, setCoverLifted] = useState(false);
  const coverTimerRef = useRef(0);
  // Ref-stable: only refs + stable setState, so the mount-captured instance
  // stays valid forever.
  const liftCover = () => {
    sizeShareRef.current.onFirstGoodFrame = null;
    setCoverLifted(true);
    window.clearTimeout(coverTimerRef.current);
    coverTimerRef.current = window.setTimeout(() => setCoverMounted(false), 250);
  };

  // Mobile-only pre-paint force: single authoritative source
  // (wrapper clientWidth/clientHeight). No timers, no retries.
  const forceSolarSize = (src: string): boolean => {
    const el = wrapRef.current;
    const api = sizeApiRef.current;
    if (!el || !api.setSize) return false;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w < 1 || h < 1 || w <= h) return false; // locked stage is landscape
    api.setSize(w, h);
    sizeShareRef.current.expected = { w, h, aspect: w / h };
    const cam = api.camera as unknown as { aspect?: number; updateProjectionMatrix?: () => void } | null;
    if (cam && typeof cam.aspect === 'number') {
      cam.aspect = w / h;
      cam.updateProjectionMatrix?.();
    }
    return true;
  };

  // Runs after EVERY commit (child CanvasImpl's configure first, then this),
  // always BEFORE paint — a wrong frame can never reach the screen.
  // Desktop: gate fails → zero-touch.
  useLayoutEffect(() => {
    if (window.innerWidth >= 1024) return;
    if (!isSolarLockedContext()) return;
    const el = wrapRef.current;
    const api = sizeApiRef.current;
    if (!el || !api.setSize || !api.size) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w < 1 || h < 1 || w <= h) return;
    if (Math.round(api.size.width) !== w || Math.round(api.size.height) !== h) {
      forceSolarSize('commit');
    }
  });
  // CameraRig multiplies the base position by this factor every frame — the
  // Canvas camera must start pre-corrected, otherwise the first frame renders
  // uncorrected and the whole scene visibly jumps once ("shift at start").
  const camK = 0.65 + depth * 1.9;
  useEffect(() => {
    const onVis = () => setLoop(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // The scene no longer re-keys on a reduced-motion change: settle the system
  // in place (outer planets catch up progressively, static star twinkle).
  useEffect(() => {
    progressRef.current = reducedMotion ? 1 : value;
  }, [reducedMotion, value]);

  // Resize/orientation re-force (covers RO refires that don't re-render
  // the parent) + gate-confirmed cover lift wiring.
  useEffect(() => {
    if (window.innerWidth >= 1024) return;
    const onResize = () => {
      if (!isSolarLockedContext()) {
        liftCover();
        return;
      }
      forceSolarSize('resize');
    };
    const onOrient = () => {
      if (!isSolarLockedContext()) {
        liftCover();
        return;
      }
      forceSolarSize('orientationchange');
    };
    // Gate-confirmed first good frame lifts the mount cover (once).
    sizeShareRef.current.onFirstGoodFrame = liftCover;
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onOrient);
    return () => {
      sizeShareRef.current.onFirstGoodFrame = null;
      window.clearTimeout(coverTimerRef.current);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrient);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { texture: sunTex, error: sunError, isLoading: sunLoading } = useTextureLoader(TEX.sun);
  const { texture: mercuryTex, error: mercuryError, isLoading: mercuryLoading } = useTextureLoader(TEX.mercury);
  const { texture: venusTex, error: venusError, isLoading: venusLoading } = useTextureLoader(TEX.venus);
  const { texture: earthDayTex, error: earthDayError, isLoading: earthDayLoading } = useTextureLoader(TEX.earthDay);
  const { texture: earthNightTex, error: earthNightError, isLoading: earthNightLoading } = useTextureLoader(TEX.earthNight);
  const { texture: earthCloudsTex, error: earthCloudsError, isLoading: earthCloudsLoading } = useTextureLoader(TEX.earthClouds);
  const { texture: earthNormalTex, error: earthNormalError, isLoading: earthNormalLoading } = useTiffTexture(lowQ ? null : TEX.earthNormal);
  const { texture: earthSpecTex, error: earthSpecError, isLoading: earthSpecLoading } = useTiffTexture(lowQ ? null : TEX.earthSpec);
  const { texture: marsTex, error: marsError, isLoading: marsLoading } = useTextureLoader(TEX.mars);
  const { texture: jupiterTex, error: jupiterError, isLoading: jupiterLoading } = useTextureLoader(TEX.jupiter);
  const { texture: saturnTex, error: saturnError, isLoading: saturnLoading } = useTextureLoader(TEX.saturn);
  const { texture: ringTex, error: ringError, isLoading: ringLoading } = useTextureLoader(TEX.saturnRing);
  const { texture: uranusTex, error: uranusError, isLoading: uranusLoading } = useTextureLoader(TEX.uranus);
  const { texture: neptuneTex, error: neptuneError, isLoading: neptuneLoading } = useTextureLoader(TEX.neptune);
  const { texture: galaxyWhirlpoolTex } = useTextureLoader(TEX.galaxyWhirlpool);
  const { texture: galaxyAndromedaTex } = useTextureLoader(TEX.galaxyAndromeda);

  const firstError =
    sunError ??
    mercuryError ??
    venusError ??
    earthDayError ??
    earthNightError ??
    earthCloudsError ??
    earthNormalError ??
    earthSpecError ??
    marsError ??
    jupiterError ??
    saturnError ??
    ringError ??
    uranusError ??
    neptuneError ??
    null;

  // Color maps render in sRGB (shared cache: every consumer wants this).
  const colorMaps = useMemo(
    () =>
      [
        sunTex,
        mercuryTex,
        venusTex,
        earthDayTex,
        earthNightTex,
        earthCloudsTex,
        marsTex,
        jupiterTex,
        saturnTex,
        ringTex,
        uranusTex,
        neptuneTex,
        galaxyWhirlpoolTex,
        galaxyAndromedaTex,
      ].filter((t): t is Texture => !!t),
    [
      sunTex,
      mercuryTex,
      venusTex,
      earthDayTex,
      earthNightTex,
      earthCloudsTex,
      marsTex,
      jupiterTex,
      saturnTex,
      ringTex,
      uranusTex,
      neptuneTex,
      galaxyWhirlpoolTex,
      galaxyAndromedaTex,
    ],
  );
  useEffect(() => {
    for (const t of colorMaps) t.colorSpace = SRGBColorSpace;
  }, [colorMaps]);

  const glowCool = useMemo(() => createGlowTexture('150,190,255'), []);
  const glowHot = useMemo(() => createGlowTexture('238,244,255'), []);
  useEffect(
    () => () => {
      glowCool.dispose();
      glowHot.dispose();
    },
    [glowCool, glowHot],
  );

  if (firstError) {
    return (
      <ModelVisualFallback
        visualLabel="Solar System"
        reason={firstError}
        progress={value}
        running={running}
        duration={0}
      />
    );
  }

  const ready =
    !sunLoading &&
    !mercuryLoading &&
    !venusLoading &&
    !earthDayLoading &&
    !earthNightLoading &&
    !earthCloudsLoading &&
    !earthNormalLoading &&
    !earthSpecLoading &&
    !marsLoading &&
    !jupiterLoading &&
    !saturnLoading &&
    !ringLoading &&
    !uranusLoading &&
    !neptuneLoading &&
    !!sunTex &&
    !!mercuryTex &&
    !!venusTex &&
    !!earthDayTex &&
    !!earthNightTex &&
    !!earthCloudsTex &&
    !!marsTex &&
    !!jupiterTex &&
    !!saturnTex &&
    !!ringTex &&
    !!uranusTex &&
    !!neptuneTex;

  // PART 1 isolation: the SAME Canvas element object across timer ticks, so
  // R3F's dep-less configure effect never re-runs with the stale rotated
  // bbox (React bails out on identical element references — no memo import
  // needed). Deps change only on texture load / ready flip / visibility.
  const canvasEl = useMemo(() => {
    const mapsByKey: Record<string, Texture | null> = {
      mercury: mercuryTex,
      venus: venusTex,
      earth: earthDayTex,
      mars: marsTex,
      jupiter: jupiterTex,
      saturn: saturnTex,
      uranus: uranusTex,
      neptune: neptuneTex,
    };
    return (
      <Canvas
        camera={{ position: [0, 8.5 * camK, 13 * camK], fov: 40, near: 0.1, far: 120 }}
        dpr={lowQ ? [1, 1] : [1, 1.75]}
        frameloop={loop ? 'always' : 'never'}
        gl={{ antialias: !lowQ, alpha: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = 1.12;
        }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <SolarSizeBridge apiRef={sizeApiRef} />
        {/*
          The render gate owns the render and may SKIP frames, so R3F's default
          auto-render must be switched off or the skipped frame would still be
          painted — a one-frame dropout every time the aspect check hiccuped,
          which reads as the scene flickering.
        */}
        <CanvasAutoRenderOff />
        <SolarRenderGate shareRef={sizeShareRef} />
        <ambientLight intensity={0.38} color="#8fa8d8" />
        {galaxyWhirlpoolTex && galaxyAndromedaTex ? (
          <FarBackgroundGalaxies
            texWhirlpool={galaxyWhirlpoolTex}
            texAndromeda={galaxyAndromedaTex}
            left={SOLAR_GAL_LEFT}
            center={SOLAR_GAL_CENTER}
          />
        ) : null}
        <BackgroundStars reducedMotionRef={reducedMotionRef} />
        {ready && sunTex ? (
          <>
            <Sun
              map={sunTex}
              progressRef={progressRef}
              activeRef={activeRef}
              reducedMotionRef={reducedMotionRef}
              glowCool={glowCool}
              glowHot={glowHot}
            />
            {PLANETS.map((cfg, index) => {
              const map = mapsByKey[cfg.key];
              if (!map) return null;
              return (
                <Planet
                  key={cfg.key}
                  cfg={cfg}
                  index={index}
                  map={map}
                  textures={{
                    earthDay: earthDayTex,
                    earthNight: earthNightTex,
                    earthClouds: earthCloudsTex,
                    earthNormal: earthNormalTex,
                    earthSpec: earthSpecTex,
                    saturnRing: ringTex,
                  }}
                  progressRef={progressRef}
                  activeRef={activeRef}
                  reducedMotionRef={reducedMotionRef}
                />
              );
            })}
            <CameraRig depthRef={depthRef} />
          </>
        ) : (
          <LoadingSun />
        )}
      </Canvas>
    );
  }, [
    sunTex, mercuryTex, venusTex, earthDayTex, earthNightTex, earthCloudsTex,
    earthNormalTex, earthSpecTex, marsTex, jupiterTex, saturnTex, ringTex,
    uranusTex, neptuneTex, galaxyWhirlpoolTex, galaxyAndromedaTex,
    ready, loop, camK, glowCool, glowHot, lowQ,
  ]);

  return (
    <div id="solar-system-canvas-wrap" ref={wrapRef} className="relative h-full w-full overflow-hidden bg-black">
      {canvasEl}
      <div
        className="pointer-events-none absolute inset-0"
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse at center, transparent 62%, rgba(0,0,0,.35) 85%, rgba(0,0,0,1) 100%)',
        }}
      />
      {/* Mount cover (mobile locked only): hides the one-time mount
          wrong-frame until the gate confirms a correct frame, then fades. */}
      {coverMounted && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-[#090b0a] transition-opacity duration-200"
          style={{ opacity: coverLifted ? 0 : 1 }}
        />
      )}
    </div>
  );
}

/** Keeps the system framed at a constant distance; `depth` (0..1) lets the
 *  user push the whole system back or pull it front. No progress-driven zoom. */
function CameraRig({ depthRef }: { depthRef: React.MutableRefObject<number> }) {
  const base = useMemo(() => new Vector3(0, 8.5, 13), []);
  useFrame(({ camera }) => {
    // depth 0 = close/front (x0.65), 0.5 = default (x1), 1 = far/back (x1.6)
    const k = 0.65 + depthRef.current * 1.9;
    camera.position.copy(base).multiplyScalar(k);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

preloadAssets(
  TEX.sun,
  TEX.mercury,
  TEX.venus,
  TEX.earthDay,
  TEX.earthNight,
  TEX.earthClouds,
  TEX.mars,
  TEX.jupiter,
  TEX.saturn,
  TEX.saturnRing,
  TEX.uranus,
  TEX.neptune,
  TEX.galaxyWhirlpool,
  TEX.galaxyAndromeda,
);
