import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BarredLegs, deathsWaitLine } from '../../lib/barred';
import { type Death, markLooked } from '../../lib/deaths';
import { freshAlarm, look } from '../../lib/run-alarm';
import { routeOutput } from '../../lib/supervise';
import { wakes } from '../../lib/wake';

const TOUCH = '`touch conductor/runs/b/route-reload`';

const death = (leg: string, gains: string, by: string | null = 'Kurask'): Death => ({
    leg,
    gains,
    by,
    tile: { x: 3200, z: 3400, level: 0 },
    lost: [],
});
/** The file of the deaths, and supervisors of bot `b` that look at it, one after another. */
function run() {
    const dir = mkdtempSync(join(tmpdir(), 'barred-'));
    const deaths = join(dir, 'deaths.json');
    const pings: string[] = [];
    const log: string[] = [];
    return {
        deaths,
        pings,
        log,
        have: (...of: Death[]) => writeFileSync(deaths, JSON.stringify({ code: 'c', deaths: of, looked: 0, lost: [] })),
        supervisor: () =>
            new BarredLegs({
                bot: 'b',
                deaths,
                kept: join(dir, 'barred.json'),
                ping: l => void (pings.push(l), log.push(l)),
                log: l => void log.push(l),
            }),
    };
}
/** What run-host has in alarm.json after these lines of the log. */
const alarm = (lines: readonly string[]) =>
    look(
        freshAlarm(0),
        { now: 0, log: lines.map(l => `1970-01-01T00:00:00.000Z ${l}`), revived: null, diskFreeGb: 50 },
        'b',
    );

test('a leg that two deaths hold back is said once, also by the next supervisor, and again after a look', () => {
    const r = run();
    const s = r.supervisor();
    r.have(death('bones', 'Prayer 60'), death('slayer', 'Slayer 1'));
    s.look(true);
    expect(r.pings).toEqual([]);
    r.have(death('bones', 'Prayer 60'), death('slayer', 'Slayer 1'), death('slayer', 'Slayer 1', null));
    // the second may still turn out to have come after a gain
    s.look(false);
    expect(r.pings).toEqual([]);
    s.look(true);
    s.look(true);
    expect(r.pings).toHaveLength(1);
    const line = r.pings[0]!;
    expect(wakes(line)).toBe(true);
    for (const part of [
        'WATCHDOG b leg-barred slayer: ',
        'at (3200,3400,0) by Kurask, then at (3200,3400,0) by nothing seen',
        'The other legs go on',
        TOUCH,
    ])
        expect(line).toContain(part);
    expect(alarm(r.log).barred).toEqual([line]);

    // the log of a run started anew has it too, though nobody is woken again
    const from = r.log.length;
    const next = r.supervisor();
    next.look(true);
    expect(r.pings).toHaveLength(1);
    expect(alarm(r.log.slice(from)).barred).toEqual([line]);

    markLooked(r.deaths);
    next.look(false);
    expect(alarm(r.log).barred).toBeUndefined();
    r.have(death('slayer', 'Slayer 1'), death('slayer', 'Slayer 1'));
    next.look(true);
    expect(r.pings).toHaveLength(2);
});

test('with as many deaths as end the route no other leg is said to go on', () => {
    const r = run();
    r.have(...['1', '2', '3', '3'].map(xp => death('slayer', xp)));
    r.supervisor().look(true);
    expect(r.pings).toHaveLength(1);
    expect(r.pings[0]).not.toContain('go on');
});

test('a file that is not there, or not to be read, holds nothing back', () => {
    const r = run();
    r.supervisor().look(true);
    writeFileSync(r.deaths, '{"code":');
    r.supervisor().look(true);
    expect(r.log).toEqual([]);
});

test('a route that waits because of deaths wakes, and stands in alarm.json until it goes on', () => {
    const [out, stays] = [null, 'it is still in the game'].map(why =>
        deathsWaitLine('b', "look at the bot's gear", why),
    );
    for (const l of [out!, stays!]) {
        expect(wakes(l)).toBe(true);
        expect(l).toContain(TOUCH);
        expect(alarm([l]).deathsWait).toBe(l);
        expect(alarm([l, 'starting a client: the client has exited']).deathsWait).toBeUndefined();
    }
    expect(out).toContain('the bot is logged out');
    expect(stays).toContain('NOT logged out (it is still in the game)');
});

test('the deaths are looked at when a leg is put off, no sooner', () => {
    let looks = 0;
    const read = routeOutput(
        () => {},
        undefined,
        () => looks++,
    );
    read.line('LEG {"leg":"slayer","status":"failed"}');
    expect(looks).toBe(0);
    read.line('PUT-OFF {"leg":"slayer","tries":1,"kind":"failed","reason":"died"}');
    expect(looks).toBe(1);
});

test('a barred leg whose line fails to go out is said at the next look', () => {
    const r = run();
    r.have(death('slayer', 'Slayer 1'), death('slayer', 'Slayer 1', null));
    let fails = true;
    const said: string[] = [];
    const s = new BarredLegs({
        bot: 'b',
        deaths: r.deaths,
        kept: `${r.deaths}.barred`,
        ping: l => {
            if (fails) throw new Error('no line');
            said.push(l);
        },
        log: () => {},
    });
    expect(() => s.look(true)).toThrow('no line');
    fails = false;
    s.look(true);
    s.look(true);
    expect(said).toEqual([expect.stringContaining('leg-barred slayer')]);
});
