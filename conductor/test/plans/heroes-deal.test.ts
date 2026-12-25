// The two plans of Heroes' Quest beside each other, from every state in which the candlesticks are still to be won: neither
// may end, or wait for ever, for what the other one does. Each picks its phases as the runner does, and a small model of the
// mansion says what a phase brings: where the bot stands, what Grip, his keyring, the chest and a trade give.
//
// The model has no crowd, no failed lure and no death; those are heroes-quest.test.ts and the live runs.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type PartnerItem, partnerItemId } from '../../lib/partner';
import type { Phase, PlanDef, PlanView } from '../../lib/plan';
import type { EndedRun } from '../../lib/task';
import { XP_RATE } from '../../lib/xp-rate';
import main from '../../plans/heroes-quest';
import partner from '../../plans/heroes-quest-partner';
import again from '../../plans/heroes-quest-partner-again';
import { HEROES, HEROES_PARTNER } from './gang-journals';
import { resumedView } from './resumed';

const ids = Object.fromEntries(
    (['misc_key', 'grip_keys', 'petecandlestick'] satisfies PartnerItem[]).map(i => [i, partnerItemId(i)]),
);
type Good = 'misc_key' | 'grip_keys' | 'petecandlestick';
interface Tile {
    x: number;
    z: number;
}
/** Where nobody of the mansion or the Parrot sees him, on Karamja. */
const AWAY = { x: 2830, z: 3150 };
const PARROT = { x: 2790, z: 3187 };
/** Of the Parrot, but too far from the hall to be seen there. */
const PARROT_FAR = { x: 2793, z: 3187 };
const KITCHEN = { x: 2790, z: 3190 };
const BEHIND = { x: 2785, z: 3190 };
const SLIT = { x: 2780, z: 3198 };
const DOORSTEP = { x: 2774, z: 3187 };
const HALL = { x: 2774, z: 3190 };
const FAR_HALL = { x: 2768, z: 3190 };
const TREASURY = { x: 2765, z: 3197 };
const CABINET = { x: 2776, z: 3197 };
const SIGHT = 15;
/** Steps of this many ticks: every wait of the plans but the shortest is a multiple of it. */
const STEP = 5;
const SHOT_TICKS = 300;
/** Both plans wait this long for the other. */
const LIMIT = 20_000;

class Bot {
    counted: string[] = [];
    ran: string[] = [];
    fell: string[] = [];
    last: { phase: string; done: boolean } | undefined;
    skip = '';
    fails = new Map<string, number>();
    now: { phase: Phase; since: number; before: PlanView } | null = null;
    finished = false;
    online = true;
    constructor(
        readonly plan: PlanDef,
        readonly name: string,
        public at: Tile,
        readonly held: Record<Good, number>,
        public journal: string,
    ) {}
    /** The process killed and started again: only the memory of the run goes. */
    restart(): void {
        [this.counted, this.ran, this.fell] = [[], [], []];
        this.last = undefined;
        this.skip = '';
        this.fails.clear();
        this.now = null;
    }
}

interface Start {
    mate: { at: Tile; held?: Partial<Record<Good, number>>; journal?: string; plan?: PlanDef };
    main: { at: Tile; held?: Partial<Record<Good, number>>; journal?: string; onlineFrom?: number };
    /** The ticks at which each is started again. */
    restarts?: { mate?: number[]; main?: number[] };
}

const NONE = { misc_key: 0, grip_keys: 0, petecandlestick: 0 };
const PACK = { 'Law rune': 15, 'Air rune': 150, 'Fire rune': 20, 'Water rune': 30, Coins: 500, Swordfish: 4 };

const near = (p: Tile, q: Tile) => Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z)) <= SIGHT;
function play({ mate: m, main: a, restarts = {} }: Start): { ticks: number; trace: string[]; stopped?: string } {
    const mate = new Bot(
        m.plan ?? partner,
        'Matebot',
        m.at,
        { ...NONE, ...m.held },
        m.journal ?? HEROES_PARTNER.LOOTED,
    );
    const boss = new Bot(main, 'Mainbot', a.at, { ...NONE, ...a.held }, a.journal ?? HEROES.GRIP_DEAD);
    const bots = [mate, boss];
    const trace: string[] = [];
    let tick = 0;
    let gripBack = 0;
    let keyringGone = 0;
    /** Until then Grip is at the cabinet. */
    let lured = 0;

    const other = (b: Bot) => (b === mate ? boss : mate);
    const view = (b: Bot): PlanView => {
        const o = other(b);
        const grip = tick < lured ? { x: 2777, z: 3198 } : { x: 2774, z: 3192 };
        return resumedView(b.plan, {
            quest: 'hero',
            at: b.at,
            held: { ...PACK, ...(b === boss ? { 'Fire feather': 1 } : {}), ...b.held },
            ids,
            worn:
                b === boss
                    ? ['Maple shortbow', 'Steel arrow']
                    : ['Black full helm', 'Black platebody', 'Black platelegs'],
            players: o.online && !o.finished && near(o.at, b.at) ? [{ name: o.name, ...o.at }] : [],
            npcAt: [
                ...(tick >= gripBack && near(grip, b.at) ? [{ name: 'Grip', ...grip }] : []),
                { name: 'Pirate Guard', x: 2775, z: 3199 },
            ],
            ground:
                tick < keyringGone && near(SLIT, b.at) ? [{ name: "Grips' keyring", id: ids.grip_keys!, ...SLIT }] : [],
            journal: b.journal,
            bank: {},
            ran: b.ran,
            fell: b.fell,
            counted: b.counted,
            [b.last?.done ? 'last' : 'failed']: b.last?.phase,
        });
    };
    const end = (b: Bot, done: boolean, more: Partial<EndedRun> = {}) => {
        const { phase, before } = b.now!;
        const { name } = phase;
        b.now = null;
        (done ? b.ran : b.fell).push(name);
        b.last = { phase: name, done };
        const now = view(b);
        b.counted.push(
            ...(phase.counts?.({ status: done ? 'done' : 'failed', xpGained: {}, ...more } as EndedRun, before, now) ??
                []),
        );
        b.skip = '';
        b.finished ||= b.plan.until?.(now) ?? false;
        if (done) return void b.fails.delete(name);
        const { onFail = 'fail', maxFails = 3 } = phase;
        const decision =
            typeof onFail === 'function' ? onFail({ status: 'failed', hp: 80 } as never, now as never) : onFail;
        const n = (b.fails.get(name) ?? 0) + 1;
        b.fails.set(name, n);
        if (decision === 'fail' || n >= maxFails) throw new Error(`${b.name}: ${name} failed ${n} times`);
        if (decision === 'continue') b.skip = name;
    };
    /** Where a step leaves the bot, and what it brings. */
    const effects: Record<string, (b: Bot) => void> = {
        'garv-in': b => (b.at = HALL),
        'garv-out': b => (b.at = DOORSTEP),
        'grip-key': b => (b.held.misc_key ||= 1),
        'treasury-in': b => (b.at = TREASURY),
        // Its opening and the search of it in one: the view shows no locs.
        chest: b => {
            b.held.petecandlestick = 2;
            if (b.plan === partner) b.journal = HEROES_PARTNER.LOOTED;
        },
        'treasury-out': b => (b.at = HALL),
        keyring: b => {
            b.held.grip_keys = 1;
            keyringGone = 0;
        },
        'step-off': b => (b.at = HALL),
        cabinet: b => {
            b.at = CABINET;
            lured = tick + 3 * STEP;
        },
        'to-katrine': b => (b.finished = true),
        katrine: b => (b.finished = true),
        'kitchen-in': b => (b.at = KITCHEN),
        'kitchen-out': b => (b.at = PARROT),
        panel: b => (b.at = BEHIND),
        'panel-back': b => (b.at = KITCHEN),
        'store-room': b => (b.at = SLIT),
        'back-for-the-bow': b => (b.finished = true),
        'cast-varrock': b => (b.finished = true),
    };
    const dealOf = (b: Bot) =>
        b.now?.phase.task.name === 'hand-over'
            ? (b.now.phase.params as {
                  give?: { item: Good; count?: number }[];
                  get?: { item: Good; count?: number }[];
                  waitTicks: number;
              })
            : undefined;

    const act = (b: Bot) => {
        const v = view(b);
        if (!b.now) {
            const phase = b.plan.phases.find(p => p.name !== b.skip && (!p.when || p.when(v)));
            if (!phase) throw new Error(`${b.name}: no phase applies (last: ${b.last?.phase})`);
            trace.push(`${tick} ${b.name} ${phase.name}`);
            b.now = { phase, since: tick, before: v };
            if (dealOf(b)) b.at = b.at === PARROT_FAR ? PARROT_FAR : PARROT;
            return;
        }
        const { phase, since } = b.now;
        const { ticks, orFail } = phase.params as { ticks?: number; orFail?: boolean };
        if (phase.until?.(v)) return end(b, true);
        const deal = dealOf(b);
        if (deal) {
            const o = other(b);
            const his = o.online && !o.finished ? dealOf(o) : undefined;
            if (his) {
                const same = (x: typeof deal.give, y: typeof deal.get) =>
                    JSON.stringify((x ?? []).map(g => g.item)) === JSON.stringify((y ?? []).map(g => g.item));
                const ok = same(deal.give, his.get) && same(his.give, deal.get);
                if (ok) {
                    for (const [from, to, goods] of [
                        [b, o, deal.give],
                        [o, b, his.give],
                    ] as const)
                        for (const { item } of goods ?? []) {
                            from.held[item]--;
                            to.held[item]++;
                        }
                }
                end(b, ok);
                end(o, ok);
            } else if (tick - since >= deal.waitTicks) end(b, false);
            return;
        }
        if (phase.task === main.phases.find(p => p.name === 'grip-again')!.task) {
            if (tick < lured) {
                [lured, gripBack, keyringGone] = [0, tick + 100, tick + 200];
                b.journal = HEROES.GRIP_DEAD;
                end(b, true, { code: 'kills', xpGained: { Ranged: 100 * XP_RATE } });
            } else if (tick - since >= SHOT_TICKS) end(b, false);
            return;
        }
        if (phase.task.name === 'wait') {
            if (tick - since >= (ticks ?? 0)) end(b, !orFail);
            return;
        }
        effects[phase.name]?.(b);
        end(b, true);
    };

    /** With both in a wait, the next tick at which one ends or the world changes: nothing between them is looked at. */
    const jump = () => {
        const at = [
            lured,
            gripBack,
            keyringGone,
            a.onlineFrom ?? 0,
            ...(restarts.mate ?? []),
            ...(restarts.main ?? []),
        ];
        for (const b of bots) {
            if (!b.online || b.finished) continue;
            if (!b.now) return tick + STEP;
            const { waitTicks, ticks } = b.now.phase.params as { waitTicks?: number; ticks?: number };
            at.push(b.now.since + (b.now.phase.name.startsWith('grip-again') ? SHOT_TICKS : (waitTicks ?? ticks ?? 0)));
        }
        return Math.max(tick + STEP, Math.min(...at.filter(t => t > tick), LIMIT));
    };
    let events = '';
    for (let quiet = false; tick < LIMIT; tick = quiet ? Math.ceil(jump() / STEP) * STEP : tick + STEP) {
        if (restarts.mate?.includes(tick)) mate.restart();
        if (restarts.main?.includes(tick)) boss.restart();
        boss.online = tick >= (a.onlineFrom ?? 0);
        try {
            for (const b of bots) if (b.online && !b.finished) act(b);
        } catch (e) {
            return { ticks: tick, trace, stopped: (e as Error).message };
        }
        if (bots.every(b => b.finished)) return { ticks: tick, trace };
        const seen = JSON.stringify(bots.map(b => [b.now?.phase.name, b.now?.since, b.at, b.held]));
        quiet = seen === events;
        events = seen;
    }
    return { ticks: tick, trace, stopped: 'for ever' };
}

const KEY = { misc_key: 1 };
const RESTARTS: [string, Start['restarts']][] = [
    ['', {}],
    ['the partner again', { mate: [300, 1000, 1900] }],
    ['the main account again', { main: [300, 1000, 1900] }],
    ['both again', { mate: [500, 1700], main: [700, 1705] }],
];
const MAIN_AT: [string, Tile, number?][] = [
    ['in the Parrot', PARROT],
    ['in the Parrot, out of the hall', PARROT_FAR],
    ['at the slit', SLIT],
    ['in the kitchen', KITCHEN],
    ['on its way', AWAY],
    ['logged out for 4,000 ticks', AWAY, 4000],
];
const MATE_AT: [string, Tile][] = [
    ['in the hall', HALL],
    ['deep in the hall', FAR_HALL],
    ['before the door', DOORSTEP],
];

const stops = (starts: [string, Start][]) =>
    starts.flatMap(([name, start]) => {
        const { stopped, ticks, trace } = play(start);
        return stopped ? [`${name}: ${stopped} at ${ticks}; ${trace.slice(-8).join(', ')}`] : [];
    });

describe('the candlesticks still to be won', () => {
    let before: string | undefined;
    beforeAll(() => {
        before = process.env.RS_PARTNER;
        process.env.RS_PARTNER = 'mainbot';
    });
    afterAll(() => {
        if (before === undefined) delete process.env.RS_PARTNER;
        else process.env.RS_PARTNER = before;
    });

    describe.each([
        ['the chest looted, the candlesticks lost', HEROES_PARTNER.LOOTED],
        ['the chest never opened', HEROES_PARTNER.DEPUTY],
    ])('%s', (_stage, journal) => {
        test('the main account has shot Grip', () => {
            const cells = MATE_AT.flatMap(([where, at], i) =>
                MAIN_AT.flatMap(([place, mainAt, onlineFrom], j) =>
                    (['nobody', 'him', 'main', 'both', 'keyring'] as const).map((key, k): [string, Start] => {
                        // Not all four ways of restarting for each: every two things still meet.
                        const [begun, restarts] =
                            RESTARTS[(i + j + k + (journal === HEROES_PARTNER.LOOTED ? 0 : 2)) % 4]!;
                        const name = `partner ${where}, main ${place}, key: ${key}; ${begun}`;
                        return [
                            name,
                            {
                                mate: {
                                    at,
                                    journal,
                                    held:
                                        key === 'keyring'
                                            ? { grip_keys: 1 }
                                            : key === 'him' || key === 'both'
                                              ? KEY
                                              : {},
                                },
                                main: {
                                    at: mainAt,
                                    onlineFrom,
                                    // It got to the slit with one, and only a death takes it: from there to Lumbridge.
                                    held: key === 'main' || key === 'both' || mainAt === SLIT ? KEY : {},
                                },
                                restarts,
                            },
                        ];
                    }),
                ),
            );
            expect(stops(cells)).toEqual([]);
        });
    });

    test.each(RESTARTS)('two candlesticks in hand; %s', (_name, restarts) => {
        const cells = MAIN_AT.map(([place, at, onlineFrom]): [string, Start] => [
            place,
            {
                mate: { at: HALL, held: { petecandlestick: 2 } },
                main: { at, onlineFrom, held: at === SLIT ? KEY : {} },
                restarts,
            },
        ]);
        expect(stops(cells)).toEqual([]);
    });

    // The main account died with its candlestick in hand, and the partner is done: he is started again with a plan of his own.
    test.each(RESTARTS)('the main account lost its candlestick, the partner has his armband; %s', (_name, restarts) => {
        const cells = MAIN_AT.map(([place, at, onlineFrom]): [string, Start] => [
            place,
            {
                mate: { at: AWAY, journal: HEROES_PARTNER.REWARDED, plan: again },
                main: { at, onlineFrom, held: at === SLIT ? KEY : {} },
                restarts,
            },
        ]);
        expect(stops(cells)).toEqual([]);
    });

    test.each([1, 2])('he still holds %d: handed over at once, without Grip', petecandlestick => {
        const { trace, stopped } = play({
            mate: { at: AWAY, held: { petecandlestick }, journal: HEROES_PARTNER.REWARDED, plan: again },
            main: { at: PARROT },
        });
        expect(stopped).toBeUndefined();
        expect(trace.some(t => /give-candlestick/.test(t))).toBe(true);
        expect(trace.filter(t => /grip-key|katrine/.test(t))).toEqual([]);
    });

    test('one left: the other is given, and he goes to Katrine', () => {
        const start: Start = {
            mate: { at: HALL, held: { petecandlestick: 1 } },
            main: { at: PARROT, held: { petecandlestick: 1 } },
        };
        expect(stops([['', start]])).toEqual([]);
    });
});
