// The quest-step layer (plans/lib/quest-steps.ts) where it means more than the builder call it stands for: which conditions
// a step ends up with, what a failure of it does, and what a plan may not ask yet. The calls themselves are played by the
// sweeps of the quest plans.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { retryUnhurt } from '../../lib/on-fail';
import {
    any,
    all,
    ask,
    cont,
    did,
    floor,
    get,
    give,
    go,
    held,
    lacks,
    ledger,
    not,
    questSteps,
    ran,
    readJournal,
    said,
    saidLine,
    saidPage,
    stage,
    type Step,
    talk,
    tick,
    toCond,
    up,
    use,
    who,
} from '../../plans/lib/quest-steps';
import { next, open, viewOf } from '../view';
import { world } from '../world';

const NO_PLAN = { name: 'qs', phases: [] };
const view = (inv: Record<string, number> = {}, level = 0): PlanView =>
    viewOf(
        NO_PLAN,
        Object.entries(inv)
            .reduce((w, [name, n], i) => w.inv(name, n, { id: 10 + i }), world())
            .player({ at: { x: 2660, z: 3670, level } }),
    );
const heardIn = (s: object): PlanView => ({ state: { recentDialogs: [], gameMessages: [], ...s } }) as never;
const build = (s: Step, fails?: object) => s({ stage: [], ...(fails && { fails }) });
/** Whether `said`, `saidPage` and `saidLine` see it. */
const saidBy = (v: PlanView) => [said, saidPage, saidLine].map(f => f(/have completed it/)(v));
/** `onFail` and `maxFails` of a step with those options, under the plan's `fails`. */
const failsOf = (o: object, fails?: object) => {
    const { onFail, maxFails } = build(go('g', [1, 2], o), fails)[0]!;
    return [onFail, maxFails];
};
const bonesAnd = (n: number, text: string): PlanView => {
    const w = view({ Bones: n });
    return { ...w, state: { ...w.state, recentDialogs: [{ tick: w.state.tick, text: [text], interfaceId: -1 }] } };
};
const tab = (quest: string, journalAge?: number) =>
    ({ quest: () => quest, questDone: () => quest === 'done', journalAge: () => journalAge }) as unknown as PlanView;

describe('the conditions of a step', () => {
    test('those of its stages, outermost first, and its own', () => {
        const [inner, outer] = build(stage(floor(1), stage('Knife', cont('in', { if: '!Bones' })), cont('out')));
        const at = (v: PlanView) => [inner!.when!(v), outer!.when!(v)];
        expect(at(view({ Knife: 1 }, 1))).toEqual([true, true]);
        expect(at(view({ Knife: 1, Bones: 1 }, 1))).toEqual([false, true]);
        expect(at(view({}, 1))).toEqual([false, true]);
        expect(at(view({ Knife: 1 }))).toEqual([false, false]);
        expect(build(cont('bare'))[0]!.when).toBeUndefined();
    });
    test('an item name is held, `!name` is not held, in all, any and not as well', () => {
        const c = any('Knife', all('Rune axe', not('Bones')));
        const packs: Record<string, number>[] = [{ Knife: 1 }, { 'Rune axe': 1 }, { 'Rune axe': 1, Bones: 1 }];
        expect(packs.map(i => c(view(i)))).toEqual([true, true, false]);
        expect([lacks('Knife')(view()), held('Knife')(view())]).toEqual([true, false]);
    });
    test('a plain name is escaped and anchored; one with a leading ^ is a pattern', () => {
        expect(toCond('Silver sickle(b)')(view({ 'Silver sickle(b)': 1 }))).toBe(true);
        const names = (item: string, loc: string) => build(use('u', item, loc))[0]!.params;
        expect(names('Silver sickle(b)', 'Door|Gate')).toMatchObject({
            name: '^Door\\|Gate$',
            use: { item: '^Silver sickle\\(b\\)$' },
        });
        expect(names('^(Axe|Pick)$', 'Door')).toMatchObject({ use: { item: '^(Axe|Pick)$' } });
        const [given] = build(give('g', 'Ghast', 'Druid pouch', undefined, 'Druid pouch'));
        expect(given!.params).toEqual({ target: 'npc', name: '^Ghast$', use: { item: '^Druid pouch$' } });
    });
    test('given twice, or two ways to fail: it throws as the plan loads', () => {
        expect(() => build(up('u', [1, 2], { retry: 4 }, { skip: 2 }))).toThrow(/options once/);
        expect(() => build(up('u', [1, 2], 'Knife', { if: 'Rune axe' }))).toThrow(/twice/);
        expect(() => build(up('u', [1, 2], { skip: 2, retry: 3 }))).toThrow(/one of skip, retry/);
        expect(() => questSteps('viking', { name: 'qs', steps: [cont('a')], fails: { skip: 1, retry: 2 } })).toThrow();
    });
    test('a tolerance and a wait of 0 are kept', () => {
        expect(build(go('g', [1, 2], { tol: 0 }))[0]!.params).toMatchObject({ tolerance: 0 });
        expect(build(get('k', [1, 2, 3], ['Bones'], { wait: 0 }))[0]!.params).toMatchObject({ maxWaitTicks: 0 });
    });
    test('said reads game messages too, saidPage whole pages of dialog, saidLine one line of them', () => {
        const page = heardIn({ recentDialogs: [{ tick: 1, text: ['You have', 'completed it'] }] });
        const msg = heardIn({ gameMessages: [{ tick: 1, text: 'You have completed it' }] });
        expect([saidBy(page), saidBy(msg)]).toEqual([
            [true, true, false],
            [true, false, false],
        ]);
    });
    test('did counts the runs that ended done, ran the failed ones too', () => {
        const v = { runs: () => 3, timesDone: () => 1 } as unknown as PlanView;
        expect([ran('x').is(3)(v), did('x').is(1)(v)]).toEqual([true, true]);
    });
});

test('what a failure of a step does: its own word, else the plan’s', () => {
    const plan = { onFail: 'retry', maxFails: 4 } as const;
    expect(failsOf({}, plan)).toEqual(['retry', 4]);
    expect(failsOf({ skip: 2 }, plan)).toEqual(['continue', 2]);
    expect(failsOf({ skip: true })).toEqual(['continue', undefined]);
    expect(failsOf({ once: true }, plan)).toEqual(['fail', undefined]);
    expect(failsOf({ bare: true }, plan)).toEqual([undefined, undefined]);
    // a fight that ended low on Hitpoints is not tried again
    expect(failsOf({ retryUnhurt: 4 }, plan)).toEqual([retryUnhurt, 4]);
});

test('ask in a stage of a ledger: what was said ticks it off, else it is asked; outside one it throws', () => {
    const asks = ask('s', who('Sigli', [2660, 3653, 3]), /completed the trial/i);
    const [ticks, talks] = build(ledger('Bones').at(6, asks));
    const at = (w: PlanView) => [ticks!.when!(w), talks!.when!(w)];
    expect(ticks!.params).toEqual({ drop: [{ item: '^Bones$', count: 1 }] });
    expect(at(bonesAnd(6, 'You have completed the trial'))).toEqual([true, false]);
    expect(at(bonesAnd(6, 'Go away'))).toEqual([false, true]);
    expect(at(bonesAnd(5, 'You have completed the trial'))).toEqual([false, false]);
    expect(() => build(asks)).toThrow(/ledger/);
    expect(() => build(tick('t'))).toThrow(/ledger/);
});

test('what a plan lacks is not asked of a quest begun before its journal was read', () => {
    const plan = questSteps('viking', {
        name: 'qs',
        steps: [talk('a', who('Ned', [1, 2, 3]))],
        lacks: () => ['Candle (a shop)'],
    });
    expect(plan.lacks!(tab('started'))).toEqual([]);
    expect(plan.lacks!(tab('started', 0))).toEqual(['Candle (a shop)']);
    expect(plan.lacks!(tab('none'))).toEqual(['Candle (a shop)']);
});

test('begun again with a box or a window open: it is shut before the journal read; one a step left open is not', () => {
    const steps = [readJournal('viking', 'begin'), talk('begin', { npc: 'x' }), talk('later', { npc: 'y' })];
    const p = questSteps('viking', { name: 'qs', steps });
    const begun = world().quests({ viking: 'started' });
    const box = begun.dialog({ text: 'go on' });
    expect(next(p, viewOf(p, box))).toBe('dialog-left-open');
    expect(next(p, viewOf(p, begun, { ran: ['dialog-left-open'], last: 'dialog-left-open' }))).toBe('journal-read');
    expect(open(p, viewOf(p, box, { ran: ['begin'], last: 'begin' }))).not.toContain('dialog-left-open');
    expect(open(p, viewOf(p, box, { ran: ['later'], last: 'later' }))).not.toContain('dialog-left-open');
    // nothing to read of a quest not begun: the box is its first talk's
    expect(open(p, viewOf(p, world().quests({}).dialog({ text: 'go on' })))).not.toContain('dialog-left-open');
    // a bank left open holds the read back as well, also in a plan whose opening step answers the boxes
    const window = { ...begun.build(), modalOpen: true };
    expect(next(p, viewOf(p, window))).toBe('window-left-open');
    const q = questSteps('viking', { name: 'qs', dialog: true, steps });
    expect(q.phases.map(x => x.name).slice(0, 3)).toEqual(['dialog', 'window-left-open', 'journal-read']);
    expect(next(q, viewOf(q, window))).toBe('window-left-open');
});
