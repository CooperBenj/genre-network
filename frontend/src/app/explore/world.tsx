'use client';

// The 3D scene for /explore: a walkable dark field where genre markers
// glow out of the fog. Subgenres stay hidden until their parent is explored
// (walked into); bands scatter as small artifacts around explored genres.
// Markers switch level-of-detail by camera distance: within LOD_NEAR they
// render a labelled, haloed sphere; beyond it, a bare low-poly glow.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { advance, useFrame, useThree } from '@react-three/fiber';
import { Detailed, PointerLockControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Band, Genre } from '@/lib/catalog';
import { bandColor, genreColor, type Vec3 } from './layout3d';

export const EYE_HEIGHT = 1.7;
const WALK_SPEED = 9;
const RUN_SPEED = 18;
const WORLD_BOUND = 300;
// Keep the camera off the vertical poles so the view can't flip.
const PITCH_MARGIN = 0.2;
// Walking this close to an unexplored marker unseals it.
const EXPLORE_RADIUS = 7;
// Crosshair picks up band artifacts within this range.
const PICK_RANGE = 20;
// Full-detail (halo) markers within this distance; cheap glows beyond.
export const LOD_NEAR = 48;
// Text labels only exist this close to the camera — beyond it, markers are
// shape + color only. Game-world label culling: without it every name in
// the field renders at once and the scene reads as a flat tag cloud.
export const LABEL_RANGE = 18;
// Hard cap on simultaneous labels; nearest win. Even within LABEL_RANGE a
// dense cluster can put 25+ names in range, which is unreadable.
export const MAX_LABELS = 12;
// Extra distance falloff on top of natural perspective: full size up close,
// then scale shrinks ~1/d so apparent size drops ~1/d² — near markers read
// meaningfully larger than far ones instead of a uniform bead string.
const SCALE_FULL_WITHIN = 12;
const SCALE_MIN = 0.35;

export const FOG_COLOR = '#0b0d12';

const MARKER_RADIUS: Record<number, number> = { 1: 1.5, 2: 1.0, 3: 0.65 };
const LABEL_SIZE: Record<number, number> = { 1: 1.05, 2: 0.72, 3: 0.5 };
const LABEL_FONT_PX = 64;

function makeLabelTexture(text: string, color: string) {
  const font = `700 ${LABEL_FONT_PX}px ui-monospace, 'Cascadia Mono', 'Roboto Mono', monospace`;
  const pad = LABEL_FONT_PX * 0.35;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  canvas.width = Math.max(2, Math.ceil(ctx.measureText(text).width + pad * 2));
  canvas.height = Math.ceil(LABEL_FONT_PX * 1.4 + pad);
  ctx.font = font; // canvas resize resets 2d state
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = LABEL_FONT_PX * 0.18;
  ctx.strokeStyle = FOG_COLOR;
  ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: canvas.width / canvas.height };
}

/** Camera-facing text label drawn into a canvas-2D texture on a sprite.
 *
 * Deliberately not drei's <Text>: troika renders its glyph atlas through a
 * second WebGL context, and that context's SDF generation pass (instanced
 * draws + readPixels) makes drivers reset the main canvas context —
 * "THREE.WebGLRenderer: Context Lost" seconds after /explore loaded.
 * Canvas 2D touches no extra GL state. The texture is built on the
 * sprite's first actual render, so labels hidden behind the far LOD or
 * fog-of-war cost nothing until approached. */
function SpriteLabel({
  text,
  color,
  fontSize,
  position,
}: {
  text: string;
  color: string;
  fontSize: number;
  position: Vec3;
}) {
  const made = useRef<{ texture: THREE.CanvasTexture; aspect: number } | null>(null);

  const ref = useCallback(
    (sprite: THREE.Sprite | null) => {
      if (!sprite) return;
      sprite.onBeforeRender = () => {
        if (made.current) return;
        made.current = makeLabelTexture(text, color);
        const material = sprite.material as THREE.SpriteMaterial;
        material.map = made.current.texture;
        material.opacity = 1;
        material.needsUpdate = true;
        const height = fontSize * 1.75;
        sprite.scale.set(height * made.current.aspect, height, 1);
      };
    },
    [text, color, fontSize],
  );

  useEffect(
    () => () => {
      made.current?.texture.dispose();
      made.current = null;
    },
    [],
  );

  return (
    <sprite ref={ref} position={position} scale={[0.001, 0.001, 1]}>
      <spriteMaterial transparent opacity={0} depthWrite={false} />
    </sprite>
  );
}

export type MarkerData = { genre: Genre; position: Vec3; level: number; explored: boolean };
export type ArtifactData = { band: Band; position: Vec3 };

type LabelSpec = { id: string; text: string; color: string; fontSize: number; position: Vec3 };

/** Renders text labels only for objects within LABEL_RANGE of the camera.
 * One component owns every label in the scene (instead of one sprite per
 * marker) so visibility is a single distance sweep, and so a global cap can
 * prioritize the nearest names. Sweeps a few times a second, not per frame;
 * setState only fires when the visible set actually changes. */
function NearLabels({ specs }: { specs: LabelSpec[] }) {
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const tick = useRef(0);

  useFrame((state) => {
    tick.current += 1;
    if (tick.current % 10 !== 0) return;
    const cam = state.camera.position;
    const inRange: { id: string; d2: number }[] = [];
    for (const spec of specs) {
      const dx = cam.x - spec.position[0];
      const dz = cam.z - spec.position[2];
      const d2 = dx * dx + dz * dz;
      if (d2 < LABEL_RANGE * LABEL_RANGE) inRange.push({ id: spec.id, d2 });
    }
    inRange.sort((a, b) => a.d2 - b.d2);
    const ids = inRange.slice(0, MAX_LABELS).map((entry) => entry.id);
    setVisibleIds((prev) =>
      prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids,
    );
    const w = window as unknown as { __exploreDebug?: { labelsVisible: number } };
    if (w.__exploreDebug) w.__exploreDebug.labelsVisible = ids.length;
  });

  const byId = useMemo(() => new Map(specs.map((s) => [s.id, s])), [specs]);
  return (
    <>
      {visibleIds.map((id) => {
        const spec = byId.get(id);
        if (!spec) return null;
        return (
          <SpriteLabel
            key={spec.id}
            text={spec.text}
            color={spec.color}
            fontSize={spec.fontSize}
            position={spec.position}
          />
        );
      })}
    </>
  );
}

/** WASD/arrow movement on the ground plane, active while pointer is locked. */
function WasdMovement({ enabled }: { enabled: boolean }) {
  const keys = useRef(new Set<string>());
  const forward = useRef(new THREE.Vector3());
  const right = useRef(new THREE.Vector3());
  const up = useRef(new THREE.Vector3(0, 1, 0));

  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.code);
    const upHandler = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', upHandler);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', upHandler);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useFrame((state, delta) => {
    if (!enabled) return;
    const k = keys.current;
    const ahead = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (!ahead && !strafe) return;

    const camera = state.camera;
    camera.getWorldDirection(forward.current);
    forward.current.y = 0;
    forward.current.normalize();
    right.current.crossVectors(forward.current, up.current);

    const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? RUN_SPEED : WALK_SPEED) * delta;
    const norm = Math.hypot(ahead, strafe);
    camera.position.addScaledVector(forward.current, (ahead / norm) * speed);
    camera.position.addScaledVector(right.current, (strafe / norm) * speed);
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -WORLD_BOUND, WORLD_BOUND);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, -WORLD_BOUND, WORLD_BOUND);
    camera.position.y = EYE_HEIGHT;
  });

  return null;
}

// Fast-travel flight duration. Fixed-length and eased so search teleports
// read as travel across the field, not a cut.
const FLIGHT_SECONDS = 1.6;

// In-page flight recorder on __exploreDebug. External CDP sampling starves
// behind software-GL frames, so probes read this buffer once, after the
// fact, instead of polling the page mid-flight. `t: -1` marks a flight
// whose target was cleared before arrival.
type FlightRecord = { at: number; t: number; x: number; z: number; tx: number; tz: number };
type FlightDebug = { flightStarts?: number; flightArrivals?: number; flightTrace?: FlightRecord[] };
const FLIGHT_TRACE_CAP = 4000;

function flightDebug(): FlightDebug | undefined {
  return (window as unknown as { __exploreDebug?: FlightDebug }).__exploreDebug;
}

/** Flies the camera to `target` over FLIGHT_SECONDS, stopping a few meters
 * short and turning to face the destination. Position and orientation are
 * smoothstep-interpolated from wherever the camera was when the flight
 * began; mouse-look resumes from the arrival orientation. */
function Teleport({ target, onArrive }: { target: Vec3 | null; onArrive: () => void }) {
  const flight = useRef<{
    from: THREE.Vector3;
    fromQuat: THREE.Quaternion;
    to: THREE.Vector3;
    toQuat: THREE.Quaternion;
    t: number;
  } | null>(null);

  useFrame((state, delta) => {
    const dbg = flightDebug();
    if (!target) {
      if (flight.current && dbg?.flightTrace && flight.current.t < 1) {
        dbg.flightTrace.push({
          at: performance.now(),
          t: -1,
          x: state.camera.position.x,
          z: state.camera.position.z,
          tx: flight.current.to.x,
          tz: flight.current.to.z,
        });
      }
      flight.current = null;
      return;
    }
    const camera = state.camera;
    if (!flight.current) {
      const dx = camera.position.x - target[0];
      const dz = camera.position.z - target[2];
      const away = Math.hypot(dx, dz) || 1;
      const to = new THREE.Vector3(
        target[0] + (dx / away) * 6,
        EYE_HEIGHT,
        target[2] + (dz / away) * 6,
      );
      const look = new THREE.Matrix4();
      look.lookAt(to, new THREE.Vector3(target[0], target[1], target[2]), THREE.Object3D.DEFAULT_UP);
      flight.current = {
        from: camera.position.clone(),
        fromQuat: camera.quaternion.clone(),
        to,
        toQuat: new THREE.Quaternion().setFromRotationMatrix(look),
        t: 0,
      };
      if (dbg) {
        dbg.flightStarts = (dbg.flightStarts ?? 0) + 1;
        dbg.flightTrace ??= [];
      }
    }
    const f = flight.current;
    // Clamp delta: one multi-second software-GL frame must not snap the
    // whole flight, and a background-tab resume must not overshoot.
    f.t = Math.min(1, f.t + Math.min(delta, 0.1) / FLIGHT_SECONDS);
    const s = f.t * f.t * (3 - 2 * f.t);
    camera.position.lerpVectors(f.from, f.to, s);
    camera.quaternion.slerpQuaternions(f.fromQuat, f.toQuat, s);
    if (dbg?.flightTrace && dbg.flightTrace.length < FLIGHT_TRACE_CAP) {
      dbg.flightTrace.push({
        at: performance.now(),
        t: f.t,
        x: camera.position.x,
        z: camera.position.z,
        tx: target[0],
        tz: target[2],
      });
    }
    if (f.t >= 1) {
      flight.current = null;
      if (dbg) dbg.flightArrivals = (dbg.flightArrivals ?? 0) + 1;
      onArrive();
    }
  });
  return null;
}

/** Unseals unexplored markers the camera walks close to. */
function ProximityExplorer({
  markers,
  onExplore,
}: {
  markers: MarkerData[];
  onExplore: (genre: Genre) => void;
}) {
  const tick = useRef(0);
  useFrame((state) => {
    tick.current += 1;
    if (tick.current % 12 !== 0) return;
    const cam = state.camera.position;
    for (const marker of markers) {
      if (marker.explored) continue;
      const d = Math.hypot(cam.x - marker.position[0], cam.z - marker.position[2]);
      if (d < EXPLORE_RADIUS) {
        onExplore(marker.genre);
        break; // one unseal per sweep keeps the ledger readable
      }
    }
  });
  return null;
}

type ExploreDebug = {
  camera: number[];
  fps: number;
  objects: number;
  labelsVisible: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  contexts: number;
  contextLost: number;
  /** Test hook: teleport the camera to (x, z) facing yawDeg (0 = -Z). */
  set?: (x: number, z: number, yawDeg: number) => void;
  /** Test hook: the live camera object, for probes that drive it directly. */
  camObj?: THREE.Camera;
  /** Test hooks: stop/restart the frameloop so CDP screenshots don't starve
   * behind software-GL rendering, and render one frame synchronously while
   * paused (canvas.toDataURL in the same task then captures the buffer). */
  pause?: () => void;
  resume?: () => void;
  advance?: () => void;
};

/** Exposes camera position, frame timing, GPU resource counts, and context
 * health on window for tooling/tests. The debug object is created once and
 * mutated in place — the probe must not allocate inside the loop it observes.
 * `contexts` counts canvas mounts (2 in dev: StrictMode remount deliberately
 * loses the first context); `contextLost` counts losses on the live canvas. */
function DebugProbe({ objectCount, verbose }: { objectCount: number; verbose: boolean }) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const setFrameloop = useThree((s) => s.setFrameloop);
  const frames = useRef({ count: 0, since: 0, lastLog: 0 });
  const draws = useRef({ calls: 0, triangles: 0 });
  const debug = useRef<ExploreDebug | null>(null);

  useEffect(() => {
    const w = window as unknown as { __exploreDebug?: ExploreDebug };
    const dbg = (w.__exploreDebug ??= {
      camera: [0, 0, 0],
      fps: 0,
      objects: 0,
      labelsVisible: 0,
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      programs: 0,
      contexts: 0,
      contextLost: 0,
    });
    debug.current = dbg;
    dbg.contexts += 1;
    dbg.camObj = camera;
    dbg.set = (x, z, yawDeg) => {
      camera.position.set(x, EYE_HEIGHT, z);
      camera.rotation.set(0, (yawDeg * Math.PI) / 180, 0, 'YXZ');
    };
    dbg.pause = () => setFrameloop('never');
    dbg.resume = () => setFrameloop('always');
    dbg.advance = () => advance(performance.now(), true);
    const canvas = gl.domElement;
    const onLost = () => {
      dbg.contextLost += 1;
    };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => canvas.removeEventListener('webglcontextlost', onLost);
  }, [gl, camera, setFrameloop]);

  useFrame((state) => {
    // Per-frame draw stats: three normally resets renderer.info after every
    // render, zeroing it before this pre-render callback can read it. Own
    // the reset instead: capture last frame's numbers, then reset manually.
    const info = state.gl.info;
    info.autoReset = false;
    draws.current.calls = info.render.calls;
    draws.current.triangles = info.render.triangles;
    info.reset();

    const f = frames.current;
    const now = performance.now();
    if (f.since === 0) {
      f.since = now;
      return;
    }
    f.count += 1;
    if (now - f.since >= 1000) {
      const dbg = debug.current;
      if (dbg) {
        state.camera.position.toArray(dbg.camera);
        dbg.fps = Math.round((f.count / (now - f.since)) * 1000);
        dbg.objects = objectCount;
        dbg.drawCalls = draws.current.calls;
        dbg.triangles = draws.current.triangles;
        dbg.geometries = info.memory.geometries;
        dbg.textures = info.memory.textures;
        dbg.programs = info.programs?.length ?? 0;
        if (verbose && now - f.lastLog >= 5000) {
          f.lastLog = now;
          console.info(
            `[explore-perf] fps=${dbg.fps} draws=${dbg.drawCalls} tris=${dbg.triangles}` +
              ` labels=${dbg.labelsVisible} objects=${dbg.objects}` +
              ` geometries=${dbg.geometries} textures=${dbg.textures} programs=${dbg.programs}`,
          );
        }
      }
      f.count = 0;
      f.since = now;
    }
  });
  return null;
}

function Ground() {
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[WORLD_BOUND * 2.5, WORLD_BOUND * 2.5]} />
        <meshStandardMaterial color="#12141c" roughness={1} metalness={0} />
      </mesh>
      <gridHelper args={[WORLD_BOUND * 2.5, 75, '#232838', '#1a1e2b']} position={[0, 0.02, 0]} />
    </>
  );
}

/** Applies the extra distance-scale falloff to every registered marker.
 * One sweep a few frames apart instead of a useFrame per marker. */
function ScaleFalloff({ targets }: { targets: React.RefObject<Map<string, THREE.Object3D>> }) {
  const tick = useRef(0);
  useFrame((state) => {
    tick.current += 1;
    if (tick.current % 6 !== 0) return;
    const cam = state.camera.position;
    for (const obj of targets.current.values()) {
      const dx = cam.x - obj.position.x;
      const dz = cam.z - obj.position.z;
      const d = Math.hypot(dx, dz);
      const s = d <= SCALE_FULL_WITHIN ? 1 : Math.max(SCALE_MIN, SCALE_FULL_WITHIN / d);
      obj.scale.setScalar(s);
    }
  });
  return null;
}

// Far instances beyond this distance are dropped from the buffer entirely:
// fogExp2 at density 0.022 leaves <0.5% of them visible past ~110 u, so
// culling at 120 changes no visible pixel but keeps the vertex load
// proportional to what the fog actually shows (matters most under software
// GL, where instancing's frustumCulled=false would otherwise shade every
// instance in the archive every frame).
const FAR_INSTANCE_CULL = 120;

/** Compact-pack the fog-visible far tier of one InstancedMesh each sweep:
 * instances whose near LOD is active or that sit beyond the fog horizon are
 * skipped; the rest get position, distance-falloff scale, and color. */
function placeFarInstances<T extends { position: Vec3 }>(
  mesh: THREE.InstancedMesh | null,
  list: T[],
  threshold: number,
  cam: THREE.Vector3,
  dummy: THREE.Object3D,
  colorTmp: THREE.Color,
  colorOf: (item: T) => string,
) {
  if (!mesh) return;
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const p = list[i].position;
    const d = Math.hypot(cam.x - p[0], cam.z - p[2]);
    if (d < threshold || d > FAR_INSTANCE_CULL) continue;
    dummy.position.set(p[0], p[1], p[2]);
    dummy.scale.setScalar(Math.max(SCALE_MIN, SCALE_FULL_WITHIN / d));
    dummy.updateMatrix();
    mesh.setMatrixAt(n, dummy.matrix);
    mesh.setColorAt(n, colorTmp.set(colorOf(list[i])));
    n += 1;
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Every far-LOD glow in the scene, drawn as one InstancedMesh per marker
 * level plus one for band artifacts — 4 draw calls total regardless of
 * count. At full scale (~4,600 objects) per-object far meshes cost ~4,400
 * draw calls at overview vantages, which is CPU driver overhead on any
 * hardware; instancing collapses it. Near representations stay individual
 * meshes (they need emissive materials, halos, and picking); each object's
 * far instance is scaled to 0 while its near LOD is active, and takes the
 * same extra distance falloff ScaleFalloff applies to near markers. */
function FarInstances({
  markers,
  artifacts,
}: {
  markers: MarkerData[];
  artifacts: ArtifactData[];
}) {
  const genreRefs = useRef<(THREE.InstancedMesh | null)[]>([null, null, null]);
  const bandRef = useRef<THREE.InstancedMesh | null>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);
  const tick = useRef(0);

  const byLevel = useMemo(
    () => [1, 2, 3].map((lvl) => markers.filter((m) => m.level === lvl)),
    [markers],
  );

  useFrame((state) => {
    tick.current += 1;
    if (tick.current % 6 !== 0) return;
    const cam = state.camera.position;
    byLevel.forEach((group, gi) =>
      placeFarInstances(genreRefs.current[gi], group, LOD_NEAR, cam, dummy, colorTmp, (m) =>
        genreColor(m.genre.name),
      ),
    );
    placeFarInstances(bandRef.current, artifacts, LOD_NEAR * 0.6, cam, dummy, colorTmp, (a) =>
      bandColor(a.band.popularity),
    );
  });

  return (
    <>
      {byLevel.map((group, gi) => (
        <instancedMesh
          key={gi}
          ref={(m: THREE.InstancedMesh | null) => {
            genreRefs.current[gi] = m;
            if (m) m.count = 0; // nothing renders until the first sweep packs it
          }}
          args={[undefined, undefined, Math.max(group.length, 1)]}
          frustumCulled={false}
        >
          <sphereGeometry args={[MARKER_RADIUS[gi + 1] ?? 0.65, 8, 8]} />
          <meshBasicMaterial toneMapped={false} />
        </instancedMesh>
      ))}
      <instancedMesh
        ref={(m: THREE.InstancedMesh | null) => {
          bandRef.current = m;
          if (m) m.count = 0; // nothing renders until the first sweep packs it
        }}
        args={[undefined, undefined, Math.max(artifacts.length, 1)]}
        frustumCulled={false}
      >
        <octahedronGeometry args={[0.45, 0]} />
        <meshBasicMaterial />
      </instancedMesh>
    </>
  );
}

/** LOD genre marker: labelled glow up close, bare low-poly glow far away. */
function GenreMarker({
  marker,
  registerScaleTarget,
}: {
  marker: MarkerData;
  registerScaleTarget: (id: string, obj: THREE.Object3D | null) => void;
}) {
  const { genre, position, level, explored } = marker;
  const color = genreColor(genre.name);
  const radius = MARKER_RADIUS[level] ?? 0.65;
  const intensity = explored ? 0.7 : 1.6;
  const ref = useCallback(
    (obj: THREE.Object3D | null) => registerScaleTarget(`genre:${genre.id}`, obj),
    [genre.id, registerScaleTarget],
  );
  return (
    <Detailed ref={ref as never} distances={[0, LOD_NEAR]} position={position}>
      {/* near: core + halo (labels live in NearLabels) */}
      <group>
        <mesh>
          <sphereGeometry args={[radius, 24, 24]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={intensity}
            toneMapped={false}
          />
        </mesh>
        <mesh>
          <sphereGeometry args={[radius * 1.4, 24, 24]} />
          <meshBasicMaterial color={color} transparent opacity={0.14} depthWrite={false} />
        </mesh>
      </group>
      {/* far: nothing per-object — FarInstances draws all far glows */}
      <group />
    </Detailed>
  );
}

/** LOD band artifact: named crystal up close, bare speck far away. */
function BandArtifact({
  artifact,
  registerMesh,
  registerScaleTarget,
}: {
  artifact: ArtifactData;
  registerMesh: (bandId: string, mesh: THREE.Object3D | null) => void;
  registerScaleTarget: (id: string, obj: THREE.Object3D | null) => void;
}) {
  const { band, position } = artifact;
  const color = bandColor(band.popularity);
  const ref = useCallback(
    (mesh: THREE.Mesh | null) => registerMesh(band.id, mesh),
    [band.id, registerMesh],
  );
  const lodRef = useCallback(
    (obj: THREE.Object3D | null) => registerScaleTarget(`band:${band.id}`, obj),
    [band.id, registerScaleTarget],
  );
  return (
    <Detailed ref={lodRef as never} distances={[0, LOD_NEAR * 0.6]} position={position}>
      <group>
        <mesh ref={ref} userData={{ bandId: band.id }}>
          <octahedronGeometry args={[0.45]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.1} />
        </mesh>
      </group>
      {/* far: nothing per-object — FarInstances draws all far specks */}
      <group />
    </Detailed>
  );
}

/** Raycasts from the crosshair on click and reports the band hit, if any. */
function CrosshairPicker({
  locked,
  meshes,
  onPick,
}: {
  locked: boolean;
  meshes: React.RefObject<Map<string, THREE.Object3D>>;
  onPick: (bandId: string) => void;
}) {
  const camera = useThree((s) => s.camera);
  const raycaster = useRef(new THREE.Raycaster());
  const center = useRef(new THREE.Vector2(0, 0));

  useEffect(() => {
    if (!locked) return;
    function onMouseDown() {
      raycaster.current.setFromCamera(center.current, camera);
      raycaster.current.far = PICK_RANGE;
      const targets = [...meshes.current.values()];
      const hit = raycaster.current.intersectObjects(targets, false)[0];
      const bandId = hit?.object?.userData?.bandId as string | undefined;
      if (bandId) onPick(bandId);
    }
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [locked, camera, meshes, onPick]);

  return null;
}

export function World({
  markers,
  artifacts,
  locked,
  teleportTarget,
  unlockSignal,
  debugLog,
  onLockChange,
  onExplore,
  onBandPick,
  onTeleportArrive,
}: {
  markers: MarkerData[];
  artifacts: ArtifactData[];
  locked: boolean;
  teleportTarget: Vec3 | null;
  unlockSignal: number;
  debugLog: boolean;
  onLockChange: (locked: boolean) => void;
  onExplore: (genre: Genre) => void;
  onBandPick: (bandId: string) => void;
  onTeleportArrive: () => void;
}) {
  const controlsRef = useRef<{ unlock: () => void } | null>(null);
  const bandMeshes = useRef(new Map<string, THREE.Object3D>());

  // World-space label positions for every named object; NearLabels culls
  // them by camera distance each sweep.
  const labelSpecs = useMemo<LabelSpec[]>(() => {
    const markerLabels = markers.map((marker) => {
      const radius = MARKER_RADIUS[marker.level] ?? 0.65;
      return {
        id: `genre:${marker.genre.id}`,
        text: marker.genre.name.toUpperCase(),
        color: '#e6e1d3',
        fontSize: LABEL_SIZE[marker.level] ?? 0.5,
        position: [
          marker.position[0],
          marker.position[1] + radius + 1.9,
          marker.position[2],
        ] as Vec3,
      };
    });
    const artifactLabels = artifacts.map((artifact) => ({
      id: `band:${artifact.band.id}`,
      text: artifact.band.name,
      color: '#b9b2a2',
      fontSize: 0.34,
      position: [
        artifact.position[0],
        artifact.position[1] + 1.35,
        artifact.position[2],
      ] as Vec3,
    }));
    return [...markerLabels, ...artifactLabels];
  }, [markers, artifacts]);

  const registerMesh = useCallback((bandId: string, mesh: THREE.Object3D | null) => {
    if (mesh) bandMeshes.current.set(bandId, mesh);
    else bandMeshes.current.delete(bandId);
  }, []);

  const scaleTargets = useRef(new Map<string, THREE.Object3D>());
  const registerScaleTarget = useCallback((id: string, obj: THREE.Object3D | null) => {
    if (obj) scaleTargets.current.set(id, obj);
    else scaleTargets.current.delete(id);
  }, []);

  // Page increments unlockSignal to release the pointer (search/dossier).
  useEffect(() => {
    if (unlockSignal > 0) controlsRef.current?.unlock();
  }, [unlockSignal]);

  return (
    <>
      <color attach="background" args={[FOG_COLOR]} />
      {/* Exponential fog, not linear: markers must visibly sink into the
          dark with distance or the field reads as a flat strip. Density
          0.022 ≈ 20% faded at 20u, ~55% at 40u, gone past ~90u. */}
      <fogExp2 attach="fog" args={[FOG_COLOR, 0.022]} />
      <ambientLight intensity={0.35} />
      <hemisphereLight args={['#3a4260', '#0c0e14', 0.5]} />

      <Ground />

      {markers.map((marker) => (
        <GenreMarker
          key={marker.genre.id}
          marker={marker}
          registerScaleTarget={registerScaleTarget}
        />
      ))}
      {artifacts.map((artifact) => (
        <BandArtifact
          key={artifact.band.id}
          artifact={artifact}
          registerMesh={registerMesh}
          registerScaleTarget={registerScaleTarget}
        />
      ))}
      <FarInstances markers={markers} artifacts={artifacts} />
      <NearLabels specs={labelSpecs} />
      <ScaleFalloff targets={scaleTargets} />

      {/* selector limits lock-grabs to clicks on the canvas itself. Without
          it drei binds its click->lock() handler to `document`, so clicking
          any 2D UI (a search result, a dossier button) silently captured the
          pointer — and mid-flight that stalled the frameloop entirely under
          headless rendering. Field clicks still enter mouse-look; overlay
          clicks never do. */}
      <PointerLockControls
        ref={controlsRef as never}
        selector="canvas"
        minPolarAngle={PITCH_MARGIN}
        maxPolarAngle={Math.PI - PITCH_MARGIN}
        onLock={() => onLockChange(true)}
        onUnlock={() => onLockChange(false)}
      />
      <WasdMovement enabled={locked && !teleportTarget} />
      <ProximityExplorer markers={markers} onExplore={onExplore} />
      <CrosshairPicker locked={locked} meshes={bandMeshes} onPick={onBandPick} />
      <Teleport target={teleportTarget} onArrive={onTeleportArrive} />
      <DebugProbe objectCount={markers.length + artifacts.length} verbose={debugLog} />
    </>
  );
}
