// The Slayer plans for the "right now" panel (now.ts): the monster, the kills left, the pace with the trips counted, and the food.
//
// Kills left are the game's own figure less what the game has shown since. The game says it twice: the master names the count, the
// Enchanted gem what is left; the plan logs both (`slayer`). Every kill on the task raises the Slayer XP, one shared with another
// player by half, so each rise is a kill (lib/slayer.ts `killsSince`, which the plan itself counts by). The plan logs the rises at
// each choice of a phase, the recording has those since. The rises have to add up to the XP gained; where they do not, the kills
// left are not known and not shown. Checked 2026-12-24 on the public run: 80 assigned, 23 rises, and the gem then said 57.
import { killsSince, type SlayerTask } from '../slayer';
import { foodHeal } from '../food';
import { fightFood, HALE_FOOD, HALE_HP_SHARE, reserveFood } from '../slayer/food-floor';
import { killXp } from '../slayer/yield';
import type { SlayerSpotAbout } from './goals';
import {
    count,
    type Now,
    type NowEvent,
    type NowFact,
    type NowInput,
    num,
    obj,
    plural,
    rate,
    type Seen,
    str,
    ticksSince,
} from './now';
import { slayerPace } from './pace';

export const isSlayerPlan = (plan: string): boolean => plan.startsWith('slayer-') && plan !== 'slayer-supplies';

/** What the logs and the recording say of the task. */
export interface TaskNow {
    /** Undefined: nothing has said yet; null: there is none. */
    task: SlayerTask | null | undefined;
    /** When it was said. */
    saidTick: number | null;
    /** The event that said it, an index into the plan log. */
    saidAt: number;
    by: string | null;
    /** The kills the master asked for; null when only the gem has spoken and nothing before it is known. */
    total: number | null;
    /** Kills since it was said; null when the rises do not add up to the XP gained. */
    kills: number | null;
    left: number | null;
    /** Slayer XP since it was said. */
    xp: number | null;
}

const taskOf = (x: unknown): SlayerTask | null => {
    const o = obj(x);
    return o && typeof o.key === 'string' && typeof o.left === 'number' ? (o as unknown as SlayerTask) : null;
};
const ASSIGNED = /(\w+) assigned: kill/;

export function taskNow(input: NowInput): TaskNow {
    const { events, seen } = input;
    let task: SlayerTask | null | undefined;
    let saidTick: number | null = null;
    let saidAt = -1;
    let by: string | null = null;
    let gains: number[] = [];
    let selectAt = -1;
    events.forEach((e, i) => {
        if (e.type === 'slayer') {
            task = e.task === undefined ? undefined : taskOf(e.task);
            saidTick = num(e.tick);
            saidAt = i;
            by = e.event === 'assigned' ? masterOf(input) : null;
            gains = [];
        } else if (e.type === 'select') {
            selectAt = i;
            if (!task) return;
            // every rise up to this choice
            gains = gainsRead(e, task) ?? gains;
        } else if (e.type === 'phase-end') {
            const said = ASSIGNED.exec(str(e.reason) ?? '');
            if (said && task) by = said[1]!;
        }
    });
    if (!task) return { task, saidTick, saidAt, by, total: null, kills: null, left: null, xp: null };
    const from: SlayerTask = task;

    // The rises since that choice are those of the phase it started, once the recording read is that phase's. A task said within the
    // phase has none before it was said.
    const own = seen && input.phase !== null && input.seenOf === input.phase.runId;
    const within = saidAt > selectAt;
    const fresh = (own ? seen.rises : []).filter(
        r => r.skill === 'Slayer' && (!within || saidTick === null || r.tick > saidTick),
    );
    const all = [...gains, ...fresh.map(r => r.xp)];

    const xpNow = seen?.xp.Slayer;
    const gained = xpNow !== undefined && from.xp !== undefined ? xpNow - from.xp : null;
    const agrees = gained !== null && all.reduce((a, b) => a + b, 0) === gained;
    const kills = agrees ? killsSince({ ...from, gains: all }, killXp(from.key) ?? Infinity) : null;
    const before = input.taskBefore?.key === from.key && input.taskBefore.count >= from.left ? input.taskBefore : null;
    return {
        task: from,
        saidTick,
        saidAt,
        by: by ?? before?.by ?? null,
        total: from.count > 0 ? from.count : (before?.count ?? null),
        kills,
        // Never under one: the game says when the last is dead, and until then one is left.
        left: kills === null ? null : Math.max(1, from.left - kills),
        xp: gained,
    };
}

const masterOf = (input: NowInput): string | null =>
    input.phase?.task === 'slayer-master' ? str(input.phase.params.master) : null;

/** Where the ticks of the task went, by its finished phases. */
export interface TaskTrips {
    /** Ticks in fights and out of them. */
    fighting: number;
    other: number;
    /** Walks to the bank after the first fight. */
    foodTrips: number;
    /** The event that ended the last of them, an index into the plan log; -1 before the first. */
    lastTrip: number;
}

export function tripsOf({ events, walked }: Pick<NowInput, 'events' | 'walked'>, saidAt: number): TaskTrips {
    const out: TaskTrips = { fighting: 0, other: 0, foodTrips: 0, lastTrip: -1 };
    // The task is said within a phase, whose ticks before that are not its.
    let since = num(events[saidAt]?.tick);
    for (const [i, e] of events.entries()) {
        if (i <= saidAt || e.type !== 'phase-end') continue;
        const all = num(e.ticks) ?? 0;
        const ticks = since === null ? all : Math.min(all, Math.max(0, (num(e.tick) ?? since) - since));
        since = null;
        const phase = String(e.phase);
        // A fight's run begins with the walk to its spot.
        const walk = FIGHTS.has(phase) ? Math.min(ticks, walked[String(e.runId)] ?? 0) : ticks;
        out.fighting += ticks - walk;
        out.other += walk;
        if (phase === 'restock' && out.fighting > 0) {
            out.foodTrips++;
            out.lastTrip = i;
        }
    }
    return out;
}
/** The rises a choice of the plan read for the task; null where it did not read it. */
function gainsRead(select: NowEvent, task: SlayerTask): number[] | null {
    for (const read of Object.values(obj(select.reads) ?? {})) {
        const seen = taskOf(obj(read)?.slayer);
        if (seen && seen.key === task.key && seen.xp === task.xp) return seen.gains ?? [];
    }
    return null;
}
/** The kills of the loads eaten up: those before the last food trip was over. The load it fights on now is not. */
function killsByTrip(events: readonly NowEvent[], task: SlayerTask, lastTrip: number): number | null {
    if (lastTrip < 0) return null;
    for (const e of events.slice(0, lastTrip).toReversed()) {
        const gains = e.type === 'select' ? gainsRead(e, task) : null;
        if (gains) return killsSince({ ...task, gains }, killXp(task.key) ?? Infinity);
    }
    return null;
}
/** A task that spends less of its time in fights is held up by its trips. */
const FIGHTING_SHARE = 0.5;
const FIGHTS = new Set(['fight', 'fight-sparse', 'finish']);

/** What each phase of the Slayer plans does, for a person to read; `{monster}`, `{bank}` and `{master}` are filled in. */
const DOING: Readonly<Record<string, string>> = {
    'slayer-check': 'Asking the Enchanted gem which task it has',
    'slayer-gem': 'Buying an Enchanted gem',
    'gem-coins': 'Fetching coins for an Enchanted gem',
    'slayer-assign': 'Asking {master} for the next task',
    reroll: 'Having Turael swap the task for an easier one',
    fight: 'Fighting',
    'fight-sparse': 'Fighting',
    finish: 'Killing the one still on it before it leaves',
    'walk-out': 'Walking out for food',
    restock: 'Fetching food and runes at the bank',
    via: 'Walking to the {monster}',
    'sail-in': 'Taking the ship to the {monster}',
    'sail-home': 'Taking the ship back to the mainland',
    disembark: 'Stepping off the ship',
    'leave-cast': 'Teleporting away from the fight',
    'cast-out': 'Teleporting out',
    'leave-zanaris': 'Leaving Zanaris',
    'wield-dramen': 'Wielding the Dramen staff to enter Zanaris',
    regear: 'Putting its own weapon back on',
    flee: 'Getting away from a fight it is losing',
    'rest-lost': 'Resting after a lost fight',
    settle: 'Waiting for the fight to die down',
    'eat-up': 'Eating before the way on',
    antidote: 'Drinking an antidote',
    drink: 'Drinking a potion',
    'potion-brew': 'Making potions',
    'potion-kit': 'Fetching potions',
    topup: 'Fetching what is missing at the bank',
    altar: 'Praying at an altar for Prayer points',
    'buy-room': 'Making room to buy Slayer gear',
    'gear-coins': 'Fetching coins for Slayer gear',
    'gear-buy': 'Buying the Slayer gear this monster needs',
};
/** The ways in and out that a spot's phases are named after. */
const WAYS: readonly [RegExp, string][] = [
    [/^(tower|morytania|leave-paterdomus)/, 'On the way through Morytania'],
    [/^key-|^leave-cell/, 'Fetching the Dusty key'],
    [/ladder|^rope|entry/, 'Going in or out of the dungeon'],
];

/** The place the walk of the phase goes to. */
function goingTo(input: NowInput): string | null {
    const to = obj(input.phase?.params.to) ?? obj(input.phase?.params.area) ?? obj(input.phase?.params.at);
    const x = num(to?.x);
    const z = num(to?.z);
    return x === null || z === null ? null : input.placeAt(x, z);
}

function doing(input: NowInput, monster: string, task: SlayerTask | null | undefined): string {
    const phase = input.phase?.name;
    if (!phase) return 'Choosing what to do next';
    if (FIGHTS.has(phase) && phase !== 'finish') {
        const step = input.phase!.events.findLast(e => e.type === 'step')?.step;
        return step === 'return-to-area' ? `Walking to the ${monster}` : `Fighting the ${monster}`;
    }
    const place = goingTo(input);
    if (phase === 'walk-out')
        return task
            ? `Food is low: walking out to the bank${place ? ` in ${place}` : ''}`
            : 'Walking out, the task is done';
    if (phase === 'restock') return `Fetching food and runes at the bank${place ? ` in ${place}` : ''}`;
    const said = DOING[phase] ?? WAYS.find(([re]) => re.test(phase))?.[1] ?? 'On the way';
    return said.replace('{monster}', monster).replace('{master}', masterOf(input) ?? 'the master');
}

/** The spot the bot fights the task at: the one its last fight was at, else the kind's only one. */
function spotOf(input: NowInput, key: string): SlayerSpotAbout | null {
    const spots = (input.about?.spots ?? []).filter(s => s.key === key);
    const area = FIGHTS.has(input.phase?.name ?? '') ? obj(input.phase?.params.area) : null;
    return spots.find(s => s.x === area?.x && s.z === area?.z) ?? (spots.length === 1 ? spots[0]! : null);
}

/** The kinds the plan keeps more food at below a combat level (rules.ts `baseFood`), which no log says. */
const BY_COMBAT_LEVEL = new Set(['hill giants']);
/**
 * The food a fight is left at, as rules.ts `leaveFood` works it out; null where it hangs on something the page can't know. It hangs on
 * the prayer flicked, which only a running fight tells, and for a hurt bot on a dangerous way still to walk. (A poisoned bot keeps up
 * to 4; no log says so.)
 */
function foodFloor({ phase, foods }: NowInput, seen: Seen, spot: SlayerSpotAbout): number | null {
    if (BY_COMBAT_LEVEL.has(spot.key)) return null;
    if (spot.swarm) {
        // Of several kinds it hangs on which are eaten first.
        const kinds = foods.filter(name => (seen.pack[name] ?? 0) > 0);
        return kinds.length === 1 ? reserveFood(spot.food, foodHeal(kinds[0]!)) : null;
    }
    const there = Math.max(Math.abs(seen.x - spot.x), Math.abs(seen.z - spot.z)) <= spot.radius;
    const fighting = there && phase !== null && FIGHTS.has(phase.name);
    if (!fighting) return spot.reserve && !spot.way ? spot.food : null;
    const flicked = typeof phase.params.flick === 'string';
    const spared = flicked && !spot.reserve && !spot.ladder && seen.hp >= HALE_HP_SHARE * seen.maxHp;
    const least = fightFood(spot.food, { reserve: spot.reserve, flicked });
    if (spared) return Math.min(least, HALE_FOOD);
    return spot.way === 'ahead' ? null : least;
}

function foodFacts(input: NowInput, spot: SlayerSpotAbout | null): { facts: NowFact[]; next: string | null } {
    const { seen } = input;
    if (!seen || !input.foods.length) return { facts: [], next: null };
    const left = input.foods.reduce((n, name) => n + (seen.pack[name] ?? 0), 0);
    const facts: NowFact[] = [{ label: 'Food left', value: count(left) }];
    const floor = spot && foodFloor(input, seen, spot);
    if (floor === null) return { facts: [...facts, { label: 'Goes for more', value: '—' }], next: null };
    facts.push({ label: 'Goes for more', value: `under ${floor}` });
    return { facts, next: `Goes for food with fewer than ${floor} left` };
}

export function slayerNow(input: NowInput, basics: Now): Now {
    const t = taskNow(input);
    const level = input.seen?.levels.Slayer;
    const kind = 'Slayer';
    if (!t.task) {
        const title = t.task === null ? 'Getting a new Slayer task' : 'Slayer';
        return { ...basics, title, kind, doing: doing(input, 'monster', t.task), count: null, pace: null };
    }
    const { task } = t;
    const spot = spotOf(input, task.key);
    const name = task.name.replace(/\b[a-z]/g, c => c.toUpperCase());
    const trips = tripsOf(input, t.saidAt);
    const ticks = ticksSince(input, t.saidAt) ?? 0;
    const pace = slayerPace({
        key: task.key,
        by: t.by,
        total: t.total,
        xp: t.xp,
        ticks,
        prayerDone: (input.seen?.levels.Prayer ?? 0) >= 99,
    });
    const food = foodFacts(input, spot);
    const facts = [...food.facts];

    // The running fight counts: its ticks are in no finished phase yet.
    const openTicks = Math.max(0, ticks - trips.fighting - trips.other);
    const inFight = FIGHTS.has(input.phase?.name ?? '') && input.phase!.open;
    const fighting =
        trips.fighting + (inFight ? Math.max(0, openTicks - (input.walked[input.phase!.runId ?? ''] ?? 0)) : 0);
    const share = fighting > 0 && ticks > 0 ? Math.min(1, fighting / ticks) : null;
    const idle = pace?.early === false && share !== null && share < FIGHTING_SHARE;
    facts.push({
        label: 'Time fighting',
        value: share === null ? '—' : `${Math.round(100 * share)}%`,
        ...(idle && { tone: 'bad' as const }),
    });
    const byTrip = t.kills === null ? null : killsByTrip(input.events, task, trips.lastTrip);
    // Always both tiles, so the ones after them keep their place.
    facts.push(
        { label: 'Food trips', value: String(trips.foodTrips) },
        {
            label: 'Kills a trip',
            value: byTrip === null ? '—' : rate(byTrip / trips.foodTrips),
        },
    );
    if (level !== undefined) facts.push({ label: 'Slayer level', value: `${level} of 99` });

    const alarms: string[] = [];
    if (pace?.slow && pace.expected !== null)
        alarms.push(`Slow: ${rate(pace.real)} Slayer XP a tick, ${rate(pace.expected)} ${pace.basis}`);
    if (idle)
        alarms.push(
            `Only ${Math.round(100 * share)}% of the time goes on fighting` +
                (trips.foodTrips > 1 ? `: ${plural(trips.foodTrips, 'food trip')} so far` : ''),
        );
    if (pace?.poor && pace.expected !== null)
        alarms.push(
            `This monster is planned at ${rate(pace.expected)} Slayer XP a tick, ` +
                `${t.by === 'Turael' ? "Turael's tasks" : 'all tasks together'} at ${rate(pace.poor.average)}`,
        );
    const done = t.total !== null && t.left !== null ? t.total - t.left : t.kills;
    return {
        ...basics,
        title: name,
        kind: t.by ? `Slayer task from ${t.by}` : 'Slayer task',
        doing: doing(input, name, task),
        count:
            done === null ? null : { unit: 'kills', done, total: t.total ?? (t.left === null ? null : done + t.left) },
        // The gem speaks after a restart: the ticks before that are another run's.
        pace: pace && t.task.count === 0 ? { ...pace, unit: `${pace.unit} since the restart` } : pace,
        facts,
        next: food.next,
        alarms: [...alarms, ...basics.alarms],
    };
}
