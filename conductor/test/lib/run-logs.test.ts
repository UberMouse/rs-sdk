import { describe, expect, test } from 'bun:test';
import { parseNdjson, pidAlive, PLAN_LOG, readCmdline, TASK_LOG } from '../../lib/run-logs';

const PLAN = '2026-12-20T03-34-22-087Z-plan-waterfall-quest';
const TASK = '2026-12-20T03-35-01-000Z-chop-trees';

describe('log names', () => {
    test('PLAN_LOG matches a plan log and captures its runId', () => {
        expect(PLAN_LOG.exec(`${PLAN}.ndjson`)?.[1]).toBe(PLAN);
    });

    test('PLAN_LOG skips task logs, ticks recordings and plan sources', () => {
        for (const f of [`${TASK}.ndjson`, `${PLAN}.ticks.ndjson.gz`, `${PLAN}.ticks.ndjson`, `${PLAN}.plan.ts`])
            expect(PLAN_LOG.test(f)).toBe(false);
    });

    test('TASK_LOG matches a stamped task log and captures its runId', () => {
        expect(TASK_LOG.exec(`${TASK}.ndjson`)?.[1]).toBe(TASK);
        expect(TASK_LOG.test(`${TASK}.ticks.ndjson.gz`)).toBe(false);
        expect(TASK_LOG.test('chop-trees.ndjson')).toBe(false);
    });
});

describe('parseNdjson', () => {
    test('keeps the objects the predicate accepts, skipping blank, malformed and non-object lines', () => {
        const text = ['{"t":1,"type":"a"}', '', '   ', '{"t":"x"}', '{"t":2', '7', 'null', '[1]', '{"t":3}', ''].join(
            '\n',
        );
        expect(parseNdjson(text, e => typeof e.t === 'number')).toEqual([{ t: 1, type: 'a' }, { t: 3 }]);
    });

    test('an array line is skipped even when keep accepts anything', () => {
        expect(parseNdjson('[1,2]\n{"a":1}', () => true)).toEqual([{ a: 1 }]);
    });

    test('empty text gives no events', () => {
        expect(parseNdjson('', () => true)).toEqual([]);
    });
});

describe('processes', () => {
    test('readCmdline reads this process, null for one that does not exist', () => {
        expect(readCmdline(process.pid)?.split('\0').length).toBeGreaterThan(1);
        expect(readCmdline(2 ** 30)).toBeNull();
    });

    test('pidAlive: this process is, a pid with no process is not', () => {
        expect(pidAlive(process.pid)).toBe(true);
        expect(pidAlive(2 ** 30)).toBe(false);
    });
});
