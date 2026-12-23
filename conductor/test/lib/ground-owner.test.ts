import { describe, expect, test } from 'bun:test';
import type { GroundItem } from '../../../sdk/types';
import { mapSpawn, mayTake, takeRefusal } from '../../lib/ground-owner';
import { ownGroundItems, observeGround } from '../../tasks/combat/loot';
import combat from '../../tasks/combat';
import { world } from '../world';

/** The Knife the map spawns south-east of Lumbridge castle. */
const KNIFE = { id: 946, x: 3224, z: 3202 };
const FIELD = { x: 3230, z: 3230 };
const HERB = 207;
const BONES = 526;
const ASHES = 592;

type Lying = { id: number; name: string; origin?: GroundItem['origin']; count?: number; x?: number; z?: number };
const lying = (...items: Lying[]) =>
    items
        .reduce(
            (w, i) => w.ground(i.name, i.x ?? FIELD.x, i.z ?? FIELD.z, i.count ?? 1, { id: i.id, origin: i.origin }),
            world().player({ at: { x: 3228, z: 3228 } }),
        )
        .build();
const refusal = (...items: Lying[]) =>
    takeRefusal(lying(...items), { id: items[0]!.id, x: items[0]!.x ?? FIELD.x, z: items[0]!.z ?? FIELD.z });
const herb = (origin?: GroundItem['origin']): Lying => ({ id: HERB, name: 'Herb', origin });
const knife = (origin?: GroundItem['origin'], count = 1): Lying => ({ ...KNIFE, name: 'Knife', origin, count });

/** Bones on the Knife's tile. */
const bones = (origin: GroundItem['origin']) => ({ ...KNIFE, id: BONES, name: 'Bones', origin });

describe('takeRefusal', () => {
    test("the bot's own drop is taken; what is, or may be, another's is not", () => {
        expect(refusal(herb('own'))).toBeNull();
        expect(refusal(herb('revealed'))).toContain("another player's drop");
        expect(refusal(herb('public'))).toContain("may be another player's");
        expect(refusal(herb('unseen'))).toContain("may be another player's");
    });

    test('an older client says nothing: let through, but not by the live driver', () => {
        const s = lying(herb());
        expect(takeRefusal(s, { id: HERB, ...FIELD })).toBeNull();
        expect(takeRefusal(s, { id: HERB, ...FIELD }, true)).toContain('restart it');
    });

    // the server takes the oldest of an id on the tile, not the one that was meant
    test("the bot's own item on another's of the same kind is left; one beside something else of his is not", () => {
        expect(refusal(herb('own'), herb('unseen'))).not.toBeNull();
        expect(refusal(herb('own'), { id: BONES, name: 'Bones', origin: 'revealed' })).toBeNull();
    });

    test('a map spawn is taken however it was sent, alone and in its own number', () => {
        expect(mapSpawn(0, KNIFE)).toBe(1);
        expect(mapSpawn(1, KNIFE)).toBeUndefined();
        for (const origin of ['public', 'unseen'] as const) expect(refusal(knife(origin))).toBeNull();
        expect(refusal(knife('unseen'), knife('unseen'))).toContain('more lies there');
        expect(refusal(knife('unseen', 2))).toContain('more lies there');
        expect(refusal(knife('revealed'))).not.toBeNull();
    });

    test('a spawn tile a player died on is left: his bones lie there for everyone', () => {
        expect(refusal(knife('public'), bones('public'))).toContain('died');
        // a monster the bot killed there leaves its own
        expect(refusal(knife('public'), bones('own'))).toBeNull();
    });

    test("ashes are anyone's while the fire was in view, untradeable items are never shown to others", () => {
        expect(refusal({ id: ASHES, name: 'Ashes', origin: 'public' })).toBeNull();
        expect(refusal({ id: ASHES, name: 'Ashes', origin: 'unseen' })).not.toBeNull();
        expect(refusal({ id: ASHES, name: 'Ashes', origin: 'revealed' })).not.toBeNull();
    });

    test('an item no longer there is no refusal', () => {
        expect(mayTake(lying(), KNIFE)).toBe(true);
    });
});

describe('combat loot', () => {
    const GOBLIN = 7;
    const params = combat.params.parse({ target: 'Goblin', loot: ['Herb'], area: { ...FIELD, radius: 8 } });
    /** A fight beside FIELD, then `item` shows there. */
    const shown = (origin?: GroundItem['origin']) => {
        const ctx = { params, memory: combat.memory!() };
        const fight = world()
            .player({ at: { x: FIELD.x - 1, z: FIELD.z } })
            .npc('Goblin', FIELD.x, FIELD.z, { index: GOBLIN })
            .fighting(GOBLIN)
            .tick(1);
        observeGround(ctx as never, fight.build());
        const now = fight.tick(2).ground('Herb', FIELD.x, FIELD.z, 1, { id: HERB, origin }).build();
        observeGround(ctx as never, now);
        return ownGroundItems(ctx as never, now).map(i => i.name);
    };

    test("a drop that shows beside the bot's fight is its own only when it was sent to it alone", () => {
        expect(shown('own')).toEqual(['Herb']);
        expect(shown('revealed')).toEqual([]);
        expect(shown('public')).toEqual([]);
        expect(shown('unseen')).toEqual([]);
    });

    describe("on a tile where another player's of the kind lay", () => {
        const ARROW = 882;
        let before = 0;
        type Drop = { origin: GroundItem['origin']; count?: number };
        /** The looks of a fight beside FIELD, each with what lies on its tile; what the bot holds for its own at the last. */
        const after = (looks: Drop[][], id = HERB, more = {}) => {
            const ctx = { params: { ...params, ...more }, memory: combat.memory!() };
            const name = id === HERB ? 'Herb' : 'Bronze arrow';
            let now = world().build();
            looks.forEach((drops, i) => {
                let w = world()
                    .player({ at: { x: FIELD.x - 1, z: FIELD.z } })
                    .npc('Goblin', FIELD.x, FIELD.z, { index: GOBLIN })
                    .fighting(GOBLIN)
                    .tick(i + 1);
                for (const l of drops) w = w.ground(name, FIELD.x, FIELD.z, l.count ?? 1, { id, origin: l.origin });
                now = w.build();
                // the last state is read before it is observed as well: a wait may ask on one newer than the last look
                if (i === looks.length - 1) before = ownGroundItems(ctx as never, now).length;
                observeGround(ctx as never, now);
            });
            expect(ownGroundItems(ctx as never, now).length).toBe(before);
            return before;
        };
        const his: Drop = { origin: 'revealed' };
        const own: Drop = { origin: 'own' };

        test('a single item sent to the bot alone is its own once his is gone, not while his lies there', () => {
            expect(after([[his], [], [own]])).toBe(1);
            expect(after([[{ origin: 'unseen' }], [], [own]])).toBe(1);
            expect(after([[his], [], [own, { origin: 'unseen' }]])).toBe(0);
            expect(after([[his], [], [his, his]])).toBe(0);
        });

        test("a second one of the bot's own beside the first keeps both", () => {
            expect(after([[], [own], [own, own]])).toBe(2);
        });

        test('a stack is not: after its zone was out of range it is known only by its size', () => {
            expect(after([[his], [], [{ origin: 'own', count: 15 }]])).toBe(0);
        });

        test('nor is a single arrow of the kind the bot fires', () => {
            expect(after([[his], [], [own]], ARROW, { skill: 'Ranged', ammo: 'Bronze arrow' })).toBe(0);
        });

        test('nor an item whose client does not say where it came from', () => {
            expect(after([[his], [], [{ origin: undefined }]])).toBe(0);
        });
    });
});
