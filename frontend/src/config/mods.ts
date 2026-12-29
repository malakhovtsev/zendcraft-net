// Mods as the site and the Discord status message list them. The optional
// (recommended) ones live in public/recommended-mods.json, which the bot reads
// from the site too; add "added": "yyyy-mm-dd" to a new one so both mark it
// new for 30 days. Required ones come from what the server publishes.
import RECOMMENDED from '../../public/recommended-mods.json';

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

export const recommendedFor = (serverSlug: string) => modEntries((RECOMMENDED as Record<string, unknown>)[serverSlug]);

export const isNew = (m: ModEntry, now = Date.now()) => !!m.added && now - Date.parse(`${m.added}T00:00:00Z`) < NEW_DAYS * 86_400_000;

// Its Modrinth page, or a search for its name when the server didn't say.
export const modrinthUrl = (m: ModEntry) =>
  m.slug ? `https://modrinth.com/mod/${encodeURIComponent(m.slug)}` : `https://modrinth.com/mods?q=${encodeURIComponent(m.title)}`;
