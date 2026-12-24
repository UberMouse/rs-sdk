import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { closeModalUntil } from '../actions/modal';
import { sendUseOnLoc } from '../actions/interact';
import { log, type Op, send, wait } from '../core/op';
import { configId } from '../lib/packs';
import { BEAT_TICKS, COAL_BEATS, FULL_BEATS } from '../lib/regicide-still';
import { walkToSpotSilentTicks, walkToSpotStep } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask } from '../lib/task';
import { exactName } from '../lib/util';

const FAIL_LIMIT = 3;
const SPOT = { x: 2928, z: 3211, tolerance: 3 };
const TAR = exactName('Barrel of coal-tar');
const NAPHTHA = exactName('Barrel of naphtha');
const COAL = exactName('Coal');
const PANEL = 'regicide_still';
/** Its buttons: the gas valve one turn on, the tar one turn on (twice, for all of it), and a coal on the fire. */
const button = (n: number) => configId('interface', `${PANEL}:com_${n}`)!;
const VALVES = [button(130), button(132), button(132)];
const STOKE = button(120);
const DISTIL_TICKS = FULL_BEATS * BEAT_TICKS;
const CLOSE_TICKS = 5;
const FILL_TICKS = 12;

const FAILS = failStreak({ name: 'fails', limit: FAIL_LIMIT, worstTicks: DISTIL_TICKS, what: 'tries' });
const held = (s: BotWorldState, name: RegExp) =>
    s.inventory.filter(i => name.test(i.name)).reduce((n, i) => n + i.count, 0);
const panelOpen = (s: BotWorldState) => s.interface.isOpen && s.interface.interfaceId === configId('interface', PANEL);

function* press(componentId: number, reason: string): Op<void> {
    yield* send({ type: 'clickComponent', componentId, reason: `still: ${reason}` });
}

export default defineTask({
    name: 'regicide-still',
    description:
        'Distils a Barrel of coal-tar into a Barrel of naphtha in the fractionalizing still at Rimmington (Regicide): fills it, sets the valves and stokes it by the clock. Done with the naphtha in the pack.',
    rules: [`Needs a Barrel of coal-tar and ${COAL_BEATS.length} Coal in the pack; a try that fails costs both.`],
    outcomes: {
        distilled: 'A Barrel of naphtha is in the pack.',
        'no-item': 'The tar or the coal is not in the pack.',
    },
    spots: ['The still is at (2927,3212), north-west of Rimmington, beside the Chemist.'],
    params: z.object({}),
    memory: () => ({ filledAt: undefined as number | undefined, thrown: 0, valves: false }),
    // the panel is this task's
    allow: ['interface'],
    silent: [walkToSpotSilentTicks(FAIL_LIMIT), FAILS, DISTIL_TICKS + CLOSE_TICKS],
    stepTimeoutMs: 120_000,
    steps: [
        {
            name: 'distilled',
            when: ctx => !panelOpen(ctx.state()) && held(ctx.state(), NAPHTHA) > 0,
            run: () => ({ done: 'the barrel is full of naphtha', code: 'distilled' }),
        },
        {
            name: 'distil',
            when: ctx => panelOpen(ctx.state()),
            *run(ctx) {
                const m = ctx.memory;
                m.filledAt ??= ctx.state().tick;
                if (!m.valves) {
                    m.valves = true;
                    for (const valve of VALVES) yield* press(valve, 'valve');
                }
                // the still runs its first beat BEAT_TICKS after it is filled, and what is pressed now is there a tick later
                for (; m.thrown < COAL_BEATS.length; m.thrown++) {
                    const due = m.filledAt + (COAL_BEATS[m.thrown]! - 1) * BEAT_TICKS;
                    yield* wait(`coal ${m.thrown + 1}`, s => s.tick >= due || !panelOpen(s), DISTIL_TICKS);
                    if (!panelOpen(ctx.state())) return FAILS.miss(ctx, 'the still was closed');
                    yield* press(STOKE, 'coal');
                }
                const full = m.filledAt + (FULL_BEATS + 1) * BEAT_TICKS;
                yield* wait('the barrel to fill', s => s.tick >= full || !panelOpen(s), DISTIL_TICKS);
                yield* closeModalUntil(ctx, 'still', s => !panelOpen(s), CLOSE_TICKS);
                const w = yield* wait('the naphtha', s => held(s, NAPHTHA) > 0, CLOSE_TICKS);
                yield* log(`still: ${held(w.state, NAPHTHA) > 0 ? 'full' : 'not full'} at the close`);
                Object.assign(m, { filledAt: undefined, thrown: 0, valves: false });
                return held(w.state, NAPHTHA) > 0 ? undefined : FAILS.miss(ctx, 'no naphtha at the close');
            },
        },
        walkToSpotStep(FAIL_LIMIT, { at: () => SPOT }),
        {
            name: 'fill',
            when: () => true,
            *run(ctx) {
                const s = ctx.state();
                const tar = s.inventory.find(i => TAR.test(i.name));
                if (!tar) return { fail: 'no Barrel of coal-tar', code: 'no-item' };
                const coal = held(s, COAL);
                if (coal < COAL_BEATS.length) return { fail: `${coal} of ${COAL_BEATS.length} Coal`, code: 'no-item' };
                const still = s.nearbyLocs.find(l => l.id === configId('loc', 'regicide_fractionalizing_still'));
                if (!still) return FAILS.miss(ctx, 'the still is not in sight');
                const sent = yield* sendUseOnLoc(tar, still);
                // the next step runs on the tick the panel shows: the still's clock starts there
                const w = yield* wait('the still to fill', panelOpen, FILL_TICKS);
                if (w.kind === 'timeout') return FAILS.miss(ctx, sent.ok ? 'the still did not open' : sent.message);
            },
        },
    ],
});
