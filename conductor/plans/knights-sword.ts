// The Knight's Sword (quest id squire; server/content/scripts/quests/quest_squire/scripts/quest_squire.rs2).
// Chain: Squire (start) -> Reldo (Imcando) -> Thurgo (redberry pie) -> blurite ore (Asgarnian Ice Dungeon, ladder at
// Mudskipper Point) -> Thurgo (asks for a picture) -> Squire (stage 5) -> Sir Vyvin's cupboard (portrait; refused while
// Vyvin stands within 1 tile) -> Thurgo (portrait) -> Thurgo (blurite + 2 iron bars: sword) -> Squire (takes the sword).
// The quest tab shows no stage, so the stage rides on items and place. Talks that change no item (Thurgo's "what sword?",
// the Squire's report) are told apart by place (nearLadder = arrived from the dungeon, not yet in the hut) and by the
// iron bars: they are banked until the portrait is in hand, so "blurite, bars held, no portrait" means the portrait was
// handed over and Thurgo is next. Start: 2 iron bars and a redberry pie in the pack or the bank, a pickaxe, Mining 10.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    bankAt,
    eat,
    F,
    flee,
    ladderDown,
    ladderUp,
    locOp,
    openLoc,
    search,
    talkTo,
    tile,
    walk,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { inCombat, lvl, nearSpot, started as questStarted } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';

const ID = 'squire';
const squire = { npc: '^Squire$', at: at(2977, 3342, 3, 0) };
const reldo = { npc: '^Reldo$', at: at(3210, 3494, 3) };
const thurgo = { npc: '^Thurgo$', at: at(3001, 3144, 2, 0) };
const FALADOR_BANK = { x: 3013, z: 3355, radius: 4 };
const CUPBOARD = at(2984, 3336, 2, 2);

const pos = (v: PlanView) => v.state.player;
const inDungeon = (v: PlanView) => {
    const p = pos(v);
    return !!p && p.worldZ > 9000 && p.worldX >= 2980 && p.worldX <= 3090;
};
const nearReldo = (v: PlanView) => nearSpot(v, { x: 3209, z: 3495 }, 14, 0);
const atSquire = (v: PlanView) => nearSpot(v, { x: 2977, z: 3342 }, 8, 0) || nearSpot(v, { x: 2984, z: 3336 }, 8, 2);
// Arrived from the dungeon ladder (3009,3150), east of the hut (walls x 2999..3002).
const nearLadder = (v: PlanView) => {
    const p = pos(v);
    return !!p && p.level === 0 && p.worldX >= 3005 && p.worldX <= 3016 && p.worldZ >= 3145 && p.worldZ <= 3156;
};
const started = (v: PlanView) => questStarted(v, ID);
const blurite = (v: PlanView) => v.inv('Blurite ore') > 0;
const portrait = (v: PlanView) => v.inv('Portrait') > 0;
const sword = (v: PlanView) => v.inv('Blurite sword') > 0;
const bars = (v: PlanView) => v.inv('Iron bar');
// Mid-quest, blurite ore in hand, portrait not (yet): the Squire/cupboard/Thurgo-ask leg.
const midLeg = (v: PlanView) => started(v) && blurite(v) && v.inv('Redberry pie') === 0 && !portrait(v) && bars(v) < 2;
const M5 = { maxFails: 5 };
const M8 = { maxFails: 8 };

export default questPlan(ID, {
    name: 'knights-sword',
    description:
        "The Knight's Sword: Squire, Reldo, Thurgo (pie), blurite ore in the Asgarnian Ice Dungeon, Thurgo, Squire, Sir Vyvin's cupboard portrait, Thurgo (portrait, sword), Squire.",
    phases: [
        talkTo('squire-finish', squire, v => sword(v) && started(v), M8),
        // Attacked in the dungeon: a flee travel may start in combat (no other task does); it only reaches the ladder foot,
        // the climb is the next phase once the fight is over.
        flee('flee-to-ladder', { x: 3009, z: 9551, level: 0 }, v => inDungeon(v) && inCombat(v), M5, { tolerance: 1 }),
        ladderUp('exit-dungeon', at(3009, 9550), v => inDungeon(v) && blurite(v), M5),
        talkTo('thurgo-sword', thurgo, v => started(v) && blurite(v) && bars(v) >= 2 && !portrait(v), M8),
        talkTo('thurgo-portrait', thurgo, v => started(v) && portrait(v) && bars(v) >= 2, M8),
        walk(
            'castle-down',
            { x: 2977, z: 3342, level: 0 },
            v => started(v) && portrait(v) && bars(v) < 2 && lvl(v) !== 0,
            { maxFails: 4 },
            { tolerance: 3 },
        ),
        bankAt(
            'bars-withdraw',
            FALADOR_BANK,
            { take: [{ item: 'Iron bar', count: 2 }] },
            v => started(v) && portrait(v) && bars(v) < 2,
        ),
        search('cupboard-search', '^Cupboard$', undefined, CUPBOARD, undefined, v => midLeg(v) && atSquire(v), F(12)),
        openLoc('cupboard-open', '^Cupboard$', CUPBOARD, v => midLeg(v) && atSquire(v), F(12)),
        talkTo('thurgo-ask', thurgo, v => midLeg(v) && nearLadder(v), M8),
        talkTo('squire-report', squire, v => midLeg(v) && !inDungeon(v), M8),
        locOp(
            'mine-blurite',
            '^Rocks blurite ore$',
            '^Mine$',
            at(3049, 9567, 1, 0),
            v => started(v) && !blurite(v) && v.inv('Redberry pie') === 0 && inDungeon(v) && !portrait(v),
            F(10),
            { expect: 'manage to mine', tile: tile(3049, 9566) },
        ),
        eat(
            'eat-before-descent',
            '^(Lobster|Swordfish|Salmon)$',
            v =>
                started(v) &&
                !blurite(v) &&
                !inDungeon(v) &&
                v.inv('Redberry pie') === 0 &&
                v.hp.current < v.hp.max - 12 &&
                v.inv(/^(Lobster|Swordfish|Salmon)$/) > 0,
            { onFail: 'continue' },
        ),
        ladderDown(
            'enter-dungeon',
            at(3009, 3150, 1, 0),
            v =>
                started(v) &&
                !blurite(v) &&
                v.inv('Redberry pie') === 0 &&
                !inDungeon(v) &&
                !portrait(v) &&
                bars(v) < 2,
            M5,
        ),
        phase(
            bank,
            { area: FALADOR_BANK, deposit: [{ item: 'Iron bar' }] },
            { name: 'stash-bars', when: v => started(v) && bars(v) >= 2 && !blurite(v) && !portrait(v) },
        ),
        talkTo('thurgo-pie', thurgo, v => started(v) && v.inv('Redberry pie') > 0 && nearReldo(v), M8, {
            choices: ['redberry pie'],
        }),
        talkTo('reldo', reldo, v => started(v) && v.inv('Redberry pie') > 0 && !nearReldo(v), M8, {
            choices: ['Imcando'],
        }),
        talkTo('squire-start', squire, v => v.quest(ID) === 'none', undefined, {
            choices: ['life as a squire', 'make a new sword', 'would these dwarves', 'give it a go'],
        }),
    ],
    // The quest tab and the quest items held; mining and smelting cycles do not count.
    progress: v =>
        [
            v.quest(ID),
            v.inv('Redberry pie') > 0 ? 'pie' : '',
            portrait(v) ? 'portrait' : '',
            bars(v) >= 2 ? 'bars' : '',
            blurite(v) ? 'blurite' : '',
            sword(v) ? 'sword' : '',
        ].join('|'),
});
