// The one owner of the question "enough Hitpoints and food to go on, and if not, what is the cheapest way to get them":
// a pure function over what is known that names ONE action, a bite or a withdrawal; the caller acts and asks again. Trips are
// bounded by a spell (lib/vitals-book.ts keeps it on disk). While anything hits or holds the bot the guards that are there
// without it own the fight: the answer is `today`.
import { EAT_ATTEMPT_TICKS, eatsSlowly } from '../actions/eat';
import { foodOf, gameFoods } from './food';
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
/** Opening the bank, one withdrawal and closing it again. */
const BANK_ROUND_TICKS = 4;
/** Where eating stops: well over the line it began under, so that the next hit does not begin a new trip. */
export const TARGET_FRACTION = 0.85;
/** What of a rolled bite's average is planned with: ten kebabs healed 76 at the worst, 109 on average (lib/food.ts). */
const ROLLED_SHARE = 0.7;
/** The most ticks one spell may put into trips. A trip that costs more is worse than the wait it replaces. */
export const SPELL_CAP_TICKS = 600;

export interface Food {
    name: string;
    /** Hitpoints a bite heals on average, and the least it does: 0 for a kebab, which may take some. */
    heals: number;
    sure: number;
    /** Bites a pack slot of it holds. What a bite leaves has a name of its own (a Meat pizza's: 1/2 meat pizza). */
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
    /** Something attacks the bot, a hit already launched is still to land, or something holds it where it stands. */
    embattled: boolean;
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
    /** Names the bank in the spell's list of tried sources. */
    id: string;
    /** Ticks the trip adds; 0 for a bot that stands at it. */
    extraTicks: number;
    way: 'none' | 'safe' | 'unknown' | 'foes';
    /** Its food; null when it has not been seen. */
    food: readonly Stock[] | null;
}
/** Food by display name that is not for eating (Death Plateau's Trout), wherever it lies. */
export type Reserve = ReadonlyMap<string, number>;

/** What a bot has or needs: Hitpoints, and Hitpoints held as food. */
export interface Level {
    hp: number;
    held: number;
}
export interface Spell {
    /** Where the spell ends, by the hardest part met since it opened; null between two spells. */
    until: Level | null;
    /** What the bot had as the last one ended: only a loss from there opens the next. */
    closedAt: Level | null;
    tried: readonly string[];
    spentTicks: number;
    /** The trip in hand, and what was spent before it. */
    trip: { bank: string; spentBefore: number } | null;
}
export const NO_SPELL: Spell = { until: null, closedAt: null, tried: [], spentTicks: 0, trip: null };

export interface Need {
    /** The trigger: under it something is done. */
    now: number;
    /** Where eating stops. */
    target: number;
    /** Hitpoints to hold as food. */
    held: number;
    /** What must be left to live to the next bite and get out. */
    survive: number;
    /** Foes whose hits nobody has read: only the line and the plan's own numbers speak for them. */
    unknown: readonly string[];
}
export type Choice =
    | { do: 'go' }
    /** Nothing this tick: a bite is on its way. */
    | { do: 'hold' }
    | { do: 'eat'; bite: string }
    | { do: 'withdraw'; bank: string; name: string; count: number }
    /** Open the bank to see what it has. */
    | { do: 'look'; bank: string }
    | { do: 'rest'; until: number }
    | { do: 'stop'; code: 'no-food' | 'too-dangerous'; why: string }
    /** Vitals has no better answer than the guards that are there without it. */
    | { do: 'today'; why: string };
export type Trip = Extract<Choice, { do: 'withdraw' | 'look' }>;
/** A trip's entry in the spell's list. A look has its own: the food it finds is still to be fetched. */
const tripKey = (kind: Trip['do'], bank: string): string => `${kind}:${bank}`;
export interface Verdict {
    choice: Choice;
    need: Need;
    /** Ticks of this one action. */
    price: number;
    rejected: readonly { source: string; price: number | null; why: string }[];
    /** The spell from here on, for the book. */
    spell: Spell | null;
}

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);
const fills = (f: Food) => f.sure * f.bites;
/** Hitpoints a stock is sure to hold: a kebab, whose bite is rolled, counts for none. */
export const stockHp = (stock: readonly Stock[]): number => sum(stock.map(s => s.count * fills(s.food)));
const plannedHeal = (f: Food) => f.sure || f.heals * ROLLED_SHARE;
const biteTicks = (f: Food) => (f.slow ? SLOW_BITE_TICKS : BITE_TICKS);
/** The most `foes` can take in `t` ticks, each hitting at once and then in its rhythm. */
const worstOf = (foes: readonly Foe[], t: number) =>
    sum(foes.map(f => (f.maxHit ?? 0) * f.count * (Math.floor(t / f.every) + 1)));
/** The food to eat: the least first, which leaves the strong for fights; with poison in the bot what is sure to heal. */
const eatFirst = (stock: readonly Stock[], poisoned: boolean): Stock[] =>
    stock.toSorted(
        (a, b) =>
            (poisoned ? Number(a.food.sure === 0) - Number(b.food.sure === 0) : 0) ||
            a.food.sure - b.food.sure ||
            fills(a.food) - fills(b.food),
    );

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
    const { foes, wayOut, leastHp = 0, leastHeld = 0 } = ahead.kind === 'danger' ? ahead : { foes: [], wayOut: 0 };
    const line = Math.ceil(b.maxHp * lowHpFraction(sum(foes.map(f => f.count))));
    const window = Math.max(b.eatDelay, ...pack.map(s => biteTicks(s.food)), BITE_TICKS) + LAG_TICKS + wayOut;
    const poison = b.poisonHit * (Math.floor(window / POISON_TICKS) + 1);
    const survive = 1 + poison + worstOf(foes, window);
    const now = Math.max(line, survive, leastHp);
    return {
        now,
        target: Math.min(b.maxHp, Math.max(now, Math.ceil(b.maxHp * TARGET_FRACTION))),
        held: leastHeld,
        survive,
        unknown: foes.filter(f => f.maxHit === null).map(f => f.name),
    };
}

const reaches = (has: Level, wants: Level) => has.hp >= wants.hp && has.held >= wants.held;
const closed = (has: Level): Spell => ({ ...NO_SPELL, closedAt: has });
/** One spell from falling under the need to having what the hardest part since then asks; a new one takes a new loss. */
export function spellAfter(spell: Spell, has: Level, need: Need): Spell {
    if (spell.until) {
        const until = { hp: Math.max(spell.until.hp, need.target), held: Math.max(spell.until.held, need.held) };
        if (reaches(has, until)) return closed(has);
        return reaches(spell.until, until) ? spell : { ...spell, until };
    }
    if (reaches(has, { hp: need.now, held: need.held })) return spell;
    if (spell.closedAt && reaches(has, spell.closedAt)) return spell;
    return { ...NO_SPELL, until: { hp: need.target, held: need.held } };
}

/** The next withdrawal: food to eat up to `goal`, else the strongest to hold; null when it has nothing that helps. */
function withdrawal(b: Body, food: readonly Stock[], goal: number, short: number): Stock | null {
    if (b.freeSlots < 1) return null;
    if (goal > b.hp) {
        const s = eatFirst(food, b.poisonHit > 0)[0];
        if (!s) return null;
        const pieces = Math.ceil((goal - b.hp) / (plannedHeal(s.food) * s.food.bites));
        return { food: s.food, count: Math.min(s.count, b.freeSlots, pieces) };
    }
    const strongest = food.filter(s => s.food.sure > 0).toSorted((x, y) => fills(y.food) - fills(x.food));
    const s = strongest[0];
    if (short <= 0 || !s) return null;
    let slots = b.freeSlots;
    let room = 0;
    for (const k of strongest) {
        const count = Math.min(k.count, slots);
        slots -= count;
        room += count * fills(k.food);
    }
    if (room < short) return null;
    return { food: s.food, count: Math.min(s.count, b.freeSlots, Math.ceil(short / fills(s.food))) };
}
const stepTicks = (s: Stock, eaten: boolean) =>
    BANK_ROUND_TICKS + (eaten ? s.count * s.food.bites * biteTicks(s.food) : 0);

/** `spell` is null while its record is in doubt: then nothing is begun. */
export function decide(b: Body, ahead: Ahead, banks: readonly Bank[], reserve: Reserve, spell: Spell | null): Verdict {
    const known = banks.find(k => k.food !== null)?.food ?? null;
    const { pack } = lessReserve(b.pack, known, reserve);
    const has: Level = { hp: b.hp, held: stockHp(pack) };
    const need = needOf(b, ahead, pack);
    const rejected: { source: string; price: number | null; why: string }[] = [];
    const no = (source: string, why: string, price: number | null = null) => rejected.push({ source, price, why });
    let after = spell;
    const answer = (choice: Choice, price = 0): Verdict => ({ choice, need, price, rejected, spell: after });

    if (b.hp <= 0 || b.maxHp <= 0) return answer({ do: 'today', why: 'no living player in the state' });
    if (b.embattled) return answer({ do: 'today', why: 'a fight belongs to the guards' });
    if (!spell) {
        // Recovered, whatever the lost record said: the next trip takes a loss from here.
        if (reaches(has, { hp: need.target, held: need.held })) after = closed(has);
        return answer({ do: 'today', why: 'the record of the trips made is in doubt' });
    }
    if (need.now > b.maxHp)
        return answer({ do: 'stop', code: 'too-dangerous', why: `${need.now} hp needed of ${b.maxHp}` });

    const now = spellAfter(spell, has, need);
    after = now;
    const low = b.hp < need.now;
    const short = Math.max(0, need.held - has.held);
    const goal = now.until ? Math.max(need.target, Math.min(b.maxHp, now.until.hp)) : need.now;
    const keep = Math.max(need.held, now.until?.held ?? 0);

    const next = eatFirst(pack, b.poisonHit > 0)[0]?.food;
    const eat = (f: Food) =>
        b.bitePending ? answer({ do: 'hold' }) : answer({ do: 'eat', bite: f.name }, b.eatDelay + biteTicks(f));
    // First what the part ahead does not ask to hold.
    if (next && b.hp < goal && has.held - next.sure >= keep) return eat(next);

    const barred = (k: Bank): string | null => {
        const inHand = now.trip?.bank === k.id && k.extraTicks === 0;
        if (!now.until) return 'nothing lost since the last trip';
        if (!inHand && now.tried.includes(tripKey(k.food ? 'withdraw' : 'look', k.id))) return 'tried in this spell';
        if (k.way === 'foes') return 'foes on the way';
        if (k.way === 'unknown') return 'what is on the way is not known';
        if (k.extraTicks > 0 && b.poisonHit * (Math.floor(k.extraTicks / POISON_TICKS) + 1) >= b.hp)
            return 'the poison kills on the way';
        return null;
    };
    interface Option {
        choice: Choice;
        price: number;
        /** The bot stands where the food is. */
        here: boolean;
    }
    const options: Option[] = [];
    let sourceLeft = false;
    for (const k of banks) {
        const why = barred(k);
        const food = k.food && lessReserve([], k.food, reserve).bank;
        const inHand = now.trip?.bank === k.id && k.extraTicks === 0;
        if (why || food?.length === 0 || b.freeSlots < 1) {
            no(k.id, why ?? (b.freeSlots < 1 ? 'no free slot' : 'no food in it that may be eaten'));
            continue;
        }
        sourceLeft = true;
        // Over the trigger and with enough held, only a trip that is in hand goes on.
        if (!low && short === 0 && !inHand) continue;
        const here = k.extraTicks === 0;
        const step = food && withdrawal(b, food, low || short === 0 ? goal : 0, short);
        if (food && !step) {
            no(k.id, `cannot fill the ${need.held} hp to hold`);
            if (inHand) sourceLeft = false;
            continue;
        }
        const price = k.extraTicks + (step ? stepTicks(step, low || short === 0) : BANK_ROUND_TICKS);
        // Not walked to for less than the trigger: resting would still be ahead.
        if (!here && low && food && b.hp + sum(food.map(s => s.count * s.food.bites * plannedHeal(s.food))) < need.now)
            no(k.id, `its food does not reach ${need.now} hp`, price);
        else if (now.spentTicks + price > SPELL_CAP_TICKS) no(k.id, 'over the ticks a spell may cost', price);
        else {
            const choice: Choice = step
                ? { do: 'withdraw', bank: k.id, name: step.food.name, count: step.count }
                : { do: 'look', bank: k.id };
            options.push({ choice, price, here });
        }
    }
    const best = () => {
        const [first, ...others] = options.toSorted((x, y) => x.price - y.price);
        for (const o of others) no('bank' in o.choice ? o.choice.bank : o.choice.do, 'costs more', o.price);
        return first && (b.bitePending ? answer({ do: 'hold' }) : answer(first.choice, first.price));
    };

    if (!low && short === 0) {
        const more = best();
        if (more) return more;
        // Every source is used up: this is as far as it gets, and a bank tried is barred no longer once more is lost.
        if (now.until && now.tried.length > 0 && !sourceLeft) after = closed(has);
        return answer({ do: 'go' });
    }
    if (low && !options.some(o => o.here && o.choice.do === 'withdraw')) {
        // Never rested beside food: what was to be held is eaten, and got again.
        if (next) return eat(next);
        if (b.poisonHit > 0) no('rest', 'poisoned');
        else if (!b.restSafe) no('rest', 'something can reach the bot here');
        else
            options.push({
                choice: { do: 'rest', until: need.now },
                price: (need.now - b.hp) * REGEN_TICKS,
                here: true,
            });
    }
    const chosen = best();
    if (chosen) return chosen;
    if (ahead.kind === 'safe') return answer({ do: 'today', why: 'no source left' });
    // The gate is no sign that there is no food.
    if (!now.until) return answer({ do: 'today', why: 'nothing lost since the last trip' });
    const why = `hp ${b.hp} of ${need.now}, food ${has.held} of ${need.held} hp`;
    return answer({ do: 'stop', code: 'no-food', why });
}

/** The spell with `trip` written down at its price; null where the trip may not be begun: no new loss, or over the cap. */
export function spellWith(spell: Spell, trip: Trip, price: number): Spell | null {
    if (!spell.until || spell.spentTicks + price > SPELL_CAP_TICKS) return null;
    const key = tripKey(trip.do, trip.bank);
    return {
        ...spell,
        tried: spell.tried.includes(key) ? spell.tried : [...spell.tried, key],
        spentTicks: spell.spentTicks + price,
        trip: spell.trip?.bank === trip.bank ? spell.trip : { bank: trip.bank, spentBefore: spell.spentTicks },
    };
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
