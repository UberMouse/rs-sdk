// The one owner of the question "enough Hitpoints and food to go on, and if not, what is the cheapest way to get them":
// a pure function over what is known, asked before a phase, in a fight and by a bot that has begun to rest. It never acts.
// Trips are bounded by a spell (lib/vitals-book.ts keeps it on disk), and what is not known counts as danger, never as 0.
import { EAT_ATTEMPT_TICKS, eatsSlowly } from '../actions/eat';
import { foodOf, gameFoods, leastBite, nextBite } from './food';
import { tiers } from './intents';
import { lowHpFraction } from './threat';

/** Ticks from one bite to the next the server takes (actions/eat.ts), and the same after the slow foods. */
const BITE_TICKS = 3;
const SLOW_BITE_TICKS = 4;
/** Ticks a send may take to be run, through a lagging client. */
const LAG_TICKS = 2;
/** One Hitpoint comes back by itself in this many ticks. */
export const REGEN_TICKS = 100;
/** poison.rs2 `set_poison_timer`. */
const POISON_TICKS = 30;
/** Opening the bank, one withdrawal and closing it again: a round of a pack too small for all the food. */
const BANK_ROUND_TICKS = 4;
/** What recovery means: well over the line it began under, so that the next hit does not begin a new trip. */
export const TARGET_FRACTION = 0.85;
/** What of a rolled bite's average is planned with: ten kebabs healed 76 at the worst, 109 on average (lib/food.ts). */
const ROLLED_SHARE = 0.7;
/** The most ticks one spell may put into trips. A trip that costs more is worse than the wait it replaces. */
export const SPELL_CAP_TICKS = 600;

export interface Food {
    name: string;
    /** Hitpoints a bite heals on average, and the least it does. */
    heals: number;
    sure: number;
    /** Bites a pack slot of it holds. */
    bites: number;
    slow: boolean;
}
export interface Stock {
    food: Food;
    count: number;
}
/** The food among `counts` (display names) that is worth a trip: what quests ask for by name and scraps are left out. */
export function stockOf(counts: ReadonlyMap<string, number>): Stock[] {
    const names = new Map([...counts].map(([name, count]) => [name.toLowerCase(), count]));
    return tiers(foodOf()).flatMap(name => {
        const f = gameFoods().get(name.toLowerCase());
        const count = names.get(name.toLowerCase()) ?? 0;
        if (!f || count <= 0) return [];
        const bites = f.sure > 0 ? Math.max(1, Math.round(f.fills / f.sure)) : 1;
        return [{ food: { name: f.name, heals: f.heals, sure: f.sure, bites, slow: eatsSlowly(f.name) }, count }];
    });
}

export interface Body {
    hp: number;
    maxHp: number;
    pack: readonly Stock[];
    freeSlots: number;
    /** Ticks until the server takes the next bite. */
    eatDelay: number;
    /** A bite was sent and is neither confirmed nor lost (`biteFate`), whoever sent it. */
    bitePending: boolean;
    /** The most the next poison hit takes; 0 when not poisoned. */
    poisonHit: number;
    fire: 'none' | 'npc' | 'player';
    attackers: number;
    /** The most that hits already launched can still take: they land whatever the bot does. */
    inAir: number;
    /** Something holds the bot where it stands (a freeze or a bind). */
    held: boolean;
    /** Nothing can reach the bot where it stands. */
    restSafe: boolean;
}
export interface Foe {
    name: string;
    /** The most one hit takes, with the protection that is on; null when nobody has read it. */
    maxHit: number | null;
    every: number;
    count: number;
}
export type Ahead =
    | { kind: 'safe' }
    | {
          kind: 'danger';
          foes: readonly Foe[];
          /** Ticks from the worst place to where nothing hits any more. */
          wayOut: number;
          /** The plan's own least Hitpoints to begin with, and to hold as food. */
          leastHp?: number;
          leastHeld?: number;
      };
export interface Bank {
    id: string;
    /** Ticks the trip adds; 0 for a bot that stands at it. */
    extraTicks: number;
    way: 'none' | 'safe' | 'unknown' | 'foes';
    /** Its food; null when it has not been seen. */
    food: readonly Stock[] | null;
}
/** Food by display name that is not for eating (Death Plateau's Trout), wherever it lies. */
export type Reserve = ReadonlyMap<string, number>;

export interface Spell {
    open: boolean;
    /** Hitpoints and food as the spell closed: only a loss from there opens the next. */
    closedAt: { hp: number; held: number } | null;
    tried: readonly string[];
    spentTicks: number;
}
export const NO_SPELL: Spell = { open: false, closedAt: null, tried: [], spentTicks: 0 };

export interface Need {
    /** The trigger: under it something is done. */
    now: number;
    /** Where eating stops. */
    target: number;
    /** Hitpoints to hold as food. */
    held: number;
    /** What must be left to live to the next bite and get out; over the full bar the fight is refused. */
    survive: number;
    /** Foes whose hits nobody has read: only the line and the plan's own numbers speak for them. */
    unknown: readonly string[];
}
export type Choice =
    | { do: 'go' }
    /** Nothing this tick: a bite is on its way, or the bot is held with nothing to eat. */
    | { do: 'hold'; why: string }
    | { do: 'eat'; bites: readonly string[] }
    | { do: 'fetch'; bank: string; take: readonly { name: string; count: number }[]; keepHeld: number }
    /** Open the bank to see what it has. */
    | { do: 'look'; bank: string }
    | { do: 'rest'; until: number }
    /** Out of here, with a bite on the run where one fits. */
    | { do: 'leave'; why: string; bite?: string }
    | { do: 'stop'; code: 'no-food' | 'too-dangerous'; why: string }
    /** Vitals has no better answer than the guards that are there without it. */
    | { do: 'today'; why: string };
export type Trip = Extract<Choice, { do: 'fetch' | 'look' }>;
/** A trip's entry in the spell's list. A look has its own: the food it finds is still to be fetched. */
export const tripKey = (kind: Trip['do'], bank: string): string => `${kind}:${bank}`;
export interface Verdict {
    choice: Choice;
    need: Need;
    price: number;
    rejected: readonly { source: string; price: number | null; why: string }[];
}

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);
/** Hitpoints a stock is sure to hold: a kebab, whose bite is rolled, counts for none. */
export const stockHp = (stock: readonly Stock[]): number => sum(stock.map(s => s.count * s.food.bites * s.food.sure));
/** Every bite of a stock by itself. */
const bitesOf = (stock: readonly Stock[]): Food[] =>
    stock.flatMap(s => Array.from({ length: s.count * s.food.bites }, () => s.food));
const plannedHeal = (f: Food) => f.sure || f.heals * ROLLED_SHARE;
const biteTicks = (f: Food) => (f.slow ? SLOW_BITE_TICKS : BITE_TICKS);
/** The most `foes` can take in `t` ticks, each hitting at once and then in its rhythm. */
const worstOf = (foes: readonly Foe[], t: number) =>
    sum(foes.map(f => (f.maxHit ?? 0) * f.count * (Math.floor(t / f.every) + 1)));

/** Takes the reserve off, from the bank first; all of it from the pack when the bank has not been seen. */
export function lessReserve(
    pack: readonly Stock[],
    bank: readonly Stock[] | null,
    reserve: Reserve,
): { pack: Stock[]; bank: Stock[] | null } {
    const left = new Map([...reserve].map(([name, n]) => [name.toLowerCase(), n]));
    const take = (stock: readonly Stock[]) =>
        stock.flatMap(s => {
            const name = s.food.name.toLowerCase();
            const kept = Math.min(s.count, left.get(name) ?? 0);
            left.set(name, (left.get(name) ?? 0) - kept);
            return s.count > kept ? [{ ...s, count: s.count - kept }] : [];
        });
    const banked = bank && take(bank);
    return { pack: take(pack), bank: banked };
}

/** `pack` is what may be eaten: a slow food in it makes the wait for the next bite longer. */
export function needOf(b: Body, ahead: Ahead, pack: readonly Stock[]): Need {
    const foes = ahead.kind === 'danger' ? ahead.foes : [];
    const attackers = Math.max(b.fire === 'none' ? 0 : b.attackers, sum(foes.map(f => f.count)));
    const line = Math.ceil(b.maxHp * lowHpFraction(attackers));
    const nextBiteIn = Math.max(b.eatDelay, ...pack.map(s => biteTicks(s.food)), BITE_TICKS) + LAG_TICKS;
    const window = nextBiteIn + (ahead.kind === 'danger' ? ahead.wayOut : 0);
    const poison = b.poisonHit * (Math.floor(window / POISON_TICKS) + 1);
    const survive = 1 + b.inAir + poison + worstOf(foes, window);
    const leastHp = ahead.kind === 'danger' ? (ahead.leastHp ?? 0) : 0;
    const now = Math.max(line, survive, leastHp);
    return {
        now,
        target: Math.min(b.maxHp, Math.max(now, Math.ceil(b.maxHp * TARGET_FRACTION))),
        held: ahead.kind === 'danger' ? (ahead.leastHeld ?? 0) : 0,
        survive,
        unknown: foes.filter(f => f.maxHit === null).map(f => f.name),
    };
}

/** The bites that bring `hp` to `target`: the least food first, which leaves the strong for fights. */
function bitesTo(stock: readonly Stock[], hp: number, target: number): { bites: Food[]; hp: number } {
    const left = bitesOf(stock);
    const bites: Food[] = [];
    while (hp < target) {
        const bite = leastBite(left);
        if (!bite) break;
        left.splice(left.indexOf(bite), 1);
        bites.push(bite);
        hp += plannedHeal(bite);
    }
    return { bites, hp };
}

/** One spell from falling under the need to being recovered; a new one takes a new loss after that. */
export function spellAfter(spell: Spell, hp: number, held: number, need: Need): Spell {
    if (spell.open) return hp >= need.target && held >= need.held ? { ...NO_SPELL, closedAt: { hp, held } } : spell;
    if (hp >= need.now && held >= need.held) return spell;
    const { closedAt } = spell;
    if (closedAt && hp >= closedAt.hp && held >= closedAt.held) return spell;
    return { ...NO_SPELL, open: true };
}

/** What a bank would give: the pieces to take, those among them to eat there, and the ticks of it; or why it gives nothing. */
function fetchOf(b: Body, need: Need, packHp: number, food: readonly Stock[]) {
    if (food.length === 0) return 'no food in it that may be eaten';
    if (b.freeSlots < 1) return 'no free slot';
    const eaten = bitesTo(food, b.hp, need.target);
    if (eaten.hp < need.now) return `its food brings ${Math.floor(eaten.hp)} of ${need.now} hp`;
    const counts = new Map<string, number>();
    for (const f of eaten.bites) counts.set(f.name, (counts.get(f.name) ?? 0) + 1);
    const eatHere = food.flatMap(s => {
        const count = Math.ceil((counts.get(s.food.name) ?? 0) / s.food.bites);
        return count > 0 ? [{ food: s.food, count }] : [];
    });
    const rest = food.map(s => ({
        ...s,
        count: s.count - (eatHere.find(e => e.food.name === s.food.name)?.count ?? 0),
    }));
    // Strongest first: what is held for a fight has to fit the slots.
    const keep: { name: string; count: number }[] = [];
    let short = need.held - packHp;
    let slots = b.freeSlots;
    for (const s of rest.toSorted((x, y) => y.food.sure * y.food.bites - x.food.sure * x.food.bites)) {
        const fills = s.food.sure * s.food.bites;
        if (short <= 0 || fills <= 0) break;
        const count = Math.min(s.count, slots, Math.ceil(short / fills));
        if (count > 0) keep.push({ name: s.food.name, count });
        short -= count * fills;
        slots -= count;
    }
    if (short > 0)
        return `its food is ${Math.ceil(short)} hp short of the ${need.held} to hold in ${b.freeSlots} slots`;
    const pieces = sum(eatHere.map(e => e.count));
    const take = new Map(eatHere.map(e => [e.food.name, e.count]));
    for (const k of keep) take.set(k.name, (take.get(k.name) ?? 0) + k.count);
    return {
        take: [...take].map(([name, count]) => ({ name, count })),
        keepHeld: sum(keep.map(k => k.count)),
        ticks: BANK_ROUND_TICKS * Math.max(1, Math.ceil(pieces / b.freeSlots)) + sum(eaten.bites.map(biteTicks)),
    };
}

/** While something hits the bot: eat, leave or go on; never a trip and never a rest. */
function underFire(b: Body, pack: readonly Stock[], packHp: number, need: Need): Choice {
    const missing = b.maxHp - b.hp;
    const best = nextBite(
        bitesOf(pack).filter(f => f.sure > 0),
        missing,
    );
    // With nothing but kebabs one is still better than none, though it may heal nothing.
    const bite = best ?? bitesOf(pack)[0];
    const ready = b.eatDelay === 0 && !b.bitePending;
    const fits = !!bite && missing >= Math.max(1, bite.sure);
    if (b.held) {
        // A walk click is thrown away, so every tick a bite can land in is one to eat in.
        if (bite && fits && ready) return { do: 'eat', bites: [bite.name] };
        return { do: 'hold', why: bite ? 'held in place; no bite fits yet' : 'held in place with no food' };
    }
    const leave = (why: string): Choice => ({ do: 'leave', why, ...(bite && fits && ready && { bite: bite.name }) });
    if (b.fire === 'player') return leave('a player attacks');
    if (need.now > b.maxHp) return leave(`${need.now} hp needed of ${b.maxHp}`);
    if (b.hp < need.now) {
        if (!bite) return leave('no food');
        if (b.hp + packHp < need.survive) return leave(`the food held does not reach ${need.survive} hp`);
        return ready ? { do: 'eat', bites: [bite.name] } : { do: 'hold', why: 'the next bite is not due yet' };
    }
    return packHp < need.held ? leave(`${packHp} of ${need.held} hp of food left`) : { do: 'go' };
}

export function decide(b: Body, ahead: Ahead, banks: readonly Bank[], reserve: Reserve, spell: Spell): Verdict {
    const known = banks.find(k => k.food !== null)?.food ?? null;
    const { pack } = lessReserve(b.pack, known, reserve);
    const packHp = stockHp(pack);
    const need = needOf(b, ahead, pack);
    const rejected: { source: string; price: number | null; why: string }[] = [];
    const answer = (choice: Choice, price = 0): Verdict => ({ choice, need, price, rejected });

    if (b.hp <= 0 || b.maxHp <= 0) return answer({ do: 'today', why: 'no living player in the state' });
    if (b.fire !== 'none' || b.held) return answer(underFire(b, pack, packHp, need));
    if (need.now > b.maxHp)
        return answer({ do: 'stop', code: 'too-dangerous', why: `${need.now} hp needed of ${b.maxHp}` });

    const enough = b.hp >= need.now && packHp >= need.held;
    // A spell once begun is eaten to its end, also by the process that finds it: else the next hit begins another.
    const own = bitesTo(pack, b.hp, need.target);
    const leftHeld = packHp - sum(own.bites.map(f => f.sure));
    const unfinished = spell.open && own.bites.length > 0 && leftHeld >= need.held;
    if (enough && !unfinished) return answer({ do: 'go' });
    if (b.bitePending) return answer({ do: 'hold', why: 'a bite is on its way' });

    const options: { choice: Choice; price: number }[] = [];
    const no = (source: string, why: string, price: number | null = null) => rejected.push({ source, price, why });

    const eatOwn = { do: 'eat', bites: own.bites.map(f => f.name) } as const;
    const ownPrice = b.eatDelay + sum(own.bites.map(biteTicks));
    if (own.bites.length === 0) no('pack', pack.length > 0 ? 'full' : 'no food');
    else if (enough) return answer(eatOwn, ownPrice);
    else if (own.hp < need.now) no('pack', `brings ${Math.floor(own.hp)} of ${need.now} hp`);
    else if (leftHeld < need.held) no('pack', `leaves less than the ${need.held} hp to hold`);
    else options.push({ choice: eatOwn, price: ownPrice });

    const restPrice = Math.max(0, need.now - b.hp) * REGEN_TICKS;
    if (packHp < need.held) no('rest', 'brings no food to hold');
    else if (b.poisonHit > 0) no('rest', 'poisoned');
    else if (!b.restSafe) no('rest', 'something can reach the bot here');
    else options.push({ choice: { do: 'rest', until: need.now }, price: restPrice });

    for (const bank of banks) {
        const why = spell.tried.includes(tripKey(bank.food ? 'fetch' : 'look', bank.id))
            ? 'tried in this spell'
            : bank.way === 'foes'
              ? 'foes on the way'
              : bank.way === 'unknown'
                ? 'what is on the way is not known'
                : b.poisonHit * (Math.floor(bank.extraTicks / POISON_TICKS) + 1) >= b.hp && b.poisonHit > 0
                  ? 'the poison kills on the way'
                  : null;
        if (why) {
            no(bank.id, why);
            continue;
        }
        const food = bank.food && lessReserve([], bank.food, reserve).bank;
        const got = food && fetchOf(b, need, packHp, food);
        if (typeof got === 'string') {
            no(bank.id, got);
            continue;
        }
        const price = bank.extraTicks + (got ? got.ticks : BANK_ROUND_TICKS);
        if (spell.spentTicks + price > SPELL_CAP_TICKS) no(bank.id, 'over the ticks a spell may cost', price);
        else if (got)
            options.push({ choice: { do: 'fetch', bank: bank.id, take: got.take, keepHeld: got.keepHeld }, price });
        else options.push({ choice: { do: 'look', bank: bank.id }, price });
    }

    const [best, ...others] = options.toSorted((x, y) => x.price - y.price);
    for (const o of others) no('bank' in o.choice ? o.choice.bank : o.choice.do, 'costs more', o.price);
    if (best) return answer(best.choice, best.price);
    if (ahead.kind === 'danger')
        return answer({
            do: 'stop',
            code: 'no-food',
            why: `hp ${b.hp} of ${need.now}, food ${packHp} of ${need.held} hp`,
        });
    return answer({ do: 'today', why: 'no source left' });
}

/** A bite that was sent: what was held of the food, and when. */
export interface SentBite {
    name: string;
    heldBefore: number;
    tick: number;
}
/**
 * Whether a sent bite landed, which only the food being used up shows: HP rises by itself. A clock that stepped back is
 * another client's, which knows nothing of the send.
 */
export function biteFate(bite: SentBite, heldNow: number, tick: number): 'pending' | 'landed' | 'lost' {
    if (heldNow < bite.heldBefore) return 'landed';
    return tick >= bite.tick && tick < bite.tick + EAT_ATTEMPT_TICKS ? 'pending' : 'lost';
}
