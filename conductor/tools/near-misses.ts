// How often a bot was within one or two hits of dying, where, to what, and what saved it, from every account's tick
// recordings (core/drivers/recording.ts), with the deaths.
//
//   bun conductor/tools/near-misses.ts [--since <ISO>] [--against <ISO>] [--root <checkout>] [--top <n>]
//
// The window is from `--since` (default: everything) by each run's start; it is compared with [--against, --since), or
// with everything before `--since`. Reads every recording from --against on (all without it), which takes minutes: run
// it as `kx-build-slot --label near-misses -- nice -n 19 bun ...`.
//
// Danger is judged from each attacker's max hit: the larger of the server formula on its .npc config and the biggest
// hit any scanned recording took from that NPC id (magic, dragonfire and specials show only there). An episode's level
// is its worst sample (samples under 30 ticks apart are one episode):
//   L1  HP <= one hit of the hardest attacker      L2  HP <= two hits (the two hardest attackers, or one twice)
//   Q   HP < 25% of max, attacked or not
// Rates are per 100k recorded ticks of the window. `after screenshot` marks a low point reached with a run's failure
// screenshot as its last command (the run waited on it, unguarded: fixed in c531806c0).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { readConfigs, type Config } from '../../wiki/world/sources/configs';
import { parseRecording, type Recording } from '../core/drivers/recording';
import { REPO_ROOT } from '../lib/env';
import { isPoisoned, poisonedAt } from '../lib/poison';
import { PLAYER_TARGET_OFFSET } from '../lib/threat';
import { errMessage, fail, parseCli } from '../lib/util';
import { botRunDirs, runStamp, windowArgs } from './lib/history';

/** A poison's hit, counted as an attacker's (the strongest on the spots held). */
const POISON_HIT = 6;

interface Sample {
    tick: number;
    hp: number;
    max: number;
    attackers: { id: number; name: string }[];
    poisoned: boolean;
    x: number;
    z: number;
}
/** A command the run issued: its action type (or `screenshot`) and reason. */
interface Act {
    tick: number;
    what: string;
    label: string;
}
export interface Episode {
    place: string;
    bot: string;
    runId: string;
    start: number;
    samples: Sample[];
    acts: Act[];
    died: boolean;
    status: string | undefined;
}
export interface Death {
    key: string;
    place: string;
    bot: string;
    runId: string;
    start: number;
    by: string;
    episode?: Episode;
}
export interface Scan {
    start: number;
    ticks: number;
    episodes: Episode[];
    deaths: Death[];
}

/** NPC id -> the biggest hit a scanned recording took from it. */
export type Observed = Map<number, number>;

/** Who was on the bot, as the table's rows name them. */
const attackerNames = (attackers: readonly { name: string }[]) =>
    [...new Set(attackers.map(a => a.name))].sort().join('+');

/** One recording's ticks, candidate danger episodes and deaths; `observed` collects the hits it took. */
export function scanRecording(rec: Recording, bot: string, observed: Observed, maxHit: (id: number) => number): Scan {
    const run = rec.header.run;
    const start = rec.header.at;
    const plan = run.partOf?.replace(/^.*Z-plan-/, '') ?? '-';
    const place = `${plan}/${run.task}`;
    const out: Scan = { start, ticks: 0, episodes: [], deaths: [] };
    const state: Record<string, unknown> = {};
    const hitBy = new Map<number, number>(); // npc index -> tick of its last hit on the bot
    const seenHits = new Set<string>();
    const recent: Act[] = [];
    let ep: Episode | null = null;
    let lastDanger = 0;
    let prevTick: number | undefined;
    let poison: number | null = null;
    let deathTick: number | null | undefined;
    let lastBy = '?';
    let last: Sample | undefined;
    let status: string | undefined;
    const close = () => {
        if (ep) out.episodes.push(ep);
        ep = null;
    };

    for (const r of rec.records) {
        if (r.k === 'c') {
            const cmd = r.cmd;
            if (cmd.type === 'scan') continue;
            const action = cmd.type === 'send' ? cmd.action : undefined;
            const what = action?.type ?? 'screenshot';
            const act = { tick: r.tick, what, label: String((action as { reason?: string })?.reason ?? what) };
            recent.push(act);
            if (recent.length > 8) recent.shift();
            ep?.acts.push(act);
            continue;
        }
        if (r.k === 'end') status = r.status;
        if (r.k !== 'p') continue;
        for (const k of r.x ?? []) delete state[k];
        Object.assign(state, r.d);
        const s = state as unknown as BotWorldState;
        const p = s.player;
        if (!p || typeof s.tick !== 'number' || !(p.maxHp > 0) || s.inGame === false) continue;
        const tick = s.tick;
        out.ticks += prevTick === undefined ? 0 : Math.max(0, Math.min(10, tick - prevTick));
        prevTick = tick;
        const npcs: NearbyNpc[] = s.nearbyNpcs ?? [];
        if (r.d.combatEvents)
            for (const e of s.combatEvents) {
                if (e.type !== 'damage_taken' || e.sourceType !== 'npc') continue;
                const key = `${e.tick}:${e.sourceIndex}:${e.damage}`;
                if (seenHits.has(key)) continue;
                seenHits.add(key);
                hitBy.set(e.sourceIndex, e.tick);
                const source = npcs.find(n => n.index === e.sourceIndex);
                if (source) {
                    observed.set(source.id, Math.max(observed.get(source.id) ?? 0, e.damage));
                    lastBy = source.name;
                }
            }
        if (s.gameMessages) poison = poisonedAt(s, poison);
        const poisoned = !!s.gameMessages && isPoisoned(s, poison);
        const hitAt = p.combat?.lastDamageTick ?? -1;
        const hitLately = hitAt >= 0 && tick >= hitAt && tick - hitAt <= 8;
        const attackers = npcs.filter(n => {
            if (tick - (hitBy.get(n.index) ?? -99) <= 8) return true;
            const facing = n.targetIndex >= PLAYER_TARGET_OFFSET && n.options?.includes('Attack');
            return !!facing && !!p.combat?.inCombat && (n.distance <= 1 || (hitLately && n.distance <= 10));
        });
        const sample: Sample = {
            tick,
            hp: p.hp,
            max: p.maxHp,
            attackers: attackers.map(n => ({ id: n.id, name: n.name })),
            poisoned,
            x: p.worldX,
            z: p.worldZ,
        };

        // A newer lastDeathTick than the run opened with is a death.
        const died = p.lastDeathTick ?? null;
        if (deathTick === undefined) deathTick = died;
        else if (died !== null && died !== deathTick) {
            deathTick = died;
            const warned = ep && tick - ep.samples.at(-1)!.tick < 60 ? ep : undefined;
            if (warned) warned.died = true;
            const by = attackerNames(last?.attackers ?? []) || (poisoned ? 'poison' : lastBy);
            const key = `${bot}:${died}:${Math.floor(start / 3_600_000)}`;
            out.deaths.push({ key, place, bot, runId: run.runId, start, by, ...(warned && { episode: warned }) });
            close();
            last = sample;
            continue;
        }

        // A candidate: its level is judged once every recording's hits are known.
        const bound = attackers.reduce((a, n) => Math.max(a, maxHit(n.id), observed.get(n.id) ?? 0), 0);
        const threatened = attackers.length > 0 || hitLately || poisoned;
        if (p.hp > 0 && ((threatened && p.hp <= Math.max(p.maxHp * 0.5, bound * 3)) || p.hp < p.maxHp * 0.25)) {
            if (ep && tick - lastDanger >= 30) close();
            ep ??= { place, bot, runId: run.runId, start, samples: [], acts: [...recent], died: false, status };
            lastDanger = tick;
        }
        if (ep) {
            if (tick - lastDanger < 30) ep.samples.push(sample);
            else close();
        }
        last = sample;
    }
    if (ep) (ep as Episode).status = status ?? 'truncated';
    close();
    return out;
}

export interface Judged {
    place: string;
    by: string;
    level: 'L1' | 'L2' | 'Q';
    saved: string;
    died: boolean;
    start: number;
    afterScreenshot: boolean;
}

/** The episode's level and what saved the bot; undefined when its samples never reached a level. */
export function judge(e: Episode, hitOf: (id: number) => number): Judged | undefined {
    let worst = 0; // 3 = L1, 2 = L2, 1 = Q
    let lowAt = -1;
    e.samples.forEach((s, i) => {
        const hits = s.attackers.map(a => hitOf(a.id));
        if (s.poisoned) hits.push(POISON_HIT);
        hits.sort((a, b) => b - a);
        const one = hits[0] ?? 0;
        const two = hits.length > 1 ? one + hits[1]! : one * 2;
        const level = one && s.hp <= one ? 3 : two && s.hp <= two ? 2 : s.hp < s.max * 0.25 ? 1 : 0;
        if (level > worst || (level && level === worst && s.hp < e.samples[lowAt]!.hp)) {
            worst = level;
            lowAt = i;
        }
    });
    if (e.died) {
        worst = 3;
        if (lowAt < 0) lowAt = e.samples.length - 1;
    }
    const low = e.samples[lowAt];
    if (!worst || !low) return undefined;
    const after = e.samples.slice(lowAt + 1);
    const recovered = after.find(s => s.hp > low.hp);
    const safe = after.find(s => s.attackers.length === 0);
    const upto = (recovered ?? safe)?.tick ?? e.samples.at(-1)!.tick;
    const did = e.acts.filter(a => a.tick >= e.samples[0]!.tick - 2 && a.tick <= upto);
    const moved = safe && Math.max(Math.abs(safe.x - low.x), Math.abs(safe.z - low.z)) >= 4;
    const ate = recovered && did.some(a => /^(eat|drink)\b/i.test(a.label));
    const saved = e.died
        ? 'DIED'
        : did.some(a => /teleport/i.test(a.label))
          ? 'teleport'
          : ate
            ? 'eat'
            : moved && did.some(a => /walk/i.test(a.what) || a.what === 'interactLoc')
              ? 'walk-away'
              : did.some(a => a.what === 'togglePrayer' && /protect/i.test(a.label))
                ? 'prayer'
                : safe
                  ? 'LUCK:attacker-gone'
                  : e.status
                    ? `LUCK:run-${e.status}`
                    : 'LUCK:regen/other';
    const names = attackerNames(e.samples.flatMap(s => s.attackers));
    const lastAct = e.acts.findLast(a => a.tick <= low.tick);
    return {
        place: e.place,
        by: names || (low.poisoned ? 'poison' : 'nothing in view'),
        level: worst === 3 ? 'L1' : worst === 2 ? 'L2' : 'Q',
        saved,
        died: e.died,
        start: e.start,
        afterScreenshot: lastAct?.what === 'screenshot' && low.tick - lastAct.tick >= 8,
    };
}

export interface Summary {
    runs: number;
    ticks: number;
    episodes: Judged[];
    deaths: (Death & { afterScreenshot: boolean })[];
}

/** The runs starting in [from, to): their episodes judged, their deaths counted once each. */
export function summarise(scans: readonly Scan[], hitOf: (id: number) => number, from = -Infinity, to = Infinity) {
    const out: Summary = { runs: 0, ticks: 0, episodes: [], deaths: [] };
    const seen = new Set<string>();
    for (const scan of scans) {
        if (scan.start < from || scan.start >= to) continue;
        out.runs++;
        out.ticks += scan.ticks;
        out.episodes.push(...scan.episodes.flatMap(e => judge(e, hitOf) ?? []));
        for (const d of scan.deaths) {
            if (seen.has(d.key)) continue;
            seen.add(d.key);
            const judged = d.episode && judge(d.episode, hitOf);
            // Named as its episode is, so both land on one row.
            out.deaths.push({ ...d, by: judged?.by ?? d.by, afterScreenshot: !!judged?.afterScreenshot });
        }
    }
    return out;
}

const rate = (n: number, s: Summary) => (s.ticks ? (n * 1e5) / s.ticks : 0).toFixed(1);

/** `name=count` per key, most first. */
function tally<T>(items: readonly T[], key: (t: T) => string): string {
    const n = new Map<string, number>();
    for (const t of items) n.set(key(t), (n.get(key(t)) ?? 0) + 1);
    return (
        [...n]
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `${k}=${v}`)
            .join(' ') || 'nothing'
    );
}

const where = (e: { place: string; by: string }) => `${e.place} | ${e.by}`;

export function formatNearMisses(now: Summary, before: Summary | undefined, top: number): string[] {
    const windows: [string, Summary][] = [
        ['window', now],
        ...(before ? [['against', before] as [string, Summary]] : []),
    ];
    const lines: string[] = [];
    for (const [name, s] of windows) {
        const of = (level: string) => s.episodes.filter(e => e.level === level).length;
        const shot = s.deaths.filter(d => d.afterScreenshot).length;
        lines.push(
            `${name}: ${s.runs} recordings, ${s.ticks} ticks; episodes per 100k: L1 ${rate(of('L1'), s)}, ` +
                `L2 ${rate(of('L2'), s)}, Q ${rate(of('Q'), s)}; deaths ${s.deaths.length} ` +
                `(${rate(s.deaths.length, s)} per 100k), ${shot} after screenshot`,
            `  saved by (L1 and L2): ${tally(
                s.episodes.filter(e => e.level !== 'Q'),
                e => e.saved,
            )}`,
        );
    }
    // By place and attacker, worst first: a death outweighs any number of near misses.
    const places = [...new Set([...now.episodes, ...now.deaths].map(where))].map(key => {
        const eps = now.episodes.filter(e => where(e) === key);
        const l1 = eps.filter(e => e.level === 'L1').length;
        const deaths = now.deaths.filter(d => where(d) === key).length;
        return { key, eps: eps.length, l1, deaths, was: before?.episodes.filter(e => where(e) === key).length };
    });
    places.sort((a, b) => b.deaths - a.deaths || b.l1 - a.l1 || b.eps - a.eps);
    lines.push('', `place | attacker: episodes (per 100k), L1, deaths${before ? ' | against per 100k' : ''}`);
    for (const p of places.slice(0, top)) {
        const was = before ? ` | ${rate(p.was!, before)}` : '';
        lines.push(`  ${p.key}: ${p.eps} (${rate(p.eps, now)}), L1 ${p.l1}, D ${p.deaths}${was}`);
    }
    lines.push('', 'deaths in the window:');
    for (const d of now.deaths) {
        const at = new Date(d.start).toISOString().slice(5, 19);
        lines.push(`  ${d.bot} ${at} ${where(d)}${d.afterScreenshot ? ' (after screenshot)' : ''}`);
    }
    return lines;
}

const formula = (stat: number, bonus: number) => Math.floor(((stat + 9) * (bonus + 64) + 320) / 640);

/** NPC id -> the server formula's max hit on its config, 1 for an unknown one. */
function configMaxHit(): (id: number) => number {
    const names = new Map<number, string>();
    for (const line of readFileSync(join(REPO_ROOT, 'server/content/pack/npc.pack'), 'utf8').split('\n')) {
        const [id, name] = line.split('=');
        if (name) names.set(Number(id), name.trim());
    }
    const configs: Map<string, Config> = readConfigs('npc');
    return id => {
        const c = configs.get(names.get(id) ?? '');
        if (!c) return 1;
        const bonus = (k: string) => Number(c.param?.find(p => p.startsWith(`${k},`))?.split(',')[1] ?? 0);
        const stat = (k: string) => Number(c[k]?.[0] ?? 1);
        const ranged = bonus('rangebonus') || c.ranged ? formula(stat('ranged'), bonus('rangebonus')) : 0;
        return Math.max(formula(stat('strength'), bonus('strengthbonus')), ranged);
    };
}

/** Every recording under `root` of a run starting at or after `from`, a copy in another checkout read once. */
export function scanAll(root: string, maxHit: (id: number) => number, from = -Infinity) {
    const observed: Observed = new Map();
    const scans: Scan[] = [];
    const seen = new Set<string>();
    const unread: string[] = [];
    for (const { bot, dir } of botRunDirs(root)) {
        for (const name of readdirSync(dir)) {
            const stamp = runStamp(name);
            if (!name.endsWith('.ticks.ndjson.gz') || stamp === undefined || stamp < from) continue;
            if (seen.has(`${bot}/${name}`)) continue;
            seen.add(`${bot}/${name}`);
            try {
                scans.push(scanRecording(parseRecording(readFileSync(join(dir, name))), bot, observed, maxHit));
            } catch (e) {
                unread.push(`${bot}/${name}: ${errMessage(e)}`);
            }
        }
    }
    const hitOf = (id: number) => Math.max(maxHit(id), observed.get(id) ?? 0);
    return { scans, hitOf, unread };
}

if (import.meta.main) {
    const usage =
        'usage: bun conductor/tools/near-misses.ts [--since <ISO>] [--against <ISO>] [--root <checkout>] [--top <n>]';
    const { values, positionals } = parseCli(
        { since: { type: 'string' }, against: { type: 'string' }, root: { type: 'string' }, top: { type: 'string' } },
        usage,
    );
    if (positionals.length) fail(usage, 2);
    const { since, against, root } = windowArgs(values, usage);
    const top = Number(values.top ?? 20);
    if (!Number.isInteger(top) || top < 0) fail(`bad --top "${values.top}"\n${usage}`, 2);
    const { scans, hitOf, unread } = scanAll(root, configMaxHit(), against);
    console.log(`logs: ${root}`);
    if (unread.length) console.log(`${unread.length} recordings unreadable; first: ${unread[0]}`);
    // A report of zeros would read as "never in danger".
    if (!scans.length) fail(`no recordings read under ${root}`, 1);
    const before = since === undefined ? undefined : summarise(scans, hitOf, against, since);
    for (const line of formatNearMisses(summarise(scans, hitOf, since), before, top)) console.log(line);
}
