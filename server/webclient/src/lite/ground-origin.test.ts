// Which ground items are the bot's own, read off the server's zone messages (bot/GroundOrigins.ts): taking another
// player's drop ends an Iron Man account's status for good. Packets as Zone.ts writes them, into a client with no network.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import './dom-shim.js';

import IfType from '#/config/IfType.js';
import Packet from '#/io/Packet.js';
import { ServerProt } from '#/io/ServerProt.js';

import { captureBaseInterfaces, resetBaseInterfaces } from './interfaces.js';
import { LiteClient } from './LiteClient.js';
import { dispatch } from './protocol/incoming.js';

const BASE = 3200;
const ZONE = 48;
const BONES = 526;
const ME = 5;
const HIM = 9;
/** Tile (2, 3) of the zone. */
const POS = (2 << 4) | 3;

function makeClient(): LiteClient {
    const c = new LiteClient({
        connection: { out: Packet.alloc(1), isClosed: false } as never,
        locIndex: { lookup: () => 0, mapFlags: () => 0 } as never,
        username: 'botz',
        password: 'x'
    });
    c.mapBuildBaseX = BASE;
    c.mapBuildBaseZ = BASE;
    c.world.setBase(BASE, BASE);
    c.selfSlot = ME;
    return c;
}

let stubbedBase = false;
beforeAll(() => {
    try {
        makeClient();
    } catch {
        IfType.list = [];
        captureBaseInterfaces();
        stubbedBase = true;
    }
});
afterAll(() => {
    if (stubbedBase) resetBaseInterfaces();
});

type Body = (b: Packet) => void;
function send(c: LiteClient, opcode: number, body: Body): void {
    const buf = Packet.alloc(1);
    body(buf);
    const size = buf.pos;
    buf.pos = 0;
    dispatch(c, opcode, buf, size);
}
const zone = (b: Packet, z = ZONE) => {
    b.p1(z);
    b.p1(ZONE);
};
const item = (b: Packet, count = 1, id = BONES) => {
    b.p1(POS);
    b.p2(id);
    b.p2(count);
};
/** A message to this player alone: the zone, then the event. */
const add = (c: LiteClient, count = 1, id = BONES) => {
    send(c, ServerProt.UPDATE_ZONE_PARTIAL_FOLLOWS, zone);
    send(c, ServerProt.OBJ_ADD, b => item(b, count, id));
};
/** A message to everyone. */
const enclosed = (c: LiteClient, opcode: number, body: Body) =>
    send(c, ServerProt.UPDATE_ZONE_PARTIAL_ENCLOSED, b => {
        zone(b);
        b.p1(opcode);
        body(b);
    });
const addForAll = (c: LiteClient) => enclosed(c, ServerProt.OBJ_ADD, b => item(b));
const reveal = (c: LiteClient, slot: number, count = 1) =>
    enclosed(c, ServerProt.OBJ_REVEAL, b => {
        item(b, count);
        b.p2(slot);
    });
const remove = (c: LiteClient) =>
    enclosed(c, ServerProt.OBJ_DEL, b => {
        b.p1(POS);
        b.p2(BONES);
    });
const reset = (c: LiteClient) => send(c, ServerProt.UPDATE_ZONE_FULL_FOLLOWS, zone);
/** PLAYER_INFO's part of it. */
const tick = (c: LiteClient, n = 1) => {
    for (let i = 0; i < n; i++) c.groundOrigins.nextTick();
};
function origins(c: LiteClient) {
    const out: (string | undefined)[] = [];
    const stack = c.groundObj[0][ZONE + 2][ZONE + 3];
    if (stack) for (let o = stack.head(); o !== null; o = stack.next()) out.push(o.origin);
    return out;
}
const started = () => {
    const c = makeClient();
    tick(c);
    return c;
};

describe('GroundItem.origin', () => {
    test('a private drop is own, and stays so when it is revealed to the others', () => {
        const c = started();
        add(c);
        expect(origins(c)).toEqual(['own']);
        tick(c, 100);
        reveal(c, ME);
        expect(origins(c)).toEqual(['own']);
    });

    test("another player's drop is revealed", () => {
        const c = started();
        reveal(c, HIM);
        expect(origins(c)).toEqual(['revealed']);
    });

    test('an item put down for everyone is public: a spawn that respawns, or what a dead player carried', () => {
        const c = started();
        addForAll(c);
        expect(origins(c)).toEqual(['public']);
    });

    // Zone.getObj takes the oldest of an id on a tile, whichever one is clicked
    test("one of another player's marks every one of that item on the tile, whichever came first", () => {
        const c = started();
        add(c);
        add(c, 1, 995);
        reveal(c, HIM);
        expect(origins(c)).toEqual(['revealed', 'own', 'revealed']);
        const d = started();
        reveal(d, HIM);
        add(d);
        expect(origins(d)).toEqual(['revealed', 'revealed']);
        // OBJ_DEL does not say which one went
        remove(d);
        expect(origins(d)).toEqual(['revealed']);
        remove(d);
        add(d);
        expect(origins(d)).toEqual(['own']);
    });

    test('what lay in a zone that comes into range is unseen; the next tick its drops are told apart again', () => {
        const c = started();
        reset(c);
        add(c);
        expect(origins(c)).toEqual(['unseen']);
        remove(c);
        tick(c);
        add(c);
        expect(origins(c)).toEqual(['own']);
    });

    test('a zone loading beside it says nothing about a drop in another zone', () => {
        const c = started();
        send(c, ServerProt.UPDATE_ZONE_FULL_FOLLOWS, b => zone(b, ZONE + 8));
        add(c);
        expect(origins(c)).toEqual(['own']);
    });

    test('a map rebuild keeps what was known of a drop, for as long as nobody can have swapped it', () => {
        const c = started();
        add(c);
        tick(c, 60);
        reset(c);
        add(c);
        expect(origins(c)).toEqual(['own']);
        // the age counts from the drop, not from the rebuild
        tick(c, 60);
        reset(c);
        add(c);
        expect(origins(c)).toEqual(['unseen']);
    });

    test('a stack of the same size is still the own one until it would be gone', () => {
        const runs = (count: number, back: number, ticks: number) => {
            const c = started();
            add(c, count);
            tick(c, ticks);
            reset(c);
            add(c, back);
            return origins(c)[0];
        };
        expect(runs(6, 6, 250)).toBe('own');
        expect(runs(6, 7, 50)).toBe('unseen');
        expect(runs(6, 6, 301)).toBe('unseen');
    });

    test('a revealed item is still one after a rebuild', () => {
        const c = started();
        reveal(c, HIM);
        tick(c, 150);
        reset(c);
        add(c);
        expect(origins(c)).toEqual(['revealed']);
    });

    test('two of an item in a zone that loads: neither is known, whatever one was', () => {
        const c = started();
        add(c);
        tick(c);
        reset(c);
        add(c);
        add(c);
        expect(origins(c)).toContain('unseen');
    });

    describe('the bot\'s own stack that grows', () => {
        const COINS = 995;
        const grow = (c: LiteClient, from: number, to: number) => {
            send(c, ServerProt.UPDATE_ZONE_PARTIAL_FOLLOWS, zone);
            send(c, ServerProt.OBJ_COUNT, b => {
                b.p1(POS);
                b.p2(COINS);
                b.p2(from);
                b.p2(to);
            });
        };
        const open = (c: LiteClient, count: number) =>
            enclosed(c, ServerProt.OBJ_REVEAL, b => {
                item(b, count, COINS);
                b.p2(ME);
            });

        test('while it is private: only the bot adds to it', () => {
            const c = started();
            add(c, 5, COINS);
            grow(c, 5, 9);
            expect(origins(c)).toEqual(['own']);
        });

        test('once it is open to all: a player who died there added to it, and the server calls it shared', () => {
            const c = started();
            add(c, 5, COINS);
            open(c, 5);
            expect(origins(c)).toEqual(['own']);
            grow(c, 5, 9);
            expect(origins(c)).toEqual(['revealed']);
        });

        test('a later drop of the bot\'s on the tile is private again and may grow; the open one may not', () => {
            const c = started();
            add(c, 5, COINS);
            open(c, 5);
            add(c, 3, COINS);
            grow(c, 3, 4);
            expect(origins(c)).toEqual(['own', 'own']);
            grow(c, 5, 9);
            expect(origins(c)).toEqual(['revealed', 'revealed']);
        });

        test('one known again after a rebuild, its private time over', () => {
            const c = started();
            add(c, 5, COINS);
            tick(c, 120);
            reset(c);
            add(c, 5, COINS);
            expect(origins(c)).toEqual(['own']);
            grow(c, 5, 9);
            expect(origins(c)).toEqual(['revealed']);
        });
    });

    test('a new login knows nothing', () => {
        const c = started();
        add(c, 6);
        c.groundOrigins.clear();
        reset(c);
        add(c, 6);
        expect(origins(c)).toEqual(['unseen']);
    });
});
