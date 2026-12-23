// How long a bot has gained nothing, in game ticks: what the engine's watchdog (a changed tile, Hitpoints number or pack is
// progress to it) and the plan's rails (they look between two runs) cannot see, a loop inside one run that goes on for ever.
//
// A gain is XP, a quest that moved (a colour in the tab or a journal text not seen before), or more of an item than was ever owned since the
// last XP: pack, worn and bank together, so that taking out, putting back, dropping and picking up again are none, nor
// is what food and potions turn into. Hitpoints, Prayer points, tiles and used-up items never count. But a bot that stands and
// rests is getting somewhere: the ticks up to each Hitpoint that comes back so are left out of the limit, as many points between
// two gains as it has. A fight that moves it about, or hits it, gives none.
//
// One watch lasts a whole process (run-task.ts); a new one starts at 0, as a new login is a new try. What must not start anew,
// that a leg has had its login, is in the route's ledger (LegFailure.relogged).
import type { BotWorldState } from '../../sdk/types';
import { bankMemory } from './bank-memory';
import { journalMemory } from './journal-memory';
import { totalXp } from './util';

/**
 * A run ends after this long without a gain. The longest such stretch in 718,000 ticks of three playthroughs and
 * one on the public server was 956 (a walk to a shop, 2026-12-24); the plan's own longest wait for a target is 1,500 (rails.ts).
 */
export const NO_GAIN_TICKS = 3000;
/** The plan has chosen again and this long more has brought nothing: it ends. */
export const NO_GAIN_AGAIN_TICKS = 1500;
/** This many runs ended for it in one plan end the plan, whatever was gained between: a trap may open for one kill each time. */
export const NO_GAIN_ENDS = 3;
/** The most ticks between two gains that tasks which wait on purpose (TaskDef.waits) are not counted for. */
export const MAX_EXCUSED_TICKS = 3000;
/** What one Hitpoint that comes back by itself takes (server/content: `health_regen`). */
export const REST_POINT_TICKS = 100;
/** More than this between two states is an outage or another client's count (the server lets a lost player go after 500): not all of it was played. */
export const MAX_STEP_TICKS = 500;
/** A leg that makes under a tenth of its own XP a tick so far, over this long, is said to, and no more: it still gains. */
export const SLOW_TICKS = 10_000;
/** How often a stretch without a gain is said. */
export const SAY_EVERY_TICKS = 1000;
/** The code of a task run, a plan and a route's leg that ended for want of a gain. */
export const NO_GAIN_CODE = 'no-gain';

/** What a watch says: the ticks without a gain, where, and what is done about it; `ticks` 0 once there is a gain again. */
export interface QuietLine {
    ticks: number;
    at: string;
    step?: string;
    /** Another matter: the leg gains next to nothing beside what it made before, and how little; empty once it does not. */
    slow?: string;
}

/** What eating and drinking leave behind. */
const LEFTOVERS: ReadonlySet<string> = new Set([
    'vial',
    'jug',
    'bowl',
    'pie dish',
    'bucket',
    'beer glass',
    'empty cup',
    'burnt pie',
]);
/** `Prayer potion(3)`, `Ring of duelling(8)`: counted by the dose, which only goes down in use. */
const DOSES = /^(.*)\((\d+)\)$/;
/** `Slice of cake`, `2/3 cake`, `1/2 meat pizza`, `Half a meat pie`. */
const PIECE = /^(slice of |half an? |\d\/\d ?)/i;

export type Gain = 'xp' | 'quest' | 'journal' | 'item';

export class GainWatch {
    /** Game ticks since the last gain, over the states seen; a client that counts from 0 again goes on from where it was. */
    quiet = 0;
    /** The last gain, for whoever measures. */
    last: { gain: Gain; what: string } | null = null;
    /** Where the bot is at it, for what is said. */
    at = '';
    /** A task that waits on purpose is running. */
    waiting = false;
    /** It has been too long once since the last gain. */
    private struck = false;
    /** `quiet` where the present count began. */
    private from = 0;
    private excused = 0;
    /** Where the bot stands, its Hitpoints and `quiet` when either last changed. */
    private stood: { tile: string; hp: number; quiet: number } | null = null;
    /** The Hitpoints rested back since the last gain. */
    private rested = 0;
    private said = false;
    /** The XP at each 1,000 ticks of the leg, the first at its start. */
    private marks1k: number[] = [];
    private played = 0;
    private slow = false;
    private seen: BotWorldState | null = null;
    private tick: number | null = null;
    private xp: number | null = null;
    private readonly colours = new Map<string, Set<number>>();
    private readonly bank = bankMemory();
    private banked: ReadonlyMap<string, number> | null = null;
    private readonly marks = new Map<string, number>();
    private journal: string | null = null;
    /** Every text a quest's journal has shown: some follow what is in the pack, to and fro. */
    private readonly texts = new Map<string, Set<string>>();
    private readonly journals = journalMemory(({ quest, text, changed }) => {
        const had = this.texts.get(quest);
        if (changed && !had?.has(text)) this.journal = quest;
        this.texts.set(quest, (had ?? new Set()).add(text));
    });

    constructor(private readonly say: (line: QuietLine) => void = () => {}) {}

    /** Whether it has been too long: `limit` (PlanDef.noGain), and NO_GAIN_AGAIN_TICKS more after a strike. */
    over(limit: number = NO_GAIN_TICKS): boolean {
        return this.quiet - this.from >= limit + (this.struck ? NO_GAIN_AGAIN_TICKS : 0);
    }

    /** A plan begins: what the one before it did not gain is not held against it. A leg that comes again is the ledger's to bound. */
    begin(): void {
        this.from = this.quiet;
        // nor the ticks since the last state seen
        this.tick = this.stood = null;
        this.excused = this.rested = 0;
        this.struck = false;
        this.marks1k = [];
        this.played = 0;
        this.slow = false;
    }

    /** It is `over`: true when the plan is to end, by `last` or as it has chosen again already. What comes next has the whole time. */
    strike(last: boolean): boolean {
        const ends = last || this.struck;
        this.said = true;
        const step = ends ? 'the plan ends' : 'the run ends and the plan chooses again';
        this.say({ ticks: this.quiet, at: this.at, step });
        this.struck = !ends;
        if (ends) this.from = this.quiet;
        return ends;
    }

    private passed(ticks: number): void {
        const excused = this.waiting ? Math.min(ticks, MAX_EXCUSED_TICKS - this.excused) : 0;
        this.excused += excused;
        const before = this.quiet;
        this.quiet += ticks - excused;
        const n = Math.floor(this.quiet / SAY_EVERY_TICKS);
        // the first strike has a line of its own
        if (n === Math.floor(before / SAY_EVERY_TICKS) || n * SAY_EVERY_TICKS === NO_GAIN_TICKS) return;
        this.said = true;
        this.say({ ticks: n * SAY_EVERY_TICKS, at: this.at });
    }

    /** Says when the leg has slowed to a crawl beside its own pace before, and when it no longer does. */
    private pace(s: BotWorldState, ticks: number): void {
        const xp = totalXp(s);
        if (xp === 0) return;
        this.played += ticks;
        const marks = this.marks1k;
        if (marks.length > 0 && this.played < marks.length * SAY_EVERY_TICKS) return;
        marks.push(xp);
        const from = marks.length - 1 - SLOW_TICKS / SAY_EVERY_TICKS;
        // as long before it to measure by
        if (from < SLOW_TICKS / SAY_EVERY_TICKS) return;
        const before = (marks[from]! - marks[0]!) / from;
        const now = ((xp - marks[from]!) * SAY_EVERY_TICKS) / SLOW_TICKS;
        const slow = now < before / 10;
        if (slow === this.slow) return;
        this.slow = slow;
        const text = `${Math.round(now)} XP a 1,000 ticks, ${Math.round(before)} before`;
        this.say({ ticks: slow ? SLOW_TICKS : 0, at: this.at, slow: slow ? text : '' });
    }

    /** Leaves the ticks it took to rest a Hitpoint back out of the limit. */
    private rest({ player: p }: BotWorldState): void {
        if (!p) return;
        const tile = `${p.worldX},${p.worldZ},${p.level}`;
        const before = this.stood;
        if (before?.tile === tile && before.hp === p.hp) return;
        this.stood = { tile, hp: p.hp, quiet: this.quiet };
        // food gives more than one
        if (before?.tile !== tile || p.hp !== before.hp + 1 || this.rested >= p.maxHp) return;
        this.rested++;
        this.from += Math.min(REST_POINT_TICKS, this.quiet - before.quiet);
    }

    /** Notes `s`; the gain it shows, if any. */
    observe(s: BotWorldState): Gain | null {
        const before = this.seen;
        if (s === before) return null;
        this.seen = s;
        const step = this.tick === null ? 0 : Math.min(MAX_STEP_TICKS, Math.max(0, s.tick - this.tick));
        this.passed(step);
        this.tick = s.tick;
        this.pace(s, step);
        this.rest(s);
        this.bank.observe(s);
        this.journals.observe(s);
        const found = this.xpGain(s) ?? this.questGain(s, before) ?? this.journalGain() ?? this.itemGain(s, before);
        if (!found) return null;
        this.quiet = this.from = this.excused = this.rested = 0;
        this.stood = null;
        this.struck = false;
        this.last = found;
        if (this.said) this.say({ ticks: 0, at: this.at });
        this.said = false;
        return found.gain;
    }

    private xpGain(s: BotWorldState): GainWatch['last'] {
        const xp = totalXp(s);
        // none are listed yet just after a login
        if (xp === 0 || (this.xp !== null && xp <= this.xp)) return null;
        const first = this.xp === null;
        const what = first ? '' : `+${xp - this.xp!}`;
        this.xp = xp;
        this.marks.clear();
        this.note(s);
        return first ? null : { gain: 'xp', what };
    }

    private questGain(s: BotWorldState, before: BotWorldState | null): GainWatch['last'] {
        if (s.questTab === before?.questTab) return null;
        let moved: string | null = null;
        for (const { name, colour } of s.questTab ?? []) {
            const had = this.colours.get(name);
            if (had && !had.has(colour)) moved = name;
            this.colours.set(name, (had ?? new Set()).add(colour));
        }
        return moved === null ? null : { gain: 'quest', what: moved };
    }

    private journalGain(): GainWatch['last'] {
        const quest = this.journal;
        this.journal = null;
        return quest === null ? null : { gain: 'journal', what: quest };
    }

    private itemGain(s: BotWorldState, before: BotWorldState | null): GainWatch['last'] {
        const counts = this.bank.counts();
        if (s.inventory === before?.inventory && s.equipment === before?.equipment && counts === this.banked)
            return null;
        // the first sight of the bank says what was there all along
        const first = before === null || (this.banked === null && counts !== null);
        this.banked = counts;
        const more = this.note(s);
        return first || more === null ? null : { gain: 'item', what: more };
    }

    /** Raises the marks to what `s` holds; an item that raised one. */
    private note(s: BotWorldState): string | null {
        const held = new Map<string, number>();
        const add = (name: string, n: number) => {
            const doses = DOSES.exec(name);
            const key = (doses ? doses[1]! : name).toLowerCase();
            if (PIECE.test(name) || LEFTOVERS.has(key)) return;
            held.set(key, (held.get(key) ?? 0) + n * Number(doses?.[2] ?? 1));
        };
        for (const i of s.inventory) add(i.name, i.count);
        for (const i of s.equipment) add(i.name, i.count);
        for (const [name, n] of this.banked ?? []) add(name, n);
        let more: string | null = null;
        for (const [name, n] of held) {
            if (n <= (this.marks.get(name) ?? 0)) continue;
            this.marks.set(name, n);
            more = name;
        }
        return more;
    }
}
