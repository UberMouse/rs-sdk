// Withdraw staff + 100k + mithril, wear staff, Zanaris Jakut buys Dragon longsword, wield it, bank staff.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const wornStaff = (v: PlanView) => v.state.equipment.some(i => /^dramen staff$/i.test(i.name));
const wornDL = (v: PlanView) => v.state.equipment.some(i => /^dragon longsword$/i.test(i.name));

export default definePlan({
    name: 'buy-dragon-longsword',
    description: 'Buy and wield a Dragon longsword at Jakut, Zanaris.',
    until: v => v.runs('bank-end') > 0,
    phases: [
        phase(
            items,
            { equip: ['Mithril platebody', 'Mithril platelegs'] },
            { name: 'wear-armour', when: v => v.inv('Mithril platebody') > 0, maxFails: 2 },
        ),
        phase(
            bank,
            { area: { x: 3153, z: 9578, radius: 4 }, deposit: [], depositAllExcept: [] },
            {
                name: 'bank-end',
                when: v => wornDL(v) && v.inv('Dragon longsword') === 0 && v.inv('Dramen staff') > 0,
                maxFails: 2,
            },
        ),
        phase(
            items,
            { equip: ['Dragon longsword'] },
            { name: 'wield-dl', when: v => v.inv('Dragon longsword') > 0, maxFails: 2 },
        ),
        phase(
            travel,
            { to: { x: 3212, z: 9551 }, tolerance: 3 },
            {
                name: 'to-zanaris',
                when: v =>
                    (v.state.player?.worldZ ?? 0) < 9000 && wornStaff(v) && v.inv('Coins') >= 100000 && !wornDL(v),
                maxFails: 2,
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Sturdy door$',
                option: '^Open$',
                tile: { x: 3238, z: 9558 },
                at: { x: 3236, z: 9558, tolerance: 1 },
                choices: ['Okay'],
            },
            {
                name: 'pay-door',
                when: v =>
                    (v.state.player?.worldZ ?? 0) > 9000 &&
                    v.inv('Diamond') > 0 &&
                    wornStaff(v) &&
                    v.inv('Coins') >= 100000 &&
                    !wornDL(v),
                maxFails: 3,
            },
        ),
        phase(
            shop,
            {
                npc: 'Jakut',
                at: { x: 3252, z: 9572 },
                buy: [{ item: 'Dragon longsword', count: 1, maxUnitPrice: 100000 }],
            },
            {
                name: 'buy',
                when: v =>
                    v.inv('Diamond') === 0 &&
                    (v.state.player?.worldZ ?? 0) > 9000 &&
                    wornStaff(v) &&
                    v.inv('Coins') >= 100000 &&
                    !wornDL(v),
                maxFails: 2,
            },
        ),
        phase(
            items,
            { equip: ['Dramen staff'] },
            {
                name: 'wear-staff',
                when: v => v.inv('Dramen staff') > 0 && v.inv('Coins') >= 100000 && !wornDL(v),
                maxFails: 2,
            },
        ),
        phase(
            bank,
            {
                area: { x: 2657, z: 3285, radius: 4 },
                deposit: [],
                depositAllExcept: [],
                withdraw: [
                    { item: 'Dramen staff', count: 1 },
                    { item: 'Coins', count: 100000 },
                    { item: 'Mithril platebody', count: 1 },
                    { item: 'Mithril platelegs', count: 1 },
                ],
            },
            {
                name: 'bank-kit',
                when: v =>
                    v.inv('Dramen staff') === 0 && !wornStaff(v) && !wornDL(v) && v.inv('Dragon longsword') === 0,
                maxFails: 2,
            },
        ),
    ],
});
