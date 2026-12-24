import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { EAT_ATTEMPT_TICKS, eat } from '../actions/eat';
import { messageCursor, messageSince } from '../actions/messages';
import { log, type Op, send, ticks, wait } from '../core/op';
import { findFood } from '../lib/interrupts';
import { configId } from '../lib/packs';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome } from '../lib/task';
import { hpMissing } from '../lib/threat';
import { exactName } from '../lib/util';

/** Just inside the doors: his bolts fall on x 2136 to 2141, z 4639 to 4650, and nowhere else. */
const REFUGE = { x: 2142, z: 4647 };
const TEMPLE = { x0: 2130, x1: 2143, z0: 4639, z1: 4656 };
const WELL = { id: configId('loc', 'cave_temple_altar')!, x: 2136, z: 4647 };
const IBAN = configId('npc', 'iban')!;
/** He raises his arm every CYCLE ticks, and with it begin 8 ticks of bolts: 25 a tick, 5 to 10 damage each, several can hit at once. */
const ARM = configId('seq', 'sitting_throne_attack')!;
const CYCLE = 10;
/**
 * A bot whose first steps show this long after his arm went up runs while the last bolts fall behind it, and throws in
 * the two ticks without any. The click goes out earlier by the ticks the server took to answer the last one.
 */
const STEPS_AT = 7;
const PROMPT = 1;
/** Steps that show later than this end their run in his next bolts: back to the doors, and earlier the next time. */
const LATEST_STEPS = STEPS_AT + 1;
const LATEST_ANSWER = 5;
const ARM_WAIT_TICKS = CYCLE + 2;
/** The run to the well and the first words of the throw. */
const THROW_TICKS = 6;
/** The words of his end, to where the bot is thrown out. */
const END_TICKS = 40;
const BACK_TICKS = 6;
/** Bites heal this much or more: nothing is eaten for less, but to have ENOUGH. */
const HUNGRY = 9;
/** No throw with fewer Hitpoints, or the most the bot can have: a tick in the bolts is up to 10 from each of several. */
const ENOUGH = 60;
/** A Hitpoint comes back every 100 ticks. */
const REST_TICKS = 110;

const THROWN = /You throw the doll of Iban into the pit/;
const TRIES = failStreak({
    name: 'tries',
    limit: 12,
    worstTicks: ARM_WAIT_TICKS + STEPS_AT + THROW_TICKS,
    what: 'throws',
});
const RESTS = failStreak({ name: 'rests', limit: 3, worstTicks: REST_TICKS, what: 'rests' });
const BITES = failStreak({ name: 'bites', limit: 4, worstTicks: EAT_ATTEMPT_TICKS, what: 'bites' });
const DOLL = exactName('Doll of iban');

const inTemple = (s: BotWorldState) => {
    const p = s.player;
    return (
        !!p &&
        p.level === 1 &&
        p.worldX >= TEMPLE.x0 &&
        p.worldX <= TEMPLE.x1 &&
        p.worldZ >= TEMPLE.z0 &&
        p.worldZ <= TEMPLE.z1
    );
};
const weak = (s: BotWorldState) => s.player!.hp < Math.min(ENOUGH, s.player!.maxHp);
const armUp = (s: BotWorldState) => s.nearbyNpcs.some(n => n.id === IBAN && n.animId === ARM);

export default defineTask({
    name: 'iban',
    description:
        "Throws the finished doll into Iban's well (Underground Pass), from inside his temple's doors: eats, or rests without food, out of his bolts' reach until it has 60 Hitpoints or all it can have, and runs to the well in the two ticks of ten in which none fall. Done `dead` once he is, with the bot thrown out of the temple.",
    rules: ['Starts inside the temple, dressed as his follower, with the Doll of iban and its four parts.'],
    outcomes: {
        dead: 'Iban is dead and the bot is out of the temple.',
        'no-item': 'The Doll of iban is not in the pack.',
        outside: 'The bot is not in the temple.',
    },
    params: z.object({}),
    memory: () => ({ thrown: false, answersIn: PROMPT }),
    diagnostics: ctx => ({ diagnostics: { answersIn: ctx.memory.answersIn } }),
    startInCombat: () => true,
    handsOver: () => true,
    silent: [TRIES, BITES, RESTS, END_TICKS],
    stepTimeoutMs: 60_000,
    steps: [
        {
            name: 'outside',
            when: ctx => !inTemple(ctx.state()),
            run: ctx =>
                ctx.memory.thrown
                    ? { done: 'Iban is dead', code: 'dead' }
                    : { fail: 'not in the temple', code: 'outside' },
        },
        {
            name: 'end',
            when: ctx => ctx.memory.thrown,
            *run(ctx) {
                const w = yield* wait('the way out', s => !inTemple(s), END_TICKS);
                if (w.kind === 'timeout') ctx.memory.thrown = false;
            },
        },
        {
            name: 'refuge',
            when: ctx => ctx.state().player!.worldX < REFUGE.x,
            *run(ctx): Op<Outcome> {
                yield* send({ type: 'walkTo', ...REFUGE, running: true, reason: "out of the bolts' reach" });
                const w = yield* wait('the doors', s => s.player!.worldX >= REFUGE.x, BACK_TICKS);
                return w.kind === 'timeout' ? TRIES.miss(ctx, 'the bot does not get back to the doors') : undefined;
            },
        },
        {
            name: 'eat',
            when: ctx => (hpMissing(ctx.state()) >= HUNGRY || weak(ctx.state())) && !!findFood(ctx.state()),
            *run(ctx): Op<Outcome> {
                const r = yield* eat(ctx, findFood(ctx.state())!, EAT_ATTEMPT_TICKS);
                if (!r.ok) return BITES.miss(ctx, r.message);
                BITES.clear(ctx);
            },
        },
        {
            // no food left: nothing hits here by the doors, and Hitpoints come back
            name: 'rest',
            when: ctx => weak(ctx.state()),
            *run(ctx): Op<Outcome> {
                const { hp } = ctx.state().player!;
                const w = yield* wait('a Hitpoint', s => s.player!.hp > hp, REST_TICKS);
                if (w.kind === 'timeout') return RESTS.miss(ctx, `no Hitpoint back at ${hp}`);
                RESTS.clear(ctx);
            },
        },
        {
            name: 'throw',
            when: () => true,
            *run(ctx): Op<Outcome> {
                const arm = yield* wait("Iban's arm", armUp, ARM_WAIT_TICKS);
                if (arm.kind === 'timeout') return TRIES.miss(ctx, 'Iban is not to be seen');
                yield* ticks(STEPS_AT - ctx.memory.answersIn);
                const doll = ctx.state().inventory.find(i => DOLL.test(i.name));
                if (!doll) return { fail: 'no Doll of iban', code: 'no-item' };
                const cursor = messageCursor(ctx.state());
                const thrown = (s: BotWorldState) => messageSince(s, cursor, THROWN) !== null;
                yield* send({
                    type: 'useItemOnLoc',
                    itemSlot: doll.slot,
                    x: WELL.x,
                    z: WELL.z,
                    locId: WELL.id,
                    reason: 'the doll into the well',
                });
                const sent = ctx.state().tick;
                const off = yield* wait('the first steps', s => s.player!.worldX < REFUGE.x, LATEST_ANSWER);
                if (off.kind === 'timeout') return TRIES.miss(ctx, 'the bot does not set off');
                ctx.memory.answersIn = Math.max(PROMPT, off.state.tick - sent);
                if (off.state.tick - arm.state.tick > LATEST_STEPS) {
                    yield* send({ type: 'walkTo', ...REFUGE, running: true, reason: 'too late: back to the doors' });
                    yield* wait('the doors', s => s.player!.worldX >= REFUGE.x || thrown(s), BACK_TICKS);
                    ctx.memory.thrown = thrown(ctx.state());
                    return ctx.memory.thrown ? undefined : TRIES.miss(ctx, 'his pause was missed');
                }
                yield* wait('the throw', thrown, THROW_TICKS);
                ctx.memory.thrown = thrown(ctx.state());
                if (ctx.memory.thrown) return;
                yield* log(`iban: no throw, hp ${ctx.state().player!.hp}`);
                return TRIES.miss(ctx, 'the doll did not reach the well');
            },
        },
    ],
});
