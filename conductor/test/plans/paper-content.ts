// What a sweep's world may not take from the plan: whether the NPC, the loc, its option, the answers and the lines a phase
// names are in server/content at all, and where the phase looks for them.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Glob } from 'bun';
import { SCRIPTS } from '../../../wiki/world/paths';
import { configName } from '../../lib/packs';
import type { NamedParams } from '../../lib/plan';
import { around, configs, type Kind, type Paper, type PaperQuest, type Played, viewAt } from './paper-quest';

type Spot = { x: number; z: number; level?: number; tolerance?: number; radius?: number };
type Named = Record<string, string[]>;
// one without a name of its own is shown under its config's
const shown = (config: string, c: Named) => c.name?.at(-1) ?? config.replaceAll('_', ' ');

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
        const [called, offers] = [re(name), option ? re(option) : null];
        const meant = (config: string, c: Named | undefined) =>
            !!c &&
            called.test(shown(config, c)) &&
            (!offers || [1, 2, 3, 4, 5].some(n => offers.test(c[`op${n}`]?.at(-1) ?? '\0')));
        const own = kind === 'npc' ? NPC_REACH : tile ? 0 : LOC_REACH;
        const spot = tile ?? at;
        const reach = own + (tile ? 0 : (at?.tolerance ?? at?.radius ?? 0));
        const there = spot
            ? around(kind, spot, reach).some(({ id }) => {
                  const config = configName(kind, id) ?? '';
                  return meant(config, configs(kind).get(config));
              })
            : [...configs(kind)].some(([config, c]) => meant(config, c));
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
