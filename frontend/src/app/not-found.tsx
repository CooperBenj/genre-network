import Link from 'next/link';

export default function NotFound() {
  return (
    <>
      <h1 className="title mb-2">Page not found</h1>
      <Link href="/genres" className="underline">
        Browse genres
      </Link>
    </>
  );
}
