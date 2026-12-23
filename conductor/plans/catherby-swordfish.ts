// Catherby: buy a harpoon (Harry) -> harpoon tuna/swordfish -> cook at the Catherby range -> bank at Catherby.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, one, upTo, walk, SCARCE } from '@conductor/plans/lib/phases';
import { BEAT_KEEP, BEAT_KNIFE, BEAT_LOG_STOCK, getKnife } from '@conductor/plans/lib/tick3';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';

const cooked = /^(swordfish|tuna|trout|salmon)$/i;
const rawAny = /^raw /i;
const range = place('range:catherby', { near: { x: 2817, z: 3443 } }).area(5);
const bankArea = place('bank:catherby-bank').area(3);

export default definePlan({
    name: 'catherby-swordfish',
    method: 'swordfish-catherby-cook-bank',
    description: 'Harry harpoon -> Catherby harpoon fishing -> range cooking -> Catherby bank',
    until: v =>
        (v.bank('Swordfish') ?? 0) >= 100 &&
        v.level('Fishing') >= 80 &&
        v.level('Cooking') >= 85 &&
        v.inv(cooked) === 0,
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        walk('to-catherby', { x: 2812, z: 3441 }, v => (v.state.player?.worldX ?? 9999) < 2780, undefined, {
            waypoints: [
                { x: 2650, z: 3295 },
                { x: 2725, z: 3485 },
                { x: 2800, z: 3440 },
            ],
        }),
        // For `tick3`: a knife and logs from the bank, else the knife's Catherby spawn. No plain trees grow nearby, so
        // with no Logs banked the fishing goes the normal way.
        bankAt(
            'prep',
            bankArea,
            {
                keep: ['Coins', ...BEAT_KEEP],
                take: [upTo('Coins', 2000), BEAT_KNIFE, BEAT_LOG_STOCK],
            },
            v => v.runs('prep') === 0,
            { optionalItems: ['Knife', 'Logs'] },
        ),
        getKnife({ x: 2820, z: 3450 }, v => v.runs('prep') > 0),
        buy(
            'buy-harpoon',
            'Harry',
            { x: 2834, z: 3445 },
            one('Harpoon'),
            v => v.runs('prep') > 0 && v.inv('Harpoon') === 0 && v.inv('Coins') >= 5,
            undefined,
            SCARCE,
        ),
        bankAt(
            'bank-cooked',
            bankArea,
            {
                keep: ['Harpoon', 'Coins', 'Dusty key', 'Dragonfire shield', 'Excalibur', ...BEAT_KEEP],
                take: [BEAT_LOG_STOCK],
            },
            v => v.inv(cooked) > 0 && v.inv(rawAny) === 0,
            { optionalItems: ['Logs'] },
        ),
        phase(
            cooking,
            { food: 'Raw swordfish', area: range, dropBurnt: true },
            { name: 'cook-swordfish', when: v => v.inv('Raw swordfish') > 0, onFail: 'continue' },
        ),
        phase(
            cooking,
            { food: 'Raw tuna', area: range, dropBurnt: true },
            { name: 'cook-tuna', when: v => v.inv('Raw tuna') > 0 },
        ),
        phase(fishing, { method: 'harpoon', onFull: 'stop', tick3: true, area: { x: 2848, z: 3428, radius: 14 } }),
    ],
});
