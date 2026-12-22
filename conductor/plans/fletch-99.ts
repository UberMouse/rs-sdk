// `fletchTo(level, name)` ends at another level (plans/fletch-arrows.ts takes its willows for what its arrows fall short of).
// Fletching 1 -> 99 (99 = ~998k XP on this server's level table; 40 = 15.8k).
// Kit: any axe and a Knife, fetched from the bank at the start when the pack lacks them (no knife phase: a bot with
// neither in the bank is not this plan's start).
// 1 -> 40: Lumbridge trees -> arrow shafts (187.5 XP/log, stack).
// 40 -> 99: Seers willows -> Willow longbow -> strung on the run to the bank (`carry`), 12 per trip, strings from the Seers bank; when the
// bank holds < 12 strings, a flax trip (flax until full -> strings) refills it. Slots at Seers: Knife + Steel axe + 1 log (tick3)
// + 12 strings + 12 willow logs = 27.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, stairs, upTo, walk } from '@conductor/plans/lib/phases';
import { beatLogs } from '@conductor/plans/lib/tick3-logs';
import { idCount, nearSpot } from '@conductor/plans/lib/view';
import fletching, { stringing } from '@conductor/tasks/fletching';
import pick from '@conductor/tasks/pick';
import spinning from '@conductor/tasks/spinning';
import woodcutting from '@conductor/tasks/woodcutting';

const WILLOW_LONGBOW_UNSTRUNG = 58;
const PAIRS = 12;
const SEERS_BANK = { x: 2727, z: 3494, radius: 3, level: 0 };
const unstrung = (v: PlanView) => idCount(v, WILLOW_LONGBOW_UNSTRUNG);
const far = (v: PlanView) => !nearSpot(v, { x: 2740, z: 3470 }, 80);
// One plain log stays in the pack for the willows' `tick3`: every Seers bank trip deposits what there is and takes one.
const BEAT_LOG = upTo('Logs', 1);
const STRINGS = { keep: ['Knife', 'Steel axe'], take: [upTo('Steel axe', 1), upTo('Bow string', PAIRS), BEAT_LOG] };

export const fletchTo = (level: number, name: string) =>
    definePlan({
        name,
        description:
            level > 40
                ? `Fletching to ${level}: Lumbridge arrow shafts to 40, then Seers willow longbows (strung, flax refills)`
                : `Fletching to ${level}: Lumbridge arrow shafts`,
        until: v => v.level('fletching') >= level,
        kit: [{ item: /^(bronze|iron|steel|black|mithril) axe$/i, label: 'axe' }, { item: 'Knife' }],
        bankNeeds: [{ item: 'Steel axe' }],
        requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
        phases: [
            stairs('descend', '^Staircase$', '^Climb-down$', at(2475, 3401, 2, 1), v => v.state.player?.level === 1),
            // ---- 40+: Seers
            walk('to-seers', { x: 2743, z: 3445 }, v => v.level('fletching') >= 40 && far(v), undefined, {
                tolerance: 6,
            }),
            bankAt(
                'get-knife',
                SEERS_BANK,
                { keep: ['Steel axe', 'Bow string'], take: [upTo('Knife', 1), upTo('Willow logs', PAIRS), BEAT_LOG] },
                v => v.level('fletching') >= 40 && v.inv('Knife') === 0 && !far(v),
                { optionalItems: ['Logs'] },
            ),
            phase(
                fletching,
                { product: 'long bow', logs: 'Willow logs', batch: 10 },
                {
                    name: 'cut',
                    when: v => v.level('fletching') >= 40 && v.inv('Willow logs') > 0 && v.inv('Bow string') > 0,
                },
            ),
            phase(
                spinning,
                { material: 'flax', wheel: { x: 2711, z: 3471, level: 1 } },
                {
                    name: 'spin',
                    obtains: ['Bow string'],
                    when: v => v.level('fletching') >= 40 && v.inv('Flax') > 0 && v.full,
                },
            ),
            bankAt(
                'bank-strings',
                SEERS_BANK,
                STRINGS,
                v => v.level('fletching') >= 40 && v.inv('Bow string') > PAIRS && v.inv('Flax') === 0,
                { optionalItems: ['Logs'] },
            ),
            bankAt(
                'bank-and-fetch',
                SEERS_BANK,
                STRINGS,
                v =>
                    v.level('fletching') >= 40 &&
                    v.inv('Flax') === 0 &&
                    (v.inv('Steel axe') === 0 ||
                        (v.inv('Willow logs') === 0 && unstrung(v) > 0) ||
                        (v.inv('Bow string') < PAIRS &&
                            (v.runs('bank-and-fetch') === 0 ||
                                (v.bank('Bow string') ?? 0) >= PAIRS ||
                                v.inv('Willow logs') > 0))),
                { carry: stringing('long bow', 'Willow logs'), optionalItems: ['Logs'] },
            ),
            phase(
                pick,
                { loc: 'Flax', item: 'Flax', area: { x: 2743, z: 3445, radius: 10 } },
                {
                    name: 'flax',
                    when: v =>
                        v.level('fletching') >= 40 &&
                        v.inv('Steel axe') > 0 &&
                        v.inv('Bow string') < PAIRS &&
                        v.inv('Willow logs') === 0,
                },
            ),
            beatLogs(
                { x: 2723, z: 3487, radius: 12, partOf: 'tree:seers-village:1' },
                v => v.level('fletching') >= 40 && v.inv('Bow string') >= PAIRS && v.inv('Willow logs') === 0,
                1,
            ),
            phase(
                woodcutting,
                { tree: 'willow', onFull: 'stop', tick3: true, area: { x: 2711, z: 3509, radius: 9, level: 0 } },
                {
                    name: 'chop',
                    when: v => v.level('fletching') >= 40 && v.inv('Steel axe') > 0 && v.inv('Bow string') >= PAIRS,
                    until: v => v.inv('Willow logs') >= PAIRS,
                    obtains: ['Willow logs'],
                },
            ),
            // ---- 1-40: axe from the Al Kharid bank first (the Draynor jail guards aggro on the walk east)
            bankAt(
                'bank-axe',
                { x: 3269, z: 3167, radius: 3, level: 0 },
                { keep: ['Knife', 'Steel axe', 'Swordfish'], take: [upTo('Steel axe', 1)] },
                v => v.level('fletching') < 40 && v.inv('Steel axe') === 0 && v.worn('Steel axe') === 0,
            ),
            // ---- 1-40: Lumbridge shafts
            phase(
                fletching,
                { product: 'arrow shaft', logs: 'Logs' },
                { name: 'shafts', when: v => v.level('fletching') < 40 && v.inv('Logs') > 0 && v.inv('Knife') > 0 },
            ),
            phase(
                woodcutting,
                { tree: 'tree', onFull: 'stop', area: { x: 3195, z: 3220, radius: 12 } },
                {
                    name: 'chop-lumbridge',
                    leftOut: [
                        {
                            site: 'tree:lumbridge-trees:0',
                            reason: '10 trees feed one chopper; the rest of the wood is farther out',
                        },
                    ],
                    when: v => v.level('fletching') < 40,
                },
            ),
        ],
    });

export default fletchTo(99, 'fletch-99');
