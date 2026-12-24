// walkTo with a spellbook teleport (actions/teleport.ts TELEPORTS) in the plan, over the world index: a far
// destination beside Lumbridge's landing, so the cast saves ticks over the run there.
import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    FETCH_MIN_SAVING_TICKS,
    MAX_SILENT_CASTS,
    SPELL_CAST_TICKS,
    SPELL_MIN_SAVING_TICKS,
    type WalkOptions,
    type WalkResult,
    walkTo,
} from '../../actions/walk';
import { CAST_CLICKS } from '../../actions/teleport';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { configId } from '../../lib/packs';
import { bankDetourTicks } from '../../lib/walk-graph';
import { straightPaths } from '../paths';
import { bankReact, walking } from '../react';
import { world } from '../world';

// Port Sarim to the Lumbridge castle courtyard: about 100 run ticks on foot over the world index's graph.
const FAR = { x: 3027, z: 3218 };
const DEST = { x: 3223, z: 3218 };
const LANDING = { x: 3221, z: 3218 };

const base = world().player({ at: FAR }).skill('Magic', 45, 0);
const equipped = base.inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);

/** The game's answer to the Lumbridge cast: the bot lands (`refuse`: a message, nothing moves). */
const game = (refuse = false) =>
    walking((a: BotAction): Effect | undefined => {
        if (a.type !== 'clickComponent' || a.componentId !== 1167) return undefined;
        return refuse
            ? t => world(t).message('You do not have enough Law Runes to cast this spell.').build()
            : t =>
                  world(t)
                      .player({ at: LANDING })
                      .skill('Magic', 45, 410)
                      .inv('Air rune', 0)
                      .inv('Earth rune', 0)
                      .inv('Law rune', 0)
                      .build();
    });

async function walk(first: BotWorldState, react: ReturnType<typeof game>, opts?: WalkOptions) {
    const driver = new TimelineDriver([first], { react });
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: straightPaths() };
    const run = await interpret(walkTo(ctx, DEST.x, DEST.z, 0, { spells: true, ...opts }), { driver });
    if (run.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(run)}`);
    const casts = driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'clickComponent' ? [c.action.reason] : [],
    );
    const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
    const leftOut = driver.commands.flatMap(c => (c.type === 'log' ? (c.data?.teleportLeftOut ?? []) : []));
    return { result: run.value as WalkResult, casts, logs, leftOut, ticks: driver.state().tick - first.tick, driver };
}

/** The casts of a walk that does not opt in itself (or does: `own`), the pack holding `laws` Law runes. */
async function leaveCasts(
    laws: number,
    keep: Record<string, number>,
    { banked, own, fight = false }: { banked?: number; own?: true; fight?: boolean } = {},
) {
    const first = equipped.inv('Law rune', laws);
    const start = fight ? first.player({ inCombat: true, lastDamageTick: first.build().tick }) : first;
    const driver = new TimelineDriver([start.build()], { react: game() });
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: straightPaths(),
        walkSpells: { keep },
        ...(banked !== undefined && { bank: (name: string) => (name === 'Law rune' ? banked : 0) }),
    };
    const run = await interpret(walkTo(ctx, DEST.x, DEST.z, 0, own && { spells: own }), { driver });
    expect(run.kind === 'returned' && (run.value as WalkResult).ok).toBe(true);
    return driver.commands.filter(c => c.type === 'send' && c.action.type === 'clickComponent').length;
}

/** A pack that casts Lumbridge, with Water runes besides. */
const runePack = (law: number, air: number, water: number) =>
    base.inv('Earth rune', 1).inv('Law rune', law).inv('Air rune', air).inv('Water rune', water);

describe('walkTo by spell teleport', () => {
    test('with the runes and the level it casts, then walks on from the landing', async () => {
        const w = await walk(equipped.build(), game());
        expect(w.result.ok).toBe(true);
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
        const p = w.driver.state().player!;
        expect({ x: p.worldX, z: p.worldZ }).toEqual(DEST);
    });

    test('the cast is cheaper than running: the walk takes under the cast and the short run', async () => {
        const w = await walk(equipped.build(), game());
        expect(w.ticks).toBeLessThan(SPELL_CAST_TICKS + 20);
    });

    test('without law runes it walks, and says once which teleport it left out', async () => {
        const w = await walk(base.inv('Air rune', 3).inv('Earth rune', 1).build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
        expect(w.leftOut).toEqual(['lumbridge']);
    });

    test('nothing is said left out when the cast is made, when it would save little, or spells are off', async () => {
        expect((await walk(equipped.build(), game())).leftOut).toEqual([]);
        const near = base.player({ at: { x: DEST.x - SPELL_MIN_SAVING_TICKS, z: DEST.z } });
        expect((await walk(near.build(), game())).leftOut).toEqual([]);
        expect((await walk(base.build(), game(), { spells: false })).leftOut).toEqual([]);
    });

    test('a worn staff stands in for its rune', async () => {
        const w = await walk(
            base.inv('Air rune', 3).inv('Law rune', 1).equipment({ name: 'Staff of earth', id: 1385 }).build(),
            game(),
        );
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
    });

    test('below the spell level it walks', async () => {
        const w = await walk(equipped.skill('Magic', 30, 0).build(), game());
        expect(w.casts).toEqual([]);
    });

    test('by default (spells not opted in) it walks on foot while holding the runes', async () => {
        const w = await walk(equipped.build(), game(), { spells: undefined });
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
        expect(w.driver.state().inventory.find(i => i.name === 'Law rune')?.count).toBe(1);
    });

    test("a plan's spells (ctx.walkSpells) casts for a walk that does not opt in", async () => {
        const driver = new TimelineDriver([equipped.build()], { react: game() });
        const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: straightPaths(), walkSpells: { keep: {} } };
        await interpret(walkTo(ctx, DEST.x, DEST.z, 0, { spells: false }), { driver });
        const casts = driver.commands.filter(c => c.type === 'send' && c.action.type === 'clickComponent');
        expect(casts).toHaveLength(1);
    });

    test('opted out (spells: false) it walks', async () => {
        const w = await walk(equipped.build(), game(), { spells: false });
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    // teleport.rs2 deletes (or, for the barrel, refuses on) these: a cast would lose them.
    test.each([
        'Plague sample',
        'Karamjan rum',
        'Monkey',
        'Ana in a barrel',
        'Glowing fungus',
        'Frozen key',
        "Seers' key",
        '3/5ths full bucket',
        'Empty jug',
        'Red disk',
    ])('holding %s it walks', async item => {
        const w = await walk(equipped.inv(item, 1, { id: 60_000 }).build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    test('a leg that saves under SPELL_MIN_SAVING_TICKS on foot is not cast', async () => {
        const near = equipped.player({ at: { x: DEST.x - SPELL_MIN_SAVING_TICKS, z: DEST.z } });
        const w = await walk(near.build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    test('a click the server drops is made again until the runes go', async () => {
        const answer = game();
        let dropped = 0;
        const w = await walk(equipped.build(), (a, ...rest) =>
            a.type === 'clickComponent' && dropped++ === 0 ? undefined : answer(a, ...rest),
        );
        expect(w.casts).toEqual(['cast Lumbridge Teleport', 'cast Lumbridge Teleport']);
        expect(w.logs).toContain('walk: cast Lumbridge Teleport');
    });

    test('a cast the game refuses is given up on and the walk goes on foot', async () => {
        const w = await walk(equipped.build(), game(true));
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
        expect(w.result.ok).toBe(true);
        expect(w.logs.some(l => /Lumbridge Teleport no-runes/.test(l))).toBe(true);
    });

    test('in the Wilderness above level 20 it is not planned', async () => {
        const w = await walk(equipped.player({ at: { x: 3200, z: 3700 } }).build(), game());
        expect(w.casts).toEqual([]);
    });

    describe('a cast that must leave runes in the pack', () => {
        // Lumbridge takes an Earth, 3 Air and a Law
        const leaves = { 'Water rune': 1, 'Air rune': 3, 'Law rune': 1 };
        const castsOf = async (law: number, air: number, water: number) =>
            (await walk(runePack(law, air, water).build(), game(), { spells: { leaves } })).casts;

        test('is judged by the runes it takes: one Water rune stays, as the cast takes none', async () => {
            expect(await castsOf(2, 6, 1)).toEqual(['cast Lumbridge Teleport']);
        });

        test('is not made when it would leave too few', async () => {
            expect(await castsOf(1, 6, 1)).toEqual([]);
            expect(await castsOf(2, 5, 1)).toEqual([]);
        });

        test("is made out of a fight too: the word is the plan's own", async () => {
            const first = runePack(2, 6, 1);
            const fighting = first.player({ inCombat: true, lastDamageTick: first.build().tick }).build();
            expect((await walk(fighting, game(), { spells: { leaves } })).casts).toHaveLength(1);
        });
    });

    describe("on the route's leave (ctx.walkSpells)", () => {
        test('it casts while what a later leg needs stays, and not one rune further', async () => {
            expect(await leaveCasts(6, { 'Law rune': 5 })).toBe(1);
            expect(await leaveCasts(5, { 'Law rune': 5 })).toBe(0);
        });
        test('banked runes count to what must stay; with no bank record only the pack does', async () => {
            expect(await leaveCasts(1, { 'Law rune': 5 }, { banked: 5 })).toBe(1);
            expect(await leaveCasts(1, { 'Law rune': 5 }, { banked: 4 })).toBe(0);
            expect(await leaveCasts(1, { 'Law rune': 5 })).toBe(0);
        });
        test("a walk's own cast takes the kept runes, and without runes walks", async () => {
            expect(await leaveCasts(1, { 'Law rune': 5 }, { own: true })).toBe(1);
            expect(await leaveCasts(0, {}, { own: true })).toBe(0);
        });
        test("a bot in a fight starts no cast on it; the walk's own still does", async () => {
            expect(await leaveCasts(1, {}, { fight: true })).toBe(0);
            expect(await leaveCasts(1, {}, { fight: true, own: true })).toBe(1);
        });
    });
});

const fights: Effect = s => world(s).player({ inCombat: true, lastDamageTick: s.tick }).build();
/** Both, where the first has an answer. */
const then =
    (a: Effect | undefined, b: Effect): Effect =>
    s =>
        b(a ? a(s) : s);
const isCast = (a: BotAction) => a.type === 'clickComponent' && a.componentId === 1167;

describe("the runes of a walk's one cast, from a bank by the way", () => {
    // Falador's east bank, some 130 run ticks from the Lumbridge castle courtyard.
    const BANK = { x: 3013, z: 3355 };
    const STOCK = { 'Law rune': 20, 'Air rune': 60, 'Earth rune': 20 };
    /** What a walk to DEST clicks but the ground, and what the pack holds after it. */
    async function trip({
        from = { x: BANK.x + 8, z: BANK.z + 6 },
        banked = STOCK,
        real = banked,
        first = base,
        keep = {},
        spells = { keep } as { keep: Record<string, number> } | null,
        own,
        react = (_a, _s, usual) => usual,
        ticksLeft,
    }: {
        from?: { x: number; z: number };
        /** The bank on record, and what it holds. */
        banked?: Record<string, number>;
        real?: Record<string, number>;
        first?: ReturnType<typeof world>;
        keep?: Record<string, number>;
        spells?: { keep: Record<string, number> } | null;
        own?: WalkOptions['spells'];
        /** What the world answers in place of `usual`, the bank's and the cast's answer. */
        react?: (a: BotAction, s: BotWorldState, usual: Effect | undefined) => Effect | undefined;
        /** Ticks the step has left at its start. */
        ticksLeft?: number;
    }) {
        const cast = game();
        const at = new Map<string, number>();
        const bank = bankReact(Object.entries(real).map(([name, count]) => ({ name, count })));
        const start = first
            .player({ at: from })
            .loc('Bank booth', BANK.x, BANK.z - 1, { options: ['Use'] })
            .build();
        const driver = new TimelineDriver([start], {
            react: walking((a, s) => {
                at.set(a.reason, s.tick);
                return react(a, s, bank(a, s) ?? cast(a, s));
            }),
        });
        const ctx = {
            ...OP_ALONE,
            state: () => driver.state(),
            pathfinder: straightPaths(),
            bank: (name: string) => banked[name] ?? 0,
            ...(ticksLeft !== undefined && {
                stepTicksLeft: () => start.tick + ticksLeft - driver.state().tick,
            }),
            ...(spells && { walkSpells: spells }),
        };
        const run = await interpret(walkTo(ctx, DEST.x, DEST.z, 0, own === undefined ? {} : { spells: own }), {
            driver,
        });
        expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
        const sent = driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type !== 'walkTo' ? [c.action.reason] : [],
        );
        const pack = driver.state().inventory;
        const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
        return { sent, pack: pack.map(i => i.name), counts: pack.map(i => [i.name, i.count]), logs, at };
    }
    const FETCHED = [
        'Use Bank booth',
        'withdraw Earth rune',
        ...Array(3).fill('withdraw Air rune'), // one a click
        'withdraw Law rune',
        'close bank',
        'cast Lumbridge Teleport',
    ];

    test('it goes by the bank, takes what the one cast spends and casts there: nothing is carried on', async () => {
        const { sent, pack } = await trip({});
        expect(sent).toEqual(FETCHED);
        expect(pack).toEqual([]);
    });

    test('it takes only what the pack is short of', async () => {
        const { sent } = await trip({ first: base.inv('Air rune', 100).inv('Law rune', 1) });
        expect(sent).toEqual(['Use Bank booth', 'withdraw Earth rune', 'close bank', 'cast Lumbridge Teleport']);
    });

    test('it needs a slot for each rune the pack has none of', async () => {
        const full = (free: number, w = base) => w.inv('Logs', 28 - free - w.build().inventory.length);
        expect((await trip({ first: full(3) })).sent).toEqual(FETCHED);
        expect((await trip({ first: full(2) })).sent).toEqual([]);
        const some = base.inv('Air rune', 1);
        expect((await trip({ first: full(2, some) })).sent).toContain('cast Lumbridge Teleport');
        expect((await trip({ first: full(1, some) })).sent).toEqual([]);
    }, 20_000);

    test('runes the bank is short of, or that a later leg casts, stay: it walks', async () => {
        expect((await trip({ banked: { ...STOCK, 'Law rune': 0 } })).sent).toEqual([]);
        expect((await trip({ keep: { 'Law rune': 20 } })).sent).toEqual([]);
        expect((await trip({ keep: { 'Law rune': 19 } })).sent).toEqual(FETCHED);
    }, 20_000);

    test("only on the route's leave: a plan's own casts, and one that refuses, go without", async () => {
        expect((await trip({ own: true })).sent).toEqual([]);
        expect((await trip({ spells: null })).sent).toEqual([]);
    });

    test('a way by the bank that saves under FETCH_MIN_SAVING_TICKS is not gone', async () => {
        // from Port Sarim the bank is 73 run ticks the other way: 83 with the cast, against 127 on foot
        expect(127 - 83).toBeLessThan(FETCH_MIN_SAVING_TICKS);
        expect((await trip({ from: FAR })).sent).toEqual([]);
    });

    test('the bank holds none of what the record says: on foot from there', async () => {
        const { sent } = await trip({ real: { Logs: 5 } });
        expect(sent).toEqual(['Use Bank booth', 'close bank']);
    });

    const LOOKED = ['Use Bank booth', 'close bank'];
    const PUT_BACK = ['Use Bank booth', 'deposit Earth rune', 'deposit Air rune', 'deposit Law rune', 'close bank'];

    test('nothing is taken from an open bank that is short of one rune of the cast', async () => {
        const { sent, pack } = await trip({ real: { ...STOCK, 'Law rune': 0 } });
        expect(sent).toEqual(LOOKED);
        expect(pack).toEqual([]);
    });

    test('nor where it holds fewer than the record says and the rest is for a later leg', async () => {
        const { sent, pack } = await trip({ keep: { 'Law rune': 19 }, real: { ...STOCK, 'Law rune': 19 } });
        expect(sent).toEqual(LOOKED);
        expect(pack).toEqual([]);
    });

    test('nor in a fight that began on the way to the bank or as it opened', async () => {
        const { sent, pack } = await trip({
            react: (a, _s, usual) => (/Bank booth/.test(a.reason) ? then(usual, fights) : usual),
        });
        expect(sent).toEqual(LOOKED);
        expect(pack).toEqual([]);
    });

    test('a refused cast puts back what it took, and nothing that was there before', async () => {
        const refused = say("Coward! You can't teleport from a duel.");
        const { sent, counts } = await trip({
            first: base.inv('Air rune', 1),
            react: (a, _s, usual) => (isCast(a) ? refused : usual),
        });
        expect(sent.slice(sent.indexOf('cast Lumbridge Teleport') + 1)).toEqual(
            // two of the three Air runes: one was the bot's own
            PUT_BACK.flatMap(r => (r === 'deposit Air rune' ? [r, r] : [r])),
        );
        expect(counts).toEqual([['Air rune', 1]]);
    });

    test('a fight that begins once they are taken: no cast, and they go back', async () => {
        const { sent, pack } = await trip({
            react: (a, s, usual) => (a.reason === 'close bank' && s.inventory.length ? then(usual, fights) : usual),
        });
        expect(sent.filter(r => r.startsWith('cast'))).toEqual([]);
        expect(sent.slice(-PUT_BACK.length)).toEqual(PUT_BACK);
        expect(pack).toEqual([]);
    });

    test('a transfer that comes short puts back the runes that did come', async () => {
        const { sent, pack } = await trip({
            react: (a, _s, usual) => (a.reason === 'withdraw Law rune' ? undefined : usual),
        });
        expect(sent.filter(r => r.startsWith('cast'))).toEqual([]);
        expect(sent).toContain('deposit Earth rune');
        expect(pack).toEqual([]);
    }, 20_000);

    test('runes a bank does not take back are named in the log', async () => {
        const { pack, logs } = await trip({
            react: (a, _s, usual) =>
                isCast(a) ? say("You can't teleport from a duel.") : a.type === 'bankDeposit' ? undefined : usual,
        });
        expect(new Set(pack)).toEqual(new Set(['Air rune', 'Earth rune', 'Law rune']));
        expect(logs.filter(l => /left in the pack/.test(l))).toHaveLength(1);
    }, 20_000);

    test('a bank where a fight stopped it is left out of the later walks of the run, for a while', async () => {
        const bank = bankReact(Object.entries(STOCK).map(([name, count]) => ({ name, count })));
        const start = base
            .player({ at: { x: BANK.x + 8, z: BANK.z + 6 } })
            .loc('Bank booth', BANK.x, BANK.z - 1, { options: ['Use'] })
            .build();
        let state = start;
        const ctx = {
            ...OP_ALONE,
            state: () => state,
            pathfinder: straightPaths(),
            bank: (name: string) => STOCK[name as keyof typeof STOCK] ?? 0,
            walkSpells: { keep: {} },
        };
        /** Whether a walk begun `after` ticks from the first goes to the bank; `fight`: one stops it there. */
        const goes = async (after: number, fight = false) => {
            let there = false;
            const driver = new TimelineDriver([{ ...start, tick: start.tick + after }], {
                react: walking((a, s) => {
                    // the run may go to another town's bank
                    if (/Bank booth/.test(a.reason)) there ||= Math.abs(s.player!.worldX - BANK.x) < 10;
                    const usual = bank(a, s) ?? game()(a, s);
                    return fight && /Bank booth/.test(a.reason) ? then(usual, fights) : usual;
                }),
            });
            ctx.state = () => driver.state();
            await interpret(walkTo(ctx, DEST.x, DEST.z, 0, {}), { driver });
            state = driver.state();
            return there;
        };
        expect(await goes(0, true)).toBe(true);
        expect(await goes(200)).toBe(false);
        expect(await goes(600)).toBe(true);
    }, 30_000);

    test('the stop takes no longer than it is priced at: all of one cast in one transfer', async () => {
        const { at } = await trip({});
        const from = at.get('Use Bank booth')!;
        expect(at.get('withdraw Law rune')).toBe(at.get('withdraw Earth rune')!);
        expect(at.get('cast Lumbridge Teleport')! - from).toBeLessThanOrEqual(bankDetourTicks(5));
    });
});

/** The server answers a cast with a message only. */
const say =
    (text: string): Effect =>
    s =>
        world(s).message(text).build();
/** The cast works: a Law rune gone, the bot at the landing. */
const lawGone: Effect = s => world(s).player({ at: LANDING }).inv('Law rune', 9).build();

const SCROLL_ID = configId('obj', 'ardougnescroll')!;
/** The Ardougne cast works. */
const landsArdougne: Effect = s =>
    world(s)
        .player({ at: { x: 2661, z: 3301 } })
        .inv('Law rune', 8)
        .build();

/** A Law rune goes and the bot stays. */
const lost: Effect = s => world(s).inv('Law rune', 9).build();

describe('a teleport that fails, over the walks of one run', () => {
    type Answer = Effect | undefined;
    /**
     * One walk per answer from FAR, all on one ctx: `answers` is what every cast of that walk gets (undefined: nothing).
     * `between` changes the world before walk n. Returns the casts of each walk.
     */
    async function walks(
        answers: Answer[],
        between?: (w: ReturnType<typeof world>, n: number) => ReturnType<typeof world>,
        dest = DEST,
    ) {
        let state = equipped.inv('Law rune', 10).build();
        const ctx = { ...OP_ALONE, state: () => state, pathfinder: straightPaths() };
        const casts: number[] = [];
        for (const [n, answer] of answers.entries()) {
            const start = world(state)
                .player({ at: FAR })
                .inv('Law rune', 10)
                .tick(state.tick + 100);
            const driver = new TimelineDriver([(between?.(start, n) ?? start).build()], {
                react: walking(a => (a.type === 'clickComponent' ? answer : undefined)),
            });
            ctx.state = () => driver.state();
            const run = await interpret(walkTo(ctx, dest.x, dest.z, 0, { spells: true }), { driver });
            expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
            casts.push(driver.commands.filter(c => c.type === 'send' && c.action.type === 'clickComponent').length);
            state = driver.state();
        }
        return casts;
    }

    test('nothing, without a word: passed up for that walk, and for the run after three walks in a row', async () => {
        expect(MAX_SILENT_CASTS).toBe(3);
        expect(await walks([undefined, undefined, undefined, undefined])).toEqual([
            CAST_CLICKS,
            CAST_CLICKS,
            CAST_CLICKS,
            0,
        ]);
    });

    test('a cast that works in between starts the count again', async () => {
        const n = CAST_CLICKS;
        expect(await walks([undefined, undefined, lawGone, undefined, lawGone])).toEqual([n, n, 1, n, 1]);
    }, 20_000);

    test('the Wilderness: that walk only', async () => {
        expect(await walks([say('A mysterious force blocks your teleport spell!'), lawGone])).toEqual([1, 1]);
    });

    test('no runes: until the runes are others', async () => {
        const none = say('You do not have enough Law Runes to cast this spell.');
        expect(await walks([none, lawGone, lawGone], (w, n) => (n === 2 ? w.inv('Law rune', 11) : w))).toEqual([
            1, 0, 1,
        ]);
    });

    test('a refusal of the place (a random event, the duel arena): until the bot is elsewhere', async () => {
        const here = say("Coward! You can't teleport from a duel.");
        const away = { x: FAR.x, z: FAR.z + 64 };
        const casts = await walks([here, lawGone, lawGone], (w, n) => (n === 2 ? w.player({ at: away }) : w));
        expect(casts).toEqual([1, 0, 1]);
    });

    test('the runes gone and the bot not: the run', async () => {
        expect(await walks([lost, lawGone])).toEqual([1, 0]);
    });

    test('a Magic level too low: the run, until the level is another', async () => {
        const low = say('Your Magic level is not high enough for this spell.');
        expect(await walks([low, lawGone, lawGone], (w, n) => (n === 2 ? w.skill('Magic', 46, 0) : w))).toEqual([
            1, 0, 1,
        ]);
    });

    test('a quest scroll not read yet: the run, until the scroll is', async () => {
        const unread = say("You haven't learnt how to cast this spell yet.");
        const casts = await walks(
            [unread, landsArdougne, landsArdougne],
            (w, n) => {
                const ready = w.skill('Magic', 51, 0).inv('Air rune', 0).inv('Water rune', 2).quests({ elena: 'done' });
                return n === 2
                    ? ready.inv('A magic scroll', 0, { id: SCROLL_ID })
                    : ready.inv('A magic scroll', 1, { id: SCROLL_ID });
            },
            { x: 2663, z: 3303 },
        );
        expect(casts).toEqual([1, 0, 1]);
    });
});
