// The corpus a plan's two versions are compared over (lib/plan-equiv.ts): recorded states under varied context, synthetic ones
// from the literals of both sources, and for each condition cases of its own literals with their neighbours.
import type { BotWorldState, GameMessage, InventoryItem } from '../../sdk/types';
import type { PlanView } from './plan';
import { chance, pick, type PlanLiterals, planPoints, type Point, regexSample, type Rng } from './plan-literals';
import { QUESTS } from './quests';
import { slayerKey, type SlayerTask } from './slayer';
import type { TaskStatus } from './task';
import { INVENTORY_SLOTS } from './util';

/** A corpus state and where it came from, for a difference's example. */
export interface CorpusState {
    state: BotWorldState;
    label: string;
}
export const hash = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
};

type Last = PlanView['last'];

export interface Case {
    state: BotWorldState;
    last: Last;
    runs: (phase: string) => number;
    /** Those of `runs` that ended done. */
    timesDone: (phase: string) => number;
    bank: ReadonlyMap<string, number> | null;
    journal: Map<string, { text: string; age: number }>;
    slayer: SlayerTask | null | undefined;
    label: string;
}

export const STATUSES: TaskStatus[] = ['done', 'failed', 'stuck'];
const COLOUR = { none: 0xff0000, started: 0xffff00, done: 0x00ff00 } as const;
const QUEST_MODES = ['none', 'started', 'done', 'mixed', 'absent', 'keep'] as const;
/** A predicate's own cases: mostly mid-quest, where a quest plan's phases are. */
const TARGET_QUEST_MODES = ['started', 'started', 'started', 'done', 'none', 'mixed'] as const;

/** What a case's changes draw from: the literals of the whole plan, or of one predicate (`targeted`). */
export interface Pools {
    targeted: boolean;
    names: string[];
    texts: string[];
    quests: string[];
    /** Whole numbers 0-99: levels and small counts. */
    smallNumbers: number[];
    /** Whole positive numbers of any size: counts (`v.inv('Coins') >= 12400`). */
    counts: number[];
    points: Point[];
}

export function poolOf(lits: PlanLiterals[], rng: Rng, targeted: boolean): Pools {
    const strings = new Set<string>();
    const samples = new Set<string>();
    const numbers: number[] = [];
    const points = new Map<string, Point>();
    for (const lit of lits) {
        for (const s of lit.strings) strings.add(s);
        for (const re of lit.regexes)
            for (let k = 0; k < 2; k++) {
                const s = regexSample(re, rng);
                if (s) samples.add(s);
            }
        numbers.push(...lit.numbers);
        for (const pt of planPoints(lit.numbers)) points.set(`${pt.x},${pt.z},${pt.r},${pt.level}`, pt);
    }
    const all = [...strings, ...samples];
    const whole = [...new Set(numbers.filter(n => Number.isInteger(n) && n >= 0))];
    return {
        targeted,
        names: all.filter(s => s.length <= 40),
        texts: all,
        quests: [...strings].filter(s => QUESTS[s] !== undefined),
        smallNumbers: whole.filter(n => n <= 99),
        counts: whole.filter(n => n > 0),
        points: [...points.values()],
    };
}

export const item = (slot: number, name: string, count: number): InventoryItem => ({
    slot,
    id: 10_000 + (hash(name) % 10_000),
    name,
    count,
    // a bow with no Wield option is an unstrung one, which `held` skips (lib/items.ts): a synthetic bow is a strung one
    optionsWithIndex: [{ text: 'Wield', opIndex: 2 }],
});

export const countFor = (rng: Rng, p: Pools) =>
    chance(rng, 0.5) || !p.counts.length ? 1 : Math.max(1, pick(rng, p.counts) + pick(rng, [-1, 0, 1]));

/** Names for a list: from a targeted pool each with even odds (so its `has(a) && !has(b)` mixes come up), else up to `max` random ones. */
export const someNames = (rng: Rng, p: Pools, max: number) =>
    p.targeted
        ? p.names.filter(() => chance(rng, 0.5))
        : Array.from({ length: Math.floor(rng() * max) }, () => pick(rng, p.names));

/** A copy of `s` with literal-driven changes; fields left alone are shared with `s` (predicates only read). */
function mutate(s: BotWorldState, rng: Rng, p: Pools, dialogOpen: boolean): { state: BotWorldState; notes: string[] } {
    const out: BotWorldState = { ...s };
    const notes: string[] = [];
    if (out.player && p.points.length && chance(rng, p.targeted ? 0.85 : 0.6)) {
        const pt = pick(rng, p.points);
        const off = () => pick(rng, [-pt.r - 1, -pt.r, -1, 0, 0, 1, pt.r, pt.r + 1]);
        const level = chance(rng, 0.5) ? (pt.level ?? 0) : pick(rng, [0, 1, 2, 3]);
        out.player = { ...out.player, worldX: pt.x + off(), worldZ: pt.z + off(), level };
        notes.push(`at ${out.player.worldX},${out.player.worldZ},${level}`);
    }
    if (out.player && chance(rng, 0.3)) {
        const maxHp = out.player.maxHp || 10;
        out.player = {
            ...out.player,
            hp: Math.floor(rng() * (maxHp + 1)),
            combat: { ...out.player.combat, inCombat: chance(rng, 0.5) },
        };
    }
    if (p.names.length && chance(rng, p.targeted ? 0.9 : 0.6)) {
        const keep = chance(rng, 0.5) ? out.inventory.slice(0, Math.floor(rng() * out.inventory.length)) : [];
        const inv = [...keep];
        for (const name of someNames(rng, p, 8))
            if (inv.length < INVENTORY_SLOTS) inv.push(item(inv.length, name, countFor(rng, p)));
        if (chance(rng, 0.15)) while (inv.length < INVENTORY_SLOTS) inv.push(item(inv.length, pick(rng, p.names), 1));
        out.inventory = inv;
        notes.push(`pack ${inv.map(i => i.name).join('/')}`);
    }
    if (p.names.length && chance(rng, 0.3)) {
        out.equipment = someNames(rng, p, 4).map((name, k) => item(k, name, 1));
        notes.push(`worn ${out.equipment.map(i => i.name).join('/')}`);
    }
    if (p.names.length && chance(rng, 0.4)) {
        const near = <T extends { name: string; distance: number }>(xs: T[], make: () => T): T[] => {
            const base = xs[0] ?? make();
            return [...xs, ...someNames(rng, p, 4).map(name => ({ ...base, name, distance: Math.floor(rng() * 16) }))];
        };
        const at = { x: out.player?.worldX ?? 0, z: out.player?.worldZ ?? 0 };
        out.nearbyNpcs = near(
            out.nearbyNpcs,
            () => ({ kind: 'npc', id: 1, index: 1, name: '', combatLevel: 2, ...at, distance: 0 }) as never,
        );
        out.nearbyLocs = near(
            out.nearbyLocs,
            () => ({ id: 1, name: '', ...at, level: 0, distance: 0, optionsWithIndex: [], options: [] }) as never,
        );
        out.groundItems = near(out.groundItems, () => ({ id: 1, name: '', count: 1, ...at, distance: 0 }) as never);
        notes.push(
            `near ${out.nearbyNpcs
                .slice(s.nearbyNpcs.length)
                .map(n => n.name)
                .join('/')}`,
        );
    }
    if (p.smallNumbers.length && chance(rng, 0.3)) {
        out.skills = out.skills.map(k =>
            chance(rng, 0.3) ? { ...k, baseLevel: Math.max(1, pick(rng, p.smallNumbers) + pick(rng, [-1, 0])) } : k,
        );
        notes.push('skills');
    }
    if (p.texts.length) {
        out.dialog = dialogOpen
            ? {
                  ...out.dialog,
                  isOpen: true,
                  text: pick(rng, p.texts),
                  options: [{ index: 1, text: pick(rng, p.texts) } as never],
              }
            : { ...out.dialog, isOpen: false, text: undefined, options: [] };
        const said = (text: string): string[] => {
            // Split across two lines half the time: a per-line match and a joined-page match then differ.
            const words = text.split(' ');
            const cut = Math.max(1, Math.floor(words.length / 2));
            return chance(rng, 0.5) ? [words.join(' ')] : [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
        };
        const pages = p.targeted
            ? p.texts.filter(() => chance(rng, 0.4)).map(said)
            : chance(rng, 0.5)
              ? [said(pick(rng, p.texts))]
              : [];
        if (pages.length) {
            out.recentDialogs = [
                ...out.recentDialogs,
                ...pages.map(text => ({ text, tick: out.tick - Math.floor(rng() * 30), interfaceId: 0 })),
            ];
            notes.push(`said ${pages.map(l => `"${l.join(' | ')}"`).join(', ')}`);
        }
        if (chance(rng, 0.4)) {
            const m: GameMessage = {
                type: pick(rng, [0, 0, 2]),
                text: pick(rng, p.texts),
                sender: '',
                tick: out.tick - Math.floor(rng() * 30),
                fromSelf: false,
            };
            out.gameMessages = [...out.gameMessages, m];
            notes.push(`message "${m.text}"`);
        }
    } else out.dialog = { ...out.dialog, isOpen: dialogOpen };
    if (dialogOpen) notes.push(`dialog "${out.dialog.text ?? ''}"`);
    return { state: out, notes };
}

export function withQuests(
    s: BotWorldState,
    mode: (typeof QUEST_MODES)[number],
    ids: string[],
    rng: Rng,
): BotWorldState {
    if (mode === 'keep' || !ids.length) return s;
    if (mode === 'absent') return { ...s, questTab: undefined };
    const names = new Set(ids.map(id => QUESTS[id]!.name));
    const tab = (s.questTab ?? []).filter(e => !names.has(e.name));
    for (const id of ids) {
        const m = mode === 'mixed' ? pick(rng, ['none', 'started', 'done'] as const) : mode;
        tab.push({ name: QUESTS[id]!.name, colour: COLOUR[m] });
    }
    return { ...s, questTab: tab };
}

/** Candidates drawn from each predicate's own literals, and how many of them a predicate may keep. */
export const CANDIDATES_PER_PREDICATE = 24;
export const KEPT_PER_PREDICATE = 4;
/** One-step neighbours kept beside each kept candidate: a boundary (`<` for `<=`, a level check) shows there. */
export const NEIGHBOURS = 3;

const NEIGHBOUR_KINDS = ['x', 'z', 'level', 'drop', 'last', 'dialog', 'quest', 'runs'] as const;

/** `c` changed in one respect, for a predicate's boundary. */
function neighbour(c: Case, rng: Rng, quests: string[]): Case {
    const s = c.state;
    const p = s.player;
    const kind = pick(rng, NEIGHBOUR_KINDS);
    const out = { ...c, label: `${c.label}; then ${kind}` };
    const step = pick(rng, [-1, 1]);
    if (kind === 'x' && p) out.state = { ...s, player: { ...p, worldX: p.worldX + step } };
    else if (kind === 'z' && p) out.state = { ...s, player: { ...p, worldZ: p.worldZ + step } };
    else if (kind === 'level' && p)
        out.state = { ...s, player: { ...p, level: (p.level + 1 + Math.floor(rng() * 3)) % 4 } };
    else if (kind === 'drop' && s.inventory.length) {
        const at = Math.floor(rng() * s.inventory.length);
        out.state = { ...s, inventory: s.inventory.filter((_, i) => i !== at) };
    } else if (kind === 'last' && c.last)
        out.last = {
            ...c.last,
            status: pick(
                rng,
                STATUSES.filter(x => x !== c.last!.status),
            ),
        };
    else if (kind === 'dialog') out.state = { ...s, dialog: { ...s.dialog, isOpen: !s.dialog.isOpen } };
    else if (kind === 'quest') out.state = withQuests(s, pick(rng, ['none', 'started', 'done'] as const), quests, rng);
    else if (kind === 'runs') {
        out.runs = (phase: string) => (c.runs(phase) + 1) % 3;
        out.timesDone = (phase: string) => Math.min(c.timesDone(phase) + 1, out.runs(phase));
    }
    return out;
}

/**
 * Hands `check` the cases: one per `last` value (null, then every phase x done/failed/stuck), `randomCases` more drawn
 * from the whole plan's literals, then per predicate CANDIDATES_PER_PREDICATE drawn from its own literals, of which it
 * keeps the first KEPT_PER_PREDICATE that `check` says gave an outcome no case gave before, each with NEIGHBOURS
 * one-step neighbours. Run counts, the quest tab and the dialog cycle over cases. Returns the number checked.
 */
export function generateCases(
    phases: string[],
    states: CorpusState[],
    p: Pools,
    targets: Pools[],
    rng: Rng,
    randomCases: number,
    check: (c: Case) => boolean,
): number {
    const lasts: Last[] = [null];
    for (const phase of phases) for (const status of STATUSES) lasts.push({ phase, status, reason: '' });
    const reasons = p.texts.length ? p.texts : [''];
    let checked = 0;
    const make = (i: number, last: Last, pool: Pools, synthetic: boolean): Case => {
        const base = pick(rng, states);
        if (last) {
            last = { ...last, reason: pick(rng, pool.texts.length && chance(rng, 0.5) ? pool.texts : reasons) };
            if (chance(rng, 0.3)) last.code = pick(rng, pool.names.length ? pool.names : ['x']);
            if (chance(rng, 0.1)) last.endedBy = pick(rng, pool.names.length ? pool.names : ['x']);
        }
        const runsMode = i % 4;
        const runSeed = Math.floor(rng() * 2 ** 31);
        const runs = (phase: string) => (runsMode < 3 ? runsMode : hash(`${runSeed}:${phase}`) % 3);
        // where the runs are mixed some of them failed
        const timesDone = (phase: string) =>
            runsMode < 3 ? runsMode : hash(`${runSeed}:done:${phase}`) % (runs(phase) + 1);
        const m = synthetic ? mutate(base.state, rng, pool, i % 2 === 1) : { state: base.state, notes: [] };
        const questMode = pool.targeted ? pick(rng, TARGET_QUEST_MODES) : QUEST_MODES[i % QUEST_MODES.length]!;
        const state = withQuests(m.state, questMode, p.quests, rng);
        const bank =
            chance(rng, 0.5) || !pool.names.length
                ? null
                : new Map(someNames(rng, pool, 6).map(n => [n, countFor(rng, pool)] as const));
        const journal = new Map<string, { text: string; age: number }>();
        for (const id of p.quests)
            if (chance(rng, 0.5)) journal.set(id, { text: pick(rng, reasons), age: Math.floor(rng() * 4) });
        const slayerName = pool.names.length ? pick(rng, pool.names) : 'x';
        const slayer = pick(rng, [
            undefined,
            null,
            { name: slayerName, key: slayerKey(slayerName), count: 10, left: Math.floor(rng() * 10) },
        ]);
        const label = [
            synthetic ? `synthetic on ${base.label}` : base.label,
            `last ${last ? `${last.phase} ${last.status}${last.code ? ` code ${last.code}` : ''}` : 'null'}`,
            `runs ${runsMode < 3 ? runsMode : 'mixed'}`,
            `quests ${questMode}`,
            ...m.notes,
        ].join('; ');
        return { state, last, runs, timesDone, bank, journal, slayer, label };
    };
    const run = (c: Case) => {
        checked++;
        return check(c);
    };
    lasts.forEach((last, i) => run(make(i, last, p, chance(rng, 0.6))));
    for (let i = 0; i < randomCases; i++) run(make(i, pick(rng, lasts), p, chance(rng, 0.6)));
    for (const t of targets) {
        const own = lasts.filter(l => l && t.names.includes(l.phase));
        let kept = 0;
        for (let i = 0; i < CANDIDATES_PER_PREDICATE && kept < KEPT_PER_PREDICATE; i++) {
            const c = make(i, own.length && chance(rng, 0.6) ? pick(rng, own) : pick(rng, lasts), t, true);
            if (!run(c)) continue;
            kept++;
            for (let k = 0; k < NEIGHBOURS; k++) run(neighbour(c, rng, p.quests));
        }
    }
    return checked;
}
