import { z } from 'zod/v4';
import {
    atDestination,
    castTeleport,
    missingRunes,
    TELEPORT_NAMES,
    TELEPORT_TOLERANCE,
    TELEPORT_WAIT_TICKS,
    TELEPORTS,
} from '../actions/teleport';
import { log, wait } from '../core/op';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, findSkill, TICK_MS } from '../lib/util';
import { wildernessLevel } from '../lib/wilderness';

const Params = z.object({
    spell: z.enum(TELEPORT_NAMES).describe('The standard-spellbook teleport, by the place it goes to.'),
    escape: z
        .boolean()
        .default(false)
        .describe(
            'The cast is a step of the way out of a fight: a run that fails under attack at low HP goes back to the plan at once, whose next phase is the way out, rather than to the shared walk away from the fight. It also casts in the Wilderness, up to level 20.',
        ),
});

type TeleportParams = z.infer<typeof Params>;
interface TeleportMemory {
    /** The tick the cast was sent on, or null: while set, no other is sent, whatever aborted the step. */
    castTick: number | null;
    /** The one resend of a cast the server dropped is used up. */
    resent: boolean;
}
type Ctx = TaskContext<TeleportParams, TeleportMemory>;

const LAW_RUNE = /^law rune$/i;
/** What an accepted cast changes at once (teleport.rs2 takes the runes and pays the XP before the jump). */
const castTaken = (ctx: Ctx) => {
    const s = ctx.state();
    return { laws: countItems(s, LAW_RUNE), xp: findSkill(s, 'Magic')?.experience ?? 0 };
};

/** The server refuses a teleport above this Wilderness level (teleport.rs2). */
const MAX_TELEPORT_WILDERNESS_LEVEL = 20;

const spellOf = (ctx: Ctx) => TELEPORTS[ctx.params.spell];

export default defineTask({
    name: 'teleport',
    description:
        'Casts one standard-spellbook teleport, once, to leave a place with no walkable exit (the Entrana dungeon, ' +
        `a one-way ladder). Done once the bot stands within ${TELEPORT_TOLERANCE} tiles of the destination with the ` +
        'Magic XP paid; done at once, casting nothing, when it already stands there (even without the level or runes). ' +
        'Fails on missing level or runes, or when the server refuses (quest, duel arena, Tutorial Island, Fishing ' +
        'Trawler, Castle Wars). A cast that took no law rune and paid no XP (the server dropped it: a random event due) ' +
        'is sent once more. Any other failed cast may have spent the runes: a plan that retries must bound it ' +
        '(maxFails). It may start in combat. Casts at low HP with no food too. ' +
        'Casts in the Wilderness only with `escape` (the shared wilderness guard fails any other run that starts there), ' +
        `and nowhere above level ${MAX_TELEPORT_WILDERNESS_LEVEL}, where the server refuses it.`,
    rules: [
        `The bot needs the spell's Magic level and its runes in the inventory (a worn matching staff stands in for its rune): ${Object.entries(
            TELEPORTS,
        )
            .map(([name, s]) => `${name} Magic ${s.level}, ${s.runes.map(r => `${r.count} ${r.name}`).join(' + ')}`)
            .join('; ')}.`,
        "Ardougne, Watchtower and Trollheim also need their quests (Plague City, Watchtower, Eadgar's Ruse), which the server checks.",
    ],
    params: Params,
    memory: (): TeleportMemory => ({ castTick: null, resent: false }),
    // One cast and one wait: the engine's defaults are far longer than the 4 s the cast can take.
    stepTimeoutMs: (TELEPORT_WAIT_TICKS + 5) * TICK_MS,
    // The server allows casting in combat, and leaving a fight is a reason to cast.
    startInCombat: () => true,
    // Casting out beats resting in place or failing in the low-HP guard with nothing to eat.
    keepGoingWithoutFood: () => true,
    failsToPlan: params => params.escape,
    // The cast leads out: a player's attack must not end it.
    allowWilderness: params => params.escape && 'leaves',

    preflight(ctx) {
        const spell = spellOf(ctx);
        const s = ctx.state();
        // Already there: the run ends done, casting nothing, so the level and runes do not matter.
        if (atDestination(s, spell)) return null;
        const magic = findSkill(s, 'Magic');
        if (!magic) return 'no Magic skill in state';
        if (magic.level < spell.level) return `${spell.name} needs Magic ${spell.level}, bot has ${magic.level}`;
        const missing = missingRunes(s, spell);
        if (missing.length > 0) return `${spell.name} needs ${missing.join(', ')}`;
        const p = s.player;
        if (p && wildernessLevel(p.level, p.worldX, p.worldZ) > MAX_TELEPORT_WILDERNESS_LEVEL)
            return `${spell.name} is blocked above Wilderness level ${MAX_TELEPORT_WILDERNESS_LEVEL}`;
        return null;
    },

    steps: [
        {
            name: 'arrived',
            when: ctx => atDestination(ctx.state(), spellOf(ctx)),
            run: ctx => ({
                done:
                    ctx.memory.castTick !== null
                        ? `cast ${spellOf(ctx).name}: arrived`
                        : `already at the ${spellOf(ctx).name} destination, nothing cast`,
            }),
        },
        {
            // A guard cut the cast's wait: the jump may still land, so wait out the rest of its window, never resend.
            name: 'cast-sent',
            when: ctx => ctx.memory.castTick !== null,
            *run(ctx) {
                const left = ctx.memory.castTick! + TELEPORT_WAIT_TICKS - ctx.state().tick;
                const w =
                    left > 0 ? yield* wait('teleport lands', s => atDestination(s, spellOf(ctx)), left) : undefined;
                if (w && atDestination(w.state, spellOf(ctx))) return;
                return {
                    fail: `no-teleport: ${spellOf(ctx).name} was cast and the bot is not at its destination; not casting again`,
                };
            },
        },
        {
            name: 'cast',
            when: () => true,
            *run(ctx) {
                const spell = spellOf(ctx);
                // Recorded before the send: an abort may land on the tick the effect does.
                ctx.memory.castTick = ctx.state().tick;
                const before = castTaken(ctx);
                const cast = yield* castTeleport(ctx, spell);
                if (cast.ok) return { done: `cast ${spell.name}: arrived, +${cast.xpGained} Magic xp` };
                yield* log(`cast failed: ${cast.message}`);
                const after = castTaken(ctx);
                // `magic_teleport` returns without a word while a random event is due, having only spawned it.
                const dropped = cast.reason === 'no-teleport' && after.laws === before.laws && after.xp === before.xp;
                if (dropped && !ctx.memory.resent) {
                    ctx.memory.resent = true;
                    ctx.memory.castTick = null;
                    yield* log('the cast took nothing: sending it once more');
                    return;
                }
                return { fail: `${cast.reason}: ${cast.message}` };
            },
        },
    ],
});
