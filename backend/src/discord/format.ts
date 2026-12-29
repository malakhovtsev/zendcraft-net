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
// The site's pixel flags for the status message's region (Discord's own
// emoji flags are smooth, the only non-pixel picture there): backend/emojis/
// flag_*.png, the 61×39 drawings with a little more contrast and colour and a
// deeper black (ffmpeg: eq=contrast=1.075:saturation=1.18:brightness=0.015,
// curves=all='0/0 0.2/0.11 0.45/0.42 1/1'), doubled and raised to the baseline.
export const FLAG_DE = '<:flag_de:1587395919249412221>';
export const FLAG_FI = '<:flag_fi:1587395920754905110>';
export const FLAG_US = '<:flag_us:1587395922252537927>';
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
