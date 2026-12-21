// Priest in Peril (server/content/scripts/quests/quest_priestperil, areas/area_mausoleum, areas/area_varrock/scripts/king_roald.rs2)
// from the start to quest done AND stage 61 (the barrier talk), chosen from held items, position and what is seen.
// The quest tab shows only none/started/done, so the stages in between ride on these markers:
//   * A Pot is the "before stage 8" flag (dropped with the empty Bucket once Drezel has been told of the coffin);
//     started without a Pot = the essence era.
//   * No Bucket + Pot = stages 1-3 (Roald, knock, dog); the Bucket is bought after the dog, so its presence = stage 3+.
//     The shop is a waypoint that tells Roald's second talk (stage 3 -> 4) apart from the first at the same palace.
//   * Golden key + plain Bucket on level 2 = the cell door talk is done (stage 5); on level 0 it is not yet.
//   * Murky/blessed bucket and Iron/Golden keys mark stages 5-7 by themselves.
//   * Stage 61: Drezel's last line ("I will keep it equipped whenever I fight werewolves") stays in the client's
//     dialog history (10 pages), and the barrier only passes at 61, landing on the Morytania side (3423,3485).
// Needs: Rune Mysteries done (essence teleport), a Pot, a pickaxe, 2+ coins, melee gear (combat ~50) and food.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    buy,
    dialog,
    F,
    ladderDown,
    ladderUp,
    locOp,
    one,
    stairs,
    talkTo,
    talkUse,
    tile,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    dialogOpen,
    idCount,
    lvl,
    nearNpc,
    px,
    pz,
    saidLine,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import essenceMine from '@conductor/tasks/essence-mine';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import mining from '@conductor/tasks/mining';

const ID = 'priestperil';
const FOOD = ['Lobster', 'Swordfish', 'Tuna', 'Salmon', 'Trout', 'Cooked meat', 'Bread'];
const MET = ['quest:priestperil>=4'];
// Walk tokens per gate (wiki/world/gate-list.ts): the dungeon Gate 1 needs >=5, Gate 2 >=8, the cell door >=6.
const MET5 = [...MET, 'quest:priestperil>=5'];
const MET6 = [...MET5, 'quest:priestperil>=6'];
const MET8 = [...MET6, 'quest:priestperil>=8'];
const BUCKET = 1925;
const MURKY = 2953;
const BLESSED = 2954;

const dungeon = (v: PlanView) => pz(v) > 9000;
const inMine = (v: PlanView) => px(v) >= 2880 && px(v) < 2944 && pz(v) >= 4800 && pz(v) < 4864;
const surface0 = (v: PlanView) => lvl(v) === 0 && !dungeon(v) && !inMine(v);
// The Morytania side of the holy barrier, east of the temple (the barrier lands at (3423,3485)).
const east = (v: PlanView) => surface0(v) && px(v) >= 3420 && px(v) <= 3445 && pz(v) >= 3470 && pz(v) <= 3500;
const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const pot = (v: PlanView) => v.inv('Pot');
const plain = (v: PlanView) => idCount(v, BUCKET);
const gold = (v: PlanView) => v.inv('Golden key');
const iron = (v: PlanView) => v.inv('Iron key');
const noKeys = (v: PlanView) => gold(v) + iron(v) === 0;
const noWater = (v: PlanView) => idCount(v, MURKY) + idCount(v, BLESSED) === 0;
const ess = (v: PlanView) => v.inv(/^rune essence$/i);
const late = (v: PlanView) => started(v) && pot(v) === 0;
const dogNear = (v: PlanView) => nearNpc(v, /^temple guardian$/i);
const talked61 = (v: PlanView) => saidLine(v, /keep it equipped whenever I fight werewolves/i);
// The cell door talk (stage 4 -> 5) ends with Drezel's "find the key to your cell"; it stays in the 10-page dialog history.
const cellDone = (v: PlanView) => saidLine(v, /find the key to your cell/i);
const insideTemple = (v: PlanView) => surface0(v) && px(v) >= 3409 && px(v) <= 3418 && pz(v) >= 3481 && pz(v) <= 3495;
// Walks cannot plan from the temple's upper floors to the dungeon or Varrock: climb down with the ladder and stairs.
const wantDown = (v: PlanView) => (gold(v) > 0 && plain(v) > 0 && cellDone(v)) || late(v);
// Stages 6-7 need the top floor (Iron key, murky or blessed bucket); a walk from outside cannot reach it.
const needTop = (v: PlanView) => iron(v) > 0 || (idCount(v, MURKY) > 0 && noKeys(v)) || idCount(v, BLESSED) > 0;
// The dog room: the ladder landing is (3405,9906), the dog spawns at (3405,9902).
const atLanding = (v: PlanView) => dungeon(v) && pz(v) >= 9904;
// Stages 1-3: a Pot, started, no Bucket yet.
const early = (v: PlanView) => started(v) && pot(v) > 0 && plain(v) === 0 && noKeys(v) && noWater(v);
const atDoor = (v: PlanView) => surface0(v) && px(v) >= 3400 && pz(v) <= 3496;
// Stages 3-4: a Pot and the Bucket, no key or water yet, on the surface; the place tells the three phases apart.
const stage3 = (v: PlanView) => started(v) && pot(v) > 0 && plain(v) > 0 && noKeys(v) && noWater(v) && surface0(v);
// On the top floor with the Pot and the Bucket, no key or water yet.
const cellFloor = (v: PlanView) => pot(v) > 0 && plain(v) > 0 && lvl(v) === 2 && noKeys(v) && noWater(v);

const roald = { npc: 'King Roald', at: at(3222, 3476, 2) };
const drezelDungeon = { npc: '^Drezel$', at: { ...at(3438, 9895, 3), met: MET8 } };
const drezelCell = { npc: '^Drezel$', at: { ...at(3417, 3490, 1, 2), met: MET6 } };
const cellDoor = { ...at(3414, 3489, 1, 2), met: MET6 };
// `pass` and `pass-try` differ only in when.
const barrier = (name: string, when: (v: PlanView) => boolean) =>
    locOp(name, '^Holy barrier$', '^Pass-through$', at(3440, 9889, 2), when, F(4), {
        expect: 'pass through the holy barrier',
    });

export default questPlan(ID, {
    name: 'priest-in-peril',
    description:
        'Priest in Peril to done and stage 61: Roald, knock, dog, bucket, Roald, monk key, cell door, well, monument key swap, Iron key, blessed water on the coffin, 50 rune essence to Drezel, the barrier talk.',
    requires: {
        'a Pot (stage marker) unless the quest is started': v => v.quest(ID) !== 'none' || v.inv('Pot') > 0,
        'no Bucket before the quest starts': v => v.quest(ID) !== 'none' || idCount(v, BUCKET) === 0,
    },
    // Start-only: the essence trips and the shop use them up or swap them once the quest has started.
    needs: [{ item: 'Pot' }, { item: /pickaxe$/i, label: 'pickaxe' }, { item: 'Coins', count: 2 }],
    needsUnless: v => v.quest(ID) !== 'none',
    phases: [
        // Before the essence loop the pack must be nearly empty (3 essence a trip with a junk pack was a bug):
        // wear the Amulet of accuracy, bank the rest of the account's items; keep the pickaxe, Pot (stage marker), coins, 3 food.
        wear('wear-amulet', ['Amulet of accuracy'], v => v.quest(ID) !== 'none' && v.inv('Amulet of accuracy') > 0, {
            onFail: 'continue',
        }),
        phase(
            bank,
            {
                deposit: [{ item: 'Swordfish', count: 7 }],
                depositAllExcept: ['Bronze pickaxe', 'Swordfish', 'Coins', 'Pot', 'Bucket'],
            },
            {
                name: 'bank-junk',
                when: v => v.quest(ID) !== 'none' && v.free < 20 && v.inv('Swordfish') >= 7,
                onFail: 'continue',
            },
        ),
        // --- done: the stage 61 talk, then through the barrier ---
        barrier('pass', v => done(v) && dungeon(v) && talked61(v)),
        talkTo('drezel-61', drezelDungeon, v => done(v) && !east(v) && !talked61(v), F(4)),
        barrier('pass-try', v => done(v) && dungeon(v)),
        // --- stages 8-60: 50 rune essence, Drezel meets us in the dungeon, then takes it ---
        talkTo('give', drezelDungeon, v => late(v) && ess(v) > 0 && !inMine(v), { maxFails: 5 }),
        phase(essenceMine, { action: 'leave' }, { name: 'leave-mine', when: v => inMine(v) && v.full }),
        phase(mining, { rock: 'essence', onFull: 'stop' }, { name: 'mine', when: v => inMine(v) && !v.full }),
        // essence-mine takes no walk tokens: climb out of the dungeon with a travel that has them.
        walk('leave-dungeon', { x: 3405, z: 3504 }, v => late(v) && ess(v) === 0 && dungeon(v), undefined, {
            tolerance: 2,
            met: MET8,
        }),
        phase(
            essenceMine,
            { action: 'enter' },
            { name: 'enter-mine', when: v => late(v) && ess(v) === 0 && !inMine(v) && lvl(v) === 0 },
        ),
        // --- stages 5-7: the cell, the well, the monuments, the coffin ---
        ladderDown('down-ladder', at(3410, 3487, 1, 2), v => lvl(v) === 2 && wantDown(v)),
        stairs('down-stairs', '^Staircase$', '^Climb-down$', at(3416, 3485, 1, 1), v => lvl(v) === 1 && wantDown(v)),
        ladderUp('up-ladder', at(3411, 3485, 1, 1), v => lvl(v) === 1 && needTop(v)),
        stairs('up-stairs', '^Staircase$', '^Climb-up$', at(3415, 3485, 2), v => needTop(v) && insideTemple(v)),
        walk('enter-temple', { x: 3413, z: 3488 }, v => needTop(v) && lvl(v) === 0 && !insideTemple(v), undefined, {
            tolerance: 2,
            met: MET5,
        }),
        phase(
            items,
            { drop: [{ item: '^Pot$' }, { item: '^Bucket$' }] },
            { name: 'drop-marker', when: v => cellFloor(v) && px(v) >= 3416 },
        ),
        talkTo('cell-7', drezelCell, v => cellFloor(v) && px(v) <= 3415),
        talkUse(
            'pour',
            [{ id: BLESSED }],
            '^Coffin$',
            undefined,
            { ...at(3414, 3487, 1, 2), met: MET6 },
            v => idCount(v, BLESSED) > 0,
            { onFail: 'continue' },
        ),
        talkTo('bless', drezelCell, v => idCount(v, MURKY) > 0 && noKeys(v), { onFail: 'continue' }),
        talkUse('unlock', ['^Iron key$'], '^Cell door$', undefined, cellDoor, v => iron(v) > 0, { onFail: 'continue' }),
        talkUse(
            'swap',
            ['^Golden key$'],
            '^Monument$',
            tile(3428, 9890),
            { ...at(3430, 9890), met: MET5 },
            v => gold(v) > 0 && idCount(v, MURKY) > 0,
            { onFail: 'continue' },
        ),
        dialog('cell-choices', v => gold(v) > 0 && plain(v) > 0 && lvl(v) === 2 && dialogOpen(v), undefined, {
            choices: ['Tell me anyway', '^Yes'],
        }),
        talkUse(
            'fill',
            [{ id: BUCKET }],
            '^Well$',
            undefined,
            { ...at(3422, 9889, 2), met: MET5 },
            v => gold(v) > 0 && plain(v) > 0 && cellDone(v) && lvl(v) === 0,
            { onFail: 'continue' },
        ),
        locOp(
            'cell-door',
            '^Cell door$',
            '^Talk-through$',
            cellDoor,
            v => gold(v) > 0 && plain(v) > 0 && !cellDone(v) && lvl(v) !== 2 && !dungeon(v),
        ),
        // --- stage 4: the level 30 monk drops the Golden key ---
        phase(
            combat,
            {
                target: 'Monk of Zamorak',
                level: 30,
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3413, z: 3488, radius: 6 },
                food: FOOD,
                loot: ['Golden key'],
                maxLevelGap: 20,
            },
            {
                name: 'monks',
                when: v => stage3(v) && (pz(v) >= 3459 || px(v) >= 3400),
                until: v => gold(v) > 0,
            },
        ),
        // --- stages 3-4: Roald again, from the shop (the bucket is bought first) ---
        talkTo('roald-dog', roald, v => stage3(v) && pz(v) >= 3446 && pz(v) <= 3458 && px(v) < 3400),
        // The walk north from the shop sticks in Varrock's western square; go round by the east side.
        walk('to-palace', { x: 3216, z: 3452 }, v => stage3(v) && pz(v) < 3446 && px(v) < 3400, undefined, {
            tolerance: 2,
            waypoints: [{ x: 3236, z: 3437 }],
        }),
        buy(
            'bucket',
            'Shop keeper',
            { x: 3218, z: 3413 },
            one('Bucket'),
            v =>
                early(v) &&
                ((surface0(v) && px(v) >= 3400 && pz(v) >= 3498) || (dungeon(v) && !dogNear(v) && !atLanding(v))),
        ),
        // --- stages 1-2: knock, then the dog ---
        dialog('knock-talk', v => early(v) && atDoor(v) && dialogOpen(v), undefined, {
            choices: ['Roald sent me', '^Sure'],
        }),
        phase(
            combat,
            {
                target: 'Temple guardian',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3405, z: 9902, radius: 8 },
                food: FOOD,
                maxLevelGap: 20,
            },
            {
                name: 'dog',
                when: v => early(v) && ((dungeon(v) && (dogNear(v) || atLanding(v))) || atDoor(v)),
                until: v => dungeon(v) && !dogNear(v) && pz(v) <= 9903,
            },
        ),
        locOp('knock', '^Large door$', '^Knock-at$', at(3405, 3489, 2), v => early(v) && surface0(v) && px(v) < 3400),
        talkTo('roald-start', roald, v => v.quest(ID) === 'none', undefined, { choices: ['^Sure'] }),
    ],
    // The quest tab, the keys and waters of the quest, the dialog events and the place; the food and essence are not progress.
    progress: v =>
        progressFlags(v, ID, [
            ['werewolf', talked61],
            ['cell', cellDone],
            ['gold', w => gold(w) > 0],
            ['iron', w => iron(w) > 0],
            ['murky', w => idCount(w, MURKY) > 0],
            ['blessed', w => idCount(w, BLESSED) > 0],
            ['temple', insideTemple],
        ]) +
        '|' +
        (dungeon(v) ? 'dungeon' : inMine(v) ? 'mine' : ''),
    until: v => done(v) && east(v),
});
