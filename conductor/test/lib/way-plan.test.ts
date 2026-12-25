// Who clicks a way's prayer when a run ends, waits a fight out or is got out of one among the dragons: the plan's ways
// (lib/way.ts), the engine's settle (lib/settle-protect.ts), the disengage (lib/epilogue.ts) and the plan's own prayers.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { PRAYERS, prayerIndex } from '../../actions/prayer';
import { protectionAgainst } from '../../lib/epilogue/styles';
import { definePlan, phase } from '../../lib/plan';
import { ESCAPE_PHASE } from '../../lib/plan/escape';
import { PROTECTION_OFF_PHASE } from '../../lib/plan/own-prayers';
import { BLUE_DRAGONS_WAY, wayPrayerAt } from '../../lib/way';
import waitTask from '../../tasks/wait';
import { type React, walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const MAGIC = prayerIndex('Protect from Magic')!;
const MELEE = prayerIndex('Protect from Melee')!;
const AMONG = { x: 2905, z: 9801 };
const BEHIND = { x: 2893, z: 9786 };

interface Scene {
    on?: number[];
    /** Attacked from this tick to that. */
    from?: number;
    until?: number;
    at?: { x: number; z: number };
    /** The tick it stands behind the dragons from. */
    out?: number;
    worn?: string;
}
const scene = ({ on = [], from = 0, until = 40, at = AMONG, out = Infinity, worn }: Scene): BotWorldState[] =>
    Array.from({ length: 200 }, (_, i) => {
        const hit = i >= from && i < until;
        let w = world()
            .tick(i)
            .player({ at: i < out ? at : BEHIND, hp: 90, maxHp: 99, inCombat: hit, lastDamageTick: hit ? i : -1 });
        if (worn) w = w.equipment({ name: worn, id: 1540 });
        if (hit) w = w.npcBeside('Blue dragon', { attacking: true, index: 3 });
        return {
            ...w.build(),
            prayers: { activePrayers: PRAYERS.map((_name, n) => on.includes(n)), prayerPoints: 60, prayerLevel: 89 },
        };
    });
const toggles: React = a =>
    a.type === 'togglePrayer'
        ? s => {
              const flip = !s.prayers.activePrayers[a.prayerIndex];
              const activePrayers = s.prayers.activePrayers.map((v, n) =>
                  n === a.prayerIndex ? flip : v && !(flip && n >= 12),
              );
              return { ...s, prayers: { ...s.prayers, activePrayers } };
          }
        : undefined;
const plan = definePlan({
    name: 'test-plan',
    ways: [BLUE_DRAGONS_WAY],
    until: v => v.runs('second') >= 1,
    phases: [
        phase(waitTask, { ticks: 3 }, { name: 'first', when: v => v.runs('first') < 1 }),
        phase(waitTask, { ticks: 40 }, { name: 'second' }),
    ],
});
/** `toggles`, landing `lag` ticks after they are sent. */
const late =
    (lag: number): React =>
    (a, s) => {
        const now = toggles(a, s);
        return now && (st => (st.tick < s.tick + lag ? { ...st } : now(st)));
    };
const go = async (s: Scene, stuck = true, lag = 1, first = 3) => {
    const r = await simulatePlan(
        { ...plan, phases: [{ ...plan.phases[0]!, params: { ticks: first } }, plan.phases[1]!] },
        {
            timeline: scene(s),
            react: walking(late(lag), () => stuck),
        },
    );
    const clicks = r.driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'togglePrayer' ? [c.action.reason!] : [],
    );
    const on = PRAYERS.filter((_, i) => r.driver.state().prayers.activePrayers[i]);
    return { ...r, clicks, on, ran: r.runs.map(x => x.phase) };
};

describe("a way's prayer has one clicker at a time", () => {
    test('the wait for a fight to end among the dragons flicks it, and leaves it on for the next walk', async () => {
        const r = await go({ from: 2 });
        expect(r.ran).toEqual(['first', 'second']);
        expect(new Set(r.clicks)).not.toContain('Protect from Melee on');
        // Flicked: off and on again, all through the wait.
        expect(r.clicks.length).toBeGreaterThan(10);
        expect(r.on).toEqual(['Protect from Magic']);
    });

    test('carried behind them while the fight goes on, the bite is prayed against and the way clicks nothing', async () => {
        const r = await go({ on: [MAGIC], from: 2, out: 4 });
        expect(r.clicks).toContain('Protect from Melee on');
        expect(r.clicks).not.toContain('Protect from Magic off');
    });

    test('an escape among the dragons prays against the fire, not the bite, and one click does it', async () => {
        const r = await go({ until: 20 });
        expect(r.ran.slice(0, 3)).toEqual(['first', ESCAPE_PHASE, 'first']);
        expect(r.clicks).toEqual(['Protect from Magic on']);
        expect(r.on).toEqual(['Protect from Magic']);
    });

    test('one that began with it on has it off again behind the dragons', async () => {
        const r = await go({ on: [MAGIC], until: 12 }, false);
        expect(wayPrayerAt(r.driver.state())).toBeNull();
        expect(r.ran).toContain(ESCAPE_PHASE);
        expect(r.on).toEqual([]);
        expect(r.clicks.filter(c => c === 'Protect from Magic on')).toEqual([]);
    });

    test('nothing switches it off between two phases in the stretch', async () => {
        const r = await go({ from: 500, until: 500 });
        expect(r.ran).not.toContain(PROTECTION_OFF_PHASE);
        expect(r.clicks).toEqual(['Protect from Magic on']);
    });

    test('a run that ends with its click still landing leaves it alone, and so does the next', async () => {
        for (const lag of [1, 2, 3])
            for (const first of [1, 2, 3, 4]) {
                const r = await go({ from: 500, until: 500 }, true, lag, first);
                expect([lag, first, r.clicks]).toEqual([lag, first, ['Protect from Magic on']]);
                expect(r.on).toEqual(['Protect from Magic']);
            }
    });

    test('with the shield worn the bite is prayed against, and outside the stretch too', () => {
        const [bare] = scene({});
        expect(protectionAgainst(bare!)).toBe(MAGIC);
        const [shield] = scene({ worn: 'Dragonfire shield' });
        expect(wayPrayerAt(shield!)).toBeNull();
        expect(protectionAgainst(shield!)).toBe(MELEE);
        const [outside] = scene({ at: { x: 2872, z: 9780 } });
        expect(protectionAgainst(outside!)).toBe(MELEE);
    });
});
