'use client';

import { useEffect, useState } from 'react';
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
  color: string;
};

type GraphNode = NodeObject<GraphNodeData>;
type GraphLink = LinkObject<GraphNodeData>;
type GraphData = { nodes: GraphNode[]; links: GraphLink[] };

function genreColor(index: number, total: number): string {
  const hue = Math.round((index / Math.max(total, 1)) * 360);
  return `hsl(${hue}, 70%, 60%)`;
}

async function fetchGraphData(): Promise<GraphData> {
  const [genresRes, bandsRes] = await Promise.all([
    fetch(`${API_BASE_URL}/genres`),
    fetch(`${API_BASE_URL}/bands`),
  ]);

  if (!genresRes.ok || !bandsRes.ok) {
    throw new Error('Failed to fetch graph data from the backend API');
  }

  const genres: Genre[] = await genresRes.json();
  const bands: Band[] = await bandsRes.json();

  const genreNodes: GraphNode[] = genres.map((genre, index) => ({
    id: `genre-${genre.id}`,
    name: genre.name,
    kind: 'genre',
    color: genreColor(index, genres.length),
  }));

  const bandNodes: GraphNode[] = bands.map((band) => ({
    id: `band-${band.id}`,
    name: band.name,
    kind: 'band',
    color: BAND_COLOR,
  }));

  const links: GraphLink[] = bands
    .filter((band) => band.genre_id)
    .map((band) => ({
      source: `band-${band.id}`,
      target: `genre-${band.genre_id}`,
    }));

  return { nodes: [...genreNodes, ...bandNodes], links };
}

export default function GraphPage() {
  const [graphData, setGraphData] = useState<GraphData | null>(null);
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
    fetchGraphData()
      .then(setGraphData)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUserEmail(data.user?.email ?? null));
  }, []);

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
          onNodeClick={(node) => setSelectedName((node as GraphNode).name ?? null)}
        />
      )}
    </div>
  );
}
