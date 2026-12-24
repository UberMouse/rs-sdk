// A quest plan's view at a stage of its journal: where the bot stands, what it holds and what this run has done. For the
// tests that ask a plan which phase comes next.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configId, objInfo } from '../../lib/packs';
import { type Intent, isIntent } from '../../lib/intents';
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
    /** The phase that ran last, and whether it failed. */
    last?: string;
    lastFailed?: boolean;
    /** NPCs beside the bot, by display name. */
    npcs?: readonly string[];
    /** Dialog pages and game messages this run has seen. */
    heard?: readonly string[];
    hp?: number;
    /** Every run of a phase, failed ones too; `done` when absent. */
    tried?: readonly string[];
    tick?: number;
    /** Skill levels other than 60. */
    levels?: Record<string, number>;
    /** Something hits the bot. */
    attacked?: boolean;
    /** A death took weapon and armour; `spare`: how many of each the bank has. */
    stripped?: boolean;
    spare?: number;
    /** The stage and the lines the plan last read in the journal; null unread. Absent: as it is now. */
    read?: { stage: number; also: readonly string[]; age: number } | null;
}

const items = (names: readonly string[]) =>
    names.map((entry, slot) => {
        const [name, n] = entry.split(':') as [string, string?];
        const info = objInfo(name);
        if (!info) throw new Error(`no obj ${name}`);
        return { slot, id: configId('obj', name)!, name: info.name, count: Number(n ?? 1), optionsWithIndex: [] };
    });

/** The view of a plan at a case; `complete` the stage the quest is done at. */
export function questView(quest: string, complete: number): (c: QuestCase) => PlanView {
    const facts = JSON.parse(
        readFileSync(join(import.meta.dir, `../../../wiki/quest-facts/${quest}.json`), 'utf8'),
    ) as { journal: { pages: { stages: number[]; lines: string[] }[] } };
    const journal = (stage: number) => facts.journal.pages.find(p => p.stages.includes(stage))!.lines.join(' ');
    return ({
        at,
        stage,
        also = [],
        pack = [],
        worn = [],
        done = [],
        last,
        lastFailed = false,
        npcs = [],
        heard = [],
        hp = 61,
        tried = done,
        tick = 100,
        levels = {},
        attacked = false,
        stripped = false,
        spare = 1,
        read = { stage, also, age: 0 },
    }: QuestCase) => {
        const [x, z, level = 0] = at;
        const text = read?.stage ? [journal(read.stage), ...read.also].join(' ') : '';
        const seen = read !== null && stage > 0;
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
            journalText: () => (seen ? text : undefined),
            journalSays: (_: string, re: RegExp) => (seen ? re.test(text) : undefined),
            journalAge: () => read?.age,
            inv: count,
            // gear is asked for by intent
            held: (item: string | RegExp | Intent) => (isIntent(item) ? (stripped ? 0 : 1) : count(item)),
            worn: () => 1,
            bank: (item: unknown) => (stripped && isIntent(item) ? spare : 5),
            runs: (name: string) => tried.filter(d => d === name).length,
            timesDone: times,
            last: last ? { phase: last, status: lastFailed ? 'failed' : 'done' } : null,
            lastFailed: (name: string) => lastFailed && last === name,
            free: 28 - inventory.length,
            level: (skill: string) => levels[skill] ?? 60,
            x,
            z,
            floor: level,
            hp: { current: hp, max: 61 },
            state: {
                tick,
                inventory,
                equipment,
                player: {
                    worldX: x,
                    worldZ: z,
                    level,
                    hp,
                    maxHp: 61,
                    combat: { inCombat: attacked, lastDamageTick: attacked ? tick : -1 },
                },
                nearbyNpcs: npcs.map(name => ({ name, distance: 1 })),
                nearbyLocs: [],
                groundItems: [],
                gameMessages: [],
                recentDialogs: heard.map(line => ({ text: [line], tick: tick - 50, interfaceId: -1 })),
                dialog: { isOpen: false, options: [] },
                interface: { isOpen: false },
                modalOpen: false,
            },
        } as unknown as PlanView;
    };
}

/** Which phase of `plan` comes next. */
export function questNext(plan: PlanDef, quest: string, complete: number): (c: QuestCase) => string | undefined {
    const view = questView(quest, complete);
    return c => plan.phases.find(p => p.when?.(view(c)) ?? true)?.name;
}
