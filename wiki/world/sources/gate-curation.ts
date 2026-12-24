// The reviewed gates (gates.ts GATES) against what the scan proposes (gate-scan.ts), and the reviewed gates placed on
// the map: the World's gate rows and each quest's stage names.
import { minimalSets } from '../requirements';
import type { Gate, Quest, Roll, Side, Tile } from '../types';
import { cmp, push } from '../util';
import { first, type Config } from './configs';
import { constantInt, type Constant } from './constants';
import { CROSS, type GateCandidate, type GateKind, type GateMove } from './gate-types';
import { coordTile, isCoordLiteral, tileCoord } from './runescript';
import type { Trigger } from './triggers';

/**
 * What gates.ts makes of a candidate: a GateKind, or `not-a-gate` (the move is not passage between places a
 * bot walks: inside a minigame, a transport out of scope, a quest step or a trap, a loc never placed).
 */
export type CuratedKind = GateKind | 'not-a-gate';

/** A gates.ts entry: one candidate, confirmed or rejected. */
export interface CuratedGate {
    /** The candidate's trigger (GateCandidate.trigger). */
    trigger: string;
    kind: CuratedKind;
    /** For a gate: its minimal requirement sets, canonical (requirements.ts). */
    requires?: string[][];
    /** For a gate: the side the check applies from, when only one. */
    from?: Side;
    /**
     * For a gate with `from`: the script refuses a player on the other side outright (the castle crumbly wall,
     * skill_agility/scripts/shortcuts.rs2:6), so the move is made from `from` only, not free from the other side.
     */
    oneWay?: true;
    /**
     * For a gate: the coord literal of the jump it gates, when it gates a jump rather than the crossing; or,
     * when each placed loc jumps elsewhere (a `loc_coord` table), the landing by the loc's tile literal.
     */
    to?: string | Record<string, string>;
    /** The script line that makes the check, `file:line`. */
    source: string;
    /**
     * Why: required for every kind but a gate, and for a gate whose requirements, side or move differ from
     * what the scan proposes (why the scan is wrong there).
     */
    why?: string;
    /**
     * For an entry with a why (every rejection, and a gate that overrides the scan): the digest of the scan
     * proposal it was written against (proposalDigest). The review fails when the proposal changes.
     */
    scan?: string;
    /** For a gate: what else to know about it (written to World.gates). */
    notes?: string;
    /** For a gate: a roll the scan can't read, its bounds from a data row (the locked doors'), as Gate.roll. */
    roll?: Roll;
    /**
     * For a gate: the stage constant (`^name`, or `^name+1` one past it) of each `quest:<id>>=<n>` in its
     * requirements that the scan does not name (one it does not propose).
     */
    stages?: Record<string, string>;
    /**
     * For a gate whose condition depends on the config (a loc param, a `loc_type` test): requirement sets
     * by config, in place of `requires` for that config's locs; `[]` when its locs pass free (not written).
     */
    byConfig?: Record<string, string[][]>;
    /**
     * For a gate whose check is on some placed locs only (a `switch_coord (loc_coord)` case): their tiles, as
     * coord literals; the trigger's other locs pass free (not written).
     */
    at?: string[];
    /**
     * For a gate on an op 1-5 whose move is behind dialogue: the options picked on the way, in order, by their text,
     * each a string the source's file writes (Gate.act); one the script asks only on some paths is answered when shown.
     */
    choices?: string[];
}

export interface GateReview {
    /** Candidates gates.ts has no entry for, as `<trigger> (<source>): <the scan's kind>`: an error. */
    unreviewed: string[];
    /** Entries for triggers the scan no longer finds: an error. */
    stale: string[];
    /**
     * Overrides (a rejection, or a gate with a why) whose scan digest is missing or no longer the scan's
     * proposal, with the digest to write once the trigger is read again: an error.
     */
    drifted: string[];
    /** Entries that are malformed, or differ from the scan's proposal with no `why`: an error. */
    invalid: string[];
}

/**
 * The side a move's gate applies from: the sides its gated options share, joined by `&`, when they all
 * share the same ones; or, when they name none and every free option is on one Side, the opposite one.
 */
function gatedSide(move: GateMove): string | undefined {
    const sides = new Set(move.options.filter(o => o.requires.length).map(o => o.sides.join('&')));
    const [only] = sides;
    if (sides.size === 1 && only) return only;
    // Gated with no side, free on one side only: the check is what stops a player on the other.
    const free = new Set(move.options.filter(o => !o.requires.length).map(o => o.sides.join('&')));
    const [open] = free;
    return sides.size === 1 && only === '' && free.size === 1 && open && open in OPPOSITE ? OPPOSITE[open] : undefined;
}

const OPPOSITE: Readonly<Record<string, Side>> = {
    loc: 'far',
    far: 'loc',
    west: 'east',
    east: 'west',
    north: 'south',
    south: 'north',
};

/** A text without its ` (file:line)` citations. */
const strip = (t: string): string => t.replace(/ \([^()]*\.rs2:\d+\)/g, '');

/**
 * A candidate's proposal as one line, without script lines (so a script edit that only shifts lines
 * doesn't touch it): its kind, each move's target, gated sets and side, its windows and its unread
 * conditions.
 */
export function proposalText(c: GateCandidate): string {
    return JSON.stringify([
        c.kind,
        c.moves.map(m => [m.to, gatedSets(m).map(set => set.map(strip)), gatedSide(m) ?? '']),
        c.windows.map(strip),
        c.unread.map(strip),
    ]);
}

/** proposalText hashed (32-bit FNV-1a) to 8 hex digits: what a curated override pins (CuratedGate.scan). */
export function proposalDigest(c: GateCandidate): string {
    let h = 0x811c9dc5;
    for (const ch of proposalText(c)) {
        h ^= ch.codePointAt(0)!;
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

/** A dialogue-option call: `~p_choice2(...)`, `~p_choice3_header(...)`, `@multi4(...)`, by its option count. */
const OPTION_CALL = /(?:~p_choice|@multi)([2-5])(?:_header)?\s*\(/g;

/** The top-level arguments of the call whose list opens just before `from` in `code`, as written. */
function argsAt(code: string, from: number): string[] {
    const args: string[] = [];
    let [depth, quoted, start] = [0, false, from];
    for (let i = from; i < code.length; i++) {
        const ch = code[i]!;
        if (quoted) {
            if (ch === '\\') i++;
            else if (ch === '"') quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === '(') depth++;
        else if (ch === ')') {
            if (depth === 0) return [...args, code.slice(start, i).trim()];
            depth--;
        } else if (ch === ',' && depth === 0) {
            args.push(code.slice(start, i).trim());
            start = i + 1;
        }
    }
    return args;
}

/**
 * The option texts the dialogue-option calls in `code` offer: each call's strings in its option places (text,
 * then what picking it returns or jumps to, chat.rs2 `[proc,p_choice2]`), the header of a `_header` form left out.
 */
export function optionTexts(code: string): Set<string> {
    const out = new Set<string>();
    for (const m of code.matchAll(OPTION_CALL)) {
        const args = argsAt(code, m.index + m[0].length);
        for (let i = 0; i < Number(m[1]); i++) {
            const a = args[2 * i];
            if (a && /^"(?:[^"\\]|\\.)*"$/.test(a)) out.add(a.slice(1, -1));
        }
    }
    return out;
}

/** A candidate's gated requirement sets on one move: the minimal sets of its options that need something. */
export const gatedSets = (move: GateMove | undefined): string[][] =>
    minimalSets((move?.options ?? []).filter(o => o.requires.length).map(o => o.requires));

/**
 * Checks the gates.ts entries against the scan: every candidate has an entry, every entry a candidate, and
 * each entry is well formed and agrees with the scan's proposal (or says why not).
 */
export function reviewGates(
    candidates: readonly GateCandidate[],
    curated: readonly CuratedGate[],
    /** The script files by path, to check each entry's source line is there; omitted: not checked. */
    files?: ReadonlyMap<string, string>,
): GateReview {
    const byTrigger = new Map(candidates.map(c => [c.trigger, c]));
    const options = new Map<string, Set<string>>();
    const optionsIn = (file: string): Set<string> => {
        let o = options.get(file);
        if (!o) options.set(file, (o = optionTexts(files?.get(file) ?? '')));
        return o;
    };
    const lines = new Map<string, string[]>();
    const lineAt = (file: string, n: number): string | undefined => {
        let ls = lines.get(file);
        if (!ls) lines.set(file, (ls = files?.get(file)?.split('\n') ?? []));
        return ls[n - 1];
    };
    const seen = new Set<string>();
    const invalid: string[] = [];
    const stale: string[] = [];
    const drifted: string[] = [];
    for (const e of curated) {
        const fail = (why: string) => invalid.push(`${e.trigger} (${e.source}): ${why}`);
        if (seen.has(e.trigger)) fail('listed twice');
        seen.add(e.trigger);
        const c = byTrigger.get(e.trigger);
        if (!c) {
            stale.push(`${e.trigger} (${e.source})`);
            continue;
        }
        const at = e.source.match(/^([^:]+\.rs2):(\d+)$/);
        if (!at) fail(`source ${e.source} is not file:line`);
        else if (files && !lineAt(at[1]!, Number(at[2]))?.trim()) fail(`source ${e.source} is not a line of code`);
        // An entry that overrides the scan (a rejection, or a gate with a why) pins the proposal it read: when
        // the proposal changes, the entry has drifted until someone reads the trigger again.
        const overrides = e.kind !== 'gate' || e.why !== undefined;
        const digest = proposalDigest(c);
        if (overrides && e.scan !== digest)
            drifted.push(
                `${e.trigger} (${e.source}): ${e.scan === undefined ? 'no scan digest' : `the scan's proposal changed from ${e.scan}`}; ` +
                    `read the trigger again and write scan: '${digest}' (${proposalText(c)})`,
            );
        if (!overrides && e.scan !== undefined) fail('scan pins an override: a gate that matches the scan has none');
        if (e.why !== undefined && !e.why.trim()) fail('why is empty');
        if (e.kind !== 'gate') {
            if (
                e.requires ||
                e.from ||
                e.oneWay ||
                e.to ||
                e.notes ||
                e.roll ||
                e.byConfig ||
                e.stages ||
                e.at ||
                e.choices
            )
                fail(`a ${e.kind} has no requires, from, oneWay, to, notes, byConfig, stages, at or choices`);
            if (!e.why?.trim()) fail(`a ${e.kind} needs its reason in why`);
            continue;
        }
        if (!e.requires?.length) {
            fail('a gate needs its requirement sets');
            continue;
        }
        for (const sets of [e.requires, ...Object.values(e.byConfig ?? {}).filter(s => s.length)]) {
            const canonical = minimalSets(sets);
            if (JSON.stringify(canonical) !== JSON.stringify(sets))
                fail(`write requires as ${JSON.stringify(canonical)}`);
        }
        if ((e.byConfig || e.at) && e.why === undefined) fail('requirements by config or by tile need a why');
        for (const t of e.at ?? []) if (!isCoordLiteral(t)) fail(`at ${t} is not a coord literal`);
        if (e.choices && !/^(?:op|ap)loc[1-5],/.test(e.trigger)) fail('choices follow an op 1-5 of the loc');
        if (e.choices && !e.choices.length) fail('choices is empty');
        // A choice is an option a dialogue-option call in the trigger's file offers.
        const file = c.source.replace(/:\d+$/, '');
        for (const choice of e.choices ?? [])
            if (files && !optionsIn(file).has(choice))
                fail(`choice ${JSON.stringify(choice)} is not an option a dialogue in ${file} offers`);
        const targets = e.to === undefined ? [CROSS] : typeof e.to === 'string' ? [e.to] : Object.values(e.to);
        for (const t of [...targets, ...(typeof e.to === 'object' ? Object.keys(e.to) : [])])
            if (t !== CROSS && !isCoordLiteral(t)) fail(`to ${t} is not a coord literal`);
        // One way: no move the scan finds lets a player off the `from` side through.
        if (e.oneWay && !e.from) fail('oneWay needs from');
        const from = e.oneWay ? e.from : undefined;
        for (const m of from ? c.moves.filter(x => targets.includes(x.to)) : [])
            for (const o of m.options.filter(x => !x.sides.includes(from!)))
                fail(
                    `oneWay, but the scan moves ${m.to} from off ${from}: ${JSON.stringify(o.requires)} on ${o.sides.join(' & ') || 'any side'}`,
                );
        if (overrides) continue;
        for (const to of targets) {
            const move = c.moves.find(m => m.to === to);
            const scanned = gatedSets(move);
            const side = move && gatedSide(move);
            if (c.kind !== 'gate' || JSON.stringify(scanned) !== JSON.stringify(e.requires) || side !== e.from)
                fail(
                    `the scan proposes ${c.kind}, ${to} ${JSON.stringify(scanned)}${side ? ` from ${side}` : ''}: ` +
                        'match it, or say in why what the scan misses',
                );
        }
    }
    return {
        unreviewed: candidates.filter(c => !seen.has(c.trigger)).map(c => `${c.trigger} (${c.source}): ${c.kind}`),
        stale,
        drifted,
        invalid,
    };
}

export interface GatePlacementInput {
    curated: readonly CuratedGate[];
    candidates: readonly GateCandidate[];
    triggers: readonly Trigger[];
    locConfigs: ReadonlyMap<string, Config>;
    /** Every placed loc, by config. */
    locs: readonly { config: string; tile: Tile; shape: number; rotation: number }[];
    quests: readonly Quest[];
    /** To check a curated stage name (CuratedGate.stages) holds the stage. */
    constants: ReadonlyMap<string, Constant>;
}

export interface GatePlacement {
    /** One per placed loc of each gate and quest window, by tile then trigger. */
    gates: Gate[];
    /**
     * Gates and quest windows with no placed loc, as `<trigger> (<source>)`, and byConfig configs the
     * trigger does not cover.
     */
    unplaced: string[];
    /** The stage constants the gates name: quest id -> constant name -> value. */
    stages: Map<string, Map<string, number>>;
    /** A `quest:<id>>=<n>` no stage constant names (the scan found none for it): an error. */
    unnamed: string[];
}

const TRIGGER = /^(op|ap)loc([1-5u]),(_?)([a-z0-9_]+)$/;

/**
 * The loc configs a loc trigger runs for that have its op (a use-item trigger, op `u`, needs none): a config
 * trigger's own config, or every config of a category trigger's category but those with their own trigger of the
 * same kind and op, which the engine runs instead (server/engine/src/engine/script/ScriptProvider.ts getByTrigger).
 * In locConfigs order.
 */
export function triggerConfigs(
    triggers: readonly Trigger[],
    locConfigs: ReadonlyMap<string, Config>,
): (t: Trigger) => string[] {
    const own = new Set(triggers.filter(t => t.on === 'loc' && !t.category).map(t => `${t.target} ${t.kind}${t.op}`));
    return t =>
        (t.category
            ? [...locConfigs]
                  .filter(([name, cfg]) => first(cfg, 'category') === t.target && !own.has(`${name} ${t.kind}${t.op}`))
                  .map(([name]) => name)
            : [t.target]
        ).filter(c => t.op === 'u' || first(locConfigs.get(c), `op${t.op}`) !== undefined);
}

/**
 * The placed locs of the gates and quest windows gates.ts confirms, each with what it needs. A category
 * trigger covers every config of the category but those with their own trigger of the same kind and op,
 * which the engine runs instead (server/engine/src/engine/script/ScriptProvider.ts getByTrigger).
 */
export function placeGates(input: GatePlacementInput): GatePlacement {
    const own = new Set(
        input.triggers.filter(t => t.on === 'loc' && !t.category).map(t => `${t.target} ${t.kind}${t.op}`),
    );
    const byConfig = new Map<string, GatePlacementInput['locs'][number][]>();
    for (const l of input.locs) push(byConfig, l.config, l);
    const candidates = new Map(input.candidates.map(c => [c.trigger, c]));
    const questIds = new Set(input.quests.map(q => q.id));
    const gates: Gate[] = [];
    const unplaced: string[] = [];
    const unnamed: string[] = [];
    const stages = new Map<string, Map<string, number>>();
    for (const e of input.curated) {
        if (e.kind !== 'gate' && e.kind !== 'quest-window') continue;
        const m = e.trigger.match(TRIGGER);
        if (!m) throw new Error(`gates.ts ${e.trigger}: not a loc op trigger`);
        const [, kind, op, category, target] = m as unknown as [string, string, string, string, string];
        const configs = category
            ? [...input.locConfigs]
                  .filter(([name, cfg]) => first(cfg, 'category') === target && !own.has(`${name} ${kind}${op}`))
                  .map(([name]) => name)
            : [target];
        const requires = e.kind === 'gate' ? (e.requires ?? []) : [];
        for (const config of Object.keys(e.byConfig ?? {}))
            if (!configs.includes(config))
                unplaced.push(`${e.trigger} (${e.source}): byConfig ${config} is not its loc`);
        for (const req of [...requires, ...Object.values(e.byConfig ?? {}).flat()].flat()) {
            const stage = req.match(/^quest:([a-z0-9_]+)>=(\d+)$/);
            if (!stage) continue;
            const name = e.stages?.[req] ?? candidates.get(e.trigger)?.stages[req];
            // `^name`, `^name+1`, or the number itself: each must hold the stage.
            const [base, plus] = (name ?? '').split('+');
            const value = base?.startsWith('^') ? constantInt(input.constants, base) : Number(base);
            const nameHolds = value !== undefined && value + (plus ? 1 : 0) === Number(stage[2]);
            if (!name || !questIds.has(stage[1]!) || !nameHolds) {
                unnamed.push(`${e.trigger} (${e.source}): ${req}${name ? ` (${name} does not hold it)` : ''}`);
                continue;
            }
            const byName = stages.get(stage[1]!) ?? new Map<string, number>();
            stages.set(stage[1]!, byName.set(name, Number(stage[2])));
        }
        // A gate's notes, or what a quest window is open for.
        const notes = e.kind === 'gate' ? e.notes : e.why;
        let placed = 0;
        for (const config of configs) {
            const configRequires = e.byConfig?.[config] ?? requires;
            // A config whose locs pass free is not a gate.
            if (e.kind === 'gate' && !configRequires.length) continue;
            const cfg = input.locConfigs.get(config);
            const [width, length] = [Number(first(cfg, 'width') ?? 1), Number(first(cfg, 'length') ?? 1)];
            for (const l of byConfig.get(config) ?? []) {
                if (e.at && !e.at.includes(tileCoord(l.tile))) continue;
                const landing = typeof e.to === 'object' ? e.to[tileCoord(l.tile)] : e.to;
                if (typeof e.to === 'object' && !landing) {
                    unplaced.push(`${e.trigger} (${e.source}): no landing in to for the loc at ${tileCoord(l.tile)}`);
                    continue;
                }
                placed++;
                gates.push({
                    trigger: e.trigger,
                    kind: e.kind,
                    loc: config,
                    tile: l.tile,
                    shape: l.shape,
                    angle: l.rotation,
                    ...(width !== 1 || length !== 1 ? { width, length } : {}),
                    requires: configRequires,
                    ...(e.from ? { from: e.from } : {}),
                    ...(e.oneWay ? { oneWay: true as const } : {}),
                    ...(landing ? { to: coordTile(landing) } : {}),
                    ...(e.choices
                        ? { act: { kind: 'loc-op' as const, loc: config, op: Number(op), choices: e.choices } }
                        : {}),
                    source: e.source,
                    ...(e.roll ? { roll: e.roll } : {}),
                    ...(notes ? { notes } : {}),
                });
            }
        }
        if (!placed) unplaced.push(`${e.trigger} (${e.source})`);
    }
    gates.sort(
        (a, b) =>
            a.tile.level - b.tile.level ||
            a.tile.x - b.tile.x ||
            a.tile.z - b.tile.z ||
            cmp(a.trigger, b.trigger) ||
            cmp(a.loc, b.loc) ||
            a.shape - b.shape ||
            a.angle - b.angle,
    );
    return { gates, unplaced, stages, unnamed };
}
