import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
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
const stole = (tick: number, what = 'some bread') => [{ text: `You steal ${what}.`, tick }];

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

    test('a login starts his time anew', () => {
        const m = theftMemory();
        m.observe(at(10, stole(10)));
        m.observe(at(1400, [], false));
        m.observe(at(1450));
        m.observe(at(2900));
        expect(m.robbed('Baker')).toBe(true);
        m.observe(at(3000));
        expect(m.robbed('Baker')).toBe(false);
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

    test('the next process still knows, for the whole time from its own start; another server does not', () => {
        const path = join(dir, 'thefts.json');
        const start = (server: string) => {
            const listeners: ((s: BotWorldState) => void)[] = [];
            const sdk = {
                onStateUpdate: (l: (s: BotWorldState) => void) => {
                    listeners.push(l);
                    return () => {};
                },
            };
            recordThefts(sdk, {
                path,
                server,
                warn: m => {
                    throw new Error(m);
                },
            });
            return { memory: theftsOf(sdk)!, publish: (s: BotWorldState) => listeners.forEach(l => l(s)) };
        };
        start('a').publish(at(500, stole(500)));
        const next = start('a');
        expect(next.memory.robbed('Baker')).toBe(true);
        next.publish(at(3));
        next.publish(at(1500));
        expect(next.memory.robbed('Baker')).toBe(true);
        expect(start('b').memory.robbed('Baker')).toBe(false);
        next.publish(at(1600));
        expect(next.memory.robbed('Baker')).toBe(false);
        expect(start('a').memory.robbed('Baker')).toBe(false);
    });
});
