import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { mayTake, takeRefusal, type WatchedItem } from '../../lib/ground-owner';
import { ALONE_TICKS, dropWatch, LATE_TICKS, OPENS_AFTER_TICKS, PROOF_TICKS } from '../../lib/hidden-drops';
import { observeGround, wantedGroundItems } from '../../tasks/combat/loot';
import combat from '../../tasks/combat';
import pickup from '../../tasks/pickup';
import { simulate } from '../simulate';
import { world, type World } from '../world';

const ME = { x: 3228, z: 3228 };
const TILE = { x: 3230, z: 3230 };
const FAR = { x: 3228, z: 3260 };
const BONES = 526;
const IRON_ARROW = 884;
const COINS = 995;
const ASHES = 592;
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
/** The slack of the watch: held for this long after the opening. */
const SLACK = 2;
const DIED = 120;
const OPENS = DIED + OPENS_AFTER_TICKS;
/** The first tick on which all that counts has been watched, from tick 0 on. */
const WATCHED = OPENS_AFTER_TICKS + 3;
/** The ticks `from` to `to` on which the item on TILE is refused; the scene plays from tick 0. */
function refusedTicks(scene: (tick: number) => World, from = WATCHED, to = OPENS + 20): number[] {
    const watch = dropWatch();
    const out: number[] = [];
    for (let t = 0; t <= to; t++) if (takeRefusal(watch(scene(t).tick(t).build()), at) && t >= from) out.push(t);
    return out;
}
const WINDOW = Array.from({ length: LATE_TICKS + 3 }, (_, i) => OPENS - LATE_TICKS + i);

/** Bob's cow dies on TILE; the bot's own dies there 80 ticks later. */
const twoKills = (t: number) => {
    let w = bob(here());
    if (t < DIED) w = cow(w);
    if (t >= DIED + 80) w = bones(w);
    return w;
};

/** The bot's own kill: it fights the cow, and the bones come to it. */
const ownKill = (t: number) => (t < DIED ? cow(bob(here())).fighting(7) : bones(bob(here())));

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

/** The bot ends a cow alone, Bob passes 40 ticks later, and the bot's own bones lie there after 80. */
const finished = (t: number) => {
    let w = t < DIED ? cow(here()).fighting(7) : here();
    if (t === DIED + 40) w = bob(w);
    return t >= DIED + 80 ? bones(w) : w;
};

/** Nobody in view: Bob kills out of sight. */
const unseen = (t: number) => put(twoKills(t), { nearbyPlayers: [] });

/** One cow after another, and a pause between two. */
const cows = (t: number) => (t % 20 < 15 ? cow(here(), ME).fighting(7) : here());

const impGone = (t: number) => bones(t < DIED ? cows(t).npc('Imp', TILE.x, TILE.z, { index: 9 }) : cows(t), 'own', ME);

const quiet = () => bones(bob(here()));

const fromAbove = (t: number) => (t < 5 ? bob(world().player({ at: { ...ME, level: 1 } }), TILE) : quiet());

const watched = (states: BotWorldState[]) => states.map(dropWatch());

const BESIDE = { x: 3226, z: 3204 };
const knifeSpawn = (w: World, origin: 'public' | 'unseen' = 'public') =>
    w.ground('Knife', KNIFE.x, KNIFE.z, 1, { id: KNIFE.id, origin });
/** The ticks from `from` on that the Knife is refused on. */
const knifeRefused = (scene: (t: number) => World, from = 0, to = DIED + 240) => {
    const watch = dropWatch();
    return Array.from({ length: to + 1 }, (_, t) => watch(scene(t).tick(t).build())).flatMap((s, t) =>
        t >= from && takeRefusal(s, KNIFE) ? [t] : [],
    );
};

/** Something dies on the Knife's tile. */
const dies = (t: number, w = here(BESIDE)) => (t < DIED ? cow(w, KNIFE) : w);

describe('a drop that may open under the take', () => {
    test("the bot's bones on the tile of another's kill are left from 6 ticks before its drop opens to 2 after", () => {
        expect(refusedTicks(twoKills)).toEqual(WINDOW);
    });

    test('alone the state comes back as it is, kill after kill, but for the ticks a drop may open on a tile', () => {
        for (const [scene, held] of [
            [ownKill, WINDOW],
            [cows, []],
        ] as const) {
            const watch = dropWatch();
            const marked: number[] = [];
            for (let t = 0; t <= 300; t++) {
                const s = put(scene(t), { nearbyPlayers: [] }).tick(t).build();
                if (watch(s) !== s) marked.push(t);
            }
            expect(marked).toEqual([...held]);
        }
    });

    test("the bot's own kill marks its tile too: whose it was is not certain", () => {
        expect(refusedTicks(ownKill)).toEqual(WINDOW);
    });

    test("another's cow dies on the tick the bot's own arrow lands there", () => {
        for (const company of [true, false]) {
            const scene = (t: number) => {
                let w = twoKills(t);
                if (t >= DIED) w = w.ground('Iron arrow', TILE.x, TILE.z, 1, { id: IRON_ARROW, origin: 'own' });
                return company ? w : put(w, { nearbyPlayers: [] });
            };
            expect(refusedTicks(scene)).toEqual(expect.arrayContaining(WINDOW));
        }
    });

    test('a monster gone that the bot did not fight is a sign of a player out of view', () => {
        expect(refusedTicks(unseen)).toEqual(expect.arrayContaining(WINDOW));
    });

    test('one such sign is forgotten, though the bot goes on killing', () => {
        const s = play(impGone, 400);
        expect(s.groundItems.some(g => (g as WatchedItem).hidden)).toBe(false);
    });

    test("the bot finishes another's cow with nobody in view: his drop counts, whether or not somebody comes by", () => {
        // the drop goes to whoever did the most damage, and he may be gone
        expect(refusedTicks(finished)).toEqual(WINDOW);
        expect(refusedTicks(t => put(finished(t), { nearbyPlayers: [] }))).toEqual(WINDOW);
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
        // in company a tile that far off is not watched, and that is all there is against it
        expect(takeRefusal(s, { id: BONES, ...edge })).toContain('(unwatched)');
    });

    test('ticks no state came for are not watched, and a second state of one tick adds to the first', () => {
        expect(mayTake(play(quiet, OPENS - 5), at)).toBe(true);
        const watch = dropWatch();
        let s!: BotWorldState;
        for (let t = 0; t <= OPENS - 5; t++) if (t !== DIED) s = watch(quiet().tick(t).build());
        expect(mayTake(s, at)).toBe(false);

        const twice = dropWatch();
        play(quiet, DIED - 1, 0, twice);
        twice(bob(bones(here()), TILE).tick(DIED).build());
        twice(quiet().tick(DIED).build());
        expect(mayTake(play(quiet, OPENS - 1, DIED + 1, twice), at)).toBe(false);
    });

    test('arrows are left while anybody was about when they would have been shot, whatever he faces', () => {
        const archer = (t: number) =>
            bones(t >= DIED && t <= DIED + 2 ? bob(here(), { x: 3228, z: 3236 }) : here()).ground(
                'Iron arrow',
                TILE.x,
                TILE.z,
                3,
                { id: IRON_ARROW, origin: 'own' },
            );
        const s = play(archer, OPENS + 3);
        expect(mayTake(s, { id: IRON_ARROW, ...TILE })).toBe(false);
        expect(mayTake(s, at)).toBe(true);
    });

    test('where Bob stood on another floor he dropped nothing on this one', () => {
        const watch = dropWatch();
        const s = play(fromAbove, 4 + OPENS_AFTER_TICKS, 0, watch);
        expect(takeRefusal(s, at)).toContain('(unwatched)');
        expect(mayTake(play(fromAbove, 5 + OPENS_AFTER_TICKS + 3, 5 + OPENS_AFTER_TICKS, watch), at)).toBe(true);
    });

    describe('a map spawn, which goes before every drop while it lies there', () => {
        test('is left while the drop of a death on its tile may open, alone too: it may be taken under the click', () => {
            expect(knifeRefused(t => knifeSpawn(dies(t)))).toEqual(WINDOW);
            expect(knifeRefused(t => knifeSpawn(dies(t, bob(here(BESIDE)))))).toEqual(WINDOW);
        });

        test('is taken where a player stood, and on a tile not watched', () => {
            expect(knifeRefused(t => knifeSpawn(bob(here(BESIDE), t === DIED ? KNIFE : BOB)))).toEqual([]);
            expect(knifeRefused(t => knifeSpawn(bob(here(t < 20 ? FAR : BESIDE))), 20)).toEqual([]);
        });

        test('that lay there as the bot came back may be the drop itself, for as long as one lies there', () => {
            const back = (t: number) => (t > DIED + 5 && t < DIED + 60 ? here(FAR) : knifeSpawn(dies(t), 'unseen'));
            const held = knifeRefused(back);
            expect([held[0], held.at(-1)]).toEqual([WINDOW[0], DIED + 202]);
            expect(held).toHaveLength(held.at(-1)! - held[0]! + 1);
        });
    });

    test('what cannot be traded never opens, and is taken', () => {
        // Ghostspeak amulet
        const amulet = (t: number) =>
            bob(here(), t === DIED ? TILE : BOB).ground('Amulet', TILE.x, TILE.z, 1, { id: 552, origin: 'own' });
        expect(mayTake(play(amulet, OPENS - 1), { id: 552, ...TILE })).toBe(true);
    });
});

/** The ticks the bones on TILE are refused on, of the states `scene` gives (null: none came). */
const bonesRefused = (scene: (t: number) => World | null, to: number, watch = dropWatch()) => {
    const out: number[] = [];
    for (let t = 0; t <= to; t++) {
        const w = scene(t);
        if (w && takeRefusal(watch(w.tick(t).build()), at)) out.push(t);
    }
    return out;
};

describe('nobody ever in view, and a drop of his all the same', () => {
    test('made before the process started: its first ticks count as company, until all that matters was watched', () => {
        // his bones at 100, the start at 160, the bot's own at 198; his open at 199 and a click may be read at 200
        const START = 160;
        const held = bonesRefused(t => (t < START ? null : t < 198 ? here() : bones(here())), 300);
        expect(held).toEqual(Array.from({ length: START + OPENS_AFTER_TICKS + SLACK + 1 - 198 }, (_, i) => 198 + i));
        // as after a login with another clock, and after ticks nothing was heard for
        const watch = dropWatch();
        bonesRefused(() => here(), 400, watch);
        expect(bonesRefused(t => (t < 60 ? here() : bones(here())), 140, watch)[0]).toBe(60);
        const gap = bonesRefused(t => (t > 200 && t < 230 ? null : t < 260 ? here() : bones(here())), 400);
        // what counts for the first of them was watched, before the gap
        expect([gap[0], gap.at(-1)]).toEqual([201 + OPENS_AFTER_TICKS - LATE_TICKS, 230 + OPENS_AFTER_TICKS + SLACK]);
    });

    test('a death seen late may have been on any tick no state came for, on a map spawn too', () => {
        const LAST = 219;
        // no state from 220 to 223: his cow is gone at 224
        const late = (w: World, tile: { x: number; z: number }) => (t: number) =>
            t > LAST && t < LAST + 5 ? null : t <= LAST ? cow(w, tile) : w;
        const opens = [LAST + 1 + OPENS_AFTER_TICKS, LAST + 5 + OPENS_AFTER_TICKS] as const;
        const his = late(here(), TILE);
        const held = bonesRefused(t => (t < 300 ? his(t) : bones(his(t)!)), 360);
        expect([held[0], held.at(-1)]).toEqual([opens[0] - LATE_TICKS, opens[1] + 2]);
        const byKnife = late(here({ x: 3226, z: 3204 }), KNIFE);
        const watch = dropWatch();
        const spawn: number[] = [];
        for (let t = 0; t <= 360; t++) {
            const w = byKnife(t);
            if (w && takeRefusal(watch(knifeSpawn(w).tick(t).build()), KNIFE)) spawn.push(t);
        }
        expect([spawn[0], spawn.at(-1)]).toEqual([opens[0] - LATE_TICKS, opens[1] + 2]);
    });
});

describe('a tile not watched when the drop would have been made', () => {
    // past the first ticks of the process, which count as company
    const ARRIVED = 130;
    const arrival =
        (company = true) =>
        (t: number) => {
            if (t < ARRIVED) return here(FAR);
            return bones(company ? bob(here()) : here());
        };

    test("in company the bot's bones wait until the tile has been watched for long enough", () => {
        const refused = refusedTicks(arrival(), 0);
        expect(refused[0]).toBe(ARRIVED);
        expect(refused).toHaveLength(OPENS_AFTER_TICKS + 2);
    });

    test('a player seen for one tick is company; his open drop is too', () => {
        const passed = (t: number) => arrival(t === ARRIVED + 3)(t);
        expect(refusedTicks(passed, 0, ARRIVED + 60)).toHaveLength(58);
        const litter = (t: number) => {
            const w = arrival(false)(t);
            return t < ARRIVED ? w : bones(w, 'revealed', { x: 3225, z: 3226 });
        };
        expect(refusedTicks(litter, 0, ARRIVED + 60)).toHaveLength(61);
    });

    test('what lies there off any spawn is a sign of somebody, unless it is ashes or the bot had it on the ground', () => {
        const lying = (id: number, name: string, before: boolean) => (t: number) => {
            const w = arrival(false)(t).ground(name, 3225, 3226, 1, { id, origin: t < ARRIVED ? 'own' : 'unseen' });
            return before || t >= ARRIVED ? w : arrival(false)(t);
        };
        expect(refusedTicks(lying(COINS, 'Coins', false), 0, ARRIVED + 60)).toHaveLength(61);
        expect(refusedTicks(lying(COINS, 'Coins', true), 0, ARRIVED + 60)).toEqual([]);
        expect(refusedTicks(lying(ASHES, 'Ashes', false), 0, ARRIVED + 60)).toEqual([]);
    });

    test('nobody there: taken at once', () => {
        expect(refusedTicks(arrival(false), 0)).toEqual([]);
    });

    test('a restart, and a login with another clock, know nothing of before', () => {
        expect(mayTake(play(quiet, 500, 500), at)).toBe(false);
        const watch = dropWatch();
        expect(mayTake(play(quiet, 400, 200, watch), at)).toBe(true);
        expect(mayTake(watch(quiet().tick(20).build()), at)).toBe(false);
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

describe('Bob stands on the drop for good', () => {
    test('the fight goes on without it', async () => {
        const timeline = watched(
            here()
                .skill('Attack', 1, 0)
                .combatStyle(0)
                .series(260, (w, t) => {
                    // a cow every 20 ticks; the first leaves the bones Bob stands on
                    const index = 10 + Math.floor(t / 20);
                    let s = bob(w, TILE).skill('Attack', 1, 25 * Math.floor((t + 6) / 20));
                    if (t % 20 < 14) s = s.npc('Cow', 3229, 3229, { index, options: ['Attack'] });
                    s = s.fighting(t % 20 >= 2 && t % 20 < 14 ? index : false);
                    return t >= 14 ? bones(s) : s;
                }),
        );
        const r = await simulate(combat, {
            params: { target: 'Cow', loot: ['Bones'], area: { ...TILE, radius: 8 } },
            timeline,
            stops: [{ kind: 'xp', skill: 'Attack', amount: 275 }],
        });
        expect(r.result.status).toBe('done');
        expect(r.sends.filter(x => x === 'Attack Cow').length).toBeGreaterThanOrEqual(10);
        expect(r.sends.filter(x => /take/i.test(x))).toEqual([]);
    });

    test('a pickup ends after its wait, and says why', async () => {
        const r = await simulate(pickup, {
            params: { area: { ...TILE, radius: 4 }, items: [{ item: 'Bones', count: 1 }], maxWaitTicks: 200 },
            timeline: watched(here().series(300, w => bones(bob(w, TILE)))),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain("another player's drop may open on its tile now");
        expect(r.sends).toEqual([]);
    });
});

test('the mark names its reason', () => {
    const w = bones(here()).build();
    const s = { ...w, groundItems: w.groundItems.map((g): WatchedItem => ({ ...g, hidden: 'made' })) };
    expect(takeRefusal(s, at)).toContain('may open on its tile now (made)');
});

const BUCKET = { id: 1925, x: 3020, z: 3291 };
const farm = (where = { x: 3022, z: 3288 }) => here(where);
const bucket = (w: World, origin: 'revealed' | 'unseen' | 'public' = 'unseen') =>
    w.ground('Bucket', BUCKET.x, BUCKET.z, 1, { id: BUCKET.id, origin });
const boneOn = (w: World) => bones(w, 'public', BUCKET);
/** The ticks it may be taken on. */
const taken = (scene: (t: number) => World, to: number, skip: number[] = []): number[] => {
    const watch = dropWatch();
    const out: number[] = [];
    for (let t = 0; t <= to; t++) {
        if (skip.includes(t)) continue;
        const s = watch(scene(t).tick(t).build());
        if (s.groundItems.some(g => g.id === BUCKET.id) && mayTake(s, BUCKET)) out.push(t);
    }
    return out;
};
const first = (scene: (t: number) => World, to: number, skip?: number[]) => taken(scene, to, skip)[0];
/** It is taken, and back at tick 150; `grave`: on a dead player's bones, for 200 ticks. */
const back = (t: number) => (t < 150 ? farm() : bucket(farm(), 'public'));
const grave = (t: number) => (t < 150 ? farm() : t < 350 ? boneOn(bucket(farm(), 'public')) : bucket(farm(), 'public'));
/** The ticks from the proof to END it may not be taken on. */
const END = 2 * PROOF_TICKS;
const refused = (scene: (t: number) => World) => {
    const ok = taken(scene, END);
    return Array.from({ length: END - PROOF_TICKS + 1 }, (_, i) => PROOF_TICKS + i).filter(t => !ok.includes(t));
};

/** What a pickup sends with the Bucket lying there for so many ticks. */
const sends = async (looks: number) =>
    (
        await simulate(pickup, {
            params: {
                area: { x: 3023, z: 3290, radius: 6 },
                items: [{ item: 'Bucket', count: 1, tiles: [BUCKET] }],
                maxWaitTicks: 750,
            },
            timeline: watched(farm().series(looks, w => bucket(w))),
        })
    ).sends;

describe('a Bucket on its spawn', () => {
    test('that lay there when the bot came is taken once no drop lies as long', () => {
        expect(PROOF_TICKS).toBeGreaterThan(300);
        expect(taken(() => bucket(farm()), PROOF_TICKS + 1)).toEqual([PROOF_TICKS, PROOF_TICKS + 1]);
    });

    test('a break in the watch begins it anew: a missed tick, too far off, another one there, a moment without it', () => {
        const breaks: ((t: number) => World)[] = [
            t => bucket(farm(t === 200 ? { x: 3040, z: 3291 } : undefined)),
            t => (t === 200 ? bucket(bucket(farm())) : bucket(farm())),
            t => (t === 200 ? farm() : bucket(farm())),
            // another came up in its place in that very tick
            t => bucket(farm(), t < 200 ? 'unseen' : 'public'),
            t => (t === 200 ? boneOn(bucket(farm())) : bucket(farm())),
        ];
        expect(first(() => bucket(farm()), END, [200])).toBe(201 + PROOF_TICKS);
        for (const b of breaks) expect(first(b, END)).toBeGreaterThanOrEqual(200 + PROOF_TICKS);
    });

    test('that comes up on the empty tile with nobody about is the respawn', () => {
        expect(first(back, END)).toBe(150);
        // not before a drop hidden there since before the bot came is ruled out
        expect(first(t => (t < 20 ? farm() : bucket(farm(), 'public')), END)).toBe(OPENS_AFTER_TICKS + SLACK + 1);
    });

    test('is not, with anyone in view in the ticks a death takes, or bones on it: that one is watched', () => {
        const near = { x: 3030, z: 3291 };
        const seen = (t: number) => {
            const w = t >= 150 - ALONE_TICKS + 1 && t < 150 ? bob(farm(), near) : farm();
            return t < 150 ? w : bucket(w, 'public');
        };
        expect(first(seen, END)).toBe(150 + PROOF_TICKS);
        expect(first(grave, 350 + PROOF_TICKS)).toBeGreaterThanOrEqual(349 + PROOF_TICKS);
    });

    test('is left while a player is near it, or was on its tile less than a hidden drop ago', () => {
        const T = PROOF_TICKS + 50;
        const visits = (where: { x: number; z: number }) => (t: number) =>
            bucket(t === T ? bob(farm(), where) : farm());
        expect(refused(visits({ x: 3024, z: 3291 }))).toEqual([T]);
        expect(refused(visits(BUCKET))).toHaveLength(OPENS_AFTER_TICKS + SLACK + 1);
        expect(refused(visits({ x: 3032, z: 3291 }))).toEqual([]);
    });

    test("another player's is never taken, and other spawns go by their looks as before", () => {
        expect(taken(() => bucket(farm(), 'revealed'), END)).toEqual([]);
        // with no watch at all nothing is proven
        expect(mayTake(bucket(farm()).build(), BUCKET)).toBe(false);
        const knife = here(KNIFE).ground('Knife', KNIFE.x, KNIFE.z, 1, { id: KNIFE.id, origin: 'unseen' });
        expect(mayTake(knife.build(), KNIFE)).toBe(true);
    });

    test('the pickup stands by until then', async () => {
        expect(await sends(PROOF_TICKS - 5)).toEqual([]);
        expect((await sends(PROOF_TICKS + 10))[0]).toMatch(/take Bucket/);
    });
});
