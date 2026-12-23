import { describe, expect, test } from 'bun:test';
import { type CheckRecord, emptyRecord } from '../../../tools/lib/check';
import { journalLine, type Landing, mergeMessage, nextNote, refusal, reviewFields } from '../../../tools/lib/land';

const landing: Landing = { commit: 'c1c1c1c1c1c1', objective: 'coins', verdict: 'fine', line: 'coins once' };
const good: CheckRecord = { ...emptyRecord('k'), base: 'b', grounded: true, commits: ['c1c1c1c1c1c1'], at: 'T1' };
const bad: CheckRecord = { ...good, failures: [{ file: 'f.test.ts', name: 'n', error: 'e' }] };

describe('refusal', () => {
    test('a verdict and a passed whole check, or a reason', () => {
        expect(refusal(landing, good)).toBeNull();
        expect(refusal({ ...landing, verdict: ' ' }, good)).toContain('no review verdict');
        expect(refusal(landing, undefined)).toContain('no check on record');
        expect(refusal(landing, bad)).toContain('f.test.ts > n');
        expect(refusal(landing, { ...good, base: undefined })).toContain('only single files');
        expect(refusal(landing, { ...good, tests: { 'l.test.ts': 'skip' } })).toContain('no server answered');
        expect(refusal({ ...landing, unchecked: 'batch' }, bad)).toBeNull();
        expect(refusal({ ...landing, unchecked: '' }, good)).toContain('needs the reason');
    });
    test('review numbers want a task', () => {
        const review = { rounds: 1, found: 0, fixed: 0, deferred: 0, dropped: 0 };
        expect(refusal({ ...landing, review }, good)).toContain('--task');
        expect(refusal({ ...landing, review, task: 'shop' }, good)).toBeNull();
    });
});

test('reviewFields: all five or none', () => {
    expect(reviewFields([])).toBeUndefined();
    expect(reviewFields(['rounds=1', 'found=2', 'fixed=1', 'deferred=0', 'dropped=1'])).toEqual({
        rounds: 1,
        found: 2,
        fixed: 1,
        deferred: 0,
        dropped: 1,
    });
    expect(reviewFields(['rounds=1'])).toContain('found=<number>');
    expect(reviewFields(['round=1'])).toContain('--field round=1');
});

test('the merge message and the journal line', () => {
    expect(mergeMessage(landing)).toStartWith('merge: coins once (coins)\n\nCo-Authored-By:');
    expect(journalLine({ ...landing, unchecked: 'batch 2' }, 'T')).toEqual({
        at: 'T',
        kind: 'author',
        objective: 'coins',
        verdict: 'landed: fine',
        commit: 'c1c1c1c1c',
        unchecked: 'batch 2',
    });
});

const landed = (merge: string) => ({
    at: 'T',
    commit: 'c',
    merge,
    objective: 'o',
    line: `line of ${merge}`,
    verdict: 'v',
    check: 'none: batch',
});

test('nextNote: the check of next itself, the last good commit and the merges since', () => {
    const line = ['m3', 'm2', 'm1'];
    const facts = { next: 'm3', at: 'T9', line, records: [{ ...good, commits: ['m1'] }] };
    const first = nextNote(undefined, { ...facts, next: 'm2', line: ['m2', 'm1'] }, landed('m2'));
    const note = nextNote(first, facts, landed('m3'));
    expect(note).toMatchObject({ checked: null, lastGood: { commit: 'm1', at: 'T1' } });
    expect(note.uncheckedSince).toEqual(['m3 line of m3', 'm2 line of m2']);
    const red = nextNote(note, { ...facts, records: [...facts.records, { ...bad, commits: ['m3'] }] });
    expect(red).toMatchObject({ checked: { passed: false, failures: ['f.test.ts > n'] }, lastGood: { commit: 'm1' } });
    expect(red.landed).toHaveLength(2);
    const branch = { ...good, grounded: false, commits: ['m3'] };
    expect(nextNote(note, { ...facts, records: [...facts.records, branch] })).toMatchObject({ checked: null });
    // red types end a check before its tests: no whole one, and red all the same
    const typed = { ...emptyRecord('t'), commits: ['m3'], code: { types: { ok: false, errors: 'TS1' } } };
    expect(nextNote(note, { ...facts, records: [...facts.records, typed] })).toMatchObject({
        checked: { passed: false },
        lastGood: note.lastGood,
    });
});
