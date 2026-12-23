// Scorpion Catcher (server/content/scripts/quests/quest_scorpcatcher, id scorpcatcher, varp 0-?; areas/area_seers/thormac.rs2, seer.rs2),
// start to done. Thormac (Sorcerer's Tower top floor, 2702,3405 L3) starts it and hands the empty Scorpion cage; a Seer (Seers' Village)
// gives the first hint (scorpion near the spiders: Taverley Dungeon, behind a secret wall) which the wall needs. The three
// Kharid scorpions (npcs questscorpiona/b/c, 'Use' the cage on them) are in: A Taverley Dungeon (2877,9796), B Barbarian Outpost
// (2552,3570) (gate needs the Barcrawl: varp barcrawl = 2), C Edgeville Monastery upstairs (3058,3488 L1) (ladder needs Prayer 31
// base and Abbot Langley's invitation: varp prayer_guild). The second Seer hint is not needed. The full cage goes back to Thormac.
// The cage items differ per scorpion held (ids 456 empty, 457 a, 458 ab, 459 ac, 460 b, 461 bc, 462 c, 463 full), so the gates read ids.
// Start save: lib:scorpion-catcher-start (Barcrawl done, Prayer 35, rune melee set, 15 swordfish, 2 antipoison).
import { at } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    cont,
    dialogOpen,
    down,
    eat,
    fight,
    floor,
    go,
    heard,
    held,
    type If,
    inBox,
    inv,
    item,
    not,
    op,
    posZ,
    questSteps,
    ran,
    saidLine,
    stage,
    started,
    tally,
    talk,
    task,
    up,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { lvl } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';

const ID = 'scorpcatcher';
// The cage ids that hold the scorpion(s) asked for, as a held condition.
const cageOf = (...ids: number[]) =>
    tally(v => v.state.inventory.filter(i => ids.includes(i.id)).reduce((a, i) => a + i.count, 0)).some;
const hasA = cageOf(457, 458, 459, 463);
const hasB = cageOf(458, 460, 461, 463);
const hasC = cageOf(459, 461, 462, 463);
const hasCage = cageOf(456, 457, 458, 459, 460, 461, 462, 463);
const full = cageOf(463);
const isStarted = started(ID);
const none = not(begun(ID));
// The Seer's last page; the hint varp is set once the page before it is clicked through.
// The history can miss the page when seer-continue clicks through several at once, so a finished seer-continue counts too.
const hinted = any(saidLine(/see if you can find that scorpion/i), ran('seer-continue').some, hasB, hasA, hasC);
const glass = saidLine(/looking glass/i);
const dusty = inv('Dusty key');
const jail = inv('Jail key');
const joined = heard(/you may join|someone suitable/i);
const surface = posZ.lt(6000);
const underground = posZ.ge(6000);
const wantC = all(isStarted, hasA, hasB, not(hasC));
const onC = all(floor(1), surface, wantC, joined);
const wantA = all(isStarted, hasB, not(hasA), hinted);
const gateOpened = heard(/You unlock the gate/i);
const foundWall = heard(/found a secret door/i);
// Velrak's cell door message; the Jailer's own cell door says the same, so also require no Dusty key yet.
const cellOpen = heard(/You unlock the door/i);
const inTower = inBox(2694, 2708, 3396, 3412);
// Thormac is wanted to start the quest and to hand the full cage back.
const needThormac = any(none, all(isStarted, full));
const antipoison = held(/^Antipoison/);
const THORMAC = { npc: '^Thormac$' };

// The cage used on a Kharid scorpion, the shape of all four catches.
const cage = (name: string, atSpot: ReturnType<typeof at>, when: If, o?: { skip: number }, unreachable?: true) =>
    task(
        name,
        interact,
        {
            target: 'npc',
            name: '^Kharid Scorpion$',
            use: { item: '^Scorpion cage$' },
            ...(unreachable ? { unreachable } : {}),
            at: atSpot,
            expect: 'catch a scorpion',
        },
        when,
        o,
    );

export default questSteps(ID, {
    name: 'scorpion-catcher',
    description:
        'Scorpion Catcher: Thormac, a Seer, the scorpions in the Outpost, Taverley Dungeon and the Monastery upstairs, Thormac again.',
    fails: { retry: 3 },
    // The quest tab, the three scorpions caged (each id set is one), the keys and the dialog and message events.
    flags: {
        hinted,
        joined,
        gate: gateOpened,
        wall: foundWall,
        dusty: dusty.some,
        jail: jail.some,
        cell: cellOpen,
        A: hasA,
        B: hasB,
        C: hasC,
        full,
    },
    steps: [
        stage(
            not(needThormac),
            go('tower-exit', { x: 2705, z: 3398, level: 0 }, [inTower, any(floor(1), floor(2))], { tol: 2 }),
            down('tower-down', [2698, 3405, 2, 3], floor(3), { on: [2699, 3405, 3] }),
        ),
        talk('thormac-finish', THORMAC, [isStarted, full, floor(3)]),
        // The walk planner finds no connector onto the monastery's first floor: climb the ladder by hand.
        up('monastery-up', [3057, 3484], [floor(0), surface, within(3057, 3484, 12), wantC, joined], {
            on: [3057, 3483],
        }),
        // Eating a spare fish between failed attempts changes the inventory, so the idle rail (which fails a plan after
        // three phases that ended where they started) reads the wait for the scorpion to wander as progress.
        eat('wait-eat', '^Swordfish$', [
            onC,
            v => v.last?.status === 'failed' && v.last.phase.startsWith('catch-c'),
            inv('Swordfish').gt(6),
        ]),
        // The scorpion wanders about its table (3059,3486) and the server only lets the cage reach it from some stands:
        // the doorway (3058,3486) or the room beside it (3058,3488). Each attempt that finds it out of reach fails fast
        // ("Cannot reach"), so two stands take turns (a failed one is skipped for the next pick)
        // until the scorpion has moved to a tile one of them reaches (seen: 1 to 4 attempts).
        ...[
            { stand: { x: 3058, z: 3486 }, parity: 0 },
            { stand: { x: 3058, z: 3488 }, parity: 1 },
        ].map(({ stand, parity }) => cage(`catch-c-${parity}`, at(stand.x, stand.z, 1, 1), onC, { skip: 20 }, true)),
        talk('join', who('Abbot Langley', [3058, 3484, 3]), [surface, wantC, not(joined)], {
            ch: ['further into the monastery', 'can I join'],
        }),
        // A far walk does not chain across the dungeon ladder either: climb out first.
        item('anti-post', '^Antipoison', 'Drink', [hasA, underground, antipoison, ran('anti-post').none], { skip: 3 }),
        // The pocket's wall is searched again from inside to get out.
        op(
            'wall-out',
            'Old wall',
            'Search',
            [2877, 9797],
            [isStarted, hasA, underground, posZ.le(9798), within(2877, 9797, 3)],
            {
                unreachable: true,
            },
        ),
        go('dungeon-exit', { x: 2884, z: 3399, level: 0 }, [isStarted, hasA, underground], {
            tol: 2,
            p: { waypoints: [{ x: 2884, z: 9798 }] },
        }),
        stage(
            wantA,
            // A far walk does not chain onto the dungeon ladder in one plan: stand at the ladder first.
            go('to-taverley', { x: 2884, z: 3399, level: 0 }, [surface, not(within(2884, 3399, 6))], { tol: 2 }),
            cage('catch-a', at(2876, 9797, 3), foundWall),
            // The scorpion sits in a pocket behind the Old wall (2875,9799), itself in a part of the dungeon behind the
            // Dusty key gate (2924,9803); Velrak (jail cell 2931,9685) hands the key once a Jailer's Jail key opens his door.
            item('anti-pre', '^Antipoison', 'Drink', [gateOpened, not(foundWall), antipoison, ran('anti-pre').none], {
                skip: 3,
            }),
            op('wall', 'Old wall', 'Search', [2876, 9799], [not(foundWall), gateOpened], { unreachable: true }),
            use('gate', 'Dusty key', /^(Gate|Door)$/, [2925, 9803], [dusty.some, not(gateOpened)], {
                on: [2924, 9803],
            }),
            stage(
                dusty.none,
                talk('velrak', { npc: '^Velrak the explorer$' }, [jail.some, cellOpen], {
                    ch: ['know anywhere good', 'Yes please'],
                    obtains: ['Dusty key'],
                }),
                use('cell', 'Jail key', 'Door', [2930, 9690], [jail.some, not(cellOpen)], { on: [2931, 9690] }),
                fight('jailer', 'Jailer', [2933, 9693, 6], [jail.none, not(gateOpened)], {
                    p: { food: ['Swordfish'], loot: ['Jail key'] },
                    until: jail.some,
                    skip: 4,
                }),
            ),
        ),
        cage('catch-b', at(2552, 3570, 3), [isStarted, hinted, not(hasB)]),
        talk('seer', who('Seer', [2716, 3485, 4]), [isStarted, hasCage, not(glass)], {
            ch: ['locate some scorpions|Where did you say'],
        }),
        stage(
            [isStarted, glass, not(hinted)],
            // The Seer's scene closes its dialog while he gazes into the mirror (9 ticks): wait for the next page, then click on.
            cont('seer-continue', [dialogOpen, v => v.state.dialog.options.length <= 1], { skip: 12 }),
            ...[0, 1].map(parity =>
                cont(`seer-gap-${parity}`, [not(dialogOpen), v => Math.floor(v.state.tick / 4) % 2 === parity], {
                    skip: 20,
                }),
            ),
        ),
        talk('thormac-start', THORMAC, [none, floor(3)], { ch: ['What do you need', 'in it for me', 'Ok, I will'] }),
        stage(
            needThormac,
            // The walk planner finds no connector onto level 3 of the Sorcerer's Tower (its ladder is the only way up),
            // so the last climb is a plain interact; the first two floors are walked.
            up('tower-up', [2698, 3405, 1, 2], [floor(2), inTower], { on: [2699, 3405, 2] }),
            go('to-tower', { x: 2698, z: 3405, level: 2 }, [tally(lvl).lt(3), not(all(floor(2), inTower))], { tol: 1 }),
        ),
    ],
});
