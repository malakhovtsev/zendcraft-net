import { notFound } from 'next/navigation';
import ModsPage from '@/components/server/ModsPage/ModsPage';
import { findServer, servers } from '@/config/servers';

// /creative/mods/ and so on: the mods to install or add for each server we
// run, linked from its Discord status message.
export const dynamicParams = false;

export function generateStaticParams() {
  return servers.filter((s) => s.info).map((s) => ({ server: s.slug }));
}

export default async function Page({ params }: { params: Promise<{ server: string }> }) {
  const server = findServer((await params).server);
  if (!server?.info) notFound();
  return <ModsPage server={server} />;
}
