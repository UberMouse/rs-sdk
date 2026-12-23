// What every leg gets in the "right now" panel (now.ts) with no code of its own: its goal (goals.ts, asked of the plan's `until`),
// how far that is, what the task being played does and counts (tasks.ts), and the leg's ticks against the best run's.
import { INVENTORY_SLOTS } from '../util';
import { levelForXp, xpForLevel } from '../xp';
import type { Goal } from './goals';
import { count, type Now, type NowCount, type NowFact, type NowInput, plural } from './now';
import { legPace } from './pace';
import { doingOf, materialsLeft, shoppingOf, TASK_ROWS } from './tasks';

/** "slayer-99/bank-pack" -> "Slayer 99", and the prep: "bank pack". */
const words = (name: string): string => name.replace(/-/g, ' ').replace(/^[a-z]/, c => c.toUpperCase());
const have = (g: Goal): string => `${g.at === 1 ? '' : `${count(g.at)} `}${g.name}`;

/** How many of a goal's item the bot has where the plan counts it; the bank as last logged open. */
function held(input: NowInput, g: Goal): number | null {
    if (!input.seen) return null;
    const pack = input.seen.pack[g.name] ?? 0;
    if (g.where === 'inv') return pack;
    // worn things are not in the pack, and what a plan holds may be either
    if (g.where !== 'bank') return pack > 0 ? pack : null;
    const bank = input.bank;
    return bank ? (bank[g.name] ?? 0) : null;
}

/** The level goals not reached yet, in the plan's order. */
const levelsLeft = (input: NowInput): Goal[] =>
    (input.about?.goals ?? []).filter(g => g.kind === 'level' && (input.seen?.levels[g.name] ?? 0) < g.at);

/** How many more the XP to go takes, by what this phase's rises have paid on average. */
function toGo(input: NowInput, g: Goal, xpLeft: number): string {
    const made = TASK_ROWS[input.phase?.task ?? '']?.made;
    const rises = made?.skill === g.name ? (input.seen?.rises ?? []).filter(r => r.skill === g.name) : [];
    if (!made || rises.length < 5) return `${count(xpLeft)} XP to go`;
    const each = rises.reduce((n, r) => n + r.xp, 0) / rises.length;
    return `about ${plural(Math.ceil(xpLeft / each), ...made.thing)} to go`;
}

function counted(input: NowInput, goal: Goal | undefined): NowCount | null {
    const { seen } = input;
    if (!goal || !seen) return null;
    if (goal.kind === 'level') {
        const xp = seen.xp[goal.name];
        if (xp === undefined) return null;
        const need = xpForLevel(goal.at);
        return {
            unit: `${goal.name} level`,
            done: levelForXp(xp),
            total: goal.at,
            share: Math.min(1, xp / need),
            leftText: toGo(input, goal, Math.max(0, need - xp)),
        };
    }
    const n = goal.kind === 'have' && goal.at > 1 ? held(input, goal) : null;
    return n === null ? null : { unit: goal.name, done: Math.min(n, goal.at), total: goal.at };
}

/** The steps of a quest the best run went through, and how far this one is: the furthest it has reached. */
function questCount(input: NowInput): NowCount | null {
    const steps = input.questSteps;
    if (!steps?.length) return null;
    let at = -1;
    for (const e of input.events) if (e.type === 'phase-start') at = Math.max(at, steps.indexOf(String(e.phase)));
    return at < 0 ? null : { unit: 'steps', done: at + 1, total: steps.length, leftText: 'as the best run played it' };
}

function endsAt(input: NowInput): string | null {
    const all = input.about?.goals ?? [];
    // of several levels, those still to be reached
    const goals = all.some(g => g.kind === 'level') && input.seen ? levelsLeft(input) : all;
    const parts = goals.map(g =>
        g.kind === 'quest'
            ? `${input.about!.quests[g.name] ?? 'the quest'} is done`
            : g.kind === 'level'
              ? `${g.name} ${g.at}`
              : `${have(g)}${g.where === 'bank' ? ' in the bank' : ''}`,
    );
    if (!parts.length) return null;
    const list =
        parts.length > 3 ? `${parts.slice(0, 2).join(', ')} and ${parts.length - 2} more` : parts.join(' and ');
    return `Ends ${goals[0]!.kind === 'quest' ? 'when' : goals[0]!.kind === 'level' ? 'at' : 'with'} ${list}`;
}

/** The title and the kind of work of a leg, by its goal. */
function titled(input: NowInput, goal: Goal | undefined): { title: string; kind: string } {
    const [leg = input.plan, prep] = (input.leg ?? input.plan).split('/');
    if (prep) return { title: words(prep), kind: `Getting ready for ${words(leg)}` };
    if (goal?.kind === 'quest') return { title: input.about!.quests[goal.name] ?? words(leg), kind: 'Quest' };
    if (goal?.kind === 'level') return { title: `${goal.name} to ${goal.at}`, kind: 'Training' };
    if (goal) return { title: `Getting ${have(goal)}`, kind: 'Supplies' };
    return { title: words(leg), kind: 'Errand' };
}

export function basicsNow(input: NowInput): Now {
    const { about, seen, phase, legTicks } = input;
    const goal = levelsLeft(input)[0] ?? about?.goals.find(g => g.kind !== 'level') ?? about?.goals[0];
    const facts: NowFact[] = [];
    let next: string | null = null;
    let nextAt: number | null = null;
    let doing = phase ? doingOf(phase, input.placeAt) : 'Choosing what to do next';
    const alarms: string[] = [];

    if (phase && phase.task === 'shop') {
        const shop = shoppingOf(phase, input.tickMs);
        const short = shop.wanted.filter(w => w.got < w.want);
        for (const w of short.slice(0, 3))
            facts.push({
                label: w.item,
                value: `${count(w.want - w.got)} still to buy`,
                ...(shop.empty.includes(w.item) && { tone: 'bad' as const }),
            });
        if (shop.empty.length) {
            alarms.push(`Sold out: ${shop.empty.slice(0, 3).join(', ')}`);
            if (shop.waitsTill !== null) {
                doing = `Waiting at the shop for more ${shop.empty.at(-1)}`;
                next = 'Goes on without it';
                nextAt = shop.waitsTill;
            }
        }
    } else if (phase && seen) {
        const row = TASK_ROWS[phase.task];
        const own = input.seenOf === phase.runId;
        if (row?.made && own) {
            const n = seen.rises.filter(r => r.skill === row.made!.skill).length;
            facts.push({ label: 'In this step', value: `${count(n)} ${row.made.unit}` });
        }
        const left = materialsLeft(phase, seen.pack);
        if (left) facts.push({ label: 'Materials left', value: left });
        if (row?.fills) facts.push({ label: 'Free slots', value: `${seen.free} of ${INVENTORY_SLOTS}` });
        // Only what the task itself is told: where the bot goes then is the plan's next choice.
        if (row?.fills && phase.params.onFull === 'stop' && phase.params.count === undefined)
            next = `Stops when the pack is full, ${plural(seen.free, 'slot')} to go`;
    }
    for (const g of levelsLeft(input).slice(1, 3))
        facts.push({ label: g.name, value: `${seen?.levels[g.name] ?? '?'} of ${g.at}` });

    // Work with nothing of its own to show still says how the bot is.
    if (seen && facts.length < 2) {
        const food = input.foods.reduce((n, name) => n + (seen.pack[name] ?? 0), 0);
        facts.push(
            { label: 'Hitpoints', value: `${seen.hp} of ${seen.maxHp}` },
            { label: 'Food left', value: count(food) },
            { label: 'Free slots', value: `${seen.free} of ${INVENTORY_SLOTS}` },
        );
    }
    const pace = legTicks && legPace(legTicks.ticks, legTicks.best);
    if (pace?.slow)
        alarms.push(`Slow: ${count(pace.real)} ticks on this part, the best run needed ${count(pace.expected!)}`);
    return {
        ...titled(input, goal),
        doing,
        count: goal?.kind === 'quest' ? questCount(input) : counted(input, goal),
        pace,
        facts,
        next,
        nextAt,
        ends: endsAt(input),
        alarms,
    };
}
