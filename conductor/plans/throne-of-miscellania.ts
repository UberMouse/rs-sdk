// Throne of Miscellania (quest id misc; server/content/scripts/quests/quest_misc). First the
// courting in one go, beside the King: Princess Astrid by a man, Prince Brand by a woman, as the King's first talk says.
// Then the peace, three times over to Etceteria, and the people's approval by weeding. Nothing shows how far the
// courting is but what is said: a wrong answer costs nothing, so a restart talks and listens.
import type { TeleportName } from '@conductor/actions/teleport';
import { exact } from '@conductor/lib/intents';
import { configId } from '@conductor/lib/packs';
import { phase, type PlanView } from '@conductor/lib/plan';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import { free } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    did,
    give,
    go,
    inBox,
    inv,
    just,
    not,
    questSteps,
    raw,
    readJournal,
    said,
    saidPage,
    stack,
    stage,
    staged,
    type Step,
    talk,
    task,
    wear,
    who,
    within,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';
import emote from '@conductor/tasks/emote';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import teleport from '@conductor/tasks/teleport';
import weed from '@conductor/tasks/weed';

const ID = 'misc';
const idOf = (config: string): number => {
    const id = configId('obj', config);
    if (id === undefined) throw new Error(`no obj ${config}`);
    return id;
};

// ---- what it takes ----
const LOGS = /^((oak|willow|maple|yew|magic) )?logs$/i;
const LOG_NAMES = ['Logs', 'Oak logs', 'Willow logs', 'Maple logs', 'Yew logs', 'Magic logs'];
/** What she takes for a bow and for a ring (princess_astrid.rs2 `opnpcu`), each a list to choose from in the bank. */
const BOWS = ['', 'Oak ', 'Willow ', 'Maple ', 'Yew ', 'Magic '].flatMap(w =>
    ['shortbow', 'longbow'].map(b => (w ? `${w}${b}` : b[0]!.toUpperCase() + b.slice(1))),
);
/** Their ids: an unstrung bow has the name of the strung one, and she does not take it. */
const STRUNG = BOWS.map(name => idOf(name.toLowerCase().replace(' ', '_')));
const RINGS = ['Gold ring', 'Sapphire ring', 'Emerald ring', 'Ruby ring', 'Diamond ring'];
const oneOf = (names: readonly string[]) => new RegExp(`^(${names.join('|')})$`, 'i');
const CAKES = exact(['Cake', 'Chocolate cake'], 'what Prince Brand takes for a gift');
const RING = oneOf(RINGS);
const FLOWERS = 'Flowers';
const [AWFUL, GOOD, TREATY, NIB, PEN] = ['Awful anthem', 'Good anthem', 'Treaty', 'Giant nib', 'Giant pen'] as const;
const SICKLE = /^(iron|silver) sickle$/i;

// ---- how far the quest is ----
/**
 * What the journal says from each stage on (misc_journal.rs2), what shows in the run that it is reached, and the talk that
 * brings it: the courting is long, and what was said before it is forgotten by its end.
 */
const STAGES: readonly [journal: RegExp, seen: Cond, by?: string][] = [
    [
        /I offered to become the new ruler/i,
        saidPage(/one may not become ruler of the kingdom if one is not part/i),
        'king',
    ],
    [/I talked to Queen Sigrid/i, saidPage(/go ask him to officially recognise Etceteria/i), 'queen-peace'],
    [/I talked to King Vargas/i, saidPage(/convince her there are better anthems/i), 'king-anthem'],
    [/I need to find a bard|composed an anthem/i, saidPage(/I'll see what I can do, Your Majesty/i), 'queen-bard'],
    [/Prince Brand composed an anthem/i, any(AWFUL, GOOD), 'brand'],
    [/Advisor Ghrim made a better version/i, inv(GOOD).some, 'ghrim'],
    [/Queen Sigrid gave me the treaty/i, saidPage(/Here is a treaty declaring/i), 'queen-treaty'],
    [/I gave the King the treaty/i, saidPage(/find a pen large enough for me to hold/i), 'king-treaty'],
    [/I gave the King the giant pen/i, saidPage(/I sign the end of the rivalry/i), 'king-pen'],
];
const reached = STAGES.map(([line, seen, by]) =>
    any(written(ID, line), seen, v => by !== undefined && v.timesDone(by) > 0),
);
/** 0 not begun, 1 off to the Queen, 2 the King, 3 the Queen, 4 a bard, 5 Ghrim, 6 the Queen, 7 the treaty, 8 a pen, 9 signed. */
const stageOf = (v: PlanView) => reached.findLastIndex(r => r(v)) + 1;
const at =
    (...ns: number[]): Cond =>
    v =>
        ns.includes(stageOf(v));
const from =
    (n: number): Cond =>
    v =>
        stageOf(v) >= n;

// ---- the courting ----
/** The one to be won, and what each of the three rounds takes: misc_quest.rs2, princess_astrid.rs2, prince_brand.rs2. */
/** The talk is over: its own wait for a page more is 4 ticks, and 12 where a choice was looked for. */
const over = (heard: Cond): Cond => all(heard, v => !v.state.dialog.isOpen);

interface Suit {
    npc: string;
    /** Ends the phases' names. */
    tag: string;
    /** Where the bot stands for an emote to be seen (`misc_quest_handle_emote`). */
    floor: readonly [x: number, z: number];
    /** What is said, or asked, in each round. */
    rounds: readonly RegExp[];
    /** The right answers of the first round, and of the later two. */
    first: string;
    later: string;
    /** The first round's emote and its answer; the last round's is a kiss for both. */
    emote: 'dance' | 'clap';
    pleased: string;
    /** The second round's gift, one of these. */
    gifts: readonly number[];
    /** Nothing more to ask, in the first round and in the second. */
    idle: readonly [RegExp, RegExp];
    /** What answers each right answer of the last round. */
    last: readonly RegExp[];
}
const PRINCESS: Suit = {
    npc: 'Princess Astrid',
    tag: '',
    floor: [2500, 3867],
    rounds: [
        /willing to give you a chance|practice archery\?|all these other admirers|What do you think of Advisor Ghrim/i,
        /You may call me 'Princess'|so interested in archery|if you ruled this Kingdom|history of these islands/i,
        /made it onto the shortlist|What do you think of your brother|out into battle often|what do you think of Misc|Hello, dear/i,
    ],
    // The laugh is right in the first round and wrong in the second.
    first: "Archery is a noble art|He's been very helpful|Hahahaha",
    later: "I'm quite fond of it myself|That sounds like a good idea|What happened next|And what a great bard|much opportunity to|lovely little country",
    emote: 'dance',
    pleased: 'You dance well',
    gifts: STRUNG,
    idle: [/Good day, Sir/i, /Good day, Princess/i],
    last: [/quite the bard, he is/i, /take me with you sometime/i, /I'm glad you like it/i],
};
const PRINCE: Suit = {
    npc: 'Prince Brand',
    tag: '-prince',
    floor: [2502, 3853],
    rounds: [
        /willing to give you a chance|I composed a poem|hordes of admirers|you practice the harp/i,
        /you shall call me Prince|if you became ruler of Misc|I composed a saga|decide to become a bard/i,
        /light at the end of one of them|I wrote a song about you|ever composed any poems|What do you think of your sister|Hello, dear/i,
    ],
    first: "Be still, my heart|They don't understand your poetry|You will be the greatest bard",
    later: "A much nobler pursuit|How inspiring|How poetic|That was lovely|presume to have the skill|I'm glad to hear it",
    emote: 'clap',
    pleased: 'nice to be appreciated',
    gifts: ['cake', 'chocolate_cake'].map(idOf),
    idle: [/Good day, Madam/i, /Good day, my Prince/i],
    last: [/glad you liked it, my darling/i, /great poet such as myself/i, /understand as well as you do/i],
};
const forPrince = any(
    written(ID, /get the Prince to agree|Prince agreed/i),
    saidPage(/convince my son, Prince Brand/i),
);
const forPrincess = any(
    written(ID, /get the Princess to agree|Princess agreed/i),
    saidPage(/convince my daughter, Princess Astrid/i),
);
const wed = any(
    written(ID, /(Princess|Prince) agreed to marry me/i),
    saidPage(/Of course I'll marry you|all the pages say yes/i),
    did('ring').some,
    did('ring-prince').some,
);

/** A talk had again until something else applies: a done phase picked twice in a row would end the plan. */
const twice = (name: string, make: (name: string, when: Cond) => Step): Step[] => [
    make(name, not(just(name))),
    make(`${name}-again`, just(name)),
];

/** How a suit stands, and its phases. */
const courting = (suit: Suit, mine: Cond, others: Cond) => {
    const { npc, tag, floor, gifts } = suit;
    const giftHeld = (v: PlanView) => v.state.inventory.find(i => gifts.includes(i.id));
    const hasGift: Cond = v => giftHeld(v) !== undefined;
    const [danceName, kissName, flowersName, giftName] = ['applaud', 'kiss', 'flowers', 'gift'].map(n => n + tag) as [
        string,
        string,
        string,
        string,
    ];
    const roundOf = (v: PlanView) => suit.rounds.findLastIndex(r => saidPage(r)(v)) + 1;
    const round =
        (n: number): Cond =>
        v =>
            roundOf(v) === n;
    const flowersGiven = any(did(flowersName).some, saidPage(/They're lovely|already given me some/i));
    const giftGiven = any(did(giftName).some, saidPage(/Thank you! It's lovely|already given me one/i));
    const givesGift = all(not(wed), not(others), not(giftGiven), v => roundOf(v) < 3);
    const applauded = any(did(danceName).some, saidPage(new RegExp(suit.pleased, 'i')));
    const kissed = any(did(kissName).some, saidPage(/You flatter me/i));
    const asksNoMore = any(all(...suit.last.map(r => saidPage(r))), saidPage(/Hello, dear/i));
    const beside = [floor[0], floor[1], 4, 1] as const;
    const answers = [suit.first, suit.later].flatMap(a => a.split('|')).map(a => saidPage(new RegExp(a, 'i')));
    /** Questions answered and rounds begun, as far as this run heard them. */
    const steps = (v: PlanView) => answers.filter(a => a(v)).length + roundOf(v);
    const ask = (name: string, when: Cond, until?: Cond) => [
        talk(name, who(npc, beside), [v => roundOf(v) < 2, when], {
            ch: [`${suit.first}|${suit.later}`],
            retry: 5,
            ...(until && { until }),
        }),
        talk(`${name}-on`, who(npc, beside), [v => roundOf(v) >= 2, when], {
            ch: [suit.later],
            retry: 5,
            ...(until && { until }),
        }),
    ];
    return {
        givesGift,
        wantsGift: all(givesGift, not(hasGift)),
        /** Bought before the first round, and again when there is no more to ask and they were never given. */
        wantsFlowers: all(mine, not(flowersGiven), round(1), saidPage(suit.idle[0])),
        giftDue: all(mine, not(wed), round(2), not(giftGiven), not(hasGift), saidPage(suit.idle[1])),
        ringDue: all(mine, not(wed), round(3), kissed, asksNoMore, stack(RING).none),
        progress: (v: PlanView) => [roundOf, flowersGiven, giftGiven, applauded, kissed].map(f => f(v)).join(''),
        steps: stage(
            [from(1), mine, not(wed)],
            go(
                `floor${tag}`,
                { x: floor[0], z: floor[1], level: 1 },
                [not(within(floor[0], floor[1], 1, 1)), any(all(round(1), not(applauded)), all(round(3), not(kissed)))],
                { tol: 1 },
            ),
            task(danceName, emote, { emote: suit.emote, answer: suit.pleased }, [round(1), not(applauded)], {
                skip: 3,
            }),
            give(flowersName, npc, FLOWERS, beside, [round(1), not(flowersGiven), FLOWERS], { ch: ['Yes'] }),
            raw(c =>
                phase(
                    interact,
                    v => ({
                        target: 'npc' as const,
                        name: npc,
                        use: { item: { id: giftHeld(v)!.id } },
                        at: { x: beside[0], z: beside[1], radius: beside[2], level: beside[3] },
                        choices: ['Yes'],
                    }),
                    { name: giftName, when: staged(c, round(2), not(giftGiven), hasGift) },
                ),
            ),
            task(kissName, emote, { emote: 'blow-kiss', answer: 'You flatter me' }, [round(3), not(kissed)], {
                skip: 3,
            }),
            give(`ring${tag}`, npc, RING, beside, [round(3), kissed, asksNoMore, stack(RING).some], {
                ch: ['Yes'],
                until: wed,
            }),
            // One phase per question and per round's end, each over as soon as it is heard.
            ...Array.from({ length: answers.length + suit.rounds.length }, (_, n) => n).flatMap(n => {
                const name = `court-${n}${tag}`;
                return ask(
                    name,
                    all(v => steps(v) === n, not(just(name)), not(just(`${name}-on`))),
                    over(v => steps(v) > n),
                );
            }),
            // A run that starts halfway hears what it had answered before as nothing new.
            ...ask(`court${tag}`, () => true),
        ),
    };
};

const SUITS = [courting(PRINCESS, forPrincess, forPrince), courting(PRINCE, forPrince, forPrincess)] as const;
const [astrid, brand] = SUITS;

// ---- places ----
const island = inBox(2480, 2632, 3835, 3910);
const KING = who('King Vargas', [2501, 3859, 3, 1]);
const QUEEN = who('Queen Sigrid', [2612, 3877, 3, 1]);
const GHRIM = who('Advisor Ghrim', [2499, 3857, 3, 1]);
const BRAND = who('Prince Brand', [2502, 3852, 4, 1]);
/** From Camelot to the boat. */
const coast = inBox(2590, 2800, 3440, 3730);
const CAMELOT: TeleportName = 'camelot';
const canCamelot: Cond = v => v.level('Magic') >= 45 && v.inv('Law rune') >= 1 && v.inv('Air rune') >= 5;
/** Before the banker's table: the world index stands behind his back wall, where "I can't reach that!". */
const ISLES_BANK = { x: 2619, z: 3895, radius: 1 };
const GARDEN = { x: 2527, z: 3851, radius: 6 };

// ---- what is still to be had ----
const wantsRing = not(wed);
const wantsFlowers = all(not(wed), not(FLOWERS), any(at(0), ...SUITS.map(c => c.wantsFlowers)));
const wantsPen = all(not(from(9)), not(PEN));
const wantsNib = all(wantsPen, not(NIB));
const short = any(
    ...SUITS.map(c => c.wantsGift),
    all(wantsRing, stack(RING).none),
    all(wantsNib, not('Iron bar')),
    all(wantsPen, stack(LOGS).none),
    inv('Coins').lt(30),
);
/** The people's 75%, by the King, by Ghrim, or by the journal, which has one line less then. */
const supported = saidPage(/population would be glad to have you|enough for you to become Regent/i);
/** On the islands, whose bank is beyond Etceteria's castle: only for what the next step cannot do without. */
const lacking = any(
    free.none,
    all(wantsFlowers, inv('Coins').lt(15)),
    // The Queen writes no second treaty while one lies in the bank.
    all(at(7), not(TREATY), did('queen-lost').some),
    ...SUITS.flatMap(c => [c.giftDue, c.ringDue]),
    all(at(8), wantsNib, not('Iron bar')),
    all(at(8), wantsPen, stack(LOGS).none),
    all(from(8), stack(SICKLE).none, not(worn(SICKLE)), inv('Coins').lt(15), not(supported)),
);
/** One of each kind still wanted, the cheapest the bank is known to hold. */
const choices = (v: PlanView) =>
    (
        [
            [CAKES, brand.wantsGift],
            [RINGS, all(wantsRing, stack(RING).none)],
            [LOG_NAMES, all(wantsPen, stack(LOGS).none)],
        ] as const
    ).flatMap(([names, wanted]) => {
        const item = wanted(v) && names.find(n => v.bank(n));
        return item ? [{ item, count: 1 }] : [];
    });
const kit = (name: string, area: Parameters<typeof bank>[1], when: Cond[]) =>
    bank(
        name,
        area,
        v =>
            few(
                v,
                [
                    'Coins',
                    'Law rune',
                    'Air rune',
                    ...CAKES,
                    ...RINGS,
                    'Iron bar',
                    ...LOG_NAMES,
                    FLOWERS,
                    'Iron sickle',
                    'Silver sickle',
                    AWFUL,
                    GOOD,
                    TREATY,
                    NIB,
                    PEN,
                ],
                {},
                [
                    topUp('Coins', 150),
                    topUp('Law rune', 1),
                    topUp('Air rune', 5),
                    // What the King, the Queen and Ghrim ask for; a treaty in the bank keeps the Queen from another.
                    ...(begun(ID)(v) ? [AWFUL, GOOD, TREATY, NIB, PEN].map(i => topUp(i, 1)) : []),
                    ...(wantsNib(v) ? [topUp('Iron bar', 1)] : []),
                    // The first kind there is, strung.
                    ...(astrid.givesGift(v)
                        ? BOWS.map((item, i) => ({
                              item,
                              ids: [STRUNG[i]!],
                              count: 1,
                              upTo: true,
                              fillTo: { items: BOWS, count: 1 },
                          }))
                        : []),
                    ...choices(v),
                ],
            ),
        when,
        { retry: 3, optionalItems: ['Law rune', 'Air rune', AWFUL, GOOD, TREATY, NIB, PEN] },
    );
/** Asked right after the bank: wanted, not held, and the bank has none either. */
const had = (wanted: Cond, names: readonly string[]) =>
    any(all(not(just('kit')), not(just('kit-isle'))), not(wanted), v => names.some(n => v.bank(n)));

export default questSteps(ID, {
    name: 'throne-of-miscellania',
    description:
        'Throne of Miscellania from a bank: Princess Astrid courted, the peace with Etceteria, 64 herbs weeded for the people, and the King told.',
    fails: { retry: 4 },
    maxIdlePhases: 16,
    spells: {},
    requires: {
        "Heroes' Quest done (the King's door)": v => v.questDone('hero'),
        'The Fremennik Trials done (the boat)': v => v.questDone('viking'),
        'Herblore 35 (the herbs)': v => v.level('Herblore') >= 35,
        'a plain bow for the Princess, strung': any(
            all(not(just('kit')), not(just('kit-isle'))),
            not(astrid.wantsGift),
        ),
        'a Cake for the Prince': had(brand.wantsGift, CAKES),
        'a ring to propose with': had(all(wantsRing, stack(RING).none), RINGS),
        'an Iron bar for the nib': any(all(not(just('kit')), not(just('kit-isle'))), not(wantsNib), 'Iron bar'),
        'logs for the pen': had(all(wantsPen, stack(LOGS).none), LOG_NAMES),
    },
    bankNeeds: [
        { item: oneOf(BOWS), label: 'a plain bow, short or long, for a man to give' },
        { item: oneOf(CAKES), label: 'a Cake, for a woman to give' },
        { item: RING, label: 'a ring of gold, with a gem or without' },
        { item: 'Iron bar' },
        { item: LOGS, label: 'logs of any kind' },
        { item: 'Coins', count: 100 },
        { item: 'Silver sickle', optional: true },
        { item: 'Law rune', optional: true },
        { item: 'Air rune', count: 5, optional: true },
    ],
    needsUnless: begun(ID),
    progress: v => [stageOf(v), wed(v), ...SUITS.map(c => c.progress(v)), v.inv(PEN)].join(' '),
    steps: [
        readJournal(ID, 'king'),
        // Whom to court, for the whole of a run: the King's words are forgotten before the courting ends.
        task(
            'whom',
            journal,
            { quest: ID },
            [did('king').some, v => v.journalAge(ID) === undefined, did('whom').none],
            { skip: 3 },
        ),
        // Which bow, cake, ring and logs the bank has is known once it was open.
        kit('gifts', undefined, [just('kit'), v => choices(v).length > 0]),
        kit('kit', undefined, [not(island), short, did('kit').lt(4)]),
        kit('gifts-isle', ISLES_BANK, [just('kit-isle'), v => choices(v).length > 0]),
        kit('kit-isle', ISLES_BANK, [lacking, island, did('kit-isle').lt(3)]),
        // The boat is north of it. On foot without the runes.
        task('north', teleport, { spell: CAMELOT }, [not(island), not(coast), canCamelot, not(just('north'))], {
            skip: 3,
        }),
        talk('sail', who('Sailor', [2629, 3693, 3, 0]), not(island), {
            ch: ["Let's go"],
            until: island,
            p: { travels: true },
            retry: 5,
        }),

        // ---- on the way to the castle, once: she takes them in the first round ----
        ...twice('flowers-buy', (name, when) =>
            talk(name, who('Flower Girl', [2514, 3866, 4, 0]), [wantsFlowers, when], {
                ch: ['Yes, please'],
                until: inv(FLOWERS).some,
                retry: 5,
            }),
        ),
        // The King's door opens to who has told the guard.
        talk('guard', who('Guard', [2505, 3856, 2, 1]), [at(0), not(said(/Then you may pass|Welcome back/i))], {
            retry: 5,
        }),
        talk('king', KING, at(0), { ch: ['If I may be so bold'], until: over(from(1)), retry: 5 }),

        ...SUITS.map(c => c.steps),

        // ---- the peace ----
        talk('queen-peace', QUEEN, at(1), { until: over(from(2)), retry: 5 }),
        talk('king-anthem', KING, at(2), { until: over(from(3)), retry: 5 }),
        talk('queen-bard', QUEEN, at(3), { until: over(from(4)), retry: 5 }),
        talk('brand', BRAND, [at(4, 5, 6), not(AWFUL), not(GOOD)], { until: inv(AWFUL).some, retry: 5 }),
        talk('ghrim', GHRIM, [at(5, 6), AWFUL, not(GOOD)], {
            ch: ['What am I meant to be doing'],
            until: inv(GOOD).some,
            retry: 5,
        }),
        talk('queen-treaty', QUEEN, [at(6), GOOD], { until: inv(TREATY).some, retry: 5 }),
        talk('queen-lost', QUEEN, [at(7), not(TREATY), not(just('queen-lost'))], { until: inv(TREATY).some, retry: 5 }),
        talk('king-treaty', KING, [at(7), TREATY], { until: over(from(8)), retry: 5 }),
        talk('nib', who('Derrik', [2551, 3897, 4, 0]), [at(8), wantsNib], {
            ch: ['slightly strange request'],
            until: inv(NIB).some,
            retry: 5,
        }),
        // one kind by its name: the pack may hold two
        task(
            'pen',
            items,
            v => ({
                combine: {
                    use: `^${LOG_NAMES.find(l => v.inv(l) > 0) ?? 'Logs'}$`,
                    on: `^${NIB}$`,
                    product: `^${PEN}$`,
                },
            }),
            [at(8), NIB, stack(LOGS).some],
        ),

        // ---- the people, on the way back to the King ----
        stage(
            any(
                all(at(8), PEN, did('king').some, did('weed').none),
                all(at(9), any(just('ask'), just('sickle')), not(supported)),
            ),
            talk('sickle', who('Gardener Gunnhild', [2526, 3852, 3, 0]), [not(worn(SICKLE)), stack(SICKLE).none], {
                ch: ['What do you have', "I'd like an iron sickle"],
                until: stack(SICKLE).some,
                retry: 5,
            }),
        ),
        wear('sickle-on', ['Iron sickle'], [at(8, 9), 'Iron sickle', not(worn(SICKLE)), not(supported)], { skip: 2 }),
        wear('silver-on', ['Silver sickle'], [at(8, 9), 'Silver sickle', not(worn(SICKLE)), not(supported)], {
            skip: 2,
        }),
        // From the 25% the King's talk gave to the 75% he asks; only a run that saw that talk knows it.
        task(
            'weed',
            weed,
            { count: 64, area: GARDEN },
            [at(8), worn(SICKLE), PEN, did('king').some, did('weed').none],
            { retry: 3 },
        ),
        talk('king-pen', KING, [at(8), PEN], { until: over(from(9)), retry: 5 }),
        // Ghrim says how many are for him.
        talk(
            'ask',
            GHRIM,
            [at(9), not(supported), not(any(just('ask'), just('sickle'), just('sickle-on'), just('silver-on')))],
            {
                ch: ['What am I meant to be doing'],
                retry: 5,
            },
        ),
        task('weed-on', weed, { count: 16, area: GARDEN }, [at(9), worn(SICKLE), not(supported)], { retry: 3 }),
        talk('king-end', KING, [at(9), wed, supported], { retry: 5 }),
    ],
});
