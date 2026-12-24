import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    endHold,
    HOLD_CODES,
    holdOn,
    isUberBot,
    LOGIN_GAP_MS,
    LOGINS_IN_A_COUNT,
    noteRefusal,
    takeTurn,
    turnWait,
} from '../../lib/login-turn';

const file = () => join(mkdtempSync(join(tmpdir(), 'turn-')), 'far.example.json');

test('one login after another, whichever bot asks', () => {
    const f = file();
    expect(takeTurn(f, 'UberBot1', 0)).toBe(0);
    expect(takeTurn(f, 'UberBot2', 1_000)).toBe(LOGIN_GAP_MS - 1_000);
    expect(takeTurn(f, 'UberBot2', LOGIN_GAP_MS)).toBe(0);
    expect(takeTurn(f, 'UberBot3', LOGIN_GAP_MS)).toBe(LOGIN_GAP_MS);
});

test("bots that knock without end never fill the server's counts: 30 with no pause of 60 s, 5 with none of 15 s", () => {
    const logins: number[] = [];
    let now = 0;
    while (logins.length < 200) {
        now += turnWait(logins, now);
        logins.push(now);
    }
    const longest = (pause: number) => {
        let most = 1;
        let count = 1;
        for (let i = 1; i < logins.length; i++) {
            count = logins[i]! - logins[i - 1]! >= pause ? 1 : count + 1;
            most = Math.max(most, count);
        }
        return most;
    };
    expect(longest(60_000)).toBe(LOGINS_IN_A_COUNT);
    expect(longest(15_000)).toBe(1);
});

test('a clock that was set back holds nobody up for longer than a gap', () => {
    expect(turnWait([10_000_000], 0)).toBe(LOGIN_GAP_MS);
    expect(turnWait([], 5)).toBe(0);
});

test('a bot that is not one of them never waits, and they wait for it', () => {
    const f = file();
    expect(takeTurn(f, 'UberBot1', 0)).toBe(0);
    expect(takeTurn(f, 'other', 1)).toBe(0);
    expect(takeTurn(f, 'UberBot1', LOGIN_GAP_MS)).toBe(1);
    expect([isUberBot('uberbot12'), isUberBot('UberBot'), isUberBot('myUberBot1')]).toEqual([true, false, false]);
});

test('a refusal that may be meant for all holds every UberBot until somebody has looked, and no other bot', () => {
    for (const code of HOLD_CODES) {
        const f = file();
        expect(noteRefusal(f, 'UberBot1', code, 5)).toBe(true);
        expect(takeTurn(f, 'UberBot2', 9_999_999)).toEqual({ bot: 'UberBot1', code, at: 5 });
        expect(takeTurn(f, 'other', 9_999_999)).toBe(0);
        // the first one stands
        noteRefusal(f, 'UberBot3', 16, 7);
        expect(holdOn(f)).toEqual({ bot: 'UberBot1', code, at: 5 });
        expect(endHold(f)?.bot).toBe('UberBot1');
        expect(takeTurn(f, 'UberBot2', 99_999_999)).toBe(0);
    }
});

test('a wrong password, a lost line and the refusal of another bot hold nobody', () => {
    const f = file();
    for (const code of [3, 5, 6, null]) expect(noteRefusal(f, 'UberBot1', code, 0)).toBe(false);
    expect(noteRefusal(f, 'other', 16, 0)).toBe(false);
    expect(holdOn(f)).toBeNull();
    expect(endHold(f)).toBeNull();
});
