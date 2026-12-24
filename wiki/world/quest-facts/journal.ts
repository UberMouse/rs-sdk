// What a quest's journal can print at each stage: its `[if_button,questlist:<id>]` script walked at every stage, and
// the lines each path hands to `~quest_journal`. The other way round (match.ts) it is how a bot reads its stage.
import { Reach, type Goal } from './scripts';
import type { Content } from './steps';
import { needsOf } from './steps';
import { journalText, readStage } from './match';
import type { JournalLine, JournalPage, NotRead, QuestFacts } from './types';
import { push } from '../util';
import { Walker, type Track } from './walk';

/** One text the journal prints at a stage, computed values as `{...}`. */
export interface JournalText {
    stage: number;
    text: string;
}

export function readJournal(
    c: Content,
    id: string,
    track: Track,
    stages: readonly number[],
): { journal: QuestFacts['journal']; notRead: NotRead[]; texts: JournalText[] } {
    const unit = c.scripts.units.get(`if_button,questlist:${id}`);
    const miss = (src: string, why: string): NotRead => ({ what: 'journal', src, text: `questlist:${id}`, why });
    if (!unit) return { journal: null, notRead: [miss('', 'no journal script')], texts: [] };
    const src = `${unit.file}:${unit.line}`;
    const goal: Goal = { hint: '~quest_journal', call: name => name === '~quest_journal' };
    const reach = new Reach(c.scripts, goal, v => c.vars.has(v.slice(1)));
    if (!reach.meets(unit)) return { journal: null, notRead: [miss(src, 'it never calls ~quest_journal')], texts: [] };
    const opaque = (name: string) => c.tools.has(name);
    const walker = new Walker(
        { scripts: c.scripts, names: c.names, track, opaque },
        reach,
        () => false,
        n => goal.call!(n, []),
    );
    const notRead = new Map<string, NotRead>();
    /** Each stage's texts as lines, with what each text's path assumed. */
    const texts = new Map<number, { lines: string[]; flags: Set<string> }[]>();
    const unreadStages: number[] = [];
    let title = '';
    for (const s of stages) {
        const { paths, unread } = walker.run(unit, s);
        // Followed in part, it may print more at this stage than what was found: the stage counts as unread.
        if (unread.length || !paths.length) {
            const [u] = unread;
            unreadStages.push(s);
            notRead.set(`${src} ${s}`, miss(u?.src ?? src, `at stage ${s}: ${u?.why ?? 'it prints nothing'}`));
            continue;
        }
        for (const p of paths) {
            const [name, text] = p.hit!.args;
            if (name?.t === 'str') title = name.raw ?? '';
            if (text?.t !== 'str') {
                notRead.set(`${src} ${s}`, miss(src, `the text at stage ${s} is not a string the reader knows`));
                if (!unreadStages.includes(s)) unreadStages.push(s);
                continue;
            }
            const n = needsOf(c, p);
            const flags = new Set([
                ...(n.other ?? []),
                ...(n.reqs ?? []),
                ...Object.entries(n.held ?? {}).map(([o, k]) => `inv_total(inv, ${o}) >= ${k}`),
                ...(n.lacks?.held ?? []).map(o => `inv_total(inv, ${o}) = 0`),
                ...(n.worn ?? []).map(o => `inv_total(worn, ${o}) >= 1`),
                ...(n.lacks?.worn ?? []).map(o => `inv_total(worn, ${o}) = 0`),
            ]);
            const lines = (text.raw ?? '').split('|').map(journalText).filter(Boolean);
            push(texts, s, { lines, flags });
        }
    }
    const byPage = new Map<string, JournalPage>();
    for (const [stage, all] of texts) {
        const page = pageOf(stage, all);
        const key = JSON.stringify([page.lines, page.sometimes]);
        const seen = byPage.get(key);
        if (seen) seen.stages.push(stage);
        else byPage.set(key, page);
    }
    const pages = [...byPage.values()];
    // What a bot would make of every text the script can print.
    const alike = new Map<string, number[]>();
    for (const text of new Set([...texts.values()].flat().map(t => t.lines.join(' ')))) {
        const { stages: fit } = readStage({ pages }, text);
        if (fit.length > 1) alike.set(fit.join(), fit);
    }
    const groups = [...alike.values()].filter(
        g => ![...alike.values()].some(o => o.length > g.length && g.every(x => o.includes(x))),
    );
    return {
        journal: pages.length
            ? {
                  title,
                  pages,
                  ...(unreadStages.length ? { unread: unreadStages } : {}),
                  alike: groups.sort((a, b) => a[0]! - b[0]!),
                  src,
              }
            : null,
        notRead: [...notRead.values()],
        texts: [...texts].flatMap(([stage, all]) => all.map(t => ({ stage, text: t.lines.join(' ') }))),
    };
}

/** What every one of some texts assumed. */
const both = (ts: readonly { flags: Set<string> }[]): string[] =>
    ts.length ? [...ts[0]!.flags].filter(f => ts.every(t => t.flags.has(f))) : [];

/**
 * A stage's texts as one page: the lines all have, and the others with what goes with each. A line a text prints
 * more than once is listed that many times.
 */
function pageOf(stage: number, all: readonly { lines: string[]; flags: Set<string> }[]): JournalPage {
    const order = [...new Set(all.flatMap(t => t.lines))];
    const always = new Set(both(all));
    const lines: string[] = [];
    const sometimes: JournalLine[] = [];
    for (const line of order) {
        const times = all.map(t => t.lines.filter(l => l === line).length);
        for (let n = 0; n < Math.max(...times); n++) {
            const [has, not] = [all.filter((_, i) => times[i]! > n), all.filter((_, i) => times[i]! <= n)];
            if (!not.length) {
                lines.push(line);
                continue;
            }
            const [shown, hidden] = [has, not].map(ts =>
                both(ts)
                    .filter(f => !always.has(f))
                    .sort(),
            );
            sometimes.push({ line, ...(shown!.length ? { shown } : {}), ...(hidden!.length ? { hidden } : {}) });
        }
    }
    return { stages: [stage], lines, ...(sometimes.length ? { sometimes } : {}) };
}
