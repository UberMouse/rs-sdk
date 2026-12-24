import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeOutput } from '../../lib/supervise';
import { REPORTS_GAP_MS, WAKE_GAP_MS, WAKE_LINES, WAKE_RETRY_MS, WakeQueue, wakes } from '../../lib/wake';
import { type Inbox, ownSession, readOwed, setWakeTarget, wake, wakeTarget, writeOwed } from '../../tools/lib/wake';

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
        l => ended.push(`${l.leg} ${l.status} ${l.logFile}`),
    );
    for (const l of [
        { leg: 'a', status: 'done', reason: '', logFile: '/x' },
        { leg: 'b', status: 'failed', reason: 'r' },
    ])
        out.line(`LEG ${JSON.stringify(l)}`);
    expect(ended).toEqual(['a done /x', 'b failed null']);
});

describe('sending', () => {
    const SESSION = 'claude-code:s1';
    const status = JSON.stringify({ thread_id: 't', swarm: { members: [{ session: 's1', name: 'Conductor' }] } });
    test("goes to the session's own name in the swarm's thread", async () => {
        const b = box({ 'swarm status': status, 'swarm join': '', 'swarm say': '' });
        expect(await wake(SESSION, 'b', 'text', b.call)).toBeNull();
        expect(b.asked.at(-1)!.join(' ')).toContain('swarm say text --to Conductor --thread t --as Run of b');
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
    });
    test('a process knows the session it was started from', () => {
        expect(ownSession({})).toBeNull();
        expect(ownSession({ CLAUDE_CODE_SESSION_ID: 'x' })).toBe('claude-code:x');
        expect(ownSession({ CLAUDE_CODE_SESSION_ID: 'x', PLANNOTATOR_SESSION_TAG: 'codex:y' })).toBe('codex:y');
    });
});
