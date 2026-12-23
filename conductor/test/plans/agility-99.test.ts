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
    /** Items worn. */
    worn?: number;
    free?: number;
    /** Runs of bank-draynor so far. */
    draynor?: number;
}
const view = ({ x, z, food, agility, banked = 0, laws = 0, worn = 0, free = 8, draynor = 1 }: Opts): PlanView =>
    ({
        state: { player: { worldX: x, worldZ: z, level: 0 }, equipment: Array.from({ length: worn }) },
        x,
        z,
        free,
        inv: () => food,
        level: () => agility,
        bank: () => laws,
        runs: (name: string) => (name === 'bank-edge' ? banked : name === 'bank-draynor' ? draynor : 1),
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

    test('what is worn comes off before a bank visit, and never in the Wilderness', () => {
        const worn = { food: 0, worn: 4 };
        expect(chosen({ ...PLACES.draynor, ...worn, agility: 1, draynor: 0 })).toBe('strip');
        expect(chosen({ ...PLACES.draynor, food: 0, agility: 1, draynor: 0 })).toBe('bank-draynor');
        expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55 })).toBe('strip-edge');
        // a slot for each piece, or the pack goes first: the strip is refused short of that
        for (const free of [0, 3]) {
            expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55, free })).toBe('unload-edge');
            expect(chosen({ ...PLACES.draynor, ...worn, agility: 1, draynor: 0, free })).toBe('unload');
        }
        expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55, free: 4 })).toBe('strip-edge');
        expect(chosen({ ...PLACES.edgeville, food: 0, agility: 55 })).toBe('bank-edge');
        expect(chosen({ ...PLACES.compound, ...worn, agility: 60 })).toBe('wild-laps');
        expect(chosen({ ...PLACES.wildPath, ...worn, agility: 60 })).toBe('leave');
    });

    test('the laws banked before the laps are drawn again once out, at 99', () => {
        const out = { food: 10, agility: 99, banked: 1, laws: 57 };
        expect(chosen({ ...PLACES.edgeville, ...out })).toBe('runes-back');
        expect(chosen({ ...PLACES.draynor, ...out })).toBe('to-edge');
        expect(plan.until!(view({ ...PLACES.edgeville, ...out }))).toBe(false);
        expect(plan.until!(view({ ...PLACES.edgeville, ...out, laws: 0 }))).toBe(true);
    });
});

test("the waterfall's ledge is not the gnome course across the river", () => {
    const far = { food: 24, agility: 1 };
    expect(chosen({ x: 2511, z: 3463, ...far })).toBe(chosen({ ...PLACES.road, ...far })!);
    expect(chosen({ x: 2511, z: 3463, ...far })).not.toBe(chosen({ ...PLACES.gnome, ...far }));
});
