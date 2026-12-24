// What a sweep's world may not take from the plan: whether the NPC, the loc, its option, the answers and the lines a phase
// names are in server/content at all, and where the phase looks for them.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Glob } from 'bun';
import { SCRIPTS } from '../../../wiki/world/paths';
import { readConfigs } from '../../../wiki/world/sources/configs';
import { readAllMapSquares } from '../../../wiki/world/sources/maps';
import { readPack } from '../../../wiki/world/sources/packs';
import { type Paper, type PaperQuest, type Played, viewAt } from './paper-quest';

interface Placed {
    name: string;
    options: string[];
    x: number;
    z: number;
    level: number;
}
type Spot = { x: number; z: number; level?: number; tolerance?: number; radius?: number };

const placed = (kind: 'loc' | 'npc'): Placed[] => {
    const configs = readConfigs(kind);
    const pack = readPack(kind);
    const map = readAllMapSquares();
    return (kind === 'loc' ? map.locs : map.npcs).flatMap(({ id, tile }) => {
        const c = configs.get(pack.name.get(id) ?? '');
        // one without a name of its own is shown under its config's
        const name = c?.name?.at(-1) ?? pack.name.get(id)?.replaceAll('_', ' ');
        return c && name
            ? [
                  {
                      name,
                      options: [1, 2, 3, 4, 5].flatMap(n => c[`op${n}`]?.at(-1) ?? []),
                      ...tile,
                      level: tile.level ?? 0,
                  },
              ]
            : [];
    });
};
let content: { loc: Placed[]; npc: Placed[]; text: string } | undefined;
const read = () =>
    (content ??= {
        loc: placed('loc'),
        npc: placed('npc'),
        text: [...new Glob('**/*.{rs2,obj,loc,npc,struct,dbrow,constant}').scanSync(SCRIPTS)]
            .map(f => readFileSync(join(SCRIPTS, f), 'utf8'))
            .join('\n')
            .replaceAll(/\\n/g, ' '),
    });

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
    const world = read();
    const faults = new Set<string>();
    const says = (phase: string, what: string, pattern: unknown) => {
        if (!re(pattern).test(world.text)) faults.add(`${phase}: no script says ${what} ${String(pattern)}`);
    };
    const stands = (phase: string, kind: 'loc' | 'npc', name: unknown, option: unknown, tile?: Spot, at?: Spot) => {
        if (phase in spared) return;
        const named = world[kind].filter(
            p => re(name).test(p.name) && (!option || p.options.some(o => re(option).test(o))),
        );
        const reach = (kind === 'npc' ? NPC_REACH : LOC_REACH) + (at?.tolerance ?? at?.radius ?? 0);
        const there = tile
            ? named.some(p => near(p, tile, kind === 'npc' ? NPC_REACH : 0))
            : !at || named.some(p => near(p, at, reach));
        if (!named.length || !there)
            faults.add(
                `${phase}: no ${kind} ${String(name)}${option ? ` with ${String(option)}` : ''} ${named.length ? 'there' : 'at all'}`,
            );
    };
    for (const { phase: name, world: w } of states) {
        const phase = q.plan.phases.find(p => p.name === name)!;
        const params = (typeof phase.params === 'function' ? phase.params(viewAt(q, w as Paper<B>)) : phase.params) as {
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
    return [...faults];
}
