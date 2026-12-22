// Merlin's Crystal begun again with the dialog history lost: the quest journal (arthur_journal.rs2) says how far it is.
// Gawain and Lancelot (areas/area_camelot) offer what the plan asks at one stage only, so asking them again fails.
import { describe, expect, test } from 'bun:test';
import merlinsCrystal from '../../plans/merlins-crystal';
import talk from '../../tasks/talk';
import { dialogScript, type Page } from '../dialog-script';
import { simulate } from '../simulate';
import { world } from '../world';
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
