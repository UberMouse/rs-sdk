// What each catalog task does to the account and the world it stands in, given its name and params as a server is given clicks.
import { prayerIndex } from '../actions/prayer';
import { TELEPORTS, type TeleportName } from '../actions/teleport';
import { describe, isIntent, toWield } from '../lib/intents';
import { objInfo } from '../lib/packs';
import { isSlotName, WORN_SLOTS } from '../tasks/items';
import { type Live, type Did, VIEW, re, same, pat, opOf, beside, otherOf, slotOf } from './acts';
import { visitBank } from './bank';
import { allMoves, type At, locName, locs, near, npcName, objName, objNamed, objs, optionsOf, placed } from './data';
import { fight } from './fight';
import type { Game } from './game';

/** A task's params, already through its own schema; the tasks do not export their types. */
export type Params = Record<string, any>;
/** A task the model does not play: the plan cannot be rehearsed past it. */
export class NotModelled extends Error {}

/** The Drop option of a held item. */
const DROP = 5;
/** Ticks a waited-for npc stands before it walks on. */
const STROLL = 10;
const costOf = (o: string) => Math.max(1, Number(objs.get(o)?.cost?.[0] ?? 1));

function talk(g: Game, p: Params, say: readonly RegExp[]): string | null {
    for (const i of p.use?.items ?? []) {
        const why = interact(
            g,
            { target: 'loc', name: p.use.onLoc, tile: p.use.tile, use: { item: i } },
            p.npc ? [] : say,
        );
        if (why) return why;
    }
    if (!p.npc) return null;
    g.clock += 10;
    return withNpc(g, p.npc, say, n => ({ k: 'npc', npc: n.npc, op: opOf(n, p.option), at: n.at }));
}
/** Acts on the nearest npc of the name that has a part in it, as a plan that picks the wrong one of two is caught by live runs, not here. */
function withNpc(g: Game, name: unknown, say: readonly RegExp[], did: (n: Live) => Did): string | null {
    let why: string | null = `no ${name} in view`;
    let there = g.npcsLike(name);
    // Brought by a door the walker opens on its way to him.
    if (!there.length && raisedByDoor(g, name)) there = g.npcsLike(name);
    if (!there.length) {
        // One the facts have acts of and nobody's script or spawn brings: it is there when the plan looks for it.
        const lost = Object.values(g.facts.steps).find(
            s => s.act.k === 'npc' && re(name).test(npcName(s.act.npc)) && !s.npc?.placed && !s.npc?.raisedBy,
        )?.act;
        if (lost?.k === 'npc') {
            g.assumed.add(`stands there, though nothing the facts know brings it: ${lost.npc}`);
            there.push({ npc: lost.npc, at: g.at, until: Infinity, fights: false });
        } else g.unknown = true;
    }
    for (const n of there) {
        const before = [g.stage, g.assumed.size];
        why = g.act(did(n), say);
        if (why === null && (g.stage !== before[0] || g.assumed.size === before[1])) return null;
    }
    return why;
}
/** Raises the npc a closed door in view brings when it is opened, if the quest has one of this name. */
function raisedByDoor(g: Game, name: unknown): boolean {
    for (const { act, npc } of Object.values(g.facts.steps)) {
        if (act.k !== 'npc' || !re(name).test(npcName(act.npc))) continue;
        const r = npc?.raisedBy?.find(
            ({ act: a, from, needs }) =>
                a.k === 'loc' &&
                a.opName === 'Open' &&
                from.includes(g.stage) &&
                g.meets(needs) &&
                placed('locs', g.at, VIEW).some(l => l.name === a.loc),
        );
        if (!r) continue;
        g.raise(act.npc, { ...r, at: g.at }, false);
        return true;
    }
    return false;
}
function interact(g: Game, p: Params, say: readonly RegExp[]): string | null {
    const item = p.use && g.heldLike(pat(p.use.item));
    if (p.use && !item) return `no ${JSON.stringify(p.use.item)} held`;
    if (p.target === 'item') {
        const o = g.heldLike(pat(p.name));
        if (!o) return `no ${p.name} held`;
        if (/^(wear|wield|equip)/i.test(String(p.option).replace(/^\W+/, ''))) {
            g.take(o);
            g.wear(o);
            return null;
        }
        if (/eat|drink|bury/i.test(String(p.option))) {
            g.consume(o);
            return null;
        }
        const op = optionsOf(objs.get(o), 'iop').find(x => re(p.option).test(x.text))?.opIndex;
        return op === undefined ? `no "${p.option}" on ${objName(o)}` : g.act({ k: 'item', obj: o, op }, say);
    }
    if (p.target === 'npc')
        return withNpc(g, p.name, say, n =>
            item ? { k: 'use', item, on: { npc: n.npc } } : { k: 'npc', npc: n.npc, op: opOf(n, p.option), at: n.at },
        );
    const option = (loc: string) => optionsOf(locs.get(loc)).find(o => p.option && re(p.option).test(o.text));
    const wanted = (loc: string) => re(p.name).test(locName(loc)) && (!!item || !!option(loc));
    // A cupboard or chest: opened, it is another loc, which the search is of.
    const shut = placed('locs', g.at, VIEW).find(
        l =>
            otherOf(l.name) &&
            !g.ways().some(w => w.act.k === 'loc' && w.act.loc === l.name) &&
            re(p.name).test(locName(l.name)) &&
            (!p.tile || near(l.at, p.tile) === 0),
    );
    if (shut && !item && !g.opened.has(shut.name) && option(shut.name)) {
        // Nothing for a recorded run to say.
        g.went = true;
        g.opened.add(shut.name);
        return null;
    }
    if (shut && g.opened.has(shut.name)) {
        const open = otherOf(shut.name)!;
        const op = option(open);
        // The world index has a way down by the closed one.
        const down = allMoves().find(m => 'loc' in m.act && m.act.loc === shut.name && beside(m.at, shut.at));
        if (op && down && /climb/i.test(op.text)) {
            g.at = { ...down.lands };
            g.went = true;
            return null;
        }
        if (!item) {
            if (op) return g.act({ k: 'loc', loc: open, op: op.opIndex, at: shut.at }, say);
            g.went = true;
            return `no ${p.name} to open`;
        }
    }
    const act = (loc: { name: string; at: At }) =>
        g.act(
            item
                ? { k: 'use', item, on: { loc: loc.name, at: loc.at } }
                : { k: 'loc', loc: loc.name, op: option(loc.name)!.opIndex, at: loc.at },
            say,
        );
    const altar = !item && /pray/i.test(String(p.option));
    const seen = placed('locs', g.at, VIEW).find(l => wanted(l.name) && (!p.tile || near(l.at, p.tile) === 0));
    const why = seen ? act(seen) : `no ${p.name} with "${p.option ?? 'use'}" near (${g.at.x},${g.at.z})`;
    if (seen && why === null) {
        if (altar) g.current.Prayer = g.levels.Prayer!;
        return null;
    }
    // A loc a script puts there (a chest or coffin once opened) is on no map: the facts name it.
    const name = g
        .ways()
        .flatMap(({ act: a }) => (a.k === 'loc' ? [a.loc] : a.k === 'use' && 'loc' in a.on ? [a.on.loc] : []))
        .find(l => wanted(l) && l !== seen?.name && !g.mapped(l));
    if (!name) {
        g.unknown ||= !seen;
        return why;
    }
    g.assumed.add(`stands there, though on no map: ${name}`);
    return act({ name, at: p.tile ? { ...p.tile, level: g.at.level } : g.at });
}
function items(g: Game, p: Params): string | null {
    if (p.combine) {
        const [a, b] = [g.heldLike(pat(p.combine.use)), g.heldLike(pat(p.combine.on))];
        if (!a || !b) return 'not held';
        // The scripts have one trigger for a pair, either way round.
        const why = g.act({ k: 'use', item: a, on: { obj: b } }, []);
        const other = why && g.act({ k: 'use', item: b, on: { obj: a } }, []);
        g.unknown = other !== null;
        return other;
    }
    if (p.unequip) {
        const off = g.worn.filter(o =>
            p.unequip.some((sel: string) => {
                const low = sel.toLowerCase();
                return low === 'all' || (isSlotName(low) ? slotOf(o) === WORN_SLOTS[low] : re(sel).test(objName(o)));
            }),
        );
        if (g.free() < off.length) return 'preflight: the inventory has no room for the worn items';
        g.worn = g.worn.filter(o => !off.includes(o));
        for (const o of off) g.give(o);
        return null;
    }
    for (const named of p.equip ?? []) {
        const i = isIntent(named) ? toWield(named, g.stock()) : named;
        if (i === undefined) return `no ${describe(named)} held that can be worn`;
        if (g.worn.some(pat(i))) continue;
        const o = g.heldLike(pat(i));
        if (!o) return `no ${JSON.stringify(i)} held`;
        g.take(o);
        g.wear(o);
    }
    if (p.at && p.drop) {
        const why = g.walk({ ...p.at, level: p.at.level ?? g.floorOf(p.at) }, p.at.tolerance ?? 1);
        if (why) return why;
    }
    for (const d of p.drop ?? []) {
        const o = g.heldLike(pat(d.item));
        if (!o) return 'nothing to drop';
        // A script may take the drop over (bat bones on the symbol): the item then stays in the pack.
        if (g.made({ k: 'item', obj: o, op: DROP }, ((p.choices as string[] | undefined) ?? []).map(re))) continue;
        g.take(o, d.count ?? Infinity);
        g.ground.push({ obj: o, at: { ...g.at } });
    }
    return null;
}
function pickup(g: Game, p: Params): string | null {
    const { area } = p;
    const why = g.walk({ x: area.x, z: area.z, level: g.floorOf(area) }, area.radius);
    if (why) return why;
    for (const { item, count } of p.items as { item: string; count: number }[]) {
        const is = (o: string) => same(objName(o), item);
        const have = () => [...g.held].reduce((n, [o, k]) => n + (is(o) ? k : 0), 0);
        while (have() < count) {
            const lies = g.ground.find(lying => is(lying.obj) && near(lying.at, area) <= area.radius);
            const spawn = placed('objs', { ...area, level: g.at.level }, area.radius).find(lying =>
                is(lying.name),
            )?.name;
            const scripted = g.ways().find(w => w.act.k === 'ground' && is(w.act.obj))?.act;
            const obj = lies?.obj ?? spawn ?? (scripted?.k === 'ground' ? scripted.obj : undefined);
            if (!obj) {
                g.unknown = true;
                return `no ${item} in the area`;
            }
            if (g.free() < 1 && !(objInfo(obj)?.stackable && g.held.has(obj))) return 'the inventory is full';
            const before = have();
            // One whose taking the quest's scripts decide on is taken as they have it.
            if (scripted && g.act({ k: 'ground', obj }, []) !== null) return `${item} cannot be taken now`;
            if (lies) g.ground = g.ground.filter(lying => lying !== lies);
            if (have() === before) g.give(obj);
            g.clock += 3;
        }
    }
    return null;
}
function pick(g: Game, p: Params): string | null {
    const why = p.area && g.walk({ x: p.area.x, z: p.area.z, level: g.floorOf(p.area) }, p.area.radius);
    if (why) return why;
    const obj = objNamed(p.item);
    if (!obj || !placed('locs', g.at, VIEW).some(l => same(locName(l.name), p.loc))) return `no ${p.loc} in view`;
    const want = p.count === undefined ? g.free() : p.count - (g.held.get(obj) ?? 0);
    if (want > g.free()) return 'the inventory is full';
    if (want > 0) g.give(obj, want);
    return null;
}
/** Sells and buys at an item's base value; whether the shop stocks it is not checked. */
function shop(g: Game, p: Params): string | null {
    if (!g.npcsLike(`^${p.npc}$`).length) return `no ${p.npc} in view`;
    for (const { item, count } of p.sell ?? []) {
        const o = g.heldLike(x => same(objName(x), item));
        if (!o) return `no ${item} to sell`;
        const n = Math.min(count ?? Infinity, g.held.get(o)!);
        g.take(o, n);
        g.give('coins', Math.floor(n * costOf(o) * 0.4));
    }
    for (const { item, count } of p.buy ?? []) {
        const o = objNamed(item);
        if (!o) return `no ${item} in the game`;
        g.assumed.add(`the shop of ${p.npc} stocks ${item}`);
        if (g.free() < (objInfo(o)?.stackable ? 1 : count)) return 'the inventory is full';
        if ((g.held.get('coins') ?? 0) < count * costOf(o)) return `not enough coins for ${count} ${item}`;
        g.take('coins', count * costOf(o));
        g.give(o, count);
    }
    return null;
}
const TASKS: Readonly<Record<string, (g: Game, p: Params, say: readonly RegExp[]) => string | null>> = {
    travel: (g, p) => {
        const why = g.walk(p.to, p.tolerance ?? 3, p.waypoints ?? [], p.met);
        if (!why && p.flee) g.live = g.live.filter(l => !l.fights);
        return why;
    },
    talk,
    interact,
    items,
    combat: fight,
    bank: visitBank,
    pickup,
    pick,
    shop,
    teleport: (g, p) => {
        const spell = TELEPORTS[p.spell as TeleportName];
        const runes = spell.runes.map(r => [r.name.toLowerCase().replace(' ', ''), r.count] as const);
        if (runes.some(([o, n]) => (g.held.get(o) ?? 0) < n)) return 'not enough runes';
        for (const [o, n] of runes) g.take(o, n);
        g.at = { ...spell.dest };
        g.live = [];
        return null;
    },
    prayer: (g, p) => {
        for (const n of p.on ?? []) g.praying.add(prayerIndex(n));
        for (const n of p.off ?? []) g.praying.delete(prayerIndex(n));
        return null;
    },
    eat: (g, p) => {
        while (g.hp < g.maxHp * p.to && g.eat());
        return null;
    },
    goutweed: g => interact(g, { target: 'loc', name: '^Goutweed Crate$', option: '^Search$' }, []),
    firemaking: (g, p) => {
        const why = p.area && g.walk({ x: p.area.x, z: p.area.z, level: g.floorOf(p.area) }, p.area.radius);
        const logs = g.heldLike(pat(p.logs));
        if (why || !logs) return why || `no ${p.logs} held`;
        g.take(logs);
        g.fire = { ...g.at };
        return null;
    },
    journal: g => {
        g.shows = 'journal';
        return null;
    },
    wait: (g, p) => {
        // Whoever stood there walks on now and then.
        g.waited++;
        if (g.waited % STROLL === 0) g.strolls++;
        g.unfinished = g.waited < p.ticks;
        if (!g.unfinished) g.waited = 0;
        return null;
    },
};

/** Does what the task does to the account and the world: null, or why it failed. */
export function play(g: Game, task: string, p: Params): string | null {
    const s = p.at as { x: number; z: number; level?: number; tolerance?: number } | undefined;
    const say = ((p.choices as string[] | undefined) ?? []).map(re);
    if (task === 'talk' && p.continue) {
        g.shows = null;
        const asked = g.waiting;
        g.waiting = null;
        g.asked = false;
        if (asked && g.made(asked, say)) return null;
        // No fact says what the rest of any other conversation does.
        g.unknown = true;
        return null;
    }
    if (s && ['talk', 'interact', 'shop'].includes(task)) {
        const r = s.tolerance ?? 3;
        const why = g.walk({ ...s, level: s.level ?? (near(g.at, s) <= r ? g.at.level : 0) }, r);
        if (why) return why;
    }
    const does = TASKS[task];
    if (!does) throw new NotModelled(`the rehearsal has no "${task}" task`);
    return does(g, p, say);
}
