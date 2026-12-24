// Heroes' Quest for the partner account, in the Black Arm Gang; the other side of plans/heroes-quest.ts. Only the part
// the main account needs: Achietties, Katrine, Grubor, Trobert's ID papers, into Scarface Pete's mansion in black armour,
// the Miscellaneous key from Grip. Then he waits in the Shrimp and Parrot until the main account takes the key, opens
// Grip's cabinet while it stands in the store room, takes the keyring Grip drops (only one that account
// is seen to leave the slit for), two candlesticks from the treasure room, hands one over, and gives Katrine the other.
//
// Up to the key it can be played days before: nothing before it needs the main account.
// Needs what the quest asks to begin (55 quest points, Shield of Arrav in the Black Arm Gang, Dragon Slayer, Lost City,
// Merlin's Crystal), black full helm, platebody and platelegs, and room is made at a bank. Optional in the main account's kit,
// not in his: a harralander, identified or not.
import { partnerName } from '@conductor/lib/env';
import { exact } from '@conductor/lib/intents';
import { partnerItemId, sameAccount } from '@conductor/lib/partner';
import type { Phase, PlanView } from '@conductor/lib/plan';
import { stageStale } from '@conductor/lib/quest-stage';
import {
    AT_PARROT,
    isInStoreRoom,
    brimhavenDeck,
    CANDLESTICK,
    cast,
    FARE,
    heroAt,
    onKaramja,
    sailBack,
    toBrimhaven,
    holds,
    ID,
    KEY,
    SLIT,
    TRAVEL_KIT,
    travelLost,
} from '@conductor/plans/lib/heroes';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    fightFirst,
    fromBank,
    mayBank,
    get,
    go,
    inBox,
    inv,
    not,
    open,
    op,
    questSteps,
    ran,
    refitAll,
    roomFor,
    search,
    stage,
    started,
    talk,
    task,
    use,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { progressFlags } from '@conductor/plans/lib/quest-plan';
import handOver from '@conductor/tasks/hand-over';
import journal from '@conductor/tasks/journal';
import wait from '@conductor/tasks/wait';

const MOVERS = ['achietties', 'katrine-start', 'grubor', 'trobert', 'garv', 'grip-papers', 'search-chest', 'katrine'];
const toKatrine = heroAt('hero_started');
const toGrubor = heroAt('hero_blackarm_gangmember_spoken');
const toTrobert = heroAt('hero_blackarm_hq_door_unlocked');
const toGarv = heroAt('hero_blackarm_id_papers_obtained');
const toGrip = heroAt('hero_blackarm_mansion_unlocked');
const deputy = heroAt('hero_blackarm_id_papers_given');
const rewarded = heroAt('hero_blackarm_obtained_armband');
/** With his armband too: the chest gives two more, for a main account that lost its own (heroes-quest-partner-again.ts). */
const looted = any(heroAt('hero_blackarm_looted_chest'), rewarded);

const BLACK = exact(
    ['Black full helm', 'Black platebody', 'Black platelegs'],
    'Garv lets a deputy in with no other armour on',
);
const dressed = all(worn(/^black full helm$/i), worn(/^black platebody$/i), worn(/^black platelegs$/i));
/** Each piece is worn or carried. */
const hasBlack: Cond = v => BLACK.every(piece => v.held(piece) > 0);
const forMansion = any(toGarv, toGrip, deputy);
/** From Katrine on he is on his way to the mansion, and only a bank has the armour again. */
const beforeMansion = any(toKatrine, toGrubor, toTrobert, forMansion);
const undressed = all(beforeMansion, not(hasBlack));
/** A piece he lacks may lie in the bank. */
const blackBanked: Cond = v => BLACK.every(piece => v.held(piece) > 0 || mayBank(v, piece));
const onMainland = not(any(onKaramja, brimhavenDeck));
/** What stays in the pack when he banks for room. */
const KEEP = [
    ...TRAVEL_KIT.map(([item]) => item),
    ...BLACK,
    'Id papers',
    'Miscellaneous key',
    "Grips' keyring",
    "Pete's candlestick",
];
const papers = inv('Id papers');
const miscKey = holds('misc_key');
const keyring = holds('grip_keys');
const candlesticks = holds('petecandlestick');
/**
 * Still to loot the chest, or again: with no candlestick left, as after a death, Grip gives a key and the chest its two
 * once more. Garv's door asks for neither papers nor armour by then.
 */
const forChest = all(any(deputy, looted), candlesticks.none);

// Its door is at the inner end of the alley (2809-2810, 3168-3173).
const inHideout = any(
    inBox(2811, 2815, 3167, 3178, 0),
    inBox(2805, 2808, 3170, 3178, 0),
    inBox(2809, 2810, 3174, 3178, 0),
);
const HIDEOUT_DOOR = { on: [2811, 3170, 0] as const };
/** North of the front door, which stands on the edge between z 3187 and 3188. */
const inMansion = inBox(2759, 2779, 3188, 3199, 0);
const inTreasury = inBox(2764, 2766, 3196, 3199, 0);
const GARV_DOOR = { on: [2774, 3187, 0] as const };
const CHEST = [2766, 3199, 0] as const;

const main = (v: Parameters<Cond>[0]) => {
    const name = partnerName();
    return name ? v.state.nearbyPlayers.find(p => sameAccount(p.name, name)) : undefined;
};
const mainAtSlit: Cond = v => {
    const p = main(v);
    return !!p && p.x === SLIT.x && p.z === SLIT.z;
};
/** Grip at his post, or boxed in behind the cabinet by a guard, and in no fight: only then may he be called. */
const gripFree: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Grip' && !n.inCombat && n.x <= 2774);
const mayLure = all(mainAtSlit, gripFree);

/** Where he stands to open the cabinet, and where the game then sends Grip: in line with the slit. */
const AT_CABINET = [2776, 3197, 1] as const;
const LURED = { x: 2777, z: 3198 };
const gripCame: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Grip' && n.x === LURED.x && n.z === LURED.z);
/** Grip on his way there from the end of the talk: two ticks when nobody bars it. */
const COMES_TICKS = 6;
/**
 * The Pirate Guard who answers at the cabinet stands still as long as the partner is within a tile of him, on Grip's way
 * too, and every lure then fails. So after a lure that failed he steps off, which frees the guard, and comes back once the
 * way is clear, or after CLEARS_TICKS at any rate. The same after LURES_A_STAND lures that worked and killed nobody.
 */
const OFF = { x: 2774, z: 3194 };
const CLEARS_TICKS = 60;
const LURES_A_STAND = 5;
/** Lures that fail in a row before the plan gives up: `noGain` ends it long before. */
const LURES = 500;
const lured = (v: PlanView) => `lured-${v.runs('step-off')}`;
const guards = (v: PlanView) => v.state.nearbyNpcs.filter(n => n.name === 'Pirate Guard');
/** No guard stands on Grip's walk (an NPC goes diagonally first, and not past a corner someone stands on), and one is near enough to answer. */
const wayClear: Cond = v => {
    const grip = v.state.nearbyNpcs.find(n => n.name === 'Grip');
    if (!grip) return false;
    const there = guards(v);
    const free = (x: number, z: number) => !there.some(g => g.x === x && g.z === z);
    let { x, z } = grip;
    while (x !== LURED.x || z !== LURED.z) {
        const [dx, dz] = [Math.sign(LURED.x - x), Math.sign(LURED.z - z)];
        if (dx !== 0 && dz !== 0 && !(free(x + dx, z) && free(x, z + dz))) return false;
        x += dx;
        z += dz;
        if (!free(x, z)) return false;
    }
    return there.some(g => Math.max(Math.abs(g.x - AT_CABINET[0]), Math.abs(g.z - AT_CABINET[1])) <= 4);
};
const behindKitchen = (p: { x: number; z: number }) => p.x >= 2780 && p.x <= 2786 && p.z >= 3188 && p.z <= 3199;
/** The main account is past the kitchen: it has the key. */
const mainBehind: Cond = v => {
    const p = main(v);
    return !!p && behindKitchen(p);
};
/** The main account is where the deals are made: it has lost the key, or waits for its candlestick. */
const mainAtParrot: Cond = v => {
    const p = main(v);
    return !!p && Math.max(Math.abs(p.x - AT_PARROT.x), Math.abs(p.z - AT_PARROT.z)) <= AT_PARROT.radius;
};
/** The main account is in the store room, where the slit is. */
const mainInStore: Cond = v => {
    const p = main(v);
    return !!p && isInStoreRoom(p);
};
const mainOut: Cond = v => main(v) !== undefined && !mainInStore(v);

const keyrings = (v: PlanView) =>
    v.state.groundItems.reduce((n, g) => (g.id === partnerItemId('grip_keys') ? n + g.count : n), 0);
const keyringLies: Cond = v => keyrings(v) > 0;
/**
 * Whose shot killed Grip the client does not say. The game credits one account with it (drop tables/scripts/grip.rs2), and
 * what the main account does tells whether it was that one: it leaves the store room only when it was (heroes-quest.ts,
 * `stays`). So a keyring is the main account's when it was seen to lie there with the main account in the store room,
 * after a lure of this run, and the main account was then seen outside with the keyring still there. Of two that lie
 * there one may be another player's.
 *
 * Both sights are kept as counts. Their names hold until the next lure or wait: a keyring after that is another one.
 */
const nth = (v: PlanView) =>
    ['cabinet', 'grip-comes', 'step-off', 'way-clears', 'wait-for-shot', 'watch-keyring', 'leave-keyring']
        .map(n => v.runs(n))
        .join('-');
const seenLying = (v: PlanView) => `keyring-seen-${nth(v)}`;
const seenLeft = (v: PlanView) => `keyring-ours-${nth(v)}`;
const watched: Cond = v => keyrings(v) === 1 && v.runs('cabinet') > 0 && (mainInStore(v) || v.count(seenLying(v)) > 0);
const oursLies: Cond = v => keyrings(v) === 1 && (v.count(seenLeft(v)) > 0 || (watched(v) && mainOut(v)));
/** After every phase in whose run the keyring can fall or the main account go. */
const noted: NonNullable<Phase['counts']> = (_, v, now) => {
    if (!now || keyrings(now) !== 1) return [];
    if (oursLies(v) || (watched(v) && mainOut(now))) return [seenLeft(now)];
    return watched(v) || watched(now) ? [seenLying(now)] : [];
};
/** A keyring lies there for 200 ticks. */
const KEYRING_TICKS = 220;
const KEYRING_TRIES = 10;

/** He is ready long before the main account, and waits ten times this. */
const WAIT = 1500;
const PATIENCE = 10;
/**
 * The wait with the key is cut in shorter ones: after each he looks into the mansion. The slit is ten tiles from the
 * Shrimp and Parrot, in sight of it as long as no crowd shortens the sight.
 */
const KEY_WAIT = 500;
const KEY_PATIENCE = (WAIT * PATIENCE) / KEY_WAIT;
/** A wait with the key came to nothing, and he has not looked since whether the main account is at the slit already. */
const mayBeInside: Cond = v => v.count('key-not-taken') > v.runs('look-at-slit');
const gripGone: Cond = v => !v.state.nearbyNpcs.some(n => n.name === 'Grip');
/** For a main account that never had the key, or lost it. */
const needsKey: Cond = all(
    forChest,
    miscKey.none,
    keyring.none,
    not(mainBehind),
    not(oursLies),
    any(v => v.lastDone('look-for-main', 'grip-back'), ran('give-key').none),
);
const GRIP = who('Grip', [2774, 3192, 4, 0]);

const FLAGS = Object.entries({
    katrine: toKatrine,
    grubor: toGrubor,
    trobert: toTrobert,
    garv: toGarv,
    grip: toGrip,
    deputy,
    looted,
    dressed,
    papers: papers.some,
    key: miscKey.some,
    keyring: keyring.some,
    candlesticks: candlesticks.some,
    two: candlesticks.ge(2),
});

const forCandlesticks = any(beforeMansion, forChest);
const room = roomFor({
    keep: KEEP,
    // The papers go to Grip before his key comes, and the key is the main account's before the keyring does.
    ahead: [
        [1, all(forCandlesticks, papers.none, miscKey.none, keyring.none)],
        [2, forCandlesticks],
    ],
});

/**
 * The partner's plan. `again`: once more, his own part done or not, for a main account that died with its candlestick in
 * hand (heroes-quest-partner-again.ts). He then hands over what he holds, one candlestick too, and takes none to Katrine.
 */
export const partnerPlan = (
    again: boolean,
    { name, description, until }: { name: string; description: string; until: Cond },
) => {
    /** The one left is his own, for Katrine. */
    const ownOnly: Cond = again ? () => false : candlesticks.is(1);
    return questSteps(ID, {
        name,
        description,
        until,
        // Not `skip`: most steps have no other beside them, and the plan would end on the first failure.
        fails: { retry: 6 },
        deadEnds: {
            // On the island only when he has no way back to a bank.
            'no-black-armour': undressed,
            'no-coins': all(onMainland, inv('Coins').lt(FARE)),
        },
        // A lure, or a look for a main account that is late, changes nothing in sight: only their number shows the plan is not idle.
        progress: v => `${progressFlags(v, ID, FLAGS)}|${v.runs('cabinet')},${v.runs('look-at-slit')}`,
        steps: [
            cont('dialog', dialogOpen, { skip: true, counts: noted }),
            fightFirst(ID),
            task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 6 }),
            talk('achietties', who('Achietties', [2903, 3510, 3, 0]), not(begun(ID)), {
                ch: ["I'm a hero, may I apply to join", "I'll start looking for all those things"],
            }),
            ...sailBack(all(not(any(inHideout, inMansion)), any(room.short, all(undressed, blackBanked)))),
            // A death: Lumbridge, and all but three things of the pack lost.
            refitAll(
                [...TRAVEL_KIT, ...BLACK.map(piece => [piece, 1] as [string, number])],
                [onMainland, any(travelLost, undressed)],
                KEEP,
            ),
            fromBank(
                'achietties',
                {
                    papers: { item: 'Id papers', wanted: any(toGarv, toGrip) },
                    key: { item: 'Miscellaneous key', wanted: forChest },
                    keyring: { item: "Grips' keyring", wanted: forChest },
                    candlesticks: { item: "Pete's candlestick", count: 2, wanted: looted },
                },
                KEEP,
                onMainland,
            ),
            room.steps(onMainland),
            cast('back-for-room', 'ardougne', all(onKaramja, room.short)),
            cast('back-for-armour', 'ardougne', all(onKaramja, undressed, blackBanked)),
            op('off-brimhaven-deck', 'Gangplank', /Cross/, undefined, brimhavenDeck, { on: [2774, 3234, 1] }),
            cast('to-katrine', 'varrock', any(toKatrine, all(looted, ownOnly, not(inTreasury), not(inMansion)))),
            talk('katrine-start', who('Katrine', [3186, 3385, 4, 0]), toKatrine, {
                ch: ['Is there any way I can get the rank of master thief'],
            }),
            stage(
                [not(onKaramja), not(undressed), any(toGrubor, toTrobert, forMansion, all(looted, not(ownOnly)))],
                ...toBrimhaven,
            ),
            op('grubor', 'Door', 'Open', [2810, 3170, 1], [onKaramja, toGrubor], {
                ...HIDEOUT_DOOR,
                ch: ['Four leaved clover'],
            }),
            // Lost papers: he has a spare.
            stage(
                [onKaramja, any(toTrobert, all(any(toGarv, toGrip), papers.none))],
                open('hideout-in', 'Door', [2810, 3170, 1], not(inHideout), HIDEOUT_DOOR),
                talk('trobert', who('Trobert', [2806, 3174, 3, 0]), inHideout, {
                    ch: [
                        "So can you help me get Scarface Pete's candlesticks",
                        'I volunteer to undertake that mission',
                    ],
                    obtains: ['Id papers'],
                }),
            ),
            open('hideout-out', 'Door', [2811, 3170, 1], inHideout, HIDEOUT_DOOR),
            wear('black-armour', BLACK, [forMansion, hasBlack, not(dressed)], { skip: 3 }),
            talk('garv', who('Garv', [2775, 3185, 3, 0]), [toGarv, papers.some, dressed]),
            // The treasure room's door locks behind him; it opens from inside.
            stage(
                inTreasury,
                stage(
                    candlesticks.none,
                    open(
                        'chest',
                        'Chest',
                        [2766, 3198, 1],
                        v =>
                            !v.state.nearbyLocs.some(
                                l =>
                                    l.x === CHEST[0] &&
                                    l.z === CHEST[1] &&
                                    l.optionsWithIndex.some(o => o.text === 'Search'),
                            ),
                        { on: CHEST },
                    ),
                    search('search-chest', 'Chest', [2766, 3198, 1], undefined, { on: CHEST }),
                ),
                open('treasury-out', 'Door', [2764, 3197, 1], undefined, { on: [2764, 3197, 0] }),
            ),
            stage(
                [inMansion, not(inTreasury)],
                // He is back 100 ticks after his death, whoever killed him.
                task(
                    'grip-back',
                    wait,
                    { ticks: 150, orFail: true },
                    [gripGone, any(all(toGrip, papers.some), needsKey)],
                    {
                        until: not(gripGone),
                        retry: PATIENCE,
                    },
                ),
                talk('grip-papers', GRIP, [toGrip, papers.some], {
                    ch: ['So what do my duties involve', 'Anything I can do now'],
                }),
                task('look-at-slit', wait, { ticks: 5 }, [forChest, miscKey.some, not(mainBehind), mayBeInside], {
                    until: mainBehind,
                }),
                task(
                    'look-for-main',
                    wait,
                    { ticks: 60 },
                    [
                        forChest,
                        miscKey.none,
                        keyring.none,
                        ran('give-key').some,
                        mainAtParrot,
                        not(oursLies),
                        v => !v.lastDone('look-for-main'),
                    ],
                    { until: not(mainAtParrot) },
                ),
                // The key again for a main account that lost it, or the first one when that talk was cut short. One that has
                // it and waits for a candlestick sees by the offer that none comes (heroes-quest.ts, `vain`).
                talk('grip-key', GRIP, needsKey, {
                    ch: ['So what do my duties involve', 'Anything I can do now'],
                    obtains: ['Miscellaneous key'],
                    retry: PATIENCE,
                }),
                stage(
                    forChest,
                    use('treasury-in', { id: partnerItemId('grip_keys') }, 'Door', [2763, 3197, 1], keyring.some, {
                        on: [2764, 3197, 0],
                    }),
                    get('keyring', [2776, 3194, 8, 0], ["Grips' keyring"], oursLies, { counts: noted }),
                    task('watch-keyring', wait, { ticks: KEYRING_TICKS, orFail: true }, watched, {
                        until: v => keyrings(v) !== 1 || mainOut(v),
                        counts: noted,
                        retry: KEYRING_TRIES,
                    }),
                    // Another player's, or one that cannot be told from it: left until it is gone.
                    task('leave-keyring', wait, { ticks: KEYRING_TICKS, orFail: true }, keyringLies, {
                        until: not(keyringLies),
                        retry: KEYRING_TRIES,
                    }),
                    task('grip-comes', wait, { ticks: COMES_TICKS, orFail: true }, v => v.lastDone('cabinet'), {
                        until: any(gripCame, keyringLies),
                        counts: noted,
                        retry: LURES,
                    }),
                    go(
                        'step-off',
                        OFF,
                        v =>
                            v.lastFailed('cabinet', 'grip-comes') || (mayLure(v) && v.count(lured(v)) >= LURES_A_STAND),
                        { tol: 1, counts: noted, retry: LURES },
                    ),
                    task('way-clears', wait, { ticks: CLEARS_TICKS }, v => v.lastDone('step-off'), {
                        until: any(all(mayLure, wayClear), keyringLies, not(mainAtSlit)),
                        counts: noted,
                        skip: true,
                    }),
                    // He comes to the cabinet for six ticks each time.
                    op('cabinet', 'Cupboard', /^(Open|Search)$/, AT_CABINET, mayLure, {
                        on: [2775, 3196, 0],
                        ch: ["He won't notice me having a quick look"],
                        until: keyringLies,
                        counts: (r, v, now) => [
                            ...noted(r, v, now),
                            ...(now && r.status === 'done' ? [lured(now)] : []),
                        ],
                        // No dialog without a Pirate Guard within 4 tiles.
                        retry: LURES,
                    }),
                    task(
                        'wait-for-shot',
                        wait,
                        { ticks: KEY_WAIT, orFail: true },
                        [any(miscKey.none, mainBehind), not(mainAtParrot)],
                        {
                            until: any(mayLure, mainAtParrot, keyringLies, all(miscKey.some, not(mainBehind))),
                            counts: noted,
                            // The main account can be offline, wherever it went with the key: as long as the wait with it.
                            retry: KEY_PATIENCE,
                        },
                    ),
                ),
                open(
                    'garv-out',
                    'Door',
                    [2774, 3188, 1],
                    any(all(miscKey.some, not(mainBehind), not(mayBeInside)), candlesticks.some),
                    GARV_DOOR,
                ),
            ),
            stage(
                not(inMansion),
                open(
                    'garv-in',
                    'Door',
                    [2774, 3187, 1],
                    [
                        any(
                            all(toGrip, papers.some, dressed),
                            all(
                                forChest,
                                any(looted, dressed),
                                any(miscKey.none, keyring.some, mainBehind, mayBeInside),
                            ),
                        ),
                    ],
                    GARV_DOOR,
                ),
                task(
                    'give-key',
                    handOver,
                    { area: AT_PARROT, give: [...KEY], waitTicks: KEY_WAIT },
                    [forChest, miscKey.some, keyring.none],
                    {
                        retry: KEY_PATIENCE,
                        until: mainBehind,
                        counts: r => (r.status === 'done' ? [] : ['key-not-taken']),
                    },
                ),
                task(
                    'give-candlestick',
                    handOver,
                    { area: AT_PARROT, give: [...CANDLESTICK], waitTicks: WAIT },
                    [looted, candlesticks.some, not(ownOnly)],
                    { retry: PATIENCE },
                ),
                talk('katrine', who('Katrine', [3186, 3385, 4, 0]), [looted, ownOnly], {
                    ch: ['I have a candlestick now'],
                }),
            ),
        ],
        maxIdlePhases: 30,
        noGain: { ticks: 18_000, why: 'he waits 15,000 ticks for the main account, with nothing to gain' },
    });
};

export default partnerPlan(false, {
    name: 'heroes-quest-partner',
    description:
        "Heroes' Quest up to the thieves' armband in the Black Arm Gang, for the partner account of heroes-quest: the Miscellaneous key from Grip to the main account, Grip lured to his cabinet, the candlesticks, one of them handed over.",
    until: all(rewarded, candlesticks.none),
});
