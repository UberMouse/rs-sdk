// When a tick's state is published: inside PLAYER_INFO (default) or at the end of the websocket message
// that held it. Drives the real framing (handlePacket) and the real ClientStream over a fake websocket.
//
// Needs the interface archive; set LITE_TEST_ORIGIN to point elsewhere. Skips if the server is unreachable.

import { beforeAll, describe, expect, spyOn, test as bunTest } from 'bun:test';

import './dom-shim.js';

import ClientStream from '#/io/ClientStream.js';
import Packet from '#/io/Packet.js';
import { ServerProt } from '#/io/ServerProt.js';

import { loadCache } from './cache.js';
import { LiteClient, type PublishAt } from './LiteClient.js';

const ORIGIN = process.env.LITE_TEST_ORIGIN ?? 'https://rs-sdk.maxbittker.com';
const CACHE_DIR = process.env.LITE_TEST_CACHE ?? '/tmp/rs-sdk-lite-test-cache';

let available = false;

beforeAll(async () => {
    try {
        await loadCache({ origin: ORIGIN, cacheDir: CACHE_DIR, quiet: true });
        available = true;
    } catch {
        available = false;
    }
});

const test = (name: string, fn: () => Promise<void>): void =>
    bunTest(name, async () => {
        if (!available) {
            console.warn('skipped: no server to load the interface archive from');
            return;
        }
        await fn();
    });

type Socket = { onmessage?: (e: { data: ArrayBuffer }) => void };

/** PLAYER_INFO moving nobody: no local update, no other players, no adds. */
const PLAYER_INFO = [ServerProt.PLAYER_INFO, 0, 2, 0, 0];

/** Stands for what follows PLAYER_INFO in a tick: run energy is the shortest such packet. */
const energy = (n: number): number[] => [ServerProt.UPDATE_RUNENERGY, n];

const message = (text: string): number[] => {
    const body = Packet.alloc(1);
    body.pjstr(text);
    return [ServerProt.MESSAGE_GAME, body.pos, ...body.data.slice(0, body.pos)];
};

function harness(publishAt?: PublishAt, onTick?: () => void) {
    const socket: Socket = {};
    const client = new LiteClient({
        connection: {
            stream: new ClientStream(socket as never),
            in: Packet.alloc(1),
            out: Packet.alloc(1),
            randomIn: { nextInt: 0 },
            isClosed: false
        } as never,
        locIndex: {} as never,
        username: 'publish',
        password: 'x',
        publishAt
    });
    const seen: { energy: number; tileX: number; chat: string }[] = [];
    client.setOnGameTickCallback(() => {
        seen.push({
            energy: client.runenergy,
            tileX: client.localPlayer!.x >> 7,
            chat: String(client.chatText[0] ?? '')
        });
        onTick?.();
    });
    return {
        client,
        seen,
        receive: (...packets: number[][]) => socket.onmessage!({ data: new Uint8Array(packets.flat()).buffer }),
        moveTo: (tile: number) => {
            client.localPlayer!.routeX[0] = tile;
        }
    };
}

describe('publishAt', () => {
    test('player-info: published before the rest of the tick and before the snap', async () => {
        const h = harness();
        h.moveTo(7);
        h.receive(PLAYER_INFO, energy(50));
        await h.client.pumpPackets();
        expect(h.seen).toEqual([{ energy: 0, tileX: 0, chat: '' }]);
    });

    test('tick-end: published once, with the whole tick read and entities snapped', async () => {
        const h = harness('tick-end');
        h.moveTo(7);
        h.receive(message('hello'));
        h.receive(PLAYER_INFO, energy(50));
        await h.client.pumpPackets();
        expect(h.seen).toEqual([{ energy: 50, tileX: 7, chat: 'hello' }]);
        await h.client.pumpPackets();
        expect(h.seen).toHaveLength(1);
    });

    test('tick-end: ticks queued in one pump are published one by one, each without the next', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO, energy(50));
        h.receive(message('later'));
        h.receive(PLAYER_INFO, energy(60));
        await h.client.pumpPackets();
        expect(h.seen.map(s => [s.energy, s.chat])).toEqual([
            [50, ''],
            [60, 'later']
        ]);
    });

    test('tick-end: a message without PLAYER_INFO publishes nothing', async () => {
        const h = harness('tick-end');
        h.receive(message('hello'), energy(5));
        await h.client.pumpPackets();
        expect(h.seen).toEqual([]);
    });

    test('tick-end: a server that sends each packet by itself is published when the socket is dry', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO);
        h.receive(energy(50));
        await h.client.pumpPackets();
        expect(h.seen.map(s => s.energy)).toEqual([50]);
    });

    test('tick-end: a server that does not batch waits for the whole tick, not for its second packet', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO);
        h.receive(energy(50));
        h.receive(energy(60));
        await h.client.pumpPackets();
        expect(h.seen.map(s => s.energy)).toEqual([60]);
    });

    test('tick-end: a second PLAYER_INFO publishes the tick still waiting before it is applied', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO);
        h.receive(PLAYER_INFO);
        await h.client.pumpPackets();
        expect(h.seen).toHaveLength(2);
        h.receive(PLAYER_INFO, energy(50), PLAYER_INFO, energy(60));
        await h.client.pumpPackets();
        expect(h.seen.map(s => s.energy)).toEqual([0, 0, 50, 60]);
    });

    test('tick-end: a packet split over messages is read before its tick is published', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO, [ServerProt.UPDATE_RUNENERGY]);
        h.receive([70], message('after'));
        h.receive(PLAYER_INFO, energy(80));
        await h.client.pumpPackets();
        expect(h.seen.map(s => [s.energy, s.chat])).toEqual([
            [70, 'after'],
            [80, 'after']
        ]);
    });

    test('tick-end: a handler that throws mid-message leaves the tick to be published', async () => {
        const h = harness('tick-end');
        h.client.addChat = () => {
            throw new Error('bad packet');
        };
        h.receive(PLAYER_INFO, message('boom'), energy(50));
        const errors = spyOn(console, 'error').mockImplementation(() => {});
        try {
            await h.client.pumpPackets();
        } finally {
            errors.mockRestore();
        }
        expect(h.seen.map(s => s.energy)).toEqual([50]);
        expect(h.client.dispatchErrors).toBe(1);
    });

    test('tick-end: a publish callback that throws is contained, as inside PLAYER_INFO', async () => {
        const h = harness('tick-end', () => {
            throw new Error('collect failed');
        });
        h.receive(PLAYER_INFO, energy(50));
        h.receive(PLAYER_INFO, energy(60));
        const errors = spyOn(console, 'error').mockImplementation(() => {});
        try {
            await h.client.pumpPackets();
        } finally {
            errors.mockRestore();
        }
        expect(h.seen.map(s => s.energy)).toEqual([50, 60]);
        expect(h.client.dispatchErrors).toBe(2);
    });

    test('tick-end: a half-received packet holds the tick back', async () => {
        const h = harness('tick-end');
        h.receive(PLAYER_INFO);
        h.receive([ServerProt.UPDATE_RUNENERGY]);
        await h.client.pumpPackets();
        expect(h.seen).toEqual([]);
        h.receive([70]);
        await h.client.pumpPackets();
        expect(h.seen.map(s => s.energy)).toEqual([70]);
    });
});
