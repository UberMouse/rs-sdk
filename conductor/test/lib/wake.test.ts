import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRASH_AGAIN_MS, crashLines, routeOutput } from '../../lib/supervise';
import { KEPT_LINES, REPORTS_GAP_MS, WAKE_GAP_MS, WAKE_LINES, WAKE_RETRY_MS, WakeQueue, wakes } from '../../lib/wake';
import {
    cannotWake,
    claimWakeTarget,
    HOSTED,
    type Inbox,
    type Owner,
    ownSession,
    readOwed,
    runFor,
    setWakeTarget,
    wake,
    Waker,
    wakeOwner,
    wakeTarget,
    writeOwed,
} from '../../tools/lib/wake';

const LINE = 'WATCHDOG b lowrate p slow';

const queue = (...lines: string[]) => {
    const q = new WakeQueue('b', '/runs/b', 0);
    for (const l of lines) q.add(l);
    return q;
};
/** An inbox that answers by its first two words, and what it was asked. */
const box = (answers: Record<string, string | null>) => {
    const asked: string[][] = [];
    const call: Inbox = args => {
        asked.push(args);
        const out = answers[`${args[0]} ${args[1]}`] ?? null;
        return Promise.resolve(out === null ? { ok: false, why: `no ${args[1]}` } : { ok: true, out });
    };
    return { asked, call };
};

test('only a finding wakes', () => {
    expect(wakes(LINE)).toBe(true);
    for (const l of ['died in lost-city', 'route complete', 'put off a (try 1)', 'client connected'])
        expect(wakes(l)).toBe(false);
});

test("a leg's finding goes on to the supervisor as it is", () => {
    const pings: string[] = [];
    const out = routeOutput(l => pings.push(l));
    out.line(LINE);
    out.line('DIGEST b leg a');
    expect(pings).toEqual([LINE]);
});

test('a crash wakes with its error first, once until a run has lasted; the log has every one', () => {
    let now = 0;
    const pings: string[] = [];
    const logged: string[] = [];
    const crashes = crashLines(
        'b',
        () => now,
        l => pings.push(l),
        l => logged.push(l),
    );
    /** A run of so long that ends by `error`, or well. */
    const run = (ms: number, error?: string) => {
        crashes.started();
        const out = routeOutput(crashes.say);
        now += ms;
        if (error)
            out.line(`CRASH ${JSON.stringify({ error, stack: `Error: ${error}\n    at a.ts:1\n    at b.ts:2` })}`);
        crashes.over();
    };
    run(1000, 'x');
    expect(pings).toEqual(['WATCHDOG b crashed: x | Error: x | at a.ts:1 | at b.ts:2']);
    expect(wakes(pings[0]!)).toBe(true);
    run(1000, 'x');
    run(1000, 'y');
    expect([pings.length, logged]).toEqual([2, ['crashed: x | Error: x | at a.ts:1 | at b.ts:2']]);
    run(CRASH_AGAIN_MS);
    run(1000, 'x');
    expect(pings).toHaveLength(3);
});

describe('the queue', () => {
    test('gives nothing with nothing owed, and a finding at once', () => {
        expect(queue('route complete').due(0)).toBeNull();
        expect(queue(LINE).due(0)).toBe(`The run of b needs a look (/runs/b/supervise.log):\n${LINE}`);
    });
    test('the next message waits out the gap; one not taken is tried again', () => {
        const q = queue(LINE);
        q.due(0);
        q.sent(false, 0);
        expect(q.due(WAKE_RETRY_MS - 1)).toBeNull();
        expect(q.due(WAKE_RETRY_MS)).toContain(LINE);
        q.sent(true, 0);
        q.add('WATCHDOG b loop p x');
        expect(q.due(WAKE_GAP_MS - 1)).toBeNull();
        expect(q.due(WAKE_GAP_MS)).not.toContain(LINE);
    });
    test('a line that comes while a message is on its way is kept for the next', () => {
        const q = queue(LINE);
        q.due(0);
        q.add('WATCHDOG b loop p x');
        q.sent(true, 0);
        expect(q.due(WAKE_GAP_MS)).toContain('loop p x');
    });
    test('holds the latest lines, and says how many it left out', () => {
        const text = queue(...Array.from({ length: WAKE_LINES + 2 }, (_, i) => `WATCHDOG b loop p n${i}`)).due(0)!;
        expect(text).toContain('(2 earlier lines are in the log)');
        expect(text).not.toContain('n1\n');
        expect(text).toContain(`n${WAKE_LINES + 1}`);
    });
    test('keeps no more than so many while nobody answers, and counts the rest', () => {
        const q = queue(...Array.from({ length: KEPT_LINES }, (_, i) => `WATCHDOG b loop p n${i}`));
        q.due(0);
        // these come while the message is on its way
        q.add('WATCHDOG b loop p x1');
        q.add('WATCHDOG b loop p x2');
        expect(q.owed.findings).toHaveLength(KEPT_LINES);
        q.sent(false, 0);
        expect(q.due(WAKE_RETRY_MS)).toContain(`(${KEPT_LINES + 2 - WAKE_LINES} earlier lines`);
        q.sent(true, 0);
        expect(q.owed).toMatchObject({ findings: [], left: { findings: 0 } });
    });
    test('a message taken while the queue was full takes off its own lines alone', () => {
        const q = queue(...Array.from({ length: KEPT_LINES }, (_, i) => `WATCHDOG b loop p n${i}`));
        q.due(0);
        q.add('WATCHDOG b loop p new');
        q.sent(true, 0);
        expect(q.owed.findings).toEqual(['WATCHDOG b loop p new']);
    });
});

describe('reports of legs', () => {
    const REPORT = 'yews done: 900 ticks, figure 500';
    test('wait for an hour, and are sent once', () => {
        const q = queue();
        q.addReport(REPORT);
        expect(q.due(REPORTS_GAP_MS - 1)).toBeNull();
        expect(q.due(REPORTS_GAP_MS)).toContain(REPORT);
        q.sent(true, REPORTS_GAP_MS);
        expect(q.due(9 * REPORTS_GAP_MS)).toBeNull();
    });
    test('go with a finding, and the next hour counts from there', () => {
        const q = queue(LINE);
        q.addReport(REPORT);
        expect(q.due(1000)).toContain(REPORT);
        q.sent(true, 1000);
        q.addReport('b done');
        expect(q.due(REPORTS_GAP_MS)).toBeNull();
        expect(q.due(REPORTS_GAP_MS + 1000)).toContain('b done');
    });
    test('go at once when none comes later', () => {
        const q = queue();
        q.addReport(REPORT);
        expect(q.due(1, true)).toContain(REPORT);
    });
    test('and findings not sent are there for the next supervisor', () => {
        const d = mkdtempSync(join(tmpdir(), 'wake-'));
        expect(readOwed(d)).toBeNull();
        const q = queue(LINE);
        q.addReport(REPORT);
        writeOwed(d, q.owed);
        const text = new WakeQueue('b', '/runs/b', 5, readOwed(d)).due(5)!;
        expect(text).toContain(LINE);
        expect(text).toContain(REPORT);
    });
});

test('a leg that is over is handed on, done or not', () => {
    const ended: string[] = [];
    const out = routeOutput(
        () => {},
        (o, logFile) => ended.push(`${JSON.stringify(o)} ${logFile}`),
    );
    for (const l of [
        { leg: 'a', status: 'done', reason: '', goalMet: false, logFile: '/x' },
        { leg: 'b', status: 'failed', reason: 'r', code: 'deaths' },
    ])
        out.line(`LEG ${JSON.stringify(l)}`);
    expect(ended).toEqual([
        '{"leg":"a","status":"done","goalMet":false} /x',
        '{"leg":"b","status":"failed","code":"deaths"} null',
    ]);
});

describe('sending', () => {
    const SESSION = 'claude-code:s1';
    const status = JSON.stringify({ thread_id: 't', swarm: { members: [{ session: 's1', name: 'Conductor' }] } });
    test("goes to the session's own name in the swarm's thread", async () => {
        const b = box({ 'swarm status': status, 'swarm join': '', 'swarm say': '' });
        expect(await wake(SESSION, 'b', 'text', b.call)).toBeNull();
        expect(b.asked.at(-1)!.join(' ')).toContain('swarm say text --to Conductor --thread t --as Run of b');
    });
    const two = JSON.stringify({
        thread_id: 't',
        swarm: {
            members: [
                { session: 's1', name: 'Conductor' },
                { session: 's1~2', name: 'ShopWatch' },
            ],
        },
    });
    const toldBy = async (owner: Owner) => {
        const b = box({ 'swarm status': two, 'swarm join': '', 'swarm say': '' });
        expect(await wake(SESSION, 'b', 'text', b.call, owner)).toBeNull();
        return b.asked.filter(a => a[1] === 'say').map(a => `${a[4]}: ${a[2]}`);
    };
    test('trouble goes to the agent that has the run and to the session, what is none to the agent alone', async () => {
        expect(await toldBy({ name: 'ShopWatch' })).toEqual([
            'ShopWatch: text',
            'Conductor: (ShopWatch has this bot and was told) text',
        ]);
        expect(await toldBy({ name: 'ShopWatch', quiet: true })).toEqual(['ShopWatch: text']);
    });
    test('what the owner took is sent, also where the session does not take its copy', async () => {
        const b = box({ 'swarm status': two, 'swarm join': '', 'swarm say': '' });
        const call: typeof b.call = async args =>
            args[1] === 'say' && args[4] === 'Conductor'
                ? (b.asked.push(args), { ok: false, why: 'full' })
                : b.call(args);
        expect(await wake(SESSION, 'b', 'text', call, { name: 'ShopWatch' })).toBeNull();
        expect(b.asked.filter(a => a[1] === 'say').map(a => a[4])).toEqual(['ShopWatch', 'Conductor']);
        expect(b.asked.at(-1)!.slice(0, 2)).toEqual(['agents', 'message']);
    });
    test('an owner who has left, or is the session itself, leaves the session', async () => {
        expect(await toldBy({ name: 'Gone' })).toEqual(['Conductor: text']);
        expect(await toldBy({ name: 'Conductor' })).toEqual(['Conductor: text']);
    });
    test('outside a swarm, or where that is refused, it goes to the session itself', async () => {
        const boxes: Record<string, string>[] = [
            {},
            { 'swarm status': status },
            { 'swarm status': status, 'swarm join': '' },
        ];
        for (const answers of boxes) {
            const b = box({ ...answers, 'agents message': '' });
            expect(await wake(SESSION, 'b', 'text', b.call)).toBeNull();
            expect(b.asked.at(-1)!.slice(0, 4)).toEqual(['agents', 'message', 's1', 'text']);
        }
    });
    test('says why when nobody takes it', async () => {
        expect(await wake(SESSION, 'b', 'text', box({}).call)).toBe('no message');
    });
    test('the target is what was written last, and none is none', () => {
        const d = join(mkdtempSync(join(tmpdir(), 'wake-')), 'new');
        expect(wakeTarget(d)).toBeNull();
        setWakeTarget(d, 'claude-code:a');
        setWakeTarget(d, 'claude-code:b');
        expect(wakeTarget(d)).toBe('claude-code:b');
        expect(wakeOwner(d)).toBeNull();
        setWakeTarget(d, 'claude-code:b', 'ShopWatch');
        expect([wakeTarget(d), wakeOwner(d)]).toEqual(['claude-code:b', 'ShopWatch']);
    });
    test('a run no session starts wakes nobody, but for the supervisor its host starts', () => {
        const d = mkdtempSync(join(tmpdir(), 'wake-'));
        claimWakeTarget(d, { CLAUDE_CODE_SESSION_ID: 'old' });
        claimWakeTarget(d, { [HOSTED]: '1' });
        expect(wakeTarget(d)).toBe('claude-code:old');
        claimWakeTarget(d, {});
        expect(wakeTarget(d)).toBeNull();
    });
    test('a process knows the session it was started from', () => {
        expect(ownSession({})).toBeNull();
        expect(ownSession({ CLAUDE_CODE_SESSION_ID: 'x' })).toBe('claude-code:x');
        expect(ownSession({ CLAUDE_CODE_SESSION_ID: 'x', PLANNOTATOR_SESSION_TAG: 'codex:y' })).toBe('codex:y');
    });
});

/** A waker whose sends are answered by the test, in order. */
const waker = (q: WakeQueue, limitMs?: number) => {
    const texts: string[] = [];
    const answers: ((why: string | null) => void)[] = [];
    const w = new Waker(
        q,
        text => {
            texts.push(text);
            return new Promise(resolve => answers.push(resolve));
        },
        () => {},
        () => {},
        limitMs,
    );
    return { w, texts, answers };
};
describe('the end of a run', () => {
    test('waits for the message on its way, then sends what came after it', async () => {
        const q = queue(LINE);
        const { w, texts, answers } = waker(q);
        void w.due(0);
        q.add('WATCHDOG b crash p gone');
        const end = w.finish(5000);
        answers[0]!(null);
        await Bun.sleep(0);
        expect(texts).toHaveLength(2);
        expect(texts[1]).toContain('crash p gone');
        answers[1]!(null);
        await end;
        expect(q.owed.findings).toEqual([]);
    });
    test('goes on when nobody answers, and what was not taken stays owed', async () => {
        const q = queue(LINE);
        await waker(q).w.finish(20);
        expect(q.owed.findings).toEqual([LINE]);
    });
    test('a send that throws is one that was not taken', async () => {
        const q = queue(LINE);
        const notes: string[] = [];
        const w = new Waker(
            q,
            () => Promise.reject(new Error('no inbox')),
            () => {},
            l => notes.push(l),
        );
        await w.finish(1000);
        expect(q.owed.findings).toEqual([LINE]);
        expect(notes.join()).toContain('no inbox');
    });
    test('the queue is written beside its file and then in its place', () => {
        const d = mkdtempSync(join(tmpdir(), 'wake-'));
        writeOwed(d, queue(LINE).owed);
        writeOwed(d, queue(LINE, LINE).owed);
        expect(readdirSync(d)).toEqual(['wake-owed.json']);
        expect(readOwed(d)!.findings).toHaveLength(2);
    });
});

test('a send that never comes back is given up, and the next one goes out', async () => {
    const q = queue(LINE);
    const { w, texts } = waker(q, 20);
    await w.due(0);
    expect(q.owed.findings).toEqual([LINE]);
    void w.due(Date.now() + WAKE_RETRY_MS);
    expect(texts).toHaveLength(2);
});
test('a command that ignores a plain stop is killed', async () => {
    const began = Date.now();
    expect(await runFor(50, 'bash', ['-c', 'trap "" TERM; exec sleep 4'])).toMatchObject({ ok: false });
    expect(Date.now() - began).toBeLessThan(3000);
});
test('work without a figure wakes nobody and goes with the reports', () => {
    const q = queue('WATCHDOG b unmeasured p coins has run 300 ticks');
    expect(q.due(1)).toBeNull();
    expect(q.due(REPORTS_GAP_MS)).toContain('coins has run 300 ticks');
});
test('a supervisor started in a session can wake no other one', () => {
    const own = { CLAUDE_CODE_SESSION_ID: 'a' };
    expect(cannotWake('claude-code:a', own)).toBeNull();
    expect(cannotWake('claude-code:b', own)).toContain('claude-code:a');
    // a hosted one, or a person's
    expect(cannotWake('claude-code:b', {})).toBeNull();
    expect(cannotWake('claude-code:b', null)).toContain('cannot be read');
});
test('a report with the very same words is sent once, over a restart too', () => {
    const q = queue();
    q.addReport('a ENDED SHORT: failed; it ran no plan');
    q.due(REPORTS_GAP_MS);
    q.sent(true, REPORTS_GAP_MS);
    const next = new WakeQueue('b', '/runs/b', REPORTS_GAP_MS, q.owed);
    next.addReport('a ENDED SHORT: failed; it ran no plan');
    expect(next.owed.reports).toEqual([]);
});

const sentAtOnce = (line: string) => {
    const q = queue();
    q.addReport(line);
    return q.due(0)?.startsWith('The run of b needs a look') ?? false;
};

describe('a leg that got nowhere', () => {
    test('wakes: a death, or an end with none of its XP', () => {
        for (const end of [
            '864 ticks, none of its XP made; died, last escape-attack (?)',
            '2381 ticks, figure 74465; died',
            'died; its log is gone',
            '900 ticks in 2 tries, figure 500, none of its XP made this time; stuck, last hunt (ghasts)',
            '900 ticks in 3 tries, no figure for it; deaths',
            '397 ticks, none of its XP made; stuck, last to-mortton (travel)',
            '499 ticks in 2 tries, none of its XP made; dead end runes-short',
        ])
            expect([end, sentAtOnce(`a ENDED SHORT: ${end}`)]).toEqual([end, true]);
    });
    test('any other end waits, as does one that was refused its start', () => {
        for (const line of [
            'a ENDED SHORT: 400 ticks, figure 1000; dead end no-vial',
            'a ENDED SHORT: 499 ticks in 2 tries, none of its XP made; planned dead end no-cast',
            'a ENDED SHORT: 5 ticks, none of its XP made; plan-needs',
            'a ENDED SHORT: 0 ticks, none of its XP made; failed',
            'a done: 1251 ticks, figure 1000; against best (1000): the work itself +251',
        ])
            expect([line, sentAtOnce(line)]).toEqual([line, false]);
    });
});
