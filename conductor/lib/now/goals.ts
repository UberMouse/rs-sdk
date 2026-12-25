// What a plan's `until` waits for, as data: "Thieving 99", "3,000 Coins banked", "the quest Lost City done". Found by asking the
// predicate itself, on a view that answers what the run last read there with one value moved at a time. A plan need not
// declare its goal a second time, and nothing is taken from its name.
import type { MethodRate } from '../run-rate';
import type { PlanView, Predicate } from '../plan';

export interface Goal {
    /** level: a skill's base level. have: a count of an item, wherever the plan counts it. quest: a quest done. */
    kind: 'level' | 'have' | 'quest';
    /** The skill, the item or the quest's id. */
    name: string;
    /** The least that will do; 1 for a quest. */
    at: number;
    /** Where the item is counted (`inv`, `bank`, `held`, `worn`). */
    where?: string;
}

/** What plan-about.ts says of a plan. */
export interface PlanAbout {
    goals: Goal[];
    /** The fight spots of a Slayer plan. */
    spots: SlayerSpotAbout[];
    /** The names of the quests in `goals`, by id. */
    quests: Record<string, string>;
    /** The measured rate of the method the plan names. */
    methodRate?: MethodRate;
}
export interface SlayerSpotAbout {
    key: string;
    target: string;
    x: number;
    z: number;
    level: number;
    radius: number;
    /** The food the fight is left at, when nothing spares it. */
    food: number;
    /** That food is for the way out: no protection prayer lowers it. */
    reserve: boolean;
    /** The reserve is not kept by a bot that can teleport out, which only the plan can say. */
    toll?: true;
    /** Counted by what it heals (rules.ts, `swarmFood`). */
    swarm?: true;
    ladder: boolean;
    /**
     * A dangerous way (lib/way.ts) belongs to the spot: `past`, the whole spot lies behind it; `ahead`, it may still be to walk, and a hurt
     * bot keeps more food by an amount only the plan can say. Absent: none.
     */
    way?: 'past' | 'ahead';
}

const HAVE = ['inv', 'bank', 'held', 'worn'];
/** More than any plan asks for. */
const PLENTY = 1_000_000;

/** One read as lib/plan/view.ts `recordReads` words it: `level('Thieving')`. */
const keyOf = (member: string, args: readonly unknown[]): string =>
    `${member}(${args.map(a => (typeof a === 'string' ? `'${a}'` : a instanceof RegExp ? String(a) : JSON.stringify(a))).join(', ')})`;

interface Read {
    member: string;
    name: string;
    most: number;
}

/** A read that a plan can wait for: a level, a count, a quest. */
function goalRead(member: string, args: readonly unknown[]): Read | null {
    if (args.length !== 1 || typeof args[0] !== 'string') return null;
    if (member === 'level') return { member, name: args[0], most: 99 };
    if (HAVE.includes(member)) return { member, name: args[0], most: PLENTY };
    if (member === 'questDone') return { member, name: args[0], most: 1 };
    return null;
}

/** Counts of what a run did, not logged when the predicate stopped before them: once each, so a guard like "looked once" holds. */
const DID = ['runs', 'timesDone', 'count'];
/** With more counted items than this the zeros are not tried one by one. */
const MAX_TRIED = 6;

/** The skills of the state, for a predicate that reads the XP there: every one at 99. */
const MAXED = new Proxy([] as unknown[], {
    get: (list, member) =>
        member === 'find' || member === 'some' || member === 'every'
            ? () => {
                  throw new Error('not read: the state itself');
              }
            : (Reflect.get(list, member) as unknown),
});

/**
 * The goals of `until`, in the order it reads them; none when it does not hold with enough of everything it counts (it hangs on
 * something else too), or asks the view for what `reads` does not tell. `reads` is what the run logged of it (`planReads`).
 */
export function goalsOf(until: Predicate, reads: Readonly<Record<string, unknown>> = {}): Goal[] {
    const found = new Map<string, Read>();
    /** `until` with `set` in place of the most there can be of each. */
    const holds = (set: Readonly<Record<string, number>>): boolean | null => {
        const answer = (member: string, args: readonly unknown[]): unknown => {
            const key = keyOf(member, args);
            const goal = goalRead(member, args);
            if (goal) {
                if (!found.has(key)) found.set(key, goal);
                const value = set[key] ?? goal.most;
                return member === 'questDone' ? value > 0 : value;
            }
            if (key in reads) return reads[key] ?? undefined;
            if (DID.includes(member)) return 1;
            throw new Error(`not read: ${key}`);
        };
        const view = new Proxy({} as Record<string, unknown>, {
            get(_, member) {
                if (typeof member !== 'string') return undefined;
                if (member in reads) return reads[member];
                if (member === 'state') return { ...stateOf(reads), skills: MAXED };
                return (...args: unknown[]) => answer(member, args);
            },
        }) as unknown as PlanView;
        try {
            const held: unknown = until(view);
            return typeof held === 'boolean' ? held : null;
        } catch {
            return null;
        }
    };
    // What it wants none of (the last of the logs burnt, the coins banked): the fewest zeros it holds with.
    let base: Record<string, number> | null = holds({}) === true ? {} : null;
    const counted = () => [...found].filter(([, r]) => HAVE.includes(r.member)).map(([key]) => key);
    for (let n = 1; !base && n < 2 ** Math.min(MAX_TRIED, counted().length); n++) {
        const none = counted().filter((_, i) => (n >> i) & 1);
        const set = Object.fromEntries(none.map(key => [key, 0]));
        if (holds(set) === true) base = set;
    }
    if (!base) return [];
    const goals: Goal[] = [];
    // `found` grows as another value lets the predicate read on: a Map takes that in the loop.
    for (const [key, { member, name, most }] of found) {
        if (base[key] === 0 || holds({ ...base, [key]: 0 }) !== false) continue;
        let no = 0;
        let yes = most;
        while (yes - no > 1) {
            const mid = Math.floor((no + yes) / 2);
            if (holds({ ...base, [key]: mid }) === true) yes = mid;
            else no = mid;
        }
        goals.push({
            kind: member === 'level' ? 'level' : member === 'questDone' ? 'quest' : 'have',
            name: member === 'level' ? name.charAt(0).toUpperCase() + name.slice(1) : name,
            at: yes,
            ...(HAVE.includes(member) && { where: member }),
        });
    }
    return goals;
}

/** The scalars logged by their path (`state.player.worldX`), as the object they were read from. */
function stateOf(reads: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const state: Record<string, unknown> = {};
    for (const [path, value] of Object.entries(reads)) {
        if (!path.startsWith('state.')) continue;
        const names = path.split('.').slice(1);
        const last = names.pop()!;
        let at = state;
        for (const n of names) at = (at[n] ??= {}) as Record<string, unknown>;
        at[last] = value;
    }
    return state;
}
