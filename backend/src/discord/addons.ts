import * as store from '../sessions/store';

// /addon add|remove|list: the Realm's Marketplace add-ons, listed on the
// Bedrock page like the Java servers' mods. Kept by hand: Realms has no API
// without a signed-in Microsoft account, so the bot can't install them.

export const MAX_ADDONS = 25;
// Store names: letters, digits, spaces and a little punctuation ("Actions & Stuff").
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} '&:!.+,()-]{0,59}$/u;

const listed = (addons: string[]) => (addons.length ? addons.map((a) => `• ${a}`).join('\n') : 'None: the page hides the list.');

export async function addonCommand(sub: string, rawName: string): Promise<string> {
  const addons = (await store.getRealm()).addons ?? [];
  const name = rawName.trim().replace(/\s+/g, ' ');
  const index = addons.findIndex((a) => a.toLowerCase() === name.toLowerCase());

  if (sub === 'add') {
    if (!NAME.test(name)) return "**That isn't an add-on name**\n-# Up to 60 letters, digits, spaces and & ' : ! . + , ( ) -";
    if (index >= 0) return `**${addons[index]} is already listed**`;
    if (addons.length >= MAX_ADDONS) return `**The list is full** (${MAX_ADDONS})\n-# Remove one first.`;
    const next = [...addons, name].sort((a, b) => a.localeCompare(b));
    await store.setRealm({ addons: next });
    return `✅ **Added ${name}**\n-# ${next.length} on the Bedrock page.`;
  }
  if (sub === 'remove') {
    if (index < 0) return `**${name || 'That'} isn't listed**\n${listed(addons)}`;
    const next = addons.filter((_, i) => i !== index);
    await store.setRealm({ addons: next.length ? next : null });
    return `✅ **Removed ${addons[index]}**\n-# ${next.length ? `${next.length} left on the Bedrock page.` : 'None left: the page hides the list.'}`;
  }
  return `**Realm add-ons**\n${listed(addons)}`;
}
