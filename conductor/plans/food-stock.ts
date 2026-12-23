// Catherby: cook the raw fish the bank holds, then harpoon fishing -> range cooking -> bank cooked fish until the banked
// ones heal N HP (lib/food.ts: every fish counts, whatever kind).
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankHp, FISH, fishPattern, packFish, takeFish } from '@conductor/lib/food';
import { IRONMAN_HP } from '@conductor/plans/lib/ironman';
import { bankAt, buy, one, upTo, walk } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import { BEAT_KEEP, BEAT_KNIFE, BEAT_LOG_STOCK, getKnife } from '@conductor/plans/lib/tick3';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import pickup from '@conductor/tasks/pickup';
import type { PlanView } from '@conductor/lib/plan';
import { TROUT } from '@conductor/plans/lib/named';

const cooked = fishPattern();
const rawAny = /^raw /i;
const range = place('range:catherby', { near: { x: 2817, z: 3443 } }).area(5);
const bankArea = place('bank:catherby-bank').area(3);
const POT = 'Lobster pot';
const KEEP = ['Harpoon', POT, 'Coins', ...BEAT_KEEP];
const HARRY = { x: 2836, z: 3441 };
/** The Fishing Guild's own Harpoon, 223 run ticks there and back: for when no shop has one. Its door asks the level. */
const GUILD_HARPOON = { x: 2605, z: 3396 };
const GUILD_LEVEL = 68;
const SHARK_LEVEL = 76;
const guildOpen = (v: PlanView) => v.level('Fishing') >= GUILD_LEVEL;
const shore = { x: 2848, z: 3427, radius: 15 };
/** Harry had none when last asked, and the Guild's was not to be had either: his Lobster pots, until he has one. */
const noHarpoon = (v: PlanView) =>
    v.runs('buy-harpoon') > 0 && v.inv('Harpoon') === 0 && (!guildOpen(v) || v.runs('guild-harpoon') > 0);

/** Fish for the walk over the mountain. */
const WALK_FOOD = 10;
/** The Cooking level each raw fish takes; under it the fish is left raw. */
const COOK_LEVEL = { Shark: 80, Swordfish: 45, Lobster: 40, Tuna: 30, Salmon: 25, Trout: 15 } as const;
const rawName = (f: (typeof FISH)[number]) => `Raw ${f.toLowerCase()}`;
const cookable = (v: PlanView) => FISH.filter(f => v.level('Cooking') >= COOK_LEVEL[f]);
/** The pack holds a raw fish the level cooks; one it does not (a Shark under 80) is banked raw with the rest. */
const rawHeld = (v: PlanView) => cookable(v).some(f => v.inv(rawName(f)) > 0);
/** Raw fish the bank holds that can be cooked: cooking them is many times quicker than catching more. */
const rawBanked = (v: PlanView) => cookable(v).some(f => (v.bank(rawName(f)) ?? 0) > 0);

// A run asks for another target from a draft plan file:
// `import { foodStock } from '@conductor/plans/food-stock'; export default foodStock(6000);`
// The HP is checked against the bank, so the last catch is banked (bank-cooked) before the plan ends.
export const foodStock = (
    target: number | ((v: PlanView) => number),
    name = 'food-stock',
    stock: (v: PlanView) => number = v => bankHp(v),
    banks = 'fish',
    // something else the fishing is for (a level): it goes on until this holds too
    also?: { what: string; met: (v: PlanView) => boolean },
) => {
    const short = (v: PlanView) =>
        stock(v) < (typeof target === 'number' ? target : target(v)) || !(also?.met(v) ?? true);
    return definePlan({
        name,
        description: `Cook the banked raw fish, then Catherby harpoon fishing and range cooking, until the banked ${banks} heal the target HP${also ? ` and ${also.what}` : ''}`,
        until: v => v.bank('Coins') !== undefined && !short(v) && v.inv(cooked) === 0,
        requires: {
            'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5,
            'fishing 35+': v => v.level('Fishing') >= 35,
        },
        phases: [
            // The walk west from the east side crosses White Wolf Mountain (learnings/hazards.md): banked fish go along,
            // the weakest first and never the Trout Death Plateau takes.
            phase(bank, v => ({ withdraw: takeFish(v, WALK_FOOD, { first: 'weak' }) }), {
                name: 'walk-food',
                when: v => v.runs('prep') === 0 && v.runs('walk-food') === 0 && v.x >= 2860 && packFish(v) < WALK_FOOD,
            }),
            // from the east (Lumbridge) the route planner finds its own way; the waypoints are for Ardougne and Seers
            walk('from-east', { x: 2812, z: 3441 }, v => v.runs('prep') === 0 && v.x >= 2860),
            walk(
                'to-catherby',
                { x: 2812, z: 3441 },
                v => v.runs('prep') === 0 && v.x < 2860 && !v.within({ x: 2812, z: 3441, radius: 15 }),
                undefined,
                {
                    waypoints: [
                        { x: 2725, z: 3485 },
                        { x: 2800, z: 3440 },
                    ],
                },
            ),
            // the coins, when the bank has them, are for Harry's harpoon when it holds none
            // For `tick3`: a knife and logs from the bank, else the knife's Catherby spawn. No plain trees grow nearby, so
            // with no Logs banked the fishing goes the normal way.
            bankAt(
                'prep',
                bankArea,
                {
                    keep: ['Coins', ...BEAT_KEEP],
                    take: [upTo('Harpoon', 1), upTo(POT, 1), upTo('Coins', 100), BEAT_KNIFE, BEAT_LOG_STOCK],
                },
                v => v.runs('prep') === 0,
                { optionalItems: [POT, 'Knife', 'Logs'] },
            ),
            getKnife({ x: 2820, z: 3450 }, v => v.runs('prep') > 0 && short(v) && !rawBanked(v)),
            // no wait: the Guild's is nearer than the time his next one takes, and after every load he is asked again
            buy(
                'buy-harpoon',
                'Harry',
                HARRY,
                [{ item: 'Harpoon', count: 1, minCount: 0 }],
                v =>
                    v.runs('prep') > 0 &&
                    v.inv('Harpoon') === 0 &&
                    v.inv('Coins') >= 10 &&
                    v.runs('buy-harpoon') <= v.runs('bank-cooked'),
                { obtains: ['Harpoon'] },
            ),
            phase(
                pickup,
                { area: { ...GUILD_HARPOON, radius: 3 }, items: [{ item: 'Harpoon', tiles: [GUILD_HARPOON] }] },
                {
                    name: 'guild-harpoon',
                    when: v =>
                        v.runs('buy-harpoon') > 0 &&
                        v.inv('Harpoon') === 0 &&
                        guildOpen(v) &&
                        v.runs('guild-harpoon') === 0 &&
                        !v.full,
                    onFail: 'continue',
                },
            ),
            buy(
                'buy-pot',
                'Harry',
                HARRY,
                one(POT),
                v => noHarpoon(v) && v.inv(POT) === 0 && v.level('Fishing') >= 40,
                {
                    onFail: 'continue',
                },
            ),
            bankAt(
                'bank-cooked',
                bankArea,
                { keep: KEEP, take: [BEAT_LOG_STOCK] },
                v => !rawHeld(v) && (v.inv(cooked) > 0 || (v.full && v.inv(rawAny) > 0)),
                { optionalItems: ['Logs'] },
            ),
            ...FISH.map(f =>
                phase(
                    cooking,
                    { food: rawName(f), area: range, dropBurnt: true },
                    {
                        name: `cook-${f.toLowerCase()}`,
                        when: v => v.inv(rawName(f)) > 0 && v.level('Cooking') >= COOK_LEVEL[f],
                        // the last kind fails the plan: it would be chosen again for ever
                        onFail: f === TROUT ? undefined : 'continue',
                    },
                ),
            ),
            // only what the level cooks: a raw Shark under 80 would be taken out and banked again for ever
            phase(
                bank,
                v => {
                    const raw = cookable(v).map(rawName);
                    return {
                        area: bankArea,
                        depositAllExcept: KEEP,
                        withdraw: raw.map(item => ({ ...upTo(item, 26), fillTo: { items: raw, count: 26 } })),
                    };
                },
                {
                    name: 'raw',
                    keeps: KEEP,
                    when: v => short(v) && !rawHeld(v) && v.inv(cooked) === 0 && rawBanked(v),
                },
            ),
            phase(
                fishing,
                { method: 'cage', onFull: 'stop', area: shore },
                { name: 'cage', when: v => noHarpoon(v) && v.inv(POT) > 0 && v.level('Fishing') >= 40 },
            ),
            phase(
                fishing,
                v => ({
                    method: 'harpoon' as const,
                    ...(v.level('Fishing') >= SHARK_LEVEL && { fallback: 'shark' as const }),
                    onFull: 'stop' as const,
                    tick3: true,
                    area: shore,
                }),
                { when: v => v.inv('Harpoon') > 0 },
            ),
        ],
    });
};

// The fresh Iron Man route's top-up for part 5: see IRONMAN_HP.
export default foodStock(IRONMAN_HP);
