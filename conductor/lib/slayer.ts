// Slayer tasks as the bot can know them. The client never sees the task varps (slayer.varp: no `transmit`), so the task
// is read from what the game says: the master's assignment dialog, the Enchanted gem's report and the completion
// message (skill_slayer/scripts/slayer_master.rs2, slayer_gem.rs2, slayer_task.rs2). The plan keeps one memory of it
// across its phases, fed every state the plan or a phase reads (lib/plan.ts, PlanView.slayer), as the journals are.
import { isPlayerChat, type BotWorldState } from '../../sdk/types';
import { GAP_TICKS } from './pace';
import { findSkill } from './util';

/** The masters a task can ask: where each stands (wiki/npcs/<master>.md). Chaeldar and Duradel refuse a low combat level. */
export const SLAYER_MASTERS = {
    Turael: { x: 2931, z: 3536 },
    Mazchna: { x: 3511, z: 3509 },
    Vannaka: { x: 3147, z: 9914 },
    Chaeldar: { x: 3212, z: 9551 },
    Duradel: { x: 2869, z: 2982, plane: 1 },
} as const satisfies Record<string, { x: number; z: number; plane?: number }>;
export type SlayerMaster = keyof typeof SLAYER_MASTERS;
export const SLAYER_MASTER_NAMES = Object.keys(SLAYER_MASTERS) as [SlayerMaster, ...SlayerMaster[]];

/** What the bot knows of its task: the name as the game words it, lower-cased in `key`. */
export interface SlayerTask {
    /** The category as the game names it (task_name.enum: "Hill Giants", "Moss Giant"); lower case after the gem. */
    name: string;
    /** `name` lower-cased with single spaces: what a plan compares (`slayerKey('Hill Giants')`). */
    key: string;
    /** Kills the master asked for; 0 when only the gem's report was seen. */
    count: number;
    /** Kills left as last said: the assignment's count, or the gem's "only N more to go". Not counted down by kills. */
    left: number;
    /** The Slayer XP when `left` was said. */
    xp?: number;
    /** Each rise of the Slayer XP since, oldest first (absent: none yet): `killsSince` counts the kills by it. */
    gains?: number[];
    /**
     * The tick of the first kill seen to pay, and the Slayer and Prayer XP then: what the task makes, its bank trips included, is
     * measured from there. Kept when the gem says the task again; moved on by the ticks the bot was out of the game or unseen, and by
     * the XP that came meanwhile. A plan started again measures anew.
     */
    paid?: { tick: number; slayer: number; prayer: number };
    /** The tick of the last kill seen to pay; not of one the bot was out of the game or unseen for. */
    killedAt?: number;
}

/** A kill of the task was made on this tick or the one before. */
export const justKilled = (task: SlayerTask | null | undefined, tick: number): boolean =>
    task?.killedAt !== undefined && (tick === task.killedAt || tick === task.killedAt + 1);

/**
 * The kills made since the task's `left` was said, `kill` the Slayer XP of a whole one. Every rise is a kill at least: one shared with
 * another player on the task pays half and still takes a whole kill off it (slayer_task.rs2 check_progress_task), 8 of 48 Abyssal
 * demons among rivals (2026-12-23). A rise of more is as many kills in one tick.
 */
export const killsSince = (task: SlayerTask, kill: number): number =>
    (task.gains ?? []).reduce((n, gain) => n + Math.max(1, Math.round(gain / kill)), 0);

/** What one line of game text says about the task. */
export type SlayerEvent =
    | { type: 'assigned'; name: string; count: number }
    | { type: 'gem'; name: string; left: number }
    | { type: 'none' }
    | { type: 'completed' }
    /** A master with a task still unfinished refuses a new one (slayer_master.rs2: "You're still hunting something"). */
    | { type: 'still-hunting' }
    /** Chaeldar or Duradel below their combat level (slayer_master.rs2 slayer_master_too_weak). */
    | { type: 'too-weak' };

export const slayerKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

// The wording is the content script's, one pattern per line it says. A name never holds a period or semicolon.
const FIRST_ASSIGNMENT = /hunting (.+?), you'll need to kill (\d+) of them/i;
const NEW_ASSIGNMENT = /Your new task is to kill (\d+) ([^.;]+?)\./i;
const GEM_REPORT = /assigned to kill ([^;]+?); only (\d+) more to go/i;
const GEM_NONE = /You need something new to hunt/i;
const COMPLETED = /You've completed your task, return to a Slayer Master/i;
const STILL_HUNTING = /You're still hunting something[;,]? (?:although|come back)/i;
const TOO_WEAK = /you're not strong enough to be taught by me/i;

/** The event a line or page of game text says, or null. The text is a dialog page's lines joined by single spaces. */
export function parseSlayerText(text: string): SlayerEvent | null {
    let m = NEW_ASSIGNMENT.exec(text);
    if (m) return { type: 'assigned', name: m[2]!.trim(), count: Number(m[1]) };
    m = FIRST_ASSIGNMENT.exec(text);
    if (m) return { type: 'assigned', name: m[1]!.trim(), count: Number(m[2]) };
    m = GEM_REPORT.exec(text);
    if (m) return { type: 'gem', name: m[1]!.trim(), left: Number(m[2]) };
    if (GEM_NONE.test(text)) return { type: 'none' };
    if (COMPLETED.test(text)) return { type: 'completed' };
    if (TOO_WEAK.test(text)) return { type: 'too-weak' };
    if (STILL_HUNTING.test(text)) return { type: 'still-hunting' };
    return null;
}

/** One thing the game said, with the tick it was seen. */
export interface SlayerSaid {
    tick: number;
    event: SlayerEvent;
    /** Where it was read: a recorded dialog page, the open dialog or a game message. */
    from: 'history' | 'dialog' | 'message';
    text: string;
}

/** Every Slayer line in `s`'s dialog history, open dialog and game messages, oldest first. */
export function slayerSaid(s: BotWorldState): SlayerSaid[] {
    const out: SlayerSaid[] = [];
    for (const d of s.recentDialogs) {
        const text = d.text.join(' ');
        const event = parseSlayerText(text);
        if (event) out.push({ tick: d.tick, event, from: 'history', text });
    }
    if (s.dialog.isOpen && s.dialog.text !== undefined) {
        const event = parseSlayerText(s.dialog.text);
        if (event) out.push({ tick: s.tick, event, from: 'dialog', text: s.dialog.text });
    }
    for (const m of s.gameMessages) {
        if (isPlayerChat(m.type)) continue;
        const event = parseSlayerText(m.text);
        if (event) out.push({ tick: m.tick, event, from: 'message', text: m.text });
    }
    return out.sort((a, b) => a.tick - b.tick);
}

/** A change the memory made to what it knows. */
export interface SlayerChange {
    event: SlayerEvent['type'];
    /** What the memory holds now: undefined unknown, null no task, else the task. */
    task: SlayerTask | null | undefined;
    tick: number;
}

export interface SlayerMemory {
    /** Notes the Slayer lines `s` shows that were not seen before, and returns `s`. */
    observe(s: BotWorldState): BotWorldState;
    /** The task as last said: undefined before anything was said, null with no task (completed or none), else the task. */
    task(): SlayerTask | null | undefined;
}

/**
 * An empty Slayer memory. Only what is said from the first state it observes on counts: the history a client
 * carries over from before the run is of an older task, so a run that starts mid-task knows nothing until the gem
 * (or a master) says it. `onChange` hears of each line that changed what is known.
 */
export function slayerMemory(onChange: (c: SlayerChange) => void = () => {}): SlayerMemory {
    let task: SlayerTask | null | undefined;
    let startTick: number | null = null;
    let seen: BotWorldState | null = null;
    /** The most Slayer XP seen since the task was said: a state without skills in between (a login) is no kill. */
    let most: number | undefined;
    /** The Slayer and Prayer XP last seen, and whether ticks went by unseen since: what came in them counts for no rate, as they do not. */
    let last: { slayer: number; prayer: number } | undefined;
    let unseen = false;
    /** The XP read now came in ticks not seen. */
    let missed = false;
    /**
     * Lines already applied. A recorded page or message is told by its tick and text and never applied twice; the open
     * dialog has no tick of its own, so it counts again once it has left view.
     */
    const applied = new Set<string>();
    const apply = (said: SlayerSaid, xp: number | undefined) => {
        const e = said.event;
        switch (e.type) {
            case 'assigned':
                task = { name: e.name, key: slayerKey(e.name), count: e.count, left: e.count, xp };
                break;
            case 'gem':
                task = {
                    name: e.name,
                    key: slayerKey(e.name),
                    count: task && task.key === slayerKey(e.name) ? task.count : 0,
                    left: e.left,
                    xp,
                    ...(task?.paid && task.key === slayerKey(e.name) && { paid: task.paid }),
                };
                break;
            case 'none':
            case 'completed':
                task = null;
                break;
            default:
                return;
        }
        onChange({ event: e.type, task, tick: said.tick });
    };
    return {
        observe(s) {
            if (s === seen) return s;
            const passed = seen ? s.tick - seen.tick : 0;
            seen = s;
            startTick ??= s.tick;
            // Another game client: it counts its ticks from 0, and holds no line older than itself.
            if (passed < 0) {
                startTick = 0;
                applied.clear();
                // a tick of the old count: the new one may reach it again
                if (task?.killedAt !== undefined) {
                    const { killedAt: _, ...rest } = task;
                    task = rest;
                }
            }
            if (passed < 0 || passed > GAP_TICKS) {
                unseen = true;
                if (task?.paid) task = { ...task, paid: { ...task.paid, tick: task.paid.tick + passed } };
            }
            const xp = findSkill(s, 'Slayer')?.experience;
            if (xp !== undefined) {
                const now = { slayer: xp, prayer: findSkill(s, 'Prayer')?.experience ?? 0 };
                if (unseen && last && task?.paid) {
                    const { tick, slayer, prayer } = task.paid;
                    const paid = {
                        tick,
                        slayer: slayer + now.slayer - last.slayer,
                        prayer: prayer + now.prayer - last.prayer,
                    };
                    task = { ...task, paid };
                }
                missed = unseen;
                unseen = false;
                last = now;
            }
            if (task && xp !== undefined) {
                if (most !== undefined && xp > most) {
                    const paid = task.paid ?? {
                        tick: s.tick,
                        slayer: xp,
                        prayer: findSkill(s, 'Prayer')?.experience ?? 0,
                    };
                    const { killedAt: _, ...before } = task;
                    task = {
                        ...before,
                        gains: [...(task.gains ?? []), xp - most],
                        paid,
                        ...(!missed && { killedAt: s.tick }),
                    };
                }
                most = Math.max(most ?? xp, xp);
            }
            const open = new Set<string>();
            for (const said of slayerSaid(s)) {
                const key = `${said.from === 'dialog' ? 'dialog' : said.tick}|${said.text}`;
                if (said.from === 'dialog') open.add(key);
                if (applied.has(key) || said.tick < startTick) continue;
                applied.add(key);
                apply(said, xp);
                most = xp;
            }
            for (const k of applied) if (k.startsWith('dialog|') && !open.has(k)) applied.delete(k);
            return s;
        },
        task: () => task,
    };
}
