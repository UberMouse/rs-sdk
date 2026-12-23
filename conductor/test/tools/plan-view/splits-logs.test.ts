import { afterAll, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { stampTime } from '../../../tools/plan-view/model';
import { splits } from '../../../tools/plan-view/splits';
import { gainedXp, passedRuns, SplitsLogs, supervisorMarks } from '../../../tools/plan-view/splits-logs';

const root = mkdtempSync(join(tmpdir(), 'splits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
/** A pid no process has: the kernel's pid_max is at most 2^22. */
const DEAD_PID = 2 ** 22 + 1;
const legs = ['fly-85', 'mithril-scimitar', 'harpoon-99', 'magic-to-66-blast', 'agility-99'];
const logs = new SplitsLogs(() => Promise.resolve([{ name: 'ironman-1-start', legs }]));

const at = (hms: string) => Date.parse(`2026-12-23T${hms}Z`);
const ndjson = (events: object[]) => events.map(e => `${JSON.stringify(e)}\n`).join('');
interface Plan {
    stamp: string;
    plan: string;
    leg?: string;
    /** [time, tick] of its phases' starts and ends in turn. */
    ticks: [string, number][];
    end?: [status: string, reason: string];
}
function writePlan(dir: string, p: Plan) {
    const t = at(p.ticks[0]![0]);
    const events = p.ticks.map(([hms, tick], i) => ({
        t: at(hms),
        type: i % 2 ? 'phase-end' : 'phase-start',
        phase: 'x',
        runId: `${p.stamp}-bank`,
        tick,
    }));
    writeFileSync(
        join(dir, `${p.stamp}-plan-${p.plan}.ndjson`),
        ndjson([
            { t, type: 'source', ...(p.leg ? { route: { name: 'ironman', leg: p.leg } } : {}) },
            ...events,
            ...(p.end ? [{ t, type: 'result', status: p.end[0], reason: p.end[1] }] : []),
        ]),
    );
}

describe('SplitsLogs', () => {
    // mPfVqXgFu from 07:22 on 2026-12-23: a sold-out shop puts mithril-scimitar off, harpoon-99 is stopped and gone on
    // with, and magic-to-66-blast is left in a dead end
    const dir = join(root, 'public');
    mkdirSync(dir);
    writePlan(dir, {
        stamp: '2026-12-23T07-25-21-520Z',
        plan: 'mithril-scimitar',
        leg: 'mithril-scimitar',
        ticks: [
            ['07:25:21.527', 16],
            ['07:25:28.700', 34],
        ],
        end: ['failed', 'buy: trade: buy Mithril scimitar x1 failed (out-of-stock, got 0)'],
    });
    writePlan(dir, {
        stamp: '2026-12-23T07-30-48-298Z',
        plan: 'mithril-scimitar',
        leg: 'mithril-scimitar',
        ticks: [
            ['07:30:48.304', 9],
            ['07:30:57.104', 31],
        ],
        end: ['done', 'plan until met'],
    });
    writePlan(dir, {
        stamp: '2026-12-23T07-30-57-503Z',
        plan: 'harpoon-99',
        leg: 'harpoon-99',
        ticks: [['07:30:57.504', 32]],
        end: ['error', 'killed by SIGTERM'],
    });
    writeFileSync(
        join(dir, '2026-12-23T07-30-57-503Z-bank.ndjson'),
        ndjson([
            { t: at('07:59:25.500'), type: 'progress', gained: 'Fishing +12,500, Cooking +300', tick: 4302 },
            { t: at('07:59:25.900'), type: 'step', step: 'fish' },
        ]),
    );
    writePlan(dir, {
        stamp: '2026-12-23T08-46-23-534Z',
        plan: 'magic-blast-giants',
        leg: 'magic-to-66-blast',
        ticks: [
            ['08:46:23.600', 99],
            ['08:46:52.800', 172],
        ],
        end: ['failed', 'dead end "runes-short"'],
    });
    writePlan(dir, {
        stamp: '2026-12-23T08-47-05-131Z',
        plan: 'agility-99',
        leg: 'agility-99',
        ticks: [['08:47:05.140', 203]],
    });
    writeFileSync(
        join(dir, 'supervise.log'),
        [
            '2026-12-23T07:25:15.574Z client connected',
            '2026-12-23T07:25:46.383Z the bot is out of the world',
            '2026-12-23T07:25:46.383Z stopped',
            '2026-12-23T07:30:41.322Z starting a client: the client has exited',
            '2026-12-23T07:30:45.102Z client connected',
            '2026-12-23T07:59:27.742Z the bot is out of the world',
            '2026-12-23T08:45:40.228Z starting a client: no client is in the game',
            '2026-12-23T08:45:44.269Z client connected',
            '',
        ].join('\n'),
    );
    writeFileSync(
        join(dir, 'supervise-route.log'),
        `LEG ${JSON.stringify({ leg: 'magic-to-66-blast', status: 'done', runId: '2026-12-23T08-46-23-534Z-plan-magic-blast-giants', reason: 'dead end "runes-short": x; the leg goes on after it' })}\n`,
    );
    const status = (pid: number) =>
        writeFileSync(join(dir, 'route-status.json'), JSON.stringify({ status: 'running', pid }));

    test('counts a run with restarts, a leg put off and one left in a dead end', async () => {
        status(DEAD_PID);
        const r = (await logs.read('b', dir, at('08:48:00')))!;
        expect(r.count.legs).toEqual({
            // 34 and 44 to the logout; 31 of the next login
            'mithril-scimitar': 34 + 44 + 31,
            // the count in the phase's own log, as the plan was killed in it, 5 to the logout, and the next login up to
            // the start of another leg
            'harpoon-99': 4302 - 31 + 5 + 98,
            'magic-to-66-blast': 202 - 98,
            'agility-99': 1,
        });
        expect(r.count).toMatchObject({ ticking: false, loginsUnchecked: 3 });
        expect(r.runs.map(x => x.status)).toEqual(['failed', 'done', 'open', 'passed', 'open']);
        const rows = splits(r)!.parts[0]!.rows;
        expect(rows.map(x => [x.leg, x.state])).toEqual([
            ['fly-85', 'met'],
            ['mithril-scimitar', 'done'],
            ['harpoon-99', 'done'],
            ['magic-to-66-blast', 'passed'],
            ['agility-99', 'stopped'],
        ]);
    });

    test('runs on while the route is alive, and stops once its log has been silent for minutes', async () => {
        status(process.pid);
        const playing = (await logs.read('b', dir, at('08:47:25.140')))!;
        expect(playing.count).toMatchObject({ ticking: true, current: 'agility-99' });
        expect(playing.count.legs['agility-99']).toBe(51);
        expect((await logs.read('b', dir, at('09:47:25')))!.count.ticking).toBe(false);
    });

    // the 09:48 logout: the route's RESULT calls every leg behind "until met", the Magic leg with Magic at 1 too
    test('a logout changes no figure but by the ticks that passed', async () => {
        status(process.pid);
        const end = at('08:47:45.140');
        const before = splits((await logs.read('b', dir, end))!)!;
        const met = legs.map(leg => ({ leg, status: 'skipped', reason: 'until met' }));
        const files = { route: join(dir, 'supervise-route.log'), supervisor: join(dir, 'supervise.log') };
        appendFileSync(files.route, `RESULT ${JSON.stringify({ status: 'stopped', legs: met })}\n`);
        appendFileSync(files.supervisor, `${new Date(end).toISOString()} the bot is out of the world\n`);
        writeFileSync(join(dir, 'route-status.json'), JSON.stringify({ routeEnded: 'killed', lastLeg: null }));
        const after = splits((await logs.read('b', dir, at('08:50:00')))!)!;
        const figures = (v: typeof before) => ({
            ...v,
            parts: v.parts.map(p => ({
                ...p,
                rows: p.rows.map(r => ({ ...r, state: r.state === 'playing' ? 'stopped' : r.state })),
            })),
        });
        expect(figures(after)).toEqual(figures(before));
        expect(after.parts[0]!.rows.find(r => r.leg === 'magic-to-66-blast')).toMatchObject({
            state: 'passed',
            gold: false,
        });
    });

    test('skills at 99: the newest recording and what its run gained since', async () => {
        const skills = [
            { name: 'Fishing', experience: 990_000 },
            { name: 'Cooking', experience: 0 },
            { name: 'Stat19', experience: 0 },
        ];
        writeFileSync(
            join(dir, '2026-12-23T07-30-57-503Z-bank.ticks.ndjson.gz'),
            gzipSync(ndjson([{ k: 'h' }, { k: 'p', d: { skills } }])),
        );
        expect((await logs.read('b', dir, 0))!.maxed).toEqual({ at99: 1, of: 2 });
    });

    test('a bot that played no leg has no splits', async () => {
        const other = join(root, 'other');
        mkdirSync(other);
        writePlan(other, { stamp: '2026-12-23T07-00-00-000Z', plan: 'yew-alch', ticks: [['07:00:00', 5]] });
        expect(await logs.read('b', other)).toBeNull();
    });
});

test("a fast clock's ticks go by the log's stamp, not by their game time", async () => {
    const dir = join(root, 'fast');
    mkdirSync(dir);
    const plan = (stamp: string, leg: string, ticks: number[]) =>
        writeFileSync(
            join(dir, `${stamp}-plan-${leg}.ndjson`),
            ndjson([
                { t: stampTime(stamp)! + 7_000_000, type: 'source', route: { leg } },
                ...ticks.map(tick => ({ t: stampTime(stamp)! + 7_000_000, type: 'phase-end', tick })),
                { t: 0, type: 'result', status: 'done', reason: '', clock: { speed: null } },
            ]),
        );
    plan('2026-12-23T06-00-00-000Z', 'fly-85', [4, 3937]);
    plan('2026-12-23T06-01-00-000Z', 'mithril-scimitar', [3937, 3954]);
    const supervisor =
        '2026-12-23T05:59:58.000Z client connected\n2026-12-23T06:09:00.000Z the bot is out of the world\n';
    writeFileSync(join(dir, 'supervise.log'), supervisor);
    const r = (await logs.read('b', dir))!;
    expect(r.count.legs).toEqual({ 'fly-85': 3937, 'mithril-scimitar': 17 });
});

test('supervisorMarks reads logins and logouts, and nothing else', () => {
    const lines = [
        '2026-12-23T06:33:30.356Z stopped',
        '2026-12-23T06:33:31.205Z starting a client: the client has exited',
        '2026-12-23T06:33:35.250Z client connected',
        '2026-12-23T06:33:35.256Z route started',
        '2026-12-23T07:59:26.288Z logging out',
    ];
    expect(supervisorMarks(lines.join('\n')).map(m => m.kind)).toEqual(['stopped', 'gone', 'in']);
});

const legLine = (runId: string, reason: string) => `LEG ${JSON.stringify({ runId, reason })}`;

test('passedRuns takes the runs the route went on after, and skips a line cut short', () => {
    const log = [
        legLine('a', 'plan until met'),
        legLine('b', 'dead end "x"; the leg goes on after it'),
        'LEG {"runId":"c","rea',
    ];
    expect([...passedRuns(log.join('\n'))]).toEqual(['b']);
});

test('gainedXp prefers the result to the progress lines', () => {
    expect(gainedXp('{"gained":"Agility +573,088, Hitpoints +12"}')).toEqual({ Agility: 573_088, Hitpoints: 12 });
    expect(gainedXp('{"gained":"Magic +5"}\n{"xpGained":{"Magic":9}}')).toEqual({ Magic: 9 });
    expect(gainedXp('{"gained":""}')).toEqual({});
});
