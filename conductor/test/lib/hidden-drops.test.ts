import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { mayTake, takeRefusal, type WatchedItem } from '../../lib/ground-owner';
import { dropWatch, LATE_TICKS, OPENS_AFTER_TICKS } from '../../lib/hidden-drops';
import { observeGround, wantedGroundItems } from '../../tasks/combat/loot';
import combat from '../../tasks/combat';
import { world, type World } from '../world';

const ME = { x: 3228, z: 3228 };
const TILE = { x: 3230, z: 3230 };
const FAR = { x: 3228, z: 3260 };
const BONES = 526;
/** The Knife the map spawns south-east of Lumbridge castle. */
const KNIFE = { id: 946, x: 3224, z: 3202 };
const BOB = { x: 3231, z: 3231 };

const put = (w: World, patch: Partial<BotWorldState>) => world({ ...w.build(), ...patch });
const here = (at = ME) => world().player({ at });
const bob = (w: World, at = BOB) => w.otherPlayer('Bob', 2, at);
const cow = (w: World, at = TILE) => w.npc('Cow', at.x, at.z, { index: 7 });
const bones = (w: World, origin: 'own' | 'revealed' | 'unseen' | 'public' = 'own', at = TILE) =>
    w.ground('Bones', at.x, at.z, 1, { id: BONES, origin });

/** Feeds a watch the states of `scene` for ticks `from` to `to`; the last one as the watch gives it. */
function play(scene: (tick: number) => World, to: number, from = 0, watch = dropWatch()): BotWorldState {
    let s!: BotWorldState;
    for (let t = from; t <= to; t++) s = watch(scene(t).tick(t).build());
    return s;
}
const at = { id: BONES, ...TILE };
/** The ticks up to `to` on which the item on TILE is refused. */
function refusedTicks(scene: (tick: number) => World, to = 130): number[] {
    const watch = dropWatch();
    const out: number[] = [];
    for (let t = 0; t <= to; t++) if (takeRefusal(watch(scene(t).tick(t).build()), at)) out.push(t);
    return out;
}
const DIED = 10;
const OPENS = DIED + OPENS_AFTER_TICKS;
const WINDOW = Array.from({ length: LATE_TICKS + 3 }, (_, i) => OPENS - LATE_TICKS + i);

/** Bob's cow dies on TILE; the bot's own dies there 80 ticks later. */
const twoKills = (t: number) => {
    let w = bob(here());
    if (t < DIED) w = cow(w);
    if (t >= DIED + 80) w = bones(w);
    return w;
};

const ownKill = (t: number) => (t < DIED ? cow(bob(here())) : bones(bob(here())));

const beside = (t: number) => {
    const w = bones(bob(here()));
    return t < DIED ? cow(w, { x: TILE.x + 1, z: TILE.z }) : w;
};

const stood = (t: number) => bones(bob(here(), t === DIED ? TILE : BOB));

const big = (t: number) => {
    const w = bones(bob(here()));
    if (t >= DIED) return w;
    const s = cow(w).build();
    return put(w, { nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, x: n.x + 1, z: n.z + 1, size: 3 })) });
};

describe('a drop that may open under the take', () => {
    test("the bot's bones on the tile of another's kill are left from 6 ticks before its drop opens to 2 after", () => {
        expect(refusedTicks(twoKills)).toEqual(WINDOW);
    });

    test('alone nothing is marked, and the state comes back as it is', () => {
        const watch = dropWatch();
        for (let t = 0; t <= 130; t++) {
            const s = put(twoKills(t), { nearbyPlayers: [] }).tick(t).build();
            expect(watch(s)).toBe(s);
        }
    });

    test("the bot's own kill leaves none, though Bob stands by", () => {
        expect(refusedTicks(ownKill)).toEqual([]);
    });

    test('a kill beside the tile leaves it alone; where Bob stood he may have dropped something', () => {
        expect(refusedTicks(beside)).toEqual([]);
        expect(refusedTicks(stood)).toEqual(WINDOW);
    });

    test('a big monster drops on its south-west tile, not where it is drawn', () => {
        expect(refusedTicks(big)).toEqual(WINDOW);
    });

    test('a monster that leaves the list by its distance did not die', () => {
        const edge = { x: ME.x + 15, z: ME.z };
        const s = play(t => bones(t < DIED ? cow(bob(here()), edge) : bob(here()), 'own', edge), OPENS - 1);
        // out of what is watched, but no bones of others lie about
        expect(mayTake(s, { id: BONES, ...edge })).toBe(true);
    });

    test('a death between two looks, or in a second state of one tick, counts', () => {
        const watch = dropWatch();
        const feed = (t: number, w: World) => watch(w.tick(t).build());
        for (let t = 0; t < DIED - 2; t++) feed(t, cow(bob(here())));
        for (let t = DIED + 1; t < 50; t++) feed(t, bob(here()));
        for (let t = 50; t <= OPENS - 6; t++) feed(t, bones(bob(here())));
        expect(mayTake(feed(OPENS - 5, bones(bob(here()))), at)).toBe(false);

        const twice = dropWatch();
        twice(cow(bob(here())).tick(DIED).build());
        twice(bob(here()).tick(DIED).build());
        const later = play(() => bones(bob(here())), OPENS - 1, DIED + 1, twice);
        expect(mayTake(later, at)).toBe(false);
    });

    test('arrows fall under the monster another player shoots at, and only those are left', () => {
        const shot = (t: number) => {
            const w = put(cow(here()), {
                nearbyPlayers: bob(here())
                    .build()
                    .nearbyPlayers.map(o => ({
                        ...o,
                        combatTargetType: t === DIED ? ('npc' as const) : ('none' as const),
                        combatTargetIndex: 7,
                    })),
            });
            return bones(w).ground('Iron arrow', TILE.x, TILE.z, 3, { id: 884, origin: 'own' });
        };
        const s = play(shot, OPENS + 3);
        expect(mayTake(s, { id: 884, ...TILE })).toBe(false);
        expect(mayTake(s, at)).toBe(true);
    });

    test('a map spawn is the oldest on its tile, and what cannot be traded never opens: both are taken', () => {
        const spawn = (t: number) => {
            const w = bob(here({ x: 3226, z: 3204 }), t === DIED ? KNIFE : BOB);
            return w.ground('Knife', KNIFE.x, KNIFE.z, 1, { id: KNIFE.id, origin: 'public' });
        };
        expect(mayTake(play(spawn, OPENS - 1), KNIFE)).toBe(true);
        // Ghostspeak amulet
        const amulet = (t: number) =>
            bob(here(), t === DIED ? TILE : BOB).ground('Amulet', TILE.x, TILE.z, 1, { id: 552, origin: 'own' });
        expect(mayTake(play(amulet, OPENS - 1), { id: 552, ...TILE })).toBe(true);
    });
});

describe('a tile not watched when the drop would have been made', () => {
    const ARRIVED = 20;
    const LITTER = { x: 3225, z: 3226 };
    /** The bot arrives; `litter` lies there, and its own bones on TILE. */
    const arrival =
        (litter?: 'revealed' | 'unseen', company = true) =>
        (t: number) => {
            let w = here(t < ARRIVED ? FAR : ME);
            if (t < ARRIVED) return w;
            if (company) w = bob(w);
            if (litter) w = bones(w, litter, LITTER);
            return bones(w);
        };
    const until = ARRIVED + OPENS_AFTER_TICKS + 2;

    test("the bot's bones wait while others' lie about, until the tile has been watched long enough", () => {
        const refused = refusedTicks(arrival('unseen'), until + 20);
        expect(refused[0]).toBe(ARRIVED);
        expect(refused.at(-1)).toBe(until - 1);
        expect(refusedTicks(arrival('revealed', false), until)).not.toEqual([]);
    });

    test('nobody there, or nobody who leaves bones lying: taken at once', () => {
        expect(refusedTicks(arrival())).toEqual([]);
        // the bot's own leavings read as unseen when it comes back
        expect(refusedTicks(arrival('unseen', false))).toEqual([]);
    });

    test('a restart, and a login with another clock, know nothing of before', () => {
        const scene = arrival('unseen');
        expect(mayTake(play(scene, 500, 500), at)).toBe(false);
        const watch = dropWatch();
        expect(mayTake(play(scene, 400, 200, watch), at)).toBe(true);
        expect(mayTake(watch(scene(ARRIVED).tick(ARRIVED).build()), at)).toBe(false);
    });
});

test('the combat loot leaves a marked drop and comes back for it', () => {
    const params = combat.params.parse({ target: 'Cow', loot: ['Bones'], area: { ...TILE, radius: 8 } });
    const ctx = { params, memory: combat.memory!(), state: () => now };
    let now!: BotWorldState;
    const watch = dropWatch();
    const wanted: number[] = [];
    for (let t = 0; t <= OPENS + 5; t++) {
        const mine = DIED + 80;
        let w = bob(here());
        if (t < DIED) w = cow(w);
        if (t > DIED + 40 && t < mine) w = cow(w).fighting(7);
        if (t >= mine) w = bones(w);
        now = watch(w.tick(t).build());
        observeGround(ctx as never, now);
        if (wantedGroundItems(ctx as never, now).length > 0) wanted.push(t);
    }
    expect(wanted[0]).toBe(DIED + 80);
    expect(wanted.filter(t => WINDOW.includes(t))).toEqual([]);
    expect(wanted.slice(-3)).toEqual([OPENS + 3, OPENS + 4, OPENS + 5]);
});

test('the mark names its reason', () => {
    const w = bones(here()).build();
    const s = { ...w, groundItems: w.groundItems.map((g): WatchedItem => ({ ...g, hidden: 'made' })) };
    expect(takeRefusal(s, at)).toContain('may open on its tile now (made)');
});
