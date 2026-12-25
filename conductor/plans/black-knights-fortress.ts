// Black Knights' Fortress (quest id fortress; server/content/scripts/quests/quest_blackknight). Sir Amik's spy work: in by the
// guards' door in their uniform, listen at the grill, drop a plain cabbage on the witch's cauldron, back to Falador.
// The grill and the hole are in two parts of the fortress that no inside way joins: the grill hangs off the secret wall and
// four ladders, the hole off the banquet hall, whose door a guard minds and whose Black Knights attack whoever goes in.
// They hit for little and are run past, never fought.
import { exact } from '@conductor/lib/intents';
import { missingRunes, TELEPORTS } from '@conductor/actions/teleport';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    did,
    flee,
    floor,
    heard,
    inBox,
    inv,
    not,
    op,
    questSteps,
    raw,
    readJournal,
    saidPage,
    stage,
    talk,
    task,
    use,
    wear,
    who,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';
import pick from '@conductor/tasks/pick';
import teleport from '@conductor/tasks/teleport';

const ID = 'fortress';
const UNIFORM = "what the fortress' guards wear";
const HELM = exact('Bronze med helm', UNIFORM);
const BODY = exact('Iron chainbody', UNIFORM);
const CABBAGE = exact('Cabbage', 'what spoils the potion');
const FOOD = { best: 'food' } as const;
const amik = who('Sir Amik Varze', [2962, 3338, 2, 2]);

const says = (re: RegExp) => written(ID, re);
const spoiled = any(did('sabotage').some, heard(/witch groan in dismay/i), says(/sabotaged the witch/i));
const overheard = any(
    spoiled,
    did('listen').some,
    saidPage(/ENTIRELY wreck/i),
    heard(/can't hear much right now/i),
    says(/I eavesdropped/i),
);
/** Begun, but nothing says how far: a client started again under attack, where no journal opens. It leaves the way it came until one does. */
const unread: Cond = all(begun(ID), not(overheard), v => v.journalAge(ID) === undefined);
const hasHelm = any(HELM, worn(/^Bronze med helm$/i));
const hasBody = any(BODY, worn(/^Iron chainbody$/i));

// ---- the fortress, by the parts its shut doors and walls make ----
/** Behind the secret wall, at the foot of the first ladder. */
const behindWall = inBox(3014, 3016, 3517, 3518, 0);
const grillRoom = inBox(3021, 3026, 3505, 3510, 0);
const hall = inBox(3020, 3031, 3506, 3518, 0);
const inHall = all(hall, not(grillRoom));
/** Upstairs off the banquet hall: the passage along the north and east side, and the room with the hole. */
const passage = any(inBox(3022, 3031, 3517, 3518, 1), inBox(3030, 3031, 3510, 3518, 1));
const holeRoom = inBox(3027, 3033, 3503, 3509, 1);
const holeSide = any(passage, holeRoom);
/** Up the first ladder: a cell of its own with the next one. */
const cell = inBox(3014, 3016, 3517, 3518, 1);
/** One floor on: the west rooms, joined to the east ones by the roofs only. */
const westUp = all(inBox(3014, 3024, 3514, 3518, 1), not(cell), not(passage));
const FORT = [3007, 3033, 3503, 3519] as const;
const WEST = { x: 3020, z: 3515, level: 1 };
const westRoof = inBox(3007, 3018, 3503, 3519, 2);
const eastRoof = inBox(3019, 3033, 3503, 3519, 2);
/** Upstairs on the grill's side, with its ladder. */
const grillUp = all(inBox(3021, 3029, 3505, 3514, 1), not(holeSide), not(westUp));
const entrance = all(inBox(3008, 3019, 3513, 3518, 0), not(behindWall));
const upstairs = all(inBox(...FORT), not(floor(0)));
const inside = any(behindWall, grillRoom, inHall, entrance, upstairs);
const outside = not(inside);

const HOME = TELEPORTS.falador;
const canCast: Cond = v =>
    missingRunes(v.state, HOME).length === 0 &&
    (v.state.skills.find(x => x.name === 'Magic')?.level ?? 0) >= HOME.level;
/** Nothing in here is worth a fight: each step leaves the one before it at once. */
const RUN = { atOnce: () => true } as const;
const PAST = { ...RUN, escape: true, handOver: true } as const;
const ready = all(hasHelm, hasBody);
const dressed = all(worn(/^Bronze med helm$/i), worn(/^Iron chainbody$/i));

export default questSteps(ID, {
    name: 'black-knights-fortress',
    description:
        "Black Knights' Fortress from Falador: Sir Amik, the guards' uniform (bank or the two shops on the way), a cabbage from the monastery field, the grill, the hole above the cauldron, and home by Falador Teleport.",
    fails: { retry: 4 },
    maxIdlePhases: 12,
    healAtBank: healsAfterDeath([fishLeft(1, 2)]),
    flags: { overheard, spoiled, helm: hasHelm, body: hasBody, cabbage: CABBAGE },
    steps: [
        raw(toHeal),
        readJournal(ID, 'amik-start'),
        // ---- the kit: the uniform when the bank has it, else its price ----
        bank(
            'kit',
            undefined,
            v =>
                few(v, [HELM, BODY, CABBAGE, 'Coins', 'Law rune', 'Air rune', 'Water rune'], { [CABBAGE]: 2 }, [
                    topUp(HELM, 1),
                    topUp(BODY, 1),
                    topUp('Coins', 600),
                    topUp('Law rune', 1),
                    topUp('Air rune', 3),
                    topUp('Water rune', 1),
                    { fill: FOOD, count: 5 },
                ]),
            [outside, not(spoiled), did('kit').lt(3), any(did('kit').none, all(not(ready), inv('Coins').lt(300)))],
            { retry: 3, optionalItems: [HELM, BODY] },
        ),
        talk('amik-start', amik, not(begun(ID)), { ch: ['seek a quest', 'laugh in the face'], retry: 5 }),
        stage(
            [begun(ID), not(spoiled), outside],
            buy('buy-body', 'Wayne', { x: 2972, z: 3312, level: 0 }, [{ item: BODY, count: 1 }], not(hasBody), {
                retry: 3,
            }),
            buy('buy-helm', 'Peksa', { x: 3076, z: 3429, level: 0 }, [{ item: HELM, count: 1 }], not(hasHelm), {
                retry: 3,
            }),
            // A plain one: those of Draynor Manor have another name in the scripts and are refused. One to spare, as it is food too.
            task(
                'cabbages',
                pick,
                { loc: CABBAGE, item: CABBAGE, count: 2, area: { x: 3051, z: 3504, radius: 5 } },
                inv(CABBAGE).none,
                { retry: 3 },
            ),
        ),
        wear('uniform', [HELM, BODY], [begun(ID), not(spoiled), ready, not(dressed)], { retry: 3 }),
        // ---- the grill ----
        stage(
            [begun(ID), not(overheard), dressed],
            // Each leg ends on another floor, in the middle of a room: a walk takes the tiles beside its end for the end, a wall between or not.
            flee('up-ladders', { x: 3016, z: 3518, level: 2 }, any(outside, entrance, behindWall, cell), {
                tol: 0,
                ...RUN,
            }),
            flee('over-west', WEST, westRoof, { tol: 0, ...RUN }),
            op('listen', 'Grill', 'Listen-at', [3025, 3508, 0, 0], any(westUp, eastRoof, grillUp, grillRoom), PAST),
        ),
        // ---- the hole ----
        stage(
            [begun(ID), overheard, not(spoiled), any(outside, inside), CABBAGE],
            flee('back-roof', { x: 3025, z: 3514, level: 2 }, any(grillRoom, grillUp), { tol: 0, ...RUN }),
            flee('back-west', WEST, eastRoof, { tol: 0, ...RUN }),
            flee('back-top', { x: 3016, z: 3518, level: 2 }, westUp, { tol: 0, ...RUN }),
            flee('back-foot', { x: 3015, z: 3518, level: 0 }, any(westRoof, cell), { tol: 0, ...RUN }),
            op('push-out', 'Wall', 'Push', [3016, 3517, 0, 0], behindWall, { on: [3016, 3517], ...PAST }),
            // From two tiles off: beside it the walk takes the door for one of its own and waits for it to open.
            op('hall-door', 'Door', 'Open', [3018, 3515, 0, 0], all(any(outside, entrance), dressed), {
                on: [3020, 3515],
                ch: ["I don't care"],
                ...PAST,
            }),
            flee('hall-ladder', { x: 3026, z: 3517, level: 1 }, inHall, { tol: 1, ...RUN }),
            op('push-hole', 'Wall', 'Push', [3030, 3510, 0, 1], passage, { on: [3030, 3510, 1], ...PAST }),
            use('sabotage', CABBAGE, 'Hole', [3031, 3508, 1, 1], holeRoom, { expect: 'groan in dismay', ...PAST }),
        ),
        // ---- out: with the potion spoiled, with no cabbage left to spoil it, or not knowing which ----
        stage(
            [any(spoiled, all(overheard, inv(CABBAGE).none), all(unread, any(inHall, holeSide))), inside],
            task('home', teleport, { spell: 'falador', escape: true }, [canCast, not(unread)], { skip: 2, ...RUN }),
            op('out-hole', 'Wall', 'Push', [3030, 3509, 0, 1], holeRoom, { on: [3030, 3510, 1], ...PAST }),
            flee('out-passage', { x: 3022, z: 3517, level: 0 }, passage, { tol: 0, ...RUN }),
            op('out-hall', 'Door', 'Open', [3020, 3515, 0, 0], inHall, { on: [3020, 3515], ...PAST }),
            flee('out-roof', { x: 3025, z: 3514, level: 2 }, any(grillRoom, grillUp), { tol: 0, ...RUN }),
            flee('out-west', WEST, eastRoof, { tol: 0, ...RUN }),
            flee('out-top', { x: 3016, z: 3518, level: 2 }, westUp, { tol: 0, ...RUN }),
            flee('out-foot', { x: 3015, z: 3518, level: 0 }, any(westRoof, cell), { tol: 0, ...RUN }),
            op('out-wall', 'Wall', 'Push', [3016, 3517, 0, 0], behindWall, { on: [3016, 3517], ...PAST }),
            flee('out-door', { x: 3016, z: 3511, level: 0 }, entrance, { tol: 1, ...RUN }),
        ),
        talk('amik-end', amik, [begun(ID), spoiled, outside], { retry: 5 }),
    ],
});
