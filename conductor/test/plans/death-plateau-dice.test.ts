// Harold's dice, from the talk with Eohric to the IOU, on a Harold who keeps the rules of death_guard_equiproom.rs2: whatever
// the luck, wherever the plan is begun again, with the Blurberry special and without.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/death-plateau';
import { ended } from '../view';
import { world } from '../world';

const ROOM = { x: 2905, z: 3539, level: 1 };
const HALL = { x: 2906, z: 3544, level: 1 };
const INN = { x: 2906, z: 3539, level: 0 };
const BAR = { x: 2482, z: 3488, level: 1 };
const BANK = { x: 2449, z: 3482, level: 1 };
const ALE_ASKED = "The guard wouldn't talk to me! Eohric says to buy the guard a drink";
const ALE_GIVEN = "The guard wouldn't talk to me! I bought the guard a drink and he seemed more helpful.";

interface Game {
    coins: number;
    bank: number;
    /** Specials on the bar's shelf, and held. */
    shelf: number;
    special: number;
    /** What Harold has. */
    gold: number;
    stage: 'ale asked' | 'ale given' | 'iou';
    drunk: boolean;
    at: { x: number; z: number; level: number };
    /** The throws in order; then the last again. */
    luck: boolean[];
}
const START: Game = {
    coins: 5000,
    bank: 0,
    shelf: 10,
    special: 0,
    gold: 100,
    stage: 'ale asked',
    drunk: false,
    at: INN,
    luck: [false],
};

/** Plays until the IOU is won or the plan has nothing more to do; `kill` begins it again before the phases with these indices. */
function play(from: Partial<Game>, { kill = [] as number[], journals = true, most = 200 } = {}) {
    const g = { ...START, ...from };
    const bets: number[] = [];
    const steps: string[] = [];
    let ale = 0;
    let thrown = 0;
    let streak = 0;
    let idle = 0;
    let ends = new Set<string>();
    let done = new Map<string, number>();
    let failed = new Map<string, number>();
    let last: { phase: string; status: 'done' | 'failed'; reason: string } | null = null;
    let pages: string[] = [];
    let journal: string | undefined;
    let bankSeen: Map<string, number> | null = null;
    const say = (...lines: string[]) => (pages = [...pages, ...lines].slice(-20));
    const view = () => {
        let w = world().player({ at: g.at }).quests({ death: 'started' });
        const held = { Coins: g.coins, Bread: 10, Trout: 10, 'Iron bar': 1 };
        for (const [i, [name, n]] of Object.entries({ ...held, 'Blurberry special': g.special, 'Asgarnian ale': ale })
            .filter(([, count]) => count > 0)
            .entries())
            w = w.inv(name, n, { id: 10 + i });
        for (const p of pages) w = w.recentDialog([p]);
        return planView(w.build(), {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, ended(done.get(p.name) ?? 0, failed.get(p.name) ?? 0)])),
            last,
            bank: bankSeen,
            journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
            slayer: undefined,
        });
    };
    const throwDice = (bet: number) => {
        expect(bet).toBeGreaterThan(0);
        expect(bet).toBeLessThanOrEqual(Math.min(1000, g.coins));
        bets.push(bet);
        const won = g.luck[Math.min(thrown++, g.luck.length - 1)]! || g.drunk;
        say(g.drunk ? "'Ello matey!" : 'Hi.', g.drunk ? 'Place your betsh pleashe!' : 'Good. Good. I have some dice.');
        say('a page', 'a page', 'a page', 'a page');
        if (!won) {
            g.coins -= bet;
            g.gold = Math.min(10_000, g.gold + bet);
        } else if (bet > g.gold) {
            g.coins += g.gold;
            g.gold = 0;
            g.stage = 'iou';
        } else {
            g.coins += bet;
            g.gold -= bet;
        }
    };
    const giveAle = () => {
        if (!ale) return;
        ale = 0;
        g.stage = 'ale given';
        say('Arrh. That hit the spot!');
    };
    /** What a phase does; false: it fails. */
    const act: Record<string, (params: unknown) => boolean | void> = {
        'journal-read': () => read(),
        'journal-ale': () => read(),
        'door-gamble': () => void (g.at = ROOM),
        'to-bar': () => void (g.at = INN),
        ale: () => {
            if (g.coins < 2) return false;
            g.coins -= 2;
            ale = 1;
        },
        special: () => {
            giveAle();
            if (g.stage !== 'ale given') return false;
            if (g.drunk) return void say("I fink I've had enough!");
            g.special--;
            g.drunk = true;
        },
        'he-drinks': () => void say('Now THAT hit the spot!'),
        'ask-harold': () => void say(g.drunk ? 'What wash the queshtion?' : "I honestly don't know!"),
        'gamble-b': p => act.gamble!(p),
        gamble: p => {
            giveAle();
            if (g.stage !== 'ale given') return false;
            throwDice((p as { amount: number }).amount);
        },
        'to-barman': () => void (g.at = BAR),
        'buy-special': () => {
            if (!g.shelf || g.coins < 30) return false;
            g.shelf--;
            g.coins -= 30;
            g.special++;
        },
        stake: () => {
            const take = Math.min(g.bank, Math.max(0, 5000 - g.coins));
            g.bank -= take;
            g.coins += take;
            g.at = BANK;
            bankSeen = new Map([['Coins', g.bank]]);
        },
    };
    const read = () => {
        if (!journals) return false;
        journal = g.stage === 'ale asked' ? ALE_ASKED : ALE_GIVEN;
    };
    journal = journals ? ALE_ASKED : undefined;
    say("Perhaps he'd open up after a drink?");
    for (let i = 0; i < most && g.stage !== 'iou'; i++) {
        if (kill.includes(i)) {
            ends = new Set();
            done = new Map();
            failed = new Map();
            last = null;
            pages = [];
            journal = undefined;
            bankSeen = null;
            // logged in again on the stairs' side of his door
            if (g.at === ROOM) g.at = HALL;
        }
        const v = view();
        const next = plan.phases.find(p => !p.when || p.when(v));
        if (!next || next.name === 'dead-end') {
            const end = Object.entries(plan.deadEnds ?? {}).find(([, holds]) => holds(v))?.[0];
            return { ...g, bets, steps, end: end ?? 'nothing left to do' };
        }
        steps.push(next.name);
        const does = act[next.name];
        if (!does) throw new Error(`${next.name} after ${steps.join(', ')}`);
        const ok = does(typeof next.params === 'function' ? next.params(v) : next.params) !== false;
        const count = ok ? done : failed;
        count.set(next.name, (count.get(next.name) ?? 0) + 1);
        last = { phase: next.name, status: ok ? 'done' : 'failed', reason: '' };
        // the runner's rails (lib/plan/rails.ts): one phase done eight times in a row, three ends in a row seen before
        streak = steps.at(-2) === next.name ? streak + 1 : 1;
        const end = `${g.coins}|${g.special}|${ale}|${JSON.stringify(g.at)}|${plan.progress?.(view())}`;
        idle = ends.has(end) ? idle + 1 : 0;
        ends.add(end);
        if (streak === 8 || idle === 3) return { ...g, bets, steps, end: 'idle' };
    }
    return { ...g, bets, steps, end: g.stage === 'iou' ? 'iou' : 'still at it' };
}

describe('with the Special', () => {
    test('the Ale and the Special in one talk, then one bet', () => {
        const r = play({ special: 1 });
        expect(r.end).toBe('iou');
        expect(r.steps).toEqual(['ale', 'door-gamble', 'special', 'he-drinks', 'journal-ale', 'gamble']);
        expect(r.coins).toBe(5098); // his 100 and nothing lost
    });

    test('begun again before any step it ends the same', () => {
        const steps = play({ special: 1 }).steps.length;
        for (let i = 0; i < steps; i++) expect([i, play({ special: 1 }, { kill: [i] }).end]).toEqual([i, 'iou']);
    });
});

describe('without it', () => {
    test('the bets are the least that win the IOU', () => {
        expect(play({ luck: [false, false, false, true] }).bets).toEqual([101, 202, 404, 808]);
        expect(play({ luck: [false, false, false, false, true, true] }).bets).toEqual([101, 202, 404, 808, 1000, 616]);
    });

    test('every throw lost: a Special with the coins that are left wins it all back', () => {
        const r = play({});
        expect(r.end).toBe('iou');
        expect(r.steps).not.toContain('stake');
        expect(r.steps.filter(s => s === 'buy-special')).toHaveLength(1);
        expect(r.coins).toBe(5000 - 2 - 30 + 100);
    });

    test('every throw lost, begun again before any step', () => {
        const n = play({}).steps.length;
        for (let i = 0; i < n; i++) expect([i, play({}, { kill: [i] }).end]).toEqual([i, 'iou']);
        // and with the bank's coins and no Special to be had until the shelf is full again
        for (let i = 0; i < n; i++) expect([i, play({ coins: 40, bank: 9000 }, { kill: [i] }).end]).toEqual([i, 'iou']);
    });

    test('no journal text to read: the talks and the runs say how far it is', () => {
        expect(play({}, { journals: false }).end).toBe('iou');
        expect(
            play({ stage: 'ale given', coins: 4000, gold: 1098, at: ROOM }, { journals: false, kill: [0] }).end,
        ).toBe('iou');
    });

    test('a drunk Harold is not brought another after a restart', () => {
        const r = play({ stage: 'ale given', drunk: true, coins: 40, gold: 5000, at: ROOM }, { kill: [0] });
        expect(r.end).toBe('iou');
        expect(r.steps).not.toContain('buy-special');
    });

    test('one more Special in the pack than he drinks keeps nothing', () => {
        const r = play({ stage: 'ale given', drunk: true, special: 1, coins: 40, gold: 5000 }, { kill: [0] });
        expect(r.end).toBe('iou');
        expect(r.special).toBe(1);
    });
});

describe('a bare shelf', () => {
    test('another stake from the bank is thrown, and the bar asked before it', () => {
        const r = play({
            shelf: 0,
            bank: 20_000,
            luck: [...Array<boolean>(9).fill(false), true, true, true, true, true, true],
        });
        expect(r.end).toBe('iou');
        expect(r.steps).toContain('stake');
    });

    test('and every throw lost: it goes on as long as there are coins, then the leg is put off', () => {
        const r = play({ shelf: 0, bank: 20_000 });
        expect(r.end).toBe('no-stake');
        expect(r.bank).toBe(0);
        expect(r.coins).toBeLessThan(1060);
    });

    test('nothing in the bank either: put off', () => {
        expect(play({ coins: 40 }).end).toBe('no-stake');
        expect(play({ coins: 0, stage: 'ale given' }, { kill: [0] }).end).toBe('no-stake');
        expect(play({ shelf: 0 }).end).toBe('no-stake');
    });

    test('a stake that divides evenly still leaves the way to the bar', () => {
        const r = play({ stage: 'ale given', coins: 4000, gold: 1098 });
        expect([r.end, r.steps.includes('stake')]).toEqual(['iou', false]);
    });

    test('the coins going up and down for long are not taken for nothing left to do', () => {
        const luck = [false, false, false, false, ...Array.from({ length: 60 }, (_, i) => i % 2 === 1), false];
        expect(play({ luck }).end).toBe('iou');
    });

    test('played again with the 100 coins the route then brings', () => {
        const r = play({ coins: 100, stage: 'ale given', gold: 10_000 }, { kill: [0] });
        expect(r.end).toBe('iou');
    });
});

test('any luck, begun again anywhere: the IOU or, with bank and shelf bare, put off', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let i = 0; i < 400; i++) {
        const shelf = random() < 0.5 ? 0 : 10;
        const bank = random() < 0.5 ? 0 : 5000;
        const luck = Array.from({ length: 200 }, () => random() < 0.443);
        const kill = Array.from({ length: 3 }, () => Math.floor(random() * 25));
        const { end } = play({ shelf, bank, luck }, { kill });
        expect(shelf ? ['iou'] : ['iou', 'no-stake']).toContain(end);
    }
});
