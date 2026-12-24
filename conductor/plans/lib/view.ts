// Predicate helpers the plans each re-declared: each is one plan variant copied exactly, so a plan swaps its local
// helper for the import with no change in behaviour. They read `v.state` as those plans did, not the view's own
// members (`v.x`, `v.within`, `v.said`, `v.lastDone`), whose edge cases differ; a partial PlanView mock with no
// `x` or `floor` still works. Where two plans' variants differ, each has its own name. No coordinate argument has a
// default: pass the floor where the plan's variant defaulted it (`near(v, x, z, r, 0)`).
import type { ItemSpec } from '@conductor/lib/intents';
import { inFight } from '@conductor/lib/interrupts';
import type { PhaseOptions, PlanView } from '@conductor/lib/plan';
import { facesListedPlayer } from '@conductor/lib/threat';
import { chebyshev } from '@conductor/lib/util';

/** The player's x; 0 with no player. */
export const px = (v: PlanView) => v.state.player?.worldX ?? 0;
/** The player's z; 0 with no player. */
export const pz = (v: PlanView) => v.state.player?.worldZ ?? 0;
/** The player's floor; 0 with no player. */
export const lvl = (v: PlanView) => v.state.player?.level ?? 0;

/** The quest tab shows the quest started (yellow), not done. */
export const started = (v: PlanView, id: string) => v.quest(id) === 'started';
/** The quest tab shows the quest started or done: fremennik-trials' and merlins-crystal's `started`. */
export const begun = (v: PlanView, id: string) => v.quest(id) !== 'none';

/** The player stands in the box x0..x1, z0..z1 (inclusive), on `level` when it is given. */
export const box = (v: PlanView, x0: number, x1: number, z0: number, z1: number, level?: number) =>
    (level === undefined || lvl(v) === level) && px(v) >= x0 && px(v) <= x1 && pz(v) >= z0 && pz(v) <= z1;
/**
 * The player is within `r` tiles (Chebyshev) of (x, z), on `level` when it is given. Reads 0, 0 with no player, as
 * px/pz do: for any real tile that is far, so false.
 */
export const near = (v: PlanView, x: number, z: number, r: number, level?: number) =>
    (level === undefined || lvl(v) === level) && chebyshev({ x: px(v), z: pz(v) }, { x, z }) <= r;
/**
 * The player is within `r` tiles (Chebyshev) of `c`, on `level` when it is given: false with no player, and a player
 * whose `level` is unset is on no floor.
 */
export const nearSpot = (v: PlanView, c: { x: number; z: number }, r: number, level?: number) => {
    const p = v.state.player;
    return !!p && (level === undefined || p.level === level) && chebyshev({ x: p.worldX, z: p.worldZ }, c) <= r;
};

/** At least one in the pack, `item` as `v.inv` takes it. */
export const has = (v: PlanView, item: ItemSpec) => v.inv(item) > 0;
/** An item of that obj id in the pack. */
export const hasId = (v: PlanView, id: number) => v.state.inventory.some(i => i.id === id);
/** Items in the pack whose name `re` matches, a stack counted as its size. */
export const count = (v: PlanView, re: RegExp) =>
    v.state.inventory.filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0);
/** Items of that obj id in the pack, a stack counted as its size. */
export const idCount = (v: PlanView, id: number) =>
    v.state.inventory.filter(i => i.id === id).reduce((a, i) => a + i.count, 0);
/** The summed pack counts of each of `names`. */
export const foodCount = (v: PlanView, names: readonly string[]) => names.reduce((n, f) => n + v.inv(f), 0);
/** Something worn whose name `re` matches. */
export const wears = (v: PlanView, re: RegExp) => v.state.equipment.some(i => re.test(i.name));

/** `re` matches one line of a recent dialog page. */
export const saidLine = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => d.text.some(t => re.test(t)));
/** `re` matches a recent dialog page with its lines joined by single spaces (text the client wraps). */
export const saidPage = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => re.test(d.text.join(' ')));
/** saidLine, else a game message. */
export const heard = (v: PlanView, re: RegExp) => saidLine(v, re) || v.state.gameMessages.some(m => re.test(m.text));
/** saidPage, else a game message. */
export const heardPage = (v: PlanView, re: RegExp) =>
    saidPage(v, re) || v.state.gameMessages.some(m => re.test(m.text));

/** The previous phase run was one of `names`, however it ended. Unknown names read false, not a throw. */
export const lastIs = (v: PlanView, ...names: string[]) => v.last !== null && names.includes(v.last.phase);
/** The previous phase run was `name` and ended done. An unknown name reads false, not a throw. */
export const lastDone = (v: PlanView, name: string) => v.last?.phase === name && v.last.status === 'done';
/** The phase was tried, done or failed; throws on an unknown name, as `v.runs` does. */
export const ran = (v: PlanView, name: string) => v.runs(name) > 0;

/** Ends of a shop run that say what the shelf has. A walk that failed or a shopkeeper out of view says nothing of it. */
const SHELF_ENDS: ReadonlySet<string> = new Set(['sold-out', 'unstocked', 'overstocked']);
/** A shop phase's `counts`: `v.count(name)` is how often its shelf was seen, bought from or found empty. */
export const seesShelf =
    (name: string): NonNullable<PhaseOptions['counts']> =>
    r =>
        r.status === 'done' || SHELF_ENDS.has(r.code ?? '') ? [name] : [];

/** Hit points as a fraction of the maximum; 0 with no player. */
export const hpFrac = (v: PlanView) => v.hp.current / Math.max(1, v.hp.max);
/** Attacked, or in a fight of its own (lib/interrupts.ts): not the client's flag, which outlasts the fight. */
export const inCombat = (v: PlanView) => inFight(v.state);
/** A dialog is open. */
export const dialogOpen = (v: PlanView) => v.state.dialog.isOpen;
/** An NPC nearby whose name `re` matches. */
export const nearNpc = (v: PlanView, re: RegExp) => v.state.nearbyNpcs.some(n => re.test(n.name));
/** A loc nearby whose name `re` matches. */
export const nearLoc = (v: PlanView, re: RegExp) => v.state.nearbyLocs.some(l => re.test(l.name));

/** The mainland's corner in Karamja's bounds: Rimmington and its shore. The island ends at x 2907 that far north. */
export const byRimmington = (v: PlanView): boolean => px(v) > 2910 && pz(v) >= 3189;
/** The Karamja surface, which only the ferry leaves eastward of: no walk or bank trip starts from it. */
export const onKaramja = (v: PlanView): boolean =>
    px(v) >= 2720 && px(v) <= 2970 && pz(v) >= 2870 && pz(v) < 3200 && !byRimmington(v);
/** The Karamja ferry one way, to Port Sarim or from it. */
export const FARE = 30;

/** An NPC whose name `re` matches is in a fight within `reach` tiles that is not another listed player's. */
export const fightsBot = (v: PlanView, re: RegExp, reach = 8) =>
    v.state.nearbyNpcs.some(
        n => re.test(n.name) && n.inCombat && n.distance <= reach && !facesListedPlayer(v.state, n),
    );
