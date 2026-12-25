import Link from 'next/link';

export default function NotFound() {
  return (
    <main style={{ padding: '2rem', textAlign: 'center' }}>
      <h2>404: Not Found</h2>
      <br />
      <p>There&apos;s nothing at this address. Maybe it went to sleep too.</p>
      <br />
      <p>
        <strong>
          <Link href="/">Back to the main page</Link>
        </strong>
      </p>
    </main>
  );
}
