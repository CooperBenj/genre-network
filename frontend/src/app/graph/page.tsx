'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/utils/supabase/client';

const API_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const NODE_RADIUS = 22;
const TOP_LEVEL_SPACING_X = 300;
const TOP_LEVEL_SPACING_Y = 260;
const TOP_LEVEL_JITTER = 40;
const CHILD_RING_BASE_RADIUS = 130;
const CHILD_RING_PER_NODE = 10;
const MIN_SCALE = 0.15;
const MAX_SCALE = 4;
const CLICK_MOVE_THRESHOLD = 4;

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

/** Loose grid layout for the top-level genres, jittered so it doesn't look rigid. */
function layoutTopLevel(topLevel: Genre[], positions: Map<string, NodePos>) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(topLevel.length)));
  const rows = Math.ceil(topLevel.length / cols);
  const gridWidth = (cols - 1) * TOP_LEVEL_SPACING_X;
  const gridHeight = (rows - 1) * TOP_LEVEL_SPACING_Y;

  topLevel.forEach((genre, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const hash = hashString(genre.id);
    const jitterX = ((hash % 1000) / 1000 - 0.5) * 2 * TOP_LEVEL_JITTER;
    const jitterY = (((hash >> 10) % 1000) / 1000 - 0.5) * 2 * TOP_LEVEL_JITTER;

    positions.set(genre.id, {
      x: col * TOP_LEVEL_SPACING_X - gridWidth / 2 + jitterX,
      y: row * TOP_LEVEL_SPACING_Y - gridHeight / 2 + jitterY,
    });
  });
}

/** Arranges a genre's children in a ring around it. No-op if already positioned. */
function layoutChildren(
  parentId: string,
  children: Genre[],
  parentPos: NodePos,
  positions: Map<string, NodePos>
) {
  if (children.length === 0) return;
  const radius = CHILD_RING_BASE_RADIUS + children.length * CHILD_RING_PER_NODE;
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

export default function GraphPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const genresRef = useRef<Genre[]>([]);
  const bandsRef = useRef<Band[]>([]);
  const childrenByParentRef = useRef<Map<string, Genre[]>>(new Map());
  const exploredRef = useRef<Set<string>>(new Set());
  const positionsRef = useRef<Map<string, NodePos>>(new Map());
  const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<DragState>({ dragging: false, lastX: 0, lastY: 0, moved: false });
  const dimensionsRef = useRef({ width: 800, height: 600 });
  const userIdRef = useRef<string | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [infoPanel, setInfoPanel] = useState<{ genre: Genre; bands: Band[] } | null>(null);

  const ensureChildPositions = useCallback((genreId: string) => {
    const children = childrenByParentRef.current.get(genreId);
    const parentPos = positionsRef.current.get(genreId);
    if (!children || !parentPos) return;
    layoutChildren(genreId, children, parentPos, positionsRef.current);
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
      const dx = worldX - pos.x;
      const dy = worldY - pos.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= NODE_RADIUS * NODE_RADIUS && distSq < hitDistSq) {
        hit = genre;
        hitDistSq = distSq;
      }
    }
    return hit;
  }, []);

  const exploreGenre = useCallback(
    async (genre: Genre) => {
      exploredRef.current.add(genre.id);
      ensureChildPositions(genre.id);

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
    [ensureChildPositions]
  );

  const openInfoPanel = useCallback((genre: Genre) => {
    const bands = bandsRef.current.filter((band) => band.genre_id === genre.id);
    setInfoPanel({ genre, bands });
  }, []);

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

    let rafId: number;

    function draw() {
      if (!ctx) return;
      const { width, height } = dimensionsRef.current;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);

      const cam = cameraRef.current;
      ctx.save();
      ctx.translate(width / 2 + cam.x, height / 2 + cam.y);
      ctx.scale(cam.scale, cam.scale);

      for (const genre of genresRef.current) {
        const pos = positionsRef.current.get(genre.id);
        if (!pos) continue;

        if (exploredRef.current.has(genre.id)) {
          const color = genreColor(genre.id);
          ctx.save();
          ctx.shadowColor = color;
          ctx.shadowBlur = 20;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, NODE_RADIUS, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.restore();

          ctx.fillStyle = '#e5e5e5';
          ctx.font = '13px monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(genre.name, pos.x, pos.y + NODE_RADIUS + 6);
        } else {
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, NODE_RADIUS, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    }

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [ready]);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    dragRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY, moved: false };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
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

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        className="block cursor-grab active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      />

      {userEmail && (
        <div className="pointer-events-none absolute right-4 top-4 z-10 font-mono text-xs text-phosphor">
          {userEmail}
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center font-mono text-sm text-neutral-400">
          {error} — is the backend running at {API_BASE_URL}?
        </div>
      )}

      {!error && !ready && (
        <div className="absolute inset-0 flex items-center justify-center font-mono text-sm text-neutral-500">
          Loading graph...
        </div>
      )}

      {infoPanel && (
        <div className="absolute left-4 top-4 z-20 w-72 max-h-[70vh] overflow-y-auto rounded border border-neutral-700 bg-black/90 p-4 font-mono text-sm text-phosphor">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-base font-bold">{infoPanel.genre.name}</span>
            <button
              type="button"
              onClick={() => setInfoPanel(null)}
              className="text-neutral-500 hover:text-phosphor"
              aria-label="Close"
            >
              ×
            </button>
          </div>
          {infoPanel.bands.length === 0 ? (
            <p className="text-neutral-500">No bands in this genre yet.</p>
          ) : (
            <ul className="space-y-1">
              {infoPanel.bands.map((band) => (
                <li key={band.id} className="text-neutral-300">
                  {band.name}
                  {band.country && <span className="text-neutral-600"> — {band.country}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
