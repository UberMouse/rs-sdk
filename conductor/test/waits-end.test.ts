// Every task the Iron Man route runs, with the params its plans give it, in worlds where what it is after never comes: the
// target is not there, is there but takes no click, or comes for some ticks, goes and comes back elsewhere, as beside other
// players. Each run has to end by itself, with a reason of the task's own, before its step budget or the engine's watchdog
// ends it; the last world is the hard one, as every walk after the target makes the watchdog start again. The params come
// from the plans, so a new phase is covered without anybody adding it. The accounts: routes-chain.ts.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../sdk/types';
import type { Phase, PlanView } from '../lib/plan';
import { taskLegPlan } from '../lib/route';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { ROCKS } from '../tasks/mining';
import { refusal } from './leg-walk';
import { walking } from './react';
import { type Account, chainAccounts, idByName, stateOf, viewOf } from './routes-chain';
import { simulate } from './simulate';
import { world } from './world';

/** More than the longest patience any phase is given, and far less than a run that never ends. */
const CAP = 1_500;

/** Sets of params tried of one task: the later ones differ in little, and the runs take 40 ms each. */
const KINDS = 12;
/** Plans its whole way again at every look, 2 s a run: bone-route.test.ts has its waits. */
const SLOW = new Set(['bone-route']);

interface Case {
    phase: string;
    task: Phase['task'];
    params: Record<string, unknown>;
    account: Account;
}

type Tile = { x: number; z: number; level?: number };
/** Where the params send the bot. */
function placeOf(params: Record<string, unknown>): Tile | undefined {
    const places = ['at', 'tile', 'spot', 'area', 'to'].map(k => params[k] as Tile | undefined);
    return places.find(p => typeof p?.x === 'number');
}

/** One case for each task and set of params named, from the first account of its leg on which the phase would start. */
async function casesOf(): Promise<Case[]> {
    const { def } = await loadRoute('ironman');
    const { plans } = await loadRoutePlans(def);
    const accounts = chainAccounts();
    const cases = new Map<string, Case>();
    const full = (task: string) => [...cases.values()].filter(c => c.task.name === task).length >= KINDS;
    for (const leg of def.legs.filter(l => !l.skip)) {
        const own = accounts.filter(a => a.leg === leg.name);
        for (const spec of [...(leg.prep ?? []), leg]) {
            const plan = spec.task ? taskLegPlan(spec) : plans.get(spec)!.def;
            for (const phase of plan.phases.filter(p => !SLOW.has(p.task.name))) {
                // its params may take a search of the whole map
                if (full(phase.task.name)) continue;
                for (const a of own.length ? own : accounts.slice(-1)) {
                    const v = {
                        ...viewOf(a),
                        runs: () => 0,
                        timesDone: () => 0,
                        lastDone: () => false,
                        lastFailed: () => false,
                    };
                    const made = caseOf(`${plan.name}/${phase.name}`, phase, a, v);
                    if (!made) continue;
                    const kind = `${phase.task.name} ${Object.keys(made.params).toSorted().join()}`;
                    if (!cases.has(kind)) cases.set(kind, made);
                    break;
                }
            }
        }
    }
    return [...cases.values()];
}
function caseOf(name: string, phase: Phase, a: Account, v: PlanView): Case | undefined {
    try {
        const params = (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Case['params'];
        const to = placeOf(params);
        const account: Account = to ? { ...a, at: [to.x + 1, to.z, to.level ?? 0] } : a;
        phase.task.params.parse(params);
        if (refusal(phase, params, stateOf(account), v)) return undefined;
        return { phase: name, task: phase.task, params, account };
    } catch {
        return undefined; // params that need a phase to have run
    }
}

/** The names the params give, by the key they stand under. */
const named = (value: unknown, key = ''): [key: string, text: string][] =>
    typeof value === 'string'
        ? [[key, value]]
        : Array.isArray(value)
          ? value.flatMap(v => named(v, key))
          : value !== null && typeof value === 'object' && !(value instanceof RegExp)
            ? Object.entries(value).flatMap(([k, v]) => named(v, k))
            : [];
/** A name a pattern matches: its first alternative, bare. */
const plain = (text: string) =>
    text
        .replace(/^\^?(\(\?:|\()?/, '')
        .split('|')[0]!
        .replaceAll(/[\\^$()?]/g, '');
const CLICKS = ['Talk-to', 'Attack', 'Pickpocket', 'Trade', 'Net', 'Bait', 'Lure', 'Cage', 'Harpoon'];
const WORKS = ['Open', 'Mine', 'Chop down', 'Steal-from', 'Pray', 'Pick', 'Use-quickly'];

/** `s` with everything the params name standing `dx` tiles from the bot, in reach. */
function withTargets({ task, params, account }: Case, s: BotWorldState, dx: number): BotWorldState {
    const [x, z] = [account.at[0] + dx, account.at[1]];
    const does = typeof params.option === 'string' ? [plain(params.option)] : [];
    let w = world(s).npc('Fishing spot', x, z, { options: CLICKS }).loc('Bank booth', x, z, { options: WORKS });
    const rock = [params.rock].flat()[0] as keyof typeof ROCKS;
    if (task.name === 'mining') w = w.loc('Rocks', x, z, { id: ROCKS[rock].ids[0], options: WORKS });
    for (const [key, text] of named(params)) {
        const name = plain(text);
        if (!/^(npc|name|target|loc|onLoc|onNpc|tree|item|loot)$/.test(key) || name.length < 3) continue;
        const id = idByName(name);
        if (id && /item|loot/.test(key)) w = w.ground(name, x, z, 1, { id });
        else w = w.npc(name, x, z, { options: [...does, ...CLICKS] }).loc(name, x, z, { options: [...does, ...WORKS] });
    }
    return w.build();
}

/** Ticks a target of the third world stands on one side, and is gone before it stands on the other. */
const THERE = 12;
const GONE = 8;
const WORLDS: Record<string, (c: Case, first: BotWorldState) => BotWorldState[]> = {
    'is not there': (_, first) => [first],
    'takes no click': (c, first) => [withTargets(c, first, -1)],
    'comes and goes': (c, first) => {
        const [east, west] = [withTargets(c, first, 6), withTargets(c, first, -5)];
        return Array.from({ length: CAP }, (_, i) => {
            const at = i % (2 * (THERE + GONE));
            const side = at < THERE + GONE ? east : west;
            return { ...(at % (THERE + GONE) < THERE ? side : first), tick: first.tick + i };
        });
    },
};

/** Runs that end otherwise than by the task's own word, and why that is no harm. */
const KNOWN: Record<string, string> = {};
const met = new Set<string>();

const cases = await casesOf();
describe.each(Object.keys(WORLDS))('what a task is after %s', name => {
    test('every run ends by itself', async () => {
        const wrong: string[] = [];
        for (const c of cases) {
            const { result, driver } = await simulate(c.task, {
                params: c.params,
                timeline: WORLDS[name]!(c, stateOf(c.account)),
                react: walking(),
                bank: Object.fromEntries(c.account.bank.map(s => [s.name, s.count])),
                stops: [{ kind: 'ticks', ticks: CAP }],
            });
            const own = result.status === 'done' || (result.status === 'failed' && result.code !== 'command-cap');
            const why = `${c.task.name}: ${result.code ?? result.status}`;
            if (own && driver.ticksElapsed < CAP) continue;
            if (why in KNOWN) met.add(why);
            else wrong.push(`${c.phase} ${why}: ${result.reason}`);
        }
        expect(wrong).toEqual([]);
    }, 60_000);
});

test('no exception outlives its fault', () => {
    expect([...met].toSorted()).toEqual(Object.keys(KNOWN).toSorted());
});
