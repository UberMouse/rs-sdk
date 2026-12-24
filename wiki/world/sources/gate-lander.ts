// Where a bound run of the gate scan's walker (gate-walker.ts, Binding) puts the player, from the paths it kept
// (sources/gate-landings.ts asks it for each stand).
import { cmp, push } from '../util';
import { FLIP, NEGATE } from './conditions';
import { holds, implies, settle, type Completes, type Cond } from './gate-conditions';
import { rollOf, type Path } from './gate-paths';
import type { Binding, GateScanInput, LanderWorld, LandingOutcome } from './gate-types';
import { flat, gateWalker } from './gate-walker';
import type { Expr } from './runescript';
import type { Trigger } from './triggers';

const isVar = (e: Expr | undefined): boolean => e?.t === 'name' && e.name.startsWith('%') && e.args === null;

const isClock = (e: Expr | undefined): boolean => e?.t === 'name' && e.name === 'map_clock' && !e.args?.length;

/**
 * Whether `l op r`, taken `want` way, is a wait: a var compared with MAP_CLOCK, the world's tick (World.currentTick,
 * handlers/ServerOps.ts), which only grows, taken the way that holds once the clock passes the var. The scripts
 * keep the tick an obstacle in use frees so: `%barb_obstacle_pipe_used >= map_clock` refuses a player while
 * someone used the pipe a few ticks ago (skill_agility/scripts/barbarian_course.rs2:139, set to `map_clock + 4`
 * at :143), and so the Karamja dungeon pipes (areas/area_karamja/scripts/karam_dungeon.rs2:299, :329) and the
 * lumberyard fence (quests/quest_fluffs/scripts/quest_fluffs.rs2:131): waiting opens it.
 */
export function waits(l: Expr, op: string, r: Expr | undefined, want: boolean): boolean {
    const taken = want ? op : NEGATE[op];
    if (!taken) return false;
    const varFirst = isVar(l) && isClock(r) ? taken : isClock(l) && isVar(r) ? FLIP[taken] : undefined;
    return varFirst === '<' || varFirst === '<=';
}

/**
 * Whether a bound run's path needs nothing an account on a members world lacks, whatever its quests: it met no
 * requirement (`met`), took no roll and no side left unsettled, and pays and consumes nothing. A condition a
 * bound run can't read is on the path (Path.passed): a path past one needs nothing only when each is a wait
 * (waits), as any other (an npc nearby, areas/area_alkharid/scripts/shantay_pass.rs2:76) may be what lets the
 * player through.
 */
export function needsNothing(p: Path): boolean {
    const s = settle(p.conds, p.fare, p.taken);
    return (
        p.conds.every(c => c.k === 'free' || c.k === 'quest') &&
        [...(p.passed?.values() ?? [])].every(wait => wait) &&
        s.requires.every(r => r === 'members') &&
        !s.before.length
    );
}

/** The waits a bound run's path passed (Path.passed), sorted. */
export const waitsOf = (p: Path): string[] =>
    [...(p.passed ?? [])].flatMap(([text, wait]) => (wait ? [text] : [])).sort(cmp);

/** What a bound run's path that made the move does (LandingOutcome). */
export function landingOf(p: Path): LandingOutcome {
    const roll = rollOf(p);
    if (p.landing && 'tile' in p.landing)
        return {
            k: 'landing',
            ...p.landing,
            move: p.outer ?? p.move!.at,
            ...(p.untimed ? {} : { ticks: p.ticks ?? 0 }),
            ...(roll ? ('why' in roll ? { unrolled: roll.why } : { roll }) : {}),
        };
    if (p.opened) return { k: 'opens', at: p.opened };
    return { k: 'underived', why: p.landing?.why ?? `${p.move?.at} sets no position on this path` };
}

/** What a bound run's path that failed its roll does (LandingOutcome `fail`); nothing for one with no roll a row takes. */
export function fallOf(p: Path): LandingOutcome[] {
    const roll = rollOf(p);
    if (!roll || 'why' in roll) return [];
    if (p.untimed ?? p.unsure) return [{ k: 'fail', roll, why: (p.untimed ?? p.unsure)! }];
    if (p.landing && 'why' in p.landing) return [{ k: 'fail', roll, why: p.landing.why }];
    const tile = p.landing?.tile;
    return [{ k: 'fail', roll, ...(tile ? { tile } : {}), ticks: p.ticks ?? 0, damage: p.damage ?? flat(0) }];
}

/** The stage `set` holds of a quest: its `quest:<id>>=<n>`, or complete for `quest:<id>`. */
function stageIn(set: readonly string[], quest: string, completes: Completes): number | undefined {
    const stages = set.flatMap(r => {
        const m = r.match(/^quest:([a-z0-9_]+)(?:>=(\d+))?$/);
        return m?.[1] === quest ? [m[2] === undefined ? (completes.get(quest) ?? 0) : Number(m[2])] : [];
    });
    return stages.length ? Math.max(...stages) : undefined;
}

/**
 * Whether holding requirement `have` meets `need`: it implies it, or it is the same skill, quest points or
 * coins at least as high, or it consumes the obj `need` holds.
 */
function meets(completes: Completes, have: string, need: string): boolean {
    if (implies(completes, have, need)) return true;
    const [h, n] = [have, need].map(r => r.match(/^(skill:[a-z_]+|questpoints|coins):(\d+)$/));
    if (h && n && h[1] === n[1]) return Number(h[2]) >= Number(n[2]);
    const consumed = have.match(/^consume:([a-z0-9_]+):\d+$/);
    return consumed !== null && need === `item:${consumed[1]}:held`;
}

/**
 * Whether an account that meets requirement set `set` can take a path with these conditions: none of them
 * is a read condition taken the way that refuses the player what the set holds (`stat(mining) < 60` taken
 * true, `passing` giving it skill:mining:60 the other way, when the set holds skill:mining:60), and each
 * quest varp's comparisons hold at a stage the set reaches.
 */
export function consistent(
    conds: readonly Cond[],
    set: readonly string[],
    passing: ReadonlyMap<string, readonly string[]>,
    completes: Completes,
): boolean {
    const refuses = (c: Cond) =>
        c.k === 'free' && (passing.get(c.text) ?? []).some(r => set.some(h => meets(completes, h, r)));
    if (conds.some(refuses)) return false;
    const byVarp = new Map<string, Extract<Cond, { k: 'quest' }>[]>();
    for (const c of conds) if (c.k === 'quest' && c.ref.own) push(byVarp, c.ref.varp, c);
    return [...byVarp.values()].every(comps => {
        const { ref } = comps[0]!;
        const need = stageIn(set, ref.quest.id, completes);
        if (need === undefined) return true;
        const points = [need, ref.complete, ...comps.flatMap(c => [c.n - 1, c.n, c.n + 1])].filter(v => v >= need);
        return points.some(v => comps.every(c => holds(v, c.op, c.n)));
    });
}

/**
 * Runs a gate trigger for one placed loc and stand (Binding), and says what its move past the check does
 * there (LandingOutcome): one outcome per path that makes the scan's move `to`
 * (any move when undefined) and that an account meeting one of `requires` takes, and one per construct that
 * stopped the run.
 */
export function gateLander(
    input: GateScanInput,
    world: LanderWorld,
): (trigger: Trigger, binding: Binding, requires: readonly (readonly string[])[], to?: string) => LandingOutcome[] {
    return gateWalker(input, world).land;
}
