// The arrow the server points with (HINT_ARROW), as HintArrowEncoder.ts writes it, up to the published state.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import './dom-shim.js';

import IfType from '#/config/IfType.js';
import Packet from '#/io/Packet.js';
import { ServerProt } from '#/io/ServerProt.js';

import { captureBaseInterfaces, resetBaseInterfaces } from './interfaces.js';
import { LiteClient } from './LiteClient.js';
import { dispatch } from './protocol/incoming.js';

const makeClient = () =>
    new LiteClient({
        connection: { out: Packet.alloc(1), isClosed: false } as never,
        locIndex: { lookup: () => 0, mapFlags: () => 0 } as never,
        username: 'botz',
        password: 'x'
    });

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

/** Six bytes whatever the type: a type, two shorts and a byte. */
function arrow(c: LiteClient, type: number, a = 0, b = 0): void {
    const buf = Packet.alloc(1);
    buf.p1(type);
    buf.p2(a);
    buf.p2(b);
    buf.p1(0);
    const size = buf.pos;
    buf.pos = 0;
    dispatch(c, ServerProt.HINT_ARROW, buf, size);
}
const shown = (c: LiteClient) => c.collectBotState(1).hintArrow;

describe('the hint arrow', () => {
    test('none before the server points anywhere', () => {
        expect(shown(makeClient())).toBeNull();
    });

    test.each([2, 3, 4, 5, 6])('type %i is a tile of the world', type => {
        const c = makeClient();
        arrow(c, type, 2772, 9568);
        expect(shown(c)).toEqual({ kind: 'tile', x: 2772, z: 9568 });
    });

    test('an NPC by its index', () => {
        const c = makeClient();
        arrow(c, 1, 77);
        expect(shown(c)).toEqual({ kind: 'npc', index: 77 });
    });

    test('of a player neither index nor name', () => {
        const c = makeClient();
        arrow(c, 10, 5);
        expect(shown(c)).toEqual({ kind: 'player' });
    });

    test('taken away, and moved', () => {
        const c = makeClient();
        arrow(c, 2, 2772, 9568);
        arrow(c, 255);
        expect(shown(c)).toBeNull();
        arrow(c, 2, 2783, 9568);
        expect(shown(c)).toEqual({ kind: 'tile', x: 2783, z: 9568 });
    });

    test('none after the logout', () => {
        const c = makeClient();
        arrow(c, 2, 2772, 9568);
        c.ingame = false;
        expect(shown(c)).toBeNull();
    });
});
