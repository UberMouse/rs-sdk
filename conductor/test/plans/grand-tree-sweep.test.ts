// Every state a run of The Grand Tree comes through, and from each: a restart, a death, and each item lost.
// What the acts do is read off server/content/scripts/quests/quest_grandtree and areas/area_gnome.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/grand-tree';
import {
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachLost,
    gain,
    has,
    hear,
    killed,
    landing,
    misplaced,
    need,
    owns,
    type Paper,
    type PaperQuest,
    pay,
    play,
    restarted,
    start,
    stuckFrom,
    swap,
    take,
    type Tile,
} from './paper-quest';

interface Bits {
    stage: number;
    /** Tree Gnome Village is done: the spirit trees go past the guard at the gate. */
    friend: boolean;
    pillars: string[];
    demon: boolean;
    /** The demon is gone before it dies, once. */
    vanishes: boolean;
    rock: number;
    prayer: number;
}
type W = Paper<Bits>;

const JOURNAL: [from: number, to: number, text: string][] = [
    [10, 10, 'I will need to translate what he says using the translation book Narnode gave me.'],
    [20, 999, 'Hazelmere took the bark sample and gave me a message that I'],
    [20, 20, 'need to translate using the translation book. I then need to give the message to King Narnode.'],
    [30, 999, 'that Daconia rocks are killing the Grand tree!'],
    [40, 999, 'I told Glough about the Daconia rocks and he blames it on humans.'],
    [50, 50, 'King Narnode said I can speak to Charlie, the prisoner at the top of the Grand Tree.'],
    [
        60,
        999,
        "I found Charlie, the prisoner, and talked to him. I spoke to Charlie and agreed to search Glough's house,",
    ],
    [70, 70, "I found Glough's journal in his tree house. I should go speak to him again."],
    [80, 999, 'Glough threw me in prison but the King freed me!'],
    [90, 999, 'I have an invoice that the foreman had.'],
    [100, 100, "Charlie has suggested I ask Anita for the keys to Glough's chest."],
    [110, 999, "I asked Anita, Glough's girlfriend, for the keys. I found invasion plans in Glough's chest!"],
    [120, 120, "King Narnode isn't convinced but gave me some twigs"],
    [130, 999, "I used the twigs to open a trap door in Glough's house."],
    [140, 999, 'I defeated the Black Demon that Glough set on me!'],
    [150, 999, 'King Narnode has seen the light.'],
];
const TWIGS = ['grandtree_twigt', 'grandtree_twigu', 'grandtree_twigz', 'grandtree_twigo'];
const SQUARE: Tile = [2465, 3489, 0];
const TRAPDOOR_UP = landing('[label,grandtree_narnode_back_up]');

const inBox = ([x, z]: Tile, x1: number, x2: number, z1: number, z2: number) =>
    x >= x1 && x <= x2 && z >= z1 && z <= z2;
const region = (t: Tile) =>
    t[1] > 9000
        ? 'the caves'
        : inBox(t, 2945, 3010, 3005, 3075)
          ? 'the yard'
          : inBox(t, 2760, 3100, 2900, 3260)
            ? 'Karamja'
            : inBox(t, 2380, 2500, 3390, 3540)
              ? 'the stronghold'
              : 'the mainland';

const to =
    (at: Tile): Act<Bits> =>
    w =>
        void (w.at = at);
const at = (stage: number, w: W) => {
    if (w.bits.stage !== stage) throw new Error(`nothing for him to say at stage ${w.bits.stage}`);
};
const twigsAgain = (w: W) => {
    w.bank = w.bank.filter(i => !TWIGS.includes(i));
    w.pack = w.pack.filter(i => !TWIGS.includes(i));
    gain(w, ...TWIGS);
};
const kingAt120: Act<Bits> = w => {
    at(120, w);
    if (!TWIGS.every(t => owns(w, t))) twigsAgain(w);
};
const finish: Act<Bits> = w => {
    at(150, w);
    take(w, 'grandtree_daconiarock');
    w.bits.stage = 160;
};
const charlie: Act<Bits> = w => {
    if (w.bits.stage === 50) {
        w.bits.stage = 60;
        hear(w, "If you want to find out you'd better search his home.");
    } else {
        at(90, w);
        w.bits.stage = 100;
        hear(w, "He'd left his chest keys at his girlfriend's.");
    }
};
const drops =
    (item: string): Act<Bits> =>
    w =>
        take(w, item);
const wears =
    (item: string): Act<Bits> =>
    w => {
        take(w, item);
        w.worn.push(item);
    };
const GEAR: Record<string, string[]> = {
    Coins: ['coins'],
    Swordfish: ['swordfish'],
    'Adamant longsword': ['adamant_longsword'],
    'Mithril platebody': ['mithril_platebody'],
    'Mithril platelegs': ['mithril_platelegs'],
};
const fromBank = bankBy<Bits>(asked => GEAR[asked] ?? []);
const root: Act<Bits> = (w, p) => {
    const { x, z } = p.tile as { x: number; z: number };
    if (w.bits.stage === 150 && x * 10_000 + z === w.bits.rock && !owns(w, 'grandtree_daconiarock'))
        gain(w, 'grandtree_daconiarock');
    else hear(w, "You search the root but don't find anything.");
};
const phases = plan.phases.map(p => p.name);

const grandTree: PaperQuest<Bits> = {
    plan,
    id: 'grandtree',
    tab: b => (b.stage === 0 ? 'none' : b.stage === 160 ? 'done' : 'started'),
    others: ({ bits }): Record<string, 'done'> => (bits.friend ? { tree: 'done' } : {}),
    npcs: w => [
        ...(w.bits.demon ? [{ npc: 'grandtree_blackdemon', attacks: true }] : []),
        ...(inBox(w.at, 2948, 2962, 3018, 3035) ? [{ npc: 'grandtree_foreman' }] : []),
    ],
    way: (w, target) => {
        const [from, into] = [region(w.at), region(target)];
        const { stage, friend } = w.bits;
        if (from === into) return;
        const land = ['the stronghold', 'the mainland'];
        if (!land.includes(from) || !land.includes(into)) throw new Error(`no way from ${from} to ${into}`);
        // gnome_gate.rs2: shut to who comes with the order, and to who was told to leave by the glider
        if (stage === 90 && !friend && into === 'the stronghold') throw new Error('the guard lets no human in');
        if (stage === 80 && into === 'the mainland') throw new Error('the guard lets no human out');
    },
    body: w => ({ prayer: w.bits.prayer }),
    logOut: w => {
        w.bits.demon = false;
    },
    // the twigs lie on their pillars for some hundred ticks
    died: w => {
        w.bits.pillars = [];
    },
    journal: ({ bits: { stage } }) =>
        JOURNAL.filter(([from, until]) => stage >= from && stage <= until)
            .map(([, , text]) => text)
            .join(' '),
    acts: {
        ...Object.fromEntries(phases.filter(n => /^root-\d/.test(n)).map(n => [n, root])),
        ...Object.fromEntries(phases.filter(n => n.endsWith('-door')).map(n => [n, to([2465, 3493, 0])])),
        ...Object.fromEntries(phases.filter(n => n.startsWith('gear-bank')).map(n => [n, fromBank])),
        'to-heal': to([3185, 3440]),
        'start-bank': fromBank,
        'banked-pieces': fromBank,
        'roots-bare': to([2465, 3493, 0]),
        fare: fromBank,
        'femi-fee': fromBank,
        'drop-journal': drops('grandtree_journal'),
        'drop-scroll': drops('grandtree_scroll'),
        'drop-book': drops('grandtree_translationbook'),
        'drop-order': drops('grandtree_order'),
        'wear-adamant-longsword': wears('adamant_longsword'),
        'wear-mithril-platebody': wears('mithril_platebody'),
        'wear-mithril-platelegs': wears('mithril_platelegs'),
        'king-start': w => {
            at(0, w);
            w.at = landing('[opnpc1,grandtree_narnode]', w.at);
            hear(w, 'Not here, follow me.');
        },
        'king-help-talk': w => {
            at(0, w);
            gain(w, 'grandtree_barksample', 'grandtree_translationbook');
            w.bits.stage = 10;
            hear(w, "I'll show you the way back up.");
            w.at = TRAPDOOR_UP;
        },
        'king-bark': w => {
            at(10, w);
            for (const i of ['grandtree_barksample', 'grandtree_translationbook']) if (!has(w, i)) gain(w, i);
        },
        hazelmere: w => {
            at(10, w);
            swap(w, 'grandtree_barksample', 'grandtree_scroll');
            w.bits.stage = 20;
        },
        translate: w => {
            at(20, w);
            w.bits.stage = 30;
            hear(w, 'You must tell Glough, my chief tree guardian.');
        },
        'glough-told': w => {
            at(30, w);
            w.bits.stage = 40;
            hear(w, "Your type can't be trusted! I'll take care of this! Go back to the King.");
        },
        'king-prisoner': w => {
            at(40, w);
            w.bits.stage = 50;
            hear(w, "Certainly. He's on the top level of the tree.");
        },
        'charlie-prisoner': charlie,
        'charlie-anita': charlie,
        'cupboard-search': w => {
            if (![60, 70].includes(w.bits.stage) || owns(w, 'grandtree_journal')) return;
            gain(w, 'grandtree_journal');
            w.bits.stage = 70;
        },
        'glough-arrest': w => {
            at(70, w);
            w.bits.stage = 80;
            hear(w, "I'm sorry again Traveller. Take the glider: speak to the glider pilot.");
            w.at = landing('[opnpc1,grandtree_glough]');
        },
        pilot: w => {
            at(80, w);
            w.at = landing('[opnpc1,gnomepilot]');
        },
        'shipyard-gate': w => {
            if (w.bits.stage < 80) throw new Error('The gate is locked.');
            w.at = [2947, 3042, 0];
        },
        foreman: w => {
            if (![80, 90].includes(w.bits.stage) || owns(w, 'grandtree_order')) throw new Error('too busy to talk');
            hear(w, "Hmm...in that case we'd better go to my office.");
            w.at = landing('[opnpc1,grandtree_foreman]');
        },
        'foreman-quiz': w => {
            gain(w, 'grandtree_order');
            w.bits.stage = 90;
        },
        'yard-out': to([2943, 3041, 0]),
        'sail-ardougne': w => {
            pay(w, 30);
            w.at = [2683, 3268, 1];
        },
        disembark: to([2683, 3271, 0]),
        // the boxes were declined: she wants 1000 coins
        'femi-pay': w => {
            at(90, w);
            if (!w.pack.some(i => /^coins:\d{4}/.test(i))) {
                hear(w, "I haven't got that much.");
                throw new Error('no fee');
            }
            pay(w, 1000);
            w.at = landing('[label,grandtree_femi_sneakin]');
        },
        'femi-free': () => {
            throw new Error('she wants to be paid');
        },
        anita: w => {
            if (![100, 110].includes(w.bits.stage)) throw new Error('Anita is busy cleaning.');
            if (!owns(w, 'grandtree_gloughskey')) gain(w, 'grandtree_gloughskey');
        },
        chest: w => {
            need(w, 'grandtree_gloughskey');
            if (![100, 110].includes(w.bits.stage)) throw new Error('You search the chest but find nothing.');
            if (!owns(w, 'grandtree_invasionplans')) gain(w, 'grandtree_invasionplans');
            w.bits.stage = 110;
        },
        'king-plans': w => {
            at(110, w);
            need(w, 'grandtree_invasionplans');
            if (w.pack.length > 24) throw new Error("Looks like you can't carry anymore");
            w.bits.stage = 120;
            take(w, 'grandtree_invasionplans');
            gain(w, ...TWIGS);
            hear(w, "But it's not proof, any one could have made these.");
        },
        'king-twigs': kingAt120,
        'climb-tree': to([2485, 3465, 2]),
        ...Object.fromEntries(
            TWIGS.map((twig): [string, Act<Bits>] => [
                `pillar-${twig.at(-1)!.toUpperCase()}`,
                w => {
                    take(w, twig);
                    w.bits.pillars = [...new Set([...w.bits.pillars, twig])].toSorted();
                    if (w.bits.stage !== 120 || w.bits.pillars.length < 4) return;
                    w.bits.stage = 130;
                    w.bits.pillars = [];
                    hear(w, 'You hear the grinding of an ancient pulley system.');
                },
            ]),
        ),
        trapdoor: w => {
            if (w.bits.stage < 130) throw new Error("The trapdoor won't open.");
            w.at = landing('[oploc1,grandtree_trapdoorclosed]');
            if (w.bits.stage > 130) return;
            hear(w, 'You really are becoming a headache!');
            w.bits.demon = true;
        },
        'demon-again': to([2465, 3493, 0]),
        'demon-unprayed': to([2465, 3493, 0]),
        recharge: w => void (w.bits.prayer = 80),
        demon: w => {
            if (!w.bits.demon) throw new Error('no demon');
            if (w.bits.prayer === 0) throw new Error('no prayer points left for prayers');
            w.bits.demon = false;
            if (w.bits.vanishes) {
                w.bits.vanishes = false;
                throw new Error('the demon is gone');
            }
            w.bits.stage = 140;
        },
        'king-below': w => {
            if (w.bits.stage === 130) {
                hear(w, "That's enough Traveller! I've no time for make believe.");
                return;
            }
            at(140, w);
            w.bits.stage = 150;
            hear(w, 'Please help us search: there must be more Daconia hidden somewhere in the roots!');
        },
        finish,
        'finish-above': finish,
        'exit-roots': to(SQUARE),
        'up-from-start': to([2465, 3493, 0]),
    },
};

const fresh = (o: Partial<Bits> = {}): W =>
    start(
        [2461, 3444, 0],
        {
            stage: 0,
            friend: true,
            pillars: [],
            demon: false,
            vanishes: false,
            rock: 2444 * 10_000 + 9893,
            prayer: 80,
            ...o,
        },
        [],
        [],
    );

test('the plan names and places who and what the content has', () =>
    // Charlie is brought by a script, too (quest_grandtree.rs2:20)
    expect(misplaced(plan, /Black Demon|Charlie/i)).toEqual([]));

describe.each([
    ['past Tree Gnome Village', {}],
    ['kept out by the guard', { friend: false }],
])('grand-tree from every state of a run, %s', (_name, o) => {
    const plain = play(grandTree, fresh(o));
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(grandTree, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(grandTree, w)])).toEqual([]));
    test('dead, with nothing left', () => expect(stuck(w => [dead(grandTree, w)])).toEqual([]));
    test('dead, the three things of most worth kept', () =>
        expect(
            stuck(w => [
                { ...dead(grandTree, w), pack: ['adamant_longsword', 'mithril_platebody', 'mithril_platelegs'] },
            ]),
        ).toEqual([]));
    // Left out: the coins gone on Karamja. A death leads to Lumbridge, and nothing else takes them.
    test(
        'each item lost',
        () =>
            expect(
                stuck(w =>
                    eachLost(grandTree, w, /^swordfish/).filter(
                        x => !/Karamja|yard/.test(region(x.at)) || x.pack.some(i => i.startsWith('coins')),
                    ),
                ),
            ).toEqual([]),
        60_000,
    );
    test(
        'each quest item in the bank',
        () => expect(stuck(w => eachBanked(grandTree, w, /^grandtree_/))).toEqual([]),
        60_000,
    );
    test('killed beside the demon, and begun again while it fights', () => {
        const fights = plain.states.filter(s => s.world.bits.demon);
        expect(fights.length).toBeGreaterThan(0);
        expect(stuck(w => (w.bits.demon ? [killed(w)] : []))).toEqual([]);
        // fought before any walk or talk: the journal does not open there
        for (const { world } of fights) expect(play(grandTree, killed(world)).path[0]).toBe('demon');
    });
    test('the demon gone before it died', () =>
        expect(play(grandTree, fresh({ ...o, vanishes: true })).stuck).toBeUndefined());
    test('no prayer left for the demon', () =>
        expect(stuck(w => [{ ...restarted(grandTree, w), bits: { ...w.bits, demon: false, prayer: 0 } }])).toEqual([]));
    test('no prayer left beside the demon', () =>
        expect(stuck(w => (w.bits.demon ? [{ ...w, bits: { ...w.bits, prayer: 0 } }] : []))).toEqual([]));
});
