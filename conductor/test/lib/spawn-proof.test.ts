import { describe, expect, test } from 'bun:test';
import type { BotWorldState, GroundItem } from '../../../sdk/types';
import { mapSpawn, provenTiles, takeRefusal } from '../../lib/ground-owner';
import { PROVEN_TICKS, spawnProof } from '../../lib/spawn-proof';
import { type World, world } from '../world';

const BERRY = 247;
const TILE = { x: 2512, z: 3080 };
const GREW = { x: 2512, z: 3084 };
const at = { id: BERRY, ...TILE };

const here = (pos = GREW) => world().player({ at: pos });
const berry = (w: World, origin: GroundItem['origin'] = 'unseen', tile = TILE, count = 1) =>
    w.ground('Jangerberries', tile.x, tile.z, count, { id: BERRY, origin });
const bones = (w: World) => w.ground('Bones', TILE.x, TILE.z, 1, { id: 526, origin: 'public' });

/** The ticks 0 to `to` on which the berry on TILE may be taken; `edit` changes a tick's state, null leaves it out. */
function takes(
    scene: (tick: number) => World,
    to: number,
    edit: (s: BotWorldState, tick: number) => BotWorldState | null = s => s,
) {
    const proof = spawnProof();
    const out: number[] = [];
    for (let t = 0; t <= to; t++) {
        const s = edit({ ...scene(t).tick(t).build(), tickEnd: true }, t);
        if (s && takeRefusal(proof(s), at, true) === null) out.push(t);
    }
    return out;
}
const first = (...a: Parameters<typeof takes>) => takes(...a)[0];

const walking = (t: number) => berry(here({ x: 2508 + (t % 8), z: 3084 }));
// one login keeps its build area while the bot walks in it
const oneArea = (s: BotWorldState) => ({
    ...s,
    player: { ...s.player!, x: (s.player!.worldX - 2460) << 7, z: (s.player!.worldZ - 3030) << 7 },
});
const lying = (t: number) => ({ ...berry(here()).tick(t).build(), tickEnd: true as const });
const born = (origin: GroundItem['origin'], more: (w: World) => World = w => w) =>
    first(t => (t < 50 ? more(here()) : berry(more(here()), origin)), 500);

test('the tiles are the map spawns of the berry and the tar', () => {
    const tiles = provenTiles(0);
    expect(tiles.filter(t => t.id === BERRY)).toHaveLength(4);
    expect(tiles.filter(t => t.id === 1939)).toHaveLength(17);
    for (const t of tiles) expect(mapSpawn(0, t)).toBe(1);
    expect(provenTiles(2)).toEqual([]);
});
test('and of the Phoenix crossbow, above the weapon store', () => {
    const tiles = provenTiles(1);
    expect(tiles.map(t => [t.id, t.x, t.z])).toEqual([
        [767, 3243, 3383],
        [767, 3245, 3385],
    ]);
    for (const t of tiles) expect(mapSpawn(1, t)).toBe(1);
});

describe('a berry that lay there when the bot came', () => {
    test('is taken after 310 ticks of one watch, also with others about', () => {
        expect(first(() => berry(here()), 400)).toBe(PROVEN_TICKS);
        expect(first(() => berry(here().otherPlayer('Bob', 2, { x: 2513, z: 3084 })), 400)).toBe(PROVEN_TICKS);
        expect(PROVEN_TICKS).toBeGreaterThan(300);
    });

    test('walking about on the island does not break the watch', () => {
        expect(first(walking, 400, oneArea)).toBe(PROVEN_TICKS);
    });

    const breaks: [string, (s: BotWorldState, t: number) => BotWorldState | null][] = [
        ['a tick without a state', (s, t) => (t === 200 ? null : s)],
        ['the berry gone for a tick', (s, t) => (t === 200 ? { ...s, groundItems: [] } : s)],
        ['the build area moved', (s, t) => (t >= 200 ? { ...s, player: { ...s.player!, x: s.player!.x + 1024 } } : s)],
        ['another floor', (s, t) => (t === 200 ? { ...s, player: { ...s.player!, level: 1 } } : s)],
        ['a state not published at the end of a tick', (s, t) => (t === 200 ? { ...s, tickEnd: undefined } : s)],
    ];
    test.each(breaks)('%s starts it again', (_, edit) => {
        const got = first(() => berry(here()), 600, edit)!;
        expect(got).toBeGreaterThanOrEqual(200 + PROVEN_TICKS);
        expect(got).toBeLessThanOrEqual(201 + PROVEN_TICKS);
    });

    test('is left where bones lie, where a second one or a stack lies, opened as a drop, or too far to be sent', () => {
        expect(takes(() => bones(berry(here())), 400)).toEqual([]);
        expect(takes(() => berry(berry(here())), 400)).toEqual([]);
        expect(takes(() => berry(here(), 'unseen', TILE, 2), 400)).toEqual([]);
        expect(takes(() => berry(here(), 'revealed'), 400)).toEqual([]);
        expect(takes(() => berry(here({ x: 2512, z: 3096 })), 400)).toEqual([]);
    });

    test('another login starts it again', () => {
        const proof = spawnProof();
        for (let t = 1000; t < 1300; t++) proof(lying(t));
        for (let t = 5; t < 100; t++) expect(takeRefusal(proof(lying(t)), at, true)).toContain('not proven');
    });
});

describe('a berry that comes up on the watched empty tile', () => {
    test('put down for everyone with nobody about, is taken at once', () => {
        expect(born('public')).toBe(50);
    });

    test('with another player in view, or as a drop is opened, it waits or is left', () => {
        expect(born('public', w => w.otherPlayer('Bob', 2, { x: 2513, z: 3084 }))).toBe(50 + PROVEN_TICKS);
        expect(born('revealed')).toBeUndefined();
    });

    test('with bones on the tile it is left', () => {
        expect(takes(t => (t < 50 ? here() : bones(berry(here(), 'public'))), 400)).toEqual([]);
    });
});

test("the bot's own needs no proof, one off the four tiles is never taken", () => {
    const s = berry(here(), 'own').build();
    expect(takeRefusal(s, at, true)).toBeNull();
    const beside = { x: 2513, z: 3080 };
    expect(takeRefusal(berry(here(), 'unseen', beside).build(), { id: BERRY, ...beside }, true)).toContain('only off');
});
