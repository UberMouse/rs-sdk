// A visit to the bank: what is deposited, withdrawn and packed as the kit, in the order the bank task does it.
import { nearestBank } from '../lib/banks';
import { describe, type Intent, isIntent, type ItemSpec, pattern, tiers, toKeep, toFill, toTake } from '../lib/intents';
import { configId, objInfo } from '../lib/packs';
import { VIEW, re, same } from './acts';
import { locName, npcName, objName, placed } from './data';
import type { Game } from './game';
import type { Params } from './tasks';

export function visitBank(g: Game, p: Params): string | null {
    // As the task does: a booth or banker in view is used where the bot stands.
    const inView =
        placed('locs', g.at, VIEW).some(l => same(locName(l.name), 'Bank booth')) ||
        g.around().some(n => /banker/i.test(npcName(n.npc)));
    const stand = p.area ?? (inView ? g.at : nearestBank(g.at, g.account())?.stand);
    if (!stand) return 'preflight: no bank is reached from here';
    const why = g.walk({ x: stand.x, z: stand.z, level: stand.level ?? 0 }, p.area?.radius ?? 3);
    if (why) return why;
    g.shows = 'bank';
    const deposit = (o: string, n: number) => {
        g.bank.set(o, (g.bank.get(o) ?? 0) + n);
        g.take(o, n);
    };
    for (const d of p.deposit ?? []) {
        const o = g.heldLike(x => same(objName(x), d.item));
        if (!o || g.held.get(o)! < (d.count ?? 1)) return `preflight: too few ${d.item} to deposit`;
        deposit(o, d.count ?? g.held.get(o)!);
    }
    const keep = (p.depositAllExcept as ItemSpec[] | undefined)?.flatMap(k =>
        isIntent(k) ? (toKeep(k, g.stock()) ?? []) : String(k),
    );
    for (const [o, n] of keep ? [...g.held] : []) {
        if (keep!.some(k => same(k, objName(o)))) continue;
        deposit(o, n);
        // One name a tick, as the task does: the plan's goal, met half way, ends the run there.
        g.unfinished = [...g.held.keys()].some(h => !keep!.some(k => same(k, objName(h))));
        if (g.unfinished) return null;
    }
    const fetch = (is: (name: string, obj: string) => boolean, want: number): number => {
        const o = [...g.bank].filter(([b, n]) => n > 0 && is(objName(b), b)).sort((a, b) => b[1] - a[1])[0]?.[0];
        if (!o) return 0;
        const room = !objInfo(o)?.stackable ? g.free() : g.held.has(o) || g.free() > 0 ? Infinity : 0;
        const n = Math.max(0, Math.min(want, g.bank.get(o)!, room));
        if (n) g.give(o, n);
        g.bank.set(o, g.bank.get(o)! - n);
        return n;
    };
    const count = (is: (name: string) => boolean) => [...g.held].reduce((n, [o, k]) => n + (is(objName(o)) ? k : 0), 0);
    /** The best of a kind, when the bank has a better one than is held: a worse one in the pack is banked for it. */
    const fetchBest = (intent: Intent) => {
        const best = toTake(intent, g.stock());
        if (best === undefined) return;
        const kind = tiers({ best: intent.best });
        const worse = [...g.held].filter(([o]) => kind.includes(objName(o)));
        for (const [o, n] of worse) deposit(o, n);
        fetch(n => same(n, best), 1);
    };
    for (const w of p.withdraw ?? []) {
        if (isIntent(w)) {
            fetchBest(w);
            continue;
        }
        if (w.fill) {
            for (const { item, count: n } of toFill(w, g.stock())) fetch(name => same(name, item), n);
            continue;
        }
        const short = w.fillTo ? w.fillTo.count - count(n => w.fillTo.items.some((i: string) => same(i, n))) : Infinity;
        const mine = (n: string, o: string) => same(n, w.item) && (w.ids?.includes(configId('obj', o)) ?? true);
        const got = fetch(mine, Math.min(w.count, short));
        if (!w.upTo && got < w.count) return `bank holds too few ${w.item}`;
    }
    const kept = [
        ...(p.kit ?? []).map((k: { item: string | Intent }) => (isIntent(k.item) ? pattern(k.item) : re(k.item))),
        ...(p.keep ?? []).map(re),
    ];
    // Room is made one item at a time, never of what the kit itself or a phase keeps.
    const roomFor = (slots: number): boolean => {
        while (g.free() < slots) {
            const spare = g.heldLike(o => !kept.some(w => w.test(objName(o))));
            if (!spare) return false;
            deposit(spare, 1);
        }
        return true;
    };
    /** The slots `n` more of a banked item take: none when the bank holds none, or a stack of it is held. */
    const slotsFor = (is: (name: string) => boolean, n: number): number => {
        const obj = [...g.bank].find(([b, has]) => has > 0 && is(objName(b)))?.[0];
        if (!obj) return 0;
        return !objInfo(obj)?.stackable ? n : g.held.has(obj) ? 0 : 1;
    };
    for (const k of p.kit ?? []) {
        if (isIntent(k.item) && k.count > 1) {
            const takes = toFill({ fill: k.item, count: k.count }, g.stock());
            for (const { item, count: n } of takes) {
                const named = (name: string) => same(name, item);
                if (!roomFor(slotsFor(named, n))) return `kit: no room for ${item} x${n} and nothing to deposit`;
                fetch(named, n);
            }
            if (count(n => pattern(k.item).test(n)) < k.count && !(k.optional && !takes.length))
                return `kit: bank holds too few ${describe(k.item)}`;
            continue;
        }
        const best = isIntent(k.item) ? toTake(k.item, g.stock()) : undefined;
        if (isIntent(k.item) && best === undefined) {
            if (toKeep(k.item, g.stock()) || k.optional) continue;
            return `kit: no best ${k.item.best} in the bank`;
        }
        const is = (n: string) => (best === undefined ? re(k.item).test(n) : same(n, best));
        const short = (k.count ?? 1) - count(is) - g.worn.filter(o => is(objName(o))).length;
        if (short <= 0) continue;
        if (!roomFor(slotsFor(is, short))) return `kit: no room for ${k.item} x${short} and nothing to deposit`;
        const got = fetch(is, short);
        if (got < short && !(k.optional && got === 0)) return `kit: bank holds too few ${k.item}`;
    }
    return null;
}
