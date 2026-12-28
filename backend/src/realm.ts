// The Bedrock Realm's dates (UTC days, yyyy-mm-dd). Dependency-free: the
// API's /api/realm and the bot's panel both use it.

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// A real calendar date in yyyy-mm-dd, or null.
export function parseDate(text: string): string | null {
  const m = DATE.exec(text.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return today(d) === text.trim() ? text.trim() : null;
}

// Paid through its last day.
export const isActive = (until: string | undefined, on = today()) => !!until && until >= on;

export const daysLeft = (until: string, on = today()) => Math.round((Date.parse(until) - Date.parse(on)) / 86_400_000);

// The same day a month later (31 Jan → 28 Feb).
export function addMonth(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return today(new Date(Date.UTC(y, m, Math.min(d, last))));
}

export function addDays(date: string, days: number) {
  return today(new Date(Date.parse(date) + days * 86_400_000));
}

// The day it expired (or expires): the one after its last paid day.
export const expiryDay = (until: string) => addDays(until, 1);

// "3 Feb 2027"
export const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// The Realm's settings the site lists, as its admin sets them from the panel
// (Minecraft's own words, as on the Java pages). The first is the default.
export const REALM_SETTINGS: Record<string, string[]> = {
  Achievements: ['ON', 'OFF'],
  'Show Coordinates': ['ON', 'OFF'],
  Difficulty: ['EASY', 'PEACEFUL', 'NORMAL', 'HARD'],
  'Game mode': ['SURVIVAL', 'CREATIVE', 'ADVENTURE'],
};

// Stored settings over the defaults, unknown ones dropped.
export function realmSettings(stored: Record<string, string> = {}) {
  return Object.fromEntries(
    Object.entries(REALM_SETTINGS).map(([name, values]) => [name, values.includes(stored[name]) ? stored[name] : values[0]]),
  );
}
