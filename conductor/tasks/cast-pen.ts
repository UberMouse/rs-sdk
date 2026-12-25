import { z } from 'zod/v4';
import { Spells } from '../../sdk/spells';
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { CAST_RESEND_TICKS, CAST_WAIT_TICKS, cast } from '../actions/cast';
import { castOnItem } from '../actions/cast-item';
import { log, type Op, send, ticks, wait } from '../core/op';
import { AreaSchema } from '../lib/area';
import { COMBAT_SPELL_NAMES, COMBAT_SPELLS, STAFF_RUNES } from '../lib/spells';
import { delayTicks } from '../lib/state-lag';
import { failStreak } from '../lib/streak';
import { facesListedPlayer, facingPlayer } from '../lib/threat';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { findSkill } from '../lib/util';
import { npcDead } from './combat/targets';

const CAST_FAIL_LIMIT = 6;
const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: CAST_FAIL_LIMIT,
    worstTicks: CAST_WAIT_TICKS + 1,
    what: 'casts',
});
/** A target another player fights, or that no line reaches, is left alone this long; single-way combat lets go after 8. */
const PASS_OVER_TICKS = 10;
/** The slowest of the jail's prisoners is back in 100 ticks. */
const DEFAULT_WAIT_TICKS = 150;
const HIGH_ALCHEMY = { name: 'High Level Alchemy', level: 55, runes: { 'Nature rune': 1, 'Fire rune': 5 } };
/** The alch script's `p_delay(3)` (alchemy.rs2): what is sent before it is over the server drops. */
const ALCH_DELAY = 3;
/**
 * A click that shows nothing for this long was dropped (one that ran late into the delay before it), and is sent again: twice the
 * round trip to the public server. The long waits of the other tasks cost 12 ticks for each.
 */
const LOST_TICKS = 5;
/** Alchs in a row without effect before the run goes on without them. */
const ALCH_MISS_LIMIT = 3;

const Params = z.object({
    targets: z.array(z.string().trim().min(1)).min(1).describe('Exact names of the monsters to cast at.'),
    area: AreaSchema.describe('Where those monsters stand: only the ones inside are cast at.'),
    level: z.number().int().min(2).max(99).describe('Stop at this base Magic level.'),
    spells: z
        .array(z.enum(COMBAT_SPELL_NAMES))
        .min(1)
        .default([...COMBAT_SPELL_NAMES])
        .describe('The spells it may cast; the highest one the level and the runes held allow is taken for each cast.'),
    inOrder: z
        .boolean()
        .default(false)
        .describe(
            'Take the first of `spells` that the level and the runes allow, in the order given, not the highest.',
        ),
    waitTicks: z
        .number()
        .int()
        .min(1)
        .default(DEFAULT_WAIT_TICKS)
        .describe('How long to wait in a row with no free target before failing `no-target`.'),
    alch: z
        .array(z.string().trim().min(1))
        .default([])
        .describe(
            'Exact names of items to cast High Level Alchemy on in the delay after each spell and while no target is free, ' +
                'one a time: a cast with one takes 6 ticks, alone 5. Runes may be named, stacked they take one slot. Needs Nature runes, and 5 Fire runes each or a worn Staff of fire; without them it goes on with the spells alone.',
        ),
});
type PenParams = z.infer<typeof Params>;
export type SpellName = PenParams['spells'][number];

interface PenMemory {
    /** The last cast that paid: its tick and target. */
    last: { tick: number; index: number } | null;
    /** Targets passed over, by index, until that tick. */
    passed: Map<number, number>;
    /** Since when there has been no target. */
    idleSince: number | null;
    casts: number;
    /** Until when the last alch holds the player: the server drops what is sent before. */
    heldUntil: number;
    alchs: number;
    alchMisses: number;
}
type Ctx = TaskContext<PenParams, PenMemory>;

const magicLevel = (s: BotWorldState) => findSkill(s, 'Magic')?.baseLevel ?? 1;
/** The level casts are checked against: a drained one refuses the spell. */
const magicNow = (s: BotWorldState) => findSkill(s, 'Magic')?.level ?? 1;

const inPack = (s: BotWorldState, name: string) => s.inventory.reduce((n, i) => (i.name === name ? n + i.count : n), 0);
/** The pack and the worn staff pay for these runes, with `fireKept` Fire runes left over. */
function paysRunes(s: BotWorldState, runes: Record<string, number>, fireKept = 0): boolean {
    const free = new Set(s.equipment.map(i => STAFF_RUNES[i.name]));
    return Object.entries(runes).every(
        ([rune, n]) => free.has(rune) || inPack(s, rune) - (rune === 'Fire rune' ? fireKept : 0) >= n,
    );
}
/** The pack and the worn staff pay for one cast of `spell`. */
export const paysFor = (s: BotWorldState, spell: SpellName): boolean => paysRunes(s, COMBAT_SPELLS[spell].runes);

/** The highest of `spells` the level and the runes held allow. */
export const bestSpell = (s: BotWorldState, spells: readonly SpellName[]): SpellName | undefined =>
    spells
        .filter(name => magicNow(s) >= COMBAT_SPELLS[name].level && paysFor(s, name))
        .sort((a, b) => COMBAT_SPELLS[b].level - COMBAT_SPELLS[a].level)[0];
/**
 * Fire runes the alchs still to come take where no Staff of fire is to be had: an alch makes more of 5 than any spell, and
 * the spells took them from 49 of 117 (played).
 */
export const fireForAlchs = (s: BotWorldState, alch: readonly string[]): number =>
    [...s.equipment, ...s.inventory].some(i => i.name === 'Staff of fire')
        ? 0
        : HIGH_ALCHEMY.runes['Fire rune'] *
          Math.min(
              inPack(s, 'Nature rune'),
              alch.reduce((n, item) => n + inPack(s, item), 0),
          );
function nextSpell({ state, params, memory }: Ctx): SpellName | undefined {
    const s = state();
    const alchs = magicNow(s) >= HIGH_ALCHEMY.level && memory.alchMisses < ALCH_MISS_LIMIT;
    const kept = alchs ? fireForAlchs(s, params.alch) : 0;
    const spells = params.spells.filter(
        name => bestSpell(s, [name]) !== undefined && paysRunes(s, COMBAT_SPELLS[name].runes, kept),
    );
    return params.inOrder ? spells[0] : bestSpell(s, spells);
}

/** In a fight, and with the bot: one an earlier run of the task cast at faces it through the bars from then on. */
const mineBefore = (s: BotWorldState, n: NearbyNpc) => facingPlayer(s).includes(n) && !facesListedPlayer(s, n);

/**
 * The one cast at last while it lives and nobody else has taken it up, else the free one of the highest level: it has the
 * most Hitpoints, so the least of a cast's damage is lost on it. Reach is not asked: a pen's inmates have no route to them, and a spell needs none.
 */
function pick(ctx: Ctx): NearbyNpc | undefined {
    const s = ctx.state();
    const { last, passed } = ctx.memory;
    const { targets, area } = ctx.params;
    const names = new Set(targets.map(t => t.toLowerCase()));
    const live = s.nearbyNpcs.filter(
        n =>
            names.has(n.name.toLowerCase()) &&
            !npcDead(n) &&
            Math.hypot(n.x - area.x, n.z - area.z) <= area.radius &&
            (passed.get(n.index) ?? 0) <= s.tick,
    );
    // just cast at, it need not face the bot yet
    const midCast = (n: NearbyNpc) =>
        n.index === last?.index && s.tick <= last.tick + CAST_RESEND_TICKS && !facesListedPlayer(s, n);
    const free = live.filter(n => !n.inCombat || mineBefore(s, n) || midCast(n));
    return (
        free.find(n => n.index === last?.index) ??
        free.sort((a, b) => b.combatLevel - a.combatLevel || a.distance - b.distance)[0]
    );
}

/** The item for an alch now, if one can be cast. */
function toAlch({ params, memory, state }: Ctx) {
    const s = state();
    if (memory.alchMisses >= ALCH_MISS_LIMIT || magicNow(s) < HIGH_ALCHEMY.level) return undefined;
    return paysRunes(s, HIGH_ALCHEMY.runes) ? s.inventory.find(i => params.alch.includes(i.name)) : undefined;
}
/** Right after a spell, whose own delay an alch fits in, or with nothing to cast at. */
const alchFits = (ctx: Ctx) => {
    const { last, heldUntil } = ctx.memory;
    const { tick } = ctx.state();
    if (tick < heldUntil) return false;
    return last !== null && tick < last.tick + CAST_RESEND_TICKS ? tick === last.tick : pick(ctx) === undefined;
};
/** When the next spell may be sent. */
const freeAt = ({ memory }: Ctx) =>
    Math.max(memory.heldUntil, memory.last === null ? 0 : memory.last.tick + CAST_RESEND_TICKS);

/** `waitTicks` without a cast that landed: every target was somebody else's. */
const waitedOut = ({ state, memory, params }: Ctx): Outcome =>
    state().tick - (memory.idleSince ?? state().tick) >= params.waitTicks
        ? { fail: `no free target for ${params.waitTicks} ticks`, code: 'no-target' }
        : undefined;

/**
 * Clicks an open page away. A level-up opened during the cast delay drops the next cast with no message (28 of 135 at the
 * jail, 9 ticks each until it was sent again), and the delay has the ticks to spare.
 */
function* clearPage(ctx: Ctx): Op<void> {
    const s = ctx.state();
    yield* send({
        type: 'clickDialogOption',
        optionIndex: s.dialog.options[0]?.index ?? 0,
        reason: 'continue level-up dialog',
    });
    yield* ticks(1);
}

export default defineTask({
    name: 'cast-pen',
    description:
        'Trains Magic on monsters shut in a pen or cell, from where the bot stands: the strongest spell the level and the ' +
        'runes held allow, at one target after another, to a Magic level. ' +
        'It neither walks nor buys, and fails when no spell can be paid for or no target is free.',
    rules: [
        'Only for monsters that cannot get at the bot: it carries no food and has no way out of a fight. Stand it within 10 tiles, in sight of them.',
        'A worn elemental staff stands in for its rune; a metal platebody or legs make most casts splash.',
    ],
    outcomes: {
        'no-runes': 'the runes held pay for none of the spells the level allows',
        'no-target': 'no free target showed for `waitTicks` in a row',
    },
    spots: [
        'Port Sarim jail, corridor (3012, 3191): targets Black Knight, Pirate, Thief, Mugger, area { x: 3016, z: 3188, radius: 9 }. Used by plans/jail-magic.ts.',
    ],
    params: Params,
    memory: (): PenMemory => ({
        last: null,
        passed: new Map(),
        idleSince: null,
        casts: 0,
        heldUntil: 0,
        alchs: 0,
        alchMisses: 0,
    }),
    silent: [CAST_FAILS, DEFAULT_WAIT_TICKS],
    // Its own pages, clicked away inside the cast delay.
    allow: ['dialog'],
    // The target shows as a fight for some 20 ticks after the last cast, and nothing can come of it.
    handsOver: () => true,

    preflight(ctx) {
        const s = ctx.state();
        if (magicLevel(s) >= ctx.params.level) return null;
        return bestSpell(s, ctx.params.spells) ? null : 'the runes held pay for none of the spells the level allows';
    },

    steps: [
        {
            name: 'stop-level',
            when: ctx => magicLevel(ctx.state()) >= ctx.params.level,
            run: ctx => ({
                done: `Magic ${magicLevel(ctx.state())} after ${ctx.memory.casts} casts and ${ctx.memory.alchs} alchs`,
            }),
        },
        {
            // Closes an open page as well (OpHeldTHandler clearPendingAction).
            name: 'alch',
            when: ctx => ctx.params.alch.length > 0 && alchFits(ctx) && toAlch(ctx) !== undefined,
            *run(ctx) {
                const { HIGH_ALCHEMY: spell } = Spells;
                const r = yield* castOnItem(ctx, toAlch(ctx)!, spell, HIGH_ALCHEMY.name, undefined, LOST_TICKS);
                if (r.ok) {
                    // counted from the alch seen, not from its click: a late one holds the player longer
                    ctx.memory.heldUntil = ctx.state().tick + delayTicks(ctx.state(), ALCH_DELAY);
                    ctx.memory.alchs++;
                    ctx.memory.alchMisses = 0;
                    return;
                }
                ctx.memory.alchMisses++;
                yield* log(`alch failed: ${r.message}`);
            },
        },
        {
            name: 'clear-page',
            when: ctx => ctx.state().dialog.isOpen,
            run: clearPage,
        },
        {
            name: 'no-runes',
            when: ctx => !nextSpell(ctx),
            run: ctx => ({ fail: `out of runes after ${ctx.memory.casts} casts`, code: 'no-runes' }),
        },
        {
            name: 'cast-delay',
            when: ctx => ctx.state().tick < freeAt(ctx),
            *run(ctx) {
                yield* wait('cast delay', s => s.dialog.isOpen, freeAt(ctx) - ctx.state().tick);
            },
        },
        {
            name: 'cast',
            when: ctx => pick(ctx) !== undefined,
            *run(ctx): Op<Outcome> {
                const npc = pick(ctx)!;
                const spell = nextSpell(ctx)!;
                const r = yield* cast(ctx, npc, COMBAT_SPELLS[spell].component, spell, LOST_TICKS);
                if (r.ok) {
                    CAST_FAILS.clear(ctx);
                    ctx.memory.casts++;
                    ctx.memory.idleSince = null;
                    ctx.memory.last = { tick: ctx.state().tick, index: npc.index };
                    return;
                }
                yield* log(`cast ${spell} on ${npc.name} failed: ${r.message}`);
                if (r.reason === 'no-runes' || r.reason === 'level') return { fail: r.message, code: 'no-runes' };
                // no cast lands: time without a free target, however many are tried
                ctx.memory.idleSince ??= ctx.state().tick;
                // Killed or gone before the cast landed: the next one is due at once.
                if (r.reason === 'target-gone') return;
                // Not after a cast a page dropped: the target is as good as before.
                if (r.reason !== 'timeout' || !ctx.state().dialog.isOpen)
                    ctx.memory.passed.set(npc.index, ctx.state().tick + PASS_OVER_TICKS);
                if (r.reason === 'others-fight') {
                    // theirs now: another one first, also once the ticks it is passed over are up
                    if (ctx.memory.last) ctx.memory.last = { ...ctx.memory.last, index: -1 };
                    return waitedOut(ctx);
                }
                return CAST_FAILS.miss(ctx, r.message);
            },
        },
        {
            name: 'wait-target',
            when: () => true,
            *run(ctx): Op<Outcome> {
                const { tick } = ctx.state();
                ctx.memory.idleSince ??= tick;
                const over = waitedOut(ctx);
                if (over) return over;
                yield* wait('a target', s => s.dialog.isOpen || pick(ctx) !== undefined, 5);
            },
        },
    ],
});
