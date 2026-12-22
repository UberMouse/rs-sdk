// Fresh Iron Man, part 4 (speedrun-route.md legs 6-7 and 20-28): the Waterfall quest, Firemaking and Woodcutting 99,
// the unlock quests (Magic 66 on the way), Crafting 99 on Entrana glass, and Fletching 99 and the route's coins on alched
// yews. Each leg's ticks are from the route doc; maxTicks is about twice that.
import { OPENING_COINS } from '@conductor/plans/knight-coins-opening';
import type { PlanView } from '@conductor/lib/plan';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { begun } from '@conductor/plans/lib/view';
import { BUCKET_STOCK, bucketsOwned, owned, YEW_BOWS } from '@conductor/plans/lib/ironman';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { ewPrepDone } from '@conductor/plans/ew-prep';
import { ironmanGlassDone } from '@conductor/plans/entrana-glass-ironman';
import { yewsDone } from '@conductor/plans/yew-alch';
import { axeOwned, naturesBought, lawsBought } from '@conductor/plans/yew-kit';
import { inEntranaBounds } from '@conductor/tasks/crafting';
import { MAGIC_COINS } from '@conductor/plans/magic-blast-giants';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';
import { defineRoute } from '@conductor/lib/route';

const held = (v: PlanView, item: string) => v.inv(item) + v.worn(item) > 0;
/**
 * waterfall-armour's own end: the Mithril scimitar and the three armour pieces held or worn. Not any scimitar: the Steel
 * one worn since the chickens would end the shopping after a restart, and the quest plan asks for the Mithril one.
 */
const armour = (v: PlanView) =>
    held(v, 'Adamant full helm') &&
    held(v, 'Mithril platebody') &&
    held(v, 'Mithril platelegs') &&
    held(v, 'Mithril scimitar');

/** What knights-sword's clear-pack leaves in the pack: the kit, and whatever ks-prep has made so far (it withdraws none). */
const KS_KEPT = [
    'Coins',
    'Swordfish',
    'Bronze pickaxe',
    'Tin ore',
    'Copper ore',
    'Bronze bar',
    'Clay',
    'Soft clay',
    'Iron ore',
    'Iron bar',
    'Bucket',
    'Jug',
    'Bucket of water',
    'Jug of water',
    'Pot',
    'Pot of flour',
    'Redberries',
    'Pie dish',
    'Unfired pie dish',
    'Pastry dough',
    'Pie shell',
    'Uncooked berry pie',
    'Redberry pie',
    ...TELEPORT_KIT,
];

const onEntrana = (v: PlanView) => inEntranaBounds(v.x, v.z);

// A prep's `until` also holds once its quest has begun (or, for merlins-crystal, Excalibur is held): a resume in the
// middle would otherwise bank the quest's items or make again what the quest has used up.
export default defineRoute({
    name: 'ironman-4-unlocks',
    legs: [
        // Only when the opening left less than part 4 spends before its yews pay.
        {
            name: 'opening-coins',
            plan: 'knight-coins-opening',
            // With the Waterfall armour bought or begun the coins are being spent: a top-up on a restart in a later quest
            // would bank that quest's items.
            until: v => owned(v, 'Coins') >= OPENING_COINS || begun(v, 'waterfall') || armour(v),
            maxTicks: 6_000, // about 2,500 from 22,000
        },
        {
            name: 'waterfall',
            plan: 'waterfall-quest',
            prep: [
                {
                    name: 'to-falador',
                    task: travel,
                    params: { to: { x: 3013, z: 3356, level: 0 }, tolerance: 3 },
                    until: v => v.within({ x: 3013, z: 3356, radius: 40 }) || begun(v, 'waterfall') || armour(v),
                    maxTicks: 1500,
                },
                {
                    name: 'waterfall-armour',
                    plan: 'waterfall-armour',
                    until: v => begun(v, 'waterfall') || armour(v),
                    maxTicks: 2000,
                },
            ],
            until: v => v.questDone('waterfall'),
            maxTicks: 11000,
        },
        {
            name: 'fm-wc-99',
            plan: 'fm-wc-99',
            prep: [
                {
                    name: 'leave-dungeon',
                    task: travel,
                    params: { to: { x: 2809, z: 3441, level: 0 }, tolerance: 4 },
                    until: v => v.z < 6000 || (v.level('Firemaking') >= 99 && v.level('Woodcutting') >= 99),
                    maxTicks: 1500,
                },
            ],
            until: v => v.level('Firemaking') >= 99 && v.level('Woodcutting') >= 99,
            maxTicks: 16000,
        },
        {
            name: 'knights-sword',
            plan: 'knights-sword',
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    params: { depositAllExcept: KS_KEPT },
                    // only once nothing else is held: an `until` met halfway through a deposit stops the bank run there
                    until: v => begun(v, 'squire') || v.state.inventory.every(i => KS_KEPT.includes(i.name)),
                    maxTicks: 800,
                },
                {
                    name: 'ks-prep',
                    plan: 'ks-prep',
                    until: v => begun(v, 'squire') || (v.inv('Redberry pie') > 0 && v.inv('Iron bar') >= 2),
                    maxTicks: 5000,
                },
            ],
            until: v => v.questDone('squire'),
            maxTicks: 4500,
        },
        {
            name: 'elemental-workshop',
            plan: 'elemental-workshop',
            prep: [
                {
                    name: 'ew-prep',
                    plan: 'ew-prep',
                    until: v => begun(v, 'elemental_workshop') || ewPrepDone(v),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('elemental_workshop'),
            maxTicks: 1500,
        },
        {
            name: 'merlins-crystal',
            plan: 'merlins-crystal',
            prep: [
                {
                    name: 'merlins-prep',
                    plan: 'merlins-prep',
                    until: v =>
                        v.questDone('arthur') ||
                        v.held('Excalibur') > 0 ||
                        (v.inv('Bread') > 0 &&
                            v.inv('Tinderbox') > 0 &&
                            v.inv('Bucket') > 0 &&
                            v.inv('Swordfish') >= 8),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('arthur'),
            maxTicks: 4000,
        },
        {
            name: 'holy-grail',
            plan: 'holy-grail',
            prep: [
                {
                    name: 'grail-prep',
                    plan: 'grail-prep',
                    until: v =>
                        begun(v, 'grail') ||
                        (v.state.equipment.length === 0 &&
                            v.state.inventory.filter(i => !isTeleportRune(i.name)).length === 1 &&
                            v.inv('Coins') <= 300 &&
                            v.inv('Coins') >= 290),
                    maxTicks: 1000,
                },
            ],
            until: v => v.questDone('grail'),
            maxTicks: 4000,
        },
        // The Magic Guild in part 6 takes Magic 66: trained in one stretch here, before lost-city.
        {
            name: 'magic-to-66-blast',
            plan: 'magic-blast-giants',
            prep: [
                {
                    name: 'magic-coins',
                    plan: 'knight-coins-magic',
                    until: v => v.level('Magic') >= 66 || held(v, 'Staff of air') || owned(v, 'Coins') >= MAGIC_COINS,
                    maxTicks: 5_000,
                },
                // the plan's own walk to Varrock goes by Lumbridge: get there directly first
                {
                    name: 'to-varrock-east',
                    task: travel,
                    params: { to: { x: 3254, z: 3420, level: 0 }, tolerance: 3 },
                    until: v =>
                        v.level('Magic') >= 66 || held(v, 'Staff of air') || v.within({ x: 3254, z: 3420, radius: 20 }),
                    maxTicks: 1_500,
                },
            ],
            // Not from among the giants; a distance, as later legs are underground too.
            until: v => v.level('Magic') >= 66 && !v.within({ x: 3107, z: 9834, radius: 40 }),
            maxTicks: 8_000, // from Magic 1: 1,000 striking, 900 blasting, the walks and banks
        },
        {
            name: 'lost-city',
            plan: 'lost-city',
            prep: [
                {
                    name: 'knife-prep',
                    plan: 'knife-prep',
                    until: v => begun(v, 'zanaris') || v.inv('Knife') >= 1,
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('zanaris'),
            maxTicks: 6000,
        },
        // Lost City ends by Lumbridge's trees: the arrow shafts are cut there, before the walk to Entrana and the Guild
        {
            name: 'fletch-40',
            plan: 'fletch-40',
            prep: [
                {
                    name: 'to-lumbridge',
                    task: travel,
                    params: { to: { x: 3222, z: 3218, level: 0 }, tolerance: 6 },
                    until: v => v.level('Fletching') >= 40 || v.within({ x: 3222, z: 3218, radius: 60 }),
                    maxTicks: 1_500,
                },
            ],
            until: v => v.level('Fletching') >= 40,
            maxTicks: 3_000, // measured 624 on conductor5's shafts
        },
        {
            name: 'entrana-glass',
            plan: 'entrana-glass-ironman',
            prep: [
                {
                    // bought at Catherby in part 2; only an account without them walks back there
                    name: 'entrana-buckets',
                    plan: 'entrana-buckets',
                    until: v => v.level('Crafting') >= 99 || bucketsOwned(v) >= BUCKET_STOCK || onEntrana(v),
                    maxTicks: 3_000,
                },
            ],
            // ashore again: a resume on the island or the boat's deck at 99 runs the rest of the plan's way home
            until: ironmanGlassDone,
            maxTicks: 22_000, // measured 64.7 XP a tick, about 9,400 from Crafting 80
        },
        // On the way from Port Sarim to Seers: the axe's ore at Ardougne, the runes at Yanille
        {
            name: 'yew-kit',
            plan: 'yew-kit',
            // yews already made need no kit, whatever became of the axe or the runes
            until: v => yewsDone(v, 99, YEW_BOWS) || (axeOwned(v) && naturesBought(v) && lawsBought(v)),
            // a short shelf: the bows its natures cover are alched, and the knights make up the coins
            enough: axeOwned,
            maxTicks: 4_000,
        },
        { name: 'fletch-70', plan: 'fletch-70', until: v => v.level('Fletching') >= 70, maxTicks: 6_000 },
        {
            name: 'yew-alch',
            plan: 'yew-alch-ironman',
            until: v => yewsDone(v, 99, YEW_BOWS),
            maxTicks: 45_000,
        },
    ],
});
