// What a sweep's world may not take from the plan: whether the NPC, the loc, its option, the answers and the lines a phase
// names are in server/content at all, and where the phase looks for them.
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { Glob } from 'bun';
import type { NamedParams } from '../../lib/plan';
import { MAPS, SCRIPTS } from '../../../wiki/world/paths';
import { readConfigs } from '../../../wiki/world/sources/configs';
import { parseMapSquare } from '../../../wiki/world/sources/maps';
import { readPack } from '../../../wiki/world/sources/packs';
import { type Paper, type PaperQuest, type Played, viewAt } from './paper-quest';

type Kind = 'loc' | 'npc';
interface Named {
    name: string;
    options: string[];
}
interface Placed extends Named {
    x: number;
    z: number;
    level: number;
}
type Spot = { x: number; z: number; level?: number; tolerance?: number; radius?: number };

// The whole map and every script at once are gigabytes: only what is asked about is read, and only its names are kept.
const named: Partial<Record<Kind, Map<number, Named>>> = {};
const configs = (kind: Kind): Map<number, Named> => {
    if (named[kind]) return named[kind];
    const pack = readPack(kind);
    const all = readConfigs(kind);
    const out = new Map<number, Named>();
    for (const [id, config] of pack.name) {
        const c = all.get(config);
        // one without a name of its own is shown under its config's
        if (c)
            out.set(id, {
                name: c.name?.at(-1) ?? config.replaceAll('_', ' '),
                options: [1, 2, 3, 4, 5].flatMap(n => c[`op${n}`]?.at(-1) ?? []),
            });
    }
    return (named[kind] = out);
};
const squares = new Map<string, Record<Kind, Placed[]>>();
const square = (mx: number, mz: number): Record<Kind, Placed[]> => {
    const file = `m${mx}_${mz}.jm2`;
    const known = squares.get(file);
    if (known) return known;
    const path = join(MAPS, file);
    const map = existsSync(path) ? parseMapSquare(mx, mz, readFileSync(path, 'utf8')) : { locs: [], npcs: [] };
    const placed = (kind: Kind, on: readonly { id: number; tile: Spot }[]) =>
        on.flatMap(({ id, tile }) => {
            const c = configs(kind).get(id);
            return c ? [{ ...c, x: tile.x, z: tile.z, level: tile.level ?? 0 }] : [];
        });
    const read = { loc: placed('loc', map.locs), npc: placed('npc', map.npcs) };
    squares.set(file, read);
    return read;
};
const around = (kind: Kind, { x, z }: Spot, reach: number): Placed[] => {
    const out: Placed[] = [];
    for (let mx = (x - reach) >> 6; mx <= (x + reach) >> 6; mx++)
        for (let mz = (z - reach) >> 6; mz <= (z + reach) >> 6; mz++) out.push(...square(mx, mz)[kind]);
    return out;
};
/** Those of `patterns` that no script or config has a line for. */
const unsaid = (patterns: Map<string, RegExp>): Map<string, RegExp> => {
    const left = new Map(patterns);
    for (const f of new Glob('**/*.{rs2,obj,loc,npc,struct,dbrow,constant}').scanSync(SCRIPTS)) {
        if (!left.size) break;
        const text = readFileSync(join(SCRIPTS, f), 'utf8').replaceAll(/\\n/g, ' ');
        for (const [key, r] of left) if (r.test(text)) left.delete(key);
    }
    return left;
};

/** How far from the spot a phase names an NPC may have its spawn: they wander. */
const NPC_REACH = 12;
const LOC_REACH = 8;
const re = (source: unknown) =>
    source instanceof RegExp ? new RegExp(source.source, 'i') : new RegExp(String(source), 'i');
const near = (p: Placed, to: Spot, reach: number) =>
    Math.max(Math.abs(p.x - to.x), Math.abs(p.z - to.z)) <= reach && (to.level === undefined || p.level === to.level);

/**
 * Why each phase of a run names what is not in the content, or not there. `spared`: phases whose target the map does not
 * hold (a loc that another becomes, an NPC a script calls), each with what says so.
 */
export function offContent<B>(
    q: PaperQuest<B>,
    states: Played<B>['states'],
    spared: Record<string, string> = {},
): string[] {
    const faults = new Set<string>();
    const lines = new Map<string, RegExp>();
    const asked = new Set<string>();
    const says = (phase: string, what: string, pattern: unknown) =>
        lines.set(`${phase}: no script says ${what} ${String(pattern)}`, re(pattern));
    const stands = (phase: string, kind: Kind, name: unknown, option: unknown, tile?: Spot, at?: Spot) => {
        const key = JSON.stringify([phase, kind, String(name), String(option), tile, at]);
        if (phase in spared || asked.has(key)) return;
        asked.add(key);
        const meant = (p: Named) => re(name).test(p.name) && (!option || p.options.some(o => re(option).test(o)));
        const own = kind === 'npc' ? NPC_REACH : tile ? 0 : LOC_REACH;
        const spot = tile ?? at;
        const reach = own + (tile ? 0 : (at?.tolerance ?? at?.radius ?? 0));
        const there = spot
            ? around(kind, spot, reach).some(p => meant(p) && near(p, spot, reach))
            : [...configs(kind).values()].some(meant);
        if (!there)
            faults.add(
                `${phase}: no ${kind} ${String(name)}${option ? ` with ${String(option)}` : ''} ${spot ? 'there' : 'at all'}`,
            );
    };
    for (const { phase: name, world: w } of states) {
        const phase = q.plan.phases.find(p => p.name === name)!;
        const { params: given } = phase;
        const params = (
            typeof given === 'function'
                ? ((given as NamedParams<unknown>).asked ?? given)(viewAt(q, w as Paper<B>))
                : given
        ) as {
            [k: string]: unknown;
            at?: Spot;
            tile?: Spot;
            choices?: unknown[];
        };
        for (const c of params.choices ?? []) if (typeof c === 'string') says(name, 'the answer', c);
        if (params.expect) says(name, 'the line', params.expect);
        const task = phase.task?.name;
        if (task === 'interact' && params.target !== 'item')
            stands(name, params.target as 'loc' | 'npc', params.name, params.option, params.tile, params.at);
        if (task === 'talk' && params.npc) stands(name, 'npc', params.npc, 'Talk-to', undefined, params.at);
        if (task === 'shop') stands(name, 'npc', params.npc, undefined, undefined, params.at);
        if (task === 'pick') stands(name, 'loc', params.loc, 'Pick', undefined, params.area as Spot);
    }
    return [...faults, ...unsaid(lines).keys()];
}
