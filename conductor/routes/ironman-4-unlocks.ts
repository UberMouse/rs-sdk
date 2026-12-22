// Fresh Iron Man, part 4 (speedrun-route.md legs 7 and 20-28): Firemaking and Woodcutting 99,
// the unlock quests, Crafting 99 on Entrana glass, and Fletching 99 and the route's coins on alched
// yews. Each leg's ticks are from the route doc; maxTicks is about twice that.
import { OPENING_COINS } from '@conductor/plans/knight-coins-opening';
import type { PlanView } from '@conductor/lib/plan';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { begun } from '@conductor/plans/lib/view';
import { scimitarPreps } from '@conductor/plans/lib/scimitar';
import { BUCKET_STOCK, bucketsOwned, owned, YEW_BOWS } from '@conductor/plans/lib/ironman';
import { inWorkshop } from '@conductor/plans/elemental-workshop';
import { ewPrepDone } from '@conductor/plans/ew-prep';
import { treeKitHeld } from '@conductor/plans/knife-prep';
import { ironmanGlassDone } from '@conductor/plans/entrana-glass-ironman';
import { yewsDone } from '@conductor/plans/yew-alch';
import { axeOwned, naturesBought, lawsBought } from '@conductor/plans/yew-kit';
import { inEntranaBounds } from '@conductor/tasks/crafting';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';
import { defineRoute } from '@conductor/lib/route';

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
            // Once a later leg has begun the coins are being spent: a top-up on a restart in a later quest would bank that
            // quest's items.
            until: v =>
                owned(v, 'Coins') >= OPENING_COINS ||
                owned(v, 'Steel axe') > 0 ||
                v.level('Firemaking') > 1 ||
                begun(v, 'squire') ||
                v.questDone('squire'),
            maxTicks: 8_000, // about 3,400 from 19,500
        },
        {
            name: 'knights-sword',
            plan: 'knights-sword',
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    // the flax and the knights legs banked the teleport runes: this quest and the ones after it cast them
                    params: {
                        depositAllExcept: KS_KEPT,
                        withdraw: TELEPORT_KIT.map(item => ({ item, count: 100_000, upTo: true })),
                    },
                    // only once nothing else is held: an `until` met halfway through a deposit stops the bank run there
                    until: v =>
                        begun(v, 'squire') ||
                        (v.state.inventory.every(i => KS_KEPT.includes(i.name)) &&
                            // a pack ks-prep has filled goes on without them
                            (v.free < TELEPORT_KIT.length || TELEPORT_KIT.every(rune => !v.bank(rune)))),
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
                // its key is cut with a blade: only an account that comes without the scimitar goes for it here
                ...scimitarPreps('elemental_workshop'),
                {
                    name: 'ew-prep',
                    plan: 'ew-prep',
                    // again after a death in the quest, which takes the tools with the key they are needed for
                    until: v =>
                        v.questDone('elemental_workshop') ||
                        ewPrepDone(v) ||
                        (begun(v, 'elemental_workshop') &&
                            (inWorkshop(v) || v.inv('Battered key') > 0 || v.inv('Elemental metal') > 0)),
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
        // at Seers, with yew-kit's Adamant axe
        {
            name: 'fm-wc-99',
            plan: 'fm-wc-99',
            // Woodcutting is not asked for: what the willows leave short of 99, about 50 yew logs, comes with the yews.
            until: v => v.level('Firemaking') >= 99,
            maxTicks: 16000,
        },
        // Arrows on Hickton's tips at Catherby, Fletching 1 to 70 in about 1,020 ticks; its Steel arrows are the ghasts'
        // (part 5), and willows make up what a short shop or purse leaves
        { name: 'fletch-arrows', plan: 'fletch-arrows', until: v => v.level('Fletching') >= 70, maxTicks: 6_000 },
        {
            name: 'yew-alch',
            plan: 'yew-alch-ironman',
            until: v => yewsDone(v, 99, YEW_BOWS) && v.level('Woodcutting') >= 99,
            maxTicks: 45_000,
        },
        {
            name: 'lost-city',
            plan: 'lost-city',
            prep: [
                {
                    name: 'knife-prep',
                    plan: 'knife-prep',
                    until: v => begun(v, 'zanaris') || treeKitHeld(v),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('zanaris'),
            maxTicks: 6000,
        },
        {
            name: 'entrana-glass',
            plan: 'entrana-glass-ironman',
            prep: [
                {
                    // Lost City ends in Zanaris, whose ladder out asks the Dramen staff worn: the plan strips first
                    name: 'leave-zanaris',
                    task: travel,
                    params: { to: { x: 3202, z: 3173, level: 0 }, tolerance: 3 },
                    until: v => v.z < 9000 || ironmanGlassDone(v),
                    maxTicks: 500,
                },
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
    ],
});
