// The dangerous stretches a plan's walks go through (`PlanDef.ways`), in or out and whatever phase walks them: the
// protection prayer goes on where the stretch begins and off behind it, and the bot eats up on the run before it. Plain
// data, so that a run's recording holds them; the engine makes the guards (`wayGuards`) of every run it is given them for.
import { type BotWorldState, type InventoryItem, PRAYER_LEVELS } from '../../sdk/types';
import { EAT_ATTEMPT_TICKS, eat, eatDelayLeft, sendEat } from '../actions/eat';
import { prayerActive, prayerIndex, PRAYERS } from '../actions/prayer';
import { UNDERGROUND_Z } from './connectors';
import { log, type Op, send, ticks } from '../core/op';
import { KEBAB } from './food';
import { findFood, isFood, lowForAttackers, type TaskGuard } from './interrupts';
import { FLICK_PRAYERS } from './prayer-flick';
import { BLACK_DRAGONS, type Box, inBox as holds } from './shunned';

/** Hitpoints, each at most what the bot's maximum allows (`cap`). */
interface WayHp {
    /** Eaten up to on the run through `approach`. */
    to: number;
    /** Under this the bot stops at the `gate` and eats first. */
    least: number;
    /** Food the run leaves for the fight behind the way, unless the bot is under `least`: a plan whose fight ends at that many would turn back for the bite. */
    keep: number;
}

export interface Way {
    /** For the guards' names. */
    key: string;
    name: string;
    /** What hits there, and how hard with and without the prayer. */
    hazard: string;
    /** The protection prayer that stops or caps it; absent, the bot only eats for it. */
    prayer?: string;
    /** Prayer points the stretch needs; with fewer it is walked as `bare`. */
    points?: number;
    /** Any of these worn does the prayer's work. */
    worn?: readonly string[];
    zone: Box;
    /** The walk before it, where a bite on the run costs nothing (no door or ladder is clicked in it: a bite would drop the click). */
    approach: readonly Box[];
    /** The last tiles before the zone, on the way in; absent where no walk is to go in. */
    gate?: Box;
    /** What lies behind it, for a way on the surface: a bot there has it behind it, or before its way out. */
    behind?: Box;
    hp: WayHp;
    /** The same where the bot cannot pray the prayer. */
    bare?: WayHp;
    /** At this many Hitpoints or fewer it eats on the run, in the zone and the approach, on the way in and out. */
    underway?: number;
}
/** A stretch that is prayed through. */
export type PrayedWay = Way & Required<Pick<Way, 'prayer' | 'points' | 'bare'>>;

/** The Prayer points a pass takes. */
export const WAY_POINTS = 5;

/**
 * The three adults of the Taverley Dungeon's room behind the Dusty-key gate (2924,9803), on the only way to the Hellhounds,
 * the baby blue dragons and the black demons (learnings/hazards.md). A pass is about 18 ticks.
 */
export const BLUE_DRAGONS_WAY: PrayedWay = {
    key: 'blue-dragons',
    name: 'the adult blue dragons',
    hazard: 'Blue dragon (111, hunts within 4 tiles): dragonfire up to 30, or 50 on a bad roll, 10 under the prayer; melee up to 10',
    prayer: 'Protect from Magic',
    points: WAY_POINTS,
    worn: ['Dragonfire shield'],
    // To the gate itself: on the way out the bot stands inside it for some ticks until the key has opened it.
    zone: { minX: 2892, maxX: 2923, minZ: 9789, maxZ: 9812 },
    approach: [
        { minX: 2912, maxX: 2960, minZ: 9750, maxZ: 9795 },
        { minX: 2930, maxX: 2960, minZ: 9796, maxZ: 9812 },
    ],
    gate: { minX: 2924, maxX: 2929, minZ: 9797, maxZ: 9808 },
    hp: { to: 80, least: 60, keep: 5 },
    bare: { to: 95, least: 85, keep: 10 },
};

/**
 * The six Thrower Trolls of Death Plateau's south-east (spawns x 2851-2870, z 3598-3600), on the only way to the Mountain Trolls'
 * pocket (learnings/hazards.md). The zone is their reach north of the pocket: the fight goes on up to z 3591. A pass is about 20 ticks.
 */
export const THROWER_TROLLS_WAY: PrayedWay = {
    key: 'thrower-trolls',
    name: 'the Thrower Trolls',
    hazard: 'Thrower Troll (67, hunts within 8 tiles): about 30 HP a pass and 72 at most, none under the prayer',
    prayer: 'Protect from Missiles',
    points: WAY_POINTS,
    zone: { minX: 2843, maxX: 2878, minZ: 3592, maxZ: 3608 },
    approach: [
        { minX: 2836, maxX: 2863, minZ: 3566, maxZ: 3589 },
        { minX: 2836, maxX: 2842, minZ: 3590, maxZ: 3600 },
        { minX: 2864, maxX: 2892, minZ: 3541, maxZ: 3566 },
    ],
    gate: { minX: 2838, maxX: 2842, minZ: 3594, maxZ: 3600 },
    behind: { minX: 2864, maxX: 2884, minZ: 3568, maxZ: 3591 },
    hp: { to: 70, least: 60, keep: 10 },
    bare: { to: 95, least: 90, keep: 10 },
};

/**
 * The ice monsters' plateau on the only way to the Wilderness agility course (learnings/hazards.md), about 45 ticks each way. The
 * approach is the slope south-east of it and, on the way out, the wolves' field before the course's door; the door itself is in
 * neither. No prayer: the points are for a player who attacks.
 */
export const ICE_PLATEAU_WAY: Way = {
    key: 'ice-plateau',
    name: 'the ice monsters',
    hazard: 'Ice warriors (57), Ice giants (53) and Ice spiders (61), melee up to 7 a hit: about 11 HP a pass, 28 at most',
    zone: { minX: 2940, maxX: 2972, minZ: 3857, maxZ: 3932 },
    approach: [
        { minX: 2973, maxX: 3012, minZ: 3826, maxZ: 3868 },
        { minX: 2973, maxX: 2994, minZ: 3905, maxZ: 3930 },
    ],
    gate: { minX: 2973, maxX: 2979, minZ: 3858, maxZ: 3868 },
    // the laps are not begun with fewer than 4
    hp: { to: 99, least: 35, keep: 5 },
    underway: 20,
};

const NOTHING_EATEN: WayHp = { to: 0, least: 0, keep: 0 };
/**
 * The black dragons behind the blue ones. Walks go round them (lib/shunned.ts), so nothing is eaten for it: it is for a bot that already
 * stands there, after a restart or a chase, and walks out with the prayer up: on a single point too, as nothing turns it back and each
 * breath stopped counts. Runs of plans that are not given it walk out without: accepted, as walks go round them and no escape runs in.
 * Escapes pray for it in every plan (`wayPrayerAt`).
 */
export const BLACK_DRAGONS_WAY: PrayedWay = {
    key: 'black-dragons',
    name: 'the black dragons',
    hazard: 'Black dragon (227, hunts within 4 tiles): dragonfire up to 30, or 50 on a bad roll, 10 under the prayer; melee up to 21',
    prayer: 'Protect from Magic',
    points: 1,
    worn: ['Dragonfire shield'],
    zone: BLACK_DRAGONS,
    approach: [],
    hp: NOTHING_EATEN,
    bare: NOTHING_EATEN,
};

/** Every stretch with a prayer, for what prays without a plan's `ways` at hand (`wayPrayerAt`). */
const WAYS: readonly Way[] = [BLUE_DRAGONS_WAY, THROWER_TROLLS_WAY, BLACK_DRAGONS_WAY];

/** Ticks before a click or a bite that has not shown is sent again. */
const RESEND_TICKS = 3;
/** Ticks a prayer click is given to show: it takes 1 or 2 on the public server (111 of 115 clicks, 2026-12-24), the rest far more. */
export const LANDING_TICKS = 3;
/** Clicks in a row that switched nothing before it stops: each drops what the bot was doing. */
const MAX_UNSEEN_CLICKS = 3;
/** Bites at the gate before the bot goes on as it is. */
const MAX_GATE_BITES = 10;

const inBox = (s: BotWorldState, b: Box): boolean => {
    const p = s.player;
    return !!p && holds(b, p.level, { x: p.worldX, z: p.worldZ });
};
/** The highest share of the maximum asked for: a bite over it would be wasted. */
const cap = (hp: number, max: number) => Math.min(hp, Math.floor(max * 0.95));
const isWorn = (s: BotWorldState, way: Way) => s.equipment.some(i => way.worn?.includes(i.name));
/** The bot can pray through it, or needs no prayer. */
export const wayProtected = (s: BotWorldState, way: Way): boolean =>
    way.prayer === undefined ||
    isWorn(s, way) ||
    ((s.prayers?.prayerPoints ?? 0) >= (way.points ?? 0) &&
        (s.prayers?.prayerLevel ?? 1) >= (PRAYER_LEVELS[prayerIndex(way.prayer) ?? -1] ?? 1));
/**
 * The prayer (its index) of the stretch the bot stands in, whatever hits it there: the hazard outweighs the rest. Null outside
 * one, with the worn item that does its work, or when it cannot be prayed.
 */
export function wayPrayerAt(s: BotWorldState): number | null {
    const way = WAYS.find(w => inBox(s, w.zone));
    if (!way?.prayer || isWorn(s, way) || s.prayers.prayerPoints <= 0) return null;
    const index = prayerIndex(way.prayer)!;
    return s.prayers.prayerLevel >= (PRAYER_LEVELS[index] ?? 1) ? index : null;
}
const bareHp = (way: Way): WayHp => way.bare ?? way.hp;
const hpOf = (s: BotWorldState, way: Way): WayHp => (wayProtected(s, way) ? way.hp : bareHp(way));
/** The fight behind the way flicks its protection from this Prayer level on, and leaves at fewer food for it. */
const FLICK_LEVEL = PRAYER_LEVELS[prayerIndex('Protect from Melee')!] ?? 43;
const keepOf = (s: BotWorldState, way: Way): number =>
    (s.prayers?.prayerLevel ?? 1) >= FLICK_LEVEL ? hpOf(s, way).keep : bareHp(way).keep;
/** The Hitpoints the bot eats up to before `way`. */
export const wayHp = (s: BotWorldState, way: Way): number => cap(hpOf(s, way).to, s.player?.maxHp ?? 0);

/** The least Hitpoints the bot sets out across `way` with. */
export const wayLeast = (s: BotWorldState, way: Way): number => cap(hpOf(s, way).least, s.player?.maxHp ?? 0);

/** The Hitpoints still to be eaten before the bot may go in; 0 where the way is not ahead of it (on the surface, the approach or the gate). */
export const wayShort = (s: BotWorldState, way: Way): number => {
    const p = s.player;
    const past = inBox(s, way.zone) || (way.behind !== undefined && inBox(s, way.behind));
    if (
        !p ||
        past ||
        !(
            p.worldZ < UNDERGROUND_Z ||
            (way.gate !== undefined && inBox(s, way.gate)) ||
            way.approach.some(b => inBox(s, b))
        )
    )
        return 0;
    return Math.max(0, wayLeast(s, way) - p.hp);
};

const foodHeld = (s: BotWorldState) => s.inventory.filter(isFood).reduce((n, i) => n + i.count, 0);
/** The food of a top-up: kebabs, while a bite that costs HP decides nothing, else as in an emergency (`findFood`). */
export const topUpFood = (s: BotWorldState): InventoryItem | undefined =>
    lowForAttackers(s)
        ? findFood(s)
        : (s.inventory.find(i => isFood(i) && i.name.toLowerCase() === KEBAB.toLowerCase()) ?? findFood(s));

/** A click or a bite closes an open box. */
const boxOpen = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.shop.isOpen || s.bank.isOpen;

/** What the names of the guards that click a way's prayer begin with. */
export const WAY_PRAYER = 'way-prayer:';

export interface WayWatch {
    guards: readonly TaskGuard[];
    /** The ways' prayers on in `s`: those switched on here, and any found on inside the stretch. */
    left(s: BotWorldState): string[];
    /** The last prayer click may still be landing: a run waits for it, or the next clicker would undo it. */
    landing(s: BotWorldState): boolean;
    /** A way's prayer was switched on and does not show yet: whatever protection still shows goes off with it. */
    replacing(s: BotWorldState): boolean;
}

/** What the runs before left of protection prayer `index` (lib/owed-prayers.ts). */
export interface LeftOver {
    /** It is on for no one who chose it. */
    yields(index: number, s: BotWorldState): boolean;
    /** It shows off, but a click of theirs may yet switch it on: the fight beside a stretch flicks the stretch's own prayer. */
    settling(index: number, s: BotWorldState): boolean;
}

/**
 * The guards of one run over `ways`. `kept` are the prayers the run's task switches on and off itself, for its fight, and
 * `leftOver` those of the runs before.
 */
export function wayGuards(
    ways: readonly Way[],
    kept: readonly string[] = [],
    leftOver: LeftOver = { yields: () => false, settling: () => false },
): WayWatch {
    const each = ways.map(way => {
        // -1: none to pray
        const index = way.prayer === undefined ? -1 : prayerIndex(way.prayer);
        if (index === undefined) throw new Error(`way ${way.name}: no prayer called ${way.prayer}`);
        const group = FLICK_PRAYERS.map(n => prayerIndex(n)!);
        /** The prayer is this way's: clicked here, or found on inside by a run that starts there. */
        let ours = false;
        const shared = kept.some(name => prayerIndex(name) === index);
        let sentAt = -Infinity;
        /** What the last click made of it. */
        let sentOn = false;
        let unseen = 0;
        let bitAt = -Infinity;
        // Kept from each state the guards are asked about, however often: `when` changes nothing else.
        /** The bot has been through in this run: at the gate it comes out. */
        let through = false;
        const onIt = (s: BotWorldState): boolean => {
            const inside = inBox(s, way.zone);
            through ||= inside;
            return inside;
        };
        const due = (s: BotWorldState): 'on' | 'off' | null => {
            const on = prayerActive(s, index);
            const inside = onIt(s);
            if (inside) {
                if (on) {
                    // The task's own fight can come in here: what it has on is left to it.
                    ours ||= !shared;
                    unseen = 0;
                }
                // Seen off, the next click of a prayer the task shares is the task's.
            } else if (!on && (shared || s.tick - sentAt >= RESEND_TICKS)) ours = false;
            if (s.tick - sentAt < RESEND_TICKS || unseen >= MAX_UNSEEN_CLICKS || boxOpen(s)) return null;
            if (!inside) return ours && on ? 'off' : null;
            if (on) return null;
            // Another protection is the fight's or the epilogue's choice: they would switch each other off in turns. One the
            // runs before left on is clicked over: the server has it off with this click, and no tick passes without either.
            const other = group.some(i => prayerActive(s, i) && !leftOver.yields(i, s));
            return !other && !leftOver.settling(index, s) && !isWorn(s, way) && wayProtected(s, way) ? 'on' : null;
        };
        const pray: TaskGuard = {
            name: `${WAY_PRAYER}${way.key}`,
            clicksPrayer: true,
            policy: 'suspend',
            episode: () => ({}),
            when: s => due(s) !== null,
            *run(): Op<void> {
                const s = yield* ticks(0);
                const verb = due(s);
                if (!verb) return;
                sentAt = s.tick;
                sentOn = verb === 'on';
                if (sentOn) {
                    ours = true;
                    unseen++;
                }
                yield* log(`way past ${way.name}: ${way.prayer} ${verb}`);
                yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${way.prayer} ${verb}` });
            },
        };
        const landing = (s: BotWorldState) => s.tick - sentAt < LANDING_TICKS && prayerActive(s, index) !== sentOn;
        const bite = (s: BotWorldState): InventoryItem | undefined => {
            const inside = onIt(s);
            const before = way.approach.some(b => inBox(s, b));
            const hp = s.player?.hp ?? 0;
            const topsUp =
                before && !through && hp < wayHp(s, way) && (foodHeld(s) > keepOf(s, way) || wayShort(s, way) > 0);
            const underway = (inside || before) && hp <= (way.underway ?? 0) && hp < (s.player?.maxHp ?? 0);
            return (topsUp || underway) && s.tick - bitAt >= RESEND_TICKS && !boxOpen(s) && eatDelayLeft(s) === 0
                ? topUpFood(s)
                : undefined;
        };
        const topUp: TaskGuard = {
            name: `way-food:${way.key}`,
            policy: 'suspend',
            yieldsToUrgent: true,
            episode: () => ({}),
            when: s => bite(s) !== undefined,
            *run(): Op<void> {
                const s = yield* ticks(0);
                const food = bite(s);
                if (!food) return;
                bitAt = s.tick;
                // Not waited for: the walk it runs in goes on.
                yield* sendEat(food);
            },
        };
        const short = (s: BotWorldState) =>
            !onIt(s) &&
            !through &&
            way.gate !== undefined &&
            inBox(s, way.gate) &&
            (s.player?.hp ?? 0) < wayLeast(s, way) &&
            !!findFood(s);
        const hold: TaskGuard<{ bites: number }> = {
            name: `way-gate:${way.key}`,
            policy: 'abort',
            episode: () => ({ bites: 0 }),
            when: s => !boxOpen(s) && short(s),
            *run(_s, run, episode): Op<void> {
                yield* log(`way past ${way.name}: hp ${run.state().player?.hp}, eating before it`);
                for (; episode.bites < MAX_GATE_BITES && short(run.state()); episode.bites++) {
                    const food = topUpFood(run.state());
                    if (!food) break;
                    const r = yield* eat(run, food, EAT_ATTEMPT_TICKS);
                    // A send the client refused took no tick: the next try gets another state.
                    if (!r.ok) yield* ticks(1);
                }
                // Fed all it can be: on as it is, rather than stop here for good.
                if (short(run.state())) through = true;
            },
        };
        return {
            guards: [...(way.prayer === undefined ? [] : [pray]), topUp, hold as TaskGuard],
            left: (s: BotWorldState) =>
                prayerActive(s, index) && (ours || (inBox(s, way.zone) && !isWorn(s, way))) ? [PRAYERS[index]!] : [],
            landing,
            replacing: (s: BotWorldState) => sentOn && landing(s),
        };
    });
    return {
        guards: each.flatMap(w => w.guards),
        left: s => each.flatMap(w => w.left(s)),
        landing: s => each.some(w => w.landing(s)),
        replacing: s => each.some(w => w.replacing(s)),
    };
}
