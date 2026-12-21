// Scorpion Catcher (server/content/scripts/quests/quest_scorpcatcher, id scorpcatcher, varp 0-?; areas/area_seers/thormac.rs2, seer.rs2),
// start to done. Thormac (Sorcerer's Tower top floor, 2702,3405 L3) starts it and hands the empty Scorpion cage; a Seer (Seers' Village)
// gives the first hint (scorpion near the spiders: Taverley Dungeon, behind a secret wall) which the wall needs. The three
// Kharid scorpions (npcs questscorpiona/b/c, 'Use' the cage on them) are in: A Taverley Dungeon (2877,9796), B Barbarian Outpost
// (2552,3570) (gate needs the Barcrawl: varp barcrawl = 2), C Edgeville Monastery upstairs (3058,3488 L1) (ladder needs Prayer 31
// base and Abbot Langley's invitation: varp prayer_guild). The second Seer hint is not needed. The full cage goes back to Thormac.
// The cage items differ per scorpion held (ids 456 empty, 457 a, 458 ab, 459 ac, 460 b, 461 bc, 462 c, 463 full), so the gates read ids.
// Start save: lib:scorpion-catcher-start (Barcrawl done, Prayer 35, rune melee set, 15 swordfish, 2 antipoison).
import { type PlanView, phase } from '@conductor/lib/plan';
import {
    at,
    dialog,
    eat,
    F,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    type Opts,
    talkTo,
    tile,
    walk,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { lvl, px, pz, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';

const ID = 'scorpcatcher';
const idCount = (v: PlanView, ids: number[]) =>
    v.state.inventory.filter(i => ids.includes(i.id)).reduce((a, i) => a + i.count, 0);
const hasA = (v: PlanView) => idCount(v, [457, 458, 459, 463]) > 0;
const hasB = (v: PlanView) => idCount(v, [458, 460, 461, 463]) > 0;
const hasC = (v: PlanView) => idCount(v, [459, 461, 462, 463]) > 0;
const hasCage = (v: PlanView) => idCount(v, [456, 457, 458, 459, 460, 461, 462, 463]) > 0;
const full = (v: PlanView) => idCount(v, [463]) > 0;
const said = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => d.text.some(t => re.test(t)));
const heard = (v: PlanView, re: RegExp) => said(v, re) || v.state.gameMessages.some(m => re.test(m.text));
const started = (v: PlanView) => questStarted(v, ID);
const none = (v: PlanView) => v.quest(ID) === 'none';
// The Seer's last page; the hint varp is set once the page before it is clicked through.
// The history can miss the page when seer-continue clicks through several at once, so a finished seer-continue counts too.
const hinted = (v: PlanView) =>
    said(v, /see if you can find that scorpion/i) || v.runs('seer-continue') > 0 || hasB(v) || hasA(v) || hasC(v);
const glass = (v: PlanView) => said(v, /looking glass/i);
const dusty = (v: PlanView) => v.inv('Dusty key');
const jail = (v: PlanView) => v.inv('Jail key');
const onC = (v: PlanView) => lvl(v) === 1 && pz(v) < 6000 && started(v) && hasA(v) && hasB(v) && !hasC(v) && joined(v);
const wantA = (v: PlanView) => started(v) && hasB(v) && !hasA(v) && hinted(v);
const gateOpened = (v: PlanView) => heard(v, /You unlock the gate/i);
const foundWall = (v: PlanView) => heard(v, /found a secret door/i);
// Velrak's cell door message; the Jailer's own cell door says the same, so also require no Dusty key yet.
const cellOpen = (v: PlanView) => heard(v, /You unlock the door/i);
const near = (v: PlanView, x: number, z: number, r: number) => Math.abs(px(v) - x) <= r && Math.abs(pz(v) - z) <= r;
const inTower = (v: PlanView) => px(v) >= 2694 && px(v) <= 2708 && pz(v) >= 3396 && pz(v) <= 3412;
// Thormac is wanted to start the quest and to hand the full cage back.
const needThormac = (v: PlanView) => none(v) || (started(v) && full(v));
const joined = (v: PlanView) => heard(v, /you may join|someone suitable/i);

// The cage used on a Kharid scorpion, the shape of all four catches.
const cage = (
    name: string,
    atSpot: ReturnType<typeof at>,
    when: (v: PlanView) => boolean,
    opts: Opts,
    unreachable?: true,
) =>
    phase(
        interact,
        {
            target: 'npc',
            name: '^Kharid Scorpion$',
            use: { item: '^Scorpion cage$' },
            ...(unreachable ? { unreachable } : {}),
            at: atSpot,
            expect: 'catch a scorpion',
        },
        { ...opts, name, when },
    );

export default questPlan(ID, {
    name: 'scorpion-catcher',
    description:
        'Scorpion Catcher: Thormac, a Seer, the scorpions in the Outpost, Taverley Dungeon and the Monastery upstairs, Thormac again.',
    // The quest tab, the three scorpions caged (each id set is one), the keys and the dialog and message events.
    progress: v =>
        progressFlags(v, ID, [
            ['hinted', hinted],
            ['joined', joined],
            ['gate', gateOpened],
            ['wall', foundWall],
            ['dusty', w => dusty(w) > 0],
            ['jail', w => jail(w) > 0],
            ['cell', cellOpen],
            ['A', hasA],
            ['B', hasB],
            ['C', hasC],
            ['full', full],
        ]),
    phases: [
        walk(
            'tower-exit',
            { x: 2705, z: 3398, level: 0 },
            v => !needThormac(v) && inTower(v) && (lvl(v) === 1 || lvl(v) === 2),
            { maxFails: 3 },
            { tolerance: 2 },
        ),
        ladderDown(
            'tower-down',
            at(2698, 3405, 2, 3),
            v => !needThormac(v) && lvl(v) === 3,
            { maxFails: 3 },
            { tile: tile(2699, 3405, 3) },
        ),
        talkTo('thormac-finish', { npc: '^Thormac$' }, v => started(v) && full(v) && lvl(v) === 3, { maxFails: 3 }),
        // The walk planner finds no connector onto the monastery's first floor: climb the ladder by hand.
        ladderUp(
            'monastery-up',
            at(3057, 3484),
            v =>
                lvl(v) === 0 &&
                pz(v) < 6000 &&
                near(v, 3057, 3484, 12) &&
                started(v) &&
                hasA(v) &&
                hasB(v) &&
                !hasC(v) &&
                joined(v),
            { maxFails: 3 },
            { tile: tile(3057, 3483) },
        ),
        // Eating a spare fish between failed attempts changes the inventory, so the idle rail (which fails a plan after
        // three phases that ended where they started) reads the wait for the scorpion to wander as progress.
        eat(
            'wait-eat',
            '^Swordfish$',
            v => onC(v) && v.last?.status === 'failed' && v.last.phase.startsWith('catch-c') && v.inv('Swordfish') > 6,
            { maxFails: 3 },
        ),
        // The scorpion wanders about its table (3059,3486) and the server only lets the cage reach it from some stands:
        // the doorway (3058,3486) or the room beside it (3058,3488). Each attempt that finds it out of reach fails fast
        // ("Cannot reach"), so two stands take turns (a failed one is skipped for the next pick)
        // until the scorpion has moved to a tile one of them reaches (seen: 1 to 4 attempts).
        ...[
            { stand: { x: 3058, z: 3486 }, parity: 0 },
            { stand: { x: 3058, z: 3488 }, parity: 1 },
        ].map(({ stand, parity }) => cage(`catch-c-${parity}`, at(stand.x, stand.z, 1, 1), v => onC(v), F(20), true)),
        talkTo(
            'join',
            { npc: '^Abbot Langley$', at: at(3058, 3484, 3) },
            v => pz(v) < 6000 && started(v) && hasA(v) && hasB(v) && !hasC(v) && !joined(v),
            { maxFails: 3 },
            { choices: ['further into the monastery', 'can I join'] },
        ),
        // A far walk does not chain across the dungeon ladder either: climb out first.
        itemOp(
            'anti-post',
            '^Antipoison',
            '^Drink$',
            v => hasA(v) && pz(v) >= 6000 && v.inv(/^Antipoison/) > 0 && v.runs('anti-post') === 0,
            F(3),
        ),
        // The pocket's wall is searched again from inside to get out.
        locOp(
            'wall-out',
            '^Old wall$',
            '^Search$',
            at(2877, 9797),
            v => started(v) && hasA(v) && pz(v) >= 6000 && pz(v) <= 9798 && near(v, 2877, 9797, 3),
            { maxFails: 3 },
            { unreachable: true },
        ),
        walk(
            'dungeon-exit',
            { x: 2884, z: 3399, level: 0 },
            v => started(v) && hasA(v) && pz(v) >= 6000,
            { maxFails: 3 },
            {
                tolerance: 2,
                waypoints: [{ x: 2884, z: 9798 }],
            },
        ),
        // A far walk does not chain onto the dungeon ladder in one plan: stand at the ladder first.
        walk(
            'to-taverley',
            { x: 2884, z: 3399, level: 0 },
            v => started(v) && hasB(v) && !hasA(v) && hinted(v) && pz(v) < 6000 && !near(v, 2884, 3399, 6),
            { maxFails: 3 },
            { tolerance: 2 },
        ),
        cage('catch-a', at(2876, 9797, 3), v => wantA(v) && foundWall(v), { maxFails: 3 }),
        // The scorpion sits in a pocket behind the Old wall (2875,9799), itself in a part of the dungeon behind the
        // Dusty key gate (2924,9803); Velrak (jail cell 2931,9685) hands the key once a Jailer's Jail key opens his door.
        itemOp(
            'anti-pre',
            '^Antipoison',
            '^Drink$',
            v => wantA(v) && gateOpened(v) && !foundWall(v) && v.inv(/^Antipoison/) > 0 && v.runs('anti-pre') === 0,
            F(3),
        ),
        locOp(
            'wall',
            '^Old wall$',
            '^Search$',
            at(2876, 9799),
            v => wantA(v) && !foundWall(v) && gateOpened(v),
            { maxFails: 3 },
            { unreachable: true },
        ),
        interactUse(
            'gate',
            '^Dusty key$',
            '^(Gate|Door)$',
            at(2925, 9803),
            v => wantA(v) && dusty(v) > 0 && !gateOpened(v),
            { maxFails: 3 },
            { tile: tile(2924, 9803) },
        ),
        talkTo(
            'velrak',
            { npc: '^Velrak the explorer$' },
            v => wantA(v) && dusty(v) === 0 && jail(v) > 0 && cellOpen(v),
            { maxFails: 3 },
            { choices: ['know anywhere good', 'Yes please'] },
        ),
        interactUse(
            'cell',
            '^Jail key$',
            '^Door$',
            at(2930, 9690),
            v => wantA(v) && dusty(v) === 0 && jail(v) > 0 && !cellOpen(v),
            { maxFails: 3 },
            { tile: tile(2931, 9690) },
        ),
        phase(
            combat,
            {
                target: 'Jailer',
                area: { x: 2933, z: 9693, radius: 6 },
                food: ['Swordfish'],
                loot: ['Jail key'],
            },
            {
                name: 'jailer',
                when: v => wantA(v) && dusty(v) === 0 && jail(v) === 0 && !gateOpened(v),
                until: v => jail(v) > 0,
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        cage('catch-b', at(2552, 3570, 3), v => started(v) && hinted(v) && !hasB(v), { maxFails: 3 }),
        talkTo(
            'seer',
            { npc: '^Seer$', at: at(2716, 3485, 4) },
            v => started(v) && hasCage(v) && !glass(v),
            { maxFails: 3 },
            { choices: ['locate some scorpions|Where did you say'] },
        ),
        // The Seer's scene closes its dialog while he gazes into the mirror (9 ticks): wait for the next page, then click on.
        dialog(
            'seer-continue',
            v => started(v) && glass(v) && !hinted(v) && v.state.dialog.isOpen && v.state.dialog.options.length <= 1,
            F(12),
        ),
        ...[0, 1].map(parity =>
            dialog(
                `seer-gap-${parity}`,
                v =>
                    started(v) &&
                    glass(v) &&
                    !hinted(v) &&
                    !v.state.dialog.isOpen &&
                    Math.floor(v.state.tick / 4) % 2 === parity,
                F(20),
            ),
        ),
        talkTo(
            'thormac-start',
            { npc: '^Thormac$' },
            v => none(v) && lvl(v) === 3,
            { maxFails: 3 },
            {
                choices: ['What do you need', 'in it for me', 'Ok, I will'],
            },
        ),
        // The walk planner finds no connector onto level 3 of the Sorcerer's Tower (its ladder is the only way up),
        // so the last climb is a plain interact; the first two floors are walked.
        ladderUp(
            'tower-up',
            at(2698, 3405, 1, 2),
            v => needThormac(v) && lvl(v) === 2 && inTower(v),
            { maxFails: 3 },
            { tile: tile(2699, 3405, 2) },
        ),
        walk(
            'to-tower',
            { x: 2698, z: 3405, level: 2 },
            v => needThormac(v) && lvl(v) < 3 && !(lvl(v) === 2 && inTower(v)),
            { maxFails: 3 },
            { tolerance: 1 },
        ),
    ],
});
