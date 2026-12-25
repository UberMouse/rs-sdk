// Priest in Peril (server/content/scripts/quests/quest_priestperil, areas/area_mausoleum, areas/area_varrock/scripts/king_roald.rs2)
// from the start to quest done AND stage 61 (the barrier talk), chosen from held items, position and what is seen.
// The quest tab shows only none/started/done, so the stages in between ride on these markers:
//   * A Pot is the "before stage 8" flag (dropped with the empty Bucket once Drezel has been told of the coffin);
//     started without a Pot = the essence era.
//   * No Bucket + Pot = stages 1-3 (Roald, knock, dog); the Bucket is bought after the dog, so its presence = stage 3+.
//     The door's knock tells stages 1, 2 and 3 apart (a choice, "go kill the horrible dog", "go tell the King"), and
//     the dog is fought only once the knock has said stage 2. It is dead by the journal, read again after each fight, by
//     its refusal ("helpless dog") in the messages, or by the knock's stage 3 page. Never by the fight's own count: the
//     server gives the kill to whoever did the most damage, and with another player at it the quest stays at stage 2.
//   * Roald's second talk (stage 3 -> 4) is known by its last page, or by the journal.
//   * Golden key + plain Bucket on level 2 = the cell door talk is done (stage 5); on level 0 it is not yet.
//   * Murky/blessed bucket and Iron/Golden keys mark stages 5-7 by themselves.
//   * Stage 61: Drezel's last line ("I will keep it equipped whenever I fight werewolves") stays in the client's
//     dialog history (10 pages), and the barrier only passes at 61, landing on the Morytania side (3423,3485).
// Needs: Rune Mysteries done (essence teleport), a Pot, a pickaxe, 2+ coins, melee gear (combat ~50) and food.
import { FOODS, PLAIN_FOOD } from '@conductor/lib/food';
import { exact, pattern, PICKAXE, tiers } from '@conductor/lib/intents';
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, one, upTo } from '@conductor/plans/lib/phases';
import { banked, free } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    begun,
    buy,
    type Cond,
    cont,
    dialogOpen,
    did,
    down,
    drop,
    fight,
    finished,
    floor,
    go,
    heard,
    type If,
    inBox,
    inv,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    raw,
    readJournal,
    refit,
    rep,
    saidLine,
    saidPage,
    stage,
    staged,
    stairs,
    started,
    talk,
    tally,
    task,
    total,
    up,
    useEach,
    wear,
    who,
    written,
} from '@conductor/plans/lib/quest-steps';
import { idCount, px, pz } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import essenceMine from '@conductor/tasks/essence-mine';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import mining from '@conductor/tasks/mining';

const ACCURACY = exact('Amulet of accuracy', 'all the account has for the neck here');

const ID = 'priestperil';
const FOOD = [...FOODS];
const MET = ['quest:priestperil>=4'];
// Walk tokens per gate (wiki/world/gate-list.ts): the dungeon Gate 1 needs >=5, Gate 2 >=8, the cell door >=6.
const MET5 = [...MET, 'quest:priestperil>=5'];
const MET6 = [...MET5, 'quest:priestperil>=6'];
const MET8 = [...MET6, 'quest:priestperil>=8'];
const BUCKET = 1925;
const MURKY = 2953;
const BLESSED = 2954;

const dungeon = posZ.gt(9000);
const inMine = (v: PlanView) => px(v) >= 2880 && px(v) < 2944 && pz(v) >= 4800 && pz(v) < 4864;
const surface0 = all(floor(0), not(dungeon), not(inMine));
// The Morytania side of the holy barrier, east of the temple (the barrier lands at (3423,3485)).
const east = all(surface0, inBox(3420, 3445, 3470, 3500));
const done = finished(ID);
const pot = inv('Pot');
const ofId = (id: number) => tally(v => idCount(v, id));
const plain = ofId(BUCKET);
const murky = ofId(MURKY);
const blessed = ofId(BLESSED);
const gold = inv('Golden key');
const iron = inv('Iron key');
const noWater = total(murky, blessed).none;
const ess = inv(/^rune essence$/i);
/**
 * The Pot is gone but the journal, read as the plan started, has not got to Drezel's essence: a death dropped the pack, so
 * the Pot marks nothing. `drop-marker` later in the same run leaves it on purpose.
 */
const packLost = all(
    started(ID),
    pot.none,
    ran('drop-marker').none,
    written(ID, /King Roald/),
    not(written(ID, /head downstairs to the monument|fifty rune essence/)),
);
const late = all(started(ID), pot.none, not(packLost));
const noPickaxe: Cond = v => v.held(PICKAXE) === 0;
/** One or two free slots short of the 25 an essence trip needs. */
const twoShort = all(free.ge(23), free.lt(25));
const talked61 = saidLine(/keep it equipped whenever I fight werewolves/i);
/** The cell is open (stages 6 on), by the journal as the plan started: no key is needed again, and one still held marks nothing. */
const cellOpen = written(ID, /used a key from the monument to open the cell door/);
/** Another Bucket is banked. */
const bucketSpare = banked('Bucket');
const noKeys = any(total(gold, iron).none, cellOpen);
/** Stage 7 after a death: the vampire is trapped already, and only Drezel is left up there. */
const trapped = all(written(ID, /trap the vampire in his coffin/), ran('drop-marker').none, plain.some, pot.some);
/** The well before the monument's key is had, or with the cell open and no water poured yet. */
const forWater = any(gold.some, all(cellOpen, not(trapped), ran('pour').none));
// The cell door talk (stage 4 -> 5) ends with Drezel's "find the key to your cell"; it stays in the 10-page dialog history.
// The journal tells it, too, after a restart, as it does the knock and the dog below.
const says = (re: RegExp) => written(ID, re);
const cellDone = any(saidLine(/find the key to your cell/i), says(/makeshift cell upstairs/));
const insideTemple = all(surface0, inBox(3409, 3418, 3481, 3495));
// Walks cannot plan from the temple's upper floors to the dungeon or Varrock: climb down with the ladder and stairs.
const wantDown = any(all(forWater, plain.some, cellDone), late);
// Stages 6-7 need the top floor (Iron key, murky or blessed bucket); a walk from outside cannot reach it.
const needTop = any(all(iron.some, not(cellOpen)), all(murky.some, noKeys), blessed.some, all(cellOpen, trapped));
// The stage 2 pages (agreeing, the reminder) and the stage 3 one, of the temple door's knock.
const agreed = any(saidPage(/one dead dog coming up|go kill the horrible dog/i), says(/annoying dog below/));
const helpless = heard(/helpless dog/i);
const dogDead: Cond = any(saidPage(/go tell the King/i), helpless, says(/kill it, which I did easily/));
/** Whose kill the last fight was, only the journal says, read after it; a client that publishes none has the dog's refusal. */
const dogUnread: Cond = all(ran('dog').some, not(says(/kill it, which I did easily/)), v => {
    const age = v.journalAge(ID);
    return typeof age === 'number' ? age > 0 : v.runs('journal-dog') < 2;
});
/** The journal has the dog alive: the way back to it for a Bucket bought too soon, from anywhere. */
const dogAhead = all(says(/annoying dog below/), not(dogDead));
// Stages 1-3: a Pot, started, no Bucket yet.
const early = all(started(ID), pot.some, any(plain.none, dogAhead), noKeys, noWater);
const atDoor = all(surface0, posX.ge(3400), posZ.le(3496));
// Stages 3-4: a Pot and the Bucket, no key or water yet, on the surface; the place tells the three phases apart.
const bucketed = all(started(ID), pot.some, plain.some, not(dogAhead), noKeys, not(cellOpen), noWater);
const stage3 = all(bucketed, surface0);
// On the top floor with the Pot and the Bucket, no key or water yet.
const cellFloor = all(pot.some, plain.some, floor(2), noKeys, noWater);

// Both by a page the game shows only past the stage they stand for: a talk that closes early ends done all the same.
// Roald has heard of the dog: only from then on is the temple open, where the monks are.
const told = any(saidPage(/safeguard my kingdom|ensured the border with Morytania/i), says(/When I told Roald/));
/** Drezel, freed, is on his way down: only from then on does the dungeon's second gate open. */
const freed = any(saidPage(/meet you down(stairs)? by the monument/i), says(/head downstairs to the monument/));
/** A fight is next and a lost one ate the food, without which the fight is refused. */
const unfed = all(
    any(all(early, agreed, not(dogDead)), all(stage3, told)),
    v => FOOD.every(f => v.inv(f) === 0),
    did('refit').none,
    ran('refit').lt(3),
);

const roald = who(/King Roald/, [3222, 3476, 2]);
const drezelDungeon = who('Drezel', { ...at(3438, 9895, 3), met: MET8 });
const drezelCell = who('Drezel', { ...at(3417, 3490, 1, 2), met: MET6 });
const cellDoor = { ...at(3414, 3489, 1, 2), met: MET6 };
// `pass` and `pass-try` differ only in when.
const barrier = (name: string, when: If) =>
    op(name, 'Holy barrier', 'Pass-through', [3440, 9889, 2], when, {
        skip: 4,
        expect: 'pass through the holy barrier',
    });

export default questSteps(ID, {
    name: 'priest-in-peril',
    description:
        'Priest in Peril to done and stage 61: Roald, knock, dog, bucket, Roald, monk key, cell door, well, monument key swap, Iron key, blessed water on the coffin, 50 rune essence to Drezel, the barrier talk.',
    requires: {
        'a Pot (stage marker) unless the quest is started': any(begun(ID), pot.some),
        'no Bucket before the quest starts': any(begun(ID), plain.none),
    },
    // Start-only: the essence trips and the shop use them up or swap them once the quest has started.
    needs: [{ item: 'Pot' }, { item: PICKAXE }, { item: 'Coins', count: 2 }],
    needsUnless: begun(ID),
    fails: { retry: 3 },
    steps: [
        readJournal(ID, 'roald-start'),
        // One look a fight, between two blows if need be: the last hit taken counts as an attack for ten ticks, and to wait
        // them out let the next dog in. The quest moves on only as the dead dog is gone, some ticks after its last Hitpoint
        // (temple_guardian.rs2), so the journal is read again until it says so.
        cont('dog-box', [early, dogUnread, dialogOpen], { skip: 3 }),
        task(
            'journal-dog',
            journal,
            { quest: ID, inFight: true, expect: 'which I did easily', withinTicks: 10 },
            [early, dogUnread],
            { skip: 6 },
        ),
        // After a death: what the route's priest-kit took, from the bank, and what the bank has not got from the shops.
        // Never the Pot: from the essence on, holding one says the quest is at its start (`pot-again` buys it before that).
        refit(
            undefined,
            [
                [PICKAXE, 1],
                ['Coins', 300],
                [PLAIN_FOOD, 10],
            ],
            any(all(surface0, any(packLost, all(late, noPickaxe))), all(unfed, not(insideTemple))),
        ),
        // the bank task takes no walk tokens: out of the temple with a travel that has them
        go('leave-temple', { x: 3405, z: 3489 }, [unfed, insideTemple], { tol: 2, p: { met: MET } }),
        buy('pot-again', 'Shop keeper', { x: 3218, z: 3413 }, one('Pot'), [packLost, surface0]),
        buy(
            'pickaxe-again',
            'Bob',
            { x: 3231, z: 3203 },
            one(exact('Bronze pickaxe', 'the cheapest Bob sells, for the essence')),
            [late, noPickaxe, surface0],
        ),
        // Before the essence loop the pack must be nearly empty (3 essence a trip with a junk pack was a bug):
        // wear the Amulet of accuracy, bank the rest of the account's items; keep the pickaxe, Pot (stage marker), coins, 3 food.
        wear('wear-amulet', [ACCURACY], [begun(ID), ACCURACY], {
            skip: true,
            optionalItems: [ACCURACY],
        }),
        task(
            'bank-junk',
            bank,
            {
                // Of the teleport runes only Varrock's: 50 essence already takes a third trip with three slots gone.
                depositAllExcept: [...tiers(PICKAXE), 'Coins', 'Pot', 'Bucket', 'Law rune', 'Air rune', 'Fire rune'],
                withdraw: [{ fill: PLAIN_FOOD, count: 3 }],
            },
            [begun(ID), free.lt(20), inv(PLAIN_FOOD).ge(7)],
            { skip: true },
        ),
        // --- done: the stage 61 talk, then through the barrier ---
        stage(
            done,
            // Only a pack that could not be slimmed takes a third essence trip and overshoots the 50: leftovers would starve
            // the next quest. In the dungeon only, where the quest ends: a later run elsewhere drops nothing.
            drop('drop-essence', ['Rune essence'], [dungeon, ess.some]),
            barrier('pass', [dungeon, talked61]),
            // Talked to before a restart he says another line, so one finished talk sends the bot to the barrier.
            talk(
                'drezel-61',
                drezelDungeon,
                [not(east), not(talked61), not(v => v.last?.phase === 'drezel-61' && v.last.status === 'done')],
                { skip: 4 },
            ),
            barrier('pass-try', dungeon),
        ),
        // --- stages 8-60: 50 rune essence, Drezel meets us in the dungeon, then takes it ---
        talk('give', drezelDungeon, [late, ess.some, not(inMine)]),
        task('leave-mine', essenceMine, { action: 'leave' }, [inMine, v => v.full]),
        // A rock it cannot get at costs it 300 ticks a try.
        task('mine', mining, { rock: 'essence', onFull: 'stop' }, [inMine, v => !v.full], { retry: 2 }),
        stage(
            [late, ess.none],
            // 50 essence in two trips needs 25 free slots: the pickaxe, the coins (jungle-potion's fare) and 1 food. Food is
            // dropped only when at most 2 drops get there, so never more than 2, across restarts too.
            rep('slim-pack', 2, name =>
                drop(
                    name,
                    [{ item: pattern(PLAIN_FOOD).source, count: 1 }],
                    [not(inMine), twoShort, inv(PLAIN_FOOD).ge(2)],
                ),
            ),
            // essence-mine takes no walk tokens: climb out of the dungeon with a travel that has them.
            go('leave-dungeon', { x: 3405, z: 3504 }, dungeon, { tol: 2, p: { met: MET8 } }),
            task('enter-mine', essenceMine, { action: 'enter' }, [not(inMine), floor(0)]),
        ),
        // --- stages 5-7: the cell, the well, the monuments, the coffin ---
        down('down-ladder', [3410, 3487, 1, 2], [floor(2), wantDown]),
        stairs('down-stairs', 'Staircase', 'Climb-down', [3416, 3485, 1, 1], [floor(1), wantDown]),
        up('up-ladder', [3411, 3485, 1, 1], [floor(1), needTop]),
        stairs('up-stairs', 'Staircase', 'Climb-up', [3415, 3485, 2], [needTop, insideTemple]),
        go('enter-temple', { x: 3413, z: 3488 }, [needTop, floor(0), not(insideTemple)], { tol: 2, p: { met: MET5 } }),
        stage(
            cellFloor,
            // not on the place: a failed talk ends in the cell too, and without the Pot the plan goes down to a locked gate
            // the last Bucket is kept for the quests after this one: the essence takes three trips with it or without
            raw(c =>
                phase(
                    items,
                    (v: PlanView) => ({
                        drop: ['Pot', ...(bucketSpare(v) ? ['Bucket'] : [])].map(i => ({ item: `^${i}$` })),
                    }),
                    { ...c.fails, name: 'drop-marker', when: staged(c, freed) },
                ),
            ),
            talk('cell-7', drezelCell, not(freed)),
        ),
        useEach('pour', [{ id: BLESSED }], 'Coffin', { ...at(3414, 3487, 1, 2), met: MET6 }, blessed.some),
        talk('bless', drezelCell, [murky.some, noKeys]),
        useEach('unlock', ['Iron key'], 'Cell door', cellDoor, [iron.some, not(cellOpen)]),
        useEach(
            'swap',
            ['Golden key'],
            'Monument',
            { ...at(3430, 9890), met: MET5 },
            [gold.some, murky.some, not(cellOpen)],
            {
                on: [3428, 9890],
            },
        ),
        stage(
            [forWater, plain.some],
            cont('cell-choices', [floor(2), dialogOpen], { ch: ['Tell me anyway', '^Yes'] }),
            useEach('fill', [{ id: BUCKET }], 'Well', { ...at(3422, 9889, 2), met: MET5 }, [cellDone, floor(0)]),
            // The client's reach probe calls the door unreachable from the one tile it is talked through from.
            op('cell-door', 'Cell door', 'Talk-through', cellDoor, [not(cellDone), not(dungeon)], {
                unreachable: true,
            }),
        ),
        // The dog killed with the Bucket in the pack: the shop's walk, the usual way up, is none.
        go('leave-crypt', { x: 3405, z: 3504 }, [bucketed, dungeon], { tol: 2 }),
        stage(
            stage3,
            // --- stage 4: the level 30 monk drops the Golden key ---
            fight('monks', 'Monk of Zamorak', [3413, 3488, 6], told, {
                p: {
                    level: 30,
                    skill: 'Strength',
                    allowMaxed: true,
                    food: FOOD,
                    loot: ['Golden key'],
                    maxLevelGap: 20,
                },
                until: gold.some,
                once: true,
            }),
            // --- stages 3-4: Roald again, from the shop (the bucket is bought first) ---
            // The walk north from the shop sticks in Varrock's western square; go round by the east side.
            go('to-palace', { x: 3216, z: 3452 }, [posZ.lt(3446), posX.lt(3400)], {
                tol: 2,
                p: { waypoints: [{ x: 3236, z: 3437 }] },
            }),
            talk('roald-dog', roald),
        ),
        stage(
            early,
            // the shop had none: the tutorial's, which the opening banked
            task(
                'banked-bucket',
                bank,
                { withdraw: [upTo('Bucket', 1)] },
                [dogDead, ran('bucket').some, v => (v.bank('Bucket') ?? 1) > 0],
                { optionalItems: ['Bucket'], skip: 2 },
            ),
            buy('bucket', 'Shop keeper', { x: 3218, z: 3413 }, one('Bucket'), dogDead, { skip: 3 }),
            // --- stages 1-2: knock, then the dog ---
            cont('knock-talk', [atDoor, dialogOpen], { ch: ['Roald sent me', '^Sure'] }),
            fight('dog', 'Temple guardian', [3405, 9902, 8], [agreed, not(dogDead), not(dogUnread)], {
                p: { skill: 'Strength', allowMaxed: true, food: FOOD, maxLevelGap: 20, kills: 1 },
                until: helpless,
                once: true,
            }),
            op('knock', 'Large door', 'Knock-at', [3405, 3489, 2], [not(agreed), not(dogDead)]),
        ),
        talk('roald-start', roald, not(begun(ID)), { ch: ['^Sure'] }),
    ],
    // The quest tab, the keys and waters of the quest, the dialog events and the place; the food and essence are not progress.
    flags: {
        werewolf: talked61,
        cell: cellDone,
        gold: gold.some,
        iron: iron.some,
        murky: murky.some,
        blessed: blessed.some,
        temple: insideTemple,
        agreed,
        dog: dogDead,
        dungeon,
        mine: inMine,
    },
    until: all(done, east),
});
