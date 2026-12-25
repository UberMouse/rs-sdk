// Merlin's Crystal begun again with the dialog history lost: the quest journal (arthur_journal.rs2) says how far it is.
// Gawain and Lancelot (areas/area_camelot) offer what the plan asks at one stage only, so asking them again fails.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import merlinsCrystal from '../../plans/merlins-crystal';
import talk from '../../tasks/talk';
import { dialogScript, type Page } from '../dialog-script';
import { simulate } from '../simulate';
import { ended } from '../view';
import { type World, world } from '../world';
import { resumed } from './resumed';

const GAWAIN = 'Gawain think this was the work of Morgan Le Faye who lives in an impenetrable fortress';
const LANCELOT =
    "Gawain told me it was the work of Morgan Le Faye. I told Lancelot of Gawain's suspicions, and he told me that Mordred's Fortress is not completely impenetrable.";
const MORGAN = `${LANCELOT} In return for sparing her son, Morgan Le Faye told me how I could break the spell that had imprisoned Merlin.`;
const WORDS = `${MORGAN} I have the magic words from the Chaos Altar memorised`;
const BOUND = `${MORGAN} I summoned the Spirit Thrantax and forced him to aid me in breaking Morgan Le Fayes curse upon Merlin.`;
const FREED = `${BOUND} I freed Merlin by shattering the Crystal that trapped him`;

const COURTYARD = { x: 2762, z: 3508 };
const KEEP = { x: 2768, z: 3402, level: 2 };
const CATHERBY = { x: 2803, z: 3440 };
const PACK = ['Tinderbox', 'Bucket', 'Bread'];
const SPELL = ['Tinderbox', 'Lit black candle', 'Bat bones', 'Excalibur'];

describe('merlins-crystal begun again', () => {
    test.each([
        ['nothing read yet', COURTYARD, PACK, undefined, 'journal-read'],
        ['just begun', COURTYARD, PACK, 'I should ask the other Knights if they have any advice', 'gawain'],
        ['Gawain has spoken', COURTYARD, PACK, GAWAIN, 'lancelot'],
        ['Lancelot has spoken', COURTYARD, PACK, LANCELOT, 'crate-in'],
        ['Lancelot has spoken, still upstairs', { x: 2759, z: 3515, level: 1 }, PACK, LANCELOT, 'leave-floor'],
        ['Morgan has spoken, still in the keep', KEEP, PACK, MORGAN, 'keep-out'],
        ['Morgan has spoken', CATHERBY, PACK, MORGAN, 'repellent'],
        ['the altar words are known', CATHERBY, [...PACK, 'Insect repellent'], WORDS, 'hive'],
        [
            'the wax is there, asked for or not',
            CATHERBY,
            ['Tinderbox', 'Bread', 'Insect repellent', 'Bucket of wax'],
            WORDS,
            'candle-again',
        ],
        ['Thrantax is not summoned', COURTYARD, SPELL, WORDS, 'summon'],
        ['Thrantax is bound', COURTYARD, SPELL, BOUND, 'bones-away'],
        ['Merlin is free', COURTYARD, ['Lit black candle', 'Excalibur'], FREED, 'arthur-finish'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(merlinsCrystal, { quest: 'arthur', at, held, journal })).toBe(next);
    });
});

// candle_maker.rs2: with a candle handed over he shows this menu again; asked already, he takes the wax without one.
describe('merlins-crystal Candle maker', () => {
    const MENU = ['Have you got any black candles?', 'Yes please.', 'No thank you.'];
    test.each([
        ['candle-again', [[], MENU, [], [], null], 'done'],
        ['candle-again', [[], [], [], null], 'failed'],
        ['candle-wax', [[], [], [], null], 'done'],
    ] as [string, Page[], string][])('%s, pages %j: %s', async (name, pages, status) => {
        const r = await simulate(talk, {
            params: merlinsCrystal.phases.find(p => p.name === name)!.params as { npc: string; choices: string[] },
            timeline: world()
                .player({ at: { x: 2800, z: 3439 } })
                .npcBeside('Candle maker', { options: ['Talk-to'] })
                .series(60),
            react: dialogScript(pages).react,
        });
        expect(r.result).toMatchObject({ status });
    });
});

const picks = (w: World, journal: string) => {
    const v = planView(w.build(), {
        def: merlinsCrystal,
        summaries: new Map(merlinsCrystal.phases.map(p => [p.name, ended(0)])),
        last: null,
        bank: null,
        journal: { text: () => journal, age: () => 1 },
        slayer: undefined,
    });
    return merlinsCrystal.phases.find(p => !p.when || p.when(v))?.name;
};
const at = (x: number, z: number, held: string[]) =>
    held.reduce(
        (w, name, i) => w.inv(name, 1, { id: 10 + i }),
        world().levels({}, 85).quests({ arthur: 'started' }).player({ at: { x, z } }),
    );

// lady_of_the_lake.rs2: with no Excalibur owned she sets her test anew, whatever was passed before. quest_arthur.rs2: once
// Thrantax is bound the crystal takes Excalibur alone. A death keeps the three dearest, here armour; the client keeps the chat.
describe('merlins-crystal after a death that took Excalibur', () => {
    const TEST = ['I shall set a test for you.'];
    const PASSED = ['Here is Excalibur, guard it well.'];
    const JEWELLER = [3016, 3246] as const;
    const LUMBRIDGE = [3222, 3218] as const;

    test('with Thrantax bound it is the Lady, the beggar and the crystal: no candle, no bones', () => {
        for (const held of [PACK, [...PACK, 'Insect repellent'], [...PACK, 'Lit black candle']])
            expect(picks(at(...LUMBRIDGE, held), BOUND)).toBe('lady');
        expect(
            picks(
                at(...LUMBRIDGE, PACK)
                    .tick(100)
                    .recentDialog(TEST),
                BOUND,
            ),
        ).toBe('beggar-door');
        expect(picks(at(...JEWELLER, ['Tinderbox', 'Bucket', 'Excalibur']), BOUND)).toBe('crystal');
    });

    test('her old test is not taken for the new one', () => {
        const old = at(...LUMBRIDGE, PACK)
            .tick(100)
            .recentDialog(TEST)
            .tick(200)
            .recentDialog(PASSED);
        const spoken = old.tick(300).recentDialog(['The deed is done.']).tick(400);
        expect(picks(spoken, BOUND)).toBe('lady');
        expect(picks(spoken.tick(500).recentDialog(TEST), BOUND)).toBe('beggar-door');
    });
});

const say = (w: World, pages: [number, string[]][]) =>
    pages.reduce((sum, [tick, page]) => sum.tick(tick).recentDialog(page), w);

// candle_maker.rs2: he forgets the asking as he hands the candle over. The pages and their ticks are those of a played death.
describe('merlins-crystal after a death that took the black candle', () => {
    const MAKER = [2800, 3438] as const;
    const ASKED: [number, string[]][] = [
        [
            83,
            [
                'Candle maker',
                'Hmmm. In the candle making trade,',
                'we have a tradition that',
                "it's very bad luck to make black candles.",
            ],
        ],
        [84, ['Candle maker', 'IF you can bring me a bucket FULL of wax.']],
    ];
    const HANDED: [number, string[]][] = [
        [90, ['Candle maker', 'Have you got any wax yet?']],
        [91, ['You exchange the wax with the candle maker for a black candle.']],
    ];
    const BARE = ['Tinderbox', 'Bread', 'Insect repellent'];
    const next = (held: string[], pages: [number, string[]][]) => picks(say(at(...MAKER, held), pages), WORDS);
    const again = ASKED.map(([tick, page]): [number, string[]] => [tick + 520, page]);

    test('he is asked again, with the wax or without, and then gets the wax', () => {
        const dead = [...ASKED, ...HANDED];
        // the hive first with a bucket at hand; without one, he is asked
        expect(next([...BARE, 'Bucket'], dead)).toBe('hive');
        expect(next(BARE, dead)).toBe('candle-ask');
        expect(next([...BARE, 'Bucket of wax'], dead)).toBe('candle-again');
        expect(next([...BARE, 'Bucket of wax'], [...dead, ...again])).toBe('candle-wax');
    });

    test('nobody asks him again who has handed no wax over, or holds the candle', () => {
        expect(next([...BARE, 'Bucket of wax'], ASKED)).toBe('candle-wax');
        expect(next([...BARE, 'Black candle'], [...ASKED, ...HANDED])).toBe('light');
        expect(next([...BARE, 'Lit black candle'], [...ASKED, ...HANDED])).toBe('bats');
    });
});
