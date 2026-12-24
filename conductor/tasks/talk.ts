import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { approach, APPROACH_MAX_ROUTE_TILES, locTarget, npcTarget } from '../actions/approach';
import {
    BURST_DEFAULT,
    CONVERSE_MAX_TICKS,
    converse,
    TALK_OPEN_TICKS,
    TALK_OPTION,
    type TalkProgress,
} from '../actions/talk';
import { CLEANUP_CLOSE_WAIT_TICKS, closeModalUntil } from '../actions/modal';
import {
    COMPONENT_NAME,
    interfaceOpen,
    PRESS_MAX_TICKS,
    type PressProgress,
    pressComponent,
    resolveComponent,
} from '../actions/press';
import { USE_WAIT_TICKS, useItemOnLoc } from '../actions/use';
import { log, type Op, send, ticks, wait, PACKETS_A_TICK } from '../core/op';
import { openConversation } from '../lib/preflight';
import {
    AtSchema,
    atSpot,
    ItemSpec,
    missingItem,
    itemMatches,
    matcher,
    onTile,
    patternParam,
    TileSchema,
    walkToSpotSilentTicks,
    walkToSpotStep,
} from '../lib/spot';
import { HOLD_HP_FLOOR_FRACTION, HOLD_HP_FLOOR_MIN } from '../lib/engine';
import { isLevelUp, isUnlockPage } from '../lib/interrupts';
import { failStreak, MISSING_WAIT_TICKS, missingTargetStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { squareReachesWilderness } from '../lib/wilderness';
import { chebyshev } from '../lib/util';

/** Failed walks, talks or uses in a row before the task fails. */
const FAIL_LIMIT = 3;
const NO_DIALOG = missingTargetStreak('noDialog');
const NO_LOC = missingTargetStreak('noLoc');
const NO_NPC = missingTargetStreak('noNpc');
/** Uses the server discarded in a row: each use of a list can leave the player delayed (2 ticks). */
const USE_REFUSED = failStreak({ name: 'useRefused', limit: 10, worstTicks: 2, what: 'refused uses' });
// One failed use: the wait for its effect (USE_WAIT_TICKS).
const USE_FAILS = failStreak({ name: 'useFails', limit: FAIL_LIMIT, worstTicks: USE_WAIT_TICKS, what: 'uses' });
// One failed talk: the wait for the dialog to open (TALK_OPEN_TICKS).
const TALK_FAILS = failStreak({ name: 'talkFails', limit: FAIL_LIMIT, worstTicks: TALK_OPEN_TICKS });
/**
 * Ticks a conversation that `travels` gets to carry the player away after its dialog closes: the sail proc's
 * p_delay is 7 ticks on the sailors' routes and 13-14 on the Entrana monks' (interface_boat/scripts/sail.rs2:22,
 * areas/area_entrana/scripts/monk_of_entrana.rs2), plus slack.
 */
export const TRAVEL_WAIT_TICKS = 24;
/** Tiles the game must move the player (or a plane change) for a journey to count as made. */
export const TRAVEL_MIN_JUMP = 8;
/** Ticks the game gets to open the interface (or the next page) a conversation's amount leads to. */
const FOLLOW_UP_OPEN_TICKS = 10;
/** A walk, then a conversation of up to CONVERSE_MAX_TICKS, a press and the pages around it: all fit one step. */
const STEP_TIMEOUT_MS = 480_000;
// A conversation changes nothing the watchdog sees until its item arrives: the window outlasts the longest, and each streak.
const SILENT = [
    CONVERSE_MAX_TICKS + PRESS_MAX_TICKS,
    TALK_FAILS,
    USE_FAILS,
    USE_REFUSED,
    NO_DIALOG,
    NO_LOC,
    NO_NPC,
    walkToSpotSilentTicks(FAIL_LIMIT),
];

const Params = z
    .object({
        npc: patternParam('The NPC to talk to, by name; omit for a run that only uses items.').optional(),
        npcId: z
            .number()
            .int()
            .nonnegative()
            .optional()
            .describe(
                'The NPC type id (server npc.pack), beside `npc`: picks the one of several NPCs that share a name but not their dialog.',
            ),
        at: AtSchema.optional(),
        option: patternParam('The NPC option that starts the conversation, by its text.').default(TALK_OPTION.source),
        choices: z
            .array(patternParam('The option to click at one multi-option page, by its text.'))
            .default([])
            .describe(
                'The choices of the conversation, in order: one per multi-option page. "Click here to continue" pages pass by themselves and need no entry.',
            ),
        use: z
            .object({
                items: z
                    .array(ItemSpec)
                    .min(1)
                    .describe(
                        'The inventory items to use, one each in order: a name, or `{ id }` for one exact item (the murky, blessed and plain buckets of water share a name).',
                    ),
                onLoc: patternParam('The loc to use them on, by name.'),
                tile: TileSchema.optional().describe(
                    'Picks the loc standing on this tile instead of the nearest of that name (one of several monuments).',
                ),
            })
            .optional()
            .describe(
                'Items to use on a nearby loc before the conversation (raw meats on the Cauldron of Thunder); with no `npc` the run ends after the uses. A message box a use opens is clicked through (continue pages only); a menu it offers is answered only by `choices`, otherwise closed.',
            ),
        continue: z
            .boolean()
            .default(false)
            .describe(
                `Continue a dialog that is already open (a previous step opened it: a crate's "Hide-in", a drop that left an NPC talking): answer \`choices\` and click through, never look for anyone; fails after a short wait when no dialog is open. It also starts while the bot is under attack, since the open dialog is the way out of the fight, and the low-HP eat then waits until the dialog is answered, while HP is above the larger of ${HOLD_HP_FLOOR_MIN} and ${HOLD_HP_FLOOR_FRACTION * 100}% of max HP.`,
            ),
        handOver: z
            .boolean()
            .default(false)
            .describe('A done run that ends in a fight is not waited out: the next phase takes it over at once.'),
        travels: z
            .boolean()
            .default(false)
            .describe(
                `The conversation ends in a journey (a sailor's ship, the Monk of Entrana): once its dialog has closed, wait for the game to carry the player away (at least ${TRAVEL_MIN_JUMP} tiles or to another plane) and be done on arrival, so the next task (interact Cross on the gangplank) starts at the destination. Fails when no journey follows (fare unaffordable, armour or weapons refused on the way to Entrana).`,
            ),
        burst: z
            .boolean()
            .optional()
            .describe(
                `Send a conversation's "continue" clicks ahead, up to ${PACKETS_A_TICK} clicks a tick, so a run of pages takes one tick. Choices are still read off their own page. Default ${BURST_DEFAULT}.`,
            ),
        amount: z
            .number()
            .int()
            .min(1)
            .max(1000)
            .optional()
            .describe(
                'Answers the "Enter amount" prompt the conversation ends in with this number (1000 is the game\'s maximum bet), once its dialog has closed after the last choice. Without `press` the amount is verified only by the send succeeding and the pages after it being clicked through: it is meant for the gamble prompt, nothing reads that the bet was taken.',
            ),
        press: z
            .object({
                component: z
                    .string()
                    .regex(COMPONENT_NAME)
                    .describe('The component to click, named as in interface.pack (`death_dice:com_28`).'),
                ready: patternParam(
                    'A text the interface shows when the button is live; the click waits for it (a hidden button drops the click).',
                ).optional(),
                until: patternParam('The text the interface shows once the click took effect.'),
            })
            .optional()
            .describe(
                'After the conversation (and its `amount`), click one component of the interface it opens, wait for the `until` text and close the interface; the pages the game shows after it closes (the winnings box, an IOU) are clicked through. Done with the matched text in the reason.',
            ),
    })
    .refine(p => p.continue || p.npc !== undefined || p.use !== undefined, 'give an npc to talk to, a use, or both')
    .refine(
        p => !p.continue || (p.npc === undefined && p.use === undefined && p.at === undefined),
        '`continue` takes the open dialog as it is: give no npc, use or at',
    )
    .refine(
        p => !p.travels || (!p.continue && p.npc !== undefined),
        '`travels` needs an npc to talk to and not `continue`: a teleport inside an open dialog (the Merlin crate) is done when the dialog closes',
    )
    .refine(
        p => !p.press || (p.npc !== undefined && !p.travels),
        '`press` follows a conversation with an `npc` and cannot be combined with `travels`',
    )
    .refine(
        p => p.amount === undefined || (p.npc !== undefined && !p.travels),
        '`amount` answers a prompt the conversation with an `npc` ends in; not with `travels`',
    );

type TalkParams = z.infer<typeof Params>;
interface TalkMemory {
    /** Items of `use` already used. */
    used: number;
    /** Choices answered in the open conversation (converse updates it at each click). */
    progress: TalkProgress;
    /** Where the open conversation began, to tell a journey from standing still. */
    from: { x: number; z: number; level: number } | null;
    /** The conversation of a `travels` talk is over; only the journey is left to wait for (a cut-off step must not talk again). */
    talked: boolean;
    /** The name of the NPC this step opened its conversation with. */
    npc?: string;
    /** The amount prompt's answer was sent (recorded before the send: a cut-off step must not answer twice). */
    counted: boolean;
    /** Progress of the `press` click, kept across a cut-off step. */
    pressed: PressProgress;
}
type Ctx = TaskContext<TalkParams, TalkMemory>;

const here = (ctx: Ctx) => atSpot(ctx.params.at, ctx.state());
const usesLeft = (ctx: Ctx) => ctx.params.use !== undefined && ctx.memory.used < ctx.params.use.items.length;

/** Leaves no dialog open behind a failed step. */
function* closeDialog(ctx: Ctx, reason: string): Op<void> {
    if (ctx.state().dialog.isOpen) yield* send({ type: 'closeModal', reason });
}

const followsUp = (p: TalkParams) => p.amount !== undefined || p.press !== undefined;

/** Pages (and interfaces between them) a follow-up may pass before it gives up. */
const FOLLOW_UP_PASSES = 10;

type FollowUp = { ok: true; note: string } | { ok: false; message: string };

/**
 * What a conversation leads to after its choices: the amount prompt, the pages that follow, and the pressed
 * interface (opened, clicked, always closed again), then the pages the game shows once it closes. Resumable from
 * `ctx.memory`: the prompt is answered once, the click is not repeated.
 */
function* followUp(ctx: Ctx): Op<FollowUp> {
    const { amount, press } = ctx.params;
    const m = ctx.memory;
    const notes: string[] = [];
    // Once the amount was sent the bet stands: a failure after it may have cost the stake (closing the table
    // before the roll settles counts as a loss), and the message says so.
    const fail = (message: string): FollowUp => ({
        ok: false,
        message:
            amount !== undefined && m.counted
                ? `bet of ${amount} was placed and the stake may be forfeited: ${message}`
                : message,
    });
    if (amount !== undefined && !m.counted) {
        m.counted = true;
        const sent = yield* send({
            type: 'submitCountDialog',
            value: amount,
            reason: `answer the amount prompt with ${amount}`,
        });
        if (!sent.success) return { ok: false, message: `the amount prompt was not answered: ${sent.message}` };
    }
    if (amount !== undefined) notes.push(`amount ${amount}`);
    const target = press && resolveComponent(press.component);
    if (press && target) {
        const open = (st: BotWorldState) => interfaceOpen(st, target.interfaceId);
        if (m.pressed.clicked && !open(ctx.state())) {
            // A cut-off step resumed after the click was sent and the table is gone: the roll is not read again.
            const tail = yield* converse(ctx, [], { answered: 0 }, ctx.params.burst);
            if (!tail.ok) return fail(tail.message);
            return {
                ok: true,
                note: `press resumed after a cut-off; outcome unread (bet ${amount} may be forfeited or played)`,
            };
        }
        // The game talks a little more after the amount before the interface opens: click those pages through.
        for (let pass = 0; !open(ctx.state()); pass++) {
            if (pass === FOLLOW_UP_PASSES) return fail(`${press.component} did not open`);
            if (ctx.state().dialog.isOpen) {
                const pages = yield* converse(ctx, [], { answered: 0 }, ctx.params.burst);
                if (!pages.ok) return fail(pages.message);
                continue;
            }
            const w = yield* wait(`${press.component} opens`, st => open(st) || st.dialog.isOpen, FOLLOW_UP_OPEN_TICKS);
            if (w.kind === 'timeout')
                return fail(`the interface of ${press.component} did not open within ${FOLLOW_UP_OPEN_TICKS} ticks`);
        }
        try {
            const pressed = yield* pressComponent(
                ctx,
                {
                    component: press.component,
                    ready: press.ready === undefined ? undefined : matcher(press.ready),
                    until: matcher(press.until),
                },
                m.pressed,
            );
            if (!pressed.ok) return fail(pressed.message);
            notes.push(`${press.component}: "${pressed.text}"`);
        } finally {
            // Under a cancel this runs in the interpreter's bounded cleanup.
            if (open(ctx.state()))
                yield* closeModalUntil(ctx, 'dice interface', st => !open(st), CLEANUP_CLOSE_WAIT_TICKS);
        }
    }
    // Whatever the game shows next (the winnings box, an IOU): clicked through; a choice here is unexpected.
    const tail = yield* converse(ctx, [], { answered: 0 }, ctx.params.burst);
    if (!tail.ok) return fail(tail.message);
    return { ok: true, note: notes.join(', ') };
}

/** The NPCs of that name with the conversation's option the client can route to (or cannot), nearest first. */
function matching(ctx: Ctx, reachable: boolean): NearbyNpc[] {
    const name = ctx.params.npc && matcher(ctx.params.npc);
    const option = matcher(ctx.params.option);
    return ctx
        .state()
        .nearbyNpcs.filter(
            n =>
                name &&
                name.test(n.name) &&
                (ctx.params.npcId === undefined || n.id === ctx.params.npcId) &&
                (n.reachable !== false) === reachable &&
                n.options.some(o => option.test(o)),
        )
        .sort((a, b) => a.distance - b.distance);
}

const findNpc = (ctx: Ctx): NearbyNpc | undefined => matching(ctx, true)[0];

/** With no NPC in reach, approaches one in view the client cannot route to (King Roald behind a palace door). */
function* approachNpc(ctx: Ctx): Op<void> {
    if (findNpc(ctx)) return;
    const npc = matching(ctx, false)[0];
    if (!npc) return;
    const r = yield* approach(ctx, npc.name, npcTarget(ctx, npc.index), {
        reserveTicks: CONVERSE_MAX_TICKS + PRESS_MAX_TICKS,
    });
    if (!r.ok) yield* log(`walk to the unreachable ${npc.name} failed (${r.reason}): ${r.message}`);
}

/** With no loc to use an item on in reach, approaches the nearest of that name the client cannot route to. */
function* approachLoc(ctx: Ctx): Op<void> {
    if (findLoc(ctx)) return;
    const loc = namedLocs(ctx)[0];
    if (!loc) return;
    const r = yield* approach(ctx, loc.name, locTarget(ctx, loc), { reserveTicks: USE_WAIT_TICKS, doorOnly: true });
    if (!r.ok && r.reason !== 'no-door')
        yield* log(`walk to the unreachable ${loc.name} failed (${r.reason}): ${r.message}`);
}

/** ", N out of reach" when matching NPCs stand in view but the client cannot route to them (walk closer, or open the way). */
function unreachableNote(ctx: Ctx): string {
    const n = matching(ctx, false).length;
    return n > 0 ? ` (${n} in view but unreachable from here)` : '';
}

/** The locs `use` names (on `tile`) in view, nearest first, whether or not the client can route to them. */
function namedLocs(ctx: Ctx): NearbyLoc[] {
    const name = ctx.params.use && matcher(ctx.params.use.onLoc);
    const tile = ctx.params.use?.tile;
    return ctx
        .state()
        .nearbyLocs.filter(l => name && name.test(l.name) && (!tile || onTile(l, tile)))
        .sort((a, b) => a.distance - b.distance);
}

const findLoc = (ctx: Ctx): NearbyLoc | undefined => namedLocs(ctx).find(l => l.reachable === true);

export default defineTask({
    name: 'talk',
    description:
        'Talks to an NPC and answers its dialog from a list of choices, e.g. to do a quest step; or continues a dialog ' +
        'a previous step left open, or only uses items on a loc. An NPC in view with no route to it, or a loc behind a ' +
        `shut door, is first approached (doors opened, same floor, a route of at most ${APPROACH_MAX_ROUTE_TILES} tiles). ` +
        'Done once the dialog has closed after the last choice ' +
        "(and its `travels`, `amount` or `press` follow-up). Fails with the dialog's options when an expected option is " +
        'missing or an unexpected choice appears, and when the dialog closes with choices left; a failure after an ' +
        '`amount` bet says it was placed and the stake may be forfeited. Refuses an `at` in the Wilderness.',
    rules: [
        'Give an `npc` to talk to, a `use`, or both (or `continue`).',
        '`continue` takes the open dialog as it is: give no `npc`, `use` or `at` with it.',
        '`travels` needs an `npc` to talk to and not `continue`: a teleport inside an open dialog (the Merlin crate) is done when the dialog closes.',
        '`press` follows a conversation with an `npc` and cannot be combined with `travels`.',
        '`amount` answers a prompt the conversation with an `npc` ends in; not with `travels`.',
    ],
    outcomes: {
        unreachable:
            'No `npc` the bot can reach was found, and one or more stand in view that the bot has no route to, even after trying to walk to it.',
    },
    spots: [
        'Death Plateau dice game with Harold (stage 50+, gamble open): {"npc":"Harold","choices":["gamble"],"amount":1000,"press":{"component":"death_dice:com_28","ready":"Your roll","until":"You (win|lose)"}}. Harold wins ties, 44% of the rolls win, his gold is 100 plus the net losses of the player, the IOU comes with a win over a bet larger than that, max bet 1000, ~32 ticks a game; the reason ends with "You win!" or "You lose!", and the plan reads the coins and IOU. The door of his bedroom (upstairs in the Burthorpe inn) knocks with a dialog, so enter the room first.',
        'Duke Horacio: {"npc":"Duke Horacio","at":{"x":3210,"z":3220,"level":1},"choices":["quests for me","Sure"]}.',
        'Recipes and hazards: wiki/quests/rune-mysteries.md, learnings/hazards.md (Varrock stone circle dark wizards).',
    ],
    params: Params,
    memory: (): TalkMemory => ({
        used: 0,
        progress: { answered: 0 },
        from: null,
        talked: false,
        counted: false,
        pressed: { clicked: false },
    }),
    // The conversation is a dialog this task opens and answers itself: the dialog guard must not click under it.
    allow: ['dialog'],
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    // An open dialog is the way out of a fight (a kill can open one); the engine's refusal would strand it.
    startInCombat: (p, s) => p.continue && s.dialog.isOpen,
    handsOver: ctx => ctx.params.handOver,
    // Under attack the low-hp eat would close the dialog `continue` answers (combat `stopOnDialog` leaves Morgan Le
    // Faye's choice open under Sir Mordred's attack), so the eat waits until it is answered. A level-up or unlock
    // page is not one: the dialog guard clicks it away, and an eat closing it costs nothing.
    holdsDialog: (p, s) =>
        p.continue && s.dialog.isOpen && !!s.player?.combat.inCombat && !isLevelUp(s) && !isUnlockPage(s),

    preflight(ctx) {
        const { at } = ctx.params;
        if (at && squareReachesWilderness(at.x, at.z, 0)) return `(${at.x},${at.z}) is in the Wilderness`;
        const { press } = ctx.params;
        if (press && !resolveComponent(press.component))
            return `${press.component} is not a component in interface.pack`;
        return null;
    },

    steps: [
        {
            name: 'continue-dialog',
            when: ctx => ctx.params.continue,
            *run(ctx) {
                const { progress } = ctx.memory;
                // answered > 0: a cut-off step resumed; converse waits out the grace for a dialog that just closed.
                if (!ctx.state().dialog.isOpen && progress.answered === 0) {
                    // The dialog may open a tick after the step that caused it.
                    const failed = NO_DIALOG.missWith(ctx, 'no dialog is open to continue');
                    if (failed) return failed;
                    yield* ticks(MISSING_WAIT_TICKS);
                    return;
                }
                const r = yield* converse(ctx, ctx.params.choices.map(matcher), progress, ctx.params.burst);
                if (r.ok)
                    return {
                        done: `continued the open dialog, ${r.answered} choice${r.answered === 1 ? '' : 's'} made`,
                    };
                yield* closeDialog(ctx, 'close dialog after a failed continue');
                return { fail: r.message };
            },
        },
        walkToSpotStep<TalkParams, TalkMemory>(FAIL_LIMIT),
        {
            name: 'use-items',
            when: usesLeft,
            *run(ctx) {
                const use = ctx.params.use;
                // Narrowing only: when() guarantees it.
                const pattern = use?.items[ctx.memory.used];
                if (!use || pattern === undefined) return;
                // A message box the use before opened hides what this one opens (the beehive's repellent, then its bucket).
                const { dialog } = ctx.state();
                if (ctx.memory.used > 0 && dialog.isOpen && dialog.options.length <= 1) {
                    ctx.memory.progress.answered = 0;
                    const r = yield* converse(ctx, [], ctx.memory.progress, ctx.params.burst);
                    if (!r.ok) yield* closeDialog(ctx, 'close dialog before the next use');
                }
                const item = ctx.state().inventory.find(i => itemMatches(pattern, i));
                if (!item) return { fail: missingItem(pattern, use.onLoc) };
                yield* approachLoc(ctx);
                const loc = findLoc(ctx);
                if (!loc) {
                    const failed = NO_LOC.missWith(
                        ctx,
                        `no reachable ${use.onLoc}${use.tile ? ` at (${use.tile.x},${use.tile.z})` : ''} in sight`,
                    );
                    if (failed) return failed;
                    yield* ticks(MISSING_WAIT_TICKS);
                    return;
                }
                NO_LOC.clear(ctx);
                const used = yield* useItemOnLoc(ctx, item, loc, { refusals: true });
                if (used.ok) {
                    USE_FAILS.clear(ctx);
                    USE_REFUSED.clear(ctx);
                    ctx.memory.used++;
                    yield* log(`used ${item.name} on ${loc.name}`);
                    return;
                }
                if (used.reason === 'refused') return USE_REFUSED.miss(ctx, used.message);
                yield* log(`using ${item.name} on ${loc.name} failed: ${used.message}`);
                return USE_FAILS.miss(ctx, used.message);
            },
        },
        {
            name: 'finish',
            when: ctx => ctx.params.npc === undefined,
            *run(ctx) {
                // A use can open a message box (the skull put in the coffin) whose pages carry the effect: click through it.
                if (ctx.state().dialog.isOpen) {
                    ctx.memory.progress.answered = 0;
                    const r = yield* converse(
                        ctx,
                        ctx.params.choices.map(matcher),
                        ctx.memory.progress,
                        ctx.params.burst,
                    );
                    if (!r.ok) {
                        yield* closeDialog(ctx, 'close dialog after a use');
                        // Without choices the dialog was only a side effect of the uses, which did succeed.
                        if (ctx.params.choices.length > 0) return { fail: r.message };
                    }
                }
                return {
                    done: `used ${ctx.memory.used} item${ctx.memory.used === 1 ? '' : 's'} on ${ctx.params.use?.onLoc}`,
                };
            },
        },
        {
            name: 'talk',
            when: () => true,
            *run(ctx) {
                const { progress } = ctx.memory;
                // A stray dialog (not our conversation) while the walk or the uses are still due: close it, let those steps run.
                if (ctx.state().dialog.isOpen && progress.answered === 0 && (!here(ctx) || usesLeft(ctx))) {
                    yield* send({ type: 'closeModal', reason: 'close a stray dialog before walking or using' });
                    yield* ticks(1);
                    return;
                }
                if (!ctx.memory.talked && !ctx.state().dialog.isOpen) {
                    yield* approachNpc(ctx);
                    // A new conversation; an open dialog is one a cut-off step left, resumed where it was.
                    progress.answered = 0;
                    const npc = findNpc(ctx);
                    ctx.memory.npc = npc?.name;
                    const opened = yield* openConversation(ctx, npc, matcher(ctx.params.option), {
                        noNpc: NO_NPC,
                        talkFails: TALK_FAILS,
                        missing: () => {
                            const note = unreachableNote(ctx);
                            return {
                                text: `no reachable /${ctx.params.npc}/ in sight${note}`,
                                code: note && 'unreachable',
                            };
                        },
                    });
                    if (opened !== true) return opened;
                    // Recorded once the dialog is open: the walk to the NPC is not the journey.
                    const me = ctx.state().player;
                    ctx.memory.from = me ? { x: me.worldX, z: me.worldZ, level: me.level } : null;
                }
                if (ctx.memory.from === null) {
                    // A resumed conversation: the journey has not begun while its dialog is open.
                    const me = ctx.state().player;
                    if (me) ctx.memory.from = { x: me.worldX, z: me.worldZ, level: me.level };
                }
                const choices = ctx.params.choices.map(matcher);
                const r = ctx.memory.talked
                    ? { ok: true as const, answered: progress.answered }
                    : yield* converse(ctx, choices, progress, ctx.params.burst, ctx.memory.npc);
                if (r.ok) {
                    ctx.memory.talked = ctx.params.travels || followsUp(ctx.params);
                    const said = `talked to ${ctx.params.npc}, ${r.answered} choice${r.answered === 1 ? '' : 's'} made`;
                    if (followsUp(ctx.params)) {
                        const f = yield* followUp(ctx);
                        if (f.ok) return { done: `${said}, ${f.note}` };
                        yield* closeDialog(ctx, 'close dialog after a failed follow-up');
                        return { fail: f.message };
                    }
                    if (!ctx.params.travels) return { done: said };
                    const from = ctx.memory.from;
                    const away = (s: BotWorldState) => {
                        const p = s.player;
                        if (!p || from === null) return false;
                        return (
                            p.level !== from.level || chebyshev({ x: p.worldX, z: p.worldZ }, from) >= TRAVEL_MIN_JUMP
                        );
                    };
                    const w = yield* wait('journey', away, TRAVEL_WAIT_TICKS);
                    if (w.kind === 'timeout')
                        return {
                            fail: `no journey followed the talk with ${ctx.params.npc} (fare unpaid, or weapons or armour refused?)`,
                        };
                    // The arrival message box ("The ship arrives at ...") is the next task's to start from, not to trip over.
                    yield* closeDialog(ctx, 'close the arrival message');
                    return { done: `${said}, arrived at (${w.state.player?.worldX},${w.state.player?.worldZ})` };
                }
                yield* closeDialog(ctx, 'close dialog after a failed talk');
                return { fail: r.message };
            },
        },
    ],
});
