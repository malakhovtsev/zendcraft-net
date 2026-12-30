// Mods as the site and the Discord status message list them. The optional
// (recommended) ones are kept with the bot's /recommend in
// /info/recommended-mods.json, read live here and by the status messages;
// each has its Modrinth slug and the day it was added (new for 30 days).
// Required ones come from what the server publishes.
import { useEffect, useState } from 'react';

export interface ModEntry {
  title: string;
  slug?: string; // its Modrinth project
  added?: string; // yyyy-mm-dd, when it was added here
}

const NEW_DAYS = 30;

// Accepts plain titles (older servers publish those) or { title, slug, added }.
export function modEntries(value: unknown): ModEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((m): ModEntry[] => {
    if (typeof m === 'string') return [{ title: m }];
    if (!m || typeof m !== 'object' || typeof (m as ModEntry).title !== 'string') return [];
    const { title, slug, added } = m as ModEntry;
    return [{ title, slug: typeof slug === 'string' ? slug : undefined, added: typeof added === 'string' ? added : undefined }];
  });
}

const RECOMMENDED = '/info/recommended-mods.json';
// One request per visit, shared by the components that show them.
let recommended: Promise<Record<string, unknown>> | null = null;
const loadRecommended = () =>
  (recommended ??= fetch(RECOMMENDED)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => {
      recommended = null; // try again next time
      return {};
    }));

// The server's optional mods; null until loaded.
export function useRecommended(serverSlug: string): ModEntry[] | null {
  const [mods, setMods] = useState<ModEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    loadRecommended().then((all) => current && setMods(modEntries(all[serverSlug])));
    return () => {
      current = false;
    };
  }, [serverSlug]);
  return mods;
}

export const isNew = (m: ModEntry, now = Date.now()) => !!m.added && now - Date.parse(`${m.added}T00:00:00Z`) < NEW_DAYS * 86_400_000;

// Its Modrinth page, or a search for its name when the server didn't say.
export const modrinthUrl = (m: ModEntry) =>
  m.slug ? `https://modrinth.com/mod/${encodeURIComponent(m.slug)}` : `https://modrinth.com/mods?q=${encodeURIComponent(m.title)}`;
