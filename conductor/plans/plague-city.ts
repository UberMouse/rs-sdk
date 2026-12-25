// Plague City (server/content/scripts/quests/quest_elena, id elena, varp elenaquest 0-30), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, position and the dialog history:
//   0 -> 1 Edmond (East Ardougne, 2568,3334); 1 Dwellberries (ground, McGrubor's Wood) to Alrena -> 2 Gas mask;
//   2 -> 3 Edmond; 3..7 four Buckets of water poured on the Mud patch (2566,3331); spade on it -> 8 and a fall into the
//   sewers (2561,9738); 8 -> 9 Rope on the Sewer pipe grill (2530,9701); 9 -> 10 Edmond (he stands in the sewer) pulls it;
//   10 Search the pipe (Gas mask worn) -> West Ardougne (2529,3304); 20 Jethick (2540,3305) shown the Picture (ground, Edmond's
//   house) gives a Book; 21 the book to Ted (door 2531,3328); 22 Ted; 23 Milli upstairs; 24 the plague house door
//   (2533,3272) "check anyway"; 25 the Clerk (urgent); 26 Bravek (note); the Hangover cure (Bucket of milk + Chocolate dust,
//   then Snape grass) to Bravek -> 27 Warrant; door, A small key from the Barrel (2534,3268), stairs down, door (2539,9672),
//   Elena -> 28; up, manhole, the sewer, Mud pile (2561,9738) to the garden, Edmond -> 30.
// Start save: lib:plague-city-start (Ardougne market, rope, 4 buckets, milk, chocolate dust, snape grass in the pack).
// Restart-safe: gates read held items, the position, the dialog and message history and the quest journal, never run counts.
import {
    all,
    any,
    begun,
    type Cond,
    did,
    finished,
    floor,
    get,
    go,
    heard,
    inBox,
    just,
    mix,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    ran,
    raw,
    readJournal,
    search,
    stage,
    staged,
    stairs,
    started,
    talk,
    task,
    upTo,
    use,
    wear,
    who,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';
import type { PlanView } from '@conductor/lib/plan';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { TREE_KIT } from '@conductor/plans/knife-prep';
import { slotFood } from '@conductor/lib/food';
import { AXE } from '@conductor/lib/intents';
import { bankAt, topUp } from '@conductor/plans/lib/phases';
import { kitShopping, PLAGUE_KIT } from '@conductor/plans/plague-kit';
import { px, pz } from '@conductor/plans/lib/view';
import fill from '@conductor/tasks/fill';
import wait from '@conductor/tasks/wait';
import { DWELLBERRIES } from '@conductor/plans/lib/named';

const ID = 'elena';
const on = started(ID);
const done = finished(ID);
const surface = posZ.lt(6000);
/** Behind the wall. The Gnome Stronghold, where the groceries are sold, lies west of Ardougne too. */
const west = inBox(2460, 2556, 3260, 3340);
const east = all(surface, not(west));
// other legs may leave the bot under the ground elsewhere, as in the Dwarven mine
const sewer = inBox(2500, 2600, 9695, 9800);
const basement = inBox(2500, 2600, 9601, 9694);
const elsewhereBelow = not(any(surface, sewer, basement));
const insideHouse = all(west, inBox(2531, 2541, 3262, 3271));
const inWood = all(surface, inBox(2620, 2700, 3440, 3515));
const nearBerries = all(surface, inBox(2655, 2680, 3470, 3510));
const wearingMask = worn(/^gas mask$/i);
const hasMask = any('Gas mask', wearingMask);

// stage markers: the dialog and message history, or the quest journal, which outlives a restart
const says = (re: RegExp) => written(ID, re);
const freed = any(heard(/go and see my father/i), says(/freed Elena/));
const softenTalk = any(heard(/now for the digging/i), says(/spoken to Edmond about getting into/));
const softened = any(heard(/soft enough (to dig|already)/i), says(/softened the ground/));
const filled = any(heard(/fill the bucket from the/i), 'Bucket of water', softened);
const pipeOpen = any(heard(/done the job/i), says(/managed to clear the way/));
const ropeTied = any(heard(/tie the end of the rope/i), says(/tied a rope to the sewer/));
const shown = any(heard(/timbered building|far north side/i), says(/spoken to Jethick/));
// The journal reads the same before and after the book goes back. Without a Book it went back, or a death took it: then
// Ted sends the bot away at his door, and Jethick gives another for the Picture.
const bookGiven = heard(/missing that/i);
const bookReturned = any(bookGiven, all(says(/spoken to Jethick/), '!Book'));
const milliTalked = any(heard(/mossy windowless/i), says(/spoken to Milli about/));
// Milli's line replaces Ted's in the journal.
const tedTalked = any(heard(/slightly over a week ago/i), says(/daughter Milli may have seen/), milliTalked);
const sentAway = all(heard(/don't want any/i), not(bookGiven));
/** He said so, or the talk came to nothing. */
const shutOut = all(
    any(sentAway, did('ted').some, v => v.lastFailed('ted')),
    not(any(bookGiven, tedTalked)),
    did('jethick').none,
);
// "clearance" holds until Bravek asks for his cure; after a restart in between, the Clerk repeats that he will see the bot.
const clerkAsked = any(heard(/keep it short|suppose they can come in/i), says(/Bravek might give me/));
const houseAsked = any(heard(/hopes up/i), says(/need clearance from/), clerkAsked);

/** He gives one note alone. A death takes it, and the cure is mixed without: nothing asks for it (cakes.rs2). */
const noted = any('A scruffy note', heard(/scribble it down/i), says(/Bravek might give me/));
const cureDrunk = any(heard(/clearest my head/i), says(/given Bravek the Hangover/));
const cured = any(cureDrunk, 'Warrant', 'A small key');
/** What the steps still ahead lack of the kit: other legs bank the pack when they are played before this one or in between. */
export const kitShort = (v: PlanView, item: string): number => {
    if (freed(v)) return 0;
    if (item === 'Rope') return any(ropeTied, pipeOpen)(v) ? 0 : Math.max(0, 1 - v.inv(item));
    if (item === 'Bucket')
        return any(softened, ropeTied, pipeOpen)(v)
            ? 0
            : Math.max(0, PLAGUE_KIT[item]! - v.inv(item) - v.inv('Bucket of water'));
    if (any(cured, 'Hangover cure')(v)) return 0;
    if (item !== 'Snape grass' && v.inv('Chocolaty milk') > 0) return 0;
    return Math.max(0, 1 - v.inv(item));
};
const MASK = 'Gas mask';
const maskGone: Cond = all(says(/has given me a Gasmask/), not(hasMask), not(freed));
const maskShort = (v: PlanView) => (maskGone(v) && v.bank(MASK) !== 0 ? 1 : 0);
/**
 * A death took it: Alrena's cupboard gives a spare at any stage from the first mask on, to an account that has none held, worn or
 * banked (cupboard.rs2).
 */
const maskLost: Cond = v => maskGone(v) && v.bank(MASK) === 0;
/** In the house of Edmond and Alrena. */
const CUPBOARD: [number, number] = [2574, 3334];
const lackedNow = (v: PlanView) => [
    ...Object.keys(PLAGUE_KIT).map(item => ({ item, count: kitShort(v, item) })),
    { item: MASK, count: maskShort(v) },
];
const kitLacks: Cond = v => lackedNow(v).some(l => l.count > 0);
/** The bank holds some of it, or has not been seen. */
const kitBanked: Cond = v => lackedNow(v).some(l => l.count > 0 && v.bank(l.item) !== 0);
/** What the shops ask for in the pack (plans/plague-kit.ts). */
const PURSE = 200;
/** Something is to be bought with coins that lie in the bank. */
const coinsBanked: Cond = v =>
    v.coins < PURSE &&
    v.coins + (v.bank('Coins') ?? 0) >= PURSE &&
    Object.keys(PLAGUE_KIT).some(item => item !== 'Snape grass' && kitShort(v, item) > 0);
/** The quest's own things: they stay in the pack at that stop. */
const QUEST_THINGS = [
    MASK,
    'Spade',
    'Picture',
    'Book',
    'A scruffy note',
    'Chocolaty milk',
    'Hangover cure',
    'Warrant',
    'A small key',
    'Bucket of water',
    DWELLBERRIES,
];
/** Slots the coins, the kit and the quest's things take at most at one time, and two over. */
const QUEST_SLOTS = 17;
/** For the wolves of White Wolf Mountain on the way to the kit's shops: what the bank has, in the
 * slots the kit leaves. No Trout, which Death Plateau takes. */
const provisions = (v: PlanView) => {
    const others = v.state.inventory.filter(i => TELEPORT_KIT.includes(i.name) || i.name === 'Knife').length;
    return { fill: slotFood(9), count: Math.min(5, 28 - QUEST_SLOTS - others - v.inv(AXE)) };
};
/** The coins of the kit's shops (plans/plague-kit.ts). */
const KIT_COINS = 1_000;

/** East of the Clerk: the nearest the lobby gets to Bravek. */
const CLERK_STAND: [number, number] = [2529, 3316];
/** Longest wait for Bravek to come to the west edge of his room. */
const BRAVEK_WAIT = 500;
export const bravekNear = (v: PlanView) =>
    v.state.nearbyNpcs.some(n => n.name === 'Bravek' && Math.max(Math.abs(n.x - px(v)), Math.abs(n.z - pz(v))) <= 7);
const EDMOND = who('Edmond', [2568, 3334, 2]);
const BRAVEK = who('Bravek', [2536, 3314, 2]);

export default questSteps(ID, {
    name: 'plague-city',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        'Plague City: Edmond, dwellberries, Alrena (gas mask), buckets and spade on the mud patch, rope on the grill, the pipe to West Ardougne, Jethick, Rehnisons, the Clerk, Bravek (hangover cure), the plague house, Elena, Edmond.',
    // `bare: true` steps carry no fail options at all (no `onFail`, no failure limit), unlike this default.
    fails: { retry: 3 },
    steps: [
        readJournal(ID, 'start'),
        // --- the finish: Elena freed, back through the manhole and the sewer to the garden ---
        stage(
            [not(done), freed],
            // Edmond wanders into his house and the door closes behind him: walking in opens it (stood in the garden, he is
            // in view but unreachable).
            talk('finish', who('Edmond', [2572, 3333, 1]), east, { retry: 3 }),
            op('mud-pile', 'Mud pile', 'Climb', [2561, 9738, 2], sewer, { until: east }),
            // Two phases (not one repeated): a phase that ends done at once in its start state, twice in a row, ends the plan.
            // The manhole is open after the pipe's climb out and closes again later; a missing option fails that phase.
            open('manhole-open', 'Manhole', [2529, 3302, 2], west, { skip: 6 }),
            // It can close again between the two: a failed climb hands back to the opening step.
            op('manhole-down', 'Manhole', 'Climb-down', [2529, 3302, 2], west, { until: sewer, skip: 4 }),
            op('stairs-up', 'Spooky stairs', 'Walk-Up', [2537, 9671], basement),
        ),
        // --- the kit, when other legs have banked it since plague-kit: before the ground is dug, as no bank lies behind the wall ---
        stage(
            [on, any(kitLacks, maskLost)],
            op('mud-pile-kit', 'Mud pile', 'Climb', [2561, 9738, 2], sewer, { until: east }),
            raw(c => [
                bankAt(
                    'kit-back',
                    undefined,
                    v => ({
                        keep: ['Coins', ...Object.keys(PLAGUE_KIT), ...QUEST_THINGS, ...TELEPORT_KIT, ...TREE_KIT],
                        take: [
                            ...(v.coins < 200 ? [upTo('Coins', KIT_COINS)] : []),
                            ...lackedNow(v)
                                .filter(l => l.count > 0)
                                .map(l => upTo(l.item, l.count)),
                            // for the mask; none banked are picked, as ever
                            ...(hasMask(v) || says(/has given me a Gasmask/)(v) ? [] : [topUp(DWELLBERRIES, 1)]),
                            provisions(v), // last: the kit first
                        ],
                    }),
                    staged(
                        c,
                        any(east, elsewhereBelow),
                        ran('kit-back').lt(3),
                        did('kit-back').none,
                        any(kitBanked, coinsBanked),
                    ),
                    {
                        optionalItems: [...Object.keys(PLAGUE_KIT), MASK, DWELLBERRIES, 'Coins'],
                        obtains: ['Coins'],
                        onFail: 'retry',
                        maxFails: 3,
                    },
                ),
                ...kitShopping(kitShort, staged(c, any(east, elsewhereBelow)), 'kit-'),
            ]),
            // the search finds it open, or fails and the next step opens it
            search('mask-search', 'Cupboard', CUPBOARD, [maskLost, any(east, elsewhereBelow)], {
                on: CUPBOARD,
                skip: 6,
                obtains: [MASK],
            }),
            open('mask-cupboard', 'Cupboard', CUPBOARD, [maskLost, any(east, elsewhereBelow)], {
                on: CUPBOARD,
                skip: 6,
            }),
        ),
        go('to-garden', [2575, 3333], [on, elsewhereBelow], { tol: 8 }),
        stage(
            on,
            // --- Elena in the basement cell ---
            stage(
                [not(freed), 'A small key'],
                stage(
                    basement,
                    // The cell door (2539,9672) opens with the key but closes behind the first try: two phases, so the
                    // plan's idle rail does not end it on a repeat; the walk alone gets stuck at the door.
                    ...['a', 'b'].map(k =>
                        open(
                            `cell-door-${k}`,
                            'Door',
                            [2539, 9672],
                            [posX.le(2539), k === 'a' ? not(just('cell-door-a')) : just('cell-door-a')],
                            { on: [2539, 9672], skip: 6 },
                        ),
                    ),
                    talk('elena', who('Elena', [2541, 9672])),
                ),
                op('stairs-down', 'Spooky stairs', 'Walk-Down', [2536, 3267], insideHouse),
            ),
            // --- the warrant: the plague house door, the barrel key ---
            stage(
                'Warrant',
                search('barrel', 'Barrel', [2535, 3268], ['!A small key', insideHouse], { expect: 'small key' }),
                open('enter-house', 'Door', [2533, 3274], [west, not(insideHouse)], {
                    on: [2533, 3272],
                    retry: 3,
                    lone: true,
                }),
            ),
            // a death took the first one
            talk('bravek-warrant', BRAVEK, [cureDrunk, '!Warrant', not(freed), west, not(insideHouse)], {
                ch: ["won't listen"],
            }),
            talk('bravek-cure', BRAVEK, ['Hangover cure', west], { ch: ["won't listen"] }),
            mix('cure-grass', 'Snape grass', 'Chocolaty milk', 'Hangover cure', ['Chocolaty milk', 'Snape grass'], {
                bare: true,
            }),
            mix(
                'cure-milk',
                'Chocolate dust',
                'Bucket of milk',
                'Chocolaty milk',
                [noted, 'Chocolate dust', 'Bucket of milk'],
                {
                    bare: true,
                },
            ),
            talk('bravek-note', BRAVEK, [clerkAsked, not(noted), '!Hangover cure', '!Warrant', west], {
                ch: ['really important', 'what is in the cure'],
            }),
            // Bravek answers the Clerk only if he is within 7 tiles of the player as the last page passes
            // (clerk.rs2 npc_find), and he wanders about his room behind a wall the lobby cannot pass. The bot stands on the
            // lobby's east side and talks only once he is that near: a wait its `until` ends is left out of the plan's idle
            // rail, which blind repeated tries from the same tiles ran into.
            stage(
                [houseAsked, not(clerkAsked), west],
                go(
                    'to-clerk',
                    CLERK_STAND,
                    v => Math.abs(px(v) - CLERK_STAND[0]) > 2 || Math.abs(pz(v) - CLERK_STAND[1]) > 2,
                    {
                        tol: 1,
                    },
                ),
                task('wait-bravek', wait, { ticks: BRAVEK_WAIT }, not(bravekNear), { until: bravekNear }),
                talk('clerk', who('Clerk', [2529, 3315, 3]), bravekNear, { ch: ['permission to enter', 'urgent'] }),
            ),
            // Milli is upstairs in the Rehnison house; the walk does not plan down from level 1.
            stairs('rehnison-down', 'Stairs', 'Walk-down', [2528, 3332, 1, 1], [west, floor(1)]),
            op('house-ask', 'Door', 'Open', [2533, 3274], [milliTalked, not(houseAsked), west], {
                on: [2533, 3272],
                ch: ['kidnap victim', 'check anyway'],
                lone: true,
            }),
            talk('milli', who('Milli Rehnison', [2531, 3330, 2, 1]), [tedTalked, not(milliTalked)]),
            talk('ted', who('Ted Rehnison', [2531, 3331, 2]), [bookReturned, not(tedTalked), not(shutOut), west], {
                // else it walks on at the shut door, 600 ticks
                until: sentAway,
            }),
            op('rehnisons', 'Door', 'Open', [2531, 3326], ['Book', west], {
                on: [2531, 3328],
                expect: 'missing that',
                lone: true,
            }),
            talk('jethick', who('Jethick', [2540, 3305, 2]), ['Picture', '!Book', any(not(shown), shutOut), west], {
                ch: ['looking for a woman'],
            }),
            // --- the pipe to West Ardougne (gas mask worn) ---
            stage(
                sewer,
                search('pipe', 'Sewer pipe', [2530, 9704, 2], [pipeOpen, not(freed), wearingMask], {
                    until: west,
                    skip: 6,
                    // "The pipe is being used" for 6 ticks after another player
                    lone: true,
                }),
                talk('edmond-sewer', who('Edmond', [2535, 9719, 2]), [ropeTied, not(pipeOpen)]),
                use('rope', 'Rope', 'Sewer pipe', [2530, 9704, 2], ['Rope', not(pipeOpen)], {
                    expect: 'tie the end of the rope',
                }),
            ),
            // --- the garden: buckets, then the spade ---
            stage(
                east,
                // Jethick asks for it, and no way leads back here from behind the wall
                get(
                    'picture',
                    [2575, 3333, 6],
                    [{ item: 'Picture', count: 1 }],
                    [softened, hasMask, '!Picture', '!Book', not(any(bookGiven, tedTalked))],
                    { retry: 2 },
                ),
                use(
                    'dig',
                    'Spade',
                    'Mud patch',
                    [2566, 3330],
                    [filled, any('!Bucket of water', softened), 'Spade', not(sewer)],
                    { on: [2566, 3331], expect: 'sewer' },
                ),
                use('pour', 'Bucket of water', 'Mud patch', [2566, 3330], [filled, 'Bucket of water', not(softened)], {
                    on: [2566, 3331],
                    skip: 6,
                }),
                task('fill', fill, { container: 'Bucket', area: { x: 2629, z: 3311, radius: 5 } }, [
                    softenTalk,
                    not(filled),
                    'Bucket',
                ]),
                talk('edmond-dig', EDMOND, [hasMask, not(softenTalk), not(filled)]),
            ),
            wear('wear-mask', ['Gas mask'], 'Gas mask', { bare: true }),
            stage(
                not(hasMask),
                // The berries lie inside the wood (the Loose Railing is the only way): the walk out squeezes back through it.
                go('leave-wood', [2650, 3310], [DWELLBERRIES, inWood], {
                    tol: 4,
                    p: { waypoints: [{ x: 2725, z: 3485 }] },
                }),
                talk('alrena', who('Alrena', [2573, 3333, 2]), {
                    if: [east, not(inWood), DWELLBERRIES],
                    obtains: ['Gas mask'],
                    // The click through her dialog has failed once live: talk again rather than end the plan.
                    retry: 3,
                }),
                // The Forester gate (2650,3469) is locked and its dialog traps the walk: reach the berry (2667,3494) from the
                // east (the walk squeezes through the Loose Railing at 2662,3500).
                go('to-berries', [2668, 3492], [east, '!Dwellberries', not(nearBerries)], {
                    tol: 2,
                    p: {
                        waypoints: [
                            { x: 2650, z: 3300 },
                            { x: 2725, z: 3485 },
                        ],
                    },
                }),
                get(
                    'berries',
                    [2666, 3488, 9],
                    [{ item: DWELLBERRIES, count: 1 }],
                    [any(east, inWood), '!Dwellberries'],
                    {
                        wait: 300,
                        once: true,
                    },
                ),
            ),
        ),
        // --- the start: spade and picture from Edmond's house, then Edmond ---
        get(
            'collect',
            [2575, 3333, 6],
            [
                { item: 'Spade', count: 1 },
                { item: 'Picture', count: 1 },
            ],
            [not(done), east, any('!Spade', '!Picture')],
            { retry: 2 },
        ),
        talk('start', EDMOND, not(begun(ID)), { ch: ["What's happened", 'Can I help find her'] }),
    ],
    // The quest tab, the dialog and message events that mark each step, the mask and the place under the city; the
    // berries and food of a fetch cycle are not progress.
    flags: {
        mask: hasMask,
        ...Object.fromEntries(Object.keys(PLAGUE_KIT).map(i => [i, (v: PlanView) => kitShort(v, i) === 0])),
        filled,
        soft: softened,
        rope: ropeTied,
        pipe: pipeOpen,
        shown,
        book: bookReturned,
        ted: tedTalked,
        milli: milliTalked,
        house: houseAsked,
        clerk: clerkAsked,
        freed,
        sewer,
        basement,
        insideHouse,
    },
});
