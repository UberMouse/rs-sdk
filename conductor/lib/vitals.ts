// Healing up at the open bank a bot stands at: a pure function over what is seen now that names ONE action, a bite or a
// withdrawal; the caller acts and asks again. It holds no food for what comes next (the kit does), makes no trip and never
// rests: whatever it cannot do better than the guards that are there without it is `today`.
import { FOODS, gameFoods, type FoodData } from './food';
import { LOW_HP_FRACTION } from './threat';

/** Where eating stops: well over the line it began under, so that the next hit does not begin it again. */
export const TARGET_FRACTION = 0.85;

/** At this many Hitpoints (fewer for a bot with few) a surprise attack kills: food in the pack is eaten before anything else. */
const NEAR_DEATH_HP = 10;
/** Too near death to do anything but eat; two poison hits may fall in one visit to a bank. */
export const nearDeath = ({ hp, maxHp, poisonHit }: Pick<Body, 'hp' | 'maxHp' | 'poisonHit'>): boolean =>
    hp <= Math.max(Math.min(NEAR_DEATH_HP, maxHp / 4), 2 * poisonHit);

/** Items by display name. */
export type Counts = ReadonlyMap<string, number>;
export interface Body {
    hp: number;
    maxHp: number;
    pack: Counts;
    /** What the bank was seen to hold, open, at this stand (shut since only to eat); null otherwise, and never an old record. */
    bank: Counts | null;
    freeSlots: number;
    /** A bite was sent, by whomever, and is neither confirmed nor lost. */
    bitePending: boolean;
    /** The most the next poison hit takes; 0 when not poisoned. */
    poisonHit: number;
    /** Something attacks the bot, a hit already launched is still to land, or something holds it where it stands. */
    embattled: boolean;
}
export interface Rules {
    /** Food that must be left, pack and bank together (Death Plateau's Trout). */
    reserve: Counts;
    /** What comes next needs the food the pack began with. */
    keepPack: boolean;
}
export type Step =
    | { do: 'eat'; name: string }
    | { do: 'withdraw'; name: string; count: number }
    | { do: 'go' }
    | { do: 'today'; why: string };

interface Held {
    food: FoodData;
    /** The name the pack or the bank shows it by. */
    name: string;
    pack: number;
    bank: number;
    /** In the pack, and not there when the healing began. */
    taken: number;
    /** Pieces that may be eaten, wherever they lie. */
    spare: number;
}

const byKey = (counts: Counts) => new Map([...counts].map(([name, count]) => [name.toLowerCase(), { name, count }]));
/** The food worth a withdrawal; food healing less (Bread, Shrimps, cake) stays with today's guard. */
function heldFood(b: Body, bank: Counts, begun: Counts, reserve: Counts): Held[] {
    const [inPack, inBank, before, kept] = [byKey(b.pack), byKey(bank), byKey(begun), byKey(reserve)];
    return FOODS.flatMap(kind => {
        const key = kind.toLowerCase();
        const food = gameFoods().get(key);
        const [p, k] = [inPack.get(key), inBank.get(key)];
        const [pack, banked] = [p?.count ?? 0, k?.count ?? 0];
        if (!food || pack + banked <= 0) return [];
        const taken = pack - (before.get(key)?.count ?? 0);
        const spare = pack + banked - (kept.get(key)?.count ?? 0);
        return [{ food, name: p?.name ?? k?.name ?? kind, pack, bank: banked, taken, spare }];
    });
}

const today = (why: string): Step => ({ do: 'today', why });

/**
 * The next step. `begun` is what the pack held when the healing began, null when it has not: it begins under today's line and
 * then goes on to the target.
 */
export function healStep(b: Body, { reserve, keepPack }: Rules, begun: Counts | null): Step {
    if (b.hp <= 0 || b.maxHp <= 0) return today('no living player in the state');
    if (b.embattled) return today('a fight belongs to the guards');
    if (!b.bank) return today('no bank open');
    if (b.bitePending) return today('a bite is on its way');

    const held = heldFood(b, b.bank, begun ?? b.pack, reserve);
    const goal = Math.ceil(b.maxHp * (begun ? TARGET_FRACTION : LOW_HP_FRACTION));
    // The pack's own food that was eaten for want of a slot is taken back before anything else ends the healing; half a pizza
    // in its slot is eaten first.
    const owed = held.find(h => h.taken < 0 && h.bank > 0);
    const inTheWay = held.find(h => h.taken > 0 && h.spare > 0 && (h.food.sure > 0 || b.poisonHit === 0));
    const end = (step: Step): Step => {
        if (!owed) return step;
        if (b.freeSlots > 0)
            return { do: 'withdraw', name: owed.name, count: Math.min(-owed.taken, owed.bank, b.freeSlots) };
        return inTheWay ? { do: 'eat', name: inTheWay.name } : step;
    };
    if (b.hp >= goal) return end({ do: 'go' });

    const edible = held.filter(h => h.spare > 0).toSorted((x, y) => x.food.sure - y.food.sure);
    const sure = edible.filter(h => h.food.sure > 0);
    const usable = sure.some(h => h.bank > 0 || h.taken > 0 || (!keepPack && h.pack > 0));
    // A withdrawal takes the ticks the next hits may come in.
    const ready = nearDeath(b) && (usable || b.poisonHit > 0) && sure.find(h => h.pack > 0);
    if (ready) return { do: 'eat', name: ready.name };
    // A kebab is rolled and may take Hitpoints.
    if (!usable && b.poisonHit > 0) return end(today('poisoned, and no food that is sure to heal'));
    const kinds = usable ? sure : edible.filter(h => h.food.sure === 0);

    const taken = kinds.find(h => h.taken > 0);
    if (taken) return { do: 'eat', name: taken.name };
    const inBank = kinds.filter(h => h.bank > 0);
    const next = inBank[0];
    if (next && b.freeSlots > 0) {
        const heals = next.food.fills || next.food.heals;
        const pieces = Math.ceil((Math.ceil(b.maxHp * TARGET_FRACTION) - b.hp) / heals);
        return { do: 'withdraw', name: next.name, count: Math.min(pieces, next.bank, next.spare, b.freeSlots) };
    }
    // With no slot free, a bite of the pack's own that the bank gives back; with none banked, the pack's own if it may go.
    const own = next ? inBank.find(h => h.pack > 0) : !keepPack && kinds.find(h => h.pack > 0);
    if (own) return { do: 'eat', name: own.name };
    return end(today(next ? 'no free slot' : 'no food here that may be eaten'));
}
