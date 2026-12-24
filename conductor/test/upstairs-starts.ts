// Phases of plans that began on an upper floor in real runs (fixtures/upstairs-starts.json.gz, written by
// fixtures/make-upstairs-starts.ts): the first state, the task and its params, and the first thing the run did there that is
// no walk. A walk that takes the wrong floor for its target's shows as another staircase first, or none.
import { readFileSync } from 'node:fs';
import type { BotAction, BotWorldState } from '../../sdk/types';
import { collisionPaths } from '../actions/paths';
import { loadTask } from '../lib/catalog';
import { walking } from './react';
import { simulate } from './simulate';

export interface UpstairsStart {
    plan: string;
    phase: string;
    task: string;
    params: unknown;
    bank?: Record<string, number>;
    state: BotWorldState;
    /** The recorded run's first act (`actOf`). */
    act: string;
}

/** An act by what it was done to: a loc or a ground item by its tile, else its kind. */
export const actOf = (a: BotAction): string =>
    a.type === 'interactLoc' || a.type === 'pickupItem' ? `${a.type} ${a.x},${a.z}` : a.type;

/** Ticks a phase has to walk to its first act. */
const LOOK_TICKS = 150;

/** What today's code does first from there, on the real map with the first state's things in view; `none` within LOOK_TICKS. */
export async function firstAct(start: Omit<UpstairsStart, 'act'>): Promise<string> {
    let act: string | undefined;
    const walk = walking();
    await simulate(await loadTask(start.task), {
        params: start.params,
        timeline: [start.state],
        pathfinder: collisionPaths,
        bank: start.bank,
        stops: [{ kind: 'ticks', ticks: LOOK_TICKS }],
        externalStop: () => (act ? 'seen' : null),
        react: (action, state) => {
            if (action.type !== 'walkTo') act ??= actOf(action);
            return walk(action, state);
        },
    });
    return act ?? 'none';
}

const FIXTURE = new URL('./fixtures/upstairs-starts.json.gz', import.meta.url);
export const upstairsStarts = (): UpstairsStart[] =>
    JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(FIXTURE)))) as UpstairsStart[];
