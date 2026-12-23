// Prayer on Taverley Dungeon baby blue dragons: combat buries the Babydragon bones, bank food at Falador West, defend against Lesser demons at the Dusty-key gate.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { FOODS, packFish, takeFish } from '@conductor/lib/food';
import type { Intent } from '@conductor/lib/intents';
import { against, STRONG } from '@conductor/plans/lib/weapon';
import { flee, walk } from '@conductor/plans/lib/phases';
import {
    DRAGON_WAYS,
    EAT_BELOW,
    eatUp,
    LEAVE_FAILS,
    mustLeave,
    PRAYED_WAY,
    prayerShort,
    TRIP_MIN_FISH,
} from '@conductor/plans/lib/past-dragons';
import { inCombat, px, pz } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';

const food: string[] = [...FOODS];
const foodN = (v: PlanView) => packFish(v);
/** Fills the pack: the gear is worn, so only the Dusty key and the coins ride along. */
const TRIP_FISH = 26;
const below = (v: PlanView) => pz(v) > 9000;
// the gate approach: outside the baby-dragon room, near the Dusty-key gate (2924,9803)
const nearGate = (v: PlanView) => px(v) > 2908 && pz(v) > 9780;
const tripOver = (v: PlanView) => mustLeave(v) || prayerShort(v);
const leaving = (v: PlanView) => below(v) && tripOver(v);
/** The hand beside the Elemental shield. */
const ONE_HANDED = { ...STRONG, hands: 1 };
const BABIES = against('babybluedragon', { where: ONE_HANDED });
// The best melee kit the account holds (no negative melee bonus on any piece): the weapon, Mithril body and legs, Elemental shield.
const gear = (weapon: Intent) => ({
    weapon,
    special: true,
    shield: 'Elemental shield',
    wear: ['Mithril platebody', 'Mithril platelegs'],
});
// The flicked variant: Protect from Melee and Ultimate Strength together (2 prayers, the most combat flicks without a late
// third): the protection stops the Lesser demons' hits, the babies cost nothing, and the flick keeps both from draining points.
const FLICK = { prayers: ['Protect from Melee', 'Ultimate Strength'], flick: 'Protect from Melee' as const };
/** The melee skills trained on the way, in order: each to 99, the last one past it when all are. */
const SKILLS = ['Strength', 'Attack', 'Defence'] as const;
const trained = (v: PlanView) => SKILLS.find(k => v.level(k) < 99) ?? 'Defence';

/**
 * The plan runs without prayer flicking: each flick clears the pending op (a bone more than a couple of tiles away is
 * never picked up, attacks are re-sent), and at short ticks a flick can miss and drain points. A draft plan file
 * takes the flicked variant: `import { makePrayer99 } from '@conductor/plans/prayer-99'; export default makePrayer99({ flick: true });`
 */
export const makePrayer99 = ({ flick = false }: { flick?: boolean } = {}) => {
    const prayers = flick ? FLICK : {};
    return definePlan({
        name: 'prayer-99',
        method: 'baby-blue-dragons-taverley',
        rateSkill: 'Prayer',
        description: 'Prayer from baby blue dragon bones in Taverley Dungeon, food from Falador West',
        kit: [
            { item: BABIES, label: 'a melee weapon of Attack 60' },
            { item: 'Mithril platebody' },
            { item: 'Mithril platelegs' },
            { item: 'Elemental shield' },
        ],
        until: v => v.level('Prayer') >= 99,
        ways: DRAGON_WAYS,
        requires: {
            ...(flick && { 'Prayer 43+ (Protect from Melee)': (v: PlanView) => v.level('Prayer') >= 43 }),
            'Attack 60+ (the weapon)': v => v.level('Attack') >= 60,
            'Dusty key': v => v.inv('Dusty key') > 0 || !below(v),
            ...PRAYED_WAY,
        },
        phases: [
            phase(
                combat,
                {
                    target: 'Lesser demon',
                    skill: 'Strength' as const,
                    allowMaxed: true,
                    ...gear(against('lesser_demon', { where: ONE_HANDED })),
                    ...prayers,
                    food,
                    eatBelow: EAT_BELOW,
                    area: { x: 2926, z: 9800, radius: 12 },
                    maxLevelGap: 40,
                },
                {
                    name: 'defend',
                    when: v => below(v) && inCombat(v) && nearGate(v),
                    until: v => !inCombat(v),
                    onFail: 'continue',
                    maxFails: 8,
                },
            ),
            ...SKILLS.map(skill =>
                phase(
                    combat,
                    {
                        target: 'Baby blue dragon',
                        skill,
                        allowMaxed: true,
                        ...gear(BABIES),
                        ...prayers,
                        food,
                        eatBelow: EAT_BELOW,
                        buryBones: true,
                        area: { x: 2898, z: 9766, radius: 13 },
                        respawnWaitTicks: 150,
                        maxLevelGap: 60,
                    },
                    {
                        name: `fight-${skill.toLowerCase()}`,
                        until: v =>
                            v.level('Prayer') >= 99 || (skill !== 'Defence' && v.level(skill) >= 99) || tripOver(v),
                        when: v =>
                            v.level('Prayer') < 99 &&
                            trained(v) === skill &&
                            below(v) &&
                            !tripOver(v) &&
                            v.inv('Dusty key') > 0,
                        onFail: 'retry',
                        maxFails: 6,
                    },
                ),
            ),
            eatUp(leaving),
            flee('leave', { x: 2947, z: 3370 }, leaving, { onFail: 'retry', maxFails: LEAVE_FAILS }, { tolerance: 3 }),
            phase(
                bank,
                v => ({
                    area: { x: 2947, z: 3367, radius: 6 },
                    depositAllExcept: ['Dusty key', 'Coins'],
                    withdraw: takeFish(v, TRIP_FISH),
                }),
                { name: 'restock', keeps: ['Dusty key', 'Coins'], when: v => foodN(v) < TRIP_MIN_FISH },
            ),
            walk('to-dragons', { x: 2898, z: 9768 }, v => !below(v) && foodN(v) >= TRIP_MIN_FISH, undefined, {
                tolerance: 5,
            }),
        ],
    });
};

export default makePrayer99();
