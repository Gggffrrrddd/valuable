import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { CanvasTexture, ClampToEdgeWrapping, Group, Mesh, SRGBColorSpace, Texture } from 'three';
import {
  ModelVisualFallback,
  createWrapTextureMaterial,
  normalizeModel,
  useModelLoader,
  useTextureLoader,
} from '@/components/focus-visuals/model-core';
import { getDeviceQuality } from '@/lib/devicePerf';
import { resolveAvatarCharacter } from '@/lib/character';
import Chairs from './Chairs';
import Books from './Books';
import OpenBooks from './OpenBooks';
import PenHolders from './PenHolders';
import Plant from './Plant';
import SittingCharacter from './SittingCharacter';
import SittingGirl from './SittingGirl';
import type { ObjectTransform } from './transformConfig';
import type { SeatOccupant } from './TableScene';

export type { SeatOccupant };
const TABLE_OBJ_URL = '/visuals/table/table-3d.obj';
const TABLE_TEXTURE_URL = '/visuals/table/table-3d-texture.png';
const WALL_TEXTURE_URL = '/visuals/table/wall-texture.png';

/** Back-wall image placement: left/right, up/down, zoom, and in-plane tilt. */
export interface WallTransform {
  positionX: number;
  positionY: number;
  zoom: number;
  /** In-plane spin of the image (radians): positive = anticlockwise. */
  rotation: number;
}

export const DEFAULT_WALL_TRANSFORM: WallTransform = {
  positionX: -4.78,
  positionY: 0.53,
  zoom: 12.23,
  rotation: -0.03,
};

/** "STAY FOCUSED" wall sign placement: left/right, up/down, and size. */
export interface SignTransform {
  positionX: number;
  positionY: number;
  zoom: number;
}

export const DEFAULT_SIGN_TRANSFORM: SignTransform = {
  positionX: -0.11,
  positionY: 0.96,
  zoom: 0.57,
};

export interface TableTransform {
  scale: number;
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  cameraDistance: number;
  cameraHeight: number;
}

export const DEFAULT_TABLE_TRANSFORM: TableTransform = {
  scale: 0.74,
  positionX: -0.05,
  positionY: 0.64,
  positionZ: 0.66,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
  cameraDistance: 5.4,
  cameraHeight: 3.4,
};

function TableModel({
  model,
  texture,
  transform,
  spin,
}: {
  model: Group;
  texture: Texture;
  transform: TableTransform;
  spin: boolean;
}) {
  const staged = useMemo(() => {
    const clone = model.clone(true);
    const material = createWrapTextureMaterial([texture], {
      roughness: 0.24,
      metalness: 0.36,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
      sheen: 0.18,
      sheenColor: '#e2d3b8',
    });
    clone.traverse((child) => {
      if (child instanceof Mesh) child.material = material;
    });
    // Model spans ~1.1 units; normalize to a 3.2-unit table.
    normalizeModel(clone, 3.2);
    return clone;
  }, [model, texture]);

  return (
    <group
      position={[transform.positionX, transform.positionY, transform.positionZ]}
      rotation={[transform.rotationX, transform.rotationY, transform.rotationZ]}
      scale={transform.scale}
    >
      <TableSpin enabled={spin}>
        <primitive object={staged} />
      </TableSpin>
    </group>
  );
}

/* Mirrors the exact media query that applies the generic rotated stage
   (index.css `.mob-sim.mob-sim`). Desktop never matches → zero-touch. */
const LOCKED_MEDIA = '(pointer: coarse) and (orientation: portrait) and (max-width: 1023.5px)';

function isLockedContext(): boolean {
  try {
    return window.matchMedia(LOCKED_MEDIA).matches;
  } catch {
    return false;
  }
}

/* Mobile-only fix: force R3F to the wrapper's LAYOUT size (clientWidth/
   clientHeight are transform-unaware, so they read the true landscape stage
   852×393 instead of react-use-measure's rotated bbox 393×852). */
function CanvasSizeFix({ wrapRef }: { wrapRef: React.RefObject<HTMLDivElement | null> }) {
  const sw = useThree((s) => s.size.width);
  const sh = useThree((s) => s.size.height);
  const setSize = useThree((s) => s.setSize);
  const camera = useThree((s) => s.camera);
  const forcedRef = useRef<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!isLockedContext()) return;
    const apply = () => {
      const el = wrapRef.current;
      if (!el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w < 1 || h < 1) return;
      setSize(w, h);
      // Belt-and-braces per spec: camera aspect follows the forced size.
      const cam = camera as { aspect?: number; updateProjectionMatrix?: () => void };
      if (typeof cam.aspect === 'number') {
        cam.aspect = w / h;
        cam.updateProjectionMatrix?.();
      }
      forcedRef.current = { w, h };
    };
    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Guard: if R3F's auto-measure overwrites with the rotated bbox later,
  // re-force from layout dims (stable — no loop: forced size fails the check).
  useEffect(() => {
    if (!isLockedContext()) return;
    const el = wrapRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w < 1 || h < 1) return;
    if (w > h && sw < sh) {
      setSize(w, h);
      forcedRef.current = { w, h };
    }
  }, [sw, sh, setSize, wrapRef]);

  return null;
}

function TableScene3DImpl({
  self,
  friends = [],
  transform = DEFAULT_TABLE_TRANSFORM,
  chairs = [],
  characterTransforms,
  girlTransforms,
  bookTransforms,
  openBookTransforms,
  plantTransforms,
  penHolderTransforms,
  chairsVisible = false,
  booksVisible = false,
  charactersVisible = false,
  wallTransform = DEFAULT_WALL_TRANSFORM,
  signTransform = DEFAULT_SIGN_TRANSFORM,
  spin = false,
}: {
  self?: SeatOccupant;
  friends?: SeatOccupant[];
  showAnchors?: boolean;
  transform?: TableTransform;
  /** Per-chair transforms; one chair renders per entry. */
  chairs?: ObjectTransform[];
  /** Per-seat character chair transforms; one character renders per entry. */
  characterTransforms?: ObjectTransform[];
  /** Per-seat girl character transforms; one girl renders per entry. */
  girlTransforms?: ObjectTransform[];
  /** Per-seat closed-book transforms; one closed book renders per entry. */
  bookTransforms?: ObjectTransform[];
  /** Per-seat open-book transforms; one open book renders per entry. */
  openBookTransforms?: ObjectTransform[];
  /** Plant transforms; one plant renders per entry. */
  plantTransforms?: ObjectTransform[];
  /** Pen holder transforms; one holder renders per entry. */
  penHolderTransforms?: ObjectTransform[];
  /** Hide the empty OBJ chairs without unmounting them. */
  chairsVisible?: boolean;
  /** Hide the closed books without unmounting them. */
  booksVisible?: boolean;
  /** Hide the boy sitting characters without unmounting them. */
  charactersVisible?: boolean;
  /** Back-wall image placement (left/right, up/down, zoom). */
  wallTransform?: WallTransform;
  /** "STAY FOCUSED" sign placement (left/right, up/down, size). */
  signTransform?: SignTransform;
  /** Master rotation: spins table in place and orbits chairs/characters with it. */
  spin?: boolean;
}) {
  const hue = useMemo(() => Math.random() * 360, []);
  // Perf: low-end budget phones get DPR 1.0, no antialiasing, no shadow maps.
  // Desktop is always 'high' → pixel-identical to before. Static per load.
  const lowQ = useMemo(() => getDeviceQuality() === 'low', []);
  const { model, error: modelError } = useModelLoader(TABLE_OBJ_URL);
  const { texture, error: textureError } = useTextureLoader(TABLE_TEXTURE_URL);
  // Stable ref for the mobile-only size fix (layout-dims measurement).
  const wrapRef = useRef<HTMLDivElement | null>(null);

  /*
   * Seat contract (matches the 2D scene): seat 0 is you, seats 1-5 are friends
   * in their stable sorted order. Presence decides whether a seat is occupied:
   *   offline      -> empty chair, no character
   *   focusing     -> character seated, open book
   *   idle/paused  -> character seated, closed book
   * The character comes from the occupant's own saved profile choice, never the
   * viewer's, so friends always see each other's real avatar.
   */
  const occupancy = useMemo(() => {
    const seats: { index: number; occupant: SeatOccupant }[] = [];
    if (self) seats.push({ index: 0, occupant: self });
    for (const friend of friends) {
      if (seats.length >= 6) break;
      seats.push({ index: seats.length, occupant: friend });
    }
    return seats;
  }, [self, friends]);

  // Presence polls hand over a brand-new occupants array every tick, and the
  // seat lists below are rebuilt from it. Keyed on a signature rather than the
  // array identity, so an unchanged table keeps the SAME transform arrays:
  // otherwise every poll re-keyed the characters/books/chairs props, cloned
  // them again and dropped props the moment a friend went offline — a visible
  // blink at the poll cadence even when nothing had actually changed.
  const seatSignature = occupancy
    .map((seat) => `${seat.index}:${seat.occupant.id}:${seat.occupant.status}:${seat.occupant.avatarCharacter ?? ''}`)
    .join('|');

  const seats = useMemo(
    () => ({
      present: occupancy.filter((seat) => seat.occupant.status !== 'offline'),
        absentFriends: occupancy.filter(
          (seat) => seat.index > 0 && seat.occupant.status === 'offline',
        ),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature],
  );
  const presentSeats = seats.present;
  const absentFriendSeats = seats.absentFriends;

  const pick = <T,>(items: (T | undefined)[]): T[] =>
    items.filter((item): item is T => item !== undefined);

  // One character model per PRESENT seat, using that seat's transform for the
  // occupant's chosen character. Absent seats contribute nothing. Memoized on
  // the seat signature so a poll that changes nothing keeps the same arrays.
  const boySeatTransforms = useMemo(
    () =>
      charactersVisible
        ? pick(
            presentSeats
              .filter((seat) => resolveAvatarCharacter(seat.occupant.avatarCharacter) === 'boy')
              .map((seat) => characterTransforms?.[seat.index]),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature, charactersVisible, characterTransforms],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const girlSeatTransforms = useMemo(
    () =>
      charactersVisible
        ? pick(
            presentSeats
              .filter((seat) => resolveAvatarCharacter(seat.occupant.avatarCharacter) === 'girl')
              .map((seat) => girlTransforms?.[seat.index]),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature, charactersVisible, girlTransforms],
  );

  // Your own seat (index 0) is the active study view: open book whenever you
  // are present and not paused. Friends keep the timer rule — only an active
  // focus session opens their book; idle/paused keeps it closed.
  const hasOpenBook = (seat: { index: number; occupant: SeatOccupant }) =>
    seat.occupant.status === 'focusing' ||
    (seat.index === 0 && seat.occupant.status === 'online-idle');

  const openBookSeats = useMemo(
    () =>
      pick(presentSeats.filter(hasOpenBook).map((seat) => openBookTransforms?.[seat.index])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature, openBookTransforms],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const closedBookSeats = useMemo(
    () =>
      booksVisible
        ? pick(
            presentSeats
              .filter((seat) => !hasOpenBook(seat))
              .map((seat) => bookTransforms?.[seat.index]),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature, booksVisible, bookTransforms],
  );

  // Only assigned friend seats that are offline show an empty chair. Unassigned
  // seats stay hidden exactly as before, so a full table looks unchanged.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const emptyChairSeats = useMemo(
    () => (chairsVisible ? pick(absentFriendSeats.map((seat) => chairs[seat.index])) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seatSignature, chairsVisible, chairs],
  );

  const error = modelError ?? textureError;

  if (error) {
    return <ModelVisualFallback visualLabel="Study table" reason={error} progress={0} />;
  }
  if (!model || !texture) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="text-xs text-stone-600 animate-pulse-soft">Preparing the table…</div>
      </div>
    );
  }

  return (
    <div id="study-table-canvas-wrap" ref={wrapRef} className="absolute inset-0">
      <Canvas
        camera={{ position: [0, transform.cameraHeight, transform.cameraDistance], fov: 38 }}
        dpr={lowQ ? [1, 1] : [1, 1.5]}
        shadows={!lowQ}
        gl={{ alpha: true, antialias: !lowQ, powerPreference: 'high-performance' }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <CanvasSizeFix wrapRef={wrapRef} />
        <ambientLight intensity={0.34} color="#d8d1c7" />
        <spotLight
          position={[1.4, 5.6, 3.2]}
          intensity={9.4}
          color="#ffe0ac"
          angle={0.52}
          penumbra={1}
          distance={14}
          decay={1.6}
          castShadow={!lowQ}
          shadow-mapSize={[1024, 1024]}
        />
        <pointLight position={[-2.2, 1.1, -1.6]} intensity={0.9} distance={7} decay={2} color={`hsl(${hue}, 75%, 63%)`} />
        <pointLight position={[2.6, 1.4, 1.8]} intensity={0.6} distance={6} decay={2} color="#f4cea0" />

        <TableModel model={model} texture={texture} transform={transform} spin={spin} />
        <ChairOrbit enabled={spin} center={[transform.positionX, transform.positionZ]}>
          {emptyChairSeats.length > 0 ? (
            <Chairs transforms={emptyChairSeats} origin={[transform.positionX, transform.positionZ]} />
          ) : null}
          {boySeatTransforms.length > 0 ? (
            <SittingCharacter
              transforms={boySeatTransforms}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
          {girlSeatTransforms.length > 0 ? (
            <SittingGirl
              transforms={girlSeatTransforms}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
          {closedBookSeats.length > 0 ? (
            <Books
              transforms={closedBookSeats}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
          {openBookSeats.length > 0 ? (
            <OpenBooks
              transforms={openBookSeats}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
          {plantTransforms ? (
            <Plant
              transforms={plantTransforms}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
          {penHolderTransforms ? (
            <PenHolders
              transforms={penHolderTransforms}
              origin={[transform.positionX, transform.positionZ]}
            />
          ) : null}
        </ChairOrbit>
        <Floor shadowsOn={!lowQ} />
        <Wall transform={wallTransform} />
        <WallSign transform={signTransform} />
      </Canvas>
    </div>
  );
}

function Floor({ shadowsOn }: { shadowsOn: boolean }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow={shadowsOn}>
      <circleGeometry args={[5.4, 64]} />
      <meshStandardMaterial color="#ffffff" roughness={0.92} metalness={0.04} />
    </mesh>
  );
}

function Wall({ transform }: { transform: WallTransform }) {
  const { texture } = useTextureLoader(WALL_TEXTURE_URL);
  const mapped = useMemo(() => {
    if (!texture) return null;
    const t = texture.clone();
    t.needsUpdate = true;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    t.repeat.set(transform.zoom, transform.zoom);
    t.offset.set((1 - transform.zoom) / 2, (1 - transform.zoom) / 2);
    return t;
  }, [texture, transform.zoom]);
  useEffect(() => () => mapped?.dispose(), [mapped]);

  // Nothing until the image is ready — an opaque placeholder plane would show
  // up as a second dark "wall" behind the artwork.
  if (!mapped) return null;

  return (
    <mesh
      position={[transform.positionX, transform.positionY, -3.6]}
      rotation={[0, 0, transform.rotation]}
      renderOrder={-1}
    >
      <planeGeometry args={[14, 16]} />
      {/* transparent + alphaTest: the PNG's clear areas fall through to the
          scene instead of rendering as an opaque black rectangle. */}
      <meshBasicMaterial
        map={mapped}
        transparent
        alphaTest={0.01}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}

/**
 * Builds the "STAY FOCUSED" wall sign on a canvas: wide-tracked serif caps
 * filled with a champagne-gold gradient, a soft warm bloom, and a hairline
 * rule beneath. Rendered on a transparent background so only the lettering
 * lands on the wall.
 */
function createFocusSignTexture(): CanvasTexture {
  const width = 2048;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new CanvasTexture(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return texture;

  const text = 'STAY FOCUSED';
  const fontSize = 170;
  const tracking = 36;
  ctx.font = `500 ${fontSize}px Georgia, "Times New Roman", serif`;

  // Measure with manual tracking so the lettering stays optically centered.
  const advances = [...text].map((ch) => ctx.measureText(ch).width);
  const total = advances.reduce((sum, w) => sum + w, 0) + tracking * (text.length - 1);
  let x = (width - total) / 2;
  const baseline = height / 2 + fontSize * 0.34;

  // Champagne gradient: bright top edge falling to a warm gold base.
  const gradient = ctx.createLinearGradient(0, height * 0.24, 0, height * 0.82);
  gradient.addColorStop(0, '#fffdf7');
  gradient.addColorStop(0.46, '#f6e3ba');
  gradient.addColorStop(1, '#c6a469');

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = gradient;
  ctx.shadowColor = 'rgba(255, 238, 196, 0.6)';
  ctx.shadowBlur = 30;
  for (const [i, ch] of [...text].entries()) {
    ctx.fillText(ch, x, baseline);
    x += advances[i] + tracking;
  }

  // Soft second pass for a deeper halo behind the glyphs.
  ctx.shadowColor = 'rgba(255, 214, 140, 0.32)';
  ctx.shadowBlur = 60;
  x = (width - total) / 2;
  for (const [i, ch] of [...text].entries()) {
    ctx.fillText(ch, x, baseline);
    x += advances[i] + tracking;
  }

  // Hairline rule centred under the wordmark.
  ctx.shadowBlur = 0;
  const ruleY = baseline + 46;
  const ruleHalf = total * 0.24;
  const rule = ctx.createLinearGradient(width / 2 - ruleHalf, 0, width / 2 + ruleHalf, 0);
  rule.addColorStop(0, 'rgba(214, 178, 108, 0)');
  rule.addColorStop(0.5, 'rgba(246, 227, 186, 0.85)');
  rule.addColorStop(1, 'rgba(214, 178, 108, 0)');
  ctx.strokeStyle = rule;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(width / 2 - ruleHalf, ruleY);
  ctx.lineTo(width / 2 + ruleHalf, ruleY);
  ctx.stroke();

  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function WallSign({ transform }: { transform: SignTransform }) {
  const sign = useMemo(() => createFocusSignTexture(), []);
  useEffect(() => () => sign.dispose(), [sign]);

  return (
    <mesh
      position={[transform.positionX, transform.positionY, -3.45]}
      scale={transform.zoom}
      renderOrder={1}
    >
      <planeGeometry args={[6.5, 1.625]} />
      <meshBasicMaterial map={sign} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

const TableSpin = ({
  children,
  enabled,
}: {
  children: ReactNode;
  enabled: boolean;
}) => {
  const ref = useRef<Group>(null);
  useFrame((_state, delta) => {
    if (enabled && ref.current) ref.current.rotation.y += delta * 0.02;
  });
  return <group ref={ref}>{children}</group>;
};

const ChairOrbit = ({
  children,
  enabled,
  center,
}: {
  children: ReactNode;
  enabled: boolean;
  center: [number, number];
}) => {
  const ref = useRef<Group>(null);
  useFrame((_state, delta) => {
    if (enabled && ref.current) ref.current.rotation.y += delta * 0.02;
  });
  return <group ref={ref} position={[center[0], 0, center[1]]}>{children}</group>;
};

/* Perf: the scene is a pure function of its props, and every prop the study
   table passes is reference-stable (constants + memoized seat arrays). Without
   memo, each 6s presence poll re-reconciled the entire ~500k-triangle scene
   graph on the UI thread. Same output, no visual change. */
export default memo(TableScene3DImpl);
