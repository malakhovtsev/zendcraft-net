import { beforeEach, describe, expect, it, vi } from 'vitest';

const realm = vi.hoisted(() => ({ addons: undefined as string[] | undefined }));
vi.mock('../src/sessions/store', () => ({
  getRealm: async () => ({ addons: realm.addons }),
  setRealm: async ({ addons }: { addons?: string[] | null }) => {
    realm.addons = addons ?? undefined;
  },
}));

const { addonCommand, MAX_ADDONS } = await import('../src/discord/addons');

describe('/addon', () => {
  beforeEach(() => {
    realm.addons = undefined;
  });

  it('adds, sorted, and lists', async () => {
    expect(await addonCommand('add', '  Actions   &  Stuff ')).toBe('✅ **Added Actions & Stuff**\n-# 1 on the Bedrock page.');
    await addonCommand('add', 'Aquatic Update+');
    expect(realm.addons).toEqual(['Actions & Stuff', 'Aquatic Update+']);
    expect(await addonCommand('list', '')).toBe('**Realm add-ons**\n• Actions & Stuff\n• Aquatic Update+');
  });

  it('refuses duplicates (any case), bad names and a full list', async () => {
    await addonCommand('add', 'Actions & Stuff');
    expect(await addonCommand('add', 'actions & stuff')).toBe('**Actions & Stuff is already listed**');
    expect(await addonCommand('add', '**bold**')).toMatch(/^\*\*That isn't an add-on name/);
    expect(await addonCommand('add', '`code`')).toMatch(/^\*\*That isn't an add-on name/);
    realm.addons = Array.from({ length: MAX_ADDONS }, (_, i) => `Pack ${i}`);
    expect(await addonCommand('add', 'One more')).toMatch(/^\*\*The list is full/);
  });

  it('removes by name in any case; the last one clears the list', async () => {
    realm.addons = ['Actions & Stuff'];
    expect(await addonCommand('remove', 'ACTIONS & STUFF')).toBe('✅ **Removed Actions & Stuff**\n-# None left: the page hides the list.');
    expect(realm.addons).toBeUndefined();
    expect(await addonCommand('remove', 'Ghost')).toBe("**Ghost isn't listed**\nNone: the page hides the list.");
  });
});
