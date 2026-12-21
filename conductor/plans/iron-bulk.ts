// Bulk iron smithing: mine a stock of ore (SE Varrock, bank Varrock East) -> smelt at the Al Kharid furnace
// (bank beside it) -> smith kiteshields at Varrock West anvil (bank beside it). Stages follow bank counts.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, one, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';

const anvil = { x: 3188, z: 3421, radius: 5 };
const westBank = place('bank:varrock-west-bank').area(5);
const eastBank = place('bank:varrock-east-bank').area(3);
const akBank = place('bank:al-kharid-bank').area(3);
const furnace = { x: 3272, z: 3185, radius: 4 };
const mine = { x: 3285, z: 3365, radius: 10 };
const keep = ['Adamant pickaxe', 'Coins'];
const N = 81; // ore to bank before smelting
const pick = 'Adamant pickaxe';
const products = /^iron kiteshield$/i;
type V = { state: { player?: { worldX: number; worldZ: number } | null } };
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);
const inAK = (v: V) => {
    const p = v.state.player;
    return !!p && p.worldZ < 3300;
};

const bankOre = (v: { bank: (i: string) => number | undefined }) => v.bank('Iron ore') ?? 0;

export default definePlan({
    name: 'iron-bulk',
    description:
        'Bulk iron: mine N ore into the bank (Varrock East), smelt at Al Kharid, smith kiteshields at Varrock West',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'kiteshield', area: anvil },
            { name: 'smith-kite', when: v => v.inv('Iron bar') >= 3 && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
        ),
        bankAt(
            'bank-west',
            westBank,
            { keep: ['Hammer', 'Coins'], take: [upTo('Iron bar', 24)] },
            v => v.inv(products) > 0 && v.inv('Iron bar') < 3,
        ),
        walk(
            'to-anvil',
            { x: 3188, z: 3425 },
            v => v.inv('Iron bar') >= 3 && v.inv('Hammer') > 0 && far(v, anvil, 8),
            undefined,
            {
                tolerance: 3,
                waypoints: [
                    { x: 3200, z: 3300 },
                    { x: 3180, z: 3350 },
                ],
            },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'iron', area: furnace },
            { name: 'smelt', when: v => v.inv('Iron ore') > 0 && inAK(v) },
        ),
        bankAt(
            'bank-ak',
            akBank,
            { keep: ['Coins'], take: [upTo('Iron ore', 28)] },
            v =>
                (v.inv('Iron bar') > 0 && inAK(v) && v.inv('Hammer') === 0) ||
                (v.inv('Iron ore') === 0 &&
                    v.inv('Iron bar') === 0 &&
                    v.inv('Hammer') === 0 &&
                    v.inv(products) === 0 &&
                    bankOre(v) >= N),
        ),
        bankAt(
            'bank-bars',
            akBank,
            { keep: ['Coins'], take: [...one('Hammer'), upTo('Iron bar', 24)] },
            v =>
                v.runs('bank-ak') > 0 &&
                v.inv('Iron ore') === 0 &&
                v.inv('Iron bar') === 0 &&
                v.inv('Hammer') === 0 &&
                bankOre(v) === 0 &&
                (v.bank('Iron bar') ?? 0) >= 3,
        ),
        bankAt('bank-ore', eastBank, { keep }, v => v.inv('Iron ore') > 0 && !inAK(v)),
        walk('to-bank', { x: 3254, z: 3420 }, v => v.runs('setup') === 0 && far(v, eastBank, 20), undefined, {
            tolerance: 3,
        }),
        bankAt('setup', eastBank, { keep: ['Coins'], take: [upTo(pick, 1)] }, v => v.runs('setup') === 0),
        walk(
            'to-mine',
            { x: 3286, z: 3368 },
            v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && bankOre(v) < N && far(v, mine, 12),
            undefined,
            { tolerance: 4, waypoints: [{ x: 3260, z: 3400 }] },
        ),
        phase(
            mining,
            { rock: 'iron', onFull: 'stop', area: mine },
            {
                name: 'mine',
                when: v => v.inv(pick) > 0 && v.inv('Iron ore') === 0 && bankOre(v) < N && !far(v, mine, 12),
            },
        ),
    ],
});
