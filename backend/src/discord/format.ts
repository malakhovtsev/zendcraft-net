// Formatting shared by the bot and the API. Imports nothing, so the API
// (whose image has only production dependencies) can use it without pulling
// in the bot's AWS clients.

// The site's status lamps, uploaded as the bot's own emojis (Discord's
// application emojis, so they work in any server). Lit while it's up or
// open, unlit otherwise; the words beside it say which. backend/emojis/
// lamp_*.png: the site's 64 px lamps on an 88 px transparent square, raised
// so the lamp's bottom sits on the text's baseline (Discord sits emojis on
// the line's bottom, and a full-size one touched the line underneath).
export const LAMP_ON = '<:lamp_on:1587389655282884648>';
export const LAMP_OFF = '<:lamp_off:1587389657040167043>';
// The site's pixel flags for the status message's region (Discord's own
// emoji flags are smooth, the only non-pixel picture there): backend/emojis/
// flag_*.png, the 61×39 drawings doubled and raised to the baseline like the
// lamps.
export const FLAG_DE = '<:flag_de:1587389947340652665>';
export const FLAG_FI = '<:flag_fi:1587389948754137270>';
export const FLAG_US = '<:flag_us:1587389950985506827>';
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
