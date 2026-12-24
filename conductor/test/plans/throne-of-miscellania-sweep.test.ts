// Every state a run of Throne of Miscellania comes through, and from each: a restart, one with a full pack, a death, and
// each item lost or banked. What the acts do is read off server/content/scripts/quests/quest_misc and
// areas/area_miscellania. No fight in it, so no column for a restart in one.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/throne-of-miscellania';
import { offContent } from './paper-content';
import {
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachLost,
    gain,
    hand,
    has,
    hear,
    owned,
    packFull,
    type Paper,
    type PaperQuest,
    pay,
    play,
    restarted,
    start,
    stuckFrom,
    take,
    type Tile,
} from './paper-quest';

interface Bits {
    /** `%misc_quest` / 10; 10 is done. */
    stage: number;
    /** 0 not spoken to, 1 to 3 the rounds, 4 she agreed. */
    round: number;
    /** Questions of this round answered right. */
    right: number;
    given: boolean;
    emoted: boolean;
    /** Of 127. */
    approval: number;
    guard: boolean;
}
type W = Paper<Bits>;
const BANK: Tile = [2946, 3369, 0];
const onIsland = (w: W) => w.at[0] >= 2480 && w.at[0] <= 2632 && w.at[1] >= 3835 && w.at[1] <= 3910;
const by =
    (x: number, z: number, level: number, act: Act<Bits>): Act<Bits> =>
    (w, p) => {
        if (!onIsland(w)) throw new Error('not on the islands');
        w.at = [x, z, level];
        act(w, p);
    };
const ASKS = [
    [],
    [
        'So, you practice archery? I see you have a bow mounted on your wall.',
        'So, tell me about all these other admirers you have.',
        'What do you think of Advisor Ghrim?',
    ],
    [
        'So why are you so interested in archery?',
        'What would you do if you ruled this Kingdom?',
        "So what's the history of these islands?",
    ],
    [
        'What do you think of your brother?',
        'Do you go out into battle often?',
        'So, my dear, what do you think of Miscellania?',
    ],
] as const;
const ANSWERS = [
    'Haha! Oh yes, quite the bard, he is.',
    'Perhaps you could take me with you sometime, dear.',
    "I'm glad you like it.",
];
const LAUGH = /Hahahaha/;
const court: Act<Bits> = (w, p) => {
    const { bits } = w;
    if (bits.stage === 0 || bits.round === 4) return hear(w, 'Good day, Sir.');
    if (bits.round === 0) {
        bits.round = 1;
        return hear(w, 'I am willing to give you a chance; if you impress me enough');
    }
    const next = () => Object.assign(bits, { round: bits.round + 1, right: 0, given: false, emoted: false });
    if (bits.right === 3 && bits.given && (bits.round === 2 || bits.emoted) && bits.round < 3) {
        hear(
            w,
            bits.round === 1 ? "You may call me 'Princess'." : 'let us just say you have made it onto the shortlist.',
        );
        return next();
    }
    if (bits.right === 3)
        return hear(w, ['', 'Good day, Sir.', 'Good day, Harald.', 'Hello, dear.'][bits.round]!, 'Good day, Princess.');
    hear(w, ASKS[bits.round as 1][bits.right]!);
    // The options come in any order: a laugh offered to the third of the second round may be taken.
    if (bits.round === 2 && bits.right === 2 && LAUGH.test(JSON.stringify(p)))
        return hear(w, "It's not that funny.", 'Well excuse me, Princess!');
    if (bits.round === 3) hear(w, ANSWERS[bits.right]!);
    bits.right++;
};
const gives =
    (round: number, item: string, thanks: string): Act<Bits> =>
    w => {
        if (!has(w, item)) throw new Error(`no ${item}`);
        if (w.bits.round !== round) throw new Error("I couldn't possibly accept this.");
        if (w.bits.given) return hear(w, "You've already given me some, but thank you.");
        take(w, item);
        w.bits.given = true;
        hear(w, thanks);
    };
const emotes =
    (round: number, line: string): Act<Bits> =>
    w => {
        const [x, z, level] = w.at;
        if (level !== 1 || x < 2498 || x > 2502 || z < 3866 || z > 3871) throw new Error('she does not see it');
        if (w.bits.round !== round) throw new Error('another answer');
        w.bits.emoted = true;
        hear(w, line);
    };
const talks =
    (from: number, line: string): Act<Bits> =>
    w => {
        if (w.bits.stage !== from) throw new Error(`stage ${w.bits.stage}, not ${from}`);
        w.bits.stage = from + 1;
        hear(w, line);
    };
const king: Act<Bits> = w => {
    const { bits } = w;
    if (bits.round === 4) hear(w, 'Excellent, excellent.');
    hear(w, bits.approval >= 96 ? 'the population would be glad to have you as a ruler' : 'not yet very supportive');
    if (bits.round === 4 && bits.approval >= 96) bits.stage = 10;
};
const weeds: Act<Bits> = (w, p) => {
    if (!w.worn.includes('iron_sickle')) throw new Error('You need a sickle to weed this herb.');
    w.bits.approval = Math.min(127, w.bits.approval + (p['count'] as number));
};
const OBJS: Record<string, string> = {
    Coins: 'coins',
    Shortbow: 'shortbow',
    'Gold ring': 'gold_ring',
    'Iron bar': 'iron_bar',
    Logs: 'logs',
};
const [KING, QUEEN, GHRIM] = [
    [2501, 3859, 1],
    [2612, 3877, 1],
    [2499, 3857, 1],
] as const;
const queen = (act: Act<Bits>) => by(...QUEEN, act);
const flowers: Act<Bits> = by(2514, 3866, 0, w => {
    pay(w, 15);
    gain(w, 'flowers_waterfall_quest_mixed');
});
const wears =
    (item: string): Act<Bits> =>
    w => {
        take(w, item);
        w.pack.push(...w.worn.splice(0));
        w.worn.push(item);
    };

const quest: PaperQuest<Bits> = {
    plan,
    id: 'misc',
    levels: { Herblore: 46 },
    others: () => ({ hero: 'done', viking: 'done' }),
    tab: b => (b.stage === 0 ? 'none' : b.stage === 10 ? 'done' : 'started'),
    // misc_journal.rs2: what is struck out stays, the marriage's line is the last
    journal: ({ bits: { stage, round, approval } }) =>
        [
            'I offered to become the new ruler of Miscellania.',
            stage === 1 ? 'I need to negotiate peace with Etceteria.' : 'I talked to Queen Sigrid.',
            stage === 2 ? 'She wants King Vargas to recognise Etceteria as a sovereign nation.' : '',
            stage > 2
                ? 'She wants King Vargas to recognise Etceteria as a sovereign nation. I talked to King Vargas.'
                : '',
            stage === 3 ? 'King Vargas will recognise Etceteria if it changes its national anthem.' : '',
            stage > 3
                ? 'King Vargas will recognise Etceteria if it changes its national anthem. I talked to Queen Sigrid.'
                : '',
            stage === 4 ? 'I need to find a bard to compose the anthem.' : '',
            stage > 4 ? "Prince Brand composed an anthem, but it's not very good." : '',
            stage > 5 ? 'Advisor Ghrim made a better version.' : '',
            stage > 6 ? 'Queen Sigrid gave me the treaty for the King to sign.' : '',
            stage > 7 ? 'I gave the King the treaty.' : '',
            stage > 8 ? 'I gave the King the giant pen, and he signed the treaty.' : '',
            stage === 9 && approval < 96 ? 'I need to get the support of the population.' : '',
            round === 4 ? 'The Princess agreed to marry me.' : 'I need to get the Princess to agree to marry me.',
        ].join(' '),
    way: (w, to) => {
        const there = to[0] >= 2480 && to[0] <= 2632 && to[1] >= 3835 && to[1] <= 3910;
        if (there !== onIsland(w)) throw new Error('no way over the sea');
    },
    acts: {
        kit: bankBy(asked => (OBJS[asked] ? [OBJS[asked]] : [])),
        sail: w => {
            if (onIsland(w)) throw new Error('there already');
            w.at = [2580, 3845, 0];
        },
        'flowers-buy': flowers,
        'flowers-buy-again': flowers,
        guard: by(2506, 3856, 1, w => {
            w.bits.guard = true;
            hear(w, 'Then you may pass.');
        }),
        king: by(...KING, w => {
            if (!w.bits.guard) throw new Error("the King won't give an audience");
            w.bits.approval = 32;
            talks(0, 'one may not become ruler of the kingdom if one is not part of the royal family.')(w, {});
        }),
        court: by(2502, 3868, 1, court),
        'court-again': by(2502, 3868, 1, court),
        'court-on': by(2502, 3868, 1, court),
        'court-on-again': by(2502, 3868, 1, court),
        floor: w => void (w.at = [2500, 3867, 1]),
        dance: emotes(1, 'You dance well, Sir.'),
        kiss: emotes(3, 'You flatter me, my dear.'),
        flowers: by(2502, 3868, 1, gives(1, 'flowers_waterfall_quest_mixed', "Thank you! They're lovely!")),
        bow: by(2502, 3868, 1, gives(2, 'shortbow', "Thank you! It's lovely!")),
        ring: by(2502, 3868, 1, w => {
            if (w.bits.round !== 3 || w.bits.right < 3 || !w.bits.emoted)
                throw new Error("I couldn't possibly accept this.");
            take(w, 'gold_ring');
            w.bits.round = 4;
            hear(w, "Oh, my dear, I thought you'd never ask! Of course I'll marry you!");
        }),
        'queen-peace': queen(talks(1, 'I shall go ask him to officially recognise Etceteria.')),
        'king-anthem': by(...KING, talks(2, "I'm sure I can convince her there are better anthems.")),
        'queen-bard': queen(talks(3, "I'll see what I can do, Your Majesty.")),
        brand: by(2502, 3852, 1, w => {
            if (w.bits.stage < 4 || w.bits.stage > 6) throw new Error('no anthem asked for');
            w.bits.stage = Math.max(5, w.bits.stage);
            hand(w, 'misc_awful_anthem');
        }),
        ghrim: by(...GHRIM, w => {
            take(w, 'misc_awful_anthem');
            w.bits.stage = 6;
            gain(w, 'misc_good_anthem');
        }),
        'queen-treaty': queen(w => {
            take(w, 'misc_good_anthem');
            talks(6, 'Here is a treaty declaring what we agreed to.')(w, {});
            gain(w, 'misc_treaty');
        }),
        'queen-lost': queen(w => {
            if (owned(w, 'misc_treaty')) return hear(w, 'Not yet, Your Majesty.');
            gain(w, 'misc_treaty');
        }),
        'king-treaty': by(...KING, w => {
            take(w, 'misc_treaty');
            talks(7, 'You will have to find a pen large enough for me to hold.')(w, {});
        }),
        nib: by(2551, 3897, 0, w => {
            if (w.bits.stage !== 8) throw new Error('nothing to ask for');
            take(w, 'iron_bar');
            gain(w, 'misc_giant_nib');
        }),
        pen: w => {
            take(w, 'logs', 'misc_giant_nib');
            gain(w, 'misc_giant_pen');
        },
        sickle: by(2526, 3852, 0, w => {
            pay(w, 15);
            gain(w, 'iron_sickle');
        }),
        'sickle-on': wears('iron_sickle'),
        weed: by(2527, 3851, 0, weeds),
        'weed-on': by(2527, 3851, 0, weeds),
        'king-pen': by(...KING, w => {
            take(w, 'misc_giant_pen');
            talks(8, 'And now, with a flourish, I sign the end of the rivalry')(w, {});
            king(w, {});
        }),
        ask: by(...GHRIM, w =>
            hear(
                w,
                `Currently, ${Math.floor((w.bits.approval * 100) / 127)}% of the population supports you.`,
                w.bits.approval >= 96
                    ? 'This is enough for you to become Regent'
                    : 'You will need 75 % of the population in your support in order to become Regent.',
            ),
        ),
        'king-end': by(...KING, king),
    },
};
const fresh = (): W =>
    start(
        BANK,
        { stage: 0, round: 0, right: 0, given: false, emoted: false, approval: 0, guard: false },
        [],
        ['rune_scimitar'],
    );

describe('throne-of-miscellania from every state of a run', () => {
    const plain = play(quest, fresh());
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test('restarted with a full pack', () => expect(stuck(w => [packFull(quest, w)])).toEqual([]));
    test('dead, with nothing left', () => expect(stuck(w => [dead(quest, w)])).toEqual([]));
    test('each item lost', () => expect(stuck(w => eachLost(quest, w, /^$/))).toEqual([]), 60_000);
    test('each item banked, and all of it', () =>
        expect(
            stuck(w => [...eachBanked(quest, w, /^$/), { ...restarted(quest, w), at: BANK, pack: [], bank: w.pack }]),
        ).toEqual([]));
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
});
