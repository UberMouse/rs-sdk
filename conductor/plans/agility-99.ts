// Draynor bank (stash tools/logs) -> travel to Gnome course -> laps to 52 -> travel to Edgeville, bank swordfish/tuna -> Wilderness course laps to 99.
import { definePlan, phase } from '@conductor/lib/plan';
import agility from '@conductor/tasks/agility';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';

const FOOD = /^(swordfish|tuna)$/i;
const DOOR = { x: 2998, z: 3915 };
const EDGEVILLE = { x: 3094, z: 3492 };
type V = {
    inv: (i: RegExp | string) => number;
    level: (s: string) => number;
    runs: (p: string) => number;
    state: { player?: { worldX: number; worldZ: number } | null };
};
const food = (v: V) => v.inv(FOOD);
const pos = (v: V) => v.state.player;
const atGnome = (v: V) => {
    const p = pos(v);
    return !!p && Math.abs(p.worldX - 2474) <= 40 && Math.abs(p.worldZ - 3436) <= 40;
};
const atWild = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ >= 3880 && p.worldX >= 2985 && p.worldX <= 3012;
};
const inWild = (v: V) => {
    const p = pos(v);
    return !!p && p.worldZ > 3523;
};
const nearEdge = (v: V) => {
    const p = pos(v);
    return !!p && Math.abs(p.worldX - 3094) <= 15 && Math.abs(p.worldZ - 3492) <= 15;
};
const low = (v: V) => v.level('Agility') < 52;

export default definePlan({
    name: 'agility-99',
    bankNeeds: [
        { item: /^(swordfish|tuna)$/i, count: 12, label: 'Swordfish or Tuna (12 covered the Wilderness laps 52-99)' },
    ],
    description:
        'Agility 1 -> 99: gnome course to 52, then Wilderness course with swordfish/tuna, banking at Edgeville',
    until: v => v.level('Agility') >= 99,
    phases: [
        phase(
            agility,
            { course: 'wilderness', minFood: 4 },
            { name: 'wild-laps', when: v => !low(v) && atWild(v) && food(v) >= 4 },
        ),
        phase(
            travel,
            { to: EDGEVILLE, wilderness: true, minFood: 1, tolerance: 6 },
            { name: 'leave', when: v => !low(v) && inWild(v) && food(v) < 4 },
        ),
        phase(
            travel,
            { to: DOOR, wilderness: true, minFood: 3, tolerance: 2 },
            { name: 'enter', when: v => !low(v) && !inWild(v) && food(v) >= 10 },
        ),
        phase(
            bank,
            {
                area: { x: 3094, z: 3492, radius: 5 },
                depositAllExcept: ['Swordfish', 'Tuna'],
                withdraw: [{ item: 'Swordfish', count: 28, upTo: true }],
            },
            { name: 'bank-edge', when: v => !low(v) && !inWild(v) && food(v) < 10 && nearEdge(v) },
        ),
        phase(
            travel,
            { to: EDGEVILLE, tolerance: 4 },
            { name: 'to-edge', when: v => !low(v) && !inWild(v) && food(v) < 10 && !nearEdge(v) },
        ),
        phase(
            agility,
            { course: 'gnome' },
            { name: 'gnome-laps', when: v => low(v) && atGnome(v), until: v => !low(v) },
        ),
        phase(
            travel,
            { to: { x: 2474, z: 3436 } },
            { name: 'to-gnome', when: v => low(v) && !atGnome(v) && v.runs('bank-draynor') > 0 },
        ),
        phase(
            bank,
            { area: { x: 3092, z: 3243, radius: 5 }, depositAllExcept: [] },
            { name: 'bank-draynor', when: v => low(v) && v.runs('bank-draynor') === 0 },
        ),
    ],
});
