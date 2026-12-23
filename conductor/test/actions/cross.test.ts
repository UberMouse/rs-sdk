// cross: one move of the walk graph, by its act, read against the state the game answers with.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { Items } from '../../../sdk/test/utils/save-generator';
import {
    CROSS_MAX_ATTEMPTS,
    DISCARD_RETRIES,
    LOC_BACK_TICKS,
    STAYED_RETRIES,
    NPC_SIGHT_TICKS,
    cross,
    crossAttemptTicks,
    crossWaitTicks,
} from '../../actions/cross';
import { type Effect, TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { configId } from '../../lib/packs';
import type { Move } from '../../lib/walk-graph';
import { world, type World } from '../world';

const tile = (x: number, z: number, level = 0) => ({ level, x, z });
const STAND = { x: 2461, z: 3381 };
const LANDING = tile(2461, 3385);
/** A scripted loc op move across a gate. */
const gateMove: Move = {
    via: 'scripted',
    act: { kind: 'loc-op', loc: 'gnome_areagate', op: 1 },
    at: tile(2459, 3383),
    landings: [LANDING],
    source: 'gnome_gate.rs2:59',
};
const GATE_ID = configId('loc', 'gnome_areagate')!;
const base = world()
    .player({ at: STAND })
    .loc('Gate', 2459, 3383, { options: ['Open'], id: GATE_ID });

/** Moves the player to `to` from the next tick on. */
const moveTo =
    (to: { x: number; z: number; level?: number }): Effect =>
    s => ({ ...s, player: { ...s.player!, worldX: to.x, worldZ: to.z, level: to.level ?? s.player!.level } });
/** A world change from the next tick on. */
const change =
    (f: (w: World) => World): Effect =>
    s =>
        f(world(s)).build();

/** A choice dialog shown from the next tick on. */
const asks = (options: string[]) => change(w => w.dialog({ options }));
/** Each Open on a loc slips (a fall message) until the `n`th, which lands. */
const fallsUntil = (n: number): TimelineOptions['react'] => {
    let sent = 0;
    return a => {
        if (a.type !== 'interactLoc') return undefined;
        sent++;
        return sent < n ? change(w => w.message('You slip and fall.')) : moveTo(LANDING);
    };
};

async function run(m: Move, first: BotWorldState, opts: TimelineOptions = {}, retry?: () => boolean) {
    const driver = new TimelineDriver([first], opts);
    const r = await interpret(cross(driver, m, retry ? { retry } : {}), { driver });
    if (r.kind !== 'returned') throw new Error(`cross did not return: ${JSON.stringify(r)}`);
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    return { result: r.value, sends, driver };
}
const reactTo =
    (type: BotAction['type'], effect: Effect): TimelineOptions['react'] =>
    a =>
        a.type === type ? effect : undefined;

describe('cross: a stand among the landings', () => {
    // The Lumber Yard fence (gertrudefence) from the north: the row's landings for the stand include the stand itself
    // (the script's busy path leaves the player where the teleport put it), but standing there is no arrival.
    const fence: Move = { ...gateMove, landings: [tile(STAND.x, STAND.z), LANDING] };

    test('the tile the attempt started on is no landing: the wait goes on until the bot has crossed', async () => {
        const driver = new TimelineDriver(base.series(8, (w, i) => w.player({ at: i < 4 ? STAND : LANDING })));
        const r = await interpret(cross(driver, fence), { driver });
        if (r.kind !== 'returned') throw new Error('cross did not return');
        expect(r.value).toEqual({ ok: true, at: LANDING, attempts: 1 });
        expect(driver.state().tick).toBeGreaterThanOrEqual(4);
    });

    test('a bot that never leaves the stand is no-move, not crossed', async () => {
        const { result } = await run(fence, base.build());
        expect(result).toMatchObject({ ok: false, reason: 'no-move' });
    });
});

describe('cross: a loc op move', () => {
    test("sends the act's op on the loc found by its config id, and is crossed on a landing", async () => {
        const { result, sends } = await run(gateMove, base.build(), { react: reactTo('interactLoc', moveTo(LANDING)) });
        expect(result).toEqual({ ok: true, at: LANDING, attempts: 1 });
        expect(sends).toEqual([
            { type: 'interactLoc', x: 2459, z: 3383, locId: GATE_ID, optionIndex: 1, reason: 'Open Gate' },
        ]);
    });

    test('a move that never comes is no-move after its wait', async () => {
        const still = await run(gateMove, base.build());
        expect(still.result).toMatchObject({ ok: false, reason: 'no-move' });
        expect(still.driver.state().tick).toBe(crossWaitTicks(gateMove));
    });

    test("a refusal message ends it at once: obstacle.ts's, the can't-reach, a refusal", async () => {
        for (const said of [
            'You can not do that from here.',
            "I can't reach that!",
            'You need an Agility level of 50.',
        ]) {
            const { result, driver } = await run(gateMove, base.build(), {
                react: reactTo(
                    'interactLoc',
                    change(w => w.message(said)),
                ),
            });
            expect(result).toEqual({ ok: false, reason: 'refused', message: expect.stringContaining(said) });
            expect(driver.state().tick).toBe(1);
        }
    });

    test('a refusal-like message after the bot moved off its start does not end the move', async () => {
        const step = tile(2460, 3382);
        const { result, driver } = await run(gateMove, base.build(), {
            react: reactTo(
                'interactLoc',
                change(w => w.player({ at: step }).message("You're already wearing that.")),
            ),
        });
        expect(result).toMatchObject({ ok: false, reason: 'no-move' });
        expect(driver.state().tick).toBe(crossWaitTicks(gateMove));
    });

    test('a fall-like message on a move with no roll does not end it as fell', async () => {
        const { result } = await run(gateMove, base.build(), { react: fallsUntil(2) }, () => true);
        expect(result).toMatchObject({ ok: false, reason: 'no-move' });
    });

    test('no loc in sight, after a scan: no-target, nothing sent', async () => {
        const { result, sends, driver } = await run(gateMove, world().player({ at: STAND }).build());
        expect(result).toMatchObject({ ok: false, reason: 'no-target' });
        expect(sends).toEqual([]);
        expect(driver.commands.some(c => c.type === 'scan')).toBe(true);
    });
});

describe('cross: dialogue choices', () => {
    const POSTER = "Yeah, that poster doesn't scare me!";
    const pass: Move = { ...gateMove, act: { kind: 'loc-op', loc: 'gnome_areagate', op: 1, choices: [POSTER] } };

    test("the row's choice is clicked when shown, and the move goes on", async () => {
        const { result, sends } = await run(pass, base.build(), {
            react: a =>
                a.type === 'interactLoc'
                    ? asks(['No thanks.', POSTER])
                    : a.type === 'clickDialogOption'
                      ? s => moveTo(LANDING)({ ...s, dialog: { isOpen: false, options: [], isWaiting: false } })
                      : undefined,
        });
        expect(result).toMatchObject({ ok: true, at: LANDING });
        expect(sends[1]).toEqual({ type: 'clickDialogOption', optionIndex: 1, reason: POSTER });
    });

    test('a choice the row does not answer is refused with its text, not waited out', async () => {
        const { result, driver } = await run(gateMove, base.build(), {
            react: reactTo('interactLoc', asks(['Sure, I will help.', "Sorry, I'm a bit busy."])),
        });
        expect(result).toEqual({
            ok: false,
            reason: 'refused',
            message: expect.stringContaining("Sure, I will help. / Sorry, I'm a bit busy."),
        });
        expect(driver.state().tick).toBeLessThan(crossWaitTicks(gateMove));
    });
});

describe('cross: teleports', () => {
    test('a talisman used on the ruins: useItemOnLoc with its slot, crossed on the landing', async () => {
        const ruins: Move = {
            via: 'teleport',
            act: { kind: 'item-on-loc', obj: 'air_talisman', loc: 'airtemple_ruined' },
            at: tile(2984, 3291),
            landings: [tile(2841, 4830)],
            source: 'runecraft.rs2:45',
        };
        const id = configId('loc', 'airtemple_ruined')!;
        const at = world()
            .player({ at: { x: 2984, z: 3289 } })
            .inv('Bronze axe')
            .inv('Air talisman')
            .loc('Mysterious ruins', 2984, 3291, { id });
        const { result, sends } = await run(ruins, at.build(), {
            react: reactTo('useItemOnLoc', moveTo(tile(2841, 4830))),
        });
        expect(result).toMatchObject({ ok: true, at: tile(2841, 4830) });
        expect(sends).toEqual([
            {
                type: 'useItemOnLoc',
                itemSlot: 1,
                x: 2984,
                z: 3291,
                locId: id,
                reason: 'use Air talisman on Mysterious ruins',
            },
        ]);
        expect(Items.AIR_TALISMAN).toBe(configId('obj', 'air_talisman')!);
        const without = await run(ruins, world(at.build()).inv('Air talisman', 0).build());
        expect(without.result).toMatchObject({ ok: false, reason: 'no-item' });
        expect(without.sends).toEqual([]);
    });

    test("an npc's op, by its config id; a random landing off the row's list still counts once it has moved far", async () => {
        const wizard: Move = {
            via: 'teleport',
            act: { kind: 'npc-op', npc: 'aubury', op: 4 },
            at: tile(3253, 3402),
            landings: [tile(2911, 4832)],
            source: 'essence_mine.rs2:25',
        };
        const at = world()
            .player({ at: { x: 3253, z: 3400 } })
            .npc('Aubury', 3253, 3402, { id: configId('npc', 'aubury')!, options: ['Talk-to', 'Trade', 'Teleport'] });
        const { result, sends } = await run(wizard, at.build(), {
            react: reactTo('interactNpc', moveTo(tile(2930, 4820))),
        });
        expect(result).toMatchObject({ ok: true, at: tile(2930, 4820) });
        expect(sends[0]).toMatchObject({ type: 'interactNpc', optionIndex: 4 });
    });
});

test("an npc not yet in sight (the client lists a teleport's new area late) is waited for, a few ticks", async () => {
    const lumdo: Move = {
        via: 'teleport',
        act: { kind: 'npc-op', npc: 'mm_lumdo', op: 1 },
        at: tile(2803, 2707),
        landings: [tile(2894, 2726)],
        source: 'mm_lumdo.rs2:11',
    };
    const alone = world().player({ at: { x: 2802, z: 2707 } });
    const shown = alone.npc('Lumdo', 2803, 2707, { id: configId('npc', 'mm_lumdo')!, options: ['Talk-to'] });
    const driver = new TimelineDriver([alone.build(), alone.build(), shown.build()], {
        react: reactTo('interactNpc', moveTo(tile(2894, 2726))),
    });
    const r = await interpret(cross(driver, lumdo), { driver });
    expect(r).toMatchObject({ kind: 'returned', value: { ok: true, at: tile(2894, 2726) } });
    // Never shown: no-target once the wait is out, nothing sent.
    const never = await run(lumdo, alone.build());
    expect(never.result).toMatchObject({ ok: false, reason: 'no-target' });
    expect(never.sends).toEqual([]);
});

test("the wait for a late npc is the attempt's, not the move's: its window counts from the send", async () => {
    const GO = 'Yes please.';
    const lumdo: Move = {
        via: 'teleport',
        act: { kind: 'npc-op', npc: 'mm_lumdo', op: 1, choices: [GO] },
        at: tile(2803, 2707),
        landings: [tile(2894, 2726)],
        source: 'mm_lumdo.rs2:11',
    };
    expect(crossAttemptTicks(lumdo)).toBe(
        crossAttemptTicks({ ...lumdo, act: { kind: 'loc-op', loc: 'gnome_areagate', op: 1 } }) -
            LOC_BACK_TICKS +
            NPC_SIGHT_TICKS,
    );
    const alone = world().player({ at: { x: 2802, z: 2707 } });
    const shown = alone.npc('Lumdo', 2803, 2707, { id: configId('npc', 'mm_lumdo')!, options: ['Talk-to'] });
    const late = NPC_SIGHT_TICKS - 1;
    // Shown on the sight wait's last tick; its choice is answered, and the boat never sails.
    const ticks = [...Array.from({ length: late }, () => alone.build()), shown.build()].map((s, tick) => ({
        ...s,
        tick,
    }));
    const driver = new TimelineDriver(ticks, { react: reactTo('interactNpc', asks(['No thanks.', GO])) });
    const r = await interpret(cross(driver, lumdo), { driver });
    expect(r).toMatchObject({ kind: 'returned', value: { ok: false, reason: 'no-move' } });
    expect(driver.state().tick).toBe(late + crossWaitTicks(lumdo));
    expect(driver.state().tick).toBeLessThanOrEqual(crossAttemptTicks(lumdo));
});

describe('cross: rolled moves', () => {
    const shortcut: Move = {
        ...gateMove,
        via: 'gate',
        roll: { stat: 'agility', low: 50, high: 250, source: 'a.rs2:2', fail: { ticks: 3, damage: 2 } },
    };
    test('a failed roll is tried again while retry holds, and counts its attempts', async () => {
        const { result, sends } = await run(shortcut, base.build(), { react: fallsUntil(3) }, () => true);
        expect(result).toEqual({ ok: true, at: LANDING, attempts: 3 });
        expect(sends).toHaveLength(3);
    });

    test('a failed roll the plan no longer prices as the better way is fell, not tried again', async () => {
        const { result, sends } = await run(shortcut, base.build(), { react: fallsUntil(3) }, () => false);
        expect(result).toMatchObject({ ok: false, reason: 'fell', message: expect.stringMatching(/slip/) });
        expect(sends).toHaveLength(1);
    });

    test('a fall onto the fail tile counts as one without a message; the attempts are bounded', async () => {
        const away = tile(2461, 3378);
        const toBank: Move = { ...shortcut, roll: { ...shortcut.roll!, fail: { ...shortcut.roll!.fail, to: away } } };
        const { result, sends } = await run(
            toBank,
            base.build(),
            { react: reactTo('interactLoc', moveTo(away)) },
            () => true,
        );
        expect(result).toMatchObject({ ok: false, reason: 'fell', message: expect.stringMatching(/fail tile/) });
        expect(sends).toHaveLength(CROSS_MAX_ATTEMPTS);
    });
});

/** The server's answer to a click it threw away. */
const thrownAway = (s: BotWorldState): BotWorldState => {
    const n = (s.opFeedback?.opRejectedCount ?? 0) + 1;
    return {
        ...s,
        opFeedback: {
            mapFlagUnsetCount: n,
            lastMapFlagUnsetTick: s.tick,
            opRejectedCount: n,
            lastOpRejectedTick: s.tick,
        },
    };
};
/** The door is another loc until `tick`, as while somebody passes. */
const swappedUntil =
    (tick: number): Effect =>
    s =>
        s.tick < tick ? { ...s, nearbyLocs: s.nearbyLocs.filter(l => l.id !== GATE_ID) } : s;

/** The first `n` clicks are thrown away as somebody passes (the gate gone for 3 ticks); the next one lands. */
const passedBy = (n: number): TimelineOptions['react'] => {
    let sent = 0;
    return (a, at) => {
        if (a.type !== 'interactLoc') return undefined;
        return ++sent <= n ? s => swappedUntil(at.tick + 4)(thrownAway(s)) : moveTo(LANDING);
    };
};

describe('cross: a click the server throws away', () => {
    test('one, two or three of them: sent again once the gate is back, and crossed', async () => {
        for (const n of [1, 2, DISCARD_RETRIES]) {
            const { result, sends, driver } = await run(gateMove, base.build(), { react: passedBy(n) });
            expect(result).toEqual({ ok: true, at: LANDING, attempts: n + 1 });
            expect(sends).toHaveLength(n + 1);
            // Not the whole wait of each: 1 tick to see it, 3 for the gate.
            expect(driver.state().tick).toBe(4 * n + 1);
        }
    });

    test('every one of them: discarded, which is no refusal, after the retries', async () => {
        const { result, sends } = await run(gateMove, base.build(), { react: passedBy(99) });
        expect(result).toMatchObject({ ok: false, reason: 'discarded', stayed: false });
        expect(sends).toHaveLength(DISCARD_RETRIES + 1);
    });

    test('with the gate still there (the bot held by a script) it waits the attempt out, then sends again', async () => {
        let sent = 0;
        const { result } = await run(gateMove, base.build(), {
            react: a => (a.type === 'interactLoc' ? (++sent === 1 ? thrownAway : moveTo(LANDING)) : undefined),
        });
        expect(result).toMatchObject({ ok: true, attempts: 2 });
    });

    test('no second click where the first may have been taken: coins gone, a dialog, the bot far off', async () => {
        const rich = base.inv('Coins', 100);
        for (const did of [
            change(w => w.inv('Coins', 90)),
            asks(['Yes', 'No thanks']),
            moveTo({ x: STAND.x + 9, z: STAND.z }),
        ]) {
            const { result, sends } = await run(gateMove, rich.build(), {
                react: reactTo('interactLoc', s => did(thrownAway(s))),
            });
            expect(result.ok).toBe(false);
            expect(sends.filter(a => a.type === 'interactLoc')).toHaveLength(1);
        }
    });

    test('a gate left open by somebody is walked through, not clicked', async () => {
        const { result, sends } = await run(gateMove, base.build(), {
            react: a =>
                a.type === 'interactLoc'
                    ? s => swappedUntil(Infinity)(thrownAway(s))
                    : a.type === 'walkTo'
                      ? moveTo(LANDING)
                      : undefined,
        });
        expect(result).toMatchObject({ ok: true, at: LANDING });
        expect(sends.map(a => a.type)).toEqual(['interactLoc', 'walkTo']);
    });

    test("nor where the act's own item is gone; what else changes in the pack or is said does not stop it", async () => {
        const keyed: Move = { ...gateMove, act: { kind: 'item-on-loc', obj: 'dusty_key', loc: 'gnome_areagate' } };
        const held = base
            .inv('Dusty key', 1, { id: configId('obj', 'dusty_key')! })
            .inv('Shrimps', 3)
            .inv('Coins', 5);
        const twice = async (did: Effect) => {
            let sent = 0;
            const r = await run(keyed, held.build(), {
                react: a => {
                    if (a.type !== 'useItemOnLoc') return undefined;
                    return ++sent === 1 ? s => did(thrownAway(s)) : moveTo(LANDING);
                },
            });
            return { ok: r.result.ok, sent };
        };
        expect(await twice(change(w => w.inv('Dusty key', 0)))).toEqual({ ok: false, sent: 1 });
        expect(
            await twice(
                change(w => w.inv('Shrimps', 2).inv('Coins', 9).message('Your Prayer points are running low.')),
            ),
        ).toEqual({ ok: true, sent: 2 });
    });

    test('with the gate in place every time: one more click, and it says so', async () => {
        const { result, sends } = await run(gateMove, base.build(), { react: reactTo('interactLoc', thrownAway) });
        expect(result).toMatchObject({ ok: false, reason: 'discarded', stayed: true });
        expect(sends).toHaveLength(STAYED_RETRIES + 1);
    });

    test('two passers of a door open 6 ticks each are waited for', async () => {
        const driver = new TimelineDriver(
            Array.from({ length: 13 }, (_, i) => swappedUntil(12)(base.tick(i).build())),
            { react: reactTo('interactLoc', moveTo(LANDING)) },
        );
        const r = await interpret(cross(driver, gateMove, {}), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: true } });
    });

    test('a loc the client lists under another id is never taken for gone', async () => {
        const other = world()
            .player({ at: STAND })
            .loc('Gate', 2459, 3383, { options: ['Open'], id: GATE_ID + 1 });
        const { result, sends } = await run(gateMove, other.build(), { react: reactTo('interactLoc', thrownAway) });
        expect(result).toMatchObject({ ok: false, reason: 'discarded' });
        expect(sends.every(a => a.type === 'interactLoc')).toBe(true);
    });

    test('a gate that is letting somebody through when the bot comes is waited for', async () => {
        const driver = new TimelineDriver(
            Array.from({ length: 4 }, (_, i) => swappedUntil(3)(base.tick(i).build())),
            { react: reactTo('interactLoc', moveTo(LANDING)) },
        );
        const r = await interpret(cross(driver, gateMove, {}), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: true, at: LANDING } });
    });

    test('a locked gate that says so is refused at the first click', async () => {
        const { result, sends } = await run(gateMove, base.build(), {
            react: reactTo('interactLoc', s => change(w => w.message('This gate is locked.'))(thrownAway(s))),
        });
        expect(result).toMatchObject({ ok: false, reason: 'refused' });
        expect(sends).toHaveLength(1);
    });

    test('a fall that ends on the far bank, off the landings, is not followed by a jump back', async () => {
        // quest_druidspirit.rs2: from the south bank a fall lands at (3438, 3332), with only a message to tell it by.
        const id = configId('loc', 'druidjump_loc')!;
        const jump: Move = {
            via: 'scripted',
            act: { kind: 'loc-op', loc: 'druidjump_loc', op: 1 },
            at: tile(3440, 3329),
            landings: [tile(3440, 3331)],
            source: 'quest_druidspirit.rs2:30',
        };
        const south = world()
            .player({ at: { x: 3440, z: 3328 } })
            .loc('Bridge', 3440, 3329, { id, options: ['Jump'] });
        const { sends } = await run(jump, south.build(), {
            react: reactTo('interactLoc', s =>
                world(thrownAway(s))
                    .player({ at: { x: 3438, z: 3332 } })
                    .message('You nearly drown in the disgusting swamp.')
                    .build(),
            ),
        });
        expect(sends).toHaveLength(1);
    });

    test('a door that opens as its teleport runs, with a flag and a message, is waited out', async () => {
        // The Zanaris shed door from inside with the staff: out at tick 1, the door gone for 3, in Zanaris at 6.
        const id = configId('loc', 'zanarisdoor')!;
        const zanaris = tile(2452, 4472);
        const shed: Move = {
            via: 'teleport',
            act: { kind: 'loc-op', loc: 'zanarisdoor', op: 1 },
            at: tile(3202, 3169),
            landings: [zanaris],
            source: 'quest_zanaris.rs2',
        };
        const inside = world().player({ at: { x: 3202, z: 3169 } });
        const states = Array.from({ length: 8 }, (_, t) => {
            const at = t >= 6 ? zanaris : { x: t >= 1 ? 3201 : 3202, z: 3169 };
            let w = inside.tick(t).player({ at });
            if (t < 1 || (t >= 4 && t < 6)) w = w.loc('Door', 3202, 3169, { id, options: ['Open'] });
            return t < 1 ? w.build() : thrownAway(w.message('The world starts to shimmer...').build());
        });
        const driver = new TimelineDriver(states);
        const r = await interpret(cross(driver, shed, {}), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: true, attempts: 1 } });
        expect(driver.commands.filter(c => c.type === 'send')).toHaveLength(1);
    });
});
