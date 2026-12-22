// Fishing and Cooking 99 together: 3-tick fly fishing on the Lumbridge river, each load cooked on the fire beside it.
// The catch past what Cooking needs is dropped; the last loads are banked as cooked food for quests. Starts anywhere
// with coins banked. A beat costs 3 ticks a roll and a cook 3 ticks a fish; neither can run during the other
// (learnings/fishing.md).
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';
import { BEAT_KEEP, getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs } from '@conductor/plans/lib/tick3-logs';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import items from '@conductor/tasks/items';
import shop from '@conductor/tasks/shop';

/** Fish caught from Fishing 20 to 99 are about 680; one feather each, and some spare. */
const FEATHERS = 750;
/** Cooked trout and salmon banked for the quests. */
const QUEST_FISH = 150;
/** From this Cooking level a load is banked rather than dropped, until the quest fish are in: few burn. */
const BANK_FROM = 80;
/** Shrimps that reach Cooking 15 from 1 even with half of them burnt. */
const SHRIMPS = 8;
const river = { x: 3239, z: 3248, radius: 10 };
const fire = { x: 3245, z: 3246, radius: 3 };
const draynorNet = { x: 3086, z: 3227, radius: 2 };
const keep = ['Fly fishing rod', 'Feather', 'Coins', 'Small fishing net', ...BEAT_KEEP, 'Bronze axe'];

/**
 * Fishing under 20 cannot lure, and Cooking under 15 cannot cook a trout: shrimps give both, also to an account that
 * starts here at Fishing 74 (Sea Slug).
 */
const needsNet = (v: PlanView) =>
    v.level('Fishing') < 20 || (v.level('Cooking') < 15 && v.inv(/^raw (shrimps|anchovies)$/i) < SHRIMPS);
const fishingDone = (v: PlanView) => v.level('Fishing') >= 99;
const cookingDone = (v: PlanView) => v.level('Cooking') >= 99;
const banked = (v: PlanView) => (v.bank('Trout') ?? 0) + (v.bank('Salmon') ?? 0);
const raw = (v: PlanView) => v.inv(/^raw (shrimps|anchovies|trout|salmon)$/i);
const cooked = (v: PlanView) => v.inv(/^(trout|salmon)$/i);
const wantBank = (v: PlanView) => v.level('Cooking') >= BANK_FROM && banked(v) < QUEST_FISH;
/** The rod and enough feathers for what is left to catch. */
const equipped = (v: PlanView) => v.inv('Fly fishing rod') > 0 && v.inv('Feather') > 0;

const cook = (name: string, food: string, level: number) =>
    phase(
        cooking,
        { food, area: fire, dropBurnt: true },
        { name, when: v => !cookingDone(v) && v.level('Cooking') >= level && v.inv(food) > 0, onFail: 'continue' },
    );
const dropOf = (name: string, item: string, when: (v: PlanView) => boolean) =>
    phase(items, v => ({ drop: [{ item: `^${item}$`, count: Math.max(1, v.inv(item)) }] }), {
        name,
        when: v => v.inv(item) > 0 && when(v),
        onFail: 'continue',
    });

export default definePlan({
    name: 'fly-99',
    description:
        'Buy a fly rod and feathers, net shrimps to Fishing 20, then 3-tick fly fish and cook at Lumbridge to 99 in both',
    until: v => fishingDone(v) && cookingDone(v) && banked(v) >= QUEST_FISH,
    bankNeeds: [{ item: 'Coins' }],
    phases: [
        bankAt(
            'bank-start',
            place('bank:ardougne-south-bank').area(3),
            {
                keep,
                take: [upTo('Coins', 15_000), upTo('Small fishing net', 1), upTo('Bronze axe', 1)],
            },
            v => v.runs('bank-start') === 0 && v.inv('Fly fishing rod') === 0,
            { optionalItems: ['Small fishing net', 'Bronze axe'] },
        ),
        buy('buy-rod', 'Gerrant', { x: 3013, z: 3225 }, one('Fly fishing rod'), v => v.inv('Fly fishing rod') === 0),
        phase(
            shop,
            v => ({
                npc: 'Gerrant',
                at: { x: 3013, z: 3225 },
                buy: [{ item: 'Feather', count: Math.max(1, FEATHERS - v.inv('Feather')) }],
            }),
            { name: 'buy-feathers', when: v => !fishingDone(v) && v.inv('Feather') === 0, obtains: ['Feather'] },
        ),
        phase(
            fishing,
            { method: 'net', onFull: 'stop', area: draynorNet },
            {
                name: 'net',
                when: v => needsNet(v) && !v.full,
                until: v => !needsNet(v),
            },
        ),
        // For `tick3`: the knife that spawns in Lumbridge, and logs for it.
        getKnife({ x: 3224, z: 3202 }, v => !needsNet(v) && !fishingDone(v)),
        beatLogs({ x: 3195, z: 3220, radius: 12 }, v => !fishingDone(v)),
        cook('cook-shrimps', 'Raw shrimps', 1),
        cook('cook-anchovies', 'Raw anchovies', 1),
        cook('cook-salmon', 'Raw salmon', 25),
        cook('cook-trout', 'Raw trout', 15),
        bankAt(
            'bank-quest-fish',
            place('bank:al-kharid-bank').area(3),
            { keep },
            v => wantBank(v) && raw(v) === 0 && cooked(v) > 0 && (v.full || banked(v) + cooked(v) >= QUEST_FISH),
        ),
        // What is not eaten by a quest: everything cooked once the bank holds enough, and every raw fish no level or
        // fire is left for.
        dropOf('drop-shrimps', 'Shrimps', () => true),
        dropOf('drop-anchovies', 'Anchovies', () => true),
        dropOf('drop-raw-salmon', 'Raw salmon', v => !cookingDone(v) && v.level('Cooking') < 25),
        dropOf('drop-trout', 'Trout', v => !wantBank(v)),
        dropOf('drop-salmon', 'Salmon', v => !wantBank(v)),
        phase(
            fishing,
            v => ({
                method: 'lure' as const,
                area: river,
                tick3: true,
                // With Cooking done and the quest fish in, nothing caught is wanted.
                onFull: cookingDone(v) && !wantBank(v) ? ('drop' as const) : ('stop' as const),
            }),
            { name: 'lure', when: v => equipped(v) && !fishingDone(v) && !v.full },
        ),
        // Fishing 99 with Cooking or the quest fish still short: nothing more is caught.
        phase(
            fishing,
            { method: 'lure', area: river, onFull: 'stop', tick3: true },
            { name: 'lure-for-cooking', when: v => equipped(v) && fishingDone(v) && !v.full },
        ),
    ],
});
