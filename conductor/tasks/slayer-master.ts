import { z } from 'zod/v4';
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { cleanText, pageOf } from '../actions/dialog';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../actions/modal';
import {
    CONVERSE_MAX_TICKS,
    converse,
    PAGE_WAIT_TICKS,
    TALK_OPEN_TICKS,
    TALK_OPTION,
    type TalkProgress,
} from '../actions/talk';
import { log, type Op, send, wait } from '../core/op';
import { isAttacked, type TaskGuard } from '../lib/interrupts';
import { openConversation } from '../lib/preflight';
import { SLAYER_MASTER_NAMES, SLAYER_MASTERS, type SlayerEvent, slayerSaid, type SlayerMaster } from '../lib/slayer';
import { type At, walkToSpotSilentTicks, walkToSpotStep } from '../lib/spot';
import { failStreak, missingTargetStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { CastRuleSchema } from '../lib/cast-rule';

/** Failed walks or talks in a row before the task fails. */
const FAIL_LIMIT = 3;
const WALK_TOLERANCE = 3;
/** Choice pages one conversation may answer: the longest script (a first task) has four, the gem's a few more. */
const ANSWER_PASSES = 8;
/** The Enchanted gem in the pack. */
const GEM_NAME = /^enchanted gem$/i;
/** Ticks one choice click and the wait for its page take at most (talk.ts's page wait). */
const CHOICE_TICKS = 1 + PAGE_WAIT_TICKS;
const NO_NPC = missingTargetStreak('noMaster');
const TALK_FAILS = failStreak({ name: 'talkFails', limit: FAIL_LIMIT, worstTicks: TALK_OPEN_TICKS });
/** Worst case of walks failing in a row, as lib/spot.ts counts them. */
const WALK_SILENT = walkToSpotSilentTicks(FAIL_LIMIT);
const SILENT = [CONVERSE_MAX_TICKS + ANSWER_PASSES * CHOICE_TICKS, TALK_FAILS, NO_NPC, WALK_SILENT];

/** Combat levels below which Chaeldar and Duradel refuse to teach (slayer_master.rs2 slayer_master_eligible). */
export const MASTER_MIN_COMBAT: Partial<Record<SlayerMaster, number>> = { Chaeldar: 70, Duradel: 100 };

/**
 * The choices to take, most wanted first, per conversation. A page offers some of them; the first that matches an
 * option is clicked (a page matching none ends the run). The pages (slayer_master.rs2): the greeting offers "Who are
 * you?" only while the account never had a task, "I need another assignment." after; the first task goes through
 * "What's a slayer?", "Wow, can you teach me?" and "Okay, great!"; a master who finds the player too strong for him
 * asks whether to go on, and "No that's okay, I'll take a task from you." goes on.
 */
export const ASSIGN_CHOICES: readonly RegExp[] = [
    /^I need another assignment/i,
    /^Who are you\?/i,
    /^What's a slayer\?/i,
    /^Wow, can you teach me\?/i,
    /^No that's okay, I'll take a task from you/i,
    /^Okay, great!/i,
    // Turael with an unfinished task from another master offers a new one ("Yes, please." / "No, thanks."): declining
    // leaves the "still hunting" line as the outcome (task-active).
    /^No, thanks\./i,
];
/** Turael's offer to replace a task of another master's kind (slayer_master.rs2 slayer_master_assign): wanted only for a reroll. */
const REROLL_CHOICE = /^Yes, please\./i;
/** The gem (slayer_gem.rs2): ask how the task goes, then leave. */
export const GEM_CHOICES: readonly RegExp[] = [/^How am I doing so far\?/i, /^That's all thanks/i];

const Params = z.object({
    master: z
        .enum(SLAYER_MASTER_NAMES)
        .default('Vannaka')
        .describe(
            'The Slayer Master to ask (walked to in `assign` mode). Vannaka (Edgeville Dungeon) teaches anyone with no quest, Turael and Mazchna anyone; Chaeldar and Duradel refuse a low combat level and need quests to reach.',
        ),
    spells: CastRuleSchema.default(true).describe(
        'The walk to the master may cast a teleport the pack holds the runes for.',
    ),
    bankBeside: z
        .boolean()
        .default(false)
        .describe('A bank is in view: `check` does not rest at low HP with no food, as the food is at hand.'),
    mode: z
        .enum(['assign', 'check'])
        .default('assign')
        .describe(
            "`assign` walks to the master and asks for a new task. `check` reads the task from the Enchanted gem, wherever the bot is, to learn a task the plan did not see assigned (a restart, a lost count); the master's name then plays no part.",
        ),
    reroll: z
        .boolean()
        .default(false)
        .describe(
            "Only with `assign` and Turael: take the new task he offers in place of the current one, which another master gave and is not one of Turael's own kinds. Without it the offer is declined, and a task he would not replace ends `task-active`.",
        ),
    note: z
        .string()
        .optional()
        .describe(
            'A line written to the run log before the walk (a plan says why it asks, e.g. a skip decision). Changes nothing else.',
        ),
});
type SlayerParams = z.infer<typeof Params>;

interface SlayerMasterMemory {
    /** Tick the first talk or activation started; what the game said before it belongs to an earlier task. */
    startTick: number | null;
    /** The lines said since `startTick`, as noted at each choice page and at the end. */
    said: SlayerEvent[];
    /** The `note` line was logged. */
    noted: boolean;
}
type Ctx = TaskContext<SlayerParams, SlayerMasterMemory>;

/** Where to stand for the master: his tile, on his plane (the surface when he has none given). */
const masterAt = (ctx: Ctx): At | undefined => {
    if (ctx.params.mode !== 'assign') return undefined;
    const m: { x: number; z: number; plane?: number } = SLAYER_MASTERS[ctx.params.master];
    return { x: m.x, z: m.z, tolerance: WALK_TOLERANCE, ...(m.plane === undefined ? {} : { level: m.plane }) };
};

/** The master in view that can be talked to: the nearest reachable one by name. */
function findMaster(ctx: Ctx): NearbyNpc | undefined {
    const name = new RegExp(`^${ctx.params.master}$`, 'i');
    return ctx
        .state()
        .nearbyNpcs.filter(n => name.test(n.name) && n.reachable !== false && n.options.some(o => TALK_OPTION.test(o)))
        .sort((a, b) => a.distance - b.distance)[0];
}

/**
 * Notes what the game said since the run began (into `memory.said`, each distinct line once, in the order seen).
 * This keeps its own log, not a lib/slayer.ts slayerMemory, because the outcome needs the lines a memory ignores
 * (`still-hunting`, `too-weak`) and each one even when it repeats an earlier line's effect.
 */
function note(ctx: Ctx, s: BotWorldState = ctx.state()): void {
    const { memory } = ctx;
    if (memory.startTick === null) return;
    for (const said of slayerSaid(s)) {
        if (said.tick < memory.startTick) continue;
        const key = JSON.stringify(said.event);
        if (!memory.said.some(e => JSON.stringify(e) === key)) memory.said.push(said.event);
    }
}

type Answer = { ok: true } | { ok: false; message: string };

/**
 * Answers the open conversation: continue pages are clicked through (`converse` with no choices stops at the first
 * choice page, which is how a page is told apart), each choice page by the first of `prefer` an option matches.
 * Ends when the dialog closes; a page with no wanted option fails naming its options.
 */
function* answer(ctx: Ctx, prefer: readonly RegExp[]): Op<Answer> {
    const progress: TalkProgress = { answered: 0 };
    for (let pass = 0; ; pass++) {
        // the gem's chat is not a master's
        const npc = ctx.params.mode === 'assign' ? ctx.params.master : undefined;
        const r = yield* converse(ctx, [], progress, undefined, npc);
        note(ctx);
        if (r.ok) return { ok: true };
        // `unexpected-choice` is the stop at a choice page: the dialog is still open on it.
        if (r.reason !== 'unexpected-choice') return { ok: false, message: r.message };
        if (pass === ANSWER_PASSES)
            return { ok: false, message: `the conversation went past ${ANSWER_PASSES} choice pages` };
        const d = ctx.state().dialog;
        let pick: { index: number; text: string } | undefined;
        for (const want of prefer) {
            pick = d.options.find(o => want.test(cleanText(o.text)));
            if (pick) break;
        }
        if (!pick)
            return {
                ok: false,
                message: `no wanted option on the page: ${d.options.map(o => `"${cleanText(o.text)}"`).join(' | ')}`,
            };
        yield* log(`dialog: choosing "${cleanText(pick.text)}"`);
        const sent = yield* send({ type: 'clickDialogOption', optionIndex: pick.index, reason: 'dialog choice' });
        if (!sent.success) return { ok: false, message: sent.message };
        const page = pageOf(d);
        const w = yield* wait('dialog moved on', s => !s.dialog.isOpen || pageOf(s.dialog) !== page, PAGE_WAIT_TICKS);
        if (w.kind === 'timeout') return { ok: false, message: 'the dialog did not move on after a choice' };
    }
}

/** What the lines said since the run began make of the run. */
function outcome(ctx: Ctx): { done: string; code?: string } | { fail: string; code?: string } {
    const { master, mode } = ctx.params;
    const said = ctx.memory.said;
    // The gem's "no task" lines mean something only when the gem was asked: a master's conversation can show them
    // (a completion message arriving mid-talk) without having assigned anything.
    const types: SlayerEvent['type'][] =
        mode === 'check' ? ['gem', 'none', 'completed'] : ['assigned', 'still-hunting', 'too-weak'];
    const e = said.findLast(x => types.includes(x.type));
    const who = mode === 'check' ? 'the gem' : master;
    if (!e) return { fail: `${who} said nothing about a task` };
    switch (e.type) {
        case 'assigned':
            return { done: `${master} assigned: kill ${e.count} ${e.name}`, code: 'assigned' };
        case 'gem':
            return { done: `kill ${e.name}; ${e.left} left`, code: 'tasked' };
        case 'none':
        case 'completed':
            return { done: 'no task: get one from a master', code: 'no-task' };
        case 'still-hunting':
            return { fail: `${master} refuses a new task until the current one is finished`, code: 'task-active' };
        case 'too-weak':
            return { fail: `${master} finds the bot too weak to teach`, code: 'too-weak' };
    }
}

/**
 * Attacked while it reads the gem, the bot stops at once: its hits close the gem's page, and it would stand under them without a prayer for
 * all of the waits. The plan gets it away and asks again, unless the gem has said the task by then. A master is talked to where nothing attacks, and that walk is the shared guards'.
 */
const attackedAtGem: TaskGuard = {
    name: 'attacked-at-gem',
    policy: 'abort',
    episode: () => ({}),
    when: (s, run) => (run as unknown as Ctx).params.mode === 'check' && isAttacked(s),
    run(s, run) {
        const ctx = run as unknown as Ctx;
        note(ctx, s);
        const told = outcome(ctx);
        return 'done' in told ? { done: told.done } : { fail: 'attacked while reading the gem', code: 'attacked' };
    },
    outcomes: { attacked: '`check` was attacked before the gem had said the task: get away, then ask again (failed).' },
};

function* closeDialog(ctx: Ctx, reason: string): Op<void> {
    if (ctx.state().dialog.isOpen) {
        yield* send({ type: 'closeModal', reason });
        yield* wait('dialog closed', s => !s.dialog.isOpen, CLEANUP_CLOSE_WAIT_TICKS);
    }
}

export default defineTask({
    name: 'slayer-master',
    description:
        'Asks a Slayer Master for a task, or reads the current one from the Enchanted gem. In `assign` mode it walks to the master, talks, takes a new task (the first-time dialog or the repeat one) and ends done saying the monster and kill count; in `check` mode it activates the gem and ends done saying the task or that there is none. A plan reads the task from what the game said (`v.slayer`). A master who still has the old task unfinished ends it failed (`task-active`); with `reroll`, Turael replaces a task that is not one of his own kinds and ends done (`assigned`), while his own kinds still end `task-active`. A `note` is logged first.',
    rules: [
        'The walk to the master casts a spellbook teleport (Lumbridge, Varrock, ...) when the pack holds its runes and it saves a long walk; with none held it walks.',
        'No new task while one is unfinished: a master refuses, and nothing cancels or skips one but Turael: with `reroll` he replaces, once, a task that is not one of his own kinds (his easy list: monkeys, spiders, dwarves, bats, bears, ghosts, Kalphite, dogs, goblins, wolves, skeletons, crawling hands, banshees, werewolves, rats, cows, birds, scorpions, zombies, cave crawlers) with one of those, which must then be finished.',
        '`check` needs an Enchanted gem in the pack (the first task from any master gives one).',
        'Chaeldar needs combat level 70, Duradel 100; both also need quests to reach.',
        "Only Vannaka's spot is verified. Mazchna's spot (Canifis) needs Priest in Peril to reach and Turael's (Burthorpe area) needs Asgarnia access; when the walk cannot reach the master it fails with the walk's reason (`can't walk to <master>` or `3 walks in a row failed toward <master>`).",
        '`assign` to Vannaka walks through the Edgeville Dungeon (aggressive monsters near the route): carry food, as the guards eat from the pack.',
    ],
    outcomes: {
        assigned: 'A new task was assigned (done); the reason says the monster and the count.',
        tasked: '`check` found a task in progress (done); the reason says the monster and the kills left.',
        'no-task': 'No task is held: finished, or the gem has none (done); `assign` it from a master.',
        'task-active': 'The master refused a new task because the old one is unfinished (failed).',
        'too-weak': 'The master refused for combat level (failed).',
    },
    spots: [
        'Vannaka, Edgeville Dungeon (3147,9914), no quest, all combat levels: `{"master":"Vannaka"}`.',
        'Replace a task the plan cannot fight (a Vannaka task of some other kind): `{"master":"Turael","reroll":true}`.',
        'Read the task after a restart: `{"mode":"check"}`.',
    ],
    params: Params,
    memory: (): SlayerMasterMemory => ({ startTick: null, said: [], noted: false }),
    // The conversation is a dialog this task opens and answers itself: the dialog guard must not click under it.
    allow: ['dialog'],
    stepTimeoutMs: 480_000,
    silent: SILENT,
    // The gem is read where the bot stands, and the plan goes for food next. With a bank beside it, resting first would
    // only delay that; anywhere else the bot, out of combat, rests before the food trip, which walks past whatever is in the way.
    keepGoingWithoutFood: params => params.mode === 'check' && params.bankBeside,
    guards: [attackedAtGem],
    // Attacked just as the gem has said the task: the plan gets away or fights, where the wait for that fight to end stood 100 ticks
    // beside a black dragon.
    handsOver: ctx => ctx.params.mode === 'check',
    preflight(ctx) {
        const { master, mode } = ctx.params;
        const s = ctx.state();
        if (ctx.params.reroll && (master !== 'Turael' || mode !== 'assign'))
            return '`reroll` only goes with `assign` and Turael: no other master replaces a task';
        if (mode === 'check') {
            if (!s.inventory.some(i => GEM_NAME.test(i.name)))
                return 'no Enchanted gem in the pack: a master gives one with the first task';
            return null;
        }
        const need = MASTER_MIN_COMBAT[master];
        const combat = s.player?.combatLevel ?? 0;
        if (need !== undefined && combat < need)
            return `${master} teaches from combat level ${need}; the bot is ${combat}`;
        return null;
    },
    steps: [
        {
            name: 'note',
            when: ctx => ctx.params.note !== undefined && !ctx.memory.noted,
            *run(ctx) {
                const { note: line } = ctx.params;
                if (line === undefined) return;
                ctx.memory.noted = true;
                yield* log(line);
            },
        },
        walkToSpotStep<SlayerParams, SlayerMasterMemory>(FAIL_LIMIT, {
            at: ctx => {
                const at = masterAt(ctx);
                return at && { ...at, spells: ctx.params.spells };
            },
            label: ctx => ctx.params.master,
        }),
        {
            name: 'gem',
            when: ctx => ctx.params.mode === 'check',
            *run(ctx) {
                const m = ctx.memory;
                m.startTick ??= ctx.state().tick;
                // A page already open is the gem's (a resumed read) or something else's, a level-up left by a
                // killed run: it is clicked through, and the gem is activated unless that told of the task.
                if (ctx.state().dialog.isOpen) {
                    const r = yield* answer(ctx, GEM_CHOICES);
                    if (!r.ok) {
                        yield* closeDialog(ctx, 'close the open dialog before reading the gem');
                        return { fail: r.message };
                    }
                    note(ctx);
                    if (m.said.some(e => e.type === 'gem' || e.type === 'none' || e.type === 'completed'))
                        return outcome(ctx);
                }
                const gem = ctx.state().inventory.find(i => GEM_NAME.test(i.name));
                if (!gem) return { fail: 'no Enchanted gem in the pack' };
                const option = gem.optionsWithIndex.find(o => /^activate$/i.test(o.text));
                if (!option) return { fail: `no Activate option on ${gem.name}` };
                const sent = yield* send({
                    type: 'useInventoryItem',
                    slot: gem.slot,
                    optionIndex: option.opIndex,
                    reason: `${option.text} ${gem.name}`,
                });
                if (!sent.success) return { fail: `could not activate the gem: ${sent.message}` };
                const w = yield* wait('gem dialog', s => s.dialog.isOpen, TALK_OPEN_TICKS);
                if (w.kind === 'timeout') return { fail: `the gem opened no dialog within ${TALK_OPEN_TICKS} ticks` };
                const r = yield* answer(ctx, GEM_CHOICES);
                if (!r.ok) {
                    yield* closeDialog(ctx, 'close the gem dialog after a failed read');
                    return { fail: r.message };
                }
                note(ctx);
                return outcome(ctx);
            },
        },
        {
            name: 'talk',
            when: ctx => ctx.params.mode === 'assign',
            *run(ctx) {
                const m = ctx.memory;
                m.startTick ??= ctx.state().tick;
                // A new conversation; an open dialog is one a cut-off step left, resumed where it was.
                if (!ctx.state().dialog.isOpen) {
                    const opened = yield* openConversation(ctx, findMaster(ctx), TALK_OPTION, {
                        noNpc: NO_NPC,
                        talkFails: TALK_FAILS,
                        missing: () => ({ text: `no reachable ${ctx.params.master} in sight` }),
                    });
                    if (opened !== true) return opened;
                }
                const r = yield* answer(ctx, ctx.params.reroll ? [REROLL_CHOICE, ...ASSIGN_CHOICES] : ASSIGN_CHOICES);
                if (!r.ok) {
                    yield* closeDialog(ctx, 'close the dialog after a failed talk');
                    return { fail: r.message };
                }
                note(ctx);
                return outcome(ctx);
            },
        },
    ],
});
