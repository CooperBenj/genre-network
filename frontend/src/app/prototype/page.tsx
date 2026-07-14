'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import type { NodeObject, LinkObject } from 'react-force-graph-2d';

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), {
  ssr: false,
});

const GENRES = ['Electronic', 'Metal', 'Jazz', 'Hip-Hop', 'Ambient'] as const;
type Genre = (typeof GENRES)[number];

const GENRE_COLORS: Record<Genre, string> = {
  Electronic: '#00e5ff',
  Metal: '#ff3b3b',
  Jazz: '#ffb400',
  'Hip-Hop': '#a259ff',
  Ambient: '#4ade80',
};

const NODE_COUNT = 75;
const LINKS_PER_NODE = 2;

type GenreNode = NodeObject<{ name: string; genre: Genre }>;
type GenreLink = LinkObject<{ name: string; genre: Genre }>;

function generateGraphData(): { nodes: GenreNode[]; links: GenreLink[] } {
  const nodes: GenreNode[] = Array.from({ length: NODE_COUNT }, (_, i) => {
    const genre = GENRES[i % GENRES.length];
    return {
      id: `node-${i}`,
      name: `${genre} Artist ${Math.floor(i / GENRES.length) + 1}`,
      genre,
    };
  });

  const nodesByGenre: Record<Genre, GenreNode[]> = {
    Electronic: [],
    Metal: [],
    Jazz: [],
    'Hip-Hop': [],
    Ambient: [],
  };
  nodes.forEach((node) => nodesByGenre[node.genre].push(node));

  const linkSet = new Set<string>();
  const links: GenreLink[] = [];

  GENRES.forEach((genre) => {
    const genreNodes = nodesByGenre[genre];
    genreNodes.forEach((node) => {
      for (let i = 0; i < LINKS_PER_NODE; i++) {
        const target = genreNodes[Math.floor(Math.random() * genreNodes.length)];
        if (!target || target.id === node.id) continue;

        const key = [node.id, target.id].sort().join('--');
        if (linkSet.has(key)) continue;
        linkSet.add(key);

        links.push({ source: node.id, target: target.id, genre });
      }
    });
  });

  return { nodes, links };
}

export default function PrototypePage() {
  const graphData = useMemo(() => generateGraphData(), []);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });

  useEffect(() => {
    const updateSize = () =>
      setDimensions({ width: window.innerWidth, height: window.innerHeight });
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  return (
    <div style={{ width: '100vw', height: '100vh', background: '#0b0b0f' }}>
      <ForceGraph2D
        graphData={graphData}
        width={dimensions.width}
        height={dimensions.height}
        nodeLabel="name"
        nodeColor={(node) => GENRE_COLORS[(node as GenreNode).genre as Genre]}
        linkColor={(link) => GENRE_COLORS[(link as GenreLink).genre as Genre]}
        enableZoomInteraction={true}
        enablePanInteraction={true}
        onNodeClick={(node) => {
          console.log((node as GenreNode).name);
        }}
      />
    </div>
  );
}
