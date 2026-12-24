// The library's `route-before-<leg>` saves: the account as the Iron Man route (conductor/routes/ironman.ts) brings it to a
// leg, and what another save holds more than that. A leg measured on a richer account (its errands banked, a level the
// route has not trained yet) measures less than the route will pay, so a figure names the save and its `--leg-diff`.
import type { RouteDef } from '../../lib/route';
import { QUESTS } from '../../lib/quests';
import { join } from 'node:path';
import { beforeLabel, savesLabelled } from './leg-saves';
import { decodeSave, saveProgress } from './save-file';
import { itemTotals, questStage, viewOfSave } from './save-view';

/** The library name of a leg's save. */
export const legSaveName = (leg: string): string => `route-${beforeLabel(leg)}`;

export interface LegDiff {
    /** `Magic 90 (66 there)`. */
    levels: string[];
    /** Coins held and banked, over the leg's. */
    coins: number;
    /** Items held, worn or banked beyond the leg's count. */
    items: string[];
    /** Quests further on than the leg's save has them. */
    quests: string[];
}

/** What `save` has more than `base`: levels, coins, items owned wherever they are, quest stages. */
export function legDiff(save: Uint8Array, base: Uint8Array): LegDiff {
    const [a, b] = [decodeSave(save), decodeSave(base)];
    const levels = Object.entries(a.levels)
        .filter(([skill, level]) => level > levelOf(b.levels, skill))
        .map(([skill, level]) => `${skill} ${level} (${levelOf(b.levels, skill)} there)`);
    const [mine, theirs] = [a, b].map(s => itemTotals(s.inventory, s.worn, s.bank)) as [
        Map<string, number>,
        Map<string, number>,
    ];
    const items = [...mine]
        .filter(([name, n]) => name !== 'Coins' && n > (theirs.get(name) ?? 0))
        .map(
            ([name, n]) =>
                `${n - (theirs.get(name) ?? 0)} ${name}${theirs.has(name) ? ` (${n} against ${theirs.get(name)})` : ''}`,
        )
        .sort((x, y) => x.replace(/^\d+ /, '').localeCompare(y.replace(/^\d+ /, '')));
    const quests = Object.keys(QUESTS).flatMap(id => {
        const [x, y] = [questStage(a.varps, id), questStage(b.varps, id)];
        return x.stage > y.stage ? [`${QUESTS[id]!.name} ${x.progress}, stage ${x.stage} (${y.stage} there)`] : [];
    });
    return { levels, coins: Math.max(0, (mine.get('Coins') ?? 0) - (theirs.get('Coins') ?? 0)), items, quests };
}

const levelOf = (levels: Record<string, number>, skill: string) => levels[skill] ?? (skill === 'Hitpoints' ? 10 : 1);

/** A diff as load.ts prints it: one line per kind, or that there is nothing. */
export function legDiffLines(d: LegDiff, leg: string): string[] {
    const lines = [
        ...(d.levels.length ? [`levels: ${d.levels.join(', ')}`] : []),
        ...(d.quests.length ? [`quests: ${d.quests.join('; ')}`] : []),
        ...(d.coins ? [`coins: ${d.coins} more`] : []),
        ...(d.items.length ? [`items: ${d.items.join(', ')}`] : []),
    ];
    return lines.length
        ? [`more than ${legSaveName(leg)}, so a figure measured from it must say so:`, ...lines.map(l => `  ${l}`)]
        : [`nothing more than ${legSaveName(leg)}`];
}

const runnable = (route: RouteDef) => route.legs.filter(l => l.skip === undefined).map(l => l.name);

/**
 * How a save sits in the route's order before `leg`: the legs before it whose goal the save has not met, and the legs
 * from it on whose goal it has. Both empty for a save the route itself would bring there. A goal that throws on the
 * save (one that hangs on something no save holds) is taken as unmet, as a route's own check takes it.
 */
export function routeFit(route: RouteDef, leg: string, save: Uint8Array): { missing: string[]; ahead: string[] } {
    const at = route.legs.findIndex(l => l.name === leg);
    if (at < 0) throw new Error(`no leg "${leg}" in route ${route.name}; legs: ${runnable(route).join(', ')}`);
    const view = viewOfSave(save);
    const met = route.legs.map(l => {
        try {
            return !!l.until(view);
        } catch {
            return false;
        }
    });
    const names = (want: boolean, inRange: (i: number) => boolean) =>
        route.legs.filter((l, i) => l.skip === undefined && inRange(i) && met[i] === want).map(l => l.name);
    return { missing: names(false, i => i < at), ahead: names(true, i => i >= at) };
}

/** The fit as a person reads it, one line, '' for a save that is as the route would bring it. */
export const fitLine = (leg: string, { missing, ahead }: { missing: string[]; ahead: string[] }): string =>
    [
        missing.length
            ? `goals of earlier legs it does not meet (a run from it starts with those; --from ${leg} does not): ${missing.join(', ')}`
            : '',
        ahead.length ? `goals from here on it meets already: ${ahead.join(', ')}` : '',
    ]
        .filter(Boolean)
        .join('; ');

/** Which of the route's legs the library (`names`) has a save for, and the `route-before-` saves of no leg it has. */
export function savedLegs(route: RouteDef, names: ReadonlySet<string>) {
    const legs = runnable(route).map(leg => ({ leg, saved: names.has(legSaveName(leg)) }));
    const known = new Set(route.legs.map(l => legSaveName(l.name)));
    return { legs, gone: [...names].filter(n => n.startsWith(legSaveName('')) && !known.has(n)) };
}

/** Why `load.ts --leg` has nothing to load: no such leg, or no save of it, with the nearest earlier leg that has one. */
export function noLegSave(route: RouteDef, leg: string, names: ReadonlySet<string>): string {
    const at = route.legs.findIndex(l => l.name === leg);
    if (at < 0) return `no leg "${leg}" in route ${route.name}; legs: ${runnable(route).join(', ')}`;
    const near = route.legs.slice(0, at).findLast(l => names.has(legSaveName(l.name)));
    return `no save was taken before leg "${leg}"${near ? `; the nearest earlier one is ${near.name}: load --leg ${near.name}` : ''}`;
}

/** The newest `before-<leg>` save in `dir` for each of the route's legs, null where the run left none. */
export const runLegSaves = (route: RouteDef, dir: string): { leg: string; file: string | null }[] =>
    runnable(route).map(leg => {
        const newest = savesLabelled(dir, beforeLabel(leg)).at(-1);
        return { leg, file: newest ? join(dir, newest) : null };
    });

/** A leg save's purpose: whose it is, when it was taken, and how it sat in the route that day. */
export function legPurpose(route: RouteDef, leg: string, bot: string, save: Uint8Array, note = ''): string {
    const fit = fitLine(leg, routeFit(route, leg, save));
    return [
        `Iron Man route, the account before leg ${leg}: ${bot} at tick ${saveProgress(save).playtime} of its life.`,
        note,
        fit ? `Against the route when added: ${fit}.` : 'As the route brought it when added.',
    ]
        .filter(Boolean)
        .join(' ');
}
