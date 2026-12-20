// Crafting 10 -> 99 on Tree Gnome Stronghold flax: pick flax in the field below the stronghold -> spin it into
// bow strings at the wheel on the first floor (2475, 3398) -> bank the strings at the Stronghold south bank ->
// back down the staircase to the field, looping. Run with `--until level:crafting:99`. From anywhere else it
// travels to the stronghold first (a wheel platform start leaves by the staircase in `descend`).
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';
import spinning from '@conductor/tasks/spinning';
import travel from '@conductor/tasks/travel';

type V = { state: { player?: { worldX: number; worldZ: number } | null } };
const far = (v: V) => {
    const p = v.state.player;
    return !p || Math.abs(p.worldX - 2465) > 60 || Math.abs(p.worldZ - 3410) > 60;
};
const WHEEL = { x: 2475, z: 3398, level: 1 };

export default definePlan({
    name: 'flax-gnome-spin',
    method: 'flax-gnome-spin-bank',
    description: 'Gnome Stronghold flax -> bow string -> bank loop (Crafting 10 to 99)',
    phases: [
        phase(travel, { to: { x: 2478, z: 3402 }, tolerance: 6 }, { name: 'to-stronghold', when: v => far(v) }),
        phase(
            spinning,
            { material: 'flax', wheel: WHEEL },
            { name: 'spin-flax', when: v => v.inv('Flax') > 0 && v.full },
        ),
        phase(
            bank,
            { area: place('bank:gnome-stronghold-bank').area(4), depositAllExcept: [] },
            { name: 'bank-strings', when: v => v.inv('Bow string') > 0 && v.inv('Flax') === 0 },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Staircase$',
                option: '^Climb-down$',
                at: { x: 2475, z: 3401, level: 1, tolerance: 2 },
            },
            { name: 'descend', when: v => v.state.player?.level === 1 && !v.full && v.inv('Flax') < 28 },
        ),
        phase(pick, { loc: 'Flax', item: 'Flax', area: { x: 2478, z: 3402, radius: 20 } }),
    ],
});
