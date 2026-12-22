// Buy a steel axe (Bob, Lumbridge) and a fly fishing rod (Gerrant, Port Sarim), then fly fish -> cook -> bank
// at Lumbridge/Varrock East until Fishing 60, Cooking 55 and 50 cooked trout/salmon are banked.
// Needs about 230 coins held (steel axe 200, rod 5, the Al Kharid toll each way); thieving-40 ends with 660 or more. The coins phase is a backstop.
// Starts anywhere: the feathers thieving-40 banked at Al Kharid are taken first.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';
import { BEAT_KEEP, getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs } from '@conductor/plans/lib/tick3-logs';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import thieving from '@conductor/tasks/thieving';

const cooked = /^(trout|salmon)$/i;
const raw = /^raw (trout|salmon)$/i;
const pot = { x: 3232, z: 3238, radius: 5 };
const vbank = place('bank:varrock-east-bank').area(3);
const keep = ['Fly fishing rod', 'Feather', 'Coins', ...BEAT_KEEP];

export default definePlan({
    name: 'tools-food',
    description: 'Buy steel axe + fly rod, then Lumbridge fly fishing -> cook -> Varrock East bank',
    requires: {
        'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5,
        'Fishing 20+': v => v.level('Fishing') >= 20,
        'Cooking 25+': v => v.level('Cooking') >= 25,
    },
    // The feathers come from the bank and are used up: a rerun may hold few, so any count will do. No need for the axe's
    // 200 gp: the fishing goes on without it.
    bankNeeds: [{ item: 'Feather' }],
    until: v =>
        v.level('Fishing') >= 60 &&
        v.level('Cooking') >= 55 &&
        v.inv(cooked) === 0 &&
        (v.bank('Trout') ?? 0) + (v.bank('Salmon') ?? 0) >= 50,
    phases: [
        bankAt(
            'bank-start',
            place('bank:al-kharid-bank').area(3),
            { keep: ['Coins'], take: [upTo('Feather', 155)] },
            v => v.runs('bank-start') === 0 && v.inv('Steel axe') === 0 && v.inv('Fly fishing rod') === 0,
        ),
        buy(
            'buy-axe',
            'Bob',
            { x: 3232, z: 3203 },
            one('Steel axe'),
            v => v.runs('buy-axe') === 0 && v.inv('Steel axe') === 0 && v.inv('Coins') >= 200,
        ),
        // For `tick3`: the knife that spawns beside Bob's, and logs for it while the steel axe is still held.
        getKnife({ x: 3224, z: 3202 }, v => v.inv('Steel axe') > 0),
        beatLogs({ x: 3195, z: 3220, radius: 12, partOf: 'tree:lumbridge-trees:0' }),
        phase(
            thieving,
            { npc: 'Man', area: { x: 3222, z: 3218, radius: 15 } },
            {
                name: 'coins',
                when: v => v.inv('Fly fishing rod') === 0 && v.inv('Coins') < 10 && v.runs('buy-rod') === 0,
                until: v => v.inv('Coins') >= 40,
            },
        ),
        buy(
            'buy-rod',
            'Gerrant',
            { x: 3013, z: 3225 },
            one('Fly fishing rod'),
            v => v.inv('Fly fishing rod') === 0 && v.inv('Coins') >= 5,
        ),
        bankAt(
            'bank-cooked',
            vbank,
            { keep, take: [upTo('Feather', 150)] },
            v => v.inv(cooked) > 0 && v.inv(raw) === 0,
        ),
        phase(
            cooking,
            { food: 'Raw salmon', area: pot, dropBurnt: true },
            { name: 'cook-salmon', when: v => v.inv('Raw salmon') > 0, onFail: 'continue' },
        ),
        phase(
            cooking,
            { food: 'Raw trout', area: pot, dropBurnt: true },
            { name: 'cook-trout', when: v => v.inv('Raw trout') > 0 },
        ),
        phase(
            fishing,
            { method: 'lure', onFull: 'stop', tick3: true, area: { x: 3239, z: 3248, radius: 10 } },
            {
                when: v => v.inv('Fly fishing rod') > 0 && v.inv('Feather') > 0,
            },
        ),
    ],
});
