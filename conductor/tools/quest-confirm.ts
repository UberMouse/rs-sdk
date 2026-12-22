// Counts the recorded runs that confirm each step of the generated quest facts, and prints those that contradict them:
//   bun conductor/tools/quest-confirm.ts --events <file> [--runs <folder of recordings>...] [--quest <id>...] [--write]
// Reads recordings only (core/drivers/recording.ts); needs no server and no bot. The phases of one plan are one run.
// `--events` keeps what was read out of the recordings (gigabytes) in a file; without `--runs` that file is read as it is.
// `--write` saves the counts to wiki/world/quest-facts/confirmed.json; `bun run world` puts them in the facts. A count
// is for the step as it was read (its digest), so a step that changes starts again at 0.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import { Glob } from 'bun';
import type { BotAction, BotWorldState } from '../../sdk/types';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import type { Header, Rec } from '../core/drivers/recording';
import { journalOf } from '../lib/journal-memory';
import { judgeRun, type Pack, type RecordedRun, type RunEvent } from '../lib/quest-evidence';
import { colourProgress, QUESTS, questIdByJournalTitle } from '../lib/quests';

const ROOT = join(import.meta.dir, '../..');
const FACTS = join(ROOT, 'wiki/quest-facts');
const CONFIRMED = join(ROOT, 'wiki/world/quest-facts/confirmed.json');
/** Tasks that only gather, make or bank: no quest stage moves in them, and they are most of the bytes. */
const GRINDS =
    /-(?:essence-mine|mining|miningold|woodcutting|cooking|fletching|spinning|runecraft|runecraft-loop|firemaking|agility|bank|crafting|smithing|spell-items|slayer-master|wait|pick)\.ticks/;

const QUEST_BY_NAME = new Map(Object.entries(QUESTS).map(([id, q]) => [q.name.toLowerCase(), id]));

const packOf = (items: readonly { name: string; count: number }[]): Pack => {
    const out: Pack = {};
    for (const i of items) out[i.name] = (out[i.name] ?? 0) + i.count;
    return out;
};

/** What a command does to something, or null when it is no act a quest step can be. */
export function actEvent(a: BotAction, s: Partial<BotWorldState>): RunEvent | null {
    const npc = (i: number) => s.nearbyNpcs?.find(n => n.index === i)?.name ?? null;
    const loc = (id: number) => s.nearbyLocs?.find(l => l.id === id)?.name ?? null;
    const held = (slot: number) => s.inventory?.find(i => i.slot === slot)?.name;
    const ground = (id: number) => s.groundItems?.find(g => g.id === id)?.name ?? null;
    switch (a.type) {
        case 'talkToNpc':
            return { e: 'act', k: 'npc', on: npc(a.npcIndex), op: 1 };
        case 'interactNpc':
            return { e: 'act', k: 'npc', on: npc(a.npcIndex), op: a.optionIndex };
        case 'interactLoc':
            return { e: 'act', k: 'loc', on: loc(a.locId), op: a.optionIndex };
        case 'useInventoryItem':
            return { e: 'act', k: 'item', on: held(a.slot) ?? null, op: a.optionIndex };
        case 'dropItem':
            return { e: 'act', k: 'item', on: held(a.slot) ?? null, op: 5 };
        case 'pickupItem':
            return { e: 'act', k: 'ground', on: ground(a.itemId), op: 3 };
        case 'interactGroundItem':
            return { e: 'act', k: 'ground', on: ground(a.itemId), op: a.optionIndex };
        case 'useItemOnItem':
            return { e: 'act', k: 'use', on: held(a.targetSlot) ?? null, item: held(a.sourceSlot) };
        case 'useItemOnLoc':
            return { e: 'act', k: 'use', on: loc(a.locId), item: held(a.itemSlot) };
        case 'useItemOnNpc':
            return { e: 'act', k: 'use', on: npc(a.npcIndex), item: held(a.itemSlot) };
        case 'spellOnNpc':
            return { e: 'act', k: 'cast', on: npc(a.npcIndex) };
        case 'spellOnItem':
            return { e: 'act', k: 'cast', on: held(a.slot) ?? null };
        case 'spellOnLoc':
            return { e: 'act', k: 'cast', on: loc(a.locId) };
        case 'spellOnGroundItem':
            return { e: 'act', k: 'cast', on: ground(a.itemId) };
        default:
            return null;
    }
}

/** Turns a run's states and commands into events; only what changed becomes one. */
export class EventReader {
    readonly events: RunEvent[] = [];
    private readonly s: Partial<BotWorldState> = {};
    private readonly last = new Map<string, string>();

    private note(key: string, value: string, event: RunEvent): void {
        if (this.last.get(key) === value) return;
        this.last.set(key, value);
        this.events.push(event);
    }

    state(d: Partial<BotWorldState>, gone: readonly string[] = []): void {
        for (const k of gone) delete (this.s as Record<string, unknown>)[k];
        Object.assign(this.s, d);
        // Out of the game the pack and the quest tab are blank.
        if (!this.s.inGame) return;
        if (d.inventory) {
            const inv = packOf(d.inventory);
            this.note('inv', JSON.stringify(inv), { e: 'inv', inv });
        }
        if (d.equipment) {
            const worn = d.equipment.map(i => i.name);
            this.note('worn', worn.join(), { e: 'worn', worn });
        }
        const foe = d.player?.combat?.targetIndex ?? -1;
        const on = foe >= 0 && this.s.nearbyNpcs?.find(n => n.index === foe)?.name;
        if (on) this.note('foe', String(foe), { e: 'fights', on });
        for (const q of d.questTab ?? []) {
            const quest = QUEST_BY_NAME.get(q.name.toLowerCase());
            const is = colourProgress(q.colour);
            if (!quest || !is) continue;
            const first = this.last.has(`colour ${quest}`) ? {} : { first: true as const };
            this.note(`colour ${quest}`, is, { e: 'colour', quest, is, ...first });
        }
        if (d.interface?.isOpen) {
            const j = journalOf(this.s as BotWorldState);
            const quest = j && questIdByJournalTitle(j.title);
            if (j?.lines.length && quest) this.events.push({ e: 'journal', quest, text: j.lines.join(' ') });
        }
    }

    command(a: BotAction): void {
        if (a.type === 'clickDialogOption') {
            const text = this.s.dialog?.options.find(o => o.index === a.optionIndex)?.text;
            if (text && !/^click here to continue$/i.test(text)) this.events.push({ e: 'say', text });
            return;
        }
        const event = actEvent(a, this.s);
        if (event) this.events.push(event);
    }
}

/** A recording's records; a file cut short (a killed run, one still written) gives those before the cut. */
function* records(file: string): Generator<Rec | Header> {
    let text: string;
    try {
        text = gunzipSync(readFileSync(file), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
    } catch {
        return;
    }
    for (let at = 0; at < text.length;) {
        const end = text.indexOf('\n', at);
        const line = text.slice(at, end < 0 ? undefined : end);
        at = end < 0 ? text.length : end + 1;
        if (!line) continue;
        try {
            yield JSON.parse(line) as Rec | Header;
        } catch {
            return;
        }
    }
}

/** Reads the runs in the folders, a plan's phases as one, into `out`, a line each. */
function extract(dirs: readonly string[], out: string): void {
    writeFileSync(out, '');
    const plans = new Map<string, { at: number; file: string }[]>();
    const seen = new Set<string>();
    for (const dir of dirs)
        for (const f of new Glob('**/*.ticks.ndjson.gz').scanSync({ cwd: dir, dot: true })) {
            if (GRINDS.test(f)) continue;
            const file = join(dir, f);
            const h = records(file).next().value as Header | undefined;
            if (h?.k !== 'h' || seen.has(`${h.run.bot} ${h.run.runId}`)) continue;
            seen.add(`${h.run.bot} ${h.run.runId}`);
            const id = `${h.run.bot} ${h.run.partOf ?? h.run.runId}`;
            plans.set(id, [...(plans.get(id) ?? []), { at: h.at, file }]);
        }
    for (const [id, files] of plans) {
        const x = new EventReader();
        for (const { file } of files.sort((a, b) => a.at - b.at))
            for (const r of records(file)) {
                if (r.k === 'p') x.state(r.d as Partial<BotWorldState>, r.x);
                else if (r.k === 'c' && r.cmd.type === 'send') x.command(r.cmd.action);
            }
        // A run that saw no quest move says nothing about how one moves.
        if (x.events.some(e => e.e === 'journal' || (e.e === 'colour' && !e.first)))
            appendFileSync(out, `${JSON.stringify({ id, events: x.events })}\n`);
    }
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const after = (flag: string): string[] => {
        const i = args.indexOf(flag);
        if (i < 0) return [];
        const end = args.findIndex((a, k) => k > i && a.startsWith('--'));
        return args.slice(i + 1, end < 0 ? undefined : end);
    };
    const [events] = after('--events');
    if (!events) throw new Error('--events <file> is required');
    if (args.includes('--runs')) extract(after('--runs'), events);
    const runs = readFileSync(events, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l) as RecordedRun);
    const only = after('--quest');
    // With --quest the other quests keep the counts they have.
    const counts: Record<string, Record<string, { digest: string; runs: number }>> = only.length
        ? JSON.parse(readFileSync(CONFIRMED, 'utf8'))
        : {};
    for (const id of only) delete counts[id];
    let contradicted = 0;
    for (const f of [...new Glob('*.json').scanSync(FACTS)].sort()) {
        const id = f.replace(/\.json$/, '');
        if (id === 'index' || (only.length && !only.includes(id))) continue;
        const facts = JSON.parse(readFileSync(join(FACTS, f), 'utf8')) as QuestFacts;
        const of = new Map<string, number>();
        let judged = 0;
        for (const run of runs) {
            if (!run.events.some(e => 'quest' in e && e.quest === id && !('first' in e))) continue;
            const v = judgeRun(facts, run);
            if (!v) continue;
            judged++;
            for (const s of v.confirmed) of.set(s, (of.get(s) ?? 0) + 1);
            const c = v.contradiction;
            if (!c) continue;
            contradicted++;
            console.log(`${id}: ${run.id}\n   saw ${c.saw}\n   at ${c.at.join(', ') || 'no stage'}`);
            console.log(`   after ${c.after.join(' | ')}`);
            console.log(`   ${c.overlook ? `explained overlooking ${c.overlook}` : 'not explained'}`);
        }
        const steps = Object.entries(facts.steps);
        if (judged) console.log(`${id}: ${judged} runs, ${of.size} of ${steps.length} steps confirmed`);
        const mine = steps.filter(([s]) => of.has(s));
        if (mine.length)
            counts[id] = Object.fromEntries(mine.map(([s, { digest }]) => [s, { digest, runs: of.get(s)! }]));
    }
    console.log(`${runs.length} runs read, ${contradicted} contradictions`);
    if (args.includes('--write')) {
        const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
        writeFileSync(CONFIRMED, `${JSON.stringify(sorted, null, 1)}\n`);
    }
}
