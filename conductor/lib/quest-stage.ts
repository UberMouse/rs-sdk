// A quest's stage, read from its journal: which of the stages the game's scripts name (wiki/quest-facts, generated) can
// print the text the plan last saw. A client is told no quest variable but the tab's colour, and guesses from items,
// position or old dialogs go wrong after a restart; the journal says the same thing whenever it is read.
//
// A plan reads the journal with the `journal` task while `stageStale` holds, and conditions its steps on `stageIs`.
// Use this where the stage drives the steps; a plan that only backs up its dialog markers with journal lines uses
// `readJournal`/`written` (plans/lib/quest-steps.ts) instead, never both.
// While the journal is unread the stage is unknown: `stageIs` is false, and so `not(stageIs(...))` is true without
// meaning anything, so write steps on the stages they name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStage } from '../../wiki/world/quest-facts/match';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { QUEST_STAGES, type FactQuest, type StageName } from '../../wiki/quest-facts/stages';
import { inFight } from './interrupts';
import { journalReadBlocker } from './journal-memory';
import type { PlanView } from './plan';

export type { StageName };

const FACTS = join(import.meta.dir, '../../wiki/quest-facts');

type Facts = Pick<QuestFacts, 'journal' | 'complete' | 'stages'>;
const loaded = new Map<FactQuest, Facts>();
const factsOf = (quest: FactQuest): Facts => {
    let f = loaded.get(quest);
    if (!f) loaded.set(quest, (f = JSON.parse(readFileSync(join(FACTS, `${quest}.json`), 'utf8')) as Facts));
    return f;
};

/** Readings by journal and text: a plan asks many conditions of one text, and no key is built for each. */
const readings = new Map<Facts, Map<string, readonly number[]>>();

/**
 * The stages the quest can be at, as far as the plan has seen: from the tab when it shows the quest not started or
 * done, else from the journal. Null when it is started and the journal is unread, or shows a text the facts do not
 * know: anything is possible. (A quest whose stage is a few bits of its var can show started with those still 0.)
 */
export function stagesSeen(v: PlanView, quest: FactQuest): readonly number[] | null {
    const facts = factsOf(quest);
    const tab = v.quest(quest);
    if (tab === 'none') return [0];
    if (tab === 'done') return Object.values(facts.stages).filter(s => s >= facts.complete);
    const text = v.journalText(quest);
    if (text === undefined || !facts.journal) return null;
    let read = readings.get(facts);
    if (!read) readings.set(facts, (read = new Map()));
    let stages = read.get(text);
    if (!stages) read.set(text, (stages = readStage(facts.journal, text).stages));
    return stages.length ? stages : null;
}

/** The quest is surely at one of these stages: every stage it can be at is among them. */
export function stageIs<Q extends FactQuest>(quest: Q, ...names: StageName<Q>[]): (v: PlanView) => boolean {
    const of: Readonly<Record<string, number>> = QUEST_STAGES[quest];
    const wanted = new Set(names.map(n => of[n]!));
    return v => stagesSeen(v, quest)?.every(s => wanted.has(s)) ?? false;
}

/**
 * `stage` is the lowest the quest can be at: for a stage whose page can also be printed at a later one, but only by an
 * account the plan is not for.
 */
export const lowestStageIs =
    <Q extends FactQuest>(quest: Q, stage: StageName<Q>) =>
    (v: PlanView): boolean =>
        stagesSeen(v, quest)?.[0] === (QUEST_STAGES[quest] as Readonly<Record<string, number>>)[stage];

/** The quest is surely between two stages, both included. */
export function stageIn<Q extends FactQuest>(
    quest: Q,
    first: StageName<Q>,
    last: StageName<Q>,
): (v: PlanView) => boolean {
    const of: Readonly<Record<string, number>> = QUEST_STAGES[quest];
    const names = Object.keys(of).filter(n => of[n]! >= of[first]! && of[n]! <= of[last]!);
    if (!names.length) throw new Error(`${quest}: ${first} is not before ${last}`);
    return stageIs(quest, ...(names as StageName<Q>[]));
}

/** Acting phase runs after which the journal is read again whatever they were. */
const STALE_RUNS = 10;

/**
 * The journal must be read: never seen in this plan run, or `movers`, the phases that can move the stage, may have
 * moved it since. The read itself waits until it can go out (no dialog or modal open, out of combat).
 */
export const stageStale =
    (quest: FactQuest, movers: readonly string[]) =>
    (v: PlanView): boolean => {
        const age = v.journalAge(quest);
        const due = age === undefined || age >= STALE_RUNS || (age >= 1 && movers.includes(v.last?.phase ?? ''));
        return due && !inFight(v.state) && journalReadBlocker(v.state) === null;
    };
