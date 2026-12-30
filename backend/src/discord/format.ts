// Formatting shared by the bot and the API. Imports nothing, so the API
// (whose image has only production dependencies) can use it without pulling
// in the bot's AWS clients.

// The site's status lamps, uploaded as the bot's own emojis (Discord's
// application emojis, so they work in any server). Lit while it's up or
// open, unlit otherwise; the words beside it say which. backend/emojis/
// lamp_*.png: the site's 64 px lamps on an 82 px transparent square (7 px
// above, 11 below), so the lamp is a little smaller than the text box and its
// bottom dips just under the baseline (Discord sits emojis on the line's
// bottom, and a full-size one touched the line below).
export const LAMP_ON = '<:lamp_on:1587395553346719835>';
export const LAMP_OFF = '<:lamp_off:1587395555896860733>';
// Discord's own emoji flags for the status message's region: the top group
// (what to know before joining) uses plain emojis, the status below keeps the
// game's look (the pixel lamp and bell). The site keeps its pixel flags.
export const FLAG_DE = '🇩🇪';
export const FLAG_FI = '🇫🇮';
export const FLAG_US = '🇺🇸';
// A bell (villagers ring one to wake the village) for the Wake up button:
// backend/emojis/bell.png, hand-drawn pixel art like the site's lamps (no
// game textures).
export const BELL = { id: '1587257451479044169', name: 'bell' };

export function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
