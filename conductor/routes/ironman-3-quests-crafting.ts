// Fresh Iron Man, part 3 (speedrun-route.md legs 11-19): Agility 99, the quest sweep and Crafting 80. A maxTicks is only
// a safety stop: at least twice the leg's estimate (speedrun-route.md) and above what fresh accounts have measured.
import { defineRoute } from '@conductor/lib/route';
import { isInWilderness } from '@conductor/lib/wilderness';
import { begun, onKaramja } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

export default defineRoute({
    name: 'ironman-3-quests-crafting',
    legs: [
        { name: 'agility-99', plan: 'agility-99', until: v => v.level('Agility') >= 99, maxTicks: 22_000 }, // est 10,740, measured 11,042
        {
            name: 'rune-mysteries',
            plan: 'rune-mysteries',
            // agility-99 ends inside the Wilderness, where rune-mysteries' walk is interrupted
            prep: [
                {
                    name: 'leave-wilderness',
                    task: travel,
                    params: { to: { x: 3094, z: 3492 }, wilderness: true, tolerance: 4, minFood: 1 },
                    until: v => !isInWilderness(v.floor, v.x, v.z),
                    maxTicks: 1_500,
                },
            ],
            until: v => v.questDone('runemysteries'),
            maxTicks: 3_000, // est 800, measured 1,023-1,931
        },
        // est 750, measured 880-1,633
        { name: 'restless-ghost', plan: 'restless-ghost', until: v => v.questDone('priest'), maxTicks: 3_000 },
        {
            name: 'priest-in-peril',
            plan: 'priest-in-peril',
            prep: [
                {
                    name: 'priest-kit',
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins'],
                        withdraw: [
                            { item: 'Pot', count: 1 },
                            { item: 'Bronze pickaxe', count: 1 },
                            { item: 'Coins', count: 300, upTo: true },
                            { item: 'Swordfish', count: 10, upTo: true },
                        ],
                    },
                    // not once the quest has begun: the kit run banks the quest's keys and buckets
                    until: v =>
                        begun(v, 'priestperil') ||
                        (v.inv('Pot') > 0 &&
                            v.inv(/pickaxe$/i) > 0 &&
                            v.inv('Coins') >= 300 &&
                            v.inv('Swordfish') >= 10),
                },
            ],
            until: v => v.questDone('priestperil'),
            maxTicks: 6_000, // est 1,800, measured 2,998
        },
        { name: 'druidic-ritual', plan: 'druidic-ritual', until: v => v.questDone('druid'), maxTicks: 3_000 }, // est 1,350
        { name: 'jungle-potion', plan: 'jungle-potion', until: v => v.questDone('junglepotion'), maxTicks: 2_500 }, // est 985
        {
            name: 'observatory',
            plan: 'observatory',
            skip: 'plank, bronze bar and molten glass have no iron-man source in any plan (observatory-start save only)',
            until: v => v.questDone('itgronigen'),
        },
        {
            name: 'murder-mystery',
            plan: 'murder-mystery',
            // jungle-potion ends on Karamja: buy the flour Pot there if none is left, then take the ferry home
            prep: [
                {
                    name: 'pot-karamja',
                    task: shop,
                    params: { npc: 'Jiminua', at: { x: 2767, z: 3122 }, buy: [{ item: 'Pot', count: 1 }] },
                    until: v => v.questDone('murder') || v.inv('Pot') > 0 || (v.bank('Pot') ?? 0) > 0 || !onKaramja(v),
                    maxTicks: 800,
                },
                {
                    name: 'ferry-home',
                    plan: 'karamja-home',
                    until: v => v.questDone('murder') || !onKaramja(v),
                    maxTicks: 1_500,
                },
            ],
            until: v => v.questDone('murder'),
            maxTicks: 1_500,
        },
        { name: 'crafting80', plan: 'crafting80', until: v => v.level('Crafting') >= 80, maxTicks: 20_000 }, // est 8,400
    ],
});
