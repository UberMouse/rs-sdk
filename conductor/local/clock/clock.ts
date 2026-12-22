// The clock file of a fast stack (`up.sh --fast`): make it, and see how fast it goes.
//
//   bun conductor/local/clock/clock.ts make <instance> [--speed <n>|max]   a fresh clock, no earlier than the last one
//   bun conductor/local/clock/clock.ts status <instance>                   ticks per second over 2 s, its processes, and
//                                                                          who holds it (`heldBy`, `stillMs`) if it stands
// and for up.sh and down.sh:
//   bun conductor/local/clock/clock.ts live <instance>       exits 0 while an engine or gateway is on the clock
//   bun conductor/local/clock/clock.ts shutdown <instance>   lets time pass until the engine has exited (it logs its
//                                                            players out and saves them in game ticks), then ends the
//                                                            clients, which would stand frozen for good
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseCli, fail, errMessage, TICK_MS } from '../../lib/util';
import { parseInstance } from '../../lib/instance';
import { letTimePass, mapClock, processAlive } from './join';
import { CLOCK_BYTES, initClock, readClock } from './lockstep';
import { realNow } from './native';
import { clockFile, engineOnClock } from './stack';

/** For a login or logout with no run on: quick, and gentle on the processor. */
const TOOL_SPEED = 8;
const usage = 'usage: bun conductor/local/clock/clock.ts make|status|live|shutdown <instance> [--speed <n>|max]';

const { values, positionals } = parseCli({ speed: { type: 'string' } }, usage);
const [command, which] = positionals;
if (!which || !['make', 'status', 'live', 'shutdown'].includes(command!)) fail(usage, 2);

const read = (file: string) => {
    const bytes = mapClock(file);
    return readClock(bytes.buffer, bytes.byteOffset);
};

function onThisClock(pid: number, file: string): boolean {
    try {
        return readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(`FAST_CLOCK=${file}`);
    } catch {
        return false;
    }
}

try {
    const file = clockFile(parseInstance(which)!);
    if (command === 'make') {
        const speed = values.speed === undefined || values.speed === 'max' ? Infinity : Number(values.speed);
        if (!(speed > 0)) fail(`--speed must be a number over 0 or max, got "${values.speed}"`, 2);
        if (engineOnClock(file)) fail(`an engine still runs on ${file}; stop it first (down.sh --instance ${which})`);
        // The game's time never goes back: what was running on it last may have stored a date.
        let now = Date.now();
        if (existsSync(file) && readFileSync(file).byteLength >= CLOCK_BYTES) now = Math.max(now, read(file)?.now ?? 0);
        const bytes = new Uint8Array(CLOCK_BYTES);
        initClock(bytes.buffer, Math.ceil(now), { speed, toolSpeed: Math.min(speed, TOOL_SPEED) });
        // A new file, not a rewrite: a process left over from the last stack keeps the old one mapped.
        writeFileSync(`${file}.tmp`, bytes);
        renameSync(`${file}.tmp`, file);
        console.log(file);
    } else if (command === 'live') {
        const procs = (existsSync(file) && read(file)?.procs) || [];
        process.exit(
            procs.some(
                p => (p.role === 'engine' || p.role === 'gateway') && processAlive(p.pid) && onThisClock(p.pid, file),
            )
                ? 0
                : 1,
        );
    } else if (command === 'shutdown') {
        if (engineOnClock(file)) {
            const done = letTimePass(file);
            // down.sh kills an engine that takes longer than its own 10 s, which ends this too.
            for (const end = performance.now() + 30_000; engineOnClock(file) && performance.now() < end;) {
                await Bun.sleep(100);
            }
            done();
        }
        for (const p of (existsSync(file) && read(file)?.procs) || []) {
            // By its environment, not the pid alone: a dead client's pid may be another process's by now.
            if (p.role === 'client' && processAlive(p.pid) && onThisClock(p.pid, file)) process.kill(p.pid, 'SIGKILL');
        }
    } else {
        if (!existsSync(file)) fail(`instance ${which} has no clock`);
        const from = read(file);
        if (!from) fail(`${file} is a clock of another version`);
        const started = performance.now();
        await Bun.sleep(2000);
        const to = read(file)!;
        const perSecond = ((to.now - from.now) / TICK_MS / (performance.now() - started)) * 1000;
        const stands = to.now === from.now;
        const state = !stands ? 'running' : to.wanted ? 'held' : 'stands still: no run on';
        const status = {
            state,
            ticksPerSecond: +perSecond.toFixed(1),
            time: new Date(to.now).toISOString(),
            limit: Number.isFinite(to.speed) ? `${to.speed}x real time` : 'none',
            ...(state === 'held' && { heldBy: to.blockers, stillMs: Math.round(realNow() - to.movedAt) }),
            procs: to.procs.map(p => ({ ...p, alive: processAlive(p.pid) })),
        };
        console.log(JSON.stringify(status, null, 4));
    }
} catch (e) {
    fail(`clock.ts: ${errMessage(e)}`);
}
