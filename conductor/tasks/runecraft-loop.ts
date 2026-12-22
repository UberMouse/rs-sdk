import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { BANK_TRANSFER_WAIT_TICKS, OPEN_BANK_WAIT_TICKS, TRANSFER_ATTEMPTS } from '../actions/bank';
import { equip } from '../actions/equip';
import { interactLoc, interactNpc } from '../actions/interact';
import { CANT_REACH, messageCursor, messageSince } from '../actions/messages';
import { inScene, runHops, runHopsBudget } from '../actions/run-hops';
import { castWhenFree, CAST_CLICKS, missingRunes, TELEPORT_WAIT_TICKS, type TeleportSpell } from '../actions/teleport';
import { useOnLocAction } from '../actions/use';
import { log, type Op, send, wait } from '../core/op';
import { refuseSkillLevel } from '../lib/preflight';
import { ESSENCE, ESSENCE_ROCK_SPOTS, inEssenceMine, inTempleSquare } from '../lib/runecraft';
import {
    ESSENCE_ROCK_ID,
    FALADOR_STOP,
    LOOP_ALTAR_NAMES,
    LOOP_ALTARS,
    OUT_SPELL,
    tilesToRock,
    TO_MONKS,
    TRIP_RUNES,
    VARROCK_STOP,
} from '../lib/runecraft-loop';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { chebyshev, countItems, exactName, INVENTORY_SLOTS } from '../lib/util';
import { posOf, wizardClickOver } from './runecraft-loop/lapse';
import {
    BOARD_TICKS,
    BOOTH_TICKS,
    bankKit,
    boothInScene,
    byEntrana,
    GANGPLANK_TICKS,
    goAshore,
    type Kit,
    kitReady,
    MINE_KIT,
    monkIn,
    PICKAXE,
    refusedWorn,
    sail,
    SHIP_KIT,
} from './runecraft-loop/law';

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
/**
 * One try at the wizard, however many clicks it takes: he is published within about 15 tiles, and the run to him from
 * there, his door and his delay take 15 to 20 ticks.
 */
const WIZARD_TICKS = 60;
/** The longest one click on him is waited out: past it he has left the view. */
const WIZARD_CLICK_TICKS = 30;
/** One opening of Cromperty's door. */
const DOOR_TICKS = 15;
const FAIL_LIMIT = 3;

const WAY_FAILS = failStreak({
    name: 'wayFails',
    limit: FAIL_LIMIT,
    // The longest way of any trip: from the Falador East bank to Port Sarim.
    worstTicks: runHopsBudget(FALADOR_STOP.booth, TO_MONKS),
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
    worstTicks: WIZARD_TICKS + DOOR_TICKS,
    what: 'tries at the wizard',
});
const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: FAIL_LIMIT,
    worstTicks: CAST_CLICKS + TELEPORT_WAIT_TICKS,
    what: 'casts',
});
const CRAFT_FAILS = failStreak({ name: 'craftFails', limit: FAIL_LIMIT, worstTicks: EFFECT_TICKS, what: 'crafts' });
const MINE_FAILS = failStreak({ name: 'mineFails', limit: FAIL_LIMIT, worstTicks: FIRST_ORE_TICKS, what: 'swings' });
const BANK_FAILS = failStreak({
    name: 'bankFails',
    limit: FAIL_LIMIT,
    worstTicks: BOOTH_TICKS + OPEN_BANK_WAIT_TICKS + TRANSFER_ATTEMPTS * BANK_TRANSFER_WAIT_TICKS,
    what: 'bank stops',
});
const SHIP_FAILS = failStreak({
    name: 'shipFails',
    limit: FAIL_LIMIT,
    worstTicks: Math.max(BOARD_TICKS, GANGPLANK_TICKS),
    what: 'tries at the crossing',
});
const SILENT = [WAY_FAILS, USE_FAILS, WIZARD_FAILS, CAST_FAILS, CRAFT_FAILS, MINE_FAILS, BANK_FAILS, SHIP_FAILS];

const Params = z.object({
    altar: z
        .enum(LOOP_ALTAR_NAMES)
        .describe(
            'Which altar to bind at. `air` is the start (Runecraft 1); `body` pays the most XP a tick; `law` (Runecraft 54) makes Law runes: 25 a trip for the 2 it casts.',
        ),
    keepRunes: z
        .boolean()
        .default(false)
        .describe(
            'Keep the crafted runes. By default they are dropped each trip, as their slot holds one more essence (air and law runes are always kept).',
        ),
});
type LoopParams = z.infer<typeof Params>;
interface LoopMemory {
    trips: number;
    /** Wielding the pickaxe was refused (Attack too low): it stays in the pack, an essence a trip. */
    wieldRefused?: boolean;
}
type Ctx = TaskContext<LoopParams, LoopMemory>;

const altarOf = (ctx: Ctx) => LOOP_ALTARS[ctx.params.altar];
const essence = (s: BotWorldState) => countItems(s, ESSENCE);
const full = (s: BotWorldState) => s.inventory.length >= INVENTORY_SLOTS;
const isLaw = (ctx: Ctx) => ctx.params.altar === 'law';
const inTemple = (ctx: Ctx, s: BotWorldState) => inTempleSquare(s, altarOf(ctx).square);
const underground = (ctx: Ctx, s: BotWorldState) => inEssenceMine(s) || inTemple(ctx, s);
const held = (s: BotWorldState, name: string): InventoryItem | undefined =>
    s.inventory.find(i => exactName(name).test(i.name));
const onWay = (s: BotWorldState, tiles: readonly { x: number; z: number }[]) =>
    tiles.some(t => chebyshev(posOf(s), t) <= ON_WAY_TILES);

/** What the pack lacks for one trip's two casts. */
const tripRunes = (ctx: Ctx, s: BotWorldState): string[] =>
    missingRunes(s, { ...OUT_SPELL, runes: altarOf(ctx).runes });

const wayToWizard = (ctx: Ctx) => {
    const { back, wizard } = altarOf(ctx);
    return [back.dest, ...(isLaw(ctx) ? VARROCK_STOP.hops : []), ...wizard.hops];
};
/** On a law trip, between the wizard and the ship or back, where its two bank stops are. */
const surfaceLeg = (ctx: Ctx, s: BotWorldState, laden: boolean) =>
    isLaw(ctx) && !underground(ctx, s) && !byEntrana(s) && essence(s) > 0 === laden;
const toShip = (ctx: Ctx, s: BotWorldState) =>
    surfaceLeg(ctx, s, true) && onWay(s, [OUT_SPELL.dest, ...FALADOR_STOP.hops, ...TO_MONKS]);
const toWizard = (ctx: Ctx, s: BotWorldState) => surfaceLeg(ctx, s, false) && onWay(s, wayToWizard(ctx));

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

const wizardIn = (ctx: Ctx, s: BotWorldState): NearbyNpc | undefined =>
    s.nearbyNpcs.find(n => altarOf(ctx).wizard.name.test(n.name));
const shutDoor = (ctx: Ctx, s: BotWorldState): NearbyLoc | undefined =>
    s.nearbyLocs.find(
        l => l.options.some(o => OPEN.test(o)) && altarOf(ctx).wizard.door.some(d => d.x === l.x && d.z === l.z),
    );

/** Crafted runes the casts use (air, law) are kept: they pay for the trips. */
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

/** Opens the wizard's door if someone has shut it. */
/** The wizard's door is shut between him and the bot: a click on him would not reach. */
function shutOut(ctx: Ctx, s: BotWorldState): boolean {
    const wizard = wizardIn(ctx, s);
    return !!shutDoor(ctx, s) && !!wizard && wizard.reachable !== true;
}
function* openDoor(ctx: Ctx): Op<void> {
    yield* interactLoc(shutDoor(ctx, ctx.state())!, OPEN);
    yield* wait("open the wizard's door", s => !shutDoor(ctx, s), DOOR_TICKS);
}
function* askWizard(ctx: Ctx): Op<Outcome> {
    const { label } = altarOf(ctx).wizard;
    const end = ctx.state().tick + WIZARD_TICKS;
    let why = 'no teleport beside him';
    while (ctx.state().tick < end && !inEssenceMine(ctx.state())) {
        const from = ctx.state();
        const wizard = wizardIn(ctx, from);
        if (!wizard) {
            why = 'he is out of sight';
            break;
        }
        if (shutOut(ctx, from)) {
            yield* openDoor(ctx);
            continue;
        }
        const sent = yield* interactNpc(wizard, TELEPORT_OPTION);
        if (!sent.ok) {
            if (sent.reason === 'no-option') return { fail: `${label}: ${sent.message}` };
            why = sent.message;
        }
        const over = wizardClickOver(
            from,
            wizard,
            s => wizardIn(ctx, s),
            s => shutOut(ctx, s),
        );
        yield* wait(
            'teleport to the essence mine',
            s => inEssenceMine(s) || over(s),
            Math.min(WIZARD_CLICK_TICKS, end - from.tick),
        );
    }
    if (inEssenceMine(ctx.state())) {
        WIZARD_FAILS.clear(ctx);
        return;
    }
    yield* log(`${label} did not teleport the bot: ${why}`);
    return WIZARD_FAILS.miss(ctx, why);
}

/** One stop at a law trip's bank: the run into the booth's scene, then the bank. */
function* bankStop(ctx: Ctx, kit: Kit, onward: { x: number; z: number }): Op<Outcome> {
    const { stop } = kit;
    if (!boothInScene(ctx.state(), kit)) {
        const way = yield* runWay(ctx, stop.hops, s => boothInScene(s, kit), stop.label);
        if (!way.ok) return way.outcome;
    }
    const r = yield* bankKit(ctx, kit, onward);
    if (r.ok) {
        BANK_FAILS.clear(ctx);
        return;
    }
    yield* log(r.message);
    // Nothing is under way at the first stop, so a bank out of a trip's runes ends the loop as a pack out of them does.
    if (r.short && !kit.pickaxe) return { fail: r.message, code: 'stranded' };
    if (r.short?.every(x => / rune$/i.test(x)))
        return { done: `teleport runes spent after ${ctx.memory.trips} trips: ${r.message}`, code: 'runes-spent' };
    return r.short ? { fail: r.message } : BANK_FAILS.miss(ctx, r.message);
}

export default defineTask({
    name: 'runecraft-loop',
    description:
        'Loops Runecraft with teleports. ' +
        'Wizard Cromperty in East Ardougne sends the bot to the Rune Essence Mine; it mines a full pack, casts Falador ' +
        "Teleport from the mine, runs to the altar's ruins, binds the essence, drops the runes and casts Ardougne " +
        'Teleport from the temple. Runs until stopped, from any point of the loop; started elsewhere it teleports to ' +
        'the loop first. Done when the runes left do not pay for another trip. ' +
        'For `law` it goes by Aubury and Varrock Teleport instead, banks the pickaxe at Falador East, takes the ship ' +
        'from Port Sarim to Entrana, and takes the pickaxe back at Varrock East; the Laws are kept.',
    rules: [
        `Needs the altar's Runecraft level (${LOOP_ALTAR_NAMES.map(n => `${n} ${LOOP_ALTARS[n].level}`).join(', ')}) and its talisman, Rune Mysteries, and a pickaxe (worn, to free its slot).`,
        `\`air\` and \`body\`: Magic ${LOOP_ALTARS.body.back.level}, Plague City with the Ardougne scroll read, and the talisman and pickaxe held. A trip spends ${TRIP_RUNES.map(r => `${r.count} ${r.name}`).join(', ')}; with fewer the task starts only in the mine, in the temple or with essence held. Every other item held costs an essence a trip.`,
        `\`law\`: a trip spends ${LOOP_ALTARS.law.runes.map(r => `${r.count} ${r.name}`).join(', ')} and makes 25 Law. Its banks hold what the pack does not: the talisman, the pickaxe and the runes may start in either, and anything else in the pack is banked. Falador Teleport needs Magic ${OUT_SPELL.level}. The Entrana monk takes no weapon or armour, so the task refuses to start with any worn (neck, feet, ring and ammunition slots aside) but the pickaxe.`,
        "Without `keepRunes` a held stack of the altar's rune is dropped whole, runes held before the run included: bank them first. Air and law runes are never dropped, as they pay for the casts.",
    ],
    outcomes: {
        'runes-spent': 'The teleport runes left do not pay for another trip.',
        stranded:
            'In the middle of a trip the runes for the next cast ran out, or a law trip found its talisman or a rune gone.',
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
            refuseSkillLevel(s, 'Magic', a.back.level, a.back.name) ??
            refuseSkillLevel(s, 'Magic', OUT_SPELL.level, OUT_SPELL.name);
        if (low) return low;
        if (isLaw(ctx)) {
            // What the pack lacks is in the banks. The worn gear is looked at here, not first by the monk.
            const worn = refusedWorn(s);
            return worn.length > 0
                ? `the monk of Entrana refuses ${worn.map(i => i.name).join(', ')}: take it off`
                : null;
        }
        if (!held(s, a.talisman)) return `no ${a.talisman} in the inventory`;
        if (![...s.inventory, ...s.equipment].some(i => PICKAXE.test(i.name))) return 'no pickaxe held or worn';
        const missing = tripRunes(ctx, s);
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
            when: ctx => inTemple(ctx, ctx.state()) && essence(ctx.state()) > 0,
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
            when: ctx => inTemple(ctx, ctx.state()),
            *run(ctx) {
                return yield* cast(ctx, altarOf(ctx).back);
            },
        },
        {
            name: 'bank-pickaxe',
            when: ctx => toShip(ctx, ctx.state()) && !kitReady(ctx.state(), SHIP_KIT),
            run: ctx => bankStop(ctx, SHIP_KIT, TO_MONKS[3]!),
        },
        {
            name: 'sail',
            when: ctx => toShip(ctx, ctx.state()),
            *run(ctx) {
                const way = yield* runWay(ctx, TO_MONKS, s => !!monkIn(s), 'the monks of Entrana');
                if (!way.ok) return way.outcome;
                const r = yield* sail(ctx, monkIn(way.state)!);
                if (r.ok) {
                    SHIP_FAILS.clear(ctx);
                    return;
                }
                yield* log(r.message);
                return r.refused ? { fail: r.message } : SHIP_FAILS.miss(ctx, r.message);
            },
        },
        {
            name: 'ashore',
            when: ctx => isLaw(ctx) && byEntrana(ctx.state()) && (ctx.state().player?.level ?? 0) > 0,
            *run(ctx) {
                const r = yield* goAshore(ctx);
                if (r.ok) {
                    SHIP_FAILS.clear(ctx);
                    return;
                }
                return SHIP_FAILS.miss(ctx, r.message);
            },
        },
        {
            name: 'to-altar',
            when: ctx => essence(ctx.state()) > 0,
            *run(ctx) {
                const a = altarOf(ctx);
                const there = isLaw(ctx) ? byEntrana(ctx.state()) : onWay(ctx.state(), [OUT_SPELL.dest, ...a.hops]);
                if (!there) return yield* cast(ctx, OUT_SPELL);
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
                    st => inTemple(ctx, st) || !!messageSince(st, cursor, CANT_REACH),
                    chebyshev(posOf(s), a.ruins) + EFFECT_TICKS,
                );
                if (inTemple(ctx, w.state)) {
                    USE_FAILS.clear(ctx);
                    return;
                }
                const why = sent.success ? 'no teleport' : sent.message;
                yield* log(`using the talisman on the ruins: ${why}`);
                return USE_FAILS.miss(ctx, why);
            },
        },
        {
            name: 'bank-talisman',
            when: ctx => toWizard(ctx, ctx.state()) && !kitReady(ctx.state(), MINE_KIT),
            run: ctx => bankStop(ctx, MINE_KIT, altarOf(ctx).wizard.hops[2]!),
        },
        {
            // On the run to the wizard, which it does not stop.
            name: 'wield',
            when: ctx =>
                toWizard(ctx, ctx.state()) &&
                !ctx.memory.wieldRefused &&
                ctx.state().inventory.some(i => PICKAXE.test(i.name)),
            *run(ctx) {
                const pickaxe = ctx.state().inventory.find(i => PICKAXE.test(i.name))!;
                const r = yield* equip(ctx, pickaxe);
                if (r.ok) return;
                ctx.memory.wieldRefused = true;
                yield* log(`${r.message}: it stays in the pack`);
            },
        },
        {
            // The law loop's runes are counted at its bank.
            name: 'runes-spent',
            when: ctx => !isLaw(ctx) && tripRunes(ctx, ctx.state()).length > 0,
            run: ctx => ({
                done: `teleport runes spent after ${ctx.memory.trips} trips: another needs ${tripRunes(ctx, ctx.state()).join(', ')}`,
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
                const { back, wizard } = altarOf(ctx);
                if (!onWay(ctx.state(), wayToWizard(ctx))) return yield* cast(ctx, back);
                const way = yield* runWay(ctx, wizard.hops, s => !!wizardIn(ctx, s), wizard.label);
                if (!way.ok) return way.outcome;
                return yield* askWizard(ctx);
            },
        },
    ],
});
