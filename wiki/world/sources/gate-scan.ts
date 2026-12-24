// Gate candidates, read from the loc op scripts. A gate is a loc whose op refuses passage unless a
// condition holds (a quest stage, a level, an item worn or held, a toll, a members world, a loadout rule).
// This file runs the scan and proposes; what it is made of:
//   gate-types.ts       what the scan takes and gives
//   gate-walker.ts      runs a trigger down every path, recording each move with what the path took to it
//   gate-paths.ts       the state of one path, and which paths are told apart
//   gate-conditions.ts  the conditions a path took, settled into requirement sets
//   gate-lander.ts      where a bound run puts the player
//   gate-curation.ts    the reviewed list (gates.ts) against the scan, and the reviewed gates on the map
//
// A trigger that branched on one of those conditions before a move is a candidate, and the scan proposes
// what it is (GateKind) for gates.ts to confirm. Quest conditions are read for a settled account (each
// quest not started or complete, sources/quests.ts): a move that needs the varp above a stage needs
// `quest:<id>>=<stage>` (or `quest:<id>` at complete), whether the script tests it so or refuses below it;
// one open neither before the quest nor after it is a quest window and left out. One open only before the
// quest is done (Iban's temple turning the player away once Underground Pass is done) is a window too,
// unless another path to the same tile needs that quest or tests that varp, as a toll paid until the quest
// is done and free after (beforeOnly); on a quest with `or` varps it stays as other:<text>.
import { cmp } from '../util';
import { beforeOnly, minimalOptions, settle, type Completes, type Cond } from './gate-conditions';
import type { Run } from './gate-paths';
import {
    CROSS,
    triggerKey,
    type GateCandidate,
    type GateKind,
    type GateScanInput,
    type TriggerScan,
    type TriggerScanner,
} from './gate-types';
import { gateWalker } from './gate-walker';
import type { Trigger } from './triggers';

/**
 * The queue commands in the triggers and callables that queue a moving script with a delay other than 0, or on
 * the weak queue (gate-walker.ts header), as `` `command(script, delay)` (file:line) ``, sorted: the build reports
 * them. `scan` is scanTrigger's, given to share its walker.
 */
export const untimedQueues = (input: GateScanInput, scan = scanTrigger(input)): string[] =>
    scan.untimedQueues([...input.triggers, ...input.callables, ...(input.queues ?? [])]).sort(cmp);

/** The conditions a run read, as `` `text` (file:line) ``, each once in the order met. */
function conditionsOf(run: Run): string[] {
    const out = new Set<string>();
    for (const conds of [...run.moves.map(m => m.conds), ...run.blocked.map(p => p.conds)])
        for (const c of conds) if (c.k !== 'side' && c.k !== 'unread') out.add(c.text);
    return [...out];
}

/** Each unread condition on some of these paths, with the ways they took it. */
function unreadWays(conds: readonly (readonly Cond[])[]): Map<string, Set<boolean>> {
    const out = new Map<string, Set<boolean>>();
    for (const cs of conds)
        for (const c of cs) if (c.k === 'unread') out.set(c.text, (out.get(c.text) ?? new Set()).add(c.want));
    return out;
}

/**
 * The conditions a run could not read that decide whether, or where, it moves: taken one way, no path
 * moves (every path that took it so ended without a move) and taken the other, one does; or taken each
 * way, the paths land on different tiles. Each once, in the order met.
 */
function unreadOf(run: Run): string[] {
    const moved = unreadWays(run.moves.map(m => m.conds));
    const blocked = unreadWays(run.blocked.map(p => p.conds));
    const landings = (text: string, want: boolean) =>
        new Set(
            run.moves
                .filter(m => m.conds.some(c => c.k === 'unread' && c.text === text && c.want === want))
                .map(m => m.to),
        );
    return [...moved].flatMap(([text, wants]) => {
        const decidesWhether = [true, false].some(w => wants.has(!w) && !wants.has(w) && blocked.get(text)?.has(w));
        const [yes, no] = [landings(text, true), landings(text, false)];
        const decidesWhere =
            yes.size > 0 && no.size > 0 && ([...yes].some(t => !no.has(t)) || [...no].some(t => !yes.has(t)));
        return decidesWhether || decidesWhere ? [text] : [];
    });
}

/** What a run makes the trigger (GateCandidate), or null when it read no condition before a move. */
function propose(trigger: Trigger, run: Run, completes: Completes): GateCandidate | null {
    const conditions = conditionsOf(run);
    const unread = unreadOf(run);
    if (!run.why.length && (!run.moves.length || (!conditions.length && !unread.length))) return null;
    const settled = beforeOnly(
        run.moves.map(m => ({ to: m.to, ...settle(m.conds, m.fare, m.taken) })).filter(s => !s.dead),
    );
    const open = settled.filter(s => s.window === undefined);
    const windows = [
        ...settled.flatMap(s => (s.window === undefined ? [] : [`${s.to}: ${s.window}`])),
        ...run.blocked.flatMap(p => {
            const s = settle(p.conds, p.fare, p.taken);
            return !s.dead && s.window !== undefined ? [`block: ${s.window}`] : [];
        }),
    ];
    const targets = [...new Set(open.map(s => s.to))].sort((a, b) => (a === CROSS ? -1 : b === CROSS ? 1 : cmp(a, b)));
    const moves = targets.map(to => ({
        to,
        options: minimalOptions(
            open.filter(s => s.to === to).map(s => ({ requires: s.requires, sides: s.sides })),
            completes,
        ),
    }));
    const stages: Record<string, string> = {};
    // Only the stages a minimal option still names.
    const named = new Set(moves.flatMap(m => m.options.flatMap(o => o.requires)));
    for (const s of open) for (const [req, name] of Object.entries(s.stages)) if (named.has(req)) stages[req] = name;
    const gated = moves.some(m => m.options.some(o => o.requires.length));
    const blocks = windows.some(w => w.startsWith('block: '));
    // Only conditions it can't read: what they gate is for gates.ts to say.
    const kind: GateKind =
        run.why.length || (!gated && !conditions.length)
            ? 'unclear'
            : gated
              ? 'gate'
              : !open.length
                ? windows.length
                    ? 'quest-window'
                    : 'unclear'
                : blocks
                  ? 'temporary-block'
                  : 'side-effect';
    return {
        trigger: triggerKey(trigger),
        source: `${trigger.file}:${trigger.line}`,
        kind,
        moves,
        conditions,
        unread,
        windows: [...new Set(windows)].sort(cmp),
        stages: Object.fromEntries(Object.entries(stages).sort(([a], [b]) => cmp(a, b))),
        ...(run.why.length ? { why: run.why.join('; ') } : {}),
    };
}

/**
 * Every loc op trigger that branched on a condition the scan reads before a move (sources/gate-scan.ts
 * header), with what the scan makes of it, by trigger. `scan` is scanTrigger's, given to share its runs.
 */
export function scanGates(input: GateScanInput, scan = scanTrigger(input)): GateCandidate[] {
    const out: GateCandidate[] = [];
    for (const t of input.triggers) {
        const s = t.on === 'loc' ? scan(t) : null;
        if (s && 'candidate' in s) out.push(s.candidate);
    }
    return out.sort((a, b) => cmp(a.trigger, b.trigger) || cmp(a.source, b.source));
}

/**
 * What the scan makes of one loc or npc op trigger, each run once: the candidate it proposes (scanGates's, for
 * a loc op), or the tiles (GateMove.to) it moves the player to with no condition read before the move, or null
 * when it makes no move. The build's unreached report reads it for the triggers in and beside a pocket, and
 * untimedQueues its walker.
 */
export function scanTrigger(input: GateScanInput): TriggerScanner {
    const walker = gateWalker(input);
    const completes = new Map(input.quests.map(q => [q.id, q.complete]));
    const seen = new Map<Trigger, TriggerScan>();
    const scan = (t: Trigger): TriggerScan => {
        if (!walker.bodyMoves(t.body)) return null;
        const run = walker.run(t);
        const candidate = propose(t, run, completes);
        if (candidate) return { candidate };
        const moves = [...new Set(run.moves.map(m => m.to))].sort(cmp);
        return moves.length ? { moves } : null;
    };
    const scanner = (t: Trigger): TriggerScan => {
        if (!seen.has(t)) seen.set(t, scan(t));
        return seen.get(t)!;
    };
    return Object.assign(scanner, { untimedQueues: walker.untimedQueues });
}
