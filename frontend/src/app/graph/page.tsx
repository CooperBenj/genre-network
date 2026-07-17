'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { VT323 } from 'next/font/google';
import { createClient } from '@/utils/supabase/client';

const vt323 = VT323({ weight: '400', subsets: ['latin'] });

const API_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const TOP_LEVEL_COLS = 4;
const TOP_LEVEL_SPACING = 400;
const TOP_LEVEL_JITTER = 40;
const L2_RING_RADIUS = 160;
const L3_RING_RADIUS = 90;
const MIN_SCALE = 0.15;
const MAX_SCALE = 4;
const CLICK_MOVE_THRESHOLD = 4;
const L3_LABEL_MIN_SCALE = 1.5;
const HOVER_INFO_MIN_SCALE = 2;
const HOVER_NEAR_THRESHOLD = 50;
const GRID_SPACING = 120;
const UNEXPLORED_OUTLINE_OPACITY = 0.3;

// Fog of war: how far the veil clears around an explored node, per level.
// L1 must expose its subgenre ring (r=160) with margin; L2 its micro ring (r=90).
const FOG_CLEAR_RADIUS: Record<Level, number> = { 1: 300, 2: 175, 3: 70 };
const REVEAL_DURATION_MS = 1400;
const FOG_FILL = 'rgba(3, 10, 6, 0.94)';
const BLIP_PING_PERIOD_MS = 3000;

type Level = 1 | 2 | 3;

type Genre = {
  id: string;
  name: string;
  parent_genre_id: string | null;
};

type Band = {
  id: string;
  name: string;
  country: string | null;
  musicbrainz_id: string;
  genre_id: string | null;
};

type NodePos = { x: number; y: number };
type Camera = { x: number; y: number; scale: number };
type DragState = { dragging: boolean; lastX: number; lastY: number; moved: boolean };
type InfoPanelState = { genre: Genre; bands: Band[]; level: Level; breadcrumb: string[] };
type LogEntry = { id: number; text: string };

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function genreColor(id: string): string {
  const hue = Math.abs(hashString(id)) % 360;
  return `hsl(${hue}, 70%, 60%)`;
}

function nodeRadius(level: Level): number {
  if (level === 1) return 45;
  if (level === 2) return 28;
  return 16;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Computes each genre's depth (1 = top-level, 2 = subgenre, 3 = micro-genre). */
function computeLevels(genres: Genre[]): Map<string, Level> {
  const byId = new Map(genres.map((genre) => [genre.id, genre]));
  const levels = new Map<string, Level>();

  function levelOf(id: string): Level {
    const cached = levels.get(id);
    if (cached) return cached;
    const genre = byId.get(id);
    const level: Level =
      !genre || !genre.parent_genre_id ? 1 : Math.min(levelOf(genre.parent_genre_id) + 1, 3) as Level;
    levels.set(id, level);
    return level;
  }

  for (const genre of genres) levelOf(genre.id);
  return levels;
}

/** Ancestor chain from the top-level genre down to (and including) this one. */
function breadcrumbFor(genreId: string, genreById: Map<string, Genre>): string[] {
  const chain: string[] = [];
  let current = genreById.get(genreId);
  while (current) {
    chain.unshift(current.name);
    current = current.parent_genre_id ? genreById.get(current.parent_genre_id) : undefined;
  }
  return chain;
}

/** Loose grid layout for the top-level genres, jittered so it doesn't look rigid. */
function layoutTopLevel(topLevel: Genre[], positions: Map<string, NodePos>) {
  const cols = TOP_LEVEL_COLS;
  const rows = Math.ceil(topLevel.length / cols);
  const gridWidth = (cols - 1) * TOP_LEVEL_SPACING;
  const gridHeight = (rows - 1) * TOP_LEVEL_SPACING;

  topLevel.forEach((genre, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const hash = hashString(genre.id);
    const jitterX = ((hash % 1000) / 1000 - 0.5) * 2 * TOP_LEVEL_JITTER;
    const jitterY = (((hash >> 10) % 1000) / 1000 - 0.5) * 2 * TOP_LEVEL_JITTER;

    positions.set(genre.id, {
      x: col * TOP_LEVEL_SPACING - gridWidth / 2 + jitterX,
      y: row * TOP_LEVEL_SPACING - gridHeight / 2 + jitterY,
    });
  });
}

/** Arranges a genre's children in a ring around it. No-op for children already positioned. */
function layoutChildren(
  parentId: string,
  parentLevel: Level,
  children: Genre[],
  parentPos: NodePos,
  positions: Map<string, NodePos>
) {
  if (children.length === 0) return;
  const radius = parentLevel === 1 ? L2_RING_RADIUS : L3_RING_RADIUS;
  const startAngle = ((hashString(parentId) % 360) * Math.PI) / 180;

  children.forEach((child, index) => {
    if (positions.has(child.id)) return;
    const angle = startAngle + (index / children.length) * Math.PI * 2;
    positions.set(child.id, {
      x: parentPos.x + Math.cos(angle) * radius,
      y: parentPos.y + Math.sin(angle) * radius,
    });
  });
}

/** Truncates text with an ellipsis so it fits within maxWidth at the current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

/** Faint world-space grid — only visible inside cleared fog, like charted sectors. */
function drawBackgroundGrid(ctx: CanvasRenderingContext2D, cam: Camera, width: number, height: number) {
  const worldLeft = (-width / 2 - cam.x) / cam.scale;
  const worldRight = (width / 2 - cam.x) / cam.scale;
  const worldTop = (-height / 2 - cam.y) / cam.scale;
  const worldBottom = (height / 2 - cam.y) / cam.scale;

  ctx.save();
  ctx.strokeStyle = 'rgba(94, 255, 143, 0.05)';
  ctx.lineWidth = 1 / cam.scale;

  const startX = Math.floor(worldLeft / GRID_SPACING) * GRID_SPACING;
  for (let x = startX; x <= worldRight; x += GRID_SPACING) {
    ctx.beginPath();
    ctx.moveTo(x, worldTop);
    ctx.lineTo(x, worldBottom);
    ctx.stroke();
  }

  const startY = Math.floor(worldTop / GRID_SPACING) * GRID_SPACING;
  for (let y = startY; y <= worldBottom; y += GRID_SPACING) {
    ctx.beginPath();
    ctx.moveTo(worldLeft, y);
    ctx.lineTo(worldRight, y);
    ctx.stroke();
  }

  ctx.restore();
}

/** Small ring of orbiting text (band count + up to 3 band names) around a zoomed-in node. */
function drawInfoRing(
  ctx: CanvasRenderingContext2D,
  pos: NodePos,
  radius: number,
  bands: Band[],
  time: number
) {
  const ringRadius = radius + 16;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(pos.x, pos.y, ringRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const labels = [
    `${bands.length} band${bands.length === 1 ? '' : 's'}`,
    ...bands.slice(0, 3).map((band) => band.name),
  ];
  const rotation = (time * 0.0003) % (Math.PI * 2);
  const angleStep = (Math.PI * 2) / labels.length;

  ctx.save();
  ctx.font = '9px monospace';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  labels.forEach((label, index) => {
    const angle = rotation + index * angleStep;
    const lx = pos.x + Math.cos(angle) * (ringRadius + 14);
    const ly = pos.y + Math.sin(angle) * (ringRadius + 14);
    ctx.fillText(label, lx, ly);
  });
  ctx.restore();
}

/** Tileable dark-green noise tile that gives the fog its drifting texture. */
function makeNoiseTile(): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = 256;
  tile.height = 256;
  const tctx = tile.getContext('2d')!;
  for (let i = 0; i < 500; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 6 + Math.random() * 26;
    const alpha = Math.random() * 0.1;
    const g = tctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(10, 40, 22, ${alpha})`);
    g.addColorStop(1, 'rgba(10, 40, 22, 0)');
    tctx.fillStyle = g;
    tctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return tile;
}

export default function GraphPage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const genresRef = useRef<Genre[]>([]);
  const bandsRef = useRef<Band[]>([]);
  const genreByIdRef = useRef<Map<string, Genre>>(new Map());
  const levelByIdRef = useRef<Map<string, Level>>(new Map());
  const childrenByParentRef = useRef<Map<string, Genre[]>>(new Map());
  const exploredRef = useRef<Set<string>>(new Set());
  const revealStartRef = useRef<Map<string, number>>(new Map());
  const positionsRef = useRef<Map<string, NodePos>>(new Map());
  const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<DragState>({ dragging: false, lastX: 0, lastY: 0, moved: false });
  const hoverWorldRef = useRef<NodePos | null>(null);
  const dimensionsRef = useRef({ width: 800, height: 600 });
  const userIdRef = useRef<string | null>(null);
  const logIdRef = useRef(0);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [infoPanel, setInfoPanel] = useState<InfoPanelState | null>(null);
  const [exploredCount, setExploredCount] = useState(0);
  const [totalGenres, setTotalGenres] = useState(0);
  const [bootStep, setBootStep] = useState(1);
  const [bootFading, setBootFading] = useState(false);
  const [bootGone, setBootGone] = useState(false);
  const [logFeed, setLogFeed] = useState<LogEntry[]>([]);

  const pushLog = useCallback((text: string) => {
    const id = ++logIdRef.current;
    setLogFeed((feed) => [...feed.slice(-4), { id, text }]);
    setTimeout(() => {
      setLogFeed((feed) => feed.filter((entry) => entry.id !== id));
    }, 4500);
  }, []);

  const ensureChildPositions = useCallback((genreId: string) => {
    const children = childrenByParentRef.current.get(genreId);
    const parentPos = positionsRef.current.get(genreId);
    const parentLevel = levelByIdRef.current.get(genreId);
    if (!children || !parentPos || !parentLevel) return;
    layoutChildren(genreId, parentLevel, children, parentPos, positionsRef.current);
  }, []);

  const screenToWorld = useCallback((screenX: number, screenY: number): NodePos => {
    const cam = cameraRef.current;
    const { width, height } = dimensionsRef.current;
    return {
      x: (screenX - width / 2 - cam.x) / cam.scale,
      y: (screenY - height / 2 - cam.y) / cam.scale,
    };
  }, []);

  const hitTest = useCallback((worldX: number, worldY: number): Genre | null => {
    let hit: Genre | null = null;
    let hitDistSq = Infinity;
    for (const genre of genresRef.current) {
      const pos = positionsRef.current.get(genre.id);
      if (!pos) continue;
      const radius = nodeRadius(levelByIdRef.current.get(genre.id) ?? 1);
      const dx = worldX - pos.x;
      const dy = worldY - pos.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= radius * radius && distSq < hitDistSq) {
        hit = genre;
        hitDistSq = distSq;
      }
    }
    return hit;
  }, []);

  const exploreGenre = useCallback(
    async (genre: Genre) => {
      exploredRef.current.add(genre.id);
      revealStartRef.current.set(genre.id, performance.now());
      ensureChildPositions(genre.id);
      setExploredCount((count) => count + 1);
      pushLog(`SIGNAL ACQUIRED :: ${genre.name.toUpperCase()}`);

      const userId = userIdRef.current;
      if (!userId) return;

      const supabase = createClient();
      const { error: insertError } = await supabase
        .from('user_explored_genres')
        .insert({ user_id: userId, genre_id: genre.id });

      if (insertError) {
        console.error('Failed to mark genre explored:', insertError.message);
      }
    },
    [ensureChildPositions, pushLog]
  );

  const openInfoPanel = useCallback((genre: Genre) => {
    const bands = bandsRef.current.filter((band) => band.genre_id === genre.id);
    const level = levelByIdRef.current.get(genre.id) ?? 1;
    const breadcrumb = breadcrumbFor(genre.id, genreByIdRef.current);
    setInfoPanel({ genre, bands, level, breadcrumb });
  }, []);

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }, [router]);

  const handleCanvasClick = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(clientX - rect.left, clientY - rect.top);
      const hit = hitTest(world.x, world.y);
      if (!hit) return;

      if (exploredRef.current.has(hit.id)) {
        openInfoPanel(hit);
      } else {
        void exploreGenre(hit);
      }
    },
    [screenToWorld, hitTest, openInfoPanel, exploreGenre]
  );

  // Load genres, bands, and the current user's explored genres.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const supabase = createClient();
        const [genresRes, bandsRes, userRes] = await Promise.all([
          fetch(`${API_BASE_URL}/genres`),
          fetch(`${API_BASE_URL}/bands`),
          supabase.auth.getUser(),
        ]);

        if (!genresRes.ok || !bandsRes.ok) {
          throw new Error('Failed to fetch graph data from the backend API');
        }

        const genres: Genre[] = await genresRes.json();
        const bands: Band[] = await bandsRes.json();
        const user = userRes.data.user;

        let exploredIds = new Set<string>();
        if (user) {
          const { data: rows, error: fetchError } = await supabase
            .from('user_explored_genres')
            .select('genre_id')
            .eq('user_id', user.id);

          if (fetchError) {
            console.error('Failed to fetch explored genres:', fetchError.message);
          } else if (rows) {
            exploredIds = new Set(rows.map((row) => row.genre_id as string));
          }
        }

        if (cancelled) return;

        genresRef.current = genres;
        bandsRef.current = bands;
        genreByIdRef.current = new Map(genres.map((genre) => [genre.id, genre]));
        levelByIdRef.current = computeLevels(genres);
        userIdRef.current = user?.id ?? null;

        const childrenByParent = new Map<string, Genre[]>();
        for (const genre of genres) {
          if (genre.parent_genre_id) {
            const list = childrenByParent.get(genre.parent_genre_id) ?? [];
            list.push(genre);
            childrenByParent.set(genre.parent_genre_id, list);
          }
        }
        childrenByParentRef.current = childrenByParent;
        exploredRef.current = exploredIds;
        // Previously charted regions render fully cleared, no reveal animation.
        for (const id of exploredIds) revealStartRef.current.set(id, -1);

        const topLevel = genres.filter((genre) => genre.parent_genre_id === null);
        layoutTopLevel(topLevel, positionsRef.current);

        // Restore previously-revealed children. Bounded by the hierarchy depth (3
        // levels), since a child's position can only be computed once its parent
        // has one.
        for (let pass = 0; pass < 3; pass++) {
          for (const exploredId of exploredIds) {
            ensureChildPositions(exploredId);
          }
        }

        setUserEmail(user?.email ?? null);
        setExploredCount(exploredIds.size);
        setTotalGenres(genres.length);
        setReady(true);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [ensureChildPositions]);

  // Boot sequence: advance one line at a time; hold before the data-dependent
  // lines until the load finishes, then fade the terminal out.
  const bootLines = useMemo(() => {
    const lines = [
      'GENRE//NET TERMINAL v0.3.1',
      'DIALING NODE 7 ........ CONNECTED @ 56.6kbps',
    ];
    if (ready) {
      lines.push(
        `AUTH ACCEPTED :: ${userEmail ?? 'guest'}`,
        `SIGNAL MAP RECEIVED :: ${totalGenres} NODES`,
        `${exploredCount} REGION${exploredCount === 1 ? '' : 'S'} PREVIOUSLY CHARTED`,
        '> CLICK A SIGNAL TO BEGIN'
      );
    } else {
      lines.push('AUTHENTICATING ...');
    }
    return lines;
    // exploredCount changes as the user explores, but by then the boot screen is
    // long gone — freeze the lines once fading starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, userEmail, totalGenres]);

  useEffect(() => {
    if (bootGone) return;
    const interval = setInterval(() => {
      setBootStep((step) => {
        if (!ready && step >= 3) return step; // hold on AUTHENTICATING until loaded
        return Math.min(step + 1, bootLines.length);
      });
    }, 320);
    return () => clearInterval(interval);
  }, [ready, bootGone, bootLines.length]);

  useEffect(() => {
    if (!ready || bootStep < bootLines.length || bootGone) return;
    const fadeTimer = setTimeout(() => setBootFading(true), 650);
    const goneTimer = setTimeout(() => setBootGone(true), 1400);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(goneTimer);
    };
  }, [ready, bootStep, bootLines.length, bootGone]);

  // Keep the canvas sized to the viewport.
  useEffect(() => {
    function updateSize() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      dimensionsRef.current = { width, height };
      canvas.width = width;
      canvas.height = height;
    }
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Non-passive wheel listener so preventDefault actually stops page scroll.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    function handleWheel(e: WheelEvent) {
      e.preventDefault();
      const canvasEl = canvasRef.current;
      if (!canvasEl) return;
      const rect = canvasEl.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const { width, height } = dimensionsRef.current;
      const cam = cameraRef.current;

      const zoomFactor = Math.exp(-e.deltaY * 0.001);
      const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cam.scale * zoomFactor));

      const worldX = (mouseX - width / 2 - cam.x) / cam.scale;
      const worldY = (mouseY - height / 2 - cam.y) / cam.scale;

      cam.x = mouseX - width / 2 - worldX * newScale;
      cam.y = mouseY - height / 2 - worldY * newScale;
      cam.scale = newScale;
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, []);

  // Render loop.
  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const fogCanvas = document.createElement('canvas');
    const fogCtx = fogCanvas.getContext('2d')!;
    const noisePattern = fogCtx.createPattern(makeNoiseTile(), 'repeat');

    let rafId: number;

    /** 0..1 progress of the veil pulling back around an explored node. */
    function revealProgress(id: string, now: number): number {
      const start = revealStartRef.current.get(id);
      if (start === undefined) return 0;
      if (start < 0) return 1;
      return easeOutCubic(Math.min(1, (now - start) / REVEAL_DURATION_MS));
    }

    function draw(time: number) {
      if (!ctx) return;
      const { width, height } = dimensionsRef.current;
      const cam = cameraRef.current;

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.translate(width / 2 + cam.x, height / 2 + cam.y);
      ctx.scale(cam.scale, cam.scale);

      drawBackgroundGrid(ctx, cam, width, height);

      const hover = hoverWorldRef.current;

      for (const genre of genresRef.current) {
        const pos = positionsRef.current.get(genre.id);
        if (!pos) continue; // parent unexplored (or top-level not yet loaded) — fully invisible

        const level = levelByIdRef.current.get(genre.id) ?? 1;
        const radius = nodeRadius(level);
        const explored = exploredRef.current.has(genre.id);

        if (explored) {
          const reveal = revealProgress(genre.id, time);
          const color = genreColor(genre.id);
          ctx.save();
          ctx.globalAlpha = reveal;
          ctx.shadowColor = color;
          // Newly-acquired signals flare bright, then settle into a steady glow.
          ctx.shadowBlur = 20 + 45 * (1 - reveal);
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, radius * (0.55 + 0.45 * reveal), 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.restore();

          if (reveal > 0.6) {
            if (level === 1 || level === 2) {
              ctx.font = `${level === 1 ? 12 : 9}px monospace`;
              ctx.fillStyle = '#0a0a0a';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(fitText(ctx, genre.name, radius * 2 - 8), pos.x, pos.y);
            } else if (cam.scale > L3_LABEL_MIN_SCALE) {
              ctx.font = '9px monospace';
              ctx.fillStyle = '#e5e5e5';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(genre.name, pos.x, pos.y + radius + 4);
            }
          }

          if (cam.scale > HOVER_INFO_MIN_SCALE && hover) {
            const dx = hover.x - pos.x;
            const dy = hover.y - pos.y;
            const nearThresholdSq = (radius + HOVER_NEAR_THRESHOLD) ** 2;
            if (dx * dx + dy * dy <= nearThresholdSq) {
              const bands = bandsRef.current.filter((band) => band.genre_id === genre.id);
              drawInfoRing(ctx, pos, radius, bands, time);
            }
          }
        } else {
          // Unexplored: dim outline, mostly swallowed by the fog — it only peeks
          // through inside cleared regions near the player's frontier.
          const flicker = 0.75 + 0.25 * Math.sin(time * 0.004 + hashString(genre.id));
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(94, 255, 143, ${UNEXPLORED_OUTLINE_OPACITY * flicker})`;
          ctx.lineWidth = 1 / cam.scale;
          ctx.stroke();
        }
      }

      ctx.restore();

      // --- Fog of war (screen space) ---
      if (fogCanvas.width !== width || fogCanvas.height !== height) {
        fogCanvas.width = width;
        fogCanvas.height = height;
      }
      fogCtx.globalCompositeOperation = 'source-over';
      fogCtx.clearRect(0, 0, width, height);
      fogCtx.fillStyle = FOG_FILL;
      fogCtx.fillRect(0, 0, width, height);

      if (noisePattern) {
        // Two drifting noise layers for a slow, parallax mist.
        fogCtx.save();
        fogCtx.globalAlpha = 0.6;
        fogCtx.fillStyle = noisePattern;
        fogCtx.translate((time * 0.008) % 256, (time * 0.005) % 256);
        fogCtx.fillRect(-256, -256, width + 512, height + 512);
        fogCtx.restore();
        fogCtx.save();
        fogCtx.globalAlpha = 0.4;
        fogCtx.fillStyle = noisePattern;
        fogCtx.translate(-((time * 0.012) % 256), (time * 0.009) % 256);
        fogCtx.fillRect(-256, -256, width + 512, height + 512);
        fogCtx.restore();
      }

      // Punch a clearing through the veil around every explored node.
      fogCtx.globalCompositeOperation = 'destination-out';
      for (const id of exploredRef.current) {
        const pos = positionsRef.current.get(id);
        if (!pos) continue;
        const level = levelByIdRef.current.get(id) ?? 1;
        const sx = pos.x * cam.scale + width / 2 + cam.x;
        const sy = pos.y * cam.scale + height / 2 + cam.y;
        const clearRadius = FOG_CLEAR_RADIUS[level] * cam.scale * revealProgress(id, time);
        if (clearRadius <= 0) continue;
        if (sx + clearRadius < 0 || sx - clearRadius > width) continue;
        if (sy + clearRadius < 0 || sy - clearRadius > height) continue;

        const gradient = fogCtx.createRadialGradient(sx, sy, 0, sx, sy, clearRadius);
        gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
        gradient.addColorStop(0.62, 'rgba(0, 0, 0, 0.92)');
        gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        fogCtx.fillStyle = gradient;
        fogCtx.beginPath();
        fogCtx.arc(sx, sy, clearRadius, 0, Math.PI * 2);
        fogCtx.fill();
      }

      ctx.drawImage(fogCanvas, 0, 0);

      // --- Unknown signals: unexplored top-level genres blip through the fog ---
      for (const genre of genresRef.current) {
        if (genre.parent_genre_id !== null) continue;
        if (exploredRef.current.has(genre.id)) continue;
        const pos = positionsRef.current.get(genre.id);
        if (!pos) continue;

        const sx = pos.x * cam.scale + width / 2 + cam.x;
        const sy = pos.y * cam.scale + height / 2 + cam.y;
        if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) continue;

        const phase = Math.abs(hashString(genre.id)) % BLIP_PING_PERIOD_MS;
        const pulse = 0.5 + 0.5 * Math.sin(time * 0.0025 + phase);

        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, 2.5 + pulse * 1.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(94, 255, 143, ${0.25 + 0.5 * pulse})`;
        ctx.shadowColor = 'rgba(94, 255, 143, 0.8)';
        ctx.shadowBlur = 8;
        ctx.fill();

        // Expanding radar ping.
        const pingT = ((time + phase) % BLIP_PING_PERIOD_MS) / BLIP_PING_PERIOD_MS;
        ctx.beginPath();
        ctx.arc(sx, sy, 4 + pingT * 30, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(94, 255, 143, ${(1 - pingT) * 0.3})`;
        ctx.lineWidth = 1;
        ctx.shadowBlur = 0;
        ctx.stroke();

        // Hovering near an unknown signal teases it without naming it.
        if (hover) {
          const dx = hover.x - pos.x;
          const dy = hover.y - pos.y;
          const near = nodeRadius(1) + 30;
          if (dx * dx + dy * dy <= near * near) {
            ctx.font = '10px monospace';
            ctx.fillStyle = 'rgba(94, 255, 143, 0.7)';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText('? unidentified signal', sx, sy + 14);
          }
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    }

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [ready]);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    dragRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY, moved: false };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      hoverWorldRef.current = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    }

    const drag = dragRef.current;
    if (!drag.dragging) return;

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    if (Math.abs(dx) > CLICK_MOVE_THRESHOLD || Math.abs(dy) > CLICK_MOVE_THRESHOLD) {
      drag.moved = true;
    }

    cameraRef.current.x += dx;
    cameraRef.current.y += dy;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    const wasClick = drag.dragging && !drag.moved;
    dragRef.current = { dragging: false, lastX: 0, lastY: 0, moved: false };

    if (wasClick) {
      handleCanvasClick(e.clientX, e.clientY);
    }
  }

  function handlePointerLeave(e: React.PointerEvent<HTMLCanvasElement>) {
    handlePointerUp(e);
    hoverWorldRef.current = null;
  }

  return (
    <div className={`relative h-screen w-screen overflow-hidden bg-black crt-flicker ${vt323.className}`}>
      <canvas
        ref={canvasRef}
        className="block cursor-grab active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
      />

      {/* HUD: status bar, top */}
      {!bootGone ? null : (
        <div className="pointer-events-none absolute left-0 right-0 top-0 z-10 flex items-center justify-between px-4 py-2 text-lg text-phosphor phosphor-glow">
          <span>
            GENRE//NET ▓ CHARTED {exploredCount}/{totalGenres}
          </span>
          {userEmail && (
            <span className="flex items-center gap-4">
              <span>{userEmail}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="pointer-events-auto text-neutral-500 hover:text-phosphor"
              >
                [ sign out ]
              </button>
            </span>
          )}
        </div>
      )}

      {/* Terminal log feed, bottom-left */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex flex-col gap-1 text-lg text-phosphor phosphor-glow">
        {logFeed.map((entry) => (
          <div key={entry.id}>{entry.text}</div>
        ))}
      </div>

      {error && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black px-6 text-center text-lg text-red-400">
          SIGNAL LOST :: {error} — is the backend running at {API_BASE_URL}?
        </div>
      )}

      {/* Boot sequence terminal */}
      {!error && !bootGone && (
        <div
          className={`absolute inset-0 z-40 bg-black p-8 text-xl leading-relaxed text-phosphor phosphor-glow transition-opacity duration-700 ${
            bootFading ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <pre className="whitespace-pre-wrap font-[inherit]">
            {bootLines.slice(0, bootStep).join('\n')}
            <span className="cursor-blink" />
          </pre>
        </div>
      )}

      {infoPanel && (
        <div className="absolute left-4 top-10 z-20 w-72 max-h-[70vh] overflow-y-auto border-2 border-phosphor/60 bg-black/95 text-base text-phosphor shadow-[0_0_18px_rgba(94,255,143,0.25)]">
          <div className="flex items-center justify-between gap-2 bg-phosphor/90 px-3 py-1 text-black">
            <span className="font-bold tracking-wider">▓ {infoPanel.genre.name.toUpperCase()}</span>
            <button
              type="button"
              onClick={() => setInfoPanel(null)}
              className="hover:text-red-900"
              aria-label="Close"
            >
              [x]
            </button>
          </div>
          <div className="p-3">
            <p className="mb-3 text-sm text-neutral-500">
              LVL {infoPanel.level} :: {infoPanel.breadcrumb.join(' → ')}
            </p>
            {infoPanel.bands.length === 0 ? (
              <p className="text-neutral-500">no bands catalogued in this sector yet.</p>
            ) : (
              // font-mono, not VT323: band names can contain CJK and other
              // glyphs the pixel font doesn't ship, which would render blank.
              <ul className="space-y-1 font-mono text-sm">
                {infoPanel.bands.map((band) => (
                  <li key={band.id} className="text-neutral-300">
                    {band.name}
                    {band.country && <span className="text-neutral-600"> — {band.country}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* CRT treatment overlays */}
      <div className="crt-scanlines z-30" />
      <div className="crt-roll z-30" />
      <div className="crt-vignette z-30" />
    </div>
  );
}
