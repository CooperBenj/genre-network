export default function Home() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center gap-4 bg-void px-6 text-center">
      <div className="h-2 w-2 animate-pulse bg-brass" />
      <h1 className="font-display text-sm tracking-[0.4em] text-bone/70">GENRE NETWORK</h1>
      <p className="font-mono text-xs text-bone/30">opening the archive…</p>
      <div className="archive-grain" />
      <div className="archive-vignette" />
    </main>
  );
}
