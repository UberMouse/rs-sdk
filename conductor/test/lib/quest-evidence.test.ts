import { describe, expect, test } from 'bun:test';
import type { Act, QuestFacts, Step } from '../../../wiki/world/quest-facts/types';
import { judgeRun, type RunEvent } from '../../lib/quest-evidence';

const step = (from: number[], to: number, act: Act, o: Partial<Step> = {}): Step => ({
    from,
    to,
    act,
    say: [],
    needs: {},
    does: {},
    src: 'q.rs2:1',
    trigger: '',
    digest: '',
    confirmed: 0,
    ...o,
});
const talk = (npc: string): Act => ({ k: 'npc', npc, op: 1 });
const FACTS: QuestFacts = {
    id: 'q',
    varp: 'q',
    complete: 3,
    stages: { none: 0, started: 1, met: 2, done: 3 },
    steps: {
        'started/bob': step([0], 1, talk('bob'), { say: ['Help you?'] }),
        'met/ann': step([1], 2, talk('ann'), { does: { takes: { gem: 1 } }, needs: { held: { gem: 1 } } }),
        'done/kill_ogre': step([2], 3, { k: 'kill', npc: 'ogre' }),
    },
    flags: {},
    items: {},
    journal: {
        title: 'Q',
        alike: [],
        src: '',
        pages: [
            { stages: [0], lines: ['Start.'] },
            { stages: [1], lines: ['See Ann.'] },
            { stages: [2], lines: ['Kill the ogre.'] },
        ],
    },
    notRead: [],
    names: { bob: 'Bob', ann: 'Ann', ogre: 'Ogre', gem: 'Gem' },
};
const start: RunEvent = { e: 'colour', quest: 'q', is: 'none', first: true };
const act = (on: string, op = 1): RunEvent => ({ e: 'act', k: 'npc', on, op });
const colour = (is: 'started' | 'done'): RunEvent => ({ e: 'colour', quest: 'q', is });
const inv = (n: number): RunEvent => ({ e: 'inv', inv: n ? { Gem: n } : {} });
const judge = (...events: RunEvent[]) => judgeRun(FACTS, { id: 'r', events })!;

describe('judgeRun', () => {
    test('a whole quest confirms each step it needs', () => {
        const v = judge(
            start,
            inv(1),
            act('Bob'),
            { e: 'say', text: 'Help you?' },
            colour('started'),
            act('Ann'),
            inv(0),
            act('Ogre', 2),
            colour('done'),
        );
        expect(v).toEqual({ confirmed: ['done/kill_ogre', 'met/ann', 'started/bob'] });
    });
    test('an act that may have done nothing confirms nothing until something shows it', () => {
        const run = [start, act('Bob'), { e: 'say', text: 'Help you?' } as const];
        expect(judge(...run).confirmed).toEqual([]);
        expect(judge(...run, { e: 'journal', quest: 'q', text: 'See Ann.' }).confirmed).toEqual(['started/bob']);
    });
    test('a stage reached without its answer is a contradiction, and says what to overlook', () => {
        const v = judge(start, act('Bob'), { e: 'say', text: 'Give me work.' }, colour('started'));
        expect(v.confirmed).toEqual([]);
        expect(v.contradiction).toEqual({
            saw: 'quest tab: started',
            at: [0],
            after: ['npc1 Bob', '"Give me work."'],
            overlook: 'answers',
        });
    });
    test('an item that never moved is one too', () => {
        const seen = [inv(1), act('Ann'), { e: 'journal', quest: 'q', text: 'Kill the ogre.' } as const];
        const v = judge({ e: 'journal', quest: 'q', text: 'See Ann.' }, ...seen, act('Bob'));
        expect(v.contradiction).toMatchObject({ at: [1], overlook: 'items' });
    });
    test('items that move only after the tab turned, or not before the run ended, are no contradiction', () => {
        const read = { e: 'journal', quest: 'q', text: 'See Ann.' } as const;
        const met = { e: 'journal', quest: 'q', text: 'Kill the ogre.' } as const;
        expect(judge(read, inv(1), act('Ann'), met, inv(0), act('Bob')).confirmed).toEqual(['met/ann']);
        expect(judge(read, inv(1), act('Ann'), met).confirmed).toEqual(['met/ann']);
    });
    test('a kill counts when the npc began the fight', () => {
        const at = { e: 'journal', quest: 'q', text: 'Kill the ogre.' } as const;
        const door: RunEvent = { e: 'act', k: 'loc', on: 'Door', op: 1 };
        expect(judge(at, door, { e: 'fights', on: 'Ogre' }, colour('done')).confirmed).toEqual(['done/kill_ogre']);
        expect(judge(at, door, colour('done')).contradiction).toBeDefined();
    });
    test('one act goes round a step that repeats, as far as the quest shows', () => {
        const n = 9;
        const facts: QuestFacts = {
            ...FACTS,
            complete: n,
            stages: Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => [`s${i}`, i])),
            steps: Object.fromEntries(
                Array.from({ length: n }, (_, i) => [`give${i}`, step([i], i + 1, talk('bob'), { repeats: true })]),
            ),
        };
        const v = judgeRun(facts, { id: 'r', events: [start, act('Bob'), colour('done')] })!;
        expect(v.contradiction).toBeUndefined();
        expect(v.confirmed).toHaveLength(n);
    });
    test('a quest whose stage is some bits of its var may show started at stage 0', () => {
        const facts: QuestFacts = { ...FACTS, bits: [2, 3] };
        expect(judgeRun(facts, { id: 'r', events: [start, colour('started')] })!.contradiction).toBeUndefined();
        expect(judge(start, colour('started')).contradiction).toBeDefined();
    });
    test('a journal text the facts do not know is a contradiction nothing explains', () => {
        const v = judge(start, { e: 'journal', quest: 'q', text: 'Something else.' });
        expect(v.contradiction).toMatchObject({ at: [0] });
        expect(v.contradiction!.overlook).toBeUndefined();
    });
    test('a run that never saw the quest says nothing', () => {
        expect(judgeRun(FACTS, { id: 'r', events: [act('Bob')] })).toBeNull();
    });
});
