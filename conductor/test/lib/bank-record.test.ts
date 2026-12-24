import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import {
    bankKey,
    type BankRecorder,
    dropBankRecord,
    type LastTick,
    lastTickPath,
    mayBlameBank,
    bankUnnoted,
    noteBank,
    recordBank,
} from '../../lib/bank-record';
import { world } from '../world';

const AREA = { x: 3185, z: 3436 };
const booth = world()
    .player({ at: AREA })
    .skill('Attack', 5, 400)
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
function start(first: BotWorldState | null, server = 'localhost:1', away = 0) {
    let state = first;
    const listeners: ((s: BotWorldState) => void)[] = [];
    const sdk = {
        getState: () => state,
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listeners.push(l);
            return () => {};
        },
    };
    const recorder: BankRecorder = recordBank(sdk, {
        path,
        server,
        // the processes of a test share one: a write may still be going as the next starts, or the folder goes
        warn: m => expect(m).toStartWith('last tick not kept'),
        ticksFromBank: () => away,
    });
    const see = (s: BotWorldState) => {
        state = s;
        for (const l of listeners) l(s);
    };
    return { sdk, recorder, see, kept: recorder.kept && Object.fromEntries(recorder.kept) };
}

const at = (s: BotWorldState, tick: number) => ({ ...s, tick });
/** The record on disk is in doubt. */
const old = () => (JSON.parse(readFileSync(path, 'utf8')) as { old?: true }).old === true;

/**
 * The last tick is written beside the run: waits until it is `tick`. A state that comes before the writer has noticed that
 * its last write is done is left out, as in play, where the next one follows: `again` shows it once more.
 */
async function tickWritten(tick: number, again?: () => void) {
    for (let i = 0; i < 200; i++) {
        const file = lastTickPath(path);
        if (existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as LastTick).tick === tick) return;
        await Bun.sleep(5);
        again?.();
    }
    throw new Error(`tick ${tick} not written`);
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
        noteBank(p.sdk, { counts: new Map([['Coins', 20]]), sure: true });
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

    for (const [dx, kept] of [
        [60, { Coins: 500 }],
        [70, null],
    ] as const)
        test(`the same pack ${dx} tiles from where it was left ${kept ? 'holds' : 'opens the bank'}`, async () => {
            firstRun();
            await tickWritten(PACK.tick);
            const away = { ...PACK, player: { ...PACK.player!, worldX: AREA.x + dx } };
            expect(start(away).kept).toEqual(kept);
        });

    test('a pack and worn items gone with no bank open leave the bank in doubt until it is opened: Peer banked them', () => {
        const p = start(PACK);
        p.see(openWith(500));
        p.see({ ...PACK, equipment: [{ ...PACK.inventory[0]! }] });
        expect(old()).toBe(false);
        const bare = { ...PACK, inventory: [], equipment: [] };
        p.see(bare);
        expect(old()).toBe(true);
        p.recorder.save(false);
        expect(start(bare).kept).toBeNull();
    });

    test('a bank the safety step opens at the end of a run is in doubt: its moves come without a note', () => {
        const p = start(PACK);
        p.see(openWith(500));
        p.see(PACK);
        bankUnnoted(p.sdk);
        expect(old()).toBe(false);
        p.see(openWith(500));
        p.see(PACK);
        p.recorder.save(false);
        expect(start(PACK).kept).toBeNull();
    });

    test('only while the safety step runs: a route plays on after it, and the banks opened then are known', () => {
        firstRun();
        const p = start(PACK);
        const first = bankUnnoted(p.sdk);
        const second = bankUnnoted(p.sdk);
        first();
        first();
        p.see(openWith(400));
        p.see(PACK);
        second();
        // the one it opened stays in doubt until the next opening
        p.see(PACK);
        expect(old()).toBe(true);
        p.see(openWith(300));
        p.see(PACK);
        expect(old()).toBe(false);
        p.recorder.save(false);
        expect(start(PACK).kept).toEqual({ Coins: 300 });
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

    test('after a kill the bank seen last holds while the account is as the last tick had it', async () => {
        firstRun();
        const killed = start(PACK);
        killed.see(openWith(400));
        killed.see(openWith(300, 2));
        killed.see(PACK);
        await tickWritten(PACK.tick);
        expect(start(PACK).kept).toEqual({ Coins: 300 });
        await tickWritten(PACK.tick);
        expect(start(PACK, 'localhost:2')).toMatchObject({ kept: null, recorder: { old: null } });
    });

    test('the bank it has seen open is told, and none before that, nor one the safety step worked', () => {
        firstRun();
        start(PACK).see(openWith(400));
        const p = start(PACK);
        expect(p.recorder.seen()).toBeNull();
        p.see(openWith(300, 2));
        p.see(at(PACK, 3));
        expect(p.recorder.seen()).toEqual(new Map([['Coins', 300]]));
        const over = p.recorder.unnoted();
        p.see(openWith(200, 4));
        p.see(at(PACK, 5));
        over();
        expect(p.recorder.seen()).toBeNull();
    });

    test('a bank in doubt stays the old one, and is handed on as that', () => {
        firstRun();
        start(PACK).see(openWith(400));
        const next = start(PACK);
        expect(next).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 500]]) } });
        next.recorder.save(false);
        expect(start(PACK)).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 500]]) } });
        expect(start(PACK, 'localhost:2').recorder.old).toBeNull();
    });

    describe('a kill as the account goes on', () => {
        /** Killed at tick 100 with the bank shut on 500 Coins, `away` ticks from any bank. */
        const killedAt100 = async () => {
            const p = start(at(PACK, 90));
            // a state that comes during a write is left out
            await tickWritten(90);
            p.see(openWith(500, 91));
            const last = () => p.see(at(PACK, 100));
            last();
            await tickWritten(100, last);
        };
        const chopped = booth.inv('Logs', 3).skill('Attack', 5, 999_999).build();
        const cases: [string, BotWorldState, number, Record<string, number> | null][] = [
            ['with fewer ticks since than the way from a bank', at(chopped, 129), 30, { Coins: 500 }],
            ['with as many', at(chopped, 130), 30, null],
            ['at a bank or a teleport landing', at(chopped, 100), 0, null],
            ['with less XP: another save', at(booth.skill('Attack', 5, 0).inv('Logs', 3).build(), 110), 30, null],
            ['on a client that counts from 0 again', at(chopped, 7), 30, null],
            ['before the skills are known', at({ ...chopped, skills: [] }, 110), 30, null],
        ];
        for (const [what, s, away, kept] of cases)
            test(`${what}: ${kept ? 'holds' : 'opens the bank'}`, async () => {
                await killedAt100();
                expect(start(s, 'localhost:1', away).kept).toEqual(kept);
            });

        test('nor does it hold when more time has passed than the ticks can have taken', async () => {
            await killedAt100();
            const file = lastTickPath(path);
            const last = JSON.parse(readFileSync(file, 'utf8')) as LastTick;
            writeFileSync(file, JSON.stringify({ ...last, at: last.at - 60_000 }));
            expect(start(at(chopped, 110), 'localhost:1', 30).kept).toBeNull();
        });

        test('one wrongly trusted is read afresh once the run on it has failed', async () => {
            await killedAt100();
            const wrong = start(at(chopped, 110), 'localhost:1', 30);
            expect(wrong.kept).toEqual({ Coins: 500 });
            await tickWritten(110);
            wrong.recorder.save(true);
            const rerun = start(at(chopped, 112), 'localhost:1', 30);
            expect(rerun).toMatchObject({ kept: null, recorder: { old: new Map([['Coins', 500]]) } });
        });
    });

    describe('after a connection is cut', () => {
        const CUT = { status: 'failed', stop: { reason: 'leg "a": client stopped publishing ticks for 30s' } };
        const cut = (p: ReturnType<typeof start>, result: Parameters<typeof mayBlameBank>[0] = CUT) =>
            p.recorder.save(mayBlameBank(result));

        test('two cuts in a row far from a bank hand the record on, on a client that counts from 0 again', () => {
            firstRun();
            let left = PACK;
            for (const s of [booth.inv('Logs', 3).build(), booth.inv('Logs', 4).build()]) {
                const p = start(at(left, 7));
                expect(p.kept).toEqual({ Coins: 500 });
                p.see(at(s, 20));
                cut(p);
                left = s;
            }
            expect(start(at(left, 7)).kept).toEqual({ Coins: 500 });
        });

        test('a plan that failed in between drops it, also one a route played on after', () => {
            const failed = { status: 'failed', reason: 'bank holds no Rope' };
            for (const result of [failed, { status: 'stuck', reason: 'no way' }, { ...CUT, legs: [failed] }]) {
                firstRun();
                const p = start(PACK);
                expect(p.kept).toEqual({ Coins: 500 });
                cut(p, result);
                expect(start(PACK).kept).toBeNull();
            }
        });

        test('a cut behind the first bank packet has the bank read afresh', () => {
            firstRun();
            const p = start(PACK);
            p.see(openWith(500, 2));
            noteBank(p.sdk, 'moving');
            cut(p);
            expect(start(PACK).kept).toBeNull();
        });

        test('a kill, a cap and a finished run say nothing against the bank', () => {
            for (const status of ['done', 'stopped']) expect(mayBlameBank({ status, reason: 'x' })).toBe(false);
        });
    });

    test('is in doubt on disk from the opening until the moves are known', () => {
        const p = start(PACK);
        p.see(openWith(500));
        p.see(PACK);
        expect(old()).toBe(false);
        p.see(openWith(500, 2));
        expect(old()).toBe(true);
        noteBank(p.sdk, 'moving');
        // shut behind the moves: the last listing is the one before them
        p.see({ ...PACK, tick: 3 });
        expect(old()).toBe(true);
        noteBank(p.sdk, { counts: new Map([['Coins', 20]]), sure: true });
        expect(old()).toBe(false);
        // cut short: only the next opening tells
        p.see(openWith(20, 4));
        noteBank(p.sdk, 'moving');
        noteBank(p.sdk, { counts: new Map([['Coins', 20]]), sure: false });
        p.see(openWith(20, 5));
        p.see({ ...PACK, tick: 6 });
        expect(old()).toBe(true);
        p.recorder.save(false);
        expect(start(PACK).kept).toBeNull();
    });

    test('a bank that opened without its list is not known', () => {
        firstRun();
        const p = start(PACK);
        const none = openWith(0, 2);
        p.see({ ...none, bank: { ...none.bank, items: [] } });
        p.see({ ...PACK, tick: 3 });
        p.recorder.save(false);
        expect(start(PACK).kept).toBeNull();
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
