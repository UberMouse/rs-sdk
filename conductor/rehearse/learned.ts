// What recorded runs came to, by task and params: the model's answer for an act no quest fact knows (a herb
// identified, a lever pulled) and for a task it does not play (mining). A run that moved the quest on in the tab is
// left out: that is the facts' to say.
import { canonical } from '../lib/util';
import { objInfo } from '../lib/packs';
import { isFood, near } from './data';
import type { Effect, Game, Learned } from './game';
import type { RecordedPhase, Snap } from './recorded';

const minus = (a: Record<string, number>, b: Record<string, number>) =>
    Object.fromEntries(Object.entries(a).flatMap(([o, n]) => (n > (b[o] ?? 0) ? [[o, n - (b[o] ?? 0)] as const] : [])));
const effectOf = (start: Snap, end: Snap): Omit<Effect, 'fails'> => ({
    // Food eaten on the way is no part of what the run is for.
    loses: Object.fromEntries(Object.entries(minus(start.held, end.held)).filter(([o]) => !isFood(o))),
    gains: minus(end.held, start.held),
    off: start.worn.filter(o => !end.worn.includes(o)),
    on: end.worn.filter(o => !start.worn.includes(o)),
    levels: minus(end.levels ?? {}, start.levels ?? {}),
    trains: end.xpSum > start.xpSum,
    xp: minus(end.xp, start.xp),
    ticks: Math.max(0, end.tick - start.tick),
    at: end.at,
    talks: end.talks,
    asks: end.asks,
    said: (end.said ?? []).filter(l => !start.said?.includes(l)),
});

/** Free pack slots. */
const room = (held: Record<string, number>) =>
    28 - Object.entries(held).reduce((n, [o, k]) => n + (objInfo(o)?.stackable ? 1 : k), 0);

/** How much further from where the bot stands than the nearest run's start another run's may be. */
const SLACK = 16;

/** The effects of `runs`, but for those of the plan run `except` (a check of that run must not answer itself). */
export function learn(runs: readonly RecordedPhase[], except?: string): Learned {
    const known = new Map<
        string,
        { from: Snap; effect: Effect; left: number; again: boolean; stages?: readonly number[] }[]
    >();
    for (const [i, r] of runs.entries()) {
        // What a search gave can land a tick later, on the walk after it.
        const next = runs[i + 1];
        const settled = r.task !== 'travel' && next?.task === 'travel' && next.run === r.run;
        const end = { ...r.ends.at(-1)!, ...(settled && { held: next.ends[0]!.held }) };
        if (r.run === except || r.status === 'killed' || r.start.tab !== end.tab) continue;
        const fails = r.status === 'done' ? null : r.reason;
        // A run that failed says something only when it left a dialog for the plan's next phase.
        if (fails && !end.talks) continue;
        const row = {
            from: r.start,
            effect: { ...effectOf(r.start, end), fails },
            left: room(end.held),
            again: r.unsettled,
            stages: r.stages,
        };
        for (const key of [`${r.task} ${canonical(r.params)}`, `${r.task} in ${r.phase}`])
            known.set(key, [...(known.get(key) ?? []), row]);
    }
    return (task: string, params: unknown, game: Game, phase?: string) => {
        // The phase's own older runs, when its params have changed since.
        const all = known.get(`${task} ${canonical(params)}`) ?? known.get(`${task} in ${phase}`) ?? [];
        const done = all.filter(r => !r.effect.fails);
        const rows = done.length ? done : all;
        const fits = rows.filter(
            ({ from, effect, left }) =>
                // Two items of the pack go together anywhere.
                (task === 'items' || from.at.level === game.at.level) &&
                // A run that filled its pack shows only what fitted: no guide to one with more room.
                (left > 0 || room(from.held) >= game.free()) &&
                Object.entries(effect.loses).every(([o, n]) => (game.held.get(o) ?? 0) >= n) &&
                effect.off.every(o => game.worn.includes(o)),
        );
        // A run that shows nothing ended before its effect, or missed: no guide where another shows one.
        const shows = ({ from, effect: e }: (typeof fits)[number]) =>
            [e.loses, e.gains, e.levels].some(b => Object.keys(b).length > 0) ||
            e.off.length + e.on.length > 0 ||
            e.talks ||
            e.at.level !== from.at.level ||
            near(e.at, from.at) > 0;
        const shown = fits.some(shows) ? fits.filter(shows) : fits;
        // One the plan ran again at once had not done what it was for.
        const can = shown.some(r => !r.again) ? shown.filter(r => !r.again) : shown;
        // The same act can lead elsewhere later in a quest (Holy Grail's whistle), so runs known to be of this stage come
        // first, then those of no known stage.
        const now = can.filter(r => r.stages?.includes(game.stage));
        const unread = can.filter(r => !r.stages);
        const staged = now.length ? now : unread.length ? unread : can;
        const apart = staged.map(c => near(c.from.at, game.at));
        const closest = Math.min(...apart);
        const nearest = staged.filter((_, i) => apart[i]! <= closest + SLACK);
        // The same act does another thing later in a quest: of the runs from here, those that held most nearly the same.
        const unlike = ({ from }: (typeof nearest)[number]) =>
            [...new Set([...Object.keys(from.held), ...game.held.keys()])]
                .filter(o => !isFood(o) && !objInfo(o)?.stackable)
                .reduce((n, o) => n + Math.abs((from.held[o] ?? 0) - (game.held.get(o) ?? 0)), 0);
        const least = Math.min(...nearest.map(unlike));
        const likest = nearest.filter(r => unlike(r) === least);
        return likest.length ? likest[Math.floor(game.rng() * likest.length)]!.effect : null;
    };
}
