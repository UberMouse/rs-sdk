// Crafting 1 -> 80: Khazard shears -> shear sheep north of Ardougne -> spin wool at the Gnome Stronghold wheel
// (to Crafting 10), then pick Stronghold flax -> spin bow strings -> bank them at the Stronghold bank, looping.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { owned } from '@conductor/plans/lib/ironman';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { PICK_GRASS } from '@conductor/plans/plague-kit';
import { at, bankAt, buy, F, one, stairs, upTo, walk } from '@conductor/plans/lib/phases';
import { begun, lvl, nearSpot, px } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';
import pickup from '@conductor/tasks/pickup';
import spinning from '@conductor/tasks/spinning';

const far = (v: PlanView) => !nearSpot(v, { x: 2465, z: 3410 }, 60);
// shear1 and shear2 are one phase listed twice (each with its own fail count), so one factory builds both.
const shear = (name: string) =>
    phase(
        interact,
        {
            target: 'npc',
            name: '^Sheep$',
            use: { item: '^Shears$' },
            npcId: 43,
            expect: 'you get some wool',
            at: { x: 2653, z: 3367, tolerance: 2 },
        },
        { name, ...F(15), when: v => v.inv('Shears') > 0 && v.inv('Wool') < 18 && v.level('Crafting') < 10 },
    );
/** Between Port Sarim, where the ferry lands, and the grass on the coast west of it. */
const fromFerry = (v: PlanView) => nearSpot(v, { x: 2970, z: 3260 }, 110);
const runes = (v: PlanView) => TELEPORT_KIT.some(rune => v.inv(rune) > 0);
const WHEEL = { x: 2475, z: 3398, level: 1 };

export default definePlan({
    name: 'crafting80',
    // Port Sarim to Ardougne by Camelot: 128 ticks for 354 walked.
    description: 'Wool to Crafting 10, then Gnome Stronghold flax -> bow string -> bank loop',
    // The shears are bought when none are banked or held; the shop refuses a bot with no coins.
    kit: [{ item: 'Coins', count: 10 }],
    phases: [
        stairs(
            'tower-down',
            '^Staircase$',
            '^Climb-down$',
            at(3104, 3160, 3, 1),
            v => lvl(v) > 0 && px(v) > 3050 && px(v) < 3150,
            { onFail: 'retry', maxFails: 3 },
        ),
        walk(
            'to-stronghold',
            { x: 2478, z: 3402 },
            v => far(v) && (v.level('Crafting') >= 10 || v.inv('Wool') >= 18),
            undefined,
            { tolerance: 6 },
        ),
        phase(
            spinning,
            { material: 'wool', wheel: WHEEL },
            { name: 'spin-wool', when: v => v.inv('Wool') >= 18 && v.level('Crafting') < 10 },
        ),
        phase(
            spinning,
            { material: 'flax', wheel: WHEEL },
            { name: 'spin-flax', when: v => v.inv('Flax') > 0 && v.full && v.level('Crafting') >= 10 },
        ),
        bankAt(
            'bank-strings',
            place('bank:gnome-stronghold-bank').area(4),
            { keep: [] },
            // and the runes before the first load, for their slots: the bank is on the wheel's floor
            v => (v.inv('Bow string') > 0 || (v.level('Crafting') >= 10 && runes(v))) && v.inv('Flax') === 0,
        ),
        stairs(
            'descend',
            '^Staircase$',
            '^Climb-down$',
            at(2475, 3401, 2, 1),
            // The wheel floor only: the bank is upstairs too, and from there the walk to the field takes its own stairs.
            v =>
                v.state.player?.level === 1 &&
                nearSpot(v, WHEEL, 10) &&
                ((v.inv('Shears') > 0 && v.inv('Wool') < 18 && v.level('Crafting') < 10) ||
                    (v.level('Crafting') >= 10 && !v.full && v.inv('Flax') < 28)),
        ),
        // Plague City's one Snape grass, near the ferry's landing. The Hobgoblins there are left by get-shears' teleport, so
        // the fight is not waited out (51 ticks). Failed, it is left to plague-kit.
        phase(
            pickup,
            { ...PICK_GRASS, leaveAtOnce: true },
            {
                name: 'plague-grass',
                when: v =>
                    fromFerry(v) &&
                    v.level('Crafting') < 10 &&
                    !begun(v, 'elena') &&
                    owned(v, 'Snape grass') === 0 &&
                    v.runs('plague-grass') === 0,
                onFail: 'continue',
            },
        ),
        bankAt(
            'get-shears',
            place('bank:ardougne-south-bank').area(5),
            // the runes stay in for the way to Falador, should Khazard's Shears be sold; `bank-strings` puts them away
            { keep: [...TELEPORT_KIT], take: [upTo('Shears', 1), upTo('Wool', 5), upTo('Coins', 200)] },
            v => v.inv('Shears') === 0 && v.runs('get-shears') === 0 && v.inv('Wool') < 18 && v.level('Crafting') < 10,
        ),
        // from Khazard's shop on foot, where a cast would spend a Law rune for a few ticks; from Falador's by Camelot
        ...[false, true].map(east =>
            walk(
                east ? 'to-sheep-east' : 'to-sheep',
                { x: 2653, z: 3368 },
                v =>
                    px(v) > 2880 === east &&
                    !nearSpot(v, { x: 2650, z: 3372 }, 30) &&
                    v.inv('Shears') > 0 &&
                    v.inv('Wool') < 18 &&
                    v.level('Crafting') < 10,
                east ? undefined : { spells: false },
                { tolerance: 2 },
            ),
        ),
        shear('shear1'),
        shear('shear2'),
        buy(
            'buy-shears',
            'Shop keeper',
            { x: 2641, z: 3171 },
            one('Shears'),
            v => v.inv('Shears') === 0 && v.inv('Wool') < 18 && v.level('Crafting') < 10,
            { obtains: ['Shears'] },
        ),
        phase(
            pick,
            { loc: 'Flax', item: 'Flax', area: { x: 2478, z: 3402, radius: 20, level: 0 } },
            { when: v => v.level('Crafting') >= 10 },
        ),
    ],
});
