import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { bankKey, type BankRecorder, dropBankRecord, noteBank, recordBank } from '../../lib/bank-record';
import { world } from '../world';

const AREA = { x: 3185, z: 3436 };
const booth = world()
    .player({ at: AREA })
    .skill('Attack', 5)
    .inv('Logs', 2)
    .loc('Bank booth', AREA.x, AREA.z - 3, { options: ['Bank', 'Collect'] });
const PACK = booth.build();
const openWith = (coins: number, tick = 1): BotWorldState => {
    const s = booth.build();
    return {
        ...s,
        tick,
        bank: { ...s.bank, isOpen: true, items: [{ ...s.inventory[0]!, slot: 0, name: 'Coins', count: coins }] },
    };
};

let dir: string;
let path: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bank-record-'));
    path = join(dir, 'bank.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A process: an SDK that hands out `first`, then whatever `see` publishes. */
function start(first: BotWorldState | null, server = 'localhost:1') {
    let state = first;
    const listeners: ((s: BotWorldState) => void)[] = [];
    const sdk = {
        getState: () => state,
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listeners.push(l);
            return () => {};
        },
    };
    const recorder: BankRecorder = recordBank(sdk, { path, server, warn: m => expect(m).toBe('') });
    const see = (s: BotWorldState) => {
        state = s;
        for (const l of listeners) l(s);
    };
    return { sdk, recorder, see, kept: recorder.kept && Object.fromEntries(recorder.kept) };
}

/** A process that saw the bank with 500 Coins and ended with PACK. */
function firstRun() {
    const p = start(PACK);
    expect(p.kept).toBeNull();
    p.see(openWith(500));
    p.see(PACK);
    p.recorder.save(false);
}

describe('recordBank', () => {
    test('the next process has the bank the last one saw, and hands it on without opening one', () => {
        firstRun();
        const second = start(PACK);
        expect(second.kept).toEqual({ Coins: 500 });
        second.recorder.save(false);
        expect(start(PACK).kept).toEqual({ Coins: 500 });
    });

    test('an op that worked the bank out after its last move is kept over what was seen open', () => {
        const p = start(PACK);
        p.see(openWith(500));
        noteBank(p.sdk, new Map([['Coins', 20]]));
        p.see(PACK);
        p.recorder.save(false);
        expect(start(PACK).kept).toEqual({ Coins: 20 });
    });

    const moved: [string, BotWorldState][] = [
        ['another pack', booth.inv('Logs', 3).build()],
        ['more XP', booth.skill('Attack', 5, 999_999).build()],
        ['something worn', { ...PACK, equipment: [{ ...PACK.inventory[0]! }] }],
        ['no skills yet, right after a login', { ...PACK, skills: [] }],
    ];
    for (const [what, s] of moved)
        test(`a start with ${what} opens the bank`, () => {
            firstRun();
            expect(start(s).kept).toBeNull();
        });

    test('nor does it hold on another server, after a save was loaded, or without a state', () => {
        firstRun();
        expect(start(PACK, 'localhost:2').kept).toBeNull();
        firstRun();
        dropBankRecord(path);
        expect(start(PACK).kept).toBeNull();
        firstRun();
        expect(start(null).kept).toBeNull();
    });

    test('a process killed outright leaves the bank it saw last, as an old one that does not hold', () => {
        firstRun();
        const killed = start(PACK);
        expect(start(PACK)).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 500]]) } });
        killed.see(openWith(400));
        killed.see(openWith(300, 2));
        killed.see(PACK);
        const next = start(PACK);
        expect(next).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 300]]) } });
        // one that never opens a bank hands the old one on, still old
        next.recorder.save(false);
        expect(start(PACK)).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 300]]) } });
        expect(start(PACK, 'localhost:2').recorder.old).toBeNull();
    });

    test('a failed run passes on a bank it saw, not one it only had from before', () => {
        firstRun();
        const unseen = start(PACK);
        unseen.recorder.save(true);
        expect(start(PACK).kept).toBeNull();
        firstRun();
        const saw = start(PACK);
        saw.see(openWith(400));
        saw.see(PACK);
        saw.recorder.save(true);
        expect(start(PACK).kept).toEqual({ Coins: 400 });
    });

    test('the pack counted is the last one in the game, not that of a client logged out since', () => {
        const p = start(PACK);
        p.see(openWith(500));
        p.see(PACK);
        p.see({ ...PACK, skills: [], inventory: [] });
        p.recorder.save(false);
        expect(start(PACK).kept).toEqual({ Coins: 500 });
    });

    test('a broken file is no record; a bank never seen writes none', () => {
        writeFileSync(path, '{"server":');
        const p = start(PACK);
        expect(p.kept).toBeNull();
        p.recorder.save(false);
        expect(existsSync(path)).toBe(false);
    });
});

test('bankKey is null without a player', () => {
    expect(bankKey(null)).toBeNull();
    expect(bankKey(PACK)).toBe(bankKey(booth.build()));
});
