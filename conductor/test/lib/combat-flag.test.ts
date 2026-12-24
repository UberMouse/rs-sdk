import { describe, expect, test } from 'bun:test';
import { COMBAT_FLAG_TICKS, settleCombatFlags } from '@conductor/lib/combat-flag';
import { isAttacked } from '@conductor/lib/interrupts';
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { world } from '../world';

/** The lite client's window after a hit: 400 cycles of 20 ms. */
const WINDOW_MS = 400 * 20;

/** `s` with its NPCs, which the builders give no hit tick, patched. */
const npcs = (s: BotWorldState, patch: Partial<NearbyNpc>): BotWorldState => ({
    ...s,
    nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, ...patch })),
});

/** The state `ticks` after a hit at tick 100, as the lite client publishes it on a `tickMs` server. */
const after = (ticks: number, tickMs: number) => {
    const up = ticks * tickMs < WINDOW_MS;
    const s = world()
        .tick(100 + ticks)
        .player({ inCombat: up, lastDamageTick: 100 })
        .npc('Goblin', 3223, 3218, { inCombat: up, ...(up && { healthPercent: 50 }) })
        .build();
    return npcs(s, { lastCombatTick: 100 });
};

describe.each([50, 100, 200, 400])('the combat flag on a %i ms server', tickMs => {
    const settled = Array.from({ length: 200 }, (_, t) => settleCombatFlags(after(t, tickMs)));

    test(`the player flag ends by itself at 20 ticks at 400 ms, at ${COMBAT_FLAG_TICKS} on a faster server`, () => {
        const last = settled.findLastIndex(s => s.player!.combat.inCombat);
        expect(last).toBe(tickMs === 400 ? WINDOW_MS / 400 - 1 : COMBAT_FLAG_TICKS);
    });

    test("an NPC's inCombat and health end with it", () => {
        const npc = settled[COMBAT_FLAG_TICKS + 1]!.nearbyNpcs[0]!;
        expect(npc).toMatchObject({ inCombat: false, healthPercent: null, hp: null });
    });

    test('never cleared while the 400 ms server would still show it', () => {
        for (let t = 0; t * 400 < WINDOW_MS; t++) {
            expect(settled[t]!.player!.combat.inCombat).toBe(t * tickMs < WINDOW_MS);
            expect(settled[t]!.nearbyNpcs[0]!.inCombat).toBe(t * tickMs < WINDOW_MS);
        }
    });
});

describe('what the flag is left to', () => {
    const late = world().tick(300);
    const stale = late.player({ inCombat: true, lastDamageTick: 100 });

    test('a target keeps it: the client corroborates the facing itself', () => {
        const s = stale.build();
        const facing: BotWorldState = {
            ...s,
            player: { ...s.player!, combat: { ...s.player!.combat, targetType: 'npc', targetIndex: 1 } },
        };
        expect(settleCombatFlags(facing)).toBe(facing);
    });

    test('a flag with no hit seen, or a hit from another login, stays', () => {
        for (const lastDamageTick of [-1, 400]) {
            const s = late.player({ inCombat: true, lastDamageTick }).build();
            expect(settleCombatFlags(s)).toBe(s);
        }
    });

    test('an NPC facing someone stays in combat', () => {
        const s = npcs(late.npc('Goblin', 3223, 3218, { attacking: true }).build(), { lastCombatTick: 100 });
        expect(settleCombatFlags(s)).toBe(s);
    });

    test('a hit 28 ticks old, the longest the client can go without recording one, clears nothing', () => {
        const npc = late.npc('Goblin', 3223, 3218, { inCombat: true, healthPercent: 50 });
        const s = npcs(npc.player({ inCombat: true, lastDamageTick: 272 }).build(), { lastCombatTick: 272 });
        expect(settleCombatFlags(s)).toBe(s);
    });

    test('a bot hit again reads as attacked', () => {
        const s = late.player({ inCombat: true, lastDamageTick: 298 }).build();
        expect(isAttacked(settleCombatFlags(s))).toBe(true);
    });
});

// magread2, 2026-12-24T19-24-52: the last hit at 62, dead at 69, and the bank's open at 70 refused for a fight in Lumbridge
test('a respawn ends the fight: only a hit taken since counts', () => {
    const dead = world().tick(69).message('Oh dear you are dead!').tick(70);
    const hitAt = (tick: number) => isAttacked(dead.player({ inCombat: true, lastDamageTick: tick }).build());
    expect([hitAt(62), hitAt(70)]).toEqual([false, true]);
});
