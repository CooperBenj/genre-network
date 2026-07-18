'use client';

// The 3D scene for /explore: a walkable dark field where genre markers
// glow out of the fog. Subgenres stay hidden until their parent is explored
// (walked into); bands scatter as small artifacts around explored genres.
// Markers switch level-of-detail by camera distance: within LOD_NEAR they
// render a labelled, haloed sphere; beyond it, a bare low-poly glow.

import { useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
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
// Full-detail (label + halo) markers within this distance; sprites beyond.
export const LOD_NEAR = 48;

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

/** Smoothly flies the camera to `target`, stopping a few meters short. */
function Teleport({ target, onArrive }: { target: Vec3 | null; onArrive: () => void }) {
  const dest = useRef(new THREE.Vector3());
  useFrame((state, delta) => {
    if (!target) return;
    const camera = state.camera;
    const dx = camera.position.x - target[0];
    const dz = camera.position.z - target[2];
    const away = Math.hypot(dx, dz) || 1;
    dest.current.set(
      target[0] + (dx / away) * 6,
      EYE_HEIGHT,
      target[2] + (dz / away) * 6,
    );
    const t = 1 - Math.exp(-3.5 * delta);
    camera.position.lerp(dest.current, t);
    camera.lookAt(target[0], target[1], target[2]);
    if (camera.position.distanceTo(dest.current) < 0.4) onArrive();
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
  geometries: number;
  textures: number;
  programs: number;
  contexts: number;
  contextLost: number;
};

/** Exposes camera position, frame timing, GPU resource counts, and context
 * health on window for tooling/tests. The debug object is created once and
 * mutated in place — the probe must not allocate inside the loop it observes.
 * `contexts` counts canvas mounts (2 in dev: StrictMode remount deliberately
 * loses the first context); `contextLost` counts losses on the live canvas. */
function DebugProbe({ objectCount }: { objectCount: number }) {
  const gl = useThree((s) => s.gl);
  const frames = useRef({ count: 0, since: 0 });
  const debug = useRef<ExploreDebug | null>(null);

  useEffect(() => {
    const w = window as unknown as { __exploreDebug?: ExploreDebug };
    const dbg = (w.__exploreDebug ??= {
      camera: [0, 0, 0],
      fps: 0,
      objects: 0,
      geometries: 0,
      textures: 0,
      programs: 0,
      contexts: 0,
      contextLost: 0,
    });
    debug.current = dbg;
    dbg.contexts += 1;
    const canvas = gl.domElement;
    const onLost = () => {
      dbg.contextLost += 1;
    };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => canvas.removeEventListener('webglcontextlost', onLost);
  }, [gl]);

  useFrame((state) => {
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
        const info = state.gl.info;
        dbg.geometries = info.memory.geometries;
        dbg.textures = info.memory.textures;
        dbg.programs = info.programs?.length ?? 0;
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

/** LOD genre marker: labelled glow up close, bare low-poly glow far away. */
function GenreMarker({ marker }: { marker: MarkerData }) {
  const { genre, position, level, explored } = marker;
  const color = genreColor(genre.name);
  const radius = MARKER_RADIUS[level] ?? 0.65;
  const intensity = explored ? 0.7 : 1.6;
  return (
    <Detailed distances={[0, LOD_NEAR]} position={position}>
      {/* near: core + halo + label */}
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
        <SpriteLabel
          text={genre.name.toUpperCase()}
          color="#e6e1d3"
          fontSize={LABEL_SIZE[level] ?? 0.5}
          position={[0, radius + 1.9, 0]}
        />
      </group>
      {/* far: cheap 8-segment glow */}
      <mesh>
        <sphereGeometry args={[radius, 8, 8]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    </Detailed>
  );
}

/** LOD band artifact: named crystal up close, bare speck far away. */
function BandArtifact({
  artifact,
  registerMesh,
}: {
  artifact: ArtifactData;
  registerMesh: (bandId: string, mesh: THREE.Object3D | null) => void;
}) {
  const { band, position } = artifact;
  const color = bandColor(band.popularity);
  const ref = useCallback(
    (mesh: THREE.Mesh | null) => registerMesh(band.id, mesh),
    [band.id, registerMesh],
  );
  return (
    <Detailed distances={[0, LOD_NEAR * 0.6]} position={position}>
      <group>
        <mesh ref={ref} userData={{ bandId: band.id }}>
          <octahedronGeometry args={[0.45]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.1} />
        </mesh>
        <SpriteLabel text={band.name} color="#b9b2a2" fontSize={0.34} position={[0, 1.35, 0]} />
      </group>
      <mesh userData={{ bandId: band.id }}>
        <octahedronGeometry args={[0.45, 0]} />
        <meshBasicMaterial color={color} />
      </mesh>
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
  onLockChange: (locked: boolean) => void;
  onExplore: (genre: Genre) => void;
  onBandPick: (bandId: string) => void;
  onTeleportArrive: () => void;
}) {
  const controlsRef = useRef<{ unlock: () => void } | null>(null);
  const bandMeshes = useRef(new Map<string, THREE.Object3D>());

  const registerMesh = useCallback((bandId: string, mesh: THREE.Object3D | null) => {
    if (mesh) bandMeshes.current.set(bandId, mesh);
    else bandMeshes.current.delete(bandId);
  }, []);

  // Page increments unlockSignal to release the pointer (search/dossier).
  useEffect(() => {
    if (unlockSignal > 0) controlsRef.current?.unlock();
  }, [unlockSignal]);

  return (
    <>
      <color attach="background" args={[FOG_COLOR]} />
      <fog attach="fog" args={[FOG_COLOR, 12, 170]} />
      <ambientLight intensity={0.35} />
      <hemisphereLight args={['#3a4260', '#0c0e14', 0.5]} />

      <Ground />

      {markers.map((marker) => (
        <GenreMarker key={marker.genre.id} marker={marker} />
      ))}
      {artifacts.map((artifact) => (
        <BandArtifact key={artifact.band.id} artifact={artifact} registerMesh={registerMesh} />
      ))}

      <PointerLockControls
        ref={controlsRef as never}
        minPolarAngle={PITCH_MARGIN}
        maxPolarAngle={Math.PI - PITCH_MARGIN}
        onLock={() => onLockChange(true)}
        onUnlock={() => onLockChange(false)}
      />
      <WasdMovement enabled={locked && !teleportTarget} />
      <ProximityExplorer markers={markers} onExplore={onExplore} />
      <CrosshairPicker locked={locked} meshes={bandMeshes} onPick={onBandPick} />
      <Teleport target={teleportTarget} onArrive={onTeleportArrive} />
      <DebugProbe objectCount={markers.length + artifacts.length} />
    </>
  );
}
