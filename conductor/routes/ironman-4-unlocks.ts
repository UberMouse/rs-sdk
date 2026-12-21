// Fresh Iron Man, part 4 (speedrun-route.md legs 6-7 and 20-28): the Waterfall quest, Firemaking and Woodcutting 99,
// the unlock quests, Crafting and Fletching 99. Each leg's ticks are from the route doc; maxTicks is about twice that.
import type { PlanView } from '@conductor/lib/plan';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';
import { defineRoute } from '@conductor/lib/route';

const held = (v: PlanView, item: string) => v.inv(item) + v.worn(item) > 0;
/** waterfall-armour's own end: the scimitar and the three armour pieces held or worn. */
const armour = (v: PlanView) =>
    held(v, 'Adamant full helm') &&
    held(v, 'Mithril platebody') &&
    held(v, 'Mithril platelegs') &&
    v.inv(/scimitar$/i) + v.worn(/scimitar$/i) > 0;

// A prep's `until` also holds once its quest has begun (or, for merlins-crystal, Excalibur is held): a resume in the
// middle would otherwise bank the quest's items or make again what the quest has used up.
export default defineRoute({
    name: 'ironman-4-unlocks',
    legs: [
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
            plan: 'c5-knights-sword',
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    params: { depositAllExcept: ['Coins', 'Swordfish', 'Bronze pickaxe'] },
                    until: v =>
                        begun(v, 'squire') ||
                        (v.inv('Oak logs') === 0 &&
                            v.inv('Steel axe') === 0 &&
                            v.inv('Tinderbox') === 0 &&
                            v.inv('Tin ore') === 0),
                    maxTicks: 800,
                },
                {
                    name: 'ks-prep',
                    plan: 'c5-ks-prep',
                    until: v => begun(v, 'squire') || (v.inv('Redberry pie') > 0 && v.inv('Iron bar') >= 2),
                    maxTicks: 5000,
                },
            ],
            until: v => v.questDone('squire'),
            maxTicks: 4500,
        },
        {
            name: 'elemental-workshop',
            plan: 'c5-elemental-workshop',
            prep: [
                {
                    name: 'ew-prep',
                    plan: 'c5-ew-prep',
                    until: v =>
                        begun(v, 'elemental_workshop') ||
                        (v.inv('Hammer') > 0 && v.inv('Needle') > 0 && v.inv('Thread') > 0 && v.inv('Coal') >= 4),
                    maxTicks: 1500,
                },
            ],
            until: v => v.questDone('elemental_workshop'),
            maxTicks: 1500,
        },
        {
            name: 'imp-catcher',
            plan: 'c5-imp-catcher',
            until: v => v.questDone('imp'),
            maxTicks: 12000,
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
                            v.state.inventory.length === 1 &&
                            v.inv('Coins') <= 300 &&
                            v.inv('Coins') >= 290),
                    maxTicks: 1000,
                },
            ],
            until: v => v.questDone('grail'),
            maxTicks: 4000,
        },
        {
            name: 'lost-city',
            plan: 'c5-lost-city',
            prep: [
                {
                    name: 'knife-prep',
                    plan: 'knife-prep',
                    until: v => begun(v, 'zanaris') || v.inv('Knife') >= 1,
                    maxTicks: 1500,
                },
                {
                    name: 'law-rune',
                    plan: 'lost-city-law-rune',
                    until: v =>
                        v.questDone('zanaris') ||
                        (v.inv('Law rune') > 0 && v.inv('Air rune') >= 3 && v.inv('Earth rune') >= 1),
                    maxTicks: 5000,
                },
            ],
            until: v => v.questDone('zanaris'),
            maxTicks: 6000,
        },
        { name: 'flax-gnome-spin', plan: 'flax-gnome-spin', until: v => v.level('Crafting') >= 99, maxTicks: 27000 },
        { name: 'fletch-99', plan: 'c5-fletch-99', until: v => v.level('Fletching') >= 99, maxTicks: 27000 },
    ],
});
