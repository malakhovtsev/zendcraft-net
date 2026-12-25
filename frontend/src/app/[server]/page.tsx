import { notFound } from 'next/navigation';
import ServerPage from '@/components/server/ServerPage/ServerPage';
import { findServer, servers } from '@/config/servers';

// One static page per server in the config: /classic/, /creative/, /bedrock/.
export const dynamicParams = false;

export function generateStaticParams() {
  return servers.map((s) => ({ server: s.slug }));
}

export default async function Page({ params }: { params: Promise<{ server: string }> }) {
  const server = findServer((await params).server);
  if (!server) notFound();
  return <ServerPage server={server} />;
}
