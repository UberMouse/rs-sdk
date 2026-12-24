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
import type { Area } from '../area';
import { embattled, poisonHit } from '../calm';
import { foodHeal, reservedFood } from '../food';
import { ableOf, pattern } from '../intents';
import { findFood } from '../interrupts';
import { type Phase, phase } from '../plan';
import { isLowHp, LOW_HP_FRACTION } from '../threat';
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

/** `s` as the core reads it. The bank record holds what was last seen open, corrected by every opening and withdrawal. */
function bodyOf(run: PlanRun, s: BotWorldState): Body {
    return {
        hp: s.player?.hp ?? 0,
        maxHp: s.player?.maxHp ?? 0,
        pack: packCounts(s),
        bank: bankBeside(s, BANK_STAND_RADIUS) ? run.bankSeen.counts() : null,
        freeSlots: INVENTORY_SLOTS - s.inventory.length,
        // The `eat` task waits for each bite of its own, and the runner reads a phase's last effects before it selects.
        bitePending: false,
        poisonHit: poisonHit(s),
        embattled: embattled(s),
    };
}

/** What is owned and must be left (`reserve`), and how many pieces of the food the plan needs there are over that. */
interface Larder {
    reserve: Counts;
    spare: number;
}

/**
 * Food that must be left, pack and bank together: Death Plateau's Trout, and what the plan needs, so that healing is never why
 * the plan, or a restart of it, is refused. Of a need already short all is left: the plan may go on with fewer than it asks
 * for at its start (agility-99 with 10 of 20), and healing below that would end it.
 */
function larderOf(run: PlanRun, s: BotWorldState, { pack, bank }: Body): Larder {
    const { healAtBank, bankNeeds = [] } = run.def;
    const v = viewOf(run, s);
    const had = new Map([...pack].filter(([name]) => foodHeal(name) > 0));
    for (const [name, count] of bank ?? []) if (foodHeal(name) > 0) had.set(name, (had.get(name) ?? 0) + count);
    // Tenzing's Trout feed nobody: they count toward no need.
    const trout = Math.min(had.get('Trout') ?? 0, reservedFood(v, 'Trout'));
    if (trout > 0) had.set('Trout', had.get('Trout')! - trout);
    const reserve = new Map<string, number>();
    const leave = typeof healAtBank === 'object' ? healAtBank.leave : [];
    let spare = Infinity;
    for (const need of [...bankNeeds.filter(n => !n.optional), ...(typeof leave === 'function' ? leave(v) : leave)]) {
        const re = pattern(need.item, ableOf(s));
        const kinds = [...had].filter(([name, count]) => count > 0 && re.test(name));
        if (!kinds.length) continue;
        const surplus = Math.max(0, kinds.reduce((n, [, count]) => n + count, 0) - (need.count ?? 1));
        spare = Math.min(spare, surplus);
        for (const [name, count] of kinds) reserve.set(name, Math.max(reserve.get(name) ?? 0, count - surplus));
    }
    if (trout > 0) reserve.set('Trout', (reserve.get('Trout') ?? 0) + trout);
    return { reserve, spare };
}

/** Where a `bank` phase that withdraws does it: at the bank the bot stands at, or after a walk; null for any other phase. */
function fetchOf(s: BotWorldState, { withdraw, kit, area }: Fetch) {
    if (![withdraw, kit].some(l => Array.isArray(l) && l.length > 0)) return null;
    const { worldX, worldZ, level } = s.player!;
    const near =
        !area ||
        (Math.max(Math.abs(worldX - area.x), Math.abs(worldZ - area.z)) <= area.radius &&
            (area.level === undefined || area.level === level));
    return near && bankBeside(s, BANK_STAND_RADIUS) ? 'here' : 'away';
}
/** What is read of the params of a phase that may be a `bank` one. */
interface Fetch {
    withdraw?: unknown;
    kit?: unknown;
    toRead?: unknown;
    area?: Area;
}

/** Hitpoints a piece of the food that counts heals at the least (lib/food.ts). */
const PIECE_HEALS = 7;
/** The low-HP guard would take no food the plan needs, were the food over it in the pack. */
const isPlenty = ({ hp, maxHp }: Body, { spare }: Larder) => spare * PIECE_HEALS >= maxHp * LOW_HP_FRACTION - hp;

/**
 * Whether the bot rests before a fetch it could only do hurt: on the walk to another bank the low-HP guard stands down, and of
 * a load that is only what the plan needs the guard eats as soon as it is in the pack. A bot away from any bank rests so only
 * near death, in a plan that heals from there on (a restart on the way from the respawn point).
 */
function restsBefore(run: PlanRun, s: BotWorldState, fetch: 'here' | 'away', body: Body, larder: Larder): boolean {
    if (!isLowHp(s) || body.embattled || body.poisonHit > 0 || isDying(s, body) || findFood(s)) return false;
    if (fetch === 'here') return !isPlenty(body, larder);
    return bankBeside(s, BANK_STAND_RADIUS) || (typeof run.def.healAtBank === 'object' && nearDeath(body));
}

/**
 * Near death and losing Hitpoints: a plan short of food is better than a dead bot. A hit still on record counts as poison does,
 * which after a login no message tells and three hits must show (lib/poison.ts).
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
        // The record may be old: what must stay is kept back from what the open bank lists.
        const leave = (reserve.get(step.name) ?? 0) - (body.pack.get(step.name) ?? 0);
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
    // It may bring the food.
    const start = bodyOf(run, first);
    if (fetch === 'here' && isPlenty(start, larderOf(run, first, start))) return false;

    let begun: Counts | null = null;
    let spares = true;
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
    const isHungry = healAtBank === true || start.hp < start.maxHp * (healAtBank.below ?? 1);
    for (let runs = isHungry ? MAX_RUNS : 0; runs > 0; runs--) {
        const s = stateOrNull(run);
        if (!s) break;
        const body = bodyOf(run, s);
        if (!body.bank && !body.embattled && nearDeath(body) && !findFood(s) && bankBeside(s, BANK_STAND_RADIUS)) {
            if (!(await play(readsBank(s), s))) return true;
            continue;
        }
        spares &&= !isDying(s, body);
        const reserve: Counts = spares ? larderOf(run, s, body).reserve : new Map();
        // The pack's own food is the next phase's: it goes only as the guard would have it.
        const step = healStep(body, { reserve, keepPack: true }, begun);
        if (step.do === 'go' || step.do === 'today') {
            if (begun) run.say(`healed to ${body.hp}/${body.maxHp}${step.do === 'today' ? `: ${step.why}` : ''}`);
            break;
        }
        if (!begun) {
            run.ran.add('healed at the bank');
            run.say(`${body.hp}/${body.maxHp} HP at a bank before ${chosen.name}: healing up`);
            run.emit({ type: 'heal', phase: chosen.name, hp: body.hp, maxHp: body.maxHp, bank: bankRecord(run) });
        }
        begun ??= body.pack;
        if (!(await play(runOf(step, body, begun, reserve), s))) return true;
    }
    const s = stateOrNull(run);
    const ranAny = () => run.healedAt === run.loops;
    if (!fetch || !s?.player) return ranAny();
    const body = bodyOf(run, s);
    if (!restsBefore(run, s, fetch, body, larderOf(run, s, body))) return ranAny();
    run.ran.add('rested before a fetch');
    run.say(`${body.hp}/${body.maxHp} HP and no food to spare before ${chosen.name}: resting first`);
    // The low-HP guard rests in it, and it ends once that is through.
    await play(phase(waitTask, { ticks: 1 }, { name: HEAL_PHASE }), s);
    return true;
}
