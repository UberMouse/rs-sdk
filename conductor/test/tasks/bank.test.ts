import { BOW, wornAt } from '../../lib/intents';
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
import { simulate, type Simulation, logged } from '../simulate';
import { type World, world } from '../world';
import { refusalResult } from '../stops';

const AREA = { x: 3185, z: 3436, radius: 6 };
const BOOTH = { x: 3185, z: 3433 };
const OPEN = 'Bank Bank booth';
const CLOSE = 'close bank';
/** The close withBank sends after an open that timed out, in case it lands late. */
const CLOSE_UNCONFIRMED = 'close bank (open not confirmed)';
const BANK_CONTENTS = [
    { name: 'Bones', count: 5 },
    { name: 'Copper ore', count: 20 },
];
const react = bankReact(BANK_CONTENTS);
const standing = world()
    .player({ at: { x: AREA.x, z: AREA.z } })
    .loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank', 'Collect'] });
const carrying = standing.inv('Logs', 2).inv('Bronze axe', 1).inv('Shrimps', 1);
/** A bank that opens but whose items never move. */
const opensOnly: TimelineOptions['react'] = (action, state) =>
    action.type === 'interactLoc' || action.type === 'closeModal' ? react(action, state) : undefined;

/** A bank that opens and moves items but ignores every close. */
const staysOpen: TimelineOptions['react'] = (action, state) =>
    action.type === 'closeModal' ? undefined : react(action, state);
/**
 * The bank opens on tick 1 and a transfer sent then lands on tick 2, the tick HP drops: the low-HP
 * guard cancels the op's wait before it sees the items move, so the op never reports them.
 */
const hurtOnLanding = (w: World) => w.series(40, (x, i) => x.player({ hp: i >= 2 && i < 4 ? 3 : 10 }));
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
/** The actions sent with this reason, in order. */
const sentAs = (r: Simulation, reason: string) =>
    r.commands.flatMap(c => (c.type === 'send' && c.action.reason === reason ? [c.action] : []));
const refusal = refusalResult(bank, carrying);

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

describe('bank: one name in several bank slots', () => {
    const HERBS = [
        { name: 'Herb', count: 6, id: 199 },
        { name: 'Herb', count: 10, id: 201 },
        { name: 'Herb', count: 10, id: 203 },
    ];
    const herbReact = bankReact(HERBS);

    test('upTo takes from every slot until count is met', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 25, upTo: true }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Herb: 25 });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
    });

    test('upTo takes the sum when the slots hold fewer than count', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 100, upTo: true }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Herb: 26 });
        expect(r.result.reason).toBe('finish: all 1 bank operations made; up to: Herb 26/100');
    });

    test('a non-upTo entry is met by the sum, and fails only when the sum is short', async () => {
        const met = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 25 }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(met.result.status).toBe('done');
        expect(met.result.inventoryDelta).toEqual({ Herb: 25 });
        const short = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 27 }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(short.result.reason).toBe('operate: bank holds 26 Herb, need 27');
    });
});

/** The task run with `params` at the bank from `w`, whose actions `answer` plays. */
const atBank = (params: object, w: World, answer: TimelineOptions['react']) =>
    simulate(bank, { params: { area: AREA, ...params }, timeline: w.series(1), react: answer });

describe('bank: an intent', () => {
    const AXE = { best: 'axe' };
    const IDS = { 'Bronze axe': 1351, 'Steel axe': 1353, 'Adamant axe': 1357, 'Rune axe': 1359 };
    type Axe = keyof typeof IDS;
    const axes = (...names: Axe[]) => bankReact(names.map(name => ({ name, count: 1, id: IDS[name] })));
    const holding = (w: World, ...names: Axe[]) => names.reduce((x, n) => x.inv(n, 1, { id: IDS[n] }), w);

    test('takes the best one banked, and only that', async () => {
        const r = await atBank({ withdraw: [AXE] }, standing, axes('Bronze axe', 'Adamant axe', 'Steel axe'));
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Adamant axe': 1 });
    });
    test('a better one takes the place of the one in the pack, in a full pack too', async () => {
        const full = holding(standing, 'Steel axe').inv('Logs', 27);
        const r = await atBank({ withdraw: [AXE] }, full, axes('Adamant axe'));
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Steel axe': -1, 'Adamant axe': 1 });
    });
    test('nothing moves when the one held or worn is the best', async () => {
        for (const w of [holding(standing, 'Rune axe'), standing.equipment({ name: 'Rune axe', id: 1359 })]) {
            const r = await atBank({ withdraw: [AXE] }, w, axes('Adamant axe'));
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual([OPEN, CLOSE]);
        }
    });
    test('none good enough, or no room for one: skipped, not failed', async () => {
        const poor = await atBank(
            { withdraw: [{ ...AXE, where: { tier: { min: 6 } } }] },
            standing,
            axes('Bronze axe'),
        );
        expect(poor.result.status).toBe('done');
        expect(poor.result.inventoryDelta).toEqual({});
        const full = await atBank({ withdraw: [AXE] }, standing.inv('Logs', 28), axes('Rune axe'));
        expect(full.result.status).toBe('done');
        expect(full.result.reason).toContain('Rune axe skipped (no free inventory slot)');
    });
    test('kept, the best one held stays and a worse one goes in', async () => {
        const w = holding(standing, 'Bronze axe', 'Steel axe').inv('Logs', 2);
        const r = await atBank({ depositAllExcept: [AXE] }, w, axes());
        expect(r.result.inventoryDelta).toEqual({ 'Bronze axe': -1, Logs: -2 });
    });
    test('a better amulet takes the place of the amulet, not of the rest of the gear', async () => {
        const w = standing.inv('Amulet of accuracy', 1, { id: 1478 }).inv('Mithril platebody', 1, { id: 1121 });
        const r = await atBank(
            { withdraw: [wornAt('neck', 'firegiant')] },
            w.skill('Attack', 60).skill('Strength', 60),
            bankReact([{ name: 'Amulet of power', count: 1, id: 1731 }]),
        );
        expect(r.result.inventoryDelta).toEqual({ 'Amulet of accuracy': -1, 'Amulet of power': 1 });
    });
    describe('filled up to a count', () => {
        const fish = bankReact([
            { name: 'Shark', count: 2, id: 385 },
            { name: 'Trout', count: 20, id: 333 },
        ]);
        const fill = { best: 'food', where: { sure: { min: 7 } } };
        test('several kinds, the best first, what is held counted', async () => {
            const w = standing.inv('Trout', 1, { id: 333 });
            const r = await atBank({ withdraw: [{ fill, count: 5 }] }, w, fish);
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 2 });
        });
        test('after a deposit of the same food, of what is banked then', async () => {
            const w = standing.inv('Trout', 9, { id: 333 }).inv('Logs', 19);
            const r = await atBank({ depositAllExcept: [], withdraw: [{ fill, count: 5 }] }, w, fish);
            expect(r.result.inventoryDelta).toEqual({ Logs: -19, Trout: -6, Shark: 2 });
        });
        test('as many as the pack has room for, and the bank has: short is said, not failed', async () => {
            const full = await atBank({ withdraw: [{ fill, count: 5 }] }, standing.inv('Logs', 25), fish);
            expect(full.result.inventoryDelta).toEqual({ Shark: 2, Trout: 1 });
            expect(full.result.reason).toContain('food 3/5');
            const none = await atBank({ withdraw: [{ fill, count: 5 }] }, standing, bankReact([]));
            expect(none.result.status).toBe('done');
            expect(none.result.reason).toContain('food skipped (bank held none)');
        });
        test('as a kit entry with a count too, and too few of it all fails', async () => {
            const held = standing.inv('Trout', 1, { id: 333 });
            const r = await atBank({ kit: [{ item: fill, count: 8 }] }, held, fish);
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 5 });
            // a pack with room for some of it makes room for all of it
            const tight = await atBank({ kit: [{ item: fill, count: 8 }] }, held.inv('Coal', 25, { id: 453 }), fish);
            expect(tight.result.status).toBe('done');
            expect(tight.result.inventoryDelta).toMatchObject({ Shark: 2, Trout: 5 });
            const short = await atBank({ kit: [{ item: fill, count: 24 }] }, held, fish);
            expect(short.result.status).toBe('failed');
            expect(short.result.reason).toContain('23 food (sure 7 or more) held and banked, need 24');
            const none = await atBank({ kit: [{ item: fill, count: 2, optional: true }] }, standing, bankReact([]));
            expect(none.result.status).toBe('done');
        });
        test('an unstrung bow is no bow, banked or in the pack', async () => {
            const [unstrung, strung] = [
                { name: 'Yew shortbow', count: 3, id: 68 },
                { name: 'Yew shortbow', count: 1, id: 857 },
            ];
            const held = standing.inv('Shortbow', 1, { id: 841 }).skill('Ranged', 60);
            const none = await atBank({ withdraw: [BOW] }, held, bankReact([unstrung]));
            expect(none.result.status).toBe('done');
            expect(none.result.inventoryDelta).toEqual({});
            const r = await atBank({ withdraw: [BOW] }, held, bankReact([unstrung, strung]));
            expect(r.result.inventoryDelta).toEqual({ Shortbow: -1, 'Yew shortbow': 1 });
        });
        test('what is left for later stays', async () => {
            const leave = [{ item: 'Trout', count: 18 }];
            const r = await atBank({ withdraw: [{ fill, count: 9, leave }] }, standing, fish);
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 2 });
        });
    });
    test('as a kit entry it takes the best, whatever the stock of the others', async () => {
        const stocked = bankReact([
            { name: 'Bronze axe', count: 7, id: IDS['Bronze axe'] },
            { name: 'Adamant axe', count: 1, id: IDS['Adamant axe'] },
        ]);
        const r = await atBank({ kit: [{ item: AXE }] }, standing, stocked);
        expect(r.result.inventoryDelta).toEqual({ 'Adamant axe': 1 });
    });
});

describe('bank: kit', () => {
    const KIT_BANK = [
        { name: 'Steel axe', count: 1, id: 1353 },
        { name: 'Bronze axe', count: 1 },
        { name: 'Knife', count: 1 },
        { name: 'Coins', count: 500 },
        { name: 'Logs', count: 9 },
    ];
    const kitReact = bankReact(KIT_BANK);
    const AXE = '(^|\\s)axe$';
    const run = (kit: unknown, w: World = standing, extra: object = {}) =>
        simulate(bank, { params: { kit, ...extra }, timeline: w.series(1), react: kitReact });

    test('withdraws what is held short of, as many as it lacks, and nothing it holds', async () => {
        const r = await run(
            [{ item: '^Knife$' }, { item: '^Coins$', count: 200 }, { item: AXE }],
            standing.inv('Coins', 120, { id: 995 }).inv('Knife', 1),
        );
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, ...Array(8).fill('withdraw Coins'), 'withdraw Steel axe', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Coins: 80, 'Steel axe': 1 });
    });

    test("an unstrung bow in the pack (the strung one's name) is not the bow held: the banked one is withdrawn", async () => {
        const bows = bankReact([{ name: 'Magic shortbow', count: 1, id: 861 }]);
        const w = standing.inv('Magic shortbow', 1, { options: [], id: 72 });
        const r = await simulate(bank, {
            params: { kit: [{ item: '^Magic shortbow$' }] },
            timeline: w.series(1),
            react: bows,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Magic shortbow')).toHaveLength(1);
    });

    test('a worn item counts as held', async () => {
        const r = await run([{ item: AXE }], standing.equipment({ name: 'Rune axe', id: 1359 }));
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('a pack with no room deposits a non-kit item (not a kept one) for each slot it needs', async () => {
        let full = standing.inv('Shrimps', 1).inv('Bones', 1);
        for (let i = 0; i < 26; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: AXE }, { item: '^Knife$' }], full, { keep: ['^Junk 2[45]$'] });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([
            OPEN,
            'deposit Junk 23',
            'withdraw Steel axe',
            'deposit Junk 22',
            'withdraw Knife',
            CLOSE,
        ]);
    });

    test('fails naming the shortfall when the bank lacks the item', async () => {
        const r = await run([{ item: '^Needle$' }]);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('kit: bank holds 0 ^Needle$, need 1 more (held 0)');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('an optional entry the bank lacks is skipped, one it has is withdrawn, a non-optional one still fails', async () => {
        const skipped = await run([{ item: '^Needle$', optional: true }, { item: '^Knife$' }]);
        expect(skipped.result.status).toBe('done');
        expect(skipped.sends).toEqual([OPEN, 'withdraw Knife', CLOSE]);
        const fetched = await run([{ item: '^Knife$', optional: true }]);
        expect(fetched.result.status).toBe('done');
        expect(fetched.sends).toEqual([OPEN, 'withdraw Knife', CLOSE]);
        const required = await run([{ item: '^Needle$', optional: false }]);
        expect(required.result.status).toBe('failed');
        // a row that exists but holds too few still fails
        const few = await run([{ item: '^Logs$', count: 12, optional: true }]);
        expect(few.result.reason).toContain('kit: bank holds 9 ^Logs$');
    });

    test('fails when the bank holds fewer than the count lacks', async () => {
        const r = await run([{ item: '^Logs$', count: 12 }]);
        expect(r.result.reason).toContain('kit: bank holds 9 ^Logs$, need 12 more (held 0)');
    });

    test('fails when the pack is full of kit and kept items alone', async () => {
        let full = standing;
        for (let i = 0; i < 28; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: '^Knife$' }], full, { keep: ['^Junk'] });
        expect(r.result.reason).toContain('kit: no room for Knife x1 and nothing to deposit');
    });

    test('a stackable kit item needs no slot in a full pack that holds none of it', async () => {
        let full = standing;
        for (let i = 0; i < 28; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: '^Coins$', count: 100 }], full);
        expect(r.sends).toEqual([OPEN, 'deposit Junk 27', ...Array(10).fill('withdraw Coins'), CLOSE]);
    });

    test('kit alone is an operation: the empty-params refusal names it', async () => {
        expect((await refusal({})).reason).toContain('nothing to deposit or withdraw');
    });
});

describe('bank: what the walk carried', () => {
    const GRIMY = 199;
    const carry = [{ label: 'clean', use: GRIMY, skill: 'Herblore', level: 1 }];
    const grimy = standing
        .skill('Herblore', 50, 0)
        .inv('Herb', 4, { id: GRIMY, options: [{ text: 'Identify', opIndex: 1 }] });

    test('is worked before the bank opens, and when the game takes none of it the bank run goes on', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, depositAllExcept: [] },
            timeline: grimy.series(1),
            react,
            carry,
        });
        const kinds = r.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(kinds.lastIndexOf('useInventoryItem')).toBeGreaterThan(0);
        expect(kinds.lastIndexOf('useInventoryItem')).toBeLessThan(kinds.indexOf('interactLoc'));
        expect(r.steps).toEqual(['finish-carried', 'operate', 'finish']);
        expect(logged(r)[0]).toStartWith('held items: stopped');
        expect(r.result.status).toBe('done');
    });

    test('herbs it withdraws are left as they are: they are the next phase to work', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 2 }] },
            timeline: standing.skill('Herblore', 50, 0).series(1),
            react: bankReact([{ name: 'Herb', count: 5, id: GRIMY }]),
            carry,
        });
        expect(r.steps).toEqual(['operate', 'finish']);
        expect(r.result.inventoryDelta).toEqual({ Herb: 2 });
    });
});

/** What the pack holds at the end, by id. */
const held = (r: Simulation) =>
    r.driver
        .state()
        .inventory.reduce<Record<number, number>>((n, i) => ({ ...n, [i.id]: (n[i.id] ?? 0) + i.count }), {});

describe('bank: withdraw by id', () => {
    const UNF = 'Unfinished potion';
    const contents = [
        { name: UNF, count: 6, id: 91 },
        { name: UNF, count: 2, id: 99 },
        { name: UNF, count: 4, id: 103 },
    ];
    const take = (entry: object) =>
        simulate(bank, {
            params: { area: AREA, withdraw: [{ item: UNF, ...entry }] },
            timeline: standing.series(1),
            react: bankReact(contents),
        });
    test('takes only the ids named, across their rows', async () => {
        const r = await take({ ids: [99, 103], count: 5 });
        expect(r.result.status).toBe('done');
        expect(held(r)).toEqual({ 99: 2, 103: 3 });
        // The whole amount over the rows, not the last row's alone.
        expect(logged(r)[0]).toBe(`withdraw ${UNF} x5: Withdrew ${UNF} x5 across 2 bank slots`);
    });

    test('counts only those ids as banked: short fails, up to takes what there is', async () => {
        expect((await take({ ids: [99], count: 5 })).result.reason).toContain(`bank holds 2 ${UNF}, need 5`);
        const upTo = await take({ ids: [99], count: 5, upTo: true });
        expect(held(upTo)).toEqual({ 99: 2 });
        const none = await take({ ids: [111], count: 5, upTo: true });
        expect(none.result.reason).toContain('skipped (bank held none)');
        expect(held(none)).toEqual({});
    });
});

describe('bank: withdraw as notes', () => {
    const contents = [
        { name: 'Yew longbow', count: 40, id: 855 },
        { name: 'Yew longbow', count: 3, id: 66 },
        { name: 'Nature rune', count: 90, id: 561 },
    ];
    const take = [
        { item: 'Yew longbow', ids: [855], count: 100, upTo: true },
        { item: 'Nature rune', count: 40, upTo: true },
    ];
    test('more than the pack has slots for comes in one slot, only the ids named, beside what stacks anyway', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: take, asNotes: true },
            timeline: standing.inv('Shrimps', 26).series(1),
            react: bankReact(contents),
        });
        expect(r.result.status, r.result.reason).toBe('done');
        expect(r.sends).toContain('withdraw as note');
        const pack = r.driver.state().inventory;
        expect(pack.filter(i => i.name !== 'Shrimps').map(i => [i.id, i.count])).toEqual([
            [856, 40],
            [561, 40],
        ]);
    });

    test('with no slot free for a note the entry is skipped', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: take, asNotes: true },
            timeline: standing.inv('Shrimps', 28).series(1),
            react: bankReact(contents),
        });
        expect(r.result.reason).toContain('no free inventory slot');
        expect(r.sends).not.toContain('withdraw Yew longbow');
    });
});

describe('bank: a trip in one send', () => {
    test('a deposit and a withdrawal of one item go in two sends, so the bank has the deposit before it is taken', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }], withdraw: [{ item: 'Logs', count: 1, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', 'withdraw Logs', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Logs: -1 });
    });
});

/** A walk click shuts the bank as it sets off, and an equip shuts it as it moves the item from the pack to worn. */
const shut = (s: BotWorldState) => (s.bank.isOpen ? world(s).bank(false).build() : s);

describe('bank: the walk out', () => {
    const WALK = 'walk out of the bank';
    const WIELDABLE = [{ text: 'Wield', opIndex: 2 }];
    const OUT = { x: AREA.x + 6, z: AREA.z };
    const WIELD = 'Wield Bronze axe';
    const walks = walking((action, state) => {
        if (action.type !== 'useInventoryItem') return react(action, state);
        const item = state.inventory.find(i => i.slot === action.slot);
        if (!item || !/^wield/i.test(action.reason)) return react(action, state);
        return s => {
            const next = shut(s);
            const inventory = next.inventory.filter(i => i.id !== item.id);
            if (inventory.length === next.inventory.length) return next;
            return { ...next, inventory, equipment: [...next.equipment, { ...item, slot: next.equipment.length }] };
        };
    });
    const out: TimelineOptions['react'] = (action, state) => {
        const effect = walks(action, state);
        if (action.type !== 'walkTo' || !effect) return effect;
        return s => shut(effect(s));
    };
    const withAxe = [...BANK_CONTENTS, { name: 'Bronze axe', count: 1 }];
    const axeBank: TimelineOptions['react'] = (action, state) =>
        action.type === 'interactLoc' ? bankReact(withAxe)(action, state) : out!(action, state);

    test('the walk goes behind the last bank click in place of the close', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK]);
        expect(r.steps).toEqual(['operate', 'finish']);
        expect(sentAs(r, WALK)).toEqual([{ type: 'walkTo', ...OUT, running: true, reason: WALK }]);
    });

    test('a walk the client refuses leaves the close to shut the bank', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
            respond: a => (a.type === 'walkTo' ? { success: false, message: 'no' } : undefined),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, CLOSE]);
    });

    test('a walk that leaves the bank open is followed by the close', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, CLOSE]);
    });

    test('with nothing to move, or the kit last, no walk is sent', async () => {
        const none = await simulate(bank, {
            params: { depositAllExcept: ['Logs', 'Bronze axe', 'Shrimps'], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(none.result.status).toBe('done');
        expect(none.sends).toEqual([OPEN, CLOSE]);
        const kit = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], kit: [{ item: '^Bones$' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(kit.result.status).toBe('done');
        expect(kit.sends).not.toContain(WALK);
    });

    test('a held item is equipped behind the walk, in the same send', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['bronze axe'] },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD]);
        expect(r.steps).toEqual(['operate', 'finish']);
    });

    test('without a walk out the equip waits for the bank to shut, as an open one would refuse it', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE, WIELD]);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('a withdrawn item is equipped after it arrives, while walking', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bronze axe', count: 1 }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: standing.series(1),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'withdraw Bronze axe', WALK, WIELD]);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('cut off as a withdrawal lands, the resumed trip equips it once', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bronze axe', count: 1 }], wear: ['Bronze axe'] },
            timeline: hurtOnLanding(standing.inv('Shrimps', 1)),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Bronze axe')).toHaveLength(1);
        expect(sentAs(r, WIELD)).toHaveLength(1);
    });

    test('an item already worn is left alone', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Bronze axe'] },
            timeline: carrying.equipment({ name: 'Bronze axe', id: 1351 }).series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
    });

    test('an equip that does not take is sent once more, then fails the run', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: (action, state) => (action.type === 'useInventoryItem' ? undefined : out!(action, state)),
        });
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD, WIELD]);
        expect(r.result.reason).toBe('wear: bank operations made but not wearing Bronze axe (not held, or refused)');
    });

    test('held ammunition that the trip also withdraws is worn after it, so the withdrawal counts once', async () => {
        const arrows = [...BANK_CONTENTS, { name: 'Iron arrow', count: 100, id: 884 }];
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Iron arrow', count: 50 }], walkOut: OUT, wear: ['Iron arrow'] },
            timeline: standing.inv('Iron arrow', 10, { id: 884, options: WIELDABLE }).series(1),
            react: (action, state) => {
                if (action.type === 'interactLoc') return bankReact(arrows)(action, state);
                const effect = out!(action, state);
                if (action.type !== 'bankWithdraw' || !effect) return effect;
                // The fake bank's rows come without options; arrows can be wielded.
                return s => {
                    const next = effect(s);
                    return { ...next, inventory: next.inventory.map(i => ({ ...i, optionsWithIndex: WIELDABLE })) };
                };
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, ...Array(5).fill('withdraw Iron arrow'), WALK, 'Wield Iron arrow']);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('with a worn id among the moves, nothing is equipped behind: a swap could put it back in the pack', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Bronze axe' }], walkOut: OUT, wear: ['Bronze sword'] },
            timeline: carrying
                .inv('Bronze sword', 1, { options: WIELDABLE })
                .equipment({ name: 'Bronze axe', id: 1351 })
                .series(1),
            react: out,
        });
        expect(r.sends.slice(0, 4)).toEqual([OPEN, 'deposit Bronze axe', WALK, 'Wield Bronze sword']);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('of two pack items with the name, the one that can be worn is equipped', async () => {
        const unstrung = carrying.inv('Shortbow', 1, { id: 50, options: [] }).build();
        const strung = world().inv('Shortbow', 1, { options: WIELDABLE }).build().inventory[0]!;
        const both = world({
            ...unstrung,
            inventory: [...unstrung.inventory, { ...strung, slot: unstrung.inventory.length }],
        });
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Shortbow'] },
            timeline: both.series(1),
            react: out,
        });
        expect(sentAs(r, 'Wield Shortbow')).toEqual([expect.objectContaining({ slot: unstrung.inventory.length })]);
    });

    test('a deposit lost behind the walk is sent again from back at the booth', async () => {
        let lost = false;
        let shutOnce = false;
        const far = 30;
        const away: TimelineOptions['react'] = (action, state) => {
            if (action.type === 'bankDeposit' && !lost) {
                lost = true;
                return undefined;
            }
            const effect = walks(action, state);
            if (action.type !== 'walkTo' || !effect) return effect;
            const closes = action.reason === WALK && !shutOnce;
            if (closes) shutOnce = true;
            return s => {
                const next = closes ? shut(effect(s)) : effect(s);
                // A booth is in view only from nearby.
                const near = Math.abs(next.player!.worldX - BOOTH.x) <= 5;
                return near ? next : { ...next, nearbyLocs: [] };
            };
        };
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + far, z: AREA.z } },
            timeline: carrying.series(1),
            react: away,
        });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
        expect(r.result.inventoryDelta).toEqual({ Logs: -2 });
        expect(sentAs(r, OPEN)).toHaveLength(2);
        expect(sentAs(r, 'deposit Logs')).toHaveLength(2);
        const sent = r.sends;
        const back = sent.slice(sent.indexOf(WALK) + 1, sent.lastIndexOf(OPEN));
        expect(back.length).toBeGreaterThan(0);
        expect(sentAs(r, WALK)).toHaveLength(2);
    });

    test('a refused equip behind the walk is logged and sent again by the wear step', async () => {
        let refused = false;
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: out,
            respond: a => {
                if (a.type !== 'useInventoryItem' || refused) return undefined;
                refused = true;
                return { success: false, message: 'no' };
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD, WIELD]);
        expect(logged(r)).toContain(`${WIELD}, sent behind the last bank click, refused: no`);
    });

    test('refuses a wear item neither worn, held nor withdrawn', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Rune scimitar'] },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `wear` Rune scimitar is not worn, not held and not withdrawn');
    });

    test('a wear item the kit withdraws is accepted', async () => {
        const r = await simulate(bank, {
            params: { kit: [{ item: '^Bronze axe$' }], wear: ['Bronze axe'] },
            timeline: standing.series(1),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
    });

    test('refuses a walk out more than 40 tiles from the area', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + 41, z: AREA.z } },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `walkOut` is more than 40 tiles from `area`');
    });

    test('without an area, a walk out more than 40 tiles from the bot is not sent', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + 41, z: AREA.z } },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
        expect(logged(r)).toContain(`walkOut (${AREA.x + 41},${AREA.z}) is over 40 tiles away: not sent`);
    });

    test('refuses a walk out into the Wilderness', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: 3100, z: 3600 } },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `walkOut` is in the Wilderness');
    });
});
