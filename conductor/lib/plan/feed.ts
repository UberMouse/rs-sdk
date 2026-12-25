// Healing up at the bank the bot stands at, before a phase that would rest there or set out hurt (lib/vitals.ts says what to
// do). Helper runs of the `bank` and `eat` tasks, a step at a time, the plan asked again after each; the phase is then chosen
// anew. Only in a plan that says `healAtBank`, and never a walk: from anywhere else, or with a bank nobody has seen,
// everything stays with the low-HP guard. A fetch it would do hurt and with no food to spare waits until it has rested.
import type { BotWorldState } from '../../../sdk/types';
import { bankBeside } from '../../actions/bank';
import bankTask from '../../tasks/bank';
import eatTask from '../../tasks/eat';
import waitTask from '../../tasks/wait';
import { BANK_STAND_RADIUS } from '../banks';
import { type Area, inArea } from '../area';
import { embattled, poisonHit } from '../calm';
import { FOODS, reservedFood } from '../food';
import { ableOf, pattern } from '../intents';
import { findFood } from '../interrupts';
import { type Phase, phase, type PlanNeed, type PlanView } from '../plan';
import { isLowHp } from '../threat';
import { INVENTORY_SLOTS } from '../util';
import { type Body, type Counts, healStep, nearDeath, type Step, TARGET_FRACTION } from '../vitals';
import { endApart, runPhase } from './phase-run';
import { paramsNow } from './room';
import { bankRecord, observe, type PlanRun, stateOrNull } from './run';
import { viewOf } from './view';

/** The name its runs have in the plan's log; no summary, as the kit fetch has none. */
export const HEAL_PHASE = 'heal';
/** Helper runs one healing takes at most: a kind of food takes two, and a full pack one a bite. */
const MAX_RUNS = 12;

/** The plan's `--until` stops, for one helper run. */
interface Stop {
    now: () => number;
    planStop(s: BotWorldState): string | null;
}

function packCounts(s: BotWorldState): Counts {
    const counts = new Map<string, number>();
    for (const i of s.inventory) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
    return counts;
}

/** `s` as the core reads it, with the bank as open to it. The bank record holds what was last seen open, corrected by every opening and withdrawal. */
export function bodyOf(s: BotWorldState, bank: Counts | null): Body {
    return {
        hp: s.player?.hp ?? 0,
        maxHp: s.player?.maxHp ?? 0,
        pack: packCounts(s),
        bank,
        freeSlots: INVENTORY_SLOTS - s.inventory.length,
        // The `eat` task waits for each bite of its own, and the runner reads a phase's last effects before it selects.
        bitePending: false,
        poisonHit: poisonHit(s),
        embattled: embattled(s),
    };
}

interface Larder {
    /** What must be left, pack and bank together. */
    reserve: Counts;
    /** Some of it is what the plan needs. */
    isNeeded: boolean;
    /** There is food over it. */
    isOver: boolean;
}

/** The food the plan asks for: at its start, and of what heals it. */
function needsOf({ def: { healAtBank, bankNeeds = [] } }: PlanRun, v: PlanView): PlanNeed[] {
    const leave = typeof healAtBank === 'object' ? healAtBank.leave : [];
    return [
        ...bankNeeds.filter(n => !n.optional && (!n.when || n.when(v))),
        ...(typeof leave === 'function' ? leave(v) : leave),
    ];
}

/**
 * Food that must be left, pack and bank together: Death Plateau's Trout, and what the plan needs, so that healing is never why
 * the plan, or a restart of it, is refused. Of a need already short all is left: the plan may go on with fewer than it asks
 * for at its start (agility-99 with 10 of 20), and healing below that would end it.
 */
export function larderOf(run: PlanRun, s: BotWorldState, { pack, bank }: Body): Larder {
    const v = viewOf(run, s);
    const had = new Map<string, number>();
    for (const [name, count] of [...pack, ...(bank ?? [])])
        if (FOODS.includes(name)) had.set(name, (had.get(name) ?? 0) + count);
    // Tenzing's Trout feed nobody: they count toward no need.
    const trout = Math.min(had.get('Trout') ?? 0, reservedFood(v, 'Trout'));
    had.set('Trout', (had.get('Trout') ?? 0) - trout);
    const reserve = new Map<string, number>();
    for (const need of needsOf(run, v)) {
        const re = pattern(need.item, ableOf(s));
        const kinds = [...had].filter(([name, count]) => count > 0 && re.test(name));
        const surplus = Math.max(0, kinds.reduce((n, [, count]) => n + count, 0) - (need.count ?? 1));
        for (const [name, count] of kinds) reserve.set(name, Math.max(reserve.get(name) ?? 0, count - surplus));
    }
    const isNeeded = reserve.size > 0;
    const isOver = [...had].some(([name, count]) => count > (reserve.get(name) ?? 0));
    reserve.set('Trout', (reserve.get('Trout') ?? 0) + trout);
    return { reserve, isNeeded, isOver };
}

/** Where a `bank` phase that withdraws does it: at the bank the bot stands at, or after a walk; null for any other phase. */
function fetchOf(s: BotWorldState, { withdraw, kit, area }: Fetch) {
    if (![withdraw, kit].some(l => Array.isArray(l) && l.length > 0)) return null;
    const { worldX, worldZ, level } = s.player!;
    const near = inArea(area, { x: worldX, z: worldZ }) && (area?.level ?? level) === level;
    return near && bankBeside(s, BANK_STAND_RADIUS) ? 'here' : 'away';
}
/** What is read of the params of a phase that may be a `bank` one. */
interface Fetch {
    withdraw?: unknown;
    kit?: unknown;
    toRead?: unknown;
    area?: Area;
}

/**
 * Whether the bot rests before a fetch it could only do hurt: on the walk to another bank the low-HP guard stands down, and of
 * a load that is only what the plan needs the guard eats as soon as it is in the pack. A bot away from any bank rests so only
 * near death, in a plan that heals from there on (a restart on the way from the respawn point).
 */
function restsBefore(run: PlanRun, s: BotWorldState, fetch: 'here' | 'away', body: Body, larder: Larder): boolean {
    if (!isLowHp(s) || body.embattled || body.poisonHit > 0 || isDying(s, body) || findFood(s)) return false;
    if (fetch === 'here') return larder.isNeeded && !larder.isOver;
    return bankBeside(s, BANK_STAND_RADIUS) || (typeof run.def.healAtBank === 'object' && nearDeath(body));
}

/**
 * Near death and losing Hitpoints: a plan short of food is better than a dead bot. A hit still on record counts as poison does,
 * which after a login no message tells, and only its hits show (lib/poison.ts).
 */
const isDying = (s: BotWorldState, body: Body) =>
    nearDeath(body) && (body.poisonHit > 0 || s.combatEvents.some(e => e.type === 'damage_taken' && e.damage > 0));

/** Opens the bank the bot stands at and moves nothing. */
const readsBank = (s: BotWorldState): Phase =>
    phase(bankTask, { toRead: true, depositAllExcept: s.inventory.map(i => i.name) }, { name: HEAL_PHASE });

/** The run that does `step`. All that was taken of a food is eaten in one, but a bite at a time of one the pack had before. */
function runOf(step: Extract<Step, { name: string }>, body: Body, begun: Counts, reserve: Counts): Phase {
    const { hp, maxHp } = body;
    if (step.do === 'withdraw') {
        // The record may be old: what must stay is kept back from what the open bank lists. A piece the pack had before and
        // gets back stays too, there.
        const held = body.pack.get(step.name) ?? 0;
        const leave = (reserve.get(step.name) ?? 0) - Math.max(held, begun.get(step.name) ?? 0);
        const withdraw = [{ item: step.name, count: step.count, upTo: true, ...(leave > 0 && { leave }) }];
        return phase(bankTask, { withdraw, toEat: true }, { name: HEAL_PHASE });
    }
    const to = begun.has(step.name) ? Math.min(TARGET_FRACTION, (hp + 1) / maxHp) : TARGET_FRACTION;
    return phase(eatTask, { food: step.name, to: Math.max(0.1, to), beforeGuard: true }, { name: HEAL_PHASE });
}

/**
 * Heals up before `chosen` when the plan lets it and the core has a better way than the guard's, or rests first where the
 * fetch it is cannot wait for that; whether it ran anything, and the plan must choose again. Once between two phase runs, so a
 * healing that comes to nothing goes on as without it.
 */
export async function healUp(run: PlanRun, chosen: Phase, stopOf: (helper: Phase) => Stop): Promise<boolean> {
    const { healAtBank } = run.def;
    const first = stateOrNull(run);
    if (!healAtBank || !first?.player || !isLowHp(first)) return false;
    if (run.healedAt === run.loops || run.holdsDialog) return false;
    const params: Fetch = chosen.task.name === bankTask.name ? paramsNow(chosen, viewOf(run, first)) : {};
    if (params.toRead === true) return false;
    const fetch = fetchOf(first, params);
    // At this bank it may bring the food itself: only a plan that must not eat into it heals first.
    if (fetch === 'here' && !needsOf(run, viewOf(run, first)).length) return false;

    const openBody = (s: BotWorldState) => bodyOf(s, bankBeside(s, BANK_STAND_RADIUS) ? run.bankSeen.counts() : null);
    let begun: Counts | null = null;
    let pressed = false;
    const play = async (helper: Phase, state: BotWorldState): Promise<boolean> => {
        const stop = stopOf(helper);
        let stopped = false;
        const externalStop = (s: BotWorldState) => {
            const reason = stop.planStop(observe(run, s));
            stopped = reason !== null;
            return reason;
        };
        const ended = await runPhase(
            run,
            helper,
            { params: () => helper.params, state },
            // A fight is the next phase's at once: waited out here, it is lost with the food at hand.
            { now: stop.now, externalStop, handsOver: () => true },
        );
        endApart(run, HEAL_PHASE, ended);
        run.healedAt = run.loops;
        return !stopped && ended.result.status === 'done';
    };
    // Poisoned with no food on it, the low-HP guard ends any phase but a fetch at once, and the epilogue eats what was spared.
    const isPressed = (s: BotWorldState, body: Body) =>
        isDying(s, body) || (!fetch && body.poisonHit > 0 && !findFood(s));
    const below = healAtBank === true ? 1 : (healAtBank.below ?? 1);
    const heals = fetch === 'here' || first.player.hp < first.player.maxHp * below || isPressed(first, openBody(first));
    for (let runs = 0; runs < MAX_RUNS; runs++) {
        const s = stateOrNull(run);
        if (!s?.player) break;
        const body = openBody(s);
        const isRead =
            fetch === 'here'
                ? run.bankOpened
                : !!body.bank || !(nearDeath(body) || isPressed(s, body)) || !!findFood(s);
        if (!isRead && !body.embattled && bankBeside(s, BANK_STAND_RADIUS)) {
            if (!(await play(readsBank(s), s))) break;
            continue;
        }
        const larder = larderOf(run, s, body);
        if (fetch === 'here' && !larder.isNeeded) break;
        pressed ||= isPressed(s, body);
        let reserve = larder.reserve;
        // The pack's own food is the next phase's: it goes only as the guard would have it.
        const stepWith = (leave: Counts): Step =>
            heals ? healStep(body, { reserve: leave, keepPack: true }, begun) : { do: 'go' };
        let step = stepWith(reserve);
        // Pressed, what the plan needs goes too, once nothing over it is left to eat.
        if (pressed && step.do === 'today') step = stepWith((reserve = new Map()));
        if (step.do === 'eat' || step.do === 'withdraw') {
            if (!begun) {
                run.ran.add('healed at the bank');
                run.say(`${body.hp}/${body.maxHp} HP at a bank before ${chosen.name}: healing up`);
                run.emit({ type: 'heal', phase: chosen.name, hp: body.hp, maxHp: body.maxHp, bank: bankRecord(run) });
            }
            begun ??= body.pack;
            if (await play(runOf(step, body, begun, reserve), s)) continue;
            break;
        }
        if (begun) run.say(`healed to ${body.hp}/${body.maxHp}${step.do === 'today' ? `: ${step.why}` : ''}`);
        if (!fetch || !restsBefore(run, s, fetch, body, larder)) break;
        run.ran.add('rested before a fetch');
        run.say(`${body.hp}/${body.maxHp} HP and no food to spare before ${chosen.name}: resting first`);
        // The low-HP guard rests in it, and it ends once that is through.
        await play(phase(waitTask, { ticks: 1 }, { name: HEAL_PHASE }), s);
        break;
    }
    return run.healedAt === run.loops;
}
