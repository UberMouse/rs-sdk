// Checks a quest's generated facts (wiki/quest-facts) against what recorded runs saw: which steps the runs made, and
// where a run went a way the facts do not know. A client is not told a quest's stage, so a run is followed as the set
// of stages it can be at: what it did moves the set along the steps those acts can make, and what it saw (the quest
// tab's colour changing, the journal) cuts the set down. A step is confirmed when every way to what was seen goes
// through it. Pure: tools/quest-confirm.ts reads the recordings.
import { readStage, sameText } from '../../wiki/world/quest-facts/match';
import type { Act, QuestFacts, Step } from '../../wiki/world/quest-facts/types';
import type { QuestProgress } from './quests';

/** Item display name -> count. */
export type Pack = Record<string, number>;

/** What a recorded run did or saw, in order. Names are display names, as the client shows them. */
export type RunEvent =
    | { e: 'inv'; inv: Pack }
    | { e: 'worn'; worn: string[] }
    /** An act on something. `on` is null when the state no longer showed it. */
    | { e: 'act'; k: 'npc' | 'loc' | 'item' | 'ground' | 'use' | 'cast'; on: string | null; op?: number; item?: string }
    /** A dialogue option chosen ("Click here to continue" left out). */
    | { e: 'say'; text: string }
    /** The npc the player came to fight, whoever began it. */
    | { e: 'fights'; on: string }
    /** A quest's colour in the quest tab: at the start of the run (`first`), and when it changes. */
    | { e: 'colour'; quest: string; is: QuestProgress; first?: true }
    | { e: 'journal'; quest: string; text: string };

export interface RecordedRun {
    id: string;
    events: RunEvent[];
}

/** What a check may overlook, each level that and all before it. */
export const LENIENCE = ['strict', 'needs', 'items', 'answers'] as const;
export type Lenience = (typeof LENIENCE)[number];

export interface Contradiction {
    saw: string;
    /** The stages the run could be at before it. */
    at: number[];
    /** The run's last acts and answers before it. */
    after: string[];
    /** The least to overlook for the facts to explain the whole run; absent: nothing explains it. */
    overlook?: Lenience;
}

export interface Verdict {
    /** Steps every way through the run makes. */
    confirmed: string[];
    /** The first thing seen that no stage the run could be at explains. */
    contradiction?: Contradiction;
}

interface Episode {
    act: Extract<RunEvent, { e: 'act' }>;
    say: string[];
    inv: Pack;
    worn: readonly string[];
}

/** How many acts back an attack on an npc still counts as its kill. */
const KILL_ACTS = 40;
const PACK_SLOTS = 28;

const lower = (s: string) => s.toLowerCase();
const isPassive = (a: Act) => a.k === 'kill' || a.k === 'zone' || a.k === 'event' || a.k === 'button';

/** Whether the step's answers were given, in order, among `said`. */
function answered({ say, or }: Step, said: readonly string[]): boolean {
    let i = 0;
    for (const s of said) if (i < say.length && [say[i]!, ...(or?.[i] ?? [])].some(w => sameText(w, s))) i++;
    return i === say.length;
}

/** How much of a step a recording can show: of ways an act fits alike, the one that says most is meant. */
const says = (s: Step) =>
    s.say.length + [s.does.gives, s.does.takes, s.needs.held].reduce((n, b) => n + Object.keys(b ?? {}).length, 0);

class Follower {
    /** Each stage the run can be at, with the steps every way there makes. */
    belief = new Map<number, Set<string>>();
    private readonly steps: [string, Step][];

    constructor(
        private readonly facts: QuestFacts,
        private readonly lenience: Lenience,
    ) {
        this.steps = Object.entries(facts.steps);
    }

    private name(config: string): string {
        return lower(this.facts.names[config] ?? config);
    }

    private overlooks(what: Lenience): boolean {
        return LENIENCE.indexOf(this.lenience) >= LENIENCE.indexOf(what);
    }

    private count(bag: Pack, config: string): number {
        const name = this.name(config);
        return Object.entries(bag).reduce((n, [o, k]) => n + (lower(o) === name ? k : 0), 0);
    }

    /** Whether `act` is what the episode did; one no recording shows (a zone, a timer, a button) always may be. */
    private isAct(act: Act, did: Episode['act'], attacked: ReadonlySet<string>): boolean {
        if (act.k === 'zone' || act.k === 'event' || act.k === 'button') return true;
        if (act.k === 'kill') return act.npc.startsWith('_') || attacked.has(this.name(act.npc));
        if (did.k !== act.k) return false;
        const is = (config: string, shown: string | null | undefined) =>
            config.startsWith('_') || shown === null || shown === undefined || lower(shown) === this.name(config);
        if (act.k === 'use' || act.k === 'cast') {
            const [on] = Object.values(act.on) as [string];
            if (act.k === 'cast') return is(on, did.on);
            const isItem = (shown: string | null | undefined) => !act.items || act.items.some(x => is(x, shown));
            if (is(on, did.on) && isItem(did.item)) return true;
            // Either of two held items can be used on the other.
            return 'obj' in act.on && is(on, did.item) && isItem(did.on);
        }
        const target = act.k === 'npc' ? act.npc : act.k === 'loc' ? act.loc : act.obj;
        return is(target, did.on) && (did.op === undefined || did.op === act.op);
    }

    private fits(s: Step, ep: Episode, inv: Pack | null, attacked: ReadonlySet<string>): boolean {
        if (!this.isAct(s.act, ep.act, attacked)) return false;
        // What a kill or a zone's script asks is not tied to the act the recording shows.
        if (isPassive(s.act)) return true;
        if (!this.overlooks('answers') && !answered(s, ep.say)) return false;
        if (!this.overlooks('needs')) {
            for (const [o, n] of Object.entries(s.needs.held ?? {})) if (this.count(ep.inv, o) < n) return false;
            for (const o of s.needs.worn ?? []) if (!ep.worn.some(w => lower(w) === this.name(o))) return false;
            for (const o of s.needs.lacks?.held ?? [])
                if (!o.startsWith('_') && this.count(ep.inv, o) > 0) return false;
        }
        if (this.overlooks('items') || !inv) return true;
        const net = new Map<string, number>();
        for (const [bag, sign] of [
            [s.does.gives, 1],
            [s.does.takes, -1],
        ] as const)
            for (const [o, n] of Object.entries(bag ?? {})) net.set(o, (net.get(o) ?? 0) + sign * n);
        return [...net].every(([o, n]) => {
            const moved = this.count(inv, o) - this.count(ep.inv, o);
            // A full pack drops what is given.
            return n < 0 ? moved <= n : moved >= n || Object.keys(inv).length >= PACK_SLOTS;
        });
    }

    /**
     * Adds the stages the episode can have led to; those it was at stay, since it may have done nothing. `inv`: the
     * pack when it was over, null when the run ended first.
     */
    act(ep: Episode, inv: Pack | null, attacked: ReadonlySet<string>): void {
        const fitting = this.steps.filter(([, s]) => this.fits(s, ep, inv, attacked));
        // One act can run into the next step by itself (a kill, a zone), so a few rounds; more when the script loops.
        const rounds = fitting.some(([, s]) => s.repeats) ? PACK_SLOTS : 4;
        for (let round = 0, grew = fitting.length > 0; grew && round < rounds; round++) {
            grew = false;
            const known = [...this.belief];
            for (const [at, made] of known)
                for (const to of new Set(fitting.map(([, s]) => s.to))) {
                    const ways = fitting.filter(([id, s]) => s.to === to && s.from.includes(at) && !made.has(id));
                    if (!ways.length) continue;
                    const most = Math.max(...ways.map(([, s]) => says(s)));
                    const way = new Set([...made, ...ways.filter(([, s]) => says(s) === most).map(([id]) => id)]);
                    const seen = this.belief.get(to);
                    const next = seen ? new Set([...seen].filter(x => way.has(x))) : way;
                    if (seen && next.size === seen.size) continue;
                    this.belief.set(to, next);
                    grew = true;
                }
        }
    }

    /** Keeps the stages `may` allows; false when that is none, and then the belief is left as it was. */
    see(may: (stage: number) => boolean): boolean {
        const left = [...this.belief].filter(([s]) => may(s));
        if (left.length) this.belief = new Map(left);
        return left.length > 0;
    }

    confirmed(): string[] {
        const [first, ...rest] = [...this.belief.values()];
        return first ? [...first].filter(id => rest.every(r => r.has(id))).sort() : [];
    }
}

/** The stages a sight of the quest allows. */
function allowed(facts: QuestFacts, e: Extract<RunEvent, { quest: string }>): (stage: number) => boolean {
    if (e.e === 'journal') {
        const { stages } = readStage(facts.journal ?? { pages: [] }, e.text);
        return s => stages.includes(s);
    }
    if (e.is === 'none') return s => s === 0;
    if (e.is === 'done') return s => s >= facts.complete;
    // The tab colours by the whole var: other bits turn it yellow while the stage's own are still 0.
    return s => (s > 0 || facts.bits !== undefined) && s < facts.complete;
}

const sight = (e: Extract<RunEvent, { quest: string }>): string =>
    e.e === 'colour' ? `quest tab: ${e.is}` : `journal: ${e.text}`;

function follow(facts: QuestFacts, run: RecordedRun, lenience: Lenience): Verdict | null {
    const f = new Follower(facts, lenience);
    let inv: Pack = {};
    let worn: readonly string[] = [];
    let ep: Episode | null = null;
    const attacks: string[] = [];
    const trail: string[] = [];
    // The tab can turn a tick before the items move, so an episode is judged by the pack at its end.
    const packAtEnd = (from: number): Pack | null => {
        let pack = inv;
        for (const e of run.events.slice(from)) {
            if (e.e === 'act') return pack;
            if (e.e === 'inv') pack = e.inv;
        }
        return null;
    };
    const settle = (from: number) => {
        if (ep && f.belief.size) f.act(ep, packAtEnd(from), new Set(attacks));
    };
    for (const [i, e] of run.events.entries()) {
        if (e.e === 'inv') inv = e.inv;
        else if (e.e === 'worn') worn = e.worn;
        else if (e.e === 'say') {
            ep?.say.push(e.text);
            trail.push(`"${e.text}"`);
        } else if (e.e === 'fights') {
            attacks.push(lower(e.on));
            trail.push(`fights ${e.on}`);
        } else if (e.e === 'act') {
            settle(i);
            ep = { act: e, say: [], inv, worn };
            attacks.push(e.k === 'npc' && e.on ? lower(e.on) : '');
            if (attacks.length > KILL_ACTS) attacks.shift();
            trail.push(`${e.k}${e.op ?? ''} ${e.item ? `${e.item} on ` : ''}${e.on}`);
        } else if (e.quest === facts.id) {
            const may = allowed(facts, e);
            const at = [...f.belief.keys()].sort((a, b) => a - b);
            if (!at.length) {
                const stages = Object.values(facts.stages).filter(may);
                if (!stages.length) return { confirmed: [], contradiction: { saw: sight(e), at, after: [] } };
                f.belief = new Map(stages.map(s => [s, new Set<string>()]));
                continue;
            }
            settle(i);
            if (!f.see(may)) return { confirmed: [], contradiction: { saw: sight(e), at, after: trail.slice(-12) } };
        }
    }
    if (!f.belief.size) return null;
    settle(run.events.length);
    return { confirmed: f.confirmed() };
}

/** What one run says of a quest's facts; null when it never saw where the quest stands. */
export function judgeRun(facts: QuestFacts, run: RecordedRun): Verdict | null {
    const strict = follow(facts, run, 'strict');
    if (!strict?.contradiction) return strict;
    const overlook = LENIENCE.slice(1).find(l => !follow(facts, run, l)?.contradiction);
    return { confirmed: [], contradiction: { ...strict.contradiction, ...(overlook ? { overlook } : {}) } };
}
