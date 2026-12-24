import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bankInView, CLOSE_BANK_WAIT_TICKS, OPEN_BANK_WAIT_TICKS } from '../../actions/bank';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../../actions/modal';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { TICK_MS } from '../../lib/util';
import bank from '../../tasks/bank';
import { fakePaths, withoutInterim } from '../paths';
import { bankReact, orConsume, walking } from '../react';
import { simulate, logged } from '../simulate';
import { type World, world } from '../world';
import {
    AREA,
    BOOTH,
    OPEN,
    CLOSE,
    BANK_CONTENTS,
    react,
    standing,
    carrying,
    hurtOnLanding,
    sentAs,
    refusal,
} from '../bank-visit';

/** The close withBank sends after an open that timed out, in case it lands late. */
const CLOSE_UNCONFIRMED = 'close bank (open not confirmed)';
/** A bank that opens but whose items never move. */
const opensOnly: TimelineOptions['react'] = (action, state) =>
    action.type === 'interactLoc' || action.type === 'closeModal' ? react(action, state) : undefined;

/** A bank that opens and moves items but ignores every close. */
const staysOpen: TimelineOptions['react'] = (action, state) =>
    action.type === 'closeModal' ? undefined : react(action, state);
/** At 30 of 99 Hitpoints with a Shark. */
const fed = (s: BotWorldState) =>
    world(s)
        .player({ hp: 30, maxHp: 99 })
        .inv('Shark', 1, { id: 385, options: [{ text: 'Eat', opIndex: 1 }] })
        .build();
/** The Ardougne bank's booth, with a route to it only from the south of the house north of it. */
const inSight = (s: BotWorldState) =>
    world(s)
        .loc('Bank booth', 2656, 3286, {
            options: ['Use', 'Use-quickly'],
            reachable: (s.player?.worldZ ?? 0) < 3290,
        })
        .build();
/** A run from (3185, z), by Varrock West's stand at z 3436, with its booth in sight and no route to it. */
const besideShut = (z: number) =>
    simulate(bank, {
        params: { deposit: [{ item: 'Logs' }] },
        timeline: world()
            .player({ at: { x: 3185, z } })
            .inv('Logs', 1)
            .loc('Bank booth', 3186, 3436, { options: ['Use-quickly'], reachable: false })
            .series(1),
        react: walking(react),
    });

describe('bank: the trip', () => {
    test('the Shantay chest under guards: Open, the dialog guard clears its message box, done, nothing open', async () => {
        const chest = world()
            .player({ at: { x: AREA.x, z: AREA.z } })
            .loc('Shantay chest', BOOTH.x, BOOTH.z, { options: ['Open'] })
            .inv('Logs', 2);
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: chest.series(1),
            react: (action, state) => {
                if (action.type === 'interactLoc') return s => world(s).dialog().build();
                if (action.type === 'clickDialogOption') return s => world(s).dialog(false).bank(BANK_CONTENTS).build();
                return react(action, state);
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.sends[0]).toBe('Open Shantay chest');
        expect(r.sends).not.toContain('continue the chest message');
        expect(r.sends.at(-1)).toBe(CLOSE);
        expect(r.events.some(e => JSON.stringify(e).includes('guard interrupt:dialog'))).toBe(true);
        expect(r.driver.state().dialog.isOpen).toBe(false);
        expect(r.driver.state().bank.isOpen).toBe(false);
        expect(r.result.inventoryDelta).toEqual({ Logs: -2 });
    });

    describe('the Shantay chest as recorded live', () => {
        const recorded = JSON.parse(
            readFileSync(join(import.meta.dir, '../fixtures/shantay-chest.json'), 'utf8'),
        ) as Record<'approach' | 'message' | 'open' | 'deposited' | 'closed', BotWorldState>;
        const approach = recorded.approach;
        /** A later recorded state, on the simulation's tick. */
        const to = (part: 'message' | 'open' | 'deposited' | 'closed') => (s: BotWorldState) => ({
            ...approach,
            ...recorded[part],
            tick: s.tick,
        });

        test('it is a bank in view from 5 tiles, and not one with no route to it', () => {
            expect(bankInView(approach)).toBe(true);
            const cut = approach.nearbyLocs.map(l => (l.name === 'Shantay chest' ? { ...l, reachable: false } : l));
            expect(bankInView({ ...approach, nearbyLocs: cut })).toBe(false);
        });

        test('the bank task deposits at it: Open, its message box, the bank, closed', async () => {
            const r = await simulate(bank, {
                params: { depositAllExcept: [] },
                timeline: [approach],
                react: action => {
                    if (action.type === 'interactLoc') return to('message');
                    if (action.type === 'clickDialogOption') return to('open');
                    if (action.type === 'bankDeposit') return to('deposited');
                    if (action.type === 'closeModal') return to('closed');
                    return undefined;
                },
            });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual(['Open Shantay chest', 'continue dialog', 'deposit Coins', CLOSE]);
            expect(r.result.inventoryDelta).toEqual({ Coins: -100 });
        });
    });

    test('opens the bank, deposits, withdraws, closes, and is done', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }], withdraw: [{ item: 'Bones', count: 3 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: all 2 bank operations made');
        // Everything goes in one send: three Withdraw-1s make the 3, and the close is behind them.
        expect(r.sends).toEqual([OPEN, 'deposit Logs', ...Array(3).fill('withdraw Bones'), CLOSE]);
        expect(r.steps).toEqual(['operate', 'finish']);
        expect(r.result.inventoryDelta).toEqual({ Logs: -2, Bones: 3 });
        expect(logged(r)).toEqual(['deposit Logs: Deposited Logs x2', 'withdraw Bones x3: Withdrew Bones x3']);
    });

    test('a count deposits only that many', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs', count: 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
        expect(r.result.inventoryDelta).toEqual({ Logs: -1 });
    });

    test('depositAllExcept deposits every other item, one item name at a time, and keeps the tools', async () => {
        const r = await simulate(bank, {
            params: { depositAllExcept: ['bronze axe'] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', 'deposit Shrimps', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Logs: -2, Shrimps: -1 });
    });

    test('deposits run before depositAllExcept, which runs before withdrawals', async () => {
        const r = await simulate(bank, {
            params: {
                withdraw: [{ item: 'Copper ore', count: 1 }],
                depositAllExcept: ['Bronze axe', 'Shrimps'],
                deposit: [{ item: 'Shrimps' }],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.sends).toEqual([OPEN, 'deposit Shrimps', 'deposit Logs', 'withdraw Copper ore', CLOSE]);
    });

    test('a bank left open before the run is closed at its start, then opened for the trip', async () => {
        const open = carrying.bank(BANK_CONTENTS);
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: open.series(1),
            react,
        });
        // The engine's run-start close reads "close bank" too.
        expect(r.sends).toEqual([CLOSE, OPEN, 'deposit Logs', CLOSE]);
        expect(r.result.stepRuns).toEqual({ 'close-leftover': 1, operate: 1, finish: 1 });
        expect(r.result.status).toBe('done');
    });

    test('far from the area it walks there first, then does the trip', async () => {
        const away = carrying.player({ at: { x: AREA.x, z: AREA.z + 40 } });
        const openedFrom: number[] = [];
        const driver: TimelineDriver = new TimelineDriver(away.series(1), {
            react: walking(react),
            respond: a => {
                if (a.reason === OPEN) openedFrom.push(driver.state().player?.worldZ ?? NaN);
                return undefined;
            },
        });
        const r = await simulate(bank, { params: { area: AREA, deposit: [{ item: 'Logs' }] }, driver });
        expect(withoutInterim(r.sends)[0]).toBe(`walk to (${AREA.x}, ${AREA.z})`);
        // The walk tolerance is radius - 1, capped at 3: running 2 tiles a tick, the walk is done 2 short.
        expect(openedFrom[0]).toBe(AREA.z + 2);
        expect(r.steps).toEqual(['walk-to-bank', 'operate', 'finish']);
        expect(r.result.status).toBe('done');
    });

    test('a failed walk to an explicit area reports the walk failure without the no-area prefix', async () => {
        const away = carrying.player({ at: { x: AREA.x, z: AREA.z + 40 } });
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }] },
            timeline: away.series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.result.reason).toStartWith("walk-to-bank: can't walk to area");
        expect(r.result.reason).not.toContain('no reachable bank');
    });

    test('three failed walks in a row fail the run', async () => {
        const away = carrying.player({ at: { x: AREA.x, z: AREA.z + 40 } });
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }] },
            timeline: away.series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            `walk-to-bank: can't walk to area (No path to (${AREA.x}, ${AREA.z}) from (${AREA.x}, ${AREA.z + 40}): blocked)`,
        );
        expect(r.sends).toEqual([]);
    });
});

const lands = (a: BotAction) =>
    a.type === 'clickComponent' && a.componentId === 1167
        ? (t: BotWorldState) =>
              world(t)
                  .player({ at: { x: 3221, z: 3218 } })
                  .inv('Law rune', 0)
                  .build()
        : undefined;

describe('bank: spells', () => {
    // Port Sarim to the area at Lumbridge: the cast saves over the run (test/actions/walk-spells.test.ts).
    const lumbridge = { x: 3223, z: 3218, radius: 6 };
    const away = world()
        .player({ at: { x: 3027, z: 3218 } })
        .skill('Magic', 45, 0)
        .inv('Air rune', 3)
        .inv('Earth rune', 1)
        .inv('Law rune', 1);

    const trip = (spells?: boolean) =>
        simulate(bank, {
            params: { area: lumbridge, deposit: [{ item: 'Air rune' }], ...(spells === undefined ? {} : { spells }) },
            timeline: away.series(1),
            react: walking(orConsume((a, s) => lands(a) ?? react(a, s))),
        });

    test('with `spells` the walk to the bank casts the teleport it holds the runes for', async () => {
        const r = await trip(true);
        expect(r.sends).toContain('cast Lumbridge Teleport');
    });

    test('by default the walk stays on foot while holding the runes', async () => {
        const r = await trip();
        expect(r.sends).not.toContain('cast Lumbridge Teleport');
    });
});

describe('bank: no area walks to the nearest bank', () => {
    const lumbridge = world()
        .player({ at: { x: 3222, z: 3222 } })
        .inv('Logs', 2);

    test('from Lumbridge without coins it walks to Varrock West (never Draynor), then does the trip', async () => {
        // No booth appears on arrival here, so the trip itself ends in no-bank-found; only the walk is asserted.
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.series(1),
            react: walking(react),
        });
        expect(withoutInterim(r.sends)[0]).toBe('walk to (3185, 3436)');
        expect(logged(r)[0]).toBe('no area given: walking to the nearest bank, Varrock West (3185,3436)');
        expect(r.steps[0]).toBe('walk-to-bank');
    });

    test('from Lumbridge with the toll in coins it picks Al Kharid, through the gate', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.inv('Coins', 10).series(1),
            react: walking(react),
        });
        expect(logged(r)[0]).toBe('no area given: walking to the nearest bank, Al Kharid (3269,3167)');
    });

    test("from the knights' house with its doors shut: the Ardougne booth in sight is walked to, then opened", async () => {
        // The public client's state at (2650,3301) after a coins prep: three clicks, "I can't reach that!" each time.
        const go = walking(react);
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: [
                inSight(
                    world()
                        .player({ at: { x: 2650, z: 3301 } })
                        .inv('Logs', 1)
                        .build(),
                ),
            ],
            react: (action, state) => {
                const then = go(action, state);
                return action.type === 'walkTo' && then ? s => inSight(then(s)) : then;
            },
        });
        expect(r.result.status).toBe('done');
        expect(logged(r)[0]).toBe('no area given: walking to the nearest bank, Ardougne South (2655,3283)');
        expect(r.steps[0]).toBe('walk-to-bank');
        expect(r.sends.filter(a => /booth/.test(a))).toHaveLength(1);
    });

    test('beside the nearest bank but shut out of it, the walk goes on to the stand tile', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: world()
                .player({ at: { x: 2655, z: 3286 } })
                .inv('Logs', 1)
                .loc('Bank booth', 2656, 3286, { options: ['Use-quickly'], reachable: false })
                .series(1),
            react: walking(react),
        });
        expect(withoutInterim(r.sends)[0]).toBe('walk to (2655, 3283)');
    });

    test('outside the wall on the tile next to the stand it still walks; on the stand it clicks', async () => {
        expect((await besideShut(3435)).steps[0]).toBe('walk-to-bank');
        expect((await besideShut(3436)).steps[0]).toBe('operate');
    });

    test('with no area, a walk that fails ends no-bank', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.result.code).toBe('no-bank');
        expect(r.result.reason).toContain('no reachable bank');
    });

    test('a Shantay chest in view is used without walking', async () => {
        const chest = lumbridge.loc('Shantay chest', 3225, 3222, { options: ['Open'] });
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: chest.series(1),
            react: (action, state) =>
                action.type === 'interactLoc' ? s => world(s).bank(BANK_CONTENTS).build() : react(action, state),
        });
        expect(r.result.status).toBe('done');
        expect(r.steps[0]).toBe('operate');
    });

    test('a bank already in view is used without walking', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.loc('Bank booth', 3225, 3222, { options: ['Bank'] }).series(1),
            react,
        });
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
        expect(r.steps).toEqual(['operate', 'finish']);
    });

    test('an unreachable nearest bank fails with a clear reason', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith("walk-to-bank: no reachable bank: can't walk to area");
    });

    test('a failed walk to the picked bank re-picks with the account as it is then: the toll coins gone', async () => {
        // Al Kharid is picked with the 10 coins the toll takes; the coins are gone by the time the walk fails, so the
        // next attempt picks Varrock West. The failures still count across picks: the run ends at the limit.
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.inv('Coins', 10).series(12, (w, i) => (i < 1 ? w : w.inv('Coins', 0))),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(logged(r).filter(m => m.startsWith('no area given'))).toEqual([
            'no area given: walking to the nearest bank, Al Kharid (3269,3167)',
            'no area given: walking to the nearest bank, Varrock West (3185,3436)',
            'no area given: walking to the nearest bank, Varrock West (3185,3436)',
        ]);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith("walk-to-bank: no reachable bank: can't walk to area");
        expect(r.result.reason).toContain('(3185, 3436)');
    });

    test('with no area where no walk reaches a bank it is refused: the Barbarian Outpost course, left by its pipe', async () => {
        const course = lumbridge.player({ at: { x: 2552, z: 3562 } });
        expect((await refusal({ deposit: [{ item: 'Logs' }] }, course)).reason).toBe(
            'preflight: no bank a walk reaches from here (lib/banks.ts): pass an explicit `area` for the bank to walk to',
        );
    });

    test("started inside the essence mine with no wizard on record, it plans a bank by any wizard's way out", async () => {
        const mine = lumbridge.player({ at: { x: 2910, z: 4830 } }).quests({ runemysteries: 'done' });
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: mine.series(1),
            react: walking(react),
        });
        expect(r.result.reason).not.toContain('preflight');
        expect(logged(r)[0]).toStartWith('no area given: walking to the nearest bank');
    });

    test.each([
        ["underground (the Wizards' Tower basement)", { x: 3104, z: 9576 }, 'Falador East'],
        ['underground (the Waterfall dungeon)', { x: 2575, z: 9860 }, ''],
        ['upstairs (the castle first floor)', { x: 3210, z: 3214, level: 1 }, ''],
    ])('started %s with no area, it walks out to the nearest bank', async (_, at, bankName) => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: lumbridge.player({ at }).series(1),
            react: walking(react),
        });
        expect(r.result.reason).not.toContain('preflight');
        expect(logged(r)[0]).toStartWith(`no area given: walking to the nearest bank, ${bankName}`);
    });

    test('a climb that fails is the failure reported, even when no bank can be re-picked after it', async () => {
        // The walk fails at the basement, then the bot stands where the index knows no way to a bank: the walk
        // step must keep its chosen target and end the run, not hand over to `operate`.
        const basement = lumbridge.player({ at: { x: 3104, z: 9576 } });
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: basement.series(30, (w, i) => (i < 2 ? w : w.player({ at: { x: 3000, z: 9000 } }))),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith("walk-to-bank: no reachable bank: can't walk to area");
        expect(r.steps).not.toContain('operate');
    });

    test('on another floor than the bank it walks even within the radius in x and z', async () => {
        const r = await simulate(bank, {
            params: { area: { ...AREA, level: 0 }, deposit: [{ item: 'Logs' }] },
            timeline: carrying.player({ at: { x: AREA.x, z: AREA.z, level: 1 } }).series(1),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
        });
        expect(r.steps[0]).toBe('walk-to-bank');
    });

    test('off the surface where no exit is known it stays refused', async () => {
        const nowhere = lumbridge.player({ at: { x: 3000, z: 9000 } });
        expect((await refusal({ deposit: [{ item: 'Logs' }] }, nowhere)).reason).toContain('pass an explicit `area`');
    });
});

describe('bank: failures', () => {
    test('no bank in view fails after three opens in a row, well inside the stuck window', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: world()
                .player({ at: { x: 3186, z: 3436 } })
                .inv('Logs', 1)
                .series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'operate: cannot open bank (no-bank-found): No banker NPC or bank booth found nearby',
        );
        expect(logged(r)).toHaveLength(3);
        expect(r.sends).toEqual([]);
    });

    test('three opens that time out fail the run before the watchdog', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('operate: cannot open bank (timeout): Timeout waiting for bank interface to open');
        // Each timed-out open waits a while for a late open, then sends a close anyway.
        expect(r.sends.filter((s, i) => s !== r.sends[i - 1])).toEqual([
            OPEN,
            CLOSE_UNCONFIRMED,
            OPEN,
            CLOSE_UNCONFIRMED,
            OPEN,
            CLOSE_UNCONFIRMED,
        ]);
        const ticks = r.driver.state().tick;
        expect(ticks).toBe(3 * (OPEN_BANK_WAIT_TICKS + CLEANUP_CLOSE_WAIT_TICKS));
        expect(ticks * TICK_MS).toBeLessThan(bank.stuckAfterMs ?? 0);
    });

    test('an open that fails twice and then goes through does not fail the run', async () => {
        let opens = 0;
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react,
            respond: a =>
                a.reason === OPEN && ++opens <= 2 ? { success: false, message: 'not connected' } : undefined,
        });
        expect(r.result.status).toBe('done');
        expect(logged(r)).toEqual([
            'open bank failed (send-failed): not connected',
            'open bank failed (send-failed): not connected',
            'deposit Logs: Deposited Logs x2',
        ]);
    });

    test('a deposit that does not land fails the run, with the bank closed', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react: opensOnly,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'operate: deposit Logs failed (timeout): Timeout waiting for Logs to be deposited',
        );
        // Nothing moved, so the bank is opened again and it is sent once more.
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE, OPEN, 'deposit Logs', CLOSE]);
    });

    test('a depositAllExcept item that does not land fails the run naming it', async () => {
        const r = await simulate(bank, {
            params: { depositAllExcept: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: opensOnly,
        });
        expect(r.result.reason).toBe(
            'operate: deposit Logs failed (timeout): Timeout waiting for Logs to be deposited',
        );
        const round = ['deposit Logs', 'deposit Shrimps', CLOSE];
        expect(r.sends).toEqual([OPEN, ...round, OPEN, ...round]);
    });

    test('asking for more than the bank holds fails before withdrawing, with the bank closed', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 9 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('operate: bank holds 5 Bones, need 9');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('upTo withdraws what the bank holds when it holds fewer than count, and is done', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 9, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Bones: 5 });
        expect(sentAs(r, 'withdraw Bones')).toMatchObject([{ amount: 5 }]);
    });

    test('fillTo takes only the shortfall of a total shared by several entries, in order', async () => {
        const r = await simulate(bank, {
            params: {
                withdraw: [
                    { item: 'Bones', count: 9, upTo: true, fillTo: { items: ['Bones', 'Copper ore'], count: 3 } },
                    { item: 'Copper ore', count: 9, upTo: true, fillTo: { items: ['Bones', 'Copper ore'], count: 3 } },
                ],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Bones')).toMatchObject(Array.from({ length: 3 }, () => ({ amount: 1 })));
        expect(sentAs(r, 'withdraw Copper ore')).toEqual([]);
        expect(logged(r)).toContain('withdraw Copper ore x9 (up to): skipped, the shared total of 3 is held');
    });

    test('fillTo without upTo is refused', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 9, fillTo: { items: ['Bones'], count: 3 } }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('preflight: `fillTo` needs `upTo` on the same entry');
    });

    test('leave keeps back that many of what the open bank lists', async () => {
        const banked = BANK_CONTENTS.find(i => i.name === 'Bones')!.count;
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 99, upTo: true, leave: banked - 1 }] },
            timeline: carrying.series(1),
            react,
        });
        expect(sentAs(r, 'withdraw Bones')).toMatchObject([{ amount: 1 }]);
        expect(r.result.status).toBe('done');
    });

    test.each([
        [{ withdraw: [{ item: 'Bones', count: 9, leave: 3 }] }, '`leave` needs `upTo` on the same entry'],
        [{ withdraw: [{ item: 'Bones', count: 1 }], deposit: [{ item: 'Logs' }], toEat: true }, '`toEat` is for'],
    ])('%j is refused', async (params, why) => {
        const r = await simulate(bank, { params, timeline: carrying.series(1), react });
        expect(r.result.reason).toStartWith(`preflight: ${why}`);
    });

    test('upTo with none in the bank skips the entry and is done', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Cowhide', count: 4, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, CLOSE]);
        expect(logged(r)).toEqual(['withdraw Cowhide x4 (up to): skipped, the bank holds none']);
    });

    test('the done reason names upTo entries that came up short or were skipped', async () => {
        const r = await simulate(bank, {
            params: {
                withdraw: [
                    { item: 'Bones', count: 9, upTo: true },
                    { item: 'Cowhide', count: 4, upTo: true },
                    { item: 'Copper ore', count: 2, upTo: true },
                ],
            },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe(
            'finish: all 3 bank operations made; up to: Bones 5/9, Cowhide skipped (bank held none)',
        );
    });

    test('the done reason is unchanged when every upTo entry is filled', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 5, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
    });

    test('upTo takes only what fits the free inventory slots and names the short entry', async () => {
        const nearlyFull = standing.inv('Logs', 25);
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Copper ore', count: 8, upTo: true }] },
            timeline: nearlyFull.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Copper ore')).toMatchObject([{ amount: -1 }]);
        expect(r.result.reason).toBe('finish: all 1 bank operations made; up to: Copper ore 3/8');
    });

    test('upTo with a full inventory skips the entry and says why', async () => {
        const full = standing.inv('Logs', 28);
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Copper ore', count: 2, upTo: true }] },
            timeline: full.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, CLOSE]);
        expect(r.result.reason).toBe(
            'finish: all 1 bank operations made; up to: Copper ore skipped (no free inventory slot)',
        );
    });

    describe('upTo and stackable items', () => {
        const FEATHER = 314;
        const feathers = bankReact([...BANK_CONTENTS, { name: 'Feather', count: 200, id: FEATHER }]);
        const upTo = async (w: World, count = 155) =>
            simulate(bank, {
                params: { withdraw: [{ item: 'Feather', count, upTo: true }] },
                timeline: w.series(1),
                react: feathers,
            });

        test('a stackable is not capped at the free slots', async () => {
            const r = await upTo(standing.inv('Logs', 1));
            expect(sentAs(r, 'withdraw Feather')).toMatchObject([{ amount: 155 }]);
            expect(r.result.reason).toBe('finish: all 1 bank operations made');
        });

        test('a stackable with no free slot and none held is skipped', async () => {
            const r = await upTo(standing.inv('Logs', 28));
            expect(r.sends).toEqual([OPEN, CLOSE]);
            expect(r.result.reason).toContain('Feather skipped (no free inventory slot)');
        });

        test('a held stack of one takes more with the inventory full', async () => {
            const r = await upTo(standing.inv('Logs', 27).inv('Feather', 1, { id: FEATHER }));
            expect(sentAs(r, 'withdraw Feather')).toMatchObject([{ amount: 155 }]);
        });

        test('a non-stackable is still capped at the free slots', async () => {
            const r = await simulate(bank, {
                params: { withdraw: [{ item: 'Copper ore', count: 8, upTo: true }] },
                timeline: standing.inv('Logs', 25).series(1),
                react,
            });
            expect(sentAs(r, 'withdraw Copper ore')).toMatchObject([{ amount: -1 }]);
        });
    });

    test('upTo with enough in the bank withdraws exactly count', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Copper ore', count: 3, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.inventoryDelta).toEqual({ 'Copper ore': 3 });
    });

    test('a withdrawal that does not land fails the run with what arrived', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bones', count: 3 }] },
            timeline: carrying.series(1),
            react: opensOnly,
        });
        expect(r.result.reason).toBe(
            'operate: withdraw Bones x3 failed (timeout, got 0): Timeout waiting for Bones to be withdrawn',
        );
        const round = [...Array(3).fill('withdraw Bones'), CLOSE];
        expect(r.sends).toEqual([OPEN, ...round, OPEN, ...round]);
    });

    test('a bank that will not close once the operations are made fails the run', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react: staysOpen,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'operate: operations done but cannot close bank: Bank close timeout - interface.isOpen=true, bank.isOpen=true',
        );
        expect(r.driver.state().tick).toBeLessThan(40 + CLOSE_BANK_WAIT_TICKS);
    });
});

describe('bank: preflight', () => {
    test('refuses a task with nothing to do', async () => {
        const r = await refusal({});
        expect(r.status).toBe('failed');
        expect(r.reason).toBe('preflight: nothing to deposit or withdraw');
    });

    test('refuses an area reaching the Wilderness', async () => {
        const r = await refusal({ area: { x: 3185, z: 3515, radius: 10 }, deposit: [{ item: 'Logs' }] });
        expect(r.reason).toBe('preflight: area (3185,3515) radius 10 reaches the Wilderness');
    });

    test('refuses a deposit of an item not carried', async () => {
        const r = await refusal({ deposit: [{ item: 'Bones' }] });
        expect(r.reason).toBe('preflight: cannot deposit Bones: not in inventory');
    });

    test('refuses an item listed twice when one entry means all', async () => {
        const r = await refusal({ deposit: [{ item: 'Logs', count: 1 }, { item: 'logs' }] });
        expect(r.reason).toBe('preflight: cannot deposit logs: listed more than once and an entry has no count (all)');
    });

    test('refuses deposits that add up to more than carried', async () => {
        const r = await refusal({
            deposit: [
                { item: 'Logs', count: 2 },
                { item: 'Logs', count: 1 },
            ],
        });
        expect(r.reason).toBe('preflight: cannot deposit 3 Logs: only 2 in inventory');
    });
});

describe('bank: guards', () => {
    const food = [{ name: 'Shrimps', count: 5 }];
    const hurt = world()
        .player({ at: { x: AREA.x, z: AREA.z }, hp: 3 })
        .loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank', 'Collect'] });

    test('low HP with no food does not rest: the bank trip withdraws the food', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Shrimps', count: 2 }] },
            timeline: hurt.series(40, (w, i) => w.player({ hp: i < 8 ? 3 : 10 })),
            react: bankReact(food),
        });
        expect(r.result.status).toBe('done');
        // The bank opens and withdraws before anything else; the guard only eats the withdrawn food afterwards.
        expect(r.sends.slice(0, 2)).toEqual([OPEN, 'withdraw Shrimps']);
    });

    test('low HP with no food and a kit to fetch does not rest either', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, kit: [{ item: '^Shrimps$', count: 2 }] },
            timeline: hurt.series(40, (w, i) => w.player({ hp: i < 8 ? 3 : 10 })),
            react: bankReact(food),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends.slice(0, 2)).toEqual([OPEN, 'withdraw Shrimps']);
    });

    test('a trip to see what the bank holds does not rest either', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, depositAllExcept: [], toRead: true },
            timeline: hurt.series(40, w => w.player({ hp: 3 })),
            react: bankReact(food),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.stepRuns['interrupt:low-hp']).toBeUndefined();
    });

    test('toEat holds the guard off at the counter alone: on a walk to a far bank it eats', async () => {
        const params = { withdraw: [{ item: 'Bones', count: 1, upTo: true }], toEat: true };
        const at = (z: number) =>
            simulate(bank, {
                params: { ...params, area: AREA },
                timeline: [fed(standing.build())].map(s =>
                    world(s)
                        .player({ at: { x: AREA.x, z } })
                        .build(),
                ),
                react: walking(react),
            });
        expect((await at(AREA.z)).sends[0]).toBe(OPEN);
        expect((await at(AREA.z - 20)).sends).toContain('Eat Shark');
    });

    test('a deposit-only trip at low HP with no food still lets the guard act', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }] },
            timeline: hurt.inv('Logs', 1).series(40, w => w.player({ hp: 3 })),
            react,
        });
        expect(r.result.stepRuns['interrupt:low-hp']).toBeGreaterThan(0);
    });

    test('low HP mid-deposit closes the bank before eating, then the trip resumes where it stopped', async () => {
        // The second deposit send is the one that does not land before HP drops; the bank must be
        // closed by the time the guard eats, as the open bank hides the food.
        let deposits = 0;
        const ignoresSecondDeposit: TimelineOptions['react'] = (action: BotAction, state) => {
            if (action.type === 'bankDeposit' && ++deposits === 2) return undefined;
            return react(action, state);
        };
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }, { item: 'Bones' }] },
            timeline: carrying.inv('Bones', 1).series(40, (w, i) => w.player({ hp: i >= 3 && i < 5 ? 3 : 10 })),
            react: ignoresSecondDeposit,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([
            OPEN,
            'deposit Logs',
            'deposit Bones',
            CLOSE,
            'Eat Shrimps',
            OPEN,
            'deposit Bones',
            CLOSE,
        ]);
        // The bank is already shut when HP is seen low, so the guard looks a second time while the eat lands.
        expect(r.result.stepRuns).toEqual({ operate: 2, 'interrupt:low-hp': 2, finish: 1 });
        expect(r.result.inventoryDelta).toEqual({ Logs: -2, Bones: -1, Shrimps: -1 });
    });

    describe('an abort on the tick the transfer lands resumes without repeating it', () => {
        const RESUMED = [OPEN, CLOSE, 'Eat Shrimps', OPEN, CLOSE];

        test('a counted deposit is not deposited again', async () => {
            const r = await simulate(bank, {
                params: { deposit: [{ item: 'Logs', count: 2 }] },
                timeline: hurtOnLanding(carrying.inv('Logs', 5)),
                react,
            });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual(RESUMED.toSpliced(1, 0, 'deposit Logs', 'deposit Logs'));
            expect(r.result.inventoryDelta).toEqual({ Logs: -2, Shrimps: -1 });
            expect(logged(r)).toContain('deposit Logs: 2 already deposited before the step was cut off');
        });

        test('a deposit of all that landed is done, not item-not-found', async () => {
            const r = await simulate(bank, {
                params: { deposit: [{ item: 'Logs' }] },
                timeline: hurtOnLanding(carrying),
                react,
            });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual(RESUMED.toSpliced(1, 0, 'deposit Logs'));
            expect(r.result.inventoryDelta).toEqual({ Logs: -2, Shrimps: -1 });
        });

        test('a counted withdrawal is not withdrawn again', async () => {
            const r = await simulate(bank, {
                params: { withdraw: [{ item: 'Bones', count: 3 }] },
                timeline: hurtOnLanding(carrying),
                react,
            });
            expect(r.result.status).toBe('done');
            expect(r.result.reason).toBe('finish: all 1 bank operations made');
            expect(r.sends).toEqual(RESUMED.toSpliced(1, 0, ...Array(3).fill('withdraw Bones')));
            expect(r.result.inventoryDelta).toEqual({ Bones: 3, Shrimps: -1 });
            expect(logged(r)).toContain('withdraw Bones x3: 3 already withdrawn before the step was cut off');
        });

        test('a resumed upTo withdrawal that part landed, with the bank now empty, is done without sending again', async () => {
            // The first withdraw moves all 5 Bones the bank holds (of 9 asked) on the tick HP drops.
            // A reopened bank lists its contents afresh, so it is made to list none once the withdraw went.
            let withdrew = false;
            const emptiesAfter: TimelineOptions['react'] = (action, state) => {
                if (action.type === 'bankWithdraw') withdrew = true;
                return withdrew && action.type === 'interactLoc'
                    ? bankReact([{ name: 'Copper ore', count: 20 }])(action, state)
                    : react(action, state);
            };
            const r = await simulate(bank, {
                params: { withdraw: [{ item: 'Bones', count: 9, upTo: true }] },
                timeline: hurtOnLanding(carrying),
                react: emptiesAfter,
            });
            expect(r.result.status).toBe('done');
            expect(sentAs(r, 'withdraw Bones')).toHaveLength(1);
            expect(r.result.inventoryDelta).toEqual({ Bones: 5, Shrimps: -1 });
            expect(logged(r)).toContain('withdraw Bones x9 (up to): 5 already withdrawn, the bank holds no more');
            expect(r.result.reason).toBe('finish: all 1 bank operations made; up to: Bones 5/9');
        });

        test('a withdrawal that partly landed asks only for the rest', async () => {
            let withdrawals = 0;
            const firstMovesOne: TimelineOptions['react'] = (action, state) =>
                action.type === 'bankWithdraw' && ++withdrawals === 1
                    ? react({ ...action, amount: 1 }, state)
                    : react(action, state);
            const r = await simulate(bank, {
                params: { withdraw: [{ item: 'Bones', count: 5, upTo: true }] },
                timeline: hurtOnLanding(carrying.bank(false)),
                react: firstMovesOne,
            });
            expect(r.result.status).toBe('done');
            // Withdraw-5 moves one before the abort; the rest is then made up of 1s.
            expect(sentAs(r, 'withdraw Bones')).toMatchObject([
                { amount: 5 },
                ...Array.from({ length: 4 }, () => ({ amount: 1 })),
            ]);
            expect(r.result.inventoryDelta).toEqual({ Bones: 5, Shrimps: -1 });
        });
    });

    test('a level-up dialog mid-deposit is cleared and the trip carries on', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(20, (w, i) =>
                i >= 2 && i < 4 ? w.dialog({ options: ['Click here to continue'] }) : w,
            ),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE, 'continue dialog']);
        expect(r.result.stepRuns).toEqual({ operate: 1, 'interrupt:dialog': 1, finish: 1 });
    });

    test('the interface guard leaves the open bank alone', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.stepRuns).toEqual({ operate: 1, finish: 1 });
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
    });
});
