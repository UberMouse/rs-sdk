// The accounts named UberBot<n>, several of which play on the public server at once (docs/parallel-bots.md).
//
//   bun conductor/tools/bots.ts new <bot> [--server <host>]    makes one: bots/<bot>/bot.env, with a port for its own gateway
//   bun conductor/tools/bots.ts list                           every bot ever started from this checkout, and how it does
//   bun conductor/tools/bots.ts allow                          somebody has looked at a refused login: they may log in again
//
// tools/run-host.ts starts and stops one.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { type BotEnv, gatewayStatus, loadBotEnvOrFail, REPO_ROOT } from '../lib/env';
import { endHold, holdOn, holdText, loginTurnPath } from '../lib/login-turn';
import { lastTrouble } from '../lib/run-host';
import { fail, parseCli } from '../lib/util';

const usage = 'usage: bun conductor/tools/bots.ts new <bot> [--server <host>] | list | allow [--server <host>]';
const { values: flags, positionals } = parseCli({ server: { type: 'string' } }, usage);
const [command, bot] = positionals;
/** The server the template of a bot names. */
const PUBLIC = /^SERVER=(.*)$/m.exec(readFileSync(join(REPO_ROOT, 'bots/_template/bot.env'), 'utf8'))![1]!;
const turns = loginTurnPath(flags.server ?? PUBLIC);

/** The bots' own gateways: UberBot<n> has 7800 + n. */
const FIRST_PORT = 7800;
/** An account that registers itself at its first login. Its password is made here and stands in bot.env alone. */
function newBot(name: string): void {
    const n = Number(/^UberBot([1-9]\d?)$/.exec(name)?.[1]);
    if (!n) fail('the bots of the public server are named UberBot1 to UberBot99', 2);
    const args = ['bots/create-bot.ts', name, '--no-chat', ...(flags.server ? [`--server=${flags.server}`] : [])];
    const r = spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8' });
    const path = join(REPO_ROOT, 'bots', name, 'bot.env');
    if (r.status !== 0 || !existsSync(path)) fail(`not made: ${r.stderr.trim()}`);
    const text = readFileSync(path, 'utf8')
        .replace(/^TELEMETRY=.*$/m, 'TELEMETRY=false')
        .trimEnd();
    writeFileSync(path, `${text}\nGATEWAY_URL=ws://localhost:${FIRST_PORT + n}\n`);
    chmodSync(path, 0o600);
    console.log(`${name} is made: ${path}. It logs in with its first start`);
}

/** The state the bot's gateway holds; null where it has none. */
async function stateOf(e: BotEnv): Promise<BotWorldState | null> {
    const url = `${e.gatewayOrigin}/state/${encodeURIComponent(e.username)}?password=${encodeURIComponent(e.password)}`;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
        return ((await res.json()) as { state?: BotWorldState }).state ?? null;
    } catch {
        return null;
    }
}
/** One block for each bot that was ever started from this checkout. */
async function list(): Promise<void> {
    const runs = join(REPO_ROOT, 'conductor/runs');
    const bots = existsSync(runs) ? readdirSync(runs).filter(b => existsSync(join(runs, b, 'host.json'))) : [];
    if (bots.length === 0) return console.log('no bot has been started from this checkout');
    for (const name of bots) {
        const read = (f: string) => (existsSync(join(runs, name, f)) ? readFileSync(join(runs, name, f), 'utf8') : '');
        const host = JSON.parse(read('host.json')) as { args: string[]; owner?: string | null };
        const up = spawnSync('systemctl', ['--user', 'is-active', '--quiet', `rs-run-${name}.scope`]).status === 0;
        const e = loadBotEnvOrFail(name);
        const [s, state] = [await gatewayStatus(e).catch(() => null), await stateOf(e)];
        const levels = (state?.skills ?? []).toSorted((a, b) => b.experience - a.experience);
        const total = levels.reduce((sum, k) => sum + k.baseLevel, 0);
        const ticks = [...read('supervise-route.log').matchAll(/^LEG \{.*?"ticks":(\d+)/gm)].reduce(
            (t, m) => t + Number(m[1]),
            0,
        );
        const p = state?.player;
        console.log(
            [
                `${name} (${host.owner ?? 'no owner'}): ${up ? 'up' : 'down'}, ${s?.inGame ? 'in the game' : 'out of the game'}, ${host.args.slice(0, 2).join(' ')}`,
                levels[0]
                    ? `  ${levels[0].name} ${levels[0].baseLevel}, total level ${total}, at (${p?.worldX},${p?.worldZ})`
                    : '  no state seen since its gateway started',
                `  ${ticks} ticks in legs that are over`,
                `  last trouble: ${lastTrouble(read('supervise.log'))?.slice(0, 250) ?? 'none'}`,
            ].join('\n'),
        );
    }
}

if (command === 'new' && bot) newBot(bot);
else if (command === 'list') {
    await list();
    const held = holdOn(turns);
    if (held) console.log(holdText(held));
} else if (command === 'allow') {
    const held = endHold(turns);
    console.log(held ? `the UberBots may log in again. It was: ${holdText(held)}` : 'nothing held them');
} else fail(usage, 2);
