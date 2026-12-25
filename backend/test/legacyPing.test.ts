import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { pingLegacy } from '../src/minecraft/legacyPing';

// A fake game server that answers the ping with a kick packet.
function kickPacket(text: string): Buffer {
  const body = Buffer.from(text, 'utf16le').swap16(); // UTF-16BE
  const header = Buffer.alloc(3);
  header[0] = 0xff;
  header.writeUInt16BE(text.length, 1);
  return Buffer.concat([header, body]);
}

let server: net.Server | undefined;

function fakeServer(onConnect: (socket: net.Socket) => void): Promise<number> {
  return new Promise((resolve) => {
    server = net.createServer(onConnect).listen(0, '127.0.0.1', () => {
      resolve((server!.address() as net.AddressInfo).port);
    });
  });
}

afterEach(() => {
  server?.close();
  server = undefined;
});

describe('pingLegacy', () => {
  it('parses the 1.4+ response', async () => {
    const port = await fakeServer((socket) =>
      socket.once('data', () => socket.end(kickPacket('§1\0' + '61\0' + '1.5.2\0' + 'ZendCraft.net - Java OG\0' + '3\0' + '20'))),
    );
    await expect(pingLegacy('127.0.0.1', port)).resolves.toEqual({
      protocolVersion: 61,
      version: '1.5.2',
      motd: 'ZendCraft.net - Java OG',
      playersOnline: 3,
      playersMax: 20,
    });
  });

  it('parses the pre-1.4 response', async () => {
    const port = await fakeServer((socket) =>
      socket.once('data', () => socket.end(kickPacket('Old server§0§10'))),
    );
    const status = await pingLegacy('127.0.0.1', port);
    expect(status).toMatchObject({ motd: 'Old server', playersOnline: 0, playersMax: 10 });
  });

  it('handles a response split across packets', async () => {
    const packet = kickPacket('§1\0' + '61\0' + '1.5.2\0' + 'Split\0' + '1\0' + '20');
    const port = await fakeServer((socket) =>
      socket.once('data', () => {
        socket.write(packet.subarray(0, 5));
        setTimeout(() => socket.end(packet.subarray(5)), 20);
      }),
    );
    await expect(pingLegacy('127.0.0.1', port)).resolves.toMatchObject({ motd: 'Split', playersOnline: 1 });
  });

  it('rejects an unexpected packet', async () => {
    const port = await fakeServer((socket) => socket.once('data', () => socket.end(Buffer.from([0x02, 0x00, 0x00]))));
    await expect(pingLegacy('127.0.0.1', port)).rejects.toThrow('Unexpected packet');
  });

  it('times out on a server that never answers', async () => {
    const port = await fakeServer(() => {});
    await expect(pingLegacy('127.0.0.1', port, 100)).rejects.toThrow('timed out');
  });
});
