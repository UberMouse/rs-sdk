// Plan agility-99: from every place a run may be started again, with any food, some phase takes the bot on.
import { describe, expect, test } from 'bun:test';
import { type PlanView } from '../../lib/plan';
import plan from '../../plans/agility-99';

interface Opts {
    x: number;
    z: number;
    food: number;
    agility: number;
    /** Runs of bank-edge so far. */
    banked?: number;
    /** Law runes in the bank. */
    laws?: number;
}
const view = ({ x, z, food, agility, banked = 0, laws = 0 }: Opts): PlanView =>
    ({
        state: { player: { worldX: x, worldZ: z, level: 0 } },
        inv: () => food,
        level: () => agility,
        bank: () => laws,
        runs: (name: string) => (name === 'bank-edge' ? banked : 1),
    }) as unknown as PlanView;

const chosen = (o: Opts) => plan.phases.find(p => p.when?.(view(o)) ?? true)?.name;

const PLACES = {
    draynor: { x: 3092, z: 3243 },
    gnome: { x: 2474, z: 3436 },
    road: { x: 2800, z: 3450 },
    edgeville: { x: 3094, z: 3492 },
    wildPath: { x: 3000, z: 3890 },
    ridge: { x: 2998, z: 3928 },
    door: { x: 2998, z: 3915 },
    compound: { x: 3002, z: 3945 },
    pit: { x: 3005, z: 10357 },
};

describe('plan agility-99', () => {
    test('every place, food and level has a phase', () => {
        const stuck: string[] = [];
        for (const [place, at] of Object.entries(PLACES))
            for (const food of [0, 1, 3, 4, 9, 10, 24])
                for (const agility of [1, 52, 98, 99])
                    for (const banked of [0, 1]) {
                        const o = { ...at, food, agility, banked };
                        const inWild = at.z > 3523;
                        // Done: 99 and out of the Wilderness. Below 52 nothing is meant to stand in it.
                        if (agility >= 99 && !inWild) continue;
                        if (agility < 52 && inWild) continue;
                        if (!chosen(o)) stuck.push(`${place} food ${food} agility ${agility} banked ${banked}`);
                    }
        expect(stuck).toEqual([]);
    });

    test('inside the compound and the pit it laps, whatever the food; elsewhere in the Wilderness it flees when short', () => {
        for (const at of [PLACES.compound, PLACES.pit])
            expect(chosen({ ...at, food: 0, agility: 60 })).toBe('wild-laps');
        for (const at of [PLACES.door, PLACES.wildPath, PLACES.ridge])
            expect(chosen({ ...at, food: 0, agility: 60 })).toBe('leave');
        expect(chosen({ ...PLACES.wildPath, food: 6, agility: 60 })).toBe('enter');
    });

    test('a bot already at 52 skips the gnome course and banks before it walks in', () => {
        expect(chosen({ ...PLACES.edgeville, food: 24, agility: 55 })).toBe('bank-edge');
        expect(chosen({ ...PLACES.draynor, food: 24, agility: 55 })).toBe('to-edge');
        expect(chosen({ ...PLACES.edgeville, food: 24, agility: 55, banked: 1 })).toBe('enter');
    });

    test('the laws banked before the laps are drawn again once out, at 99', () => {
        const out = { food: 10, agility: 99, banked: 1, laws: 57 };
        expect(chosen({ ...PLACES.edgeville, ...out })).toBe('runes-back');
        expect(chosen({ ...PLACES.draynor, ...out })).toBe('to-edge');
        expect(plan.until!(view({ ...PLACES.edgeville, ...out }))).toBe(false);
        expect(plan.until!(view({ ...PLACES.edgeville, ...out, laws: 0 }))).toBe(true);
    });
});
