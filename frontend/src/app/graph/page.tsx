'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import type { NodeObject, LinkObject } from 'react-force-graph-2d';
import { createClient } from '@/utils/supabase/client';

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), {
  ssr: false,
});

const API_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const GENRE_NODE_VAL = 14;
const BAND_NODE_VAL = 2;
const BAND_COLOR = '#ffffff';
const DIM_GENRE_COLOR = 'rgba(64, 64, 64, 0.15)';

type Genre = {
  id: string;
  name: string;
};

type Band = {
  id: string;
  name: string;
  country: string | null;
  musicbrainz_id: string;
  genre_id: string | null;
};

type GraphNodeData = {
  name: string;
  kind: 'genre' | 'band';
  refId: string;
  color: string;
};

type GraphNode = NodeObject<GraphNodeData>;
type GraphLink = LinkObject<GraphNodeData>;
type GraphData = { nodes: GraphNode[]; links: GraphLink[] };

function genreColor(index: number, total: number): string {
  const hue = Math.round((index / Math.max(total, 1)) * 360);
  return `hsl(${hue}, 70%, 60%)`;
}

async function fetchGenresAndBands(): Promise<{ genres: Genre[]; bands: Band[] }> {
  const [genresRes, bandsRes] = await Promise.all([
    fetch(`${API_BASE_URL}/genres`),
    fetch(`${API_BASE_URL}/bands`),
  ]);

  if (!genresRes.ok || !bandsRes.ok) {
    throw new Error('Failed to fetch graph data from the backend API');
  }

  const genres: Genre[] = await genresRes.json();
  const bands: Band[] = await bandsRes.json();
  return { genres, bands };
}

export default function GraphPage() {
  const [genres, setGenres] = useState<Genre[] | null>(null);
  const [bands, setBands] = useState<Band[] | null>(null);
  const [exploredGenreIds, setExploredGenreIds] = useState<Set<string> | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    const updateSize = () =>
      setDimensions({ width: window.innerWidth, height: window.innerHeight });
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    fetchGenresAndBands()
      .then(({ genres, bands }) => {
        setGenres(genres);
        setBands(bands);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data }) => {
      const user = data.user;
      setUserEmail(user?.email ?? null);
      setUserId(user?.id ?? null);

      if (!user) {
        setExploredGenreIds(new Set());
        return;
      }

      const { data: rows, error: fetchError } = await supabase
        .from('user_explored_genres')
        .select('genre_id')
        .eq('user_id', user.id);

      if (fetchError) {
        console.error('Failed to fetch explored genres:', fetchError.message);
        setExploredGenreIds(new Set());
        return;
      }

      setExploredGenreIds(new Set(rows.map((row) => row.genre_id as string)));
    });
  }, []);

  const graphData: GraphData | null = useMemo(() => {
    if (!genres || !bands || !exploredGenreIds) return null;

    const genreNodes: GraphNode[] = genres.map((genre, index) => {
      const explored = exploredGenreIds.has(genre.id);
      return {
        id: `genre-${genre.id}`,
        name: genre.name,
        kind: 'genre',
        refId: genre.id,
        color: explored ? genreColor(index, genres.length) : DIM_GENRE_COLOR,
      };
    });

    const visibleBands = bands.filter(
      (band) => band.genre_id !== null && exploredGenreIds.has(band.genre_id)
    );

    const bandNodes: GraphNode[] = visibleBands.map((band) => ({
      id: `band-${band.id}`,
      name: band.name,
      kind: 'band',
      refId: band.id,
      color: BAND_COLOR,
    }));

    const links: GraphLink[] = visibleBands.map((band) => ({
      source: `band-${band.id}`,
      target: `genre-${band.genre_id}`,
    }));

    return { nodes: [...genreNodes, ...bandNodes], links };
  }, [genres, bands, exploredGenreIds]);

  async function handleNodeClick(node: GraphNode) {
    setSelectedName(node.name ?? null);

    if (node.kind !== 'genre' || !userId || !node.refId) return;
    const genreId = node.refId;

    if (exploredGenreIds?.has(genreId)) return;

    setExploredGenreIds((prev) => {
      const next = new Set(prev);
      next.add(genreId);
      return next;
    });

    const supabase = createClient();
    const { error: insertError } = await supabase
      .from('user_explored_genres')
      .insert({ user_id: userId, genre_id: genreId });

    if (insertError) {
      console.error('Failed to mark genre explored:', insertError.message);
    }
  }

  return (
    <div className="relative h-screen w-screen bg-void">
      {userEmail && (
        <div className="pointer-events-none absolute right-4 top-4 z-10 font-mono text-xs text-phosphor">
          {userEmail}
        </div>
      )}

      {selectedName && (
        <div className="pointer-events-none absolute left-4 top-4 z-10 rounded border border-neutral-700 bg-black/80 px-3 py-2 font-mono text-sm text-phosphor">
          {selectedName}
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center font-mono text-sm text-neutral-400">
          {error} — is the backend running at {API_BASE_URL}?
        </div>
      )}

      {!error && !graphData && (
        <div className="absolute inset-0 flex items-center justify-center font-mono text-sm text-neutral-500">
          Loading graph...
        </div>
      )}

      {graphData && (
        <ForceGraph2D
          graphData={graphData}
          width={dimensions.width}
          height={dimensions.height}
          backgroundColor="#0a0a0a"
          nodeLabel="name"
          nodeVal={(node) => ((node as GraphNode).kind === 'genre' ? GENRE_NODE_VAL : BAND_NODE_VAL)}
          nodeColor={(node) => (node as GraphNode).color ?? BAND_COLOR}
          linkColor={() => 'rgba(255, 255, 255, 0.15)'}
          enableZoomInteraction={true}
          enablePanInteraction={true}
          onNodeClick={(node) => handleNodeClick(node as GraphNode)}
        />
      )}
    </div>
  );
}
