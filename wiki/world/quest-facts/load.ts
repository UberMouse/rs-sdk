// Reads the game data the quest reader needs, and derives every quest's facts from it.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Glob } from 'bun';
import { LOADOUT_PROCS } from '../gates';
import { SCRIPTS } from '../paths';
import { toolCheckers } from '../sources/conditions';
import { first, parseConfigs, readConfigs } from '../sources/configs';
import { readConstants } from '../sources/constants';
import { parseCallables, readScripts } from '../sources/triggers';
import type { Quest } from '../types';
import { push } from '../util';
import { readJournal } from './journal';
import { Scripts } from './scripts';
import { itemsOf, npcOf, QuestReader, type Content } from './steps';
import type { Act, FlagStep, QuestFacts } from './types';

export function readContent(quests: readonly Quest[], placed: ReadonlySet<string>): Content {
    const files = readScripts();
    const configs = { npc: readConfigs('npc'), loc: readConfigs('loc'), obj: readConfigs('obj') };
    const objCategory = new Map(
        [...configs.obj].flatMap(([name, c]): [string, string][] => {
            const category = first(c, 'category');
            return category ? [[name, category]] : [];
        }),
    );
    const { tools } = toolCheckers(
        files.flatMap(([f, text]) => parseCallables(f, text)),
        objCategory,
    );
    const runtime = new Set(
        [
            ...readFileSync(join(SCRIPTS, 'engine.rs2'), 'utf8').matchAll(/^\[command,([a-z0-9_]+)\](?:\(\))?(?=\()/gm),
        ].map(m => m[1]!),
    );
    const vars = new Set(readConfigs('varbit').keys());
    const ownVars = new Map<string, string[]>();
    for (const f of new Glob('quests/**/*.{varp,varbit}').scanSync(SCRIPTS)) {
        const names = [...parseConfigs(readFileSync(join(SCRIPTS, f), 'utf8')).keys()];
        for (const name of names) push(ownVars, f.split('/').slice(0, 2).join('/'), name);
    }
    const questObjs = new Set(
        [...new Glob('quests/**/*.obj').scanSync(SCRIPTS)].flatMap(f => [
            ...parseConfigs(readFileSync(join(SCRIPTS, f), 'utf8')).keys(),
        ]),
    );
    for (const f of new Glob('**/*.varp').scanSync(SCRIPTS)) {
        if (f.startsWith('_test/')) continue;
        for (const [name, c] of parseConfigs(readFileSync(join(SCRIPTS, f), 'utf8')))
            if (first(c, 'scope') === 'perm') vars.add(name);
    }
    return {
        scripts: new Scripts(files),
        names: { runtime, constants: readConstants() },
        quests,
        loadoutProcs: LOADOUT_PROCS,
        tools,
        config: (kind, name) => configs[kind].get(name),
        placed,
        vars,
        ownVars,
        questObjs,
    };
}

/** The items some acts and the ways to their npcs name. */
const wanted = (acts: readonly FlagStep[]) =>
    acts.flatMap(s => [...itemsOf(s), ...(s.npc?.raisedBy ?? []).flatMap(itemsOf)]);

export function questFactsOf(c: Content, quest: Quest): QuestFacts {
    const reader = new QuestReader(c, quest);
    const { steps } = reader.steps();
    const values = Object.values(reader.stages).sort((a, b) => a - b);
    const j = readJournal(c, quest.id, reader.track, values);
    // The ways to the steps' items ask about flags too (a chat bit a parrot's source needs).
    const scouted = reader.scout(wanted(Object.values(steps)));
    const asked = JSON.stringify([
        Object.values(steps).map(s => s.needs.other),
        j.journal?.pages.map(p => p.sometimes),
        Object.values(scouted)
            .flat()
            .map(s => s.needs.other),
    ]);
    const flags = reader.flagSteps(asked);
    const acts = [...Object.values(steps), ...Object.values(flags)];
    const items = reader.sources(wanted(Object.values(steps)), wanted(Object.values(flags)));
    return {
        id: quest.id,
        varp: reader.track.varp,
        ...(reader.track.bits ? { bits: reader.track.bits } : {}),
        complete: quest.complete,
        stages: reader.stages,
        steps,
        flags,
        items,
        journal: j.journal,
        notRead: [...reader.unread(), ...j.notRead],
        names: displayNames(c, [
            ...acts,
            ...Object.values(items)
                .flat()
                .map(s => ({ ...s, does: { takes: s.takes } })),
        ]),
    };
}

function displayNames(
    c: Content,
    steps: readonly {
        act: Act;
        needs: QuestFacts['steps'][string]['needs'];
        does: QuestFacts['steps'][string]['does'];
        npc?: QuestFacts['steps'][string]['npc'];
    }[],
): Record<string, string> {
    const out = new Map<string, string>();
    const add = (kind: 'npc' | 'loc' | 'obj', name: string | null | undefined) => {
        const shown = name && first(c.config(kind, name), 'name');
        if (shown) out.set(name, shown);
    };
    const act = (a: Act) => {
        add('npc', npcOf(a));
        const on = a.k === 'use' || a.k === 'cast' ? a.on : a;
        if ('loc' in on) add('loc', on.loc);
        if ('obj' in on) add('obj', on.obj);
        if ('ground' in on) add('obj', on.ground);
        if (a.k === 'use') a.items?.forEach(i => add('obj', i));
    };
    for (const s of steps) {
        act(s.act);
        for (const r of s.npc?.raisedBy ?? []) act(r.act);
        for (const bag of [s.needs.held, s.does.gives, s.does.takes])
            for (const o of Object.keys(bag ?? {})) add('obj', o);
        for (const o of [...(s.needs.worn ?? []), ...(s.needs.lacks?.held ?? []), ...(s.needs.lacks?.worn ?? [])])
            add('obj', o);
        for (const d of s.does.drops ?? []) add('obj', d.obj);
        for (const d of s.does.spawns ?? []) add('npc', d.npc);
    }
    return Object.fromEntries([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
}
