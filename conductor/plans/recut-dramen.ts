// Re-cut the Dramen staff after Lost City: Draynor bank kit, Port Sarim ship, cave monk ladder, zombie axe, tree, carve, tele-out, bank.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import talk from '@conductor/tasks/talk';
import teleport from '@conductor/tasks/teleport';

const px = (v: PlanView) => v.state.player?.worldX ?? 0;
const pz = (v: PlanView) => v.state.player?.worldZ ?? 0;
const lvl = (v: PlanView) => v.state.player?.level ?? 0;
const nearNpc = (v: PlanView, re: RegExp) => v.state.nearbyNpcs.some(n => re.test(n.name));
const said = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => d.text.some(t => re.test(t)));
const AXE = /^(bronze|iron|steel|black|mithril|adamant|rune) axe$/i;
const hasAxe = (v: PlanView) => v.inv(AXE) > 0;
const hasStaff = (v: PlanView) => v.inv('Dramen staff') > 0;
const hasBranch = (v: PlanView) => v.inv('Dramen branch') > 0;
const inDungeon = (v: PlanView) => pz(v) >= 9700 && pz(v) < 9900 && px(v) >= 2800 && px(v) <= 2900;
const onEntrana = (v: PlanView) => px(v) >= 2816 && px(v) <= 2885 && pz(v) >= 3328 && pz(v) <= 3412;
const onDeck = (v: PlanView) => onEntrana(v) && lvl(v) === 1 && px(v) <= 2840 && pz(v) <= 3336;
const mainland = (v: PlanView) => !inDungeon(v) && !onEntrana(v) && px(v) < 3300 && pz(v) < 3600;
const TREE = { x: 2860, z: 9738 };

export default definePlan({
    name: 'recut-dramen',
    description: 'Re-cut the Dramen staff and bank it.',
    until: v => v.runs('bank-staff') > 0,
    progress: v =>
        [
            hasStaff(v) ? 'staff' : '',
            hasBranch(v) ? 'branch' : '',
            hasAxe(v) ? 'axe' : '',
            inDungeon(v) ? 'dungeon' : '',
            onEntrana(v) ? 'entrana' : '',
        ].join('|'),
    phases: [
        phase(
            bank,
            { area: { x: 3092, z: 3243, radius: 3 }, deposit: [], depositAllExcept: [] },
            { name: 'bank-staff', when: v => mainland(v) && hasStaff(v), maxFails: 2 },
        ),
        phase(
            teleport,
            { spell: 'lumbridge' },
            {
                name: 'tele-out',
                when: v => inDungeon(v) && hasStaff(v) && v.inv('Law rune') > 0,
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            items,
            { combine: { use: '^Knife$', on: '^Dramen branch$', product: 'Dramen staff' } },
            { name: 'carve', obtains: ['Dramen staff'], when: v => hasBranch(v), maxFails: 2 },
        ),
        phase(
            combat,
            {
                target: 'Tree spirit',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: TREE.x, z: TREE.z, radius: 8 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 60,
            },
            {
                name: 'spirit',
                when: v =>
                    inDungeon(v) && nearNpc(v, /^Tree spirit$/i) && !said(v, /Tree Spirit defeated|now chop the tree/i),
                until: v => said(v, /Tree Spirit defeated|now chop the tree/i),
                maxFails: 2,
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Dramen tree$', option: '^Chop', at: { ...TREE, tolerance: 2 } },
            {
                name: 'chop-dramen',
                when: v => inDungeon(v) && hasAxe(v) && !hasBranch(v) && !hasStaff(v),
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        phase(
            combat,
            {
                target: 'Zombie',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2845, z: 9761, radius: 14 },
                food: ['Swordfish'],
                loot: ['Bronze axe', 'Iron axe'],
                maxLevelGap: 60,
            },
            {
                name: 'get-axe',
                when: v => inDungeon(v) && !hasAxe(v) && !hasBranch(v) && !hasStaff(v),
                until: v => hasAxe(v),
                maxFails: 3,
            },
        ),
        phase(
            talk,
            { npc: '^Cave monk$', at: { x: 2822, z: 3374, tolerance: 2 }, choices: ['risk'] },
            { name: 'ladder', when: v => onEntrana(v) && lvl(v) === 0 && !hasStaff(v) && !hasBranch(v), maxFails: 2 },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Gangplank$', option: 'Cross', tile: { x: 2834, z: 3333, level: 1 } },
            { name: 'off-deck', when: v => onDeck(v), maxFails: 3 },
        ),
        phase(
            talk,
            { npc: 'Monk of Entrana', at: { x: 3047, z: 3236, tolerance: 2 }, choices: ['Yes, okay'], travels: true },
            {
                name: 'board',
                when: v =>
                    mainland(v) &&
                    v.inv('Knife') > 0 &&
                    v.inv('Law rune') > 0 &&
                    !hasAxe(v) &&
                    !hasStaff(v) &&
                    !hasBranch(v) &&
                    v.inv('Mithril platebody') === 0,
                maxFails: 3,
            },
        ),
        phase(
            bank,
            {
                area: { x: 3092, z: 3243, radius: 3 },
                deposit: [],
                depositAllExcept: [],
                withdraw: [
                    { item: 'Knife', count: 1, upTo: true },
                    { item: 'Air rune', count: 6, upTo: true },
                    { item: 'Earth rune', count: 2, upTo: true },
                    { item: 'Law rune', count: 1 },
                    { item: 'Swordfish', count: 5 },
                ],
            },
            {
                name: 'bank-kit',
                when: v => mainland(v) && v.inv('Law rune') === 0 && !hasStaff(v) && !hasBranch(v),
                maxFails: 2,
            },
        ),
    ],
});
