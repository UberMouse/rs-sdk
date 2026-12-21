// The Slayer plans (plans/slayer-vannaka.ts, plans/slayer-turael.ts, lib/slayer-plan.ts): which phase each state picks,
// and the spot tables against the content's own task lists (skill_slayer/configs) so a rename in a revision shows here.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { guardLabel } from '../../lib/interrupts';
import type { Phase, PlanDef, PlanView } from '../../lib/plan';
import { slayerKey, type SlayerTask } from '../../lib/slayer';
import {
    BAG_OF_SALT,
    CHAELDAR_SPOTS,
    EARMUFFS,
    FREMENNIK_SPOTS,
    type Gear,
    KALPHITE_SPOTS,
    LEAF_BLADED_SPEAR,
    MELEE,
    MIRROR_SHIELD,
    NOSE_PEG,
    slayerPhases,
    slayerRequires,
    SLAYER_GEAR,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TURAEL_KINDS,
    TURAEL_SPOTS,
    trainSkill,
    VANNAKA_SPOTS,
    WEREWOLF_SPOTS,
} from '../../lib/slayer-plan';
import { FLICK_SUFFIX, minFood, mustFlee } from '../../lib/slayer/predicates';
import type { TaskResult } from '../../lib/task';
import interact from '../../tasks/interact';
import vannaka from '../../plans/slayer-vannaka';
import turael from '../../plans/slayer-turael';
import chaeldar from '../../plans/slayer-chaeldar';

const FISH = ['Lobster', 'Swordfish', 'Salmon', 'Trout'];
const FOODS = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout'];
interface Opts {
    /** undefined: not known yet; null: no task; else the task as the game words it. */
    task?: string | null;
    count?: number;
    fish?: number;
    combat?: number;
    gem?: boolean;
    key?: boolean;
    at?: [number, number];
    /** The floor the bot stands on. */
    level?: number;
    bankFish?: number;
    /** Other items the bank was seen holding, by name. */
    bankItems?: Record<string, number>;
    /** Coins in the bank as last seen open (default: the bank not seen, or empty when `bankFish` says it was). */
    bankCoins?: number;
    checked?: boolean;
    /** Priest in Peril done. */
    pip?: boolean;
    /** In a fight, with this NPC beside the bot. */
    fighting?: string;
    /** Base levels of the melee skills (default 80 each). */
    levels?: { Attack?: number; Strength?: number; Defence?: number };
    /** Coins in the pack (default 0). */
    coins?: number;
    /** Items worn, and items in the pack besides fish (by name; a stack by `[name, count]`). */
    worn?: string[];
    pack?: (string | [string, number])[];
    /** Slayer level (default 80, which every spot allows). */
    slayer?: number;
    /** Finished runs of phases, by name (default 0). */
    ran?: Record<string, number>;
    /** Lost City done (default true: Chaeldar's plan needs it). */
    lostCity?: boolean;
    /** Prayer points (default 0: no prayer is flicked) and level (default 80). */
    prayer?: { points?: number; level?: number };
    /** Hit points as [current, max] (default full: 100 of 100). */
    hp?: [number, number];
    /** The previous phase run: its name and how it ended. */
    last?: { phase: string; status: 'done' | 'failed'; code?: string };
}

/** The equipment slot of a worn item, by its name (server obj `wearpos`): helm 0, weapon 3, shield 5. */
const wornSlot = (name: string) => (/helm|Earmuffs|Nose peg/.test(name) ? 0 : /shield/.test(name) ? 5 : 3);

/** A view with what the Slayer predicates read. */
function view(o: Opts = {}): PlanView {
    const task: SlayerTask | null | undefined =
        o.task === undefined
            ? undefined
            : o.task === null
              ? null
              : { name: o.task, key: slayerKey(o.task), count: 30, left: 30 };
    const packed = (name: string) =>
        (o.pack ?? []).reduce<number>(
            (n, p) => n + (typeof p === 'string' ? (p === name ? 1 : 0) : p[0] === name ? p[1] : 0),
            0,
        );
    const held = (name: string) =>
        packed(name) > 0
            ? packed(name)
            : name === 'Coins'
              ? (o.coins ?? 0)
              : FISH[0] === name
                ? (o.fish ?? 10)
                : name === 'Dusty key'
                  ? o.key
                      ? 1
                      : 0
                  : name === 'Enchanted gem'
                    ? o.gem === false
                        ? 0
                        : 1
                    : 0;
    const [x, z] = o.at ?? [3094, 3492];
    return {
        slayer: task,
        combatLevel: o.combat ?? 80,
        inv: (item: string | RegExp) => held(String(item)),
        bank: (item: string) =>
            o.bankItems?.[item] !== undefined
                ? o.bankItems[item]
                : item === 'Coins' && o.bankCoins !== undefined
                  ? o.bankCoins
                  : o.bankFish === undefined
                    ? undefined
                    : FISH.includes(item)
                      ? item === 'Lobster'
                          ? o.bankFish
                          : 0
                      : 0,
        x,
        z,
        within: (s: { x: number; z: number; radius?: number; level?: number }) =>
            (s.level ?? 0) === (o.level ?? 0) && Math.max(Math.abs(x - s.x), Math.abs(z - s.z)) <= (s.radius ?? 0),
        hp: { current: o.hp?.[0] ?? 100, max: o.hp?.[1] ?? 100 },
        state: {
            prayers: { prayerPoints: o.prayer?.points ?? 0 },
            player: { combat: { inCombat: o.fighting !== undefined } },
            equipment: (o.worn ?? []).map(name => ({ name, slot: wornSlot(name) })),
            inventory: (o.pack ?? []).map(p => ({ name: typeof p === 'string' ? p : p[0] })),
        },
        npcs: (name: string) => (name === o.fighting ? 1 : 0),
        runs: (name: string) => o.ran?.[name] ?? (name === 'slayer-check' && o.checked ? 1 : 0),
        level: (skill: string) =>
            skill === 'Slayer'
                ? (o.slayer ?? 80)
                : skill === 'Prayer'
                  ? (o.prayer?.level ?? 80)
                  : ((o.levels as Record<string, number> | undefined)?.[skill] ?? 80),
        last: o.last ? { ...o.last, reason: 'x' } : null,
        lastDone: (...names: string[]) =>
            o.last?.status === 'done' && (names.length === 0 || names.includes(o.last.phase)),
        lastFailed: (...names: string[]) =>
            o.last?.status === 'failed' && (names.length === 0 || names.includes(o.last.phase)),
        floor: o.level ?? 0,
        questDone: (id: string) =>
            (id === 'priestperil' && o.pip === true) || (id === 'zanaris' && o.lostCity !== false),
    } as unknown as PlanView;
}

/** The phase a plan runs in this state: the first whose `when` holds, as the runner chooses. */
const chosenRaw = (plan: PlanDef, v: PlanView): string | undefined => plan.phases.find(p => p.when?.(v) ?? true)?.name;
/** As `chosenRaw`, without the melee skill a fight phase is named for (the training choice has its own tests). */
const chosen = (plan: PlanDef, v: PlanView): string | undefined =>
    chosenRaw(plan, v)
        ?.replace(/-(attack|strength|defence)(-flick)?$/, '')
        .replace(/^(regear-(?:weapon|shield|head))-[a-z]+$/, '$1');
const phaseOf = (plan: PlanDef, name: string): Phase => {
    const p = plan.phases.find(x => x.name === name);
    if (!p) throw new Error(`no phase ${name}`);
    return p;
};

const failure = (endedBy?: string) => ({ status: 'failed', reason: 'x', ...(endedBy && { endedBy }) }) as TaskResult;

const opened = (status: 'done' | 'failed') => ({ phase: 'morytania-open', status });

const floor = (k: string) => [...VANNAKA_SPOTS, ...TURAEL_SPOTS].find(sp => sp.key === k)!.minCombat;
const spotOfKey = (k: string) => ALL_SPOTS.find(sp => sp.key === k)!;

describe('slayer-vannaka: choosing the phase', () => {
    test('a restart reads the gem once; with no gem it asks the master', () => {
        expect(chosen(vannaka, view({ task: undefined }))).toBe('slayer-check');
        expect(chosen(vannaka, view({ task: undefined, checked: true }))).toBeUndefined();
        // The bank known to hold no coins: nothing to fetch for the gem, so the master is asked.
        expect(chosen(vannaka, view({ task: undefined, gem: false, bankCoins: 0 }))).toBe('slayer-assign');
        expect(chosen(vannaka, view({ task: null }))).toBe('slayer-assign');
    });

    test('no memory of the task and no gem: the gem is bought, read, and the task fought, not refused at the master', () => {
        // The log case (11:34): Vannaka would refuse a new task and never says which one is current.
        const lost = { task: undefined, gem: false, coins: 2550, at: [3147, 9914] as [number, number] };
        expect(chosen(vannaka, view(lost))).toBe('slayer-gem');
        expect(phaseOf(vannaka, 'slayer-gem').params).toMatchObject({ npc: 'Vannaka' });
        expect(phaseOf(turael, 'slayer-gem').params).toMatchObject({ npc: 'Turael' });
        // With the gem bought, it is read once more (the buy runs only with no gem, so no read came before).
        expect(chosen(vannaka, view({ ...lost, gem: true, ran: { 'slayer-gem': 1 } }))).toBe('slayer-check');
        expect(
            chosen(vannaka, view({ ...lost, gem: true, ran: { 'slayer-gem': 1, 'slayer-check': 1 } })),
        ).toBeUndefined();
        // The buy is tried once per plan run; a failed one falls through to the assignment.
        expect(chosen(vannaka, view({ ...lost, ran: { 'slayer-gem': 1 } }))).toBe('slayer-assign');
        // No coins in the pack: the bank's are fetched once for the gem (the 13:10 run asked the master four times and was refused each time).
        expect(chosen(vannaka, view({ ...lost, coins: 0 }))).toBe('coins-gem-edgeville-bank');
        expect(chosen(vannaka, view({ ...lost, coins: 0, ran: { 'coins-gem-edgeville-bank': 1 } }))).toBe(
            'slayer-assign',
        );
        // No coins in the bank either: the assignment is asked.
        expect(chosen(vannaka, view({ ...lost, coins: 0, bankCoins: 0 }))).toBe('slayer-assign');
        // A refusal (a task is live) is not asked again: the gem is what says it.
        const refused = { ...lost, last: { phase: 'slayer-assign', status: 'failed' as const, code: 'task-active' } };
        expect(chosen(vannaka, view(refused))).toBe('slayer-gem');
        expect(chosen(vannaka, view({ ...refused, coins: 0 }))).toBe('coins-gem-edgeville-bank');
        expect(chosen(vannaka, view({ ...refused, coins: 0, bankCoins: 0 }))).toBeUndefined();
        // A task known to be finished needs no gem.
        expect(chosen(vannaka, view({ ...lost, task: null }))).toBe('slayer-assign');
    });

    test('a task with a spot is fought with fish, restocked at the spot bank without', () => {
        expect(chosen(vannaka, view({ task: 'Hill Giants' }))).toBe('fight-hill-giants');
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 1 }))).toBe('restock-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: true, fish: 3 }))).toBe('restock-falador-west-bank');
        expect(chosen(vannaka, view({ task: 'Moss Giant' }))).toBe('fight-moss-giant');
        // The Taverley lesser demons stand in a cage melee cannot reach: no spot, the task is rerolled.
        expect(chosen(vannaka, view({ task: 'Lesser Demons' }))).toBe('reroll');
        expect(VANNAKA_SPOTS.some(sp => sp.key === 'lesser demons')).toBe(false);
    });

    test('an empty bank (once seen open) leaves no phase rather than a restock loop', () => {
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 0, bankFish: 0 }))).toBeUndefined();
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 0, bankFish: 12 }))).toBe('restock-edgeville-bank');
    });

    test('hill giants hunt a bot below combat 56: more fish before the fight', () => {
        expect(chosen(vannaka, view({ task: 'Hill Giants', combat: 50, fish: 6 }))).toBe('restock-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Hill Giants', combat: 60, fish: 6 }))).toBe('fight-hill-giants');
    });

    test("Turael's kinds are fought where the plan has a spot", () => {
        expect(chosen(vannaka, view({ task: 'Cows' }))).toBe('fight-cows');
        expect(chosen(vannaka, view({ task: 'Spiders' }))).toBe('fight-spiders');
    });

    test('a task with no spot is rerolled at Turael, with fish for the road', () => {
        expect(chosen(vannaka, view({ task: 'Green Dragons' }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Fire Giants' }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Green Dragons', fish: 2 }))).toBe('restock-edgeville-bank');
    });

    test('a task Turael would not take back (his own kind) is never rerolled', () => {
        for (const t of ['Kalphite', 'Monkeys', 'Cave Crawlers', 'Banshees'])
            expect(chosen(vannaka, view({ task: t }))).toBeUndefined();
    });

    test('a task behind the Dusty key is fought with it, the key fetched without, rerolled below the Jailer floor', () => {
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: true }))).toBe('fight-blue-dragons');
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: false }))).toBe('key-jailer');
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: false, combat: 64 }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Hellhounds', key: true, combat: 90 }))).toBe('fight-hellhounds');
        expect(chosen(vannaka, view({ task: 'Hellhounds', key: true, combat: 80 }))).toBe('reroll');
    });

    test('a spot north of Falador is reached by Falador from the Edgeville side, not through the Wilderness', () => {
        expect(chosen(vannaka, view({ task: 'Bears', at: [3094, 3492] }))).toBe('via-bears');
        expect(chosen(vannaka, view({ task: 'Bears', at: [3012, 3355] }))).toBe('fight-bears');
        expect(chosen(vannaka, view({ task: 'Dwarves', at: [3094, 3492] }))).toBe('via-dwarves');
        expect(chosen(vannaka, view({ task: 'Cows', at: [3094, 3492] }))).toBe('fight-cows');
    });

    test('Vannaka is reached by Falador from the west side, and not asked again while an attacker stands on the bot', () => {
        expect(chosen(vannaka, view({ task: null, at: [2973, 3488] }))).toBe('to-vannaka');
        expect(chosen(vannaka, view({ task: null, at: [3012, 3355] }))).toBe('slayer-assign');
        expect(chosen(vannaka, view({ task: null, at: [3094, 3492] }))).toBe('slayer-assign');
        expect(chosen(turael, view({ task: null, at: [2973, 3488] }))).toBe('slayer-assign');
        expect(phaseOf(vannaka, 'slayer-assign').onFail).toBe('retry');
    });

    test('the Slayer Tower tasks need Priest in Peril done: entered through Drezel and the barrier, rerolled without', () => {
        // Quest done (tab green, stage 60 or 61): the barrier first; Drezel's barrier talk (once a run) only after a refusal.
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true }))).toBe('tower-barrier');
        const refusedOnce = {
            task: 'Bloodveld',
            pip: true,
            ran: { 'tower-barrier': 1 },
            at: [3440, 9889] as [number, number],
        };
        expect(chosen(vannaka, view({ ...refusedOnce, last: { phase: 'tower-barrier', status: 'failed' } }))).toBe(
            'tower-drezel',
        );
        // After the talk the barrier is tried again (not a third time: a second refusal is `denied`).
        const talked = { ...refusedOnce, ran: { 'tower-barrier': 1, 'tower-drezel': 1 } };
        expect(chosen(vannaka, view({ ...talked, last: { phase: 'tower-drezel', status: 'failed' } }))).toBe(
            'tower-barrier',
        );
        // A crawling hand is Turael's own kind: with no quest it cannot be rerolled, and the plan ends.
        expect(chosen(vannaka, view({ task: 'Crawling Hands', pip: true }))).toBe('tower-barrier');
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: false }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Crawling Hands', pip: false }))).toBeUndefined();
        // Short of fish before the way in: the bank of the way in, not Canifis behind the barrier.
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true, fish: 2 }))).toBe('restock-edgeville-bank');
    });

    test('a bot in Morytania fights the Tower task from there; its via is the Tower, restock at Canifis', () => {
        const inTower = { pip: true, at: [3421, 3562] as [number, number], level: 1 };
        expect(chosen(vannaka, view({ task: 'Bloodveld', ...inTower }))).toBe('fight-bloodveld');
        // On the east side, outside the Tower: the way to the spot.
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true, at: [3430, 3500] }))).toBe('via-bloodveld');
        expect(chosen(vannaka, view({ task: 'Crawling Hands', pip: true, at: [3430, 3500] }))).toBe(
            'via-crawling-hands',
        );
        expect(chosen(vannaka, view({ task: 'Crawling Hands', pip: true, at: [3420, 3556] }))).toBe(
            'fight-crawling-hands',
        );
        expect(chosen(vannaka, view({ task: 'Bloodveld', fish: 2, bankFish: 9, ...inTower }))).toBe(
            'restock-canifis-bank',
        );
        // Not even a bank to restock from: out of Morytania by the trapdoor.
        expect(chosen(vannaka, view({ task: 'Bloodveld', fish: 2, bankFish: 0, ...inTower }))).toBe('morytania-open');
    });

    test('a restock or flee from the Tower first floor targets the surface: floor 0, so the walk plans the stairs down', () => {
        const inTower = { pip: true, at: [3422, 3564] as [number, number], level: 1 };
        for (const task of ['Bloodveld', 'Infernal Mages']) {
            const starving = view({ task, fish: 0, bankFish: 30, fighting: 'Bloodveld', ...inTower });
            expect(chosen(vannaka, starving)).toBe('flee-canifis-bank');
            expect(chosen(vannaka, view({ task, fish: 0, bankFish: 30, ...inTower }))).toBe('restock-canifis-bank');
        }
        expect(phaseOf(vannaka, 'flee-canifis-bank').params).toMatchObject({ to: { level: 0 }, flee: true });
        // Every bank area names floor 0, so no restock walk takes the bot's own floor for the bank's.
        for (const p of vannaka.phases.filter(x => /^restock-|^topup-/.test(x.name))) {
            expect(p.params).toMatchObject({ area: { level: 0 } });
        }
        for (const p of vannaka.phases.filter(x => /^flee-.*bank$/.test(x.name))) {
            expect(p.params).toMatchObject({ to: { level: 0 } });
        }
    });

    test('a pack above the spot minimum but under its target is topped up at the master bank before the way in', () => {
        // Bloodveld wants 24 fish, 7 the least, but Edgeville takes 16 (its own spots' most): 7 left, the bank holds fish.
        const outside = { task: 'Bloodveld', pip: true, at: [3094, 3492] as [number, number], bankFish: 40 };
        expect(chosen(vannaka, view({ ...outside, fish: 7 }))).toBe('topup-edgeville-bank');
        expect(chosen(vannaka, view({ ...outside, fish: 15 }))).toBe('topup-edgeville-bank');
        // At what this bank takes, though under the spot's 24: on to the barrier talk, and not back to the bank after it.
        expect(chosen(vannaka, view({ ...outside, fish: 16 }))).toBe('tower-barrier');
        expect(chosen(vannaka, view({ ...outside, fish: 16, last: { phase: 'tower-drezel', status: 'done' } }))).toBe(
            'tower-barrier',
        );
        // A failed top-up is skipped, not retried or fatal.
        expect(
            chosen(vannaka, view({ ...outside, fish: 7, last: { phase: 'topup-edgeville-bank', status: 'failed' } })),
        ).toBe('tower-barrier');
        expect(phaseOf(vannaka, 'topup-edgeville-bank')).toMatchObject({ onFail: 'continue', maxFails: 2 });
        // Just topped up (the bank held too little to fill it): not again, the way in goes on.
        expect(
            chosen(vannaka, view({ ...outside, fish: 10, last: { phase: 'topup-edgeville-bank', status: 'done' } })),
        ).toBe('tower-barrier');
        // The bank not seen yet, or seen with no fish: no trip to make.
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true, fish: 7 }))).toBe('tower-barrier');
        expect(chosen(vannaka, view({ ...outside, bankFish: 0, fish: 7 }))).toBe('tower-barrier');
        // Below the minimum it is the restock; at the spot, a retry of the fight is no reason to leave.
        expect(chosen(vannaka, view({ ...outside, fish: 3 }))).toBe('restock-edgeville-bank');
        expect(
            chosen(vannaka, view({ task: 'Bloodveld', pip: true, bankFish: 40, fish: 8, at: [3421, 3562], level: 1 })),
        ).toBe('fight-bloodveld');
        // A dungeon spot: topped up from afar, not once near it.
        expect(chosen(vannaka, view({ task: 'Hill Giants', bankFish: 40, fish: 15 }))).toBe('topup-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Hill Giants', bankFish: 40, fish: 9, at: [3107, 9834] }))).toBe(
            'fight-hill-giants',
        );
        // The top-up takes the same fish as the restock.
        expect(phaseOf(vannaka, 'topup-edgeville-bank').params).toEqual(
            phaseOf(vannaka, 'restock-edgeville-bank').params,
        );
    });

    test('a fight is left with the spot minimum of fish still in the pack, so the exit to the bank is made on fish', () => {
        const inTower = { pip: true, at: [3421, 3562] as [number, number], level: 1 };
        const until = phaseOf(vannaka, 'fight-bloodveld-strength').until!;
        expect(until(view({ task: 'Bloodveld', fish: 24, ...inTower }))).toBe(false);
        expect(until(view({ task: 'Bloodveld', fish: 7, ...inTower }))).toBe(false);
        expect(until(view({ task: 'Bloodveld', fish: 6, ...inTower }))).toBe(true);
        // Then the restock (not the flee, which is for no fish at all), walked on the fish left.
        const left = view({ task: 'Bloodveld', fish: 6, bankFish: 30, ...inTower });
        expect(chosen(vannaka, left)).toBe('restock-canifis-bank');
        expect(TOWER_SPOTS.filter(s => s.area.level === 1).every(s => s.food.min >= 5)).toBe(true);
        // A Nose peg fight against the specters keeps double that buffer.
        const specters = phaseOf(vannaka, 'fight-aberrant-specters-strength').until!;
        expect(specters(view({ task: 'Aberrant Specters', fish: 13, ...inTower }))).toBe(true);
    });

    test('a barrier that refused the bot (stage 60 only) is not tried again: out of the dungeon, then rerolled', () => {
        const dungeon: [number, number] = [3440, 9889];
        const refused = { task: 'Bloodveld', pip: true, at: dungeon, ran: { 'tower-drezel': 1, 'tower-barrier': 2 } };
        // Right after the failed pass-through, and in every later state with tries but no exit.
        const fail = { phase: 'tower-barrier', status: 'failed' as const };
        expect(chosen(vannaka, view({ ...refused, last: fail }))).toBe('leave-paterdomus');
        expect(chosen(vannaka, view({ ...refused, last: { phase: 'leave-paterdomus', status: 'done' } }))).toBe(
            'leave-paterdomus',
        );
        expect(chosen(vannaka, view({ ...refused, at: [3405, 3504] }))).toBe('reroll');
        // A Turael kind with no reroll: nothing fightable, the requirement ends the plan.
        const hands = view({ task: 'Crawling Hands', pip: true, ran: { 'tower-drezel': 1, 'tower-barrier': 2 } });
        expect(fails(turael, hands).join()).toMatch(/a task with a spot/);
        // A bot that went through once and came back out may try again (stage 61 stays).
        const again = view({
            task: 'Bloodveld',
            pip: true,
            ran: { 'tower-barrier': 1, 'morytania-climb': 1 },
        });
        expect(chosen(vannaka, again)).toBe('tower-barrier');
    });

    test('Morytania is left by the east trapdoor when nothing is left to fight there', () => {
        const east: [number, number] = [3430, 3500];
        expect(chosen(vannaka, view({ task: null, pip: true, at: east }))).toBe('morytania-open');
        expect(chosen(vannaka, view({ task: null, pip: true, at: east, last: opened('done') }))).toBe(
            'morytania-climb',
        );
        // An open trapdoor has no Open option: the climb is tried after the failed open too.
        expect(chosen(vannaka, view({ task: null, pip: true, at: east, last: opened('failed') }))).toBe(
            'morytania-climb',
        );
        // Landed by Drezel with no more Tower business: out by the ladder, the walker told the gates are open.
        expect(chosen(vannaka, view({ task: null, pip: true, at: [3440, 9887] }))).toBe('leave-paterdomus');
        expect(phaseOf(vannaka, 'leave-paterdomus').params).toMatchObject({
            met: expect.arrayContaining(['quest:priestperil>=8']),
        });
        // A Turael task that is not a Tower one: the same way out.
        expect(chosen(vannaka, view({ task: 'Cows', pip: true, at: east }))).toBe('morytania-open');
    });

    test('the barrier phases mirror the Priest in Peril plan: Drezel in the dungeon, Pass-through at the barrier', () => {
        expect(phaseOf(vannaka, 'tower-drezel').params).toMatchObject({ npc: '^Drezel$', at: { x: 3438, z: 9895 } });
        expect(phaseOf(vannaka, 'tower-drezel').onFail).toBe('continue');
        expect(phaseOf(vannaka, 'tower-barrier').params).toMatchObject({
            name: '^Holy barrier$',
            option: '^Pass-through$',
            at: { x: 3440, z: 9889 },
        });
        expect(phaseOf(vannaka, 'tower-barrier').onFail).toBe('continue');
    });

    test('the Asgarnian Ice Dungeon is entered by its ladder, fought inside, left when the task is done', () => {
        expect(chosen(vannaka, view({ task: 'Ice Giants' }))).toBe('enter-ice-dungeon');
        expect(chosen(vannaka, view({ task: 'Ice Warriors', at: [3050, 9570] }))).toBe('fight-ice-warriors');
        expect(chosen(vannaka, view({ task: null, at: [3050, 9570] }))).toBe('leave-ice-dungeon');
        expect(chosen(vannaka, view({ task: 'Ice Giants', fish: 1, at: [3050, 9570] }))).toBe('leave-ice-dungeon');
        // Attacked on the way out: the attacker is fought off first, the ladder is refused in combat.
        const attacked = (fighting: string) => view({ task: null, at: [3050, 9570], fighting });
        expect(chosen(vannaka, attacked('Ice warrior'))).toBe('defend-ice-warrior');
        expect(chosen(vannaka, attacked('Ice giant'))).toBe('defend-ice-giant');
        expect(chosen(vannaka, attacked('Pirate'))).toBe('leave-ice-dungeon');
        // On the surface again with the fish used up: restock at Draynor, not another climb.
        expect(chosen(vannaka, view({ task: 'Ice Giants', fish: 1 }))).toBe('restock-draynor-bank');
    });

    test('Vannaka is not walked to from the Edgeville Dungeon: only from the Falador side and its mine', () => {
        expect(chosen(vannaka, view({ task: null, at: [3107, 9834] }))).toBe('slayer-assign');
        expect(chosen(vannaka, view({ task: null, at: [3016, 9819] }))).toBe('to-vannaka');
        for (const s of VANNAKA_SPOTS.filter(sp => sp.bank.startsWith('falador'))) expect(s.area.x).toBeLessThan(3070);
    });

    test('spots keep the combat floors the hazards ask: ice dungeon 60, Taverley 51, Dwarven mine 65, white wolves 77', () => {
        expect(['ice giants', 'ice warriors'].map(floor)).toEqual([60, 60]);
        expect(['bats', 'ghosts'].map(floor)).toEqual([51, 51]);
        expect(['scorpions', 'dwarves'].map(floor)).toEqual([65, 65]);
        expect(floor('wolves')).toBe(77);
        // Below the floor the task is rerolled (a Vannaka task) or ends the plan (a Turael one).
        expect(chosen(vannaka, view({ task: 'Ice Giants', combat: 55 }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Scorpions', combat: 60 }))).toBeUndefined();
        expect(chosen(vannaka, view({ task: 'Scorpions', combat: 66 }))).toBe('via-scorpions');
    });

    test('out of fish with an attacker on the bot: run to the bank, or the ladder foot underground, before anything else', () => {
        const hit = { fighting: 'Hill giant', fish: 0 };
        expect(chosen(vannaka, view({ task: 'Hill Giants', ...hit }))).toBe('flee-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Cows', ...hit, at: [3034, 3306] }))).toBe('flee-falador-east-bank');
        expect(chosen(vannaka, view({ task: 'Ice Giants', ...hit, at: [3050, 9570] }))).toBe('flee-ice-dungeon');
        // The restock after it; with fish left the guards eat and the fight goes on.
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 0 }))).toBe('restock-edgeville-bank');
        // A fight the low-HP guard gave up as `losing-fight` (eating without gaining HP) flees too, fish left or not.
        const lost = { last: { phase: 'fight-hill-giants', status: 'failed' as const, code: 'losing-fight' } };
        // The loss is latched first (a one-tick wait: the flee reads the latch, not the last run), then the flee.
        expect(chosen(vannaka, view({ task: 'Hill Giants', fighting: 'Hill giant', fish: 6, ...lost }))).toBe(
            'slayer-lost',
        );
        const latched = { task: 'Hill Giants', fighting: 'Hill giant', fish: 6, ran: { 'slayer-lost': 1 } };
        expect(chosen(vannaka, view({ ...latched, last: { phase: 'slayer-lost', status: 'done' } }))).toBe(
            'slayer-lost-hill-giants',
        );
        expect(chosen(vannaka, view({ ...latched, ran: { 'slayer-lost': 1, 'slayer-lost-hill-giants': 1 } }))).toBe(
            'flee-edgeville-bank',
        );
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 6, ...lost }))).not.toBe('flee-edgeville-bank');
        expect(
            chosen(
                vannaka,
                view({
                    task: 'Hill Giants',
                    fighting: 'Hill giant',
                    fish: 6,
                    last: { ...lost.last, code: 'attacked' },
                }),
            ),
        ).not.toBe('flee-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Hill Giants', fighting: 'Hill giant' }))).toBe('fight-hill-giants');
        expect(phaseOf(vannaka, 'flee-edgeville-bank').params).toMatchObject({ flee: true });
    });

    test('one fish left with an attacker on the bot: flee, not a restock the combat refuses', () => {
        const hit = { fighting: 'Hill giant', fish: 1 };
        expect(chosen(vannaka, view({ task: 'Hill Giants', ...hit }))).toBe('flee-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Ice Giants', ...hit, at: [3050, 9570] }))).toBe('flee-ice-dungeon');
    });

    test('fish: up to the take in all, shared by the kinds in preference order', () => {
        const withdraw = (phaseOf(vannaka, 'restock-edgeville-bank').params as { withdraw: Record<string, unknown>[] })
            .withdraw;
        expect(withdraw.map(w => w.item)).toEqual(FOODS);
        for (const w of withdraw) expect(w).toMatchObject({ upTo: true, fillTo: { items: FOODS, count: 16 } });
    });

    test('a thin spot fails a run after kills; three such failures in a row do not end the plan', () => {
        const fight = phaseOf(vannaka, 'fight-bears-attack');
        // Bears (a respawn wait: few spawns) need ~49 kills, a run ending `no free reachable` after every few of them.
        expect(fight.maxFails).toBeGreaterThanOrEqual(49);
        expect(phaseOf(vannaka, 'fight-goblins-attack').maxFails).toBeGreaterThanOrEqual(8);
        expect(
            (fight.onFail as (r: TaskResult) => string)({ ...failure(), xpGained: { Attack: 900 } } as TaskResult),
        ).toBe('retry');
    });

    test('a fight that ends with the fish gone and no task restocks west of Edgeville at Falador, not by the Wilderness route', () => {
        expect(chosen(vannaka, view({ task: null, fish: 2, at: [2932, 9797] }))).toBe('restock-falador-west-bank');
        expect(chosen(vannaka, view({ task: null, fish: 2, at: [3016, 9819] }))).toBe('restock-falador-west-bank');
        expect(chosen(vannaka, view({ task: null, fish: 2, at: [3107, 9834] }))).toBe('restock-edgeville-bank');
        // With fish enough, west of Edgeville: on to Vannaka by Falador.
        expect(chosen(vannaka, view({ task: null, at: [2932, 9797] }))).toBe('to-vannaka');
    });

    test('the Slayer Tower fight areas keep clear of the aberrant specters (z 3558 and up on the first floor)', () => {
        for (const s of TOWER_SPOTS.filter(sp => sp.area.level === 1)) {
            expect(s.area.z - s.area.radius).toBeGreaterThanOrEqual(3558);
            expect(s.minCombat).toBeGreaterThanOrEqual(60);
            expect(s.via!.z).toBeGreaterThanOrEqual(3566);
        }
    });

    test('the ladder out of the ice dungeon is an escape: it goes on at low HP with no fish', () => {
        expect(phaseOf(vannaka, 'leave-ice-dungeon').params).toMatchObject({ escape: true, option: '^Climb-up$' });
        expect(
            interact.keepGoingWithoutFood?.(
                interact.params.parse({ ...(phaseOf(vannaka, 'leave-ice-dungeon').params as object) }),
            ),
        ).toBe(true);
        expect(interact.keepGoingWithoutFood?.(interact.params.parse({ target: 'loc', name: 'x', option: 'y' }))).toBe(
            false,
        );
    });

    test('a fight run that found nothing reachable and gained no XP ends the plan; one with kills is tried again', () => {
        const onFail = phaseOf(vannaka, 'fight-hill-giants-attack').onFail as (r: TaskResult) => string;
        const none = { ...failure(), reason: 'no free reachable Hill giant in the area', xpGained: {} } as TaskResult;
        expect(onFail(none)).toBe('fail');
        expect(onFail({ ...none, xpGained: { Attack: 0 } } as TaskResult)).toBe('fail');
        expect(onFail({ ...none, xpGained: { Attack: 120 } } as TaskResult)).toBe('retry');
        expect(onFail({ ...failure(), reason: 'walk timed out' } as TaskResult)).toBe('retry');
        // A spot with a respawn wait (bears) can run dry for one run with no kill: it is tried again.
        expect((phaseOf(vannaka, 'fight-bears-attack').onFail as (r: TaskResult) => string)(none)).toBe('retry');
        // Every other fight phase at a spot with no respawn wait has it, the key errand's Jailer excepted (it has its own onFail).
        const sparse = ALL_SPOTS.filter(s => s.respawn).map(s => `fight-${s.key.replace(/\s+/g, '-')}-`);
        for (const p of vannaka.phases.filter(
            x => x.name.startsWith('fight-') && !sparse.some(q => x.name.startsWith(q)),
        ))
            expect((p.onFail as (r: TaskResult) => string)(none), p.name).toBe('fail');
    });

    test('a death ends the plan; any other failure of a fight is tried again', () => {
        const fight = phaseOf(vannaka, 'fight-hill-giants-attack');
        const onFail = fight.onFail as (r: TaskResult) => string;
        expect(onFail(failure(guardLabel('death')))).toBe('fail');
        expect(onFail(failure())).toBe('retry');
        expect(onFail(failure(guardLabel('low-hp')))).toBe('retry');
    });

    test('a fight ends when the game says the task is done: the completion message stops the run, `until` backs it', () => {
        const fight = phaseOf(vannaka, 'fight-hill-giants-attack');
        expect(fight.params).toMatchObject({ stopOnTaskComplete: true, target: 'Hill giant' });
        const until = fight.until!;
        expect(until(view({ task: 'Hill Giants' }))).toBe(false);
        expect(until(view({ task: null }))).toBe(true);
    });

    test('the phases carry the reroll to Turael and the plain assignment from Vannaka', () => {
        expect(phaseOf(vannaka, 'reroll').params).toEqual({ master: 'Turael', reroll: true });
        expect(phaseOf(vannaka, 'slayer-assign').params).toEqual({ master: 'Vannaka' });
        expect(phaseOf(turael, 'slayer-assign').params).toEqual({ master: 'Turael' });
    });
});

const levelsView = (a: number, s: number, d: number) => view({ levels: { Attack: a, Strength: s, Defence: d } });
const at = (levels: Opts['levels'], plan: PlanDef = vannaka) => chosenRaw(plan, view({ task: 'Hill Giants', levels }));

describe('the melee skill a fight trains', () => {
    test('cut-over (default): Attack until 99, then Strength, then Defence', () => {
        expect(at({ Attack: 70, Strength: 40, Defence: 30 })).toBe('fight-hill-giants-attack');
        expect(at({ Attack: 99, Strength: 40, Defence: 30 })).toBe('fight-hill-giants-strength');
        expect(at({ Attack: 99, Strength: 99, Defence: 30 })).toBe('fight-hill-giants-defence');
        expect(at({ Attack: 99, Strength: 99, Defence: 99 })).toBe('fight-hill-giants-strength');
    });

    test('the same cut-over in the Turael plan and in the ladder defence fights', () => {
        expect(chosenRaw(turael, view({ task: 'Cows', levels: { Attack: 99 } }))).toBe('fight-cows-strength');
        const attacked = (levels: Opts['levels']) =>
            chosenRaw(vannaka, view({ task: null, at: [3050, 9570], fighting: 'Ice giant', levels }));
        expect(attacked({ Attack: 50 })).toBe('defend-ice-giant-attack');
        expect(attacked({ Attack: 99, Strength: 99 })).toBe('defend-ice-giant-defence');
    });

    test('lowest-first: the lowest of the three, ties in Attack, Strength, Defence order; never a 99 one', () => {
        expect(trainSkill('lowest', levelsView(70, 40, 30))).toBe('Defence');
        expect(trainSkill('lowest', levelsView(40, 40, 50))).toBe('Attack');
        expect(trainSkill('lowest', levelsView(99, 60, 60))).toBe('Strength');
        expect(trainSkill('lowest', levelsView(99, 99, 99))).toBe('Strength');
        expect(trainSkill('cutover', levelsView(99, 99, 99))).toBe('Strength');
    });

    test('a plan with the lowest-first policy picks the lowest skill per fight', () => {
        const phases = slayerPhases({ master: 'Turael', spots: TURAEL_SPOTS, reroll: false, train: 'lowest' });
        const first = (levels: Opts['levels']) =>
            phases.find(p => p.when?.(view({ task: 'Cows', levels })) ?? true)?.name;
        expect(first({ Attack: 60, Strength: 70, Defence: 50 })).toBe('fight-cows-defence');
        expect(first({ Attack: 40, Strength: 70, Defence: 50 })).toBe('fight-cows-attack');
    });

    test('every phase of a fight trains its own skill, with allowMaxed so a full house of 99s still fights', () => {
        for (const m of MELEE) {
            const p = phaseOf(vannaka, `fight-hill-giants-${m.toLowerCase()}`);
            expect(p.params).toMatchObject({ skill: m, allowMaxed: true });
        }
    });
});

const fails = (plan: PlanDef, v: PlanView) =>
    Object.entries(plan.requires ?? {}).flatMap(([k, ok]) => (ok(v) ? [] : [k]));

describe('the requirements', () => {
    test('Vannaka: combat 50, and a task with a spot or one Turael takes back', () => {
        expect(fails(vannaka, view({ task: 'Hill Giants' }))).toEqual([]);
        expect(fails(vannaka, view({ task: 'Green Dragons' }))).toEqual([]);
        expect(fails(vannaka, view({ task: undefined }))).toEqual([]);
        expect(fails(vannaka, view({ task: 'Hill Giants', combat: 40 })).join()).toMatch(/combat level 50\+/);
        expect(fails(vannaka, view({ task: 'Kalphite' })).join()).toMatch(/a task with a spot or a Turael reroll/);
    });

    test('fish in the pack or in the bank (once seen empty, the plan names it)', () => {
        expect(fails(vannaka, view({ task: 'Hill Giants', fish: 0 }))).toEqual([]);
        expect(fails(vannaka, view({ task: 'Hill Giants', fish: 0, bankFish: 0 }))).toEqual([
            'fish in the pack or the bank',
        ]);
        expect(fails(vannaka, view({ task: 'Hill Giants', fish: 2, bankFish: 0 }))).toEqual([]);
    });

    test('Turael: only his own list, no reroll', () => {
        expect(fails(turael, view({ task: 'Cows', combat: 30 }))).toEqual([]);
        expect(fails(turael, view({ task: 'Green Dragons', combat: 30 })).join()).toMatch(/a task with a spot \(/);
        expect(fails(turael, view({ task: 'Monkeys', combat: 30 })).length).toBe(1);
    });
});

const pack = (...g: Gear[]) => g.map(x => x.item);

const salt = (n: number) => view({ task: 'Rockslugs', coins: 5000, pack: [[BAG_OF_SALT.item, n]], at: [3094, 3492] });

describe('Slayer gear: bought once at the master, worn by the fight, put back after', () => {
    const rich = { coins: 40000 };
    // Each gear task: the task name, its first phase with the gear in the pack, and where the bot stands to fight.
    const dungeon: [number, number] = [2799, 10017];
    const inTower = { pip: true, at: [3421, 3562] as [number, number], level: 1 };
    const ground = { pip: true, at: [3436, 3556] as [number, number], level: 0 };

    test('a gear task with the coins buys the piece first, one phase per piece', () => {
        expect(chosen(vannaka, view({ task: 'Banshees', pip: true, ...rich }))).toBe('buy-earmuffs');
        expect(chosen(vannaka, view({ task: 'Rockslugs', ...rich }))).toBe('buy-bag-of-salt');
        expect(chosen(vannaka, view({ task: 'Cockatrice', ...rich }))).toBe('buy-mirror-shield');
        expect(chosen(vannaka, view({ task: 'Basilisks', ...rich }))).toBe('buy-mirror-shield');
        expect(chosen(vannaka, view({ task: 'Turoth', ...rich }))).toBe('buy-leaf-bladed-spear');
        expect(chosen(vannaka, view({ task: 'Kurask', ...rich, combat: 95 }))).toBe('buy-leaf-bladed-spear');
        expect(chosen(vannaka, view({ task: 'Aberrant Specters', pip: true, ...rich, combat: 115 }))).toBe(
            'buy-nose-peg',
        );
        for (const g of SLAYER_GEAR) {
            const p = phaseOf(vannaka, `buy-${g.item.toLowerCase().replace(/ /g, '-')}`);
            expect(p.params).toMatchObject({
                npc: 'Vannaka',
                at: { x: 3147, z: 9914 },
                buy: [{ item: g.item, count: g.take ?? 1, maxUnitPrice: g.cost }],
            });
            expect(p.obtains).toEqual([g.item]);
        }
    });

    test('the same errand at Turael for his banshees', () => {
        expect(chosen(turael, view({ task: 'Banshees', pip: true, ...rich }))).toBe('buy-earmuffs');
        expect(phaseOf(turael, 'buy-earmuffs').params).toMatchObject({ npc: 'Turael', at: { x: 2931, z: 3536 } });
        // Turael's plan has no shop for gear it never fights.
        expect(turael.phases.some(p => p.name === 'buy-nose-peg')).toBe(false);
    });

    test('the coins decide: a task whose gear the pack cannot pay for is rerolled, or ends the plan if it is a Turael kind', () => {
        const empty = { bankCoins: 0 };
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 30999, ...empty }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 31000, ...empty }))).toBe('buy-leaf-bladed-spear');
        expect(chosen(vannaka, view({ task: 'Cockatrice', coins: 4999, ...empty }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Banshees', pip: true, coins: 199, ...empty }))).toBeUndefined();
        // A stack: the whole bag order is paid for.
        expect(chosen(vannaka, view({ task: 'Rockslugs', coins: 699, ...empty }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Rockslugs', coins: 700, ...empty }))).toBe('buy-bag-of-salt');
    });

    test('the Slayer level and the combat floor gate each spot (the assignment needs the level, the wear does too)', () => {
        const needs: [string, number, number][] = [
            ['Banshees', 15, 50],
            ['Rockslugs', 20, 30],
            ['Cockatrice', 25, 45],
            ['Pyrefiends', 30, 45],
            ['Basilisks', 40, 65],
            ['Jellies', 52, 70],
            ['Turoth', 55, 80],
            ['Aberrant Specters', 60, 110],
            ['Kurask', 70, 90],
        ];
        for (const [task, slayer, combat] of needs) {
            const base = { task, pip: true, coins: 40000, fish: 30, pack: SLAYER_GEAR.map(g => g.item) };
            const goes = (o: Opts) => /^(fight|buy|via|tower)/.test(chosen(vannaka, view({ ...base, ...o })) ?? '');
            expect(goes({ slayer: slayer - 1, combat: 99 }), `${task} at Slayer ${slayer - 1}`).toBe(false);
            expect(goes({ slayer, combat: combat - 1 }), `${task} at combat ${combat - 1}`).toBe(false);
            expect(goes({ slayer, combat }), `${task} fought`).toBe(true);
        }
    });

    test('with the gear held the task is fought: the dungeon from where the bot stands, the Tower from Morytania', () => {
        expect(chosen(vannaka, view({ task: 'Rockslugs', pack: [[BAG_OF_SALT.item, 70]], at: dungeon }))).toBe(
            'fight-rockslugs',
        );
        expect(chosen(vannaka, view({ task: 'Cockatrice', pack: pack(MIRROR_SHIELD), at: dungeon }))).toBe(
            'fight-cockatrice',
        );
        expect(chosen(vannaka, view({ task: 'Cockatrice', worn: pack(MIRROR_SHIELD), at: dungeon }))).toBe(
            'fight-cockatrice',
        );
        expect(chosen(vannaka, view({ task: 'Turoth', pack: pack(LEAF_BLADED_SPEAR), at: dungeon }))).toBe(
            'fight-turoth',
        );
        expect(chosen(vannaka, view({ task: 'Pyrefiends', at: dungeon }))).toBe('fight-pyrefiends');
        expect(chosen(vannaka, view({ task: 'Jellies', at: dungeon }))).toBe('fight-jellies');
        expect(chosen(vannaka, view({ task: 'Banshees', pack: pack(EARMUFFS), ...ground }))).toBe('fight-banshees');
        expect(
            chosen(
                vannaka,
                view({ task: 'Aberrant Specters', pack: pack(NOSE_PEG), ...inTower, fish: 20, combat: 115 }),
            ),
        ).toBe('fight-aberrant-specters');
        // Not in Morytania yet: the barrier first, as for the bloodveld.
        expect(chosen(vannaka, view({ task: 'Banshees', pack: pack(EARMUFFS), pip: true }))).toBe('tower-barrier');
        expect(chosen(vannaka, view({ task: 'Banshees', pack: pack(EARMUFFS), pip: true, at: [3430, 3500] }))).toBe(
            'via-banshees',
        );
        expect(
            chosen(
                vannaka,
                view({
                    task: 'Aberrant Specters',
                    pack: pack(NOSE_PEG),
                    pip: true,
                    at: [3430, 3500],
                    fish: 20,
                    combat: 115,
                }),
            ),
        ).toBe('via-aberrant-specters');
    });

    test('a stack is bought again when fewer than the minimum are left', () => {
        expect(chosen(vannaka, salt(4))).toBe('buy-bag-of-salt');
        expect(chosen(vannaka, salt(5))).toBe('fight-rockslugs');
    });

    test('a bot on the Falador side or in the Fremennik dungeon goes to Vannaka by Falador before the shop', () => {
        expect(chosen(vannaka, view({ task: 'Banshees', pip: true, coins: 500, at: [2973, 3488] }))).toBe(
            'to-vannaka-shop',
        );
        expect(chosen(vannaka, view({ task: 'Banshees', pip: true, coins: 500, at: [3012, 3355] }))).toBe(
            'buy-earmuffs',
        );
    });

    test('the fight phases wear, wield and finish with what the spot needs', () => {
        expect(phaseOf(vannaka, 'fight-banshees-attack').params).toMatchObject({ wear: ['Earmuffs'] });
        expect(phaseOf(vannaka, 'fight-aberrant-specters-attack').params).toMatchObject({ wear: ['Nose peg'] });
        expect(phaseOf(vannaka, 'fight-cockatrice-attack').params).toMatchObject({ shield: 'Mirror shield', wear: [] });
        expect(phaseOf(vannaka, 'fight-basilisks-attack').params).toMatchObject({ shield: 'Mirror shield' });
        expect(phaseOf(vannaka, 'fight-turoth-attack').params).toMatchObject({ weapon: 'Leaf-bladed spear' });
        expect(phaseOf(vannaka, 'fight-kurask-attack').params).toMatchObject({ weapon: 'Leaf-bladed spear' });
        expect(phaseOf(vannaka, 'fight-rockslugs-attack').params).toMatchObject({ finisher: true });
        expect(phaseOf(vannaka, 'fight-jellies-attack').params).toMatchObject({ finisher: false, wear: [] });
        expect(phaseOf(vannaka, 'fight-hill-giants-attack').params).not.toHaveProperty('weapon');
        expect(phaseOf(vannaka, 'fight-rockslugs-defence').params).toMatchObject({ skill: 'Defence' });
    });

    test('the Fremennik spots restock at Seers Village, inside the dungeon too', () => {
        expect(chosen(vannaka, view({ task: 'Pyrefiends', fish: 1, at: dungeon }))).toBe('restock-seers-village-bank');
        expect(chosen(vannaka, view({ task: 'Pyrefiends', fish: 0, fighting: 'Pyrefiend', at: dungeon }))).toBe(
            'flee-seers-village-bank',
        );
        expect(chosen(vannaka, view({ task: 'Banshees', pack: ['Earmuffs'], fish: 1, ...ground }))).toBe(
            'restock-canifis-bank',
        );
    });

    test('the restock keeps the Slayer gear, the kit it displaces and the keys', () => {
        const keep = (phaseOf(vannaka, 'restock-edgeville-bank').params as { depositAllExcept: string[] })
            .depositAllExcept;
        for (const n of ['Coins', 'Enchanted gem', 'Dusty key', 'Jail key', ...SLAYER_GEAR.map(g => g.item)])
            expect(keep).toContain(n);
        for (const n of ['Rune full helm', 'Rune kiteshield', 'Rune scimitar', 'Adamant med helm', 'Steel longsword'])
            expect(keep).toContain(n);
    });

    test('between tasks the bot own helm, shield and weapon go back on, but not while the task needs the gear', () => {
        const kit = { pack: ['Rune full helm', 'Rune kiteshield', 'Rune scimitar'] };
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Earmuffs'], pack: ['Rune full helm'] }))).toBe(
            'regear-head',
        );
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Nose peg'], pack: ['Mithril med helm'] }))).toBe(
            'regear-head',
        );
        // The helm worn, the earmuffs in the pack: nothing to do.
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Rune full helm'], pack: ['Earmuffs'] }))).toBe(
            'fight-hill-giants',
        );
        // The earmuffs are needed: the helm waits in the pack.
        expect(
            chosen(vannaka, view({ task: 'Banshees', worn: ['Earmuffs'], pack: ['Rune full helm'], ...ground })),
        ).toBe('fight-banshees');
        // A mirror shield for a kiteshield, and a spear for the weapon and the shield: weapon first.
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Mirror shield'], pack: ['Rune kiteshield'] }))).toBe(
            'regear-shield',
        );
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Leaf-bladed spear'], ...kit }))).toBe(
            'regear-weapon',
        );
        expect(
            chosen(
                vannaka,
                view({ task: 'Hill Giants', worn: ['Rune scimitar'], pack: ['Rune kiteshield', 'Leaf-bladed spear'] }),
            ),
        ).toBe('regear-shield');
        // The spear wanted: neither the weapon nor the shield (two-handed) goes back.
        expect(
            chosen(
                vannaka,
                view({ task: 'Turoth', worn: ['Leaf-bladed spear', 'Rune full helm'], ...kit, at: dungeon }),
            ),
        ).toBe('fight-turoth');
        // The mirror shield wanted: the shield stays off, the helm may go on.
        expect(
            chosen(
                vannaka,
                view({ task: 'Cockatrice', worn: ['Mirror shield'], pack: ['Rune kiteshield'], at: dungeon }),
            ),
        ).toBe('fight-cockatrice');
        expect(phaseOf(vannaka, 'regear-head-rune').params).toEqual({
            equip: [expect.stringMatching(/full helm\|med helm/)],
        });
    });

    test('Turael without gear spots has no gear phases beyond his banshees', () => {
        const names = turael.phases.map(p => p.name);
        expect(names).toContain('regear-head-rune');
        expect([...new Set(names.filter(n => n.startsWith('regear-')).map(n => n.split('-')[1]))]).toEqual(['head']);
        expect(names.filter(n => n.startsWith('buy-'))).toEqual(['buy-earmuffs']);
    });
});

describe('the Dusty key errand: Jailer, Jail key on Velrak cell door, Velrak', () => {
    const none = { task: 'Blue Dragons', key: false, at: [3094, 3492] as [number, number] };

    test('a blue dragon or hellhound task with no key fetches it from the combat that survives the Jailer', () => {
        expect(chosen(vannaka, view(none))).toBe('key-jailer');
        expect(chosen(vannaka, view({ ...none, task: 'Hellhounds', combat: 92 }))).toBe('key-jailer');
        expect(chosen(vannaka, view({ ...none, combat: 62 }))).toBe('reroll');
        expect(chosen(vannaka, view({ ...none, combat: 70, fish: 2 }))).toBe('restock-falador-west-bank');
    });

    test('with the Jail key: the cell door, then Velrak, then the fight (the key is held)', () => {
        const jail = { ...none, pack: ['Jail key'] };
        expect(chosen(vannaka, view(jail))).toBe('key-cell');
        expect(chosen(vannaka, view({ ...jail, ran: { 'key-cell': 1 } }))).toBe('key-velrak');
        expect(chosen(vannaka, view({ ...jail, ran: { 'key-cell': 1, 'key-velrak': 1 } }))).toBe('key-cell');
        expect(chosen(vannaka, view({ ...none, key: true }))).toBe('fight-blue-dragons');
    });

    test('a restart with a Jail key and the cell door already open: the failed door try goes on to Velrak, whose talk ends at the key', () => {
        const jail = { ...none, pack: ['Jail key'] };
        // The plan's runs are empty on a restart: the cell door is tried (an open door fails its use), then Velrak.
        expect(chosen(vannaka, view(jail))).toBe('key-cell');
        expect(
            chosen(vannaka, view({ ...jail, ran: { 'key-cell': 1 }, last: { phase: 'key-cell', status: 'failed' } })),
        ).toBe('key-velrak');
        const velrak = phaseOf(vannaka, 'key-velrak');
        expect(velrak.until!(view({ ...jail, key: false }))).toBe(false);
        expect(velrak.until!(view({ ...jail, key: true }))).toBe(true);
        // A talk that ended with no key leaves the door to be tried again, bounded by the phases' fail counts.
        expect(chosen(vannaka, view({ ...jail, ran: { 'key-cell': 1, 'key-velrak': 1 } }))).toBe('key-cell');
        expect(phaseOf(vannaka, 'key-cell').maxFails).toBe(3);
        expect(velrak.maxFails).toBe(3);
    });

    test('the phases carry the proven recipe (scorpion-catcher): door tile, use item, Velrak choices, Jail key loot', () => {
        expect(phaseOf(vannaka, 'key-cell').params).toMatchObject({
            target: 'loc',
            tile: { x: 2931, z: 9690 },
            use: { item: '^Jail key$' },
        });
        expect(phaseOf(vannaka, 'key-velrak').params).toMatchObject({ choices: ['know anywhere good', 'Yes please'] });
        expect(phaseOf(vannaka, 'key-jailer-attack').params).toMatchObject({ target: 'Jailer', loot: ['Jail key'] });
        expect(phaseOf(vannaka, 'key-velrak').obtains).toEqual(['Dusty key']);
        // The Turael plan has no spot behind the key.
        expect(turael.phases.some(p => p.name.startsWith('key-'))).toBe(false);
    });
});

describe('Slayer gear: the bank supplies the coins, wield levels and failed errands', () => {
    const rich = { bankCoins: 40000 };
    const west: [number, number] = [2973, 3488];

    test('a pack short of the price with the coins in the bank withdraws them at the master bank, then buys', () => {
        const poor = { task: 'Turoth', coins: 2500, ...rich };
        expect(chosen(vannaka, view(poor))).toBe('coins-leaf-bladed-spear-edgeville-bank');
        expect(chosen(vannaka, view({ ...poor, task: 'Cockatrice' }))).toBe('coins-mirror-shield-edgeville-bank');
        // West of Edgeville the way to Vannaka is by Falador: its bank.
        expect(chosen(vannaka, view({ ...poor, at: west }))).toBe('coins-leaf-bladed-spear-falador-west-bank');
        expect(chosen(turael, view({ task: 'Banshees', pip: true, coins: 0, ...rich, at: west }))).toBe(
            'coins-earmuffs-falador-west-bank',
        );
        // With the price in the pack: the shop.
        expect(chosen(vannaka, view({ ...poor, coins: 31000 }))).toBe('buy-leaf-bladed-spear');
        expect(phaseOf(vannaka, 'coins-leaf-bladed-spear-edgeville-bank').params).toMatchObject({
            area: expect.objectContaining({ x: expect.any(Number) }),
            withdraw: [{ item: 'Coins', count: 31000, upTo: true, fillTo: { items: ['Coins'], count: 31000 } }],
        });
        expect(phaseOf(vannaka, 'coins-leaf-bladed-spear-edgeville-bank').onFail).toBe('continue');
    });

    test('pack and bank together decide; a bank not yet seen is given the benefit; one seen short means the reroll', () => {
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 2500, bankCoins: 28500 }))).toBe(
            'coins-leaf-bladed-spear-edgeville-bank',
        );
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 2500, bankCoins: 28499 }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 2500 }))).toBe('coins-leaf-bladed-spear-edgeville-bank');
        // A Turael kind with no coins anywhere ends the plan.
        expect(chosen(turael, view({ task: 'Banshees', pip: true, bankCoins: 100 }))).toBeUndefined();
    });

    test('no coin errand from behind the barrier, none for gear already held, and no loot of coins in a fight', () => {
        const inMory = { task: 'Banshees', pip: true, coins: 0, ...rich, at: [3436, 3556] as [number, number] };
        expect(chosen(vannaka, view(inMory))).not.toMatch(/^coins-/);
        expect(chosen(vannaka, view({ ...inMory, pack: ['Earmuffs'] }))).toBe('fight-banshees');
        for (const p of vannaka.phases.filter(x => x.name.startsWith('fight-')))
            expect((p.params as { loot?: string[] }).loot ?? []).not.toContain('Coins');
    });

    test('a failed buy or coin withdrawal makes the piece not gettable: the reroll takes the task, a Turael kind ends the plan', () => {
        const buy = { phase: 'buy-leaf-bladed-spear', status: 'failed' as const };
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 40000, last: buy }))).toBe('reroll');
        expect(chosen(vannaka, view({ task: 'Turoth', coins: 40000 }))).toBe('buy-leaf-bladed-spear');
        // The previous run was something else that failed: the buy is still due.
        expect(
            chosen(vannaka, view({ task: 'Turoth', coins: 40000, last: { phase: 'reroll', status: 'failed' } })),
        ).toBe('buy-leaf-bladed-spear');
        const coins = { phase: 'coins-mirror-shield-edgeville-bank', status: 'failed' as const };
        expect(chosen(vannaka, view({ task: 'Cockatrice', coins: 100, ...rich, last: coins }))).toBe('reroll');
        const earmuffs = { phase: 'buy-earmuffs', status: 'failed' as const };
        expect(chosen(turael, view({ task: 'Banshees', pip: true, coins: 500, last: earmuffs }))).toBeUndefined();
        // A task whose gear is held is not touched by a failed buy of another piece.
        expect(
            chosen(vannaka, view({ task: 'Cockatrice', pack: pack(MIRROR_SHIELD), at: [2799, 10017], last: buy })),
        ).toBe('fight-cockatrice');
    });

    test('the wield levels count: a Mirror shield asks Defence 20, the spear Attack 50, held or not', () => {
        const base = { coins: 40000, fish: 30 };
        expect(chosen(vannaka, view({ ...base, task: 'Cockatrice', levels: { Defence: 19 } }))).toBe('reroll');
        expect(chosen(vannaka, view({ ...base, task: 'Cockatrice', levels: { Defence: 20 } }))).toBe(
            'buy-mirror-shield',
        );
        expect(
            chosen(vannaka, view({ ...base, task: 'Cockatrice', pack: pack(MIRROR_SHIELD), levels: { Defence: 19 } })),
        ).toBe('reroll');
        expect(chosen(vannaka, view({ ...base, task: 'Turoth', levels: { Attack: 49 } }))).toBe('reroll');
        expect(chosen(vannaka, view({ ...base, task: 'Turoth', levels: { Attack: 50 } }))).toBe(
            'buy-leaf-bladed-spear',
        );
        expect(MIRROR_SHIELD.wield).toEqual({ skill: 'Defence', level: 20 });
        expect(LEAF_BLADED_SPEAR.wield).toEqual({ skill: 'Attack', level: 50 });
    });
});

describe('the kit the Slayer gear displaces', () => {
    const kitPack = { pack: ['Rune sq shield'] };

    test('square shields are the sq shields of the item list: kept at a restock and put back', () => {
        const keep = (phaseOf(vannaka, 'restock-edgeville-bank').params as { depositAllExcept: string[] })
            .depositAllExcept;
        // The Dragon one too: it is never put on (its Legends' Quest is not checked), but it is the bot's own and is not banked.
        for (const metal of ['Bronze', 'Iron', 'Steel', 'Black', 'Mithril', 'Adamant', 'Rune', 'Dragon'])
            expect(keep).toContain(`${metal} sq shield`);
        expect(keep).toContain('Dragon scimitar');
        expect(keep).not.toContain('Rune square shield');
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Mirror shield'], ...kitPack }))).toBe(
            'regear-shield',
        );
    });

    test('the kit names and the slots come from one table: every item of the keep list is in an equip pattern', () => {
        const keep = (phaseOf(vannaka, 'restock-edgeville-bank').params as { depositAllExcept: string[] })
            .depositAllExcept;
        const patterns = vannaka.phases
            .filter(p => /^regear-(weapon|shield|head)-/.test(p.name))
            .map(p => new RegExp((p.params as { equip: string[] }).equip[0]!, 'i'));
        const kit = keep.filter(
            n =>
                !['Coins', 'Enchanted gem', 'Dusty key', 'Jail key', 'Dramen staff', 'Rope', 'Shantay pass'].includes(
                    n,
                ),
        );
        // One equip pattern each, except the Dragon pieces the plan keeps but never wears.
        const neverWorn = [
            'Dragon scimitar',
            'Dragon sword',
            'Dragon kiteshield',
            'Dragon sq shield',
            'Dragon full helm',
        ];
        for (const n of kit.filter(k => !SLAYER_GEAR.some(g => g.item === k)))
            expect(patterns.filter(re => re.test(n)).length, n).toBe(neverWorn.includes(n) ? 0 : 1);
        // Never the Wolfbane dagger (the citizens do not turn into werewolves for it), nor a spear or a whip.
        for (const n of ['Wolfbane dagger', 'Abyssal whip', 'Leaf-bladed spear']) {
            expect(keep).not.toContain(n === 'Leaf-bladed spear' ? 'x' : n);
            expect(
                patterns.some(re => re.test(n)),
                n,
            ).toBe(false);
        }
    });

    test('a slot is refilled only when it is empty or holds the Slayer gear, never over a worn piece the kit does not name', () => {
        // The bot wields a whip of its own and carries a spare scimitar: the whip stays.
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Abyssal whip'], pack: ['Rune scimitar'] }))).toBe(
            'fight-hill-giants',
        );
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Dragon helm'], pack: ['Rune full helm'] }))).toBe(
            'fight-hill-giants',
        );
        // An empty slot, or the spear taking it, is the plan's own doing.
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: [], pack: ['Rune scimitar'] }))).toBe('regear-weapon');
        expect(
            chosen(vannaka, view({ task: 'Hill Giants', worn: ['Leaf-bladed spear'], pack: ['Rune scimitar'] })),
        ).toBe('regear-weapon');
        // A kit piece worn already: nothing to do.
        expect(
            chosen(vannaka, view({ task: 'Hill Giants', worn: ['Rune scimitar'], pack: ['Adamant scimitar'] })),
        ).toBe('fight-hill-giants');
        // The empty shield slot after a spear: the shield goes back once the weapon is.
        expect(chosen(vannaka, view({ task: 'Hill Giants', worn: ['Rune scimitar'], pack: ['Rune kiteshield'] }))).toBe(
            'regear-shield',
        );
    });
});

// A row of wiki/npcs/<npc>.md: the box is `x a-b, z c-d` or one tile `(x, z)`.
function boxes(npc: string): { x: [number, number]; z: [number, number] }[] {
    const text = readFileSync(join(REPO_ROOT, 'wiki/npcs', `${npc}.md`), 'utf8');
    return [...text.matchAll(/^\| \[[^\]]+\]\([^)]*\) \| \([^)]*\) \| ([^|]+) \|/gm)].map(m => {
        const box = m[1]!.trim();
        const r = /^x (\d+)-(\d+), z (\d+)-(\d+)$/.exec(box);
        if (r) return { x: [Number(r[1]), Number(r[2])], z: [Number(r[3]), Number(r[4])] };
        const t = /^\((\d+), (\d+)\)$/.exec(box)!;
        return { x: [Number(t[1]), Number(t[1])], z: [Number(t[2]), Number(t[2])] };
    });
}
const covered = (a: { x: number; z: number; radius: number }, b: { x: [number, number]; z: [number, number] }) =>
    b.x[0] >= a.x - a.radius && b.x[1] <= a.x + a.radius && b.z[0] >= a.z - a.radius && b.z[1] <= a.z + a.radius;

describe('the spawn areas cover the spawn boxes of the wiki', () => {
    test('banshees, turoth, kurask, rockslugs and the rest of the Fremennik spots', () => {
        const wiki: [string, string][] = [
            ['banshees', 'banshee'],
            ['turoth', 'turoth'],
            ['kurask', 'kurask'],
            ['rockslugs', 'rockslug'],
            ['cockatrice', 'cockatrice'],
            ['basilisks', 'basilisk'],
            ['pyrefiends', 'pyrefiend'],
            ['jellies', 'jelly'],
        ];
        for (const [key, npc] of wiki) {
            const area = spotOfKey(key).area;
            const rows = boxes(npc);
            expect(rows.length, npc).toBeGreaterThan(0);
            for (const b of rows)
                expect(covered(area, b), `${key} area ${JSON.stringify(area)} misses ${JSON.stringify(b)}`).toBe(true);
        }
    });
});

describe('werewolves: the Canifis townsfolk, from Morytania', () => {
    const canifis: [number, number] = [3500, 3490];
    const inTown = { pip: true, at: canifis, fish: 24 };

    test('the task is fought, not the end of the plan: through the barrier, to Canifis, in the town', () => {
        expect(chosen(vannaka, view({ task: 'Werewolves', pip: true, fish: 24 }))).toBe('tower-barrier');
        expect(chosen(turael, view({ task: 'Werewolves', pip: true, fish: 24 }))).toBe('tower-barrier');
        expect(chosen(vannaka, view({ task: 'Werewolves', pip: true, fish: 24, at: [3430, 3500] }))).toBe(
            'via-werewolves',
        );
        expect(chosen(vannaka, view({ task: 'Werewolves', ...inTown }))).toBe('fight-werewolves');
        expect(chosen(turael, view({ task: 'Werewolves', ...inTown }))).toBe('fight-werewolves');
        expect(fails(turael, view({ task: 'Werewolves', pip: true, combat: 80 }))).toEqual([]);
        expect(fails(vannaka, view({ task: 'Werewolves', pip: true }))).toEqual([]);
    });

    test('without the quest it is a Turael kind that cannot be rerolled; under the floor likewise', () => {
        expect(chosen(vannaka, view({ task: 'Werewolves', pip: false, fish: 24 }))).toBeUndefined();
        // Inside Morytania under the floor: out by the trapdoor, then nothing to do.
        expect(chosen(vannaka, view({ task: 'Werewolves', ...inTown, combat: 70 }))).toBe('morytania-open');
        expect(chosen(vannaka, view({ task: 'Werewolves', pip: true, fish: 24, combat: 70 }))).toBeUndefined();
    });

    test('the fight carries a dozen fish margin: a restock at Canifis below twelve, 24 taken', () => {
        expect(chosen(vannaka, view({ task: 'Werewolves', ...inTown, fish: 11, bankFish: 40 }))).toBe(
            'restock-canifis-bank',
        );
        expect(chosen(vannaka, view({ task: 'Werewolves', ...inTown, fish: 12 }))).toBe('fight-werewolves');
        expect(WEREWOLF_SPOTS[0]!.food).toEqual({ take: 24, min: 12 });
        const withdraw = (phaseOf(vannaka, 'restock-canifis-bank').params as { withdraw: Record<string, unknown>[] })
            .withdraw;
        for (const w of withdraw) expect((w as { fillTo: { count: number } }).fillTo.count).toBeGreaterThanOrEqual(24);
        // Out of fish with a Wolfman on the bot: run to the bank.
        expect(chosen(vannaka, view({ task: 'Werewolves', ...inTown, fish: 0, fighting: 'Wolfman' }))).toBe(
            'flee-canifis-bank',
        );
    });

    test('the target is the citizen (which turns into the Wolfman); no weapon is wielded for it', () => {
        const p = phaseOf(vannaka, 'fight-werewolves-attack').params as Record<string, unknown>;
        expect(p).toMatchObject({ target: 'Man', area: { x: 3500, z: 3490, radius: 22 }, stopOnTaskComplete: true });
        expect(p).not.toHaveProperty('weapon');
        expect(WEREWOLF_SPOTS[0]).toMatchObject({ bank: 'canifis-bank', quest: 'priestperil' });
        expect(phaseOf(vannaka, 'via-werewolves').params).toMatchObject({
            to: { x: 3500, z: 3490, level: 0 },
            met: ['quest:priestperil>=61'],
        });
    });
});

// ---- the tables against the content

const CONTENT = join(REPO_ROOT, 'server/content/scripts');
const SLAYER = join(CONTENT, 'skill_slayer/configs');
const read = (f: string) => readFileSync(join(SLAYER, f), 'utf8');

/** `^slayer_x` task constants to the name task_name.enum gives them, lower-cased. */
const NAMES = new Map(
    [...read('task_name.enum').matchAll(/val=\^(slayer_\w+),(.+)/g)].map(m => [m[1]!, slayerKey(m[2]!)]),
);

/** A master's task table: the `^slayer_x` of each row, in order, with its weight. */
function table(name: string): { task: string; weight: number }[] {
    const text = read('slayer_master_tasks.dbrow');
    const rows = new Map<string, { task: string; weight: number }>();
    let cur = '';
    for (const l of [...text.split('\n'), ...read('slayer_tasks.dbrow').split('\n')]) {
        const h = /^\[(.+)\]/.exec(l);
        if (h) {
            cur = h[1]!;
            continue;
        }
        const task = /^data=task,\^(slayer_\w+)/.exec(l);
        const weight = /^data=weight,(\d+)/.exec(l);
        if (task) rows.set(cur, { task: task[1]!, weight: rows.get(cur)?.weight ?? 0 });
        if (weight) rows.set(cur, { task: rows.get(cur)?.task ?? '', weight: Number(weight[1]) });
    }
    const out: { task: string; weight: number }[] = [];
    let inTable = false;
    for (const l of text.split('\n')) {
        const h = /^\[(.+)\]/.exec(l);
        if (h) inTable = h[1] === name;
        const row = inTable ? /^data=task,(\w+)/.exec(l) : null;
        if (row) out.push(rows.get(row[1]!)!);
    }
    return out;
}

/** The NPC names of each Slayer category, from every `.npc` config that sets `param=slayer_category`. */
function categoryNames(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
            const p = join(dir, f);
            if (statSync(p).isDirectory()) walk(p);
            else if (f.endsWith('.npc')) {
                let name = '';
                for (const l of readFileSync(p, 'utf8').split('\n')) {
                    if (l.startsWith('[')) name = '';
                    const n = /^name=(.*)/.exec(l);
                    if (n) name = n[1]!;
                    const c = /^param=slayer_category,\^(slayer_\w+)/.exec(l);
                    if (c) (out.get(c[1]!) ?? out.set(c[1]!, new Set()).get(c[1]!)!).add(name);
                }
            }
        }
    };
    walk(CONTENT);
    return out;
}

const key = (task: string) => NAMES.get(task)!;
/** A `.enum` of `^slayer_x,N` rows as a map from the task's key to N. */
const levels = (f: string) =>
    new Map([...read(f).matchAll(/val=\^(slayer_\w+),(\d+)/g)].map(m => [NAMES.get(m[1]!)!, Number(m[2])]));

const ALL_SPOTS = [
    ...VANNAKA_SPOTS,
    ...CHAELDAR_SPOTS,
    ...TURAEL_SPOTS,
    ...TOWER_SPOTS,
    ...WEREWOLF_SPOTS,
    ...SPECTER_SPOTS,
    ...FREMENNIK_SPOTS,
    ...KALPHITE_SPOTS,
];

describe('the spot tables against the content', () => {
    const vannakaTable = table('vannaka_task_table');
    const turaelTable = table('turael_task_table');

    test("every Vannaka spot is a task he hands out, every Turael spot one of Turael's", () => {
        const vk = new Set(vannakaTable.map(r => key(r.task)));
        const tk = new Set(turaelTable.map(r => key(r.task)));
        for (const s of [...VANNAKA_SPOTS, ...SPECTER_SPOTS, ...FREMENNIK_SPOTS]) expect(vk.has(s.key)).toBe(true);
        for (const s of [...TURAEL_SPOTS, ...TOWER_SPOTS, ...WEREWOLF_SPOTS])
            expect(tk.has(s.key) || vk.has(s.key)).toBe(true);
    });

    test("TURAEL_KINDS is Turael's table: the tasks he will not replace", () => {
        expect([...TURAEL_KINDS].sort()).toEqual(turaelTable.map(r => key(r.task)).sort());
    });

    test('a spot fights an NPC the task counts, or one that turns into it (the combat target matches the name exactly)', () => {
        const names = categoryNames();
        const byKey = new Map([...NAMES].map(([task, k]) => [k, task]));
        for (const s of ALL_SPOTS) {
            const task = byKey.get(s.key);
            expect(task).toBeDefined();
            expect([...(names.get(task!) ?? [])]).toContain(s.key === 'werewolves' ? 'Wolfman' : s.target); // a citizen turns into the Wolfman the task counts
        }
    });

    test('the Slayer level and combat floor of a spot match the content (slayer_req.enum, combat_req.enum)', () => {
        const slayerReq = levels('slayer_req.enum');
        const combatReq = levels('combat_req.enum');
        for (const s of ALL_SPOTS) {
            expect(s.minCombat, `${s.key} floor`).toBeGreaterThanOrEqual(combatReq.get(s.key) ?? 0);
            // A spot states its Slayer level whenever the task has one the new spots depend on; a stated one is the content's.
            if (s.slayer !== undefined) expect(s.slayer, `${s.key} Slayer`).toBe(slayerReq.get(s.key)!);
        }
        for (const s of [...SPECTER_SPOTS, ...FREMENNIK_SPOTS, spotOfKey('banshees')])
            expect(s.slayer, `${s.key} states its Slayer level`).toBe(slayerReq.get(s.key)!);
    });

    test('the gear is in the Slayer shop at the content price, and its wear levels are what the spots ask', () => {
        const stock = read('slayershop.inv');
        const obj = read('slayer.obj');
        const objects: [string, string][] = [
            [EARMUFFS.item, 'slayer_earmuffs'],
            [NOSE_PEG.item, 'slayer_nosepeg'],
            [MIRROR_SHIELD.item, 'slayer_mirror_shield'],
            [LEAF_BLADED_SPEAR.item, 'slayer_leafbladed_spear'],
            [BAG_OF_SALT.item, 'slayer_bag_of_salt'],
        ];
        for (const [name, id] of objects) {
            expect(stock, `${name} stocked`).toMatch(new RegExp(`stock\\d+=${id},`));
            const def = new RegExp(`\\[${id}\\]\\nname=${name}\\n`).test(obj);
            expect(def, `${name} is ${id}`).toBe(true);
        }
        const equipment = read('../scripts/slayer_equipment.rs2');
        expect(equipment).toMatch(/slayer_nosepeg\]\nif \(stat_base\(slayer\) < 60\)/);
        expect(equipment).toMatch(/slayer_earmuffs\]\nif \(stat_base\(slayer\) < 15\)/);
        expect(equipment).toMatch(
            /slayer_leafbladed_spear\]\n.*\n.*stat_base\(slayer\) < 55 \| stat_base\(attack\) < 50/,
        );
        expect(equipment).toMatch(/slayer_mirror_shield\]\nif \(stat_base\(slayer\) < 25 \| stat_base\(defence\) < 20/);
        // The spots' own Slayer levels cover the wear levels (the nose peg's 60 is the specters', the spear's 55 the turoth's).
        expect(spotOfKey('aberrant specters').slayer).toBeGreaterThanOrEqual(60);
        expect(spotOfKey('turoth').slayer).toBeGreaterThanOrEqual(55);
        expect(spotOfKey('cockatrice').slayer).toBeGreaterThanOrEqual(25);
        expect(spotOfKey('banshees').slayer).toBeGreaterThanOrEqual(15);
    });

    test('one spot per task in the Slayer plans, banks and keys named', () => {
        const keys = ALL_SPOTS.map(s => s.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const s of [...VANNAKA_SPOTS, ...SPECTER_SPOTS, ...FREMENNIK_SPOTS])
            expect(TURAEL_KINDS).not.toContain(s.key);
    });
});

const reachedNothing = (spot: string) => ({
    phase: `fight-${spot}-attack`,
    status: 'failed' as const,
    code: 'nothing-reached',
});

describe('regear picks the best piece the bot can wield', () => {
    const base = { task: 'Hill Giants', worn: [] as string[] };
    test('the highest metal in the pack goes on, within the Attack or Defence level', () => {
        const owned = ['Adamant scimitar', 'Rune scimitar', 'Steel scimitar'];
        expect(chosenRaw(vannaka, view({ ...base, pack: owned }))).toBe('regear-weapon-rune');
        // Attack 35: the rune is not wieldable, the adamant is.
        expect(chosenRaw(vannaka, view({ ...base, pack: owned, levels: { Attack: 35 } }))).toBe(
            'regear-weapon-adamant',
        );
        expect(chosenRaw(vannaka, view({ ...base, pack: owned, levels: { Attack: 10 } }))).toBe('regear-weapon-steel');
        // Defence gates the helm, not Attack.
        expect(chosenRaw(vannaka, view({ ...base, pack: ['Rune full helm'], levels: { Defence: 30 } }))).toMatch(
            /^fight-/,
        );
    });
    test('a Dragon longsword needs Lost City; the Dragon scimitar is never put on', () => {
        expect(chosenRaw(vannaka, view({ ...base, pack: ['Dragon longsword'], levels: { Attack: 70 } }))).toBe(
            'regear-weapon-dragon',
        );
        expect(chosenRaw(vannaka, view({ ...base, pack: ['Dragon longsword'], lostCity: false }))).toMatch(/^fight-/);
        expect(chosenRaw(vannaka, view({ ...base, pack: ['Dragon scimitar'] }))).toMatch(/^fight-/);
    });
});

describe('bones are buried at the spots that drop big ones', () => {
    test('bloodveld and kurask fights bury bones', () => {
        for (const plan of [vannaka, chaeldar]) {
            const params = (name: string) => plan.phases.find(p => p.name === name)?.params;
            for (const name of ['fight-bloodveld-attack', 'fight-kurask-attack']) {
                const p = params(name);
                if (p) expect(p, name).toMatchObject({ buryBones: true });
            }
        }
        expect(spotOfKey('bloodveld').bones).toBe(true);
        expect(spotOfKey('kurask').bones).toBe(true);
        expect(chaeldar.phases.find(p => p.name === 'fight-kurask-attack')?.params).toMatchObject({ buryBones: true });
        expect(vannaka.phases.find(p => p.name === 'fight-bloodveld-attack')?.params).toMatchObject({
            buryBones: true,
        });
    });
});

describe('slayer plans: after a lost fight', () => {
    const edgeville: [number, number] = [3094, 3492];
    const lostFight = { phase: 'fight-hill-giants-attack', status: 'failed' as const, code: 'losing-fight' };
    /** One lost fight, latched, with the bot out of combat at the Edgeville bank. */
    const hurt = { task: 'Hill Giants', at: edgeville, fish: 10, hp: [30, 100] as [number, number] };
    const once = { 'slayer-lost': 1, 'slayer-lost-hill-giants': 1 };

    test('the lost fight is latched, then counted for its monster', () => {
        expect(chosen(vannaka, view({ ...hurt, last: lostFight }))).toBe('slayer-lost');
        expect(chosen(vannaka, view({ ...hurt, last: { phase: 'slayer-lost', status: 'done' } }))).toBe(
            'slayer-lost-hill-giants',
        );
        // A finish or defend fight counts too; the flee's own `losing-fight` (a walk) does not.
        expect(chosen(vannaka, view({ ...hurt, last: { ...lostFight, phase: 'finish-hill-giants-attack' } }))).toBe(
            'slayer-lost',
        );
        expect(chosen(vannaka, view({ ...hurt, last: { ...lostFight, phase: 'flee-edgeville-bank' } }))).not.toBe(
            'slayer-lost',
        );
    });

    test('with fish left it rests to near full HP, refills, and only then fights again', () => {
        // Out of the fight, hurt: not back to the fight though the pack still holds fish.
        expect(chosen(vannaka, view({ ...hurt, ran: once }))).toBe('rest-lost');
        expect(phaseOf(vannaka, 'rest-lost').params).toMatchObject({ ticks: 300 });
        // The rest ran (or HP is high): the bank is next, to the full kit rather than the fish in hand.
        const rested = { phase: 'rest-lost', status: 'done' as const };
        const restedOnce = { ...once, 'rest-lost': 1 };
        expect(chosen(vannaka, view({ ...hurt, ran: restedOnce, last: rested }))).toBe('refill-edgeville-bank');
        // Once per recovery, whatever HP the rest reached: a second loss rests again.
        expect(chosen(vannaka, view({ ...hurt, ran: { ...restedOnce, 'slayer-lost': 2 } }))).toBe('rest-lost');
        // With no fish in the pack there is nothing to rest on: straight to the bank.
        expect(chosen(vannaka, view({ ...hurt, fish: 0, ran: once }))).toBe('refill-edgeville-bank');
        expect(chosen(vannaka, view({ ...hurt, hp: [95, 100], ran: once }))).toBe('refill-edgeville-bank');
        const refill = phaseOf(vannaka, 'refill-edgeville-bank').params as { withdraw: Record<string, unknown>[] };
        expect(refill.withdraw[0]).toMatchObject({ item: 'Shark', upTo: true });
        expect(refill as unknown).toEqual(phaseOf(vannaka, 'restock-edgeville-bank').params);
        // The refill done, the latch clears and the fight is taken again.
        const done = { phase: 'refill-edgeville-bank', status: 'done' as const };
        expect(chosen(vannaka, view({ ...hurt, hp: [95, 100], ran: once, last: done }))).toBe('slayer-recovered');
        expect(
            chosen(vannaka, view({ ...hurt, hp: [95, 100], ran: { ...once, 'slayer-recovered': 1 }, last: done })),
        ).toBe('fight-hill-giants');
    });

    test('still hit at the bank after the flee: it does not flee again, the finish fight takes the attacker on', () => {
        const hit = { ...hurt, fighting: 'Hill giant', ran: once };
        // Before the flee has run: flee.
        expect(chosen(vannaka, view(hit))).toBe('flee-edgeville-bank');
        // The flee ended and it is still in combat: latched once, then not fled again.
        const fled = { ...hit, last: { phase: 'flee-edgeville-bank', status: 'done' as const } };
        expect(chosen(vannaka, view(fled))).toBe('slayer-fled');
        const latched = { ...hit, ran: { ...once, 'slayer-fled': 1 } };
        expect(mustFlee(view(latched))).toBe(false);
        expect(chosen(vannaka, view(latched))).toBe('finish-hill-giants');
        // Out of combat afterwards: the rest and the refill go on.
        expect(chosen(vannaka, view({ ...hurt, ran: { ...once, 'slayer-fled': 1 } }))).toBe('rest-lost');
        // A new loss is a new recovery with a new flee.
        expect(chosen(vannaka, view({ ...latched, ran: { ...latched.ran, 'slayer-lost': 2 } }))).toBe(
            'flee-edgeville-bank',
        );
        // Not once the recovery is over.
        expect(chosen(vannaka, view({ ...hit, ran: { ...once, 'slayer-recovered': 1 } }))).toBe('fight-hill-giants');
    });

    test('an attacker no finish fight can take on keeps the flee going, and the rest ends when one arrives', () => {
        const fled = { phase: 'flee-edgeville-bank', status: 'done' as const };
        // Something else than the task's monster on the bot: not latched, so the flee is chosen again.
        expect(chosen(vannaka, view({ ...hurt, fighting: 'Zombie', ran: once, last: fled }))).toBe(
            'flee-edgeville-bank',
        );
        const rest = phaseOf(vannaka, 'rest-lost');
        expect(rest.until?.(view({ ...hurt, hp: [30, 100], ran: once }))).toBe(false);
        expect(rest.until?.(view({ ...hurt, hp: [30, 100], fighting: 'Zombie', ran: once }))).toBe(true);
    });

    test('a plan that cannot reroll (Turael) keeps the recovery only: no loss count, never parked', () => {
        expect(turael.phases.some(p => p.name.startsWith('slayer-lost-') || p.name.startsWith('reroll-lost-'))).toBe(
            false,
        );
        const tower = { task: 'Bloodveld', pip: true, at: [3512, 3480] as [number, number], fish: 20 };
        expect(chosenRaw(turael, view({ ...tower, ran: { 'slayer-lost': 2, 'slayer-recovered': 2 } }))).not.toBe(
            undefined,
        );
    });

    test('a refill that fails ends the recovery, and twice in a row ends the plan', () => {
        const failed = { phase: 'refill-edgeville-bank', status: 'failed' as const };
        expect(chosen(vannaka, view({ ...hurt, hp: [95, 100], ran: once, last: failed }))).toBe('slayer-recovered');
        const refill = phaseOf(vannaka, 'refill-edgeville-bank');
        expect(refill.onFail).toBe('continue');
        expect(refill.maxFails).toBe(2);
    });

    test('a bank known to hold no fish does not hold the bot in recovery', () => {
        expect(chosen(vannaka, view({ ...hurt, hp: [95, 100], bankFish: 0, ran: once }))).toBe('slayer-recovered');
    });

    test('a ladder spot is left before the rest and refill', () => {
        const dungeon: [number, number] = [3050, 9570];
        const ice = {
            task: 'Ice Giants',
            at: dungeon,
            fish: 10,
            ran: { 'slayer-lost': 1, 'slayer-lost-ice-giants': 1 },
        };
        expect(chosen(vannaka, view(ice))).toBe('leave-ice-dungeon');
    });

    test('a second loss against the same monster parks the task: rerolled, not fought again', () => {
        const twice = { ...hurt, hp: [100, 100] as [number, number], ran: { ...once, 'slayer-recovered': 1 } };
        // One loss: fought again.
        expect(chosen(vannaka, view(twice))).toBe('fight-hill-giants');
        const second = { ...twice, ran: { 'slayer-lost': 2, 'slayer-lost-hill-giants': 2, 'slayer-recovered': 2 } };
        expect(chosen(vannaka, view(second))).toBe('reroll-lost-hill-giants');
        expect(phaseOf(vannaka, 'reroll-lost-hill-giants').params).toMatchObject({ master: 'Turael', reroll: true });
        // The reroll answered it: the next task of that monster gets two more losses.
        expect(chosen(vannaka, view({ ...second, ran: { ...second.ran, 'reroll-lost-hill-giants': 1 } }))).toBe(
            'fight-hill-giants',
        );
        // A Turael kind cannot be rerolled: no loss-reroll phase for it.
        expect(vannaka.phases.some(p => p.name === 'reroll-lost-cows')).toBe(false);
        // A plan with no reroll never rerolls a loss.
        const noReroll = slayerPhases({ master: 'Vannaka', spots: VANNAKA_SPOTS, reroll: false });
        expect(noReroll.some(p => p.name === 'reroll-lost-hill-giants')).toBe(false);
    });

    test('Chaeldar: the Tower bloodveld lost twice is rerolled; the flee ends at a bank', () => {
        const tower = {
            task: 'Bloodveld',
            pip: true,
            at: [3512, 3480] as [number, number],
            fish: 20,
            ran: { 'slayer-lost': 1 },
        };
        expect(
            chosen(
                chaeldar,
                view({ ...tower, fighting: 'Bloodveld', ran: { ...tower.ran, 'slayer-lost-bloodveld': 1 } }),
            ),
        ).toBe('flee-canifis-bank');
        expect(phaseOf(chaeldar, 'flee-canifis-bank').params).toMatchObject({ flee: true });
    });
});

const flickOf = (plan: PlanDef, name: string) => phaseOf(plan, name).params as { flick?: string; prayers?: string[] };

/** The phase the Tower bloodveld task picks with that many fish and prayer points. */
const bloodveldWith = (n: number, points: number) =>
    chosen(chaeldar, view({ task: 'Bloodveld', pip: true, at: [3420, 3563], level: 1, fish: n, prayer: { points } }));

describe('slayer plans: prayer flick', () => {
    const edgeville: [number, number] = [3094, 3492];

    test("a fight flicks the protection prayer of the monster's attack style when a point and the level are there", () => {
        const giants = { task: 'Hill Giants', at: edgeville, fighting: 'Hill giant' };
        // No prayer points: the plain fight, with no prayer named.
        expect(chosenRaw(vannaka, view(giants))).toBe('fight-hill-giants-attack');
        expect(flickOf(vannaka, 'fight-hill-giants-attack').flick).toBeUndefined();
        // With points: the flick variant, the prayer named as the only one (the drain holds only then).
        const on = view({ ...giants, prayer: { points: 40 } });
        expect(chosenRaw(vannaka, on)).toBe('fight-hill-giants-attack-flick');
        expect(flickOf(vannaka, 'fight-hill-giants-attack-flick')).toMatchObject({
            flick: 'Protect from Melee',
            prayers: ['Protect from Melee'],
        });
        // Below the prayer's level, the plain fight.
        expect(chosenRaw(vannaka, view({ ...giants, prayer: { points: 40, level: 42 } }))).toBe(
            'fight-hill-giants-attack',
        );
    });

    test('the Infernal Mage (a fire blast) gets Protect from Magic, every other monster Protect from Melee', () => {
        expect(flickOf(chaeldar, 'fight-infernal-mages-attack-flick')).toMatchObject({
            flick: 'Protect from Magic',
            prayers: ['Protect from Magic'],
        });
        for (const monster of ['bloodveld', 'banshees', 'pyrefiends', 'jellies', 'cockatrice'])
            expect(flickOf(chaeldar, `fight-${monster}-attack-flick`).flick).toBe('Protect from Melee');
        // Magic asks Prayer 37, melee 43: a bot at 40 flicks against the mage, and at 36 does not.
        const mage = { task: 'Infernal Mages', pip: true, at: [3440, 3560] as [number, number], level: 1 };
        expect(chosenRaw(chaeldar, view({ ...mage, prayer: { points: 5, level: 40 } }))).toMatch(/-flick$/);
        expect(chosenRaw(chaeldar, view({ ...mage, prayer: { points: 5, level: 36 } }))).not.toMatch(/-flick$/);
    });

    test('the specters hit through every prayer: never flicked, and their fish minimum stays', () => {
        expect(
            chaeldar.phases.some(p => p.name.startsWith('fight-aberrant-specters') && p.name.endsWith(FLICK_SUFFIX)),
        ).toBe(false);
        const specter = SPECTER_SPOTS[0]!;
        const prayed = view({ prayer: { points: 40 } });
        expect(minFood(specter, prayed)).toBe(14);
        const spot = {
            task: 'Aberrant Specters',
            pip: true,
            at: [3421, 3562] as [number, number],
            level: 1,
            combat: 115,
        };
        expect(chosenRaw(chaeldar, view({ ...spot, pack: pack(NOSE_PEG), fish: 20, prayer: { points: 40 } }))).toBe(
            'fight-aberrant-specters-attack',
        );
    });

    test('the finish and defend fights flick too, and a flicked fight needs fewer fish', () => {
        expect(flickOf(chaeldar, 'finish-bloodveld-attack-flick').flick).toBe('Protect from Melee');
        expect(flickOf(vannaka, 'defend-ice-giant-attack-flick').flick).toBe('Protect from Melee');
        // A HARD spot asks 7 fish minimum plain; flicked, half of that (4 at the least) ...
        const hellhounds = VANNAKA_SPOTS.find(sp => sp.key === 'hellhounds')!;
        expect(minFood(hellhounds, view())).toBe(7);
        expect(minFood(hellhounds, view({ prayer: { points: 5 } }))).toBe(4);
        // ... but not a quest spot's (the Tower's way out is made on that buffer): the bloodveld keep 7.
        expect(bloodveldWith(6, 5)).not.toMatch(/^fight-bloodveld/);
        expect(bloodveldWith(7, 5)).toMatch(/^fight-bloodveld/);
    });

    test('the park latch sees a flicked fight that reached nothing', () => {
        const flicked = { phase: 'fight-moss-giant-attack-flick', status: 'failed' as const, code: 'nothing-reached' };
        expect(chosen(vannaka, view({ task: 'Moss Giant', at: edgeville, last: flicked }))).toBe('slayer-park');
    });
});

describe('slayer plans: herb loot', () => {
    test('the monsters that drop herbs and secondaries loot them, from their own kills', () => {
        const loot = (plan: PlanDef, name: string) => (phaseOf(plan, name).params as { loot: string[] }).loot;
        expect(loot(chaeldar, 'fight-aberrant-specters-attack')).toEqual(['Herb']);
        expect(loot(chaeldar, 'fight-kurask-attack-flick')).toEqual(['Herb', 'Limpwurt root', 'White berries']);
        expect(loot(chaeldar, 'fight-cave-crawlers-attack')).toContain('Snape grass');
        expect(loot(chaeldar, 'fight-cockatrice-attack')).toEqual(['Herb']);
        expect(loot(chaeldar, 'fight-bloodveld-attack')).toEqual([]);
        expect(loot(chaeldar, 'fight-hellhounds-attack')).toEqual([]);
        // Not kept through a restock: banked with the bones and gems.
        const withdraw = JSON.stringify(phaseOf(chaeldar, 'restock-canifis-bank').params);
        expect(withdraw).not.toContain('Herb');
    });
});

describe('slayer plans: time spent not fighting', () => {
    const edgeville: [number, number] = [3094, 3492];

    test('a spot whose run reached nothing is left: the task is rerolled, not retried (a Turael kind keeps its retries)', () => {
        const mossGiant = { task: 'Moss Giant', at: edgeville };
        expect(chosen(vannaka, view(mossGiant))).toBe('fight-moss-giant');
        // The failed run is latched at once (a one-tick wait), then the task goes back to Turael.
        expect(chosen(vannaka, view({ ...mossGiant, last: reachedNothing('moss-giant') }))).toBe('slayer-park');
        const latched = { ...mossGiant, ran: { 'slayer-park': 1 } };
        expect(chosen(vannaka, view({ ...latched, last: { phase: 'slayer-park', status: 'done' } }))).toBe(
            'reroll-parked',
        );
        // The same failure with kills or XP in it carries no code: retried as before.
        expect(
            chosen(vannaka, view({ ...mossGiant, last: { phase: 'fight-moss-giant-attack', status: 'failed' } })),
        ).toBe('fight-moss-giant');
        expect(chosen(vannaka, view({ task: 'Cows', at: edgeville, last: reachedNothing('cows') }))).toBe('fight-cows');
        // It fails the plan for no spot with a respawn wait only when the task cannot be rerolled (the old rule).
        const fight = phaseOf(vannaka, 'fight-moss-giant-attack').onFail as (r: TaskResult) => string;
        const none = {
            ...failure(),
            code: 'nothing-reached',
            reason: 'no free reachable x',
            xpGained: {},
        } as TaskResult;
        expect(fight(none)).toBe('retry');
        // A plan with no reroll behaves as before: such a run fails the plan, and nothing is latched.
        const noReroll = slayerPhases({ master: 'Vannaka', spots: VANNAKA_SPOTS, reroll: false });
        const old = noReroll.find(p => p.name === 'fight-hill-giants-attack')!.onFail as (r: TaskResult) => string;
        expect(old(none)).toBe('fail');
        const rerolled = phaseOf(vannaka, 'fight-hill-giants-attack').onFail as (r: TaskResult) => string;
        expect(rerolled(none)).toBe('retry');
        expect(noReroll.some(p => p.name === 'reroll-parked')).toBe(false);
        expect(noReroll.some(p => p.name === 'slayer-park')).toBe(false);
    });

    test('a park outlives the phases between the empty run and the reroll: a ladder spot, a restock', () => {
        // Ice giants: a ladder spot. The empty run inside the dungeon is latched, the way out is taken, and the bot is not sent back in.
        const dungeon: [number, number] = [3050, 9570];
        const ice = { task: 'Ice Giants', at: dungeon, ran: { 'slayer-park': 1 } };
        expect(chosen(vannaka, view({ task: 'Ice Giants', at: dungeon, last: reachedNothing('ice-giants') }))).toBe(
            'slayer-park',
        );
        const out = chosen(vannaka, view({ ...ice, last: { phase: 'slayer-park', status: 'done' } }));
        expect(out).toBe('leave-ice-dungeon');
        // On the surface after the leave (the last run is now the ladder): the reroll, not the entrance.
        const top: [number, number] = [3015, 3335];
        const left = { phase: 'leave-ice-dungeon', status: 'done' as const };
        expect(chosen(vannaka, view({ ...ice, at: top, last: left }))).toBe('reroll-parked');
        // Short of fish: the restock runs between, and the park still stands afterwards.
        const afterLeave = { ...ice, at: top, fish: 1, last: left };
        expect(chosen(vannaka, view(afterLeave))).toMatch(/^restock-/);
        expect(
            chosen(vannaka, view({ ...afterLeave, fish: 10, last: { phase: 'restock-draynor-bank', status: 'done' } })),
        ).toBe('reroll-parked');
        // The reroll answered it: a new task of the same kind is fought again.
        expect(chosen(vannaka, view({ ...ice, at: top, ran: { 'slayer-park': 1, 'reroll-parked': 1 } }))).toBe(
            'enter-ice-dungeon',
        );
        // A reroll for another reason (a task with no spot) does not answer a park.
        expect(chosen(vannaka, view({ ...ice, at: top, ran: { 'slayer-park': 1, reroll: 3 } }))).toBe('reroll-parked');
    });

    test('the Tower is tried at the barrier before the walk and talk to Drezel', () => {
        const site: [number, number] = [3094, 3492];
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true, at: site }))).toBe('tower-barrier');
        const refused = { task: 'Bloodveld', pip: true, at: site, ran: { 'tower-barrier': 1 } };
        expect(chosen(vannaka, view({ ...refused, last: { phase: 'tower-barrier', status: 'failed' } }))).toBe(
            'tower-drezel',
        );
    });

    test('Chaeldar: a live task is restocked at the bank nearest the bot, Zanaris only from inside it', () => {
        const staff = 'Dramen staff';
        const kit = { gem: true, checked: true, combat: 126, slayer: 90, pip: true, pack: [staff], fish: 2 };
        const falador: [number, number] = [2930, 3380];
        expect(chosen(chaeldar, view({ ...kit, task: 'Bloodveld', at: falador }))).toBe('restock-falador-west-bank');
        // No task: the Zanaris bank is by her, on the way to the errand.
        expect(chosen(chaeldar, view({ ...kit, task: null, at: falador }))).toBe('wield-dramen');
        expect(chosen(chaeldar, view({ ...kit, task: 'Bloodveld', at: [3212, 9553] }))).toBe('restock-zanaris-bank');
    });

    test('a hard monster still on the bot at the fish buffer is fought out before the restock walk', () => {
        const inTower = {
            task: 'Bloodveld',
            pip: true,
            at: [3418, 3562] as [number, number],
            level: 1,
            fighting: 'Bloodveld',
        };
        expect(chosen(vannaka, view({ ...inTower, fish: 20 }))).toBe('fight-bloodveld');
        expect(chosen(vannaka, view({ ...inTower, fish: 5 }))).toBe('finish-bloodveld');
        // With no fish left the flee phase runs instead.
        expect(chosen(vannaka, view({ ...inTower, fish: 0 }))).toMatch(/^flee-/);
        // Out of combat: the restock.
        expect(chosen(vannaka, view({ ...inTower, fighting: undefined, fish: 5 }))).toBe('restock-canifis-bank');
    });
});

describe('counts, not the last run, decide the Tower talk and the checks', () => {
    const site: [number, number] = [3094, 3492];
    test('Drezel is talked to after a refusal even if another phase ran in between', () => {
        const refused = { task: 'Bloodveld', pip: true, at: site, ran: { 'tower-barrier': 1 } };
        expect(chosen(vannaka, view({ ...refused, last: { phase: 'restock-edgeville-bank', status: 'done' } }))).toBe(
            'tower-drezel',
        );
        // Not when a pass was followed by the exit (the bot is back out, stage 61), nor once the talk ran.
        expect(chosen(vannaka, view({ ...refused, ran: { 'tower-barrier': 1, 'morytania-climb': 1 } }))).toBe(
            'tower-barrier',
        );
        expect(chosen(vannaka, view({ ...refused, ran: { 'tower-barrier': 1, 'tower-drezel': 1 } }))).toBe(
            'tower-barrier',
        );
    });
    test('a second lost task in the same run is checked again', () => {
        const lost = {
            task: undefined,
            gem: true,
            checked: true,
            last: { phase: 'slayer-assign', status: 'failed' as const, code: 'task-active' },
        };
        expect(chosen(vannaka, view(lost))).toBe('slayer-check');
        expect(
            chosen(vannaka, view({ ...lost, last: { phase: 'restock-edgeville-bank', status: 'done' } })),
        ).toBeUndefined();
    });
});

describe('the finish fights leave with fish in the pack', () => {
    test('a long fight ends at the fish floor, and does not start at it', () => {
        const inTower = {
            task: 'Bloodveld',
            pip: true,
            at: [3418, 3562] as [number, number],
            level: 1,
            fighting: 'Bloodveld',
        };
        const until = phaseOf(vannaka, 'finish-bloodveld-attack').until!;
        expect(until(view({ ...inTower, fish: 3 }))).toBe(false);
        expect(until(view({ ...inTower, fish: 1 }))).toBe(true);
        expect(chosen(vannaka, view({ ...inTower, fish: 5 }))).toBe('finish-bloodveld');
        expect(chosen(vannaka, view({ ...inTower, fish: 1 }))).not.toBe('finish-bloodveld');
    });
});

// ---- slayer-chaeldar

describe('slayer-chaeldar: Zanaris, the Dramen staff and her task list', () => {
    const lumbridge: [number, number] = [3222, 3218];
    const shed: [number, number] = [3202, 3173];
    const zanaris: [number, number] = [3212, 9553];
    const ready = { at: lumbridge, combat: 101, slayer: 70, gem: true, checked: true };
    const bareStaff = 'Dramen staff';
    const sword = 'Rune scimitar';

    test('the plan: Lost City and combat 70 are required, a Dramen staff is the kit, the master is Chaeldar', () => {
        const reqs = chaeldar.requires!;
        expect(Object.keys(reqs)).toContain('Lost City done');
        expect(reqs['Lost City done']!(view({ lostCity: false }))).toBe(false);
        expect(reqs['Lost City done']!(view({ lostCity: true }))).toBe(true);
        expect(reqs['combat level 70+']!(view({ combat: 69 }))).toBe(false);
        expect(reqs['combat level 70+']!(view({ combat: 70 }))).toBe(true);
        expect(chaeldar.kit).toEqual([{ item: 'Dramen staff' }]);
        expect(phaseOf(chaeldar, 'slayer-assign').params).toMatchObject({ master: 'Chaeldar' });
        expect(phaseOf(chaeldar, 'slayer-gem').params).toMatchObject({
            npc: 'Chaeldar',
            at: { x: 3212, z: 9551 },
        });
    });

    test('with no task the staff is wielded before the walk to Zanaris, then the task is asked', () => {
        const noTask = { ...ready, task: null as null, pack: [bareStaff, sword] };
        expect(chosen(chaeldar, view(noTask))).toBe('wield-dramen');
        // Worn (the pack holds the sword it displaced): nothing more to do before the walk.
        expect(chosen(chaeldar, view({ ...noTask, worn: [bareStaff], pack: [sword] }))).toBe('slayer-assign');
        // The bot is in Zanaris already with the staff worn: it asks, it does not wield again.
        expect(chosen(chaeldar, view({ ...noTask, at: zanaris, worn: [bareStaff], pack: [sword] }))).toBe(
            'slayer-assign',
        );
        // No staff held at all (a lost one): the plan cannot wield it and asks anyway; `kit` fetched it at the start.
        expect(chosen(chaeldar, view({ ...noTask, pack: [sword] }))).toBe('slayer-assign');
    });

    test('a restock at the Zanaris bank also wears the staff first, and fish are taken there', () => {
        const low = { ...ready, task: null as null, fish: 0, bankFish: 50, pack: [bareStaff, sword] };
        expect(chosen(chaeldar, view(low))).toBe('wield-dramen');
        expect(chosen(chaeldar, view({ ...low, worn: [bareStaff], pack: [sword] }))).toBe('restock-zanaris-bank');
        const take = (phaseOf(chaeldar, 'restock-zanaris-bank').params as { withdraw: { count: number }[] })
            .withdraw[0]!.count;
        expect(take).toBe(24);
    });

    test('in Zanaris with nothing due the bot walks out by the ladder first, staff still on; outside, its weapon goes back', () => {
        const fighting = { ...ready, task: 'Pyrefiends', worn: [bareStaff], pack: [sword], pip: true };
        expect(chosen(chaeldar, view({ ...fighting, at: zanaris }))).toBe('leave-zanaris');
        expect(phaseOf(chaeldar, 'leave-zanaris').params).toMatchObject({ to: { x: 3202, z: 3173 } });
        // Out (at the shed): the sword is wielded again before any fight.
        expect(chosen(chaeldar, view({ ...fighting, at: shed }))).toBe('regear-weapon');
        // With the sword back on and the staff in the pack nothing wields the staff for a fight task.
        expect(chosen(chaeldar, view({ ...fighting, at: shed, worn: [sword], pack: [bareStaff] }))).not.toBe(
            'wield-dramen',
        );
        // Never in Zanaris: the way out asks for the staff.
        expect(chosen(chaeldar, view({ ...fighting, at: zanaris, worn: [bareStaff], pack: [sword] }))).not.toBe(
            'regear-weapon',
        );
    });

    test('the staff is wielded only over a weapon the plan puts back; any other weapon ends the plan on its requirement', () => {
        const due = { ...ready, task: null, worn: [sword], pack: [bareStaff] };
        expect(chosen(chaeldar, view(due))).toBe('wield-dramen');
        expect(chosen(chaeldar, view({ ...due, worn: [] }))).toBe('wield-dramen');
        expect(chosen(chaeldar, view({ ...due, worn: ['Abyssal whip'] }))).not.toBe('wield-dramen');
        const req = chaeldar.requires![Object.keys(chaeldar.requires!).find(k => k.startsWith('a metal sword'))!]!;
        expect(req(view({ worn: [sword] }))).toBe(true);
        expect(req(view({ worn: [] }))).toBe(true);
        expect(req(view({ worn: [bareStaff] }))).toBe(true);
        expect(req(view({ worn: ['Abyssal whip'] }))).toBe(false);
    });

    test("the staff is kept through a restock and is not the bot's kit: the weapon put back is the sword", () => {
        const keep = (phaseOf(chaeldar, 'restock-zanaris-bank').params as { depositAllExcept: string[] })
            .depositAllExcept;
        expect(keep).toContain('Dramen staff');
        expect(keep).toContain('Rune scimitar');
        const equip = (phaseOf(chaeldar, 'regear-weapon-rune').params as { equip: string[] }).equip[0]!;
        expect(new RegExp(equip, 'i').test('Rune scimitar')).toBe(true);
        expect(new RegExp(equip, 'i').test('Dramen staff')).toBe(false);
        // The Vannaka plan never touches the staff.
        expect(vannaka.phases.some(p => p.name === 'wield-dramen' || p.name === 'leave-zanaris')).toBe(false);
    });

    test('gargoyles, nechryael and abyssal demons are not fought (live: 28 swordfish in 3 minutes on nechryael): rerolled at Turael', () => {
        const kit = { ...ready, at: [3094, 3492] as [number, number], pip: true, worn: [sword], pack: [bareStaff] };
        for (const task of ['Gargoyles', 'Nechryael', 'Abyssal Demons'])
            expect(chosen(chaeldar, view({ ...kit, task, slayer: 90, combat: 126 })), task).toBe('reroll');
        for (const k of ['nechryael', 'abyssal demons']) expect(ALL_SPOTS.some(sp => sp.key === k)).toBe(false);
    });

    test('black demons are behind the Dusty key, banked at Falador West; cave crawlers are the Fremennik dungeon at Seers', () => {
        expect(spotOfKey('black demons')).toMatchObject({
            item: 'Dusty key',
            bank: 'falador-west-bank',
            target: 'Black Demon',
        });
        expect(spotOfKey('cave crawlers')).toMatchObject({ bank: 'seers-village-bank', slayer: 10 });
        const base = { ...ready, combat: 120, at: [3094, 3492] as [number, number], worn: [sword], pack: [bareStaff] };
        expect(spotOfKey('black demons').minCombat).toBe(115);
        // Under the floor the task is rerolled.
        expect(chosen(chaeldar, view({ ...base, combat: 114, task: 'Black Demons', key: true }))).toBe('reroll');
        expect(chosen(chaeldar, view({ ...base, task: 'Black Demons', key: true }))).toMatch(/^fight-black-demons/);
        // Without the key the Jailer errand is due, as for the dragons.
        expect(chosen(chaeldar, view({ ...base, task: 'Black Demons', key: false }))).toMatch(/^key-/);
    });

    test('a task nobody can fight is rerolled; one of Turael own kinds with no spot (Kalphite) ends the plan', () => {
        const kit = { ...ready, at: [3094, 3492] as [number, number], pip: true, worn: [sword], pack: [bareStaff] };
        for (const task of [
            'Fire Giants',
            'Greater Demons',
            'Iron Dragons',
            'Steel Dragons',
            'Lesser Demons',
            'Trolls',
        ])
            expect(chosen(chaeldar, view({ ...kit, task })), task).toBe('reroll');
        const needs = Object.entries(slayerRequires({ master: 'Chaeldar', spots: chaeldar_spots(), reroll: true }, 70));
        const task = needs.find(([k]) => k.startsWith('a task with'))![1];
        // Kalphite has a spot (the lair) from combat 100: below it, or with no rope and none in the bank, the plan ends.
        expect(task(view({ ...kit, task: 'Kalphite', combat: 99, pack: [bareStaff, 'Rope', 'Shantay pass'] }))).toBe(
            false,
        );
        expect(task(view({ ...kit, task: 'Kalphite', combat: 101, bankFish: 60 }))).toBe(false);
        expect(task(view({ ...kit, task: 'Kalphite', combat: 101, pack: ['Rope', 'Shantay pass'] }))).toBe(true);
        expect(task(view({ ...kit, task: 'Greater Demons' }))).toBe(true);
    });

    describe('Kalphite: the lair under the desert, by a Rope on the tunnel entrance and a Shantay pass for the gate', () => {
        const kharid: [number, number] = [3270, 3167];
        const inLair: [number, number] = [3490, 9515];
        const base = {
            ...ready,
            task: 'Kalphite',
            combat: 105,
            worn: [sword],
            pack: [bareStaff, 'Rope', 'Shantay pass'] as string[],
            at: kharid,
        };
        const spot = spotOfKey('kalphite');

        test('the spot: workers (28) of the lair, conservative floor over the soldiers (85), banked at Al Kharid', () => {
            expect(spot).toMatchObject({
                target: 'Kalphite Worker',
                bank: 'al-kharid-bank',
                carry: ['Rope', 'Shantay pass'],
                area: { level: 2 },
            });
            expect(spot.minCombat).toBeGreaterThanOrEqual(100);
            expect(spot.ladder).toMatchObject({ name: 'kalphite-lair', down: { rope: 'Rope' }, footLevel: 2 });
            // The workers' spawns of the content (wiki/npcs/kalphite-worker.md) are inside the area.
            for (const [x, z] of [
                [3496, 9511],
                [3504, 9523],
                [3482, 9526],
            ] as const)
                expect(Math.max(Math.abs(x - spot.area.x), Math.abs(z - spot.area.z))).toBeLessThanOrEqual(
                    spot.area.radius,
                );
        });

        test('with the rope and the pass the way in is the rope on the entrance, then the climb; the walk plans the gate itself', () => {
            expect(chosen(chaeldar, view(base))).toBe('rope-kalphite-lair');
            expect(phaseOf(chaeldar, 'rope-kalphite-lair').params).toMatchObject({
                target: 'loc',
                name: '^Tunnel entrance$',
                use: { item: 'Rope' },
                at: { x: 3227, z: 3110, level: 0 },
            });
            expect(chosen(chaeldar, view({ ...base, last: { phase: 'rope-kalphite-lair', status: 'done' } }))).toBe(
                'enter-kalphite-lair',
            );
            // A rope the entrance refused (already attached): the climb goes on from there; a failed climb ropes again.
            expect(chosen(chaeldar, view({ ...base, last: { phase: 'rope-kalphite-lair', status: 'failed' } }))).toBe(
                'enter-kalphite-lair',
            );
            expect(chosen(chaeldar, view({ ...base, last: { phase: 'enter-kalphite-lair', status: 'failed' } }))).toBe(
                'rope-kalphite-lair',
            );
            expect(phaseOf(chaeldar, 'enter-kalphite-lair').params).toMatchObject({
                name: '^Tunnel entrance$',
                option: '^Climb-down$',
            });
        });

        test('past the gate the pass is gone and the bot goes on; at the entrance the rope is used', () => {
            const desert = { ...base, at: [3260, 3110] as [number, number], pack: [bareStaff, 'Rope'] };
            expect(chosen(chaeldar, view(desert))).toBe('rope-kalphite-lair');
            // No rope left (used; the entrance is still up): the climb.
            expect(
                chosen(
                    chaeldar,
                    view({ ...desert, pack: [bareStaff], last: { phase: 'rope-kalphite-lair', status: 'done' } }),
                ),
            ).toBe('enter-kalphite-lair');
        });

        test('a pack without the rope or the pass restocks at Al Kharid for them, with one of each withdrawn', () => {
            expect(chosen(chaeldar, view({ ...base, pack: [bareStaff, 'Rope'] }))).toBe('restock-al-kharid-bank');
            expect(chosen(chaeldar, view({ ...base, pack: [bareStaff, 'Shantay pass'] }))).toBe(
                'restock-al-kharid-bank',
            );
            // From Zanaris (task just given): the way to the bank comes first, the bank is the spot's.
            const params = phaseOf(chaeldar, 'restock-al-kharid-bank').params as {
                depositAllExcept: string[];
                withdraw: { item: string; count: number; upTo: boolean; fillTo?: { items: string[]; count: number } }[];
            };
            expect(params.depositAllExcept).toEqual(expect.arrayContaining(['Rope', 'Shantay pass']));
            expect(params.withdraw.slice(-2)).toEqual([
                { item: 'Rope', count: 1, upTo: true, fillTo: { items: ['Rope'], count: 1 } },
                { item: 'Shantay pass', count: 1, upTo: true, fillTo: { items: ['Shantay pass'], count: 1 } },
            ]);
            // A restock that failed (the bank has none) does not loop; the plan ends on its requirement.
            expect(
                chosen(
                    chaeldar,
                    view({ ...base, pack: [bareStaff], last: { phase: 'restock-al-kharid-bank', status: 'failed' } }),
                ),
            ).not.toBe('restock-al-kharid-bank');
            // The bank seen to hold none, and none in the pack: not fightable, so rerolling is impossible and nothing is chosen.
            const none = view({ ...base, pack: [bareStaff], bankFish: 60 });
            expect(chosen(chaeldar, none) ?? '').not.toMatch(/kalphite|al-kharid/);
            expect(
                chaeldar.requires![Object.keys(chaeldar.requires!).find(k => k.startsWith('a task with'))!]!(none),
            ).toBe(false);
            expect(
                chosen(
                    chaeldar,
                    view({ ...base, pack: [bareStaff], bankItems: { Rope: 2, 'Shantay pass': 2 }, bankFish: 60 }),
                ),
            ).toBe('restock-al-kharid-bank');
        });

        test('at the tunnel top or the lair exit with no rope the plan restocks for one; the gate landing counts as past the gate', () => {
            const top = { ...base, at: [3227, 3110] as [number, number], pack: [bareStaff], bankItems: { Rope: 2 } };
            expect(chosen(chaeldar, view(top))).toBe('restock-al-kharid-bank');
            expect(chosen(chaeldar, view({ ...top, at: [3226, 3108] }))).toBe('restock-al-kharid-bank');
            // The gate landing (3304,3115): past the gate, no pass needed, the rope is.
            const landing = { ...base, at: [3304, 3115] as [number, number], pack: [bareStaff, 'Rope'] };
            expect(chosen(chaeldar, view(landing))).toBe('rope-kalphite-lair');
            // A restock that finished does not repeat for an item the bank did not hold.
            expect(
                chosen(chaeldar, view({ ...top, last: { phase: 'restock-al-kharid-bank', status: 'done' } })),
            ).not.toBe('restock-al-kharid-bank');
        });

        test('inside the lair the workers are fought with neither item; leaving is by the lair rope, at the low fish or the end', () => {
            const inside = { ...base, at: inLair, level: 2, pack: [bareStaff] };
            expect(chosen(chaeldar, view(inside))).toBe('fight-kalphite');
            expect(phaseOf(chaeldar, 'fight-kalphite-attack').params).toMatchObject({
                target: 'Kalphite Worker',
                stopOnTaskComplete: true,
            });
            expect(chosen(chaeldar, view({ ...inside, task: null }))).toBe('leave-kalphite-lair');
            expect(chosen(chaeldar, view({ ...inside, fish: 2 }))).toBe('leave-kalphite-lair');
            expect(phaseOf(chaeldar, 'leave-kalphite-lair').params).toMatchObject({
                name: '^Rope$',
                option: '^Climb-up$',
                at: { x: 3483, z: 9509, level: 2 },
                escape: true,
            });
            expect(chosen(chaeldar, view({ ...inside, fish: 0, fighting: 'Kalphite Worker' }))).toBe(
                'flee-kalphite-lair',
            );
            expect(phaseOf(chaeldar, 'flee-kalphite-lair').params).toMatchObject({
                to: { x: 3483, z: 9509, level: 2 },
            });
            // The workers keep coming (a defend fight ran 3 minutes live and ate every fish): the rope is climbed in combat.
            expect(chosen(chaeldar, view({ ...inside, task: null, fighting: 'Kalphite Worker' }))).toBe(
                'leave-kalphite-lair',
            );
            expect(chaeldar.phases.some(p => p.name.startsWith('defend-kalphite'))).toBe(false);
        });

        test('combat 99 and under does not take the task: the plan ends on its requirement', () => {
            const low = view({ ...base, combat: 99 });
            expect(chosen(chaeldar, low) ?? '').not.toMatch(/kalphite/);
            expect(
                chaeldar.requires![Object.keys(chaeldar.requires!).find(k => k.startsWith('a task with'))!]!(low),
            ).toBe(false);
        });
    });

    test('every dungeon or tower spot leaves its fight below the fish buffer and restocks: the minimum is sized for the walk out', () => {
        const cases: [string, string, [number, number], number | undefined, number, string][] = [
            // task, spot spotKey, a tile in the area, floor, floor of the minimum, the bank restocked at
            ['Cave Crawlers', 'cave crawlers', [2788, 9996], undefined, 5, 'restock-seers-village-bank'],
            ['Black Demons', 'black demons', [2861, 9775], undefined, 10, 'restock-falador-west-bank'],
            ['Kalphite', 'kalphite', [3492, 9518], 2, 5, 'restock-al-kharid-bank'],
        ];
        for (const [task, spotKey, pos, level, min, restock] of cases) {
            const spot = spotOfKey(spotKey);
            expect(spot.food.min, spotKey).toBe(min);
            // Sized above the hard-spot floor (7) where the way out is hit or long; and a restock fills at least min + the buffer.
            expect(spot.food.take, spotKey).toBeGreaterThan(spot.food.min);
            const o = {
                ...ready,
                combat: 120,
                slayer: 90,
                pip: true,
                worn: [sword],
                pack: [bareStaff],
                key: true,
                task,
                at: pos,
                level,
            };
            const fight = chaeldar.phases.find(p => p.name.startsWith(`fight-${spotKey.replace(/\s+/g, '-')}-`))!;
            // At the minimum the fight goes on; one below it the fight's `until` holds and the plan restocks (or leaves the dungeon).
            expect(fight.until!(view({ ...o, fish: min })), `${spotKey} at ${min}`).toBe(false);
            expect(fight.until!(view({ ...o, fish: min - 1 })), `${spotKey} at ${min - 1}`).toBe(true);
            const next = chosen(chaeldar, view({ ...o, fish: min - 1, bankFish: 60 }));
            expect(next, spotKey).not.toMatch(/^fight-/);
            if (spot.ladder) expect(next, spotKey).toBe(`leave-${spot.ladder.name}`);
            else expect(next, spotKey).toBe(restock);
        }
    });

    test('the Slayer Tower spots restock at Canifis with 24 fish a trip, in both the Vannaka and the Chaeldar plan', () => {
        for (const k of ['bloodveld', 'infernal mages', 'aberrant specters']) {
            const s = spotOfKey(k);
            expect(s.bank, k).toBe('canifis-bank');
            expect(s.food.take, k).toBeGreaterThanOrEqual(24);
        }
        for (const plan of [vannaka, chaeldar]) {
            const p = phaseOf(plan, 'restock-canifis-bank').params as {
                area: { level: number };
                withdraw: { count: number }[];
            };
            expect(p.area.level).toBe(0);
            expect(p.withdraw[0]!.count).toBeGreaterThanOrEqual(24);
        }
    });

    test("the Tower's west edge (x 3409, the bloodveld area) is Morytania: low on fish there restocks at Canifis, not at the master bank", () => {
        const west = {
            ...ready,
            task: 'Bloodveld',
            pip: true,
            at: [3410, 3573] as [number, number],
            level: 1,
            fish: 5,
        };
        const worn = { worn: ['Rune scimitar'], pack: ['Dramen staff'] };
        expect(chosen(chaeldar, view({ ...west, ...worn, bankFish: 50 }))).toBe('restock-canifis-bank');
        expect(chosen(vannaka, view({ ...west, ...worn, bankFish: 50 }))).toBe('restock-canifis-bank');
        // South of the Tower, by the Paterdomus temple, x 3410 is still the Misthalin side.
        const temple = { ...west, at: [3410, 3490] as [number, number], level: 0 };
        expect(chosen(vannaka, view({ ...temple, ...worn, bankFish: 50 }))).not.toBe('restock-canifis-bank');
    });

    test('a death or a failed Zanaris walk is not special: the shared phases hold (death ends the plan)', () => {
        const fight = phaseOf(chaeldar, 'fight-pyrefiends-strength');
        expect(typeof fight.onFail).toBe('function');
        expect((fight.onFail as (r: TaskResult) => string)(failure(guardLabel('death')))).toBe('fail');
        expect(phaseOf(chaeldar, 'leave-zanaris').maxFails).toBe(3);
    });
});

/** The spots of Chaeldar's plan, as the plan holds them. */
function chaeldar_spots() {
    const names = new Set(
        chaeldar.phases
            .filter(p => p.name.startsWith('fight-'))
            .map(p => p.name.replace(/-(attack|strength|defence)$/, '')),
    );
    return ALL_SPOTS.filter(s => names.has(`fight-${s.key.replace(/\s+/g, '-')}`));
}

describe("slayer-chaeldar against the content's own list", () => {
    const hers = table('chaeldar_task_table');
    const herKeys = new Set(hers.map(r => key(r.task)));
    const herSpots = chaeldar_spots();

    test('every spot of the plan is a task she hands out, or one of Turael or the reroll (Turael list)', () => {
        const turaelTasks = new Set(table('turael_task_table').map(r => key(r.task)));
        for (const s of herSpots) expect(herKeys.has(s.key) || turaelTasks.has(s.key), s.key).toBe(true);
        // Her own-only spots are all in her table.
        for (const s of CHAELDAR_SPOTS) expect(herKeys.has(s.key), s.key).toBe(true);
    });

    test('her list is 30 tasks of 55-85 kills (the dragons 10-20), no Slayer level below the tasks she gives', () => {
        expect(hers.length).toBe(30);
        const slayerReq = levels('slayer_req.enum');
        for (const r of hers) expect(slayerReq.get(key(r.task)) ?? 0).toBeLessThanOrEqual(85);
        const text = read('slayer_tasks.dbrow');
        for (const row of ['chaeldar_gargoyles', 'chaeldar_nechryael', 'chaeldar_abyssaldemons'])
            expect(text).toMatch(new RegExp(`\\[${row}\\][^\\[]*min_amount,55[^\\[]*max_amount,85`));
    });

    test('the tasks the plan cannot fight are named: each is in her list with no spot, so it is rerolled (Kalphite, which Turael cannot take back, has its spot)', () => {
        const unsupported = [
            'gargoyles',
            'nechryael',
            'abyssal demons',
            'fire giants',
            'bronze dragons',
            'iron dragons',
            'steel dragons',
            'greater demons',
            'lesser demons',
            'trolls',
            'dagannoth',
            'elves',
            'shadow warriors',
        ];
        const spotKeys = new Set(herSpots.map(s => s.key));
        for (const k of unsupported) {
            expect(herKeys.has(k), `${k} is hers`).toBe(true);
            expect(spotKeys.has(k), `${k} has no spot`).toBe(false);
        }
        // Everything else she hands out has a spot.
        for (const k of herKeys) if (!unsupported.includes(k)) expect(spotKeys.has(k), `${k} has a spot`).toBe(true);
    });
});
