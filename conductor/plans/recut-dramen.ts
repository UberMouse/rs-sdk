// Re-cut the Dramen staff after Lost City: Draynor bank kit, Port Sarim ship, cave monk ladder, zombie axe, tree, carve, tele-out, bank.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, combine, F, locOp, one, talkTo, tile, upTo } from '@conductor/plans/lib/phases';
import { lvl, nearNpc, px, pz, saidLine as said } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import teleport from '@conductor/tasks/teleport';

const DRAYNOR_BANK = { x: 3092, z: 3243, radius: 3 };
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
        bankAt('bank-staff', DRAYNOR_BANK, { keep: [] }, v => mainland(v) && hasStaff(v), { maxFails: 2 }),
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
        combine('carve', { use: '^Knife$', on: '^Dramen branch$', product: 'Dramen staff' }, v => hasBranch(v), {
            obtains: ['Dramen staff'],
            maxFails: 2,
        }),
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
        locOp(
            'chop-dramen',
            '^Dramen tree$',
            '^Chop',
            at(TREE.x, TREE.z, 2),
            v => inDungeon(v) && hasAxe(v) && !hasBranch(v) && !hasStaff(v),
            F(6),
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
                lootMakeRoom: 'eat',
                maxLevelGap: 60,
            },
            {
                name: 'get-axe',
                when: v => inDungeon(v) && !hasAxe(v) && !hasBranch(v) && !hasStaff(v),
                until: v => hasAxe(v),
                maxFails: 3,
            },
        ),
        talkTo(
            'ladder',
            { npc: '^Cave monk$', at: at(2822, 3374, 2) },
            v => onEntrana(v) && lvl(v) === 0 && !hasStaff(v) && !hasBranch(v),
            { maxFails: 2 },
            { choices: ['risk'] },
        ),
        locOp(
            'off-deck',
            '^Gangplank$',
            'Cross',
            undefined,
            v => onDeck(v),
            { maxFails: 3 },
            { tile: tile(2834, 3333, 1) },
        ),
        talkTo(
            'board',
            { npc: 'Monk of Entrana', at: at(3047, 3236, 2) },
            v =>
                mainland(v) &&
                v.inv('Knife') > 0 &&
                v.inv('Law rune') > 0 &&
                !hasAxe(v) &&
                !hasStaff(v) &&
                !hasBranch(v) &&
                v.inv('Mithril platebody') === 0,
            { maxFails: 3 },
            { choices: ['Yes, okay'], travels: true },
        ),
        bankAt(
            'bank-kit',
            DRAYNOR_BANK,
            {
                keep: [],
                take: [
                    upTo('Knife', 1),
                    upTo('Air rune', 6),
                    upTo('Earth rune', 2),
                    ...one('Law rune'),
                    { item: 'Swordfish', count: 5 },
                ],
            },
            v => mainland(v) && v.inv('Law rune') === 0 && !hasStaff(v) && !hasBranch(v),
            { maxFails: 2 },
        ),
    ],
});
