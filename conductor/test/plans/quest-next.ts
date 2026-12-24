// A quest plan's view at a stage of its journal: where the bot stands, what it holds and what this run has done. For the
// tests that ask a plan which phase comes next.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configId, objInfo } from '../../lib/packs';
import type { PlanDef, PlanView } from '../../lib/plan';

export type Spot = readonly [x: number, z: number, level?: number];
export interface QuestCase {
    at: Spot;
    stage: number;
    /** Lines the journal shows beside its stage's own. */
    also?: readonly string[];
    /** Obj config names, one a slot; `name:n` for a stack. */
    pack?: readonly string[];
    worn?: readonly string[];
    /** Phases this run has done, once for each time. */
    done?: readonly string[];
    /** The phase that ran last. */
    last?: string;
    /** NPCs beside the bot, by display name. */
    npcs?: readonly string[];
    /** Dialog pages and game messages this run has seen. */
    heard?: readonly string[];
    hp?: number;
}

const items = (names: readonly string[]) =>
    names.map((entry, slot) => {
        const [name, n] = entry.split(':') as [string, string?];
        const info = objInfo(name);
        if (!info) throw new Error(`no obj ${name}`);
        return { slot, id: configId('obj', name)!, name: info.name, count: Number(n ?? 1), optionsWithIndex: [] };
    });

/** Which phase of `plan` comes next; `done` the stage the quest is complete at. */
export function questNext(plan: PlanDef, quest: string, complete: number): (c: QuestCase) => string | undefined {
    const facts = JSON.parse(
        readFileSync(join(import.meta.dir, `../../../wiki/quest-facts/${quest}.json`), 'utf8'),
    ) as { journal: { pages: { stages: number[]; lines: string[] }[] } };
    const journal = (stage: number) => facts.journal.pages.find(p => p.stages.includes(stage))!.lines.join(' ');
    const view = ({
        at,
        stage,
        also = [],
        pack = [],
        worn = [],
        done = [],
        last,
        npcs = [],
        heard = [],
        hp = 61,
    }: QuestCase) => {
        const [x, z, level = 0] = at;
        const text = stage ? [journal(stage), ...also].join(' ') : '';
        const inventory = items(pack);
        const equipment = items(worn);
        const count = (item: string | RegExp) =>
            inventory
                .filter(i => (typeof item === 'string' ? i.name === item : item.test(i.name)))
                .reduce((n, i) => n + i.count, 0);
        const times = (name: string) => done.filter(d => d === name).length;
        return {
            quest: (id: string) => (id !== quest || stage >= complete ? 'done' : stage === 0 ? 'none' : 'started'),
            questDone: (id: string) => id !== quest || stage >= complete,
            questStarted: () => stage > 0,
            journalText: () => (stage ? text : undefined),
            journalSays: (_: string, re: RegExp) => (stage ? re.test(text) : undefined),
            journalAge: () => 0,
            inv: count,
            held: count,
            worn: () => 1,
            bank: () => 5,
            runs: times,
            timesDone: times,
            last: last ? { phase: last, status: 'done' } : null,
            lastFailed: () => false,
            free: 28 - inventory.length,
            level: () => 60,
            x,
            z,
            floor: level,
            hp: { current: hp, max: 61 },
            state: {
                tick: 100,
                inventory,
                equipment,
                player: { worldX: x, worldZ: z, level, hp, maxHp: 61, combat: { inCombat: false, lastDamageTick: -1 } },
                nearbyNpcs: npcs.map(name => ({ name, distance: 1 })),
                nearbyLocs: [],
                groundItems: [],
                gameMessages: [],
                recentDialogs: heard.map(line => ({ text: [line], tick: 50, interfaceId: -1 })),
                dialog: { isOpen: false, options: [] },
                interface: { isOpen: false },
                modalOpen: false,
            },
        } as unknown as PlanView;
    };
    return c => plan.phases.find(p => p.when?.(view(c)) ?? true)?.name;
}
