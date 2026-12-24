// Writes upstairs-starts.json.gz: the phases of today's plans that began on an upper floor in the recorded runs under the
// folders given, the newest of each, with the first thing each did that is no walk.
//   bun conductor/test/fixtures/make-upstairs-starts.ts <folder with runs>...
// Only those today's code repeats are kept, as one state cannot show a ladder out of sight or a door already open. The others are
// printed: look through them for a staircase that is wrong before you commit the file.
import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { type Rec, type Header, StateDecoder } from '../../core/drivers/recording';
import { PLANS_DIR } from '../../lib/run-cli';
import { actOf, firstAct, type UpstairsStart } from '../upstairs-starts';

/** Tasks whose first act is a click where they stand: no walk to get wrong. */
const STANDING = new Set('journal slayer-master items prayer wait drink eat teleport spell-items'.split(' '));
/** Enough of a recording to hold its first act. */
const HEAD_BYTES = 3_000_000;

interface PhaseStart {
    type: string;
    t: number;
    phase: string;
    runId: string;
    pos?: { level: number };
}

function headOf(file: string): string {
    const bytes = Buffer.alloc(HEAD_BYTES);
    const fd = openSync(file, 'r');
    const n = readSync(fd, bytes, 0, HEAD_BYTES, 0);
    closeSync(fd);
    return gunzipSync(bytes.subarray(0, n), { finishFlush: constants.Z_SYNC_FLUSH }).toString();
}

/** The recording's inputs, first state and first act; undefined when it has no first act and no end. */
function opening(file: string): Omit<UpstairsStart, 'plan' | 'phase'> | undefined {
    const states = new StateDecoder();
    let run: Header['run'] | undefined;
    let state: BotWorldState | undefined;
    for (const line of headOf(file).split('\n').slice(0, -1)) {
        const r = JSON.parse(line) as Header | Rec;
        if (r.k === 'h') run = r.run;
        if (r.k === 'p') state ??= states.decode(r.d, r.x);
        const ended = r.k === 'end' && r.status !== 'error';
        let sent: BotAction | undefined;
        if (r.k === 'c' && r.cmd.type === 'send' && r.cmd.action.type !== 'walkTo') sent = r.cmd.action;
        if (!run || !state || (!sent && !ended)) continue;
        const { task, params, bank } = run;
        // What no walk reads, for the size.
        const lean = { ...state, gameMessages: [], recentDialogs: [], combatEvents: [] };
        return { task, params, bank, state: lean, act: sent ? actOf(sent) : 'none' };
    }
    return undefined;
}

const newest = new Map<string, { t: number; plan: string; phase: string; file: string }>();
for (const dir of process.argv.slice(2))
    for await (const log of new Bun.Glob('**/*-plan-*.ndjson').scan({ cwd: dir, absolute: true, dot: true })) {
        const plan = basename(log, '.ndjson').replace(/^.*?-plan-/, '');
        const source = join(PLANS_DIR, `${plan}.ts`);
        if (!existsSync(source)) continue;
        for (const line of readFileSync(log, 'utf8').split('\n')) {
            if (!line.includes('"phase-start"') || !/"level":[1-9]/.test(line)) continue;
            const e = JSON.parse(line) as PhaseStart;
            const file = join(dirname(log), `${e.runId}.ticks.ndjson.gz`);
            const key = `${plan} ${e.phase} ${e.pos?.level}`;
            if ((newest.get(key)?.t ?? 0) >= e.t || !existsSync(file)) continue;
            if (readFileSync(source, 'utf8').includes(`'${e.phase}'`)) newest.set(key, { ...e, plan, file });
        }
    }

const starts: UpstairsStart[] = [];
for (const { plan, phase, file } of newest.values()) {
    const o = opening(file);
    if (!o?.state.player?.level || STANDING.has(o.task)) continue;
    const start = { plan, phase, ...o };
    const now = await firstAct(start);
    if (now === o.act) starts.push(start);
    else console.log(`left out: ${plan} ${phase}: ${o.act} then, ${now} now (${file})`);
}
starts.sort((a, b) => `${a.plan} ${a.phase}`.localeCompare(`${b.plan} ${b.phase}`));
writeFileSync(
    new URL('./upstairs-starts.json.gz', import.meta.url),
    Bun.gzipSync(JSON.stringify(starts), { level: 9 }),
);
console.log(`${starts.length} starts of ${newest.size} written`);
