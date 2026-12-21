import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { interactLoc, interactNpc } from '../actions/interact';
import { CANT_REACH, messageCursor, messageSince } from '../actions/messages';
import { inScene, runHops, runHopsBudget } from '../actions/run-hops';
import { castWhenFree, CAST_CLICKS, missingRunes, TELEPORT_WAIT_TICKS, type TeleportSpell } from '../actions/teleport';
import { useOnLocAction } from '../actions/use';
import { log, type Op, send, wait } from '../core/op';
import { refuseSkillLevel } from '../lib/preflight';
import { ESSENCE, ESSENCE_ROCK_SPOTS, inEssenceMine, inTemple } from '../lib/runecraft';
import {
    BACK_SPELL,
    CROMPERTY,
    ESSENCE_ROCK_ID,
    LOOP_ALTAR_NAMES,
    LOOP_ALTARS,
    OUT_SPELL,
    tilesToRock,
    TRIP_RUNES,
} from '../lib/runecraft-loop';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { chebyshev, countItems, exactName, INVENTORY_SLOTS } from '../lib/util';

const PICKAXE = /^\w+ pickaxe$/i;
const TELEPORT_OPTION = /^teleport$/i;
const OPEN = /^open$/i;
const CRAFT = /^craft-?rune$/i;
/** The rock's Mine (rocks.loc `op1=Mine`), sent by index: the rock is often out of the published view. */
const MINE_OPTION = 1;

/** The surface within this many tiles of a way's hops is on the way; further off the bot teleports to its start. */
const ON_WAY_TILES = 14;
/** Ticks the server's scripts take after the bot reaches what it clicked: the wizard's p_delay(4), the ruins' p_delay(1). */
const EFFECT_TICKS = 12;
/** Running time to ruins at the far side of the loaded scene. */
const SCENE_RUN_TICKS = 52;
/** An ore comes every pickaxe rate + 1 ticks, 8 with a bronze one; longer than this without one, the rock is clicked again. */
const ORE_GAP_TICKS = 10;
/** The run to the nearest rock is at most 24 tiles; the first ore comes a swing after it. */
const FIRST_ORE_TICKS = 30;
/** Cromperty is published within about 15 tiles; the run to him from there, his door and his delay. */
const WIZARD_TICKS = 30;
/** Clicks on him in one try, a new one when the last lapsed. */
const WIZARD_CLICKS = 4;
/** Ticks from a click until the bot moves on it, and ticks it then stands still before the click counts as lapsed. */
const CLICK_TICKS = 3;
const STILL_TICKS = 2;
/** One opening of his door. */
const DOOR_TICKS = 15;
const FAIL_LIMIT = 3;

const WAY_FAILS = failStreak({
    name: 'wayFails',
    limit: FAIL_LIMIT,
    worstTicks: runHopsBudget(OUT_SPELL.dest, LOOP_ALTARS.body.hops),
    what: 'runs',
});
const USE_FAILS = failStreak({
    name: 'useFails',
    limit: FAIL_LIMIT,
    worstTicks: SCENE_RUN_TICKS + EFFECT_TICKS,
    what: 'talisman uses',
});
const WIZARD_FAILS = failStreak({
    name: 'wizardFails',
    limit: FAIL_LIMIT,
    worstTicks: WIZARD_CLICKS * WIZARD_TICKS + DOOR_TICKS,
    what: 'tries at Wizard Cromperty',
});
const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: FAIL_LIMIT,
    worstTicks: CAST_CLICKS + TELEPORT_WAIT_TICKS,
    what: 'casts',
});
const CRAFT_FAILS = failStreak({ name: 'craftFails', limit: FAIL_LIMIT, worstTicks: EFFECT_TICKS, what: 'crafts' });
const MINE_FAILS = failStreak({ name: 'mineFails', limit: FAIL_LIMIT, worstTicks: FIRST_ORE_TICKS, what: 'swings' });
const SILENT = [WAY_FAILS, USE_FAILS, WIZARD_FAILS, CAST_FAILS, CRAFT_FAILS, MINE_FAILS];

const Params = z.object({
    altar: z
        .enum(LOOP_ALTAR_NAMES)
        .describe('Which altar to bind at. `air` is the start (Runecraft 1); `body` pays the most of the two.'),
    keepRunes: z
        .boolean()
        .default(false)
        .describe(
            'Keep the crafted runes. By default they are dropped each trip, as their slot holds one more essence (air runes are always kept).',
        ),
});
type LoopParams = z.infer<typeof Params>;
interface LoopMemory {
    trips: number;
}
type Ctx = TaskContext<LoopParams, LoopMemory>;

const altarOf = (ctx: Ctx) => LOOP_ALTARS[ctx.params.altar];
const essence = (s: BotWorldState) => countItems(s, ESSENCE);
const full = (s: BotWorldState) => s.inventory.length >= INVENTORY_SLOTS;
const underground = (ctx: Ctx, s: BotWorldState) => inEssenceMine(s) || inTemple(s, ctx.params.altar);
const held = (s: BotWorldState, name: string): InventoryItem | undefined =>
    s.inventory.find(i => exactName(name).test(i.name));
const posOf = (s: BotWorldState) => ({ x: s.player?.worldX ?? 0, z: s.player?.worldZ ?? 0 });
const onWay = (s: BotWorldState, tiles: readonly { x: number; z: number }[]) =>
    tiles.some(t => chebyshev(posOf(s), t) <= ON_WAY_TILES);

/** What the pack lacks for one trip's two casts. */
const tripRunes = (s: BotWorldState): string[] => missingRunes(s, { ...OUT_SPELL, runes: TRIP_RUNES });

function* cast(ctx: Ctx, spell: TeleportSpell): Op<Outcome> {
    const missing = missingRunes(ctx.state(), spell);
    if (missing.length > 0) return { fail: `${spell.name} needs ${missing.join(', ')}`, code: 'stranded' };
    const r = yield* castWhenFree(ctx, spell);
    if (r.ok) {
        CAST_FAILS.clear(ctx);
        return;
    }
    yield* log(`${spell.name}: ${r.message}`);
    return CAST_FAILS.miss(ctx, r.message);
}

const wizardIn = (s: BotWorldState): NearbyNpc | undefined => s.nearbyNpcs.find(n => CROMPERTY.name.test(n.name));
const shutDoor = (s: BotWorldState): NearbyLoc | undefined =>
    s.nearbyLocs.find(l => l.options.some(o => OPEN.test(o)) && CROMPERTY.door.some(d => d.x === l.x && d.z === l.z));

/**
 * The click on the wizard has lapsed: the bot has stood still for STILL_TICKS and is not beside him. He walks about, and
 * a bot that arrives where he was when clicked can stop there for good (2 of 11 trips measured, about 20 ticks each).
 */
function clickLapsed(from: BotWorldState): (s: BotWorldState) => boolean {
    let at = posOf(from);
    let since = from.tick + CLICK_TICKS;
    return s => {
        const now = posOf(s);
        if (now.x !== at.x || now.z !== at.z) {
            at = now;
            since = s.tick;
        }
        const wizard = wizardIn(s);
        return s.tick - since >= STILL_TICKS && !!wizard && chebyshev(now, wizard) > 1;
    };
}

/** Crafted runes the casts use (air, water) are kept: they pay for the trips. */
const isTeleportRune = (name: string) => TRIP_RUNES.some(r => r.rune.test(name));

/** Runs `hops` until `until`; a failure is logged and counted, `outcome` being what the step returns for it. */
function* runWay(
    ctx: Ctx,
    hops: readonly { x: number; z: number }[],
    until: (s: BotWorldState) => boolean,
    to: string,
): Op<{ ok: true; state: BotWorldState } | { ok: false; outcome: Outcome }> {
    const way = yield* runHops(ctx, hops, until);
    if (way.ok) {
        WAY_FAILS.clear(ctx);
        return way;
    }
    yield* log(`run to ${to}: ${way.message}`);
    return { ok: false, outcome: WAY_FAILS.miss(ctx, way.message) };
}

/** Opens Cromperty's door if someone has shut it. */
function* openDoor(ctx: Ctx): Op<void> {
    const door = shutDoor(ctx.state());
    if (!door) return;
    yield* interactLoc(door, OPEN);
    yield* wait("open Cromperty's door", s => !shutDoor(s), DOOR_TICKS);
}

/** Has Cromperty teleport the bot into the mine. */
function* askWizard(ctx: Ctx): Op<Outcome> {
    let why = 'the clicks lapsed as he walked about';
    for (let i = 0; i < WIZARD_CLICKS && !inEssenceMine(ctx.state()); i++) {
        const wizard = wizardIn(ctx.state());
        if (!wizard) {
            why = 'he is out of sight';
            break;
        }
        const sent = yield* interactNpc(wizard, TELEPORT_OPTION);
        if (!sent.ok && sent.reason === 'no-option') return { fail: `Wizard Cromperty: ${sent.message}` };
        const lapsed = clickLapsed(ctx.state());
        const w = yield* wait('teleport to the essence mine', s => inEssenceMine(s) || lapsed(s), WIZARD_TICKS);
        if (w.kind !== 'met') why = sent.ok ? 'no teleport beside him' : sent.message;
    }
    if (inEssenceMine(ctx.state())) {
        WIZARD_FAILS.clear(ctx);
        return;
    }
    yield* log(`Wizard Cromperty did not teleport the bot: ${why}`);
    return WIZARD_FAILS.miss(ctx, why);
}

export default defineTask({
    name: 'runecraft-loop',
    description:
        'Loops Runecraft with teleports. ' +
        'Wizard Cromperty in East Ardougne sends the bot to the Rune Essence Mine; it mines a full pack, casts Falador ' +
        "Teleport from the mine, runs to the altar's ruins, binds the essence, drops the runes and casts Ardougne " +
        'Teleport from the temple. Runs until stopped, from any point of the loop; started elsewhere it teleports to ' +
        'the loop first. Done when the runes left do not pay for another trip.',
    rules: [
        `Needs the altar's Runecraft level (${LOOP_ALTAR_NAMES.map(n => `${n} ${LOOP_ALTARS[n].level}`).join(', ')}) and its talisman held, Magic ${BACK_SPELL.level}, a pickaxe (worn, to free its slot), Rune Mysteries, and Plague City with the Ardougne scroll read.`,
        `A trip spends ${TRIP_RUNES.map(r => `${r.count} ${r.name}`).join(', ')}; with fewer the task starts only in the mine, in the temple or with essence held. Every other item held costs an essence a trip.`,
        "Without `keepRunes` a held stack of the altar's rune is dropped whole, runes held before the run included: bank them first. Air runes are never dropped, as they pay for the casts.",
    ],
    outcomes: {
        'runes-spent': 'The teleport runes left do not pay for another trip.',
        stranded: 'The runes for the next cast ran out in the middle of a trip.',
    },
    spots: ['Law, Water and Air runes: the Magic Guild store in Yanille (plan magic-guild-law-air).'],
    params: Params,
    memory: (): LoopMemory => ({ trips: 0 }),
    silent: SILENT,
    // A level-up page never holds the loop up: the next click of any kind closes it, and waiting to answer it would cost ticks.
    allow: ['dialog'],
    diagnostics: ctx => ({ diagnostics: { trips: ctx.memory.trips } }),

    preflight(ctx) {
        const s = ctx.state();
        const a = altarOf(ctx);
        const low =
            refuseSkillLevel(s, 'Runecraft', a.level, `${ctx.params.altar} runes`, 'need') ??
            refuseSkillLevel(s, 'Magic', BACK_SPELL.level, BACK_SPELL.name);
        if (low) return low;
        if (!held(s, a.talisman)) return `no ${a.talisman} in the inventory`;
        if (![...s.inventory, ...s.equipment].some(i => PICKAXE.test(i.name))) return 'no pickaxe held or worn';
        const missing = tripRunes(s);
        if (missing.length > 0 && !underground(ctx, s) && essence(s) === 0) return `a trip needs ${missing.join(', ')}`;
        return null;
    },

    steps: [
        {
            name: 'leave-mine',
            when: ctx => inEssenceMine(ctx.state()) && full(ctx.state()),
            *run(ctx) {
                if (essence(ctx.state()) === 0) return { fail: 'the pack is full and holds no essence' };
                return yield* cast(ctx, OUT_SPELL);
            },
        },
        {
            name: 'mine',
            when: ctx => inEssenceMine(ctx.state()),
            *run(ctx) {
                const from = posOf(ctx.state());
                const rock = ESSENCE_ROCK_SPOTS.reduce((a, b) => (tilesToRock(from, b) < tilesToRock(from, a) ? b : a));
                const sent = yield* send({
                    type: 'interactLoc',
                    x: rock.x,
                    z: rock.z,
                    locId: ESSENCE_ROCK_ID,
                    optionIndex: MINE_OPTION,
                    reason: 'Mine Rune Essence',
                });
                if (sent.success) {
                    // One click mines to a full pack: the script swings again after each ore (mining.rs2 get_ore_essence).
                    const start = ctx.state();
                    let count = essence(start);
                    let due = start.tick + FIRST_ORE_TICKS;
                    let stopped = false;
                    yield* wait(
                        'mine a full pack',
                        s => {
                            if (essence(s) > count) {
                                count = essence(s);
                                due = s.tick + ORE_GAP_TICKS;
                            }
                            // A page that opens (a level-up) ends the swinging.
                            stopped = s.tick >= due || (s.dialog.isOpen && !start.dialog.isOpen);
                            return full(s) || stopped;
                        },
                        FIRST_ORE_TICKS + INVENTORY_SLOTS * ORE_GAP_TICKS,
                    );
                    if (count > essence(start)) {
                        MINE_FAILS.clear(ctx);
                        return;
                    }
                }
                const why = `no essence from the rock at (${rock.x},${rock.z})${sent.success ? '' : `: ${sent.message}`}`;
                yield* log(why);
                return MINE_FAILS.miss(ctx, why);
            },
        },
        {
            name: 'craft',
            when: ctx => inTemple(ctx.state(), ctx.params.altar) && essence(ctx.state()) > 0,
            *run(ctx) {
                const altar = ctx.state().nearbyLocs.find(l => /^altar$/i.test(l.name));
                const sent = altar && (yield* interactLoc(altar, CRAFT));
                const w = yield* wait('bind the essence', s => essence(s) === 0, EFFECT_TICKS);
                if (w.kind === 'met') {
                    ctx.memory.trips++;
                    CRAFT_FAILS.clear(ctx);
                    return;
                }
                const kept = sent?.ok ? 'the essence stayed in the inventory' : sent?.message;
                const why = kept ?? 'no Altar in view';
                yield* log(why);
                return CRAFT_FAILS.miss(ctx, why);
            },
        },
        {
            name: 'leave-temple',
            when: ctx => inTemple(ctx.state(), ctx.params.altar),
            *run(ctx) {
                return yield* cast(ctx, BACK_SPELL);
            },
        },
        {
            name: 'to-altar',
            when: ctx => essence(ctx.state()) > 0,
            *run(ctx) {
                const a = altarOf(ctx);
                if (!onWay(ctx.state(), [OUT_SPELL.dest, ...a.hops])) return yield* cast(ctx, OUT_SPELL);
                // The client walks to a loc anywhere in its scene, so the talisman is used as soon as the ruins are loaded.
                const way = yield* runWay(ctx, a.hops, st => inScene(st, a.ruins), `the ${ctx.params.altar} ruins`);
                if (!way.ok) return way.outcome;
                const s = way.state;
                const talisman = held(s, a.talisman);
                if (!talisman) return { fail: `no ${a.talisman} in the inventory` };
                const cursor = messageCursor(s);
                const sent = yield* send(
                    useOnLocAction(talisman, { name: 'Mysterious ruins', id: a.ruinsId, x: a.ruins.x, z: a.ruins.z }),
                );
                const w = yield* wait(
                    'enter the temple',
                    st => inTemple(st, ctx.params.altar) || !!messageSince(st, cursor, CANT_REACH),
                    chebyshev(posOf(s), a.ruins) + EFFECT_TICKS,
                );
                if (inTemple(w.state, ctx.params.altar)) {
                    USE_FAILS.clear(ctx);
                    return;
                }
                const why = sent.success ? 'no teleport' : sent.message;
                yield* log(`using the talisman on the ruins: ${why}`);
                return USE_FAILS.miss(ctx, why);
            },
        },
        {
            name: 'runes-spent',
            when: ctx => tripRunes(ctx.state()).length > 0,
            run: ctx => ({
                done: `teleport runes spent after ${ctx.memory.trips} trips: another needs ${tripRunes(ctx.state()).join(', ')}`,
                code: 'runes-spent',
            }),
        },
        {
            name: 'to-mine',
            when: () => true,
            *run(ctx) {
                // Sent before the run's first click: a drop clears a pending interaction, never the way being run.
                const crafted = ctx.params.keepRunes ? undefined : held(ctx.state(), altarOf(ctx).rune);
                if (crafted && !isTeleportRune(crafted.name))
                    yield* send({ type: 'dropItem', slot: crafted.slot, reason: `drop ${crafted.name}` });
                if (!onWay(ctx.state(), [BACK_SPELL.dest, ...CROMPERTY.hops])) return yield* cast(ctx, BACK_SPELL);
                const way = yield* runWay(ctx, CROMPERTY.hops, s => !!wizardIn(s), 'Wizard Cromperty');
                if (!way.ok) return way.outcome;
                yield* openDoor(ctx);
                return yield* askWizard(ctx);
            },
        },
    ],
});
