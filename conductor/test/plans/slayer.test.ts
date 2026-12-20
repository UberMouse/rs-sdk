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
    MELEE,
    slayerPhases,
    TOWER_SPOTS,
    TURAEL_KINDS,
    TURAEL_SPOTS,
    trainSkill,
    VANNAKA_SPOTS,
} from '../../lib/slayer-plan';
import type { TaskResult } from '../../lib/task';
import interact from '../../tasks/interact';
import vannaka from '../../plans/slayer-vannaka';
import turael from '../../plans/slayer-turael';

const FISH = ['Lobster', 'Swordfish', 'Salmon', 'Trout'];
const FOODS = FISH;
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
    checked?: boolean;
    /** Priest in Peril done. */
    pip?: boolean;
    /** In a fight, with this NPC beside the bot. */
    fighting?: string;
    /** Base levels of the melee skills (default 80 each). */
    levels?: { Attack?: number; Strength?: number; Defence?: number };
    /** Finished runs of phases, by name (default 0). */
    ran?: Record<string, number>;
    /** The previous phase run: its name and how it ended. */
    last?: { phase: string; status: 'done' | 'failed' };
}

/** A view with what the Slayer predicates read. */
function view(o: Opts = {}): PlanView {
    const task: SlayerTask | null | undefined =
        o.task === undefined
            ? undefined
            : o.task === null
              ? null
              : { name: o.task, key: slayerKey(o.task), count: 30, left: 30 };
    const held = (name: string) =>
        FISH[0] === name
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
            o.bankFish === undefined ? undefined : FISH.includes(item) ? (item === 'Lobster' ? o.bankFish : 0) : 0,
        x,
        z,
        within: (s: { x: number; z: number; radius?: number; level?: number }) =>
            (s.level ?? 0) === (o.level ?? 0) && Math.max(Math.abs(x - s.x), Math.abs(z - s.z)) <= (s.radius ?? 0),
        state: { player: { combat: { inCombat: o.fighting !== undefined } } },
        npcs: (name: string) => (name === o.fighting ? 1 : 0),
        runs: (name: string) => o.ran?.[name] ?? (name === 'slayer-check' && o.checked ? 1 : 0),
        level: (skill: string) => (o.levels as Record<string, number> | undefined)?.[skill] ?? 80,
        lastDone: (...names: string[]) =>
            o.last?.status === 'done' && (names.length === 0 || names.includes(o.last.phase)),
        lastFailed: (...names: string[]) =>
            o.last?.status === 'failed' && (names.length === 0 || names.includes(o.last.phase)),
        questDone: (id: string) => id === 'priestperil' && o.pip === true,
    } as unknown as PlanView;
}

/** The phase a plan runs in this state: the first whose `when` holds, as the runner chooses. */
const chosenRaw = (plan: PlanDef, v: PlanView): string | undefined => plan.phases.find(p => p.when?.(v) ?? true)?.name;
/** As `chosenRaw`, without the melee skill a fight phase is named for (the training choice has its own tests). */
const chosen = (plan: PlanDef, v: PlanView): string | undefined =>
    chosenRaw(plan, v)?.replace(/-(attack|strength|defence)$/, '');
const phaseOf = (plan: PlanDef, name: string): Phase => {
    const p = plan.phases.find(x => x.name === name);
    if (!p) throw new Error(`no phase ${name}`);
    return p;
};

const failure = (endedBy?: string) => ({ status: 'failed', reason: 'x', ...(endedBy && { endedBy }) }) as TaskResult;

const opened = (status: 'done' | 'failed') => ({ phase: 'morytania-open', status });

const floor = (k: string) => [...VANNAKA_SPOTS, ...TURAEL_SPOTS].find(sp => sp.key === k)!.minCombat;

describe('slayer-vannaka: choosing the phase', () => {
    test('a restart reads the gem once; with no gem it asks the master', () => {
        expect(chosen(vannaka, view({ task: undefined }))).toBe('slayer-check');
        expect(chosen(vannaka, view({ task: undefined, checked: true }))).toBeUndefined();
        expect(chosen(vannaka, view({ task: undefined, gem: false }))).toBe('slayer-assign');
        expect(chosen(vannaka, view({ task: null }))).toBe('slayer-assign');
    });

    test('a task with a spot is fought with fish, restocked at the spot bank without', () => {
        expect(chosen(vannaka, view({ task: 'Hill Giants' }))).toBe('fight-hill-giants');
        expect(chosen(vannaka, view({ task: 'Hill Giants', fish: 1 }))).toBe('restock-edgeville-bank');
        expect(chosen(vannaka, view({ task: 'Lesser Demons', fish: 3 }))).toBe('restock-falador-west-bank');
        expect(chosen(vannaka, view({ task: 'Moss Giant' }))).toBe('fight-moss-giant');
        expect(chosen(vannaka, view({ task: 'Lesser Demons' }))).toBe('fight-lesser-demons');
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

    test('a task behind the Dusty key is fought with it, rerolled without', () => {
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: true }))).toBe('fight-blue-dragons');
        expect(chosen(vannaka, view({ task: 'Blue Dragons', key: false }))).toBe('reroll');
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
        // Quest done (tab green, stage 60 or 61): Drezel's barrier talk first, once a run, then the barrier itself.
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true }))).toBe('tower-drezel');
        const talked = { 'tower-drezel': 1 };
        expect(chosen(vannaka, view({ task: 'Bloodveld', pip: true, ran: talked, at: [3440, 9895] }))).toBe(
            'tower-barrier',
        );
        // A crawling hand is Turael's own kind: with no quest it cannot be rerolled, and the plan ends.
        expect(chosen(vannaka, view({ task: 'Crawling Hands', pip: true }))).toBe('tower-drezel');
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

    test('a barrier that refused the bot (stage 60 only) is not tried again: out of the dungeon, then rerolled', () => {
        const dungeon: [number, number] = [3440, 9889];
        const refused = { task: 'Bloodveld', pip: true, at: dungeon, ran: { 'tower-drezel': 1, 'tower-barrier': 1 } };
        // Right after the failed pass-through, and in every later state with tries but no exit.
        const fail = { phase: 'tower-barrier', status: 'failed' as const };
        expect(chosen(vannaka, view({ ...refused, last: fail }))).toBe('leave-paterdomus');
        expect(chosen(vannaka, view({ ...refused, last: { phase: 'leave-paterdomus', status: 'done' } }))).toBe(
            'leave-paterdomus',
        );
        expect(chosen(vannaka, view({ ...refused, at: [3405, 3504] }))).toBe('reroll');
        // A Turael kind with no reroll: nothing fightable, the requirement ends the plan.
        const hands = view({ task: 'Crawling Hands', pip: true, ran: { 'tower-drezel': 1, 'tower-barrier': 1 } });
        expect(fails(turael, hands).join()).toMatch(/a task with a spot/);
        // A bot that went through once and came back out may try again (stage 61 stays).
        const again = view({
            task: 'Bloodveld',
            pip: true,
            ran: { 'tower-drezel': 1, 'tower-barrier': 1, 'morytania-climb': 1 },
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
        expect(chosen(vannaka, view({ task: 'Hill Giants', fighting: 'Hill giant' }))).toBe('fight-hill-giants');
        expect(phaseOf(vannaka, 'flee-edgeville-bank').params).toMatchObject({ flee: true });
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

describe('the spot tables against the content', () => {
    const vannakaTable = table('vannaka_task_table');
    const turaelTable = table('turael_task_table');

    test("every Vannaka spot is a task he hands out, every Turael spot one of Turael's", () => {
        const vk = new Set(vannakaTable.map(r => key(r.task)));
        const tk = new Set(turaelTable.map(r => key(r.task)));
        for (const s of VANNAKA_SPOTS) expect(vk.has(s.key)).toBe(true);
        for (const s of [...TURAEL_SPOTS, ...TOWER_SPOTS]) expect(tk.has(s.key) || vk.has(s.key)).toBe(true);
    });

    test("TURAEL_KINDS is Turael's table: the tasks he will not replace", () => {
        expect([...TURAEL_KINDS].sort()).toEqual(turaelTable.map(r => key(r.task)).sort());
    });

    test('a spot fights an NPC the task counts (the combat target matches the name exactly)', () => {
        const names = categoryNames();
        const byKey = new Map([...NAMES].map(([task, k]) => [k, task]));
        for (const s of [...VANNAKA_SPOTS, ...TURAEL_SPOTS, ...TOWER_SPOTS]) {
            const task = byKey.get(s.key);
            expect(task).toBeDefined();
            expect([...(names.get(task!) ?? [])]).toContain(s.target);
        }
    });

    test('one spot per task in the Slayer plans, banks and keys named', () => {
        const keys = [...VANNAKA_SPOTS, ...TURAEL_SPOTS, ...TOWER_SPOTS].map(s => s.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const s of VANNAKA_SPOTS) expect(TURAEL_KINDS).not.toContain(s.key);
    });
});
