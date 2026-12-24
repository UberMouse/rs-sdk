import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { recordThefts, theftMemory, theftsOf } from '../../lib/theft-memory';
import { world } from '../world';

const dir = mkdtempSync(join(tmpdir(), 'thefts-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const at = (tick: number, said: { text: string; tick: number }[] = [], inGame = true): BotWorldState => ({
    ...world().build(),
    tick,
    inGame,
    gameMessages: said.map(m => ({ type: 0, sender: '', fromSelf: false, ...m })),
});
const LOGIN = 'Welcome to RuneScape.';
const stole = (tick: number, what = 'some bread') => [{ text: `You steal ${what}.`, tick }];

const start = (path: string, server = 'a') => {
    const listeners: ((s: BotWorldState) => void)[] = [];
    const sdk = {
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listeners.push(l);
            return () => {};
        },
    };
    recordThefts(sdk, sdk, {
        path,
        server,
        warn: m => {
            throw new Error(m);
        },
    });
    return { memory: theftsOf(sdk)!, publish: (s: BotWorldState) => listeners.forEach(l => l(s)) };
};
/** Whether a process that starts on `first` still knows him robbed at `tick`. */
const robbedAt = (path: string, first: BotWorldState, tick: number) => {
    const p = start(path);
    p.publish(first);
    p.publish(at(tick));
    return p.memory.robbed('Baker');
};

describe('theft memory', () => {
    test('the Baker remembers a theft for 1,500 ticks from the last one', () => {
        const m = theftMemory();
        m.observe(at(10));
        expect(m.robbed('Baker')).toBe(false);
        m.observe(at(12, stole(12, 'a cake')));
        m.observe(at(400, stole(400, 'a chocolate slice')));
        m.observe(at(1890));
        expect(m.robbed('Baker')).toBe(true);
        expect(m.robbed('Silver merchant')).toBe(false);
        m.observe(at(1930));
        expect(m.robbed('Baker')).toBe(false);
    });

    test('a login starts his time anew, a line that dropped does not', () => {
        for (const [said, robbed] of [
            [[{ text: LOGIN, tick: 1450 }], true],
            [[], false],
        ] as const) {
            const m = theftMemory();
            m.observe(at(10, stole(10)));
            m.observe(at(1400, stole(10), false));
            m.observe(at(1450, [...stole(10), ...said]));
            m.observe(at(1600));
            expect(m.robbed('Baker')).toBe(robbed);
            m.observe(at(3000));
            expect(m.robbed('Baker')).toBe(false);
        }
    });

    test('time that runs out at an open window ends once it shuts, and not before a login', () => {
        const open = (tick: number) => ({ ...at(tick), modalOpen: true });
        const shut = theftMemory();
        for (const s of [at(10, stole(10)), open(1500), open(1700)]) shut.observe(s);
        expect(shut.robbed('Baker')).toBe(true);
        shut.observe(at(1701));
        expect(shut.robbed('Baker')).toBe(false);

        const out = theftMemory();
        const back = [{ text: LOGIN, tick: 1710 }];
        for (const s of [at(10, stole(10)), open(1700), at(1702, [], false), at(1710, back), at(3200)]) out.observe(s);
        expect(out.robbed('Baker')).toBe(true);
        out.observe(at(3240));
        expect(out.robbed('Baker')).toBe(false);
    });

    test('another player saying it, or a pocket picked, is no theft', () => {
        const m = theftMemory();
        const s = at(10, [{ text: "You pick the Knight of Ardougne's pocket.", tick: 9 }]);
        m.observe({
            ...s,
            gameMessages: [
                ...s.gameMessages,
                { type: 2, sender: 'x', fromSelf: false, text: 'You steal a cake.', tick: 9 },
            ],
        });
        expect(m.robbed('Baker')).toBe(false);
    });

    describe('the next process', () => {
        let n = 0;
        /** A record left at tick 1000 by a process that saw a theft at 500. */
        const left = () => {
            const path = join(dir, `thefts-${n++}.json`);
            const first = start(path);
            first.publish(at(500, stole(500)));
            first.publish(at(1000, [...stole(500), { text: 'You eat the bread.', tick: 995 }]));
            return path;
        };
        const eaten = { text: 'You eat the bread.', tick: 995 };
        test('on the same login goes on with his time', () => {
            expect(robbedAt(left(), at(1010, [eaten]), 2000)).toBe(true);
            expect(robbedAt(left(), at(1010, [eaten]), 2030)).toBe(false);
        });

        test('after a login in the same client counts from that', () => {
            const s = at(1100, [eaten, { text: LOGIN, tick: 1050 }]);
            expect(robbedAt(left(), s, 2500)).toBe(true);
            expect(robbedAt(left(), s, 2600)).toBe(false);
        });

        test('at a new client counts from its login, or from now if that is out of sight, even at a later tick', () => {
            const login = at(1200, [{ text: LOGIN, tick: 1150 }]);
            expect(robbedAt(left(), login, 2600)).toBe(true);
            expect(robbedAt(left(), login, 2700)).toBe(false);
            expect(robbedAt(left(), at(5000), 6500)).toBe(true);
            expect(robbedAt(left(), at(5000), 6530)).toBe(false);
        });

        test('forgets with the record, and knows nothing of another server', () => {
            const path = left();
            expect(start(path, 'b').memory.robbed('Baker')).toBe(false);
            expect(robbedAt(path, at(1010, [eaten]), 2030)).toBe(false);
            expect(start(path).memory.robbed('Baker')).toBe(false);
        });

        test('reads the first records, names alone', () => {
            const path = join(dir, 'names.json');
            writeFileSync(path, JSON.stringify({ a: ['Baker'] }));
            expect(robbedAt(path, at(3000), 4500)).toBe(true);
            expect(robbedAt(path, at(3000), 4530)).toBe(false);
        });
    });
});
