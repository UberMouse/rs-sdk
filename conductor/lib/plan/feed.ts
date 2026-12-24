// Healing up at the bank the bot stands at, before a phase that would rest there or set out hurt (lib/vitals.ts says what to
// do). Helper runs of the `bank` and `eat` tasks, a step at a time, the plan asked again after each; the phase is then chosen
// anew. Only in a plan that says `healAtBank`, and never a walk: from anywhere else, or with a bank nobody has seen,
// everything stays with the low-HP guard.
import type { BotWorldState } from '../../../sdk/types';
import { bankBeside } from '../../actions/bank';
import bankTask from '../../tasks/bank';
import eatTask from '../../tasks/eat';
import { BANK_STAND_RADIUS } from '../banks';
import { endangered } from '../epilogue';
import { reservedFood } from '../food';
import { recentlyHit } from '../interrupts';
import { type Phase, phase } from '../plan';
import { POISON_MAX_HIT, poisonedAt, poisonOnly } from '../poison';
import { INVENTORY_SLOTS } from '../util';
import { type Body, type Counts, healStep, type Step, TARGET_FRACTION } from '../vitals';
import { endApart, runPhase } from './phase-run';
import { bankRecord, type PlanRun, stateOrNull } from './run';
import { viewOf } from './view';

/** The name its runs have in the plan's log; no summary, as the kit fetch has none. */
export const HEAL_PHASE = 'heal';
/** Helper runs one healing takes at most: a kind of food takes two, and a full pack one a bite. */
const MAX_RUNS = 12;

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
        poisonHit: poisonedAt(s) === null ? 0 : POISON_MAX_HIT,
        embattled: endangered(s) || (recentlyHit(s) && !poisonOnly(s)),
    };
}

/** The run that does `step`. All that was taken of a food is eaten in one, but a bite at a time of one the pack had before. */
function runOf(step: Extract<Step, { name: string }>, { hp, maxHp }: Body, begun: Counts): Phase {
    if (step.do === 'withdraw') {
        const withdraw = [{ item: step.name, count: step.count, upTo: true }];
        return phase(bankTask, { withdraw, toEat: true }, { name: HEAL_PHASE });
    }
    const to = begun.has(step.name) ? Math.min(TARGET_FRACTION, (hp + 1) / maxHp) : TARGET_FRACTION;
    return phase(eatTask, { food: step.name, to: Math.max(0.1, to) }, { name: HEAL_PHASE });
}

/**
 * Heals up before `chosen` when the plan lets it and the core has a better way than the guard's; whether it ran anything, and
 * the plan must choose again. Once between two phase runs, so a healing that comes to nothing goes on as without it. A `bank`
 * phase goes first: it may bring the food, and opens the bank anyway.
 */
export async function healUp(run: PlanRun, chosen: Phase): Promise<boolean> {
    if (!run.def.healAtBank || run.healedAt === run.loops || run.holdsDialog || chosen.task.name === bankTask.name)
        return false;
    let begun: Counts | null = null;
    for (let runs = 0; runs < MAX_RUNS; runs++) {
        const s = stateOrNull(run);
        if (!s) break;
        const body = bodyOf(run, s);
        const reserve = new Map([['Trout', reservedFood(viewOf(run, s), 'Trout')]]);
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
        const helper = runOf(step, body, begun);
        const ended = await runPhase(run, helper, { params: () => helper.params, state: s }, { now: run.now });
        endApart(run, HEAL_PHASE, ended);
        run.healedAt = run.loops;
        if (ended.result.status !== 'done') break;
    }
    return begun !== null;
}
