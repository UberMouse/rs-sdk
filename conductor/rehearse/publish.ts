// The game as the client would publish it.
import type { BotWorldState } from '../../sdk/types';
import { PRAYERS } from '../actions/prayer';
import { PLAYER_TARGET_OFFSET } from '../lib/interrupts';
import { JOURNAL_INTERFACE } from '../lib/journal-memory';
import { configId, objInfo } from '../lib/packs';
import { baseState } from '../lib/plan-coverage';
import { QUESTS } from '../lib/quests';
import { VIEW, otherOf, slotOf } from './acts';
import { locName, locs, near, npcLevel, npcName, npcs, objName, objs, optionsOf, placed } from './data';
import type { Game } from './game';

const COLOURS = { none: 0xff0000, started: 0xffff00, done: 0x00ff00 } as const;
/** An item row of a published container. */
const row = (o: string, count: number, index: number) => ({
    slot: index,
    id: configId('obj', o)!,
    name: objName(o),
    count,
    optionsWithIndex: optionsOf(objs.get(o), 'iop'),
});
const dumpLine = (id: number, text: string) => `  #${id} type=4 btn=0 text=${JSON.stringify(text)}`;

export function stateOf(g: Game, tick: number): BotWorldState {
    const s = baseState(1);
    s.tick = tick;
    let next = 0;
    s.inventory = [...g.held].flatMap(([o, n]) =>
        objInfo(o)?.stackable ? [row(o, n, next++)] : Array.from({ length: n }, () => row(o, 1, next++)),
    );
    s.equipment = g.worn.map((o, i) => row(o, 1, slotOf(o) ?? i));
    s.skills = Object.entries(g.levels).map(([name, n]) => ({
        name,
        level: name === 'Hitpoints' ? g.hp : (g.current[name] ?? n),
        baseLevel: n,
        experience: g.xpOf(name) + (name === 'Hitpoints' ? g.xp : 0),
    }));
    s.prayers.activePrayers = PRAYERS.map((_, i) => g.praying.has(i));
    s.prayers.prayerLevel = g.levels.Prayer!;
    s.prayers.prayerPoints = g.current.Prayer ?? g.levels.Prayer!;
    const { complete, id: quest, journal } = g.facts;
    const own = g.stage >= complete ? 'done' : g.stage === 0 ? 'none' : 'started';
    const colour = (id: string) => COLOURS[id === quest ? own : (g.quests[id] ?? 'done')];
    s.questTab = Object.entries(QUESTS).map(([id, q]) => ({ name: q.name, colour: colour(id) }));
    const hit = g.lastHit >= 0 ? tick - (g.clock - g.lastHit) : -1;
    const inCombat = g.foes().length > 0 || (hit >= 0 && tick - hit <= 10);
    s.player = {
        ...s.player!,
        hp: Math.max(0, g.hp),
        maxHp: g.maxHp,
        combatLevel: g.combatLevel,
        worldX: g.at.x,
        worldZ: g.at.z,
        level: g.at.level,
        respawnCount: g.deaths,
        combat: { inCombat, targetIndex: -1, targetType: 'none', lastDamageTick: Math.max(-1, hit) },
    };
    s.autoRetaliateEnabled = g.retaliates;
    s.nearbyNpcs = g.around().map((n, index) => {
        const at = g.stands(n);
        const offered = optionsOf(npcs.get(n.npc));
        return {
            kind: 'npc',
            id: configId('npc', n.npc)!,
            index: index + 1,
            name: npcName(n.npc),
            combatLevel: npcLevel(n.npc),
            x: at.x,
            z: at.z,
            distance: near(at, g.at),
            hp: null,
            maxHp: null,
            healthPercent: null,
            targetIndex: n.fights ? PLAYER_TARGET_OFFSET + 1 : -1,
            inCombat: n.fights,
            lastCombatTick: null,
            animId: -1,
            spotanimId: -1,
            optionsWithIndex: offered,
            options: offered.map(o => o.text),
            reachable: true,
        };
    });
    const open = g.counter && g.shelves!.shows(g.counter.keeper, g.counter.option, g.counter.wants, g.clock);
    if (open) s.shop = open;
    s.gameMessages = g.shopSaid.map(({ tick: said, text }) => ({
        type: 0,
        text,
        sender: '',
        tick: tick - (g.clock - said),
        fromSelf: false,
    }));
    s.nearbyLocs = locsInView(g);
    s.groundItems = g.ground
        .filter(({ at }) => at.level === g.at.level && near(at, g.at) <= VIEW)
        .map(({ obj, at }) => ({
            id: configId('obj', obj)!,
            name: objName(obj),
            count: 1,
            x: at.x,
            z: at.z,
            distance: near(at, g.at),
        }));
    if (g.shows === 'bank')
        s.bank = {
            isOpen: true,
            noteMode: false,
            items: [...g.bank].filter(([, n]) => n > 0).map(([o, n], i) => row(o, n, i)),
        } as typeof s.bank;
    if (g.shows === 'journal') {
        const page = journal?.pages.find(t => t.stages.includes(g.stage));
        const extra = (page?.sometimes ?? []).filter(
            l => (l.shown ?? []).every(c => g.holds(c)) && !(l.hidden?.length && l.hidden.every(c => g.holds(c))),
        );
        // One component a line, as the client shows them (journal-memory.ts).
        const lines = [...(page?.lines ?? []), ...extra.map(l => l.line)];
        const debugInfo = [
            dumpLine(8144, journal?.title ?? ''),
            ...lines.map((l, i) => dumpLine(i ? 8146 + i : 8145, l)),
        ];
        s.interface = {
            isOpen: true,
            interfaceId: JOURNAL_INTERFACE,
            options: [],
            debugInfo,
        } as typeof s.interface;
    }
    s.recentDialogs = g.said.map((text, i) => ({
        text: [text],
        tick: tick - g.said.length + i,
        interfaceId: 4882,
    }));
    if (g.shows === 'dialog')
        s.dialog = {
            isOpen: true,
            // A question: the engine clicks a dialog without options away.
            options: g.asked ? [{ index: 1, text: 'Yes.' }] : [],
            isWaiting: false,
            text: 'Hello.',
        } as typeof s.dialog;
    return s;
}
/** What plans look at: cupboards and chests in view, open or shut, and the fire the bot lit. */
function locsInView(g: Game): BotWorldState['nearbyLocs'] {
    const seen = placed('locs', g.at, VIEW).flatMap(({ name, at }) => {
        const open = otherOf(name);
        return open ? [{ config: g.opened.has(name) ? open : name, at }] : [];
    });
    if (g.fire?.level === g.at.level && near(g.fire, g.at) <= VIEW) seen.push({ config: 'fire', at: g.fire });
    return seen.map(({ config, at }) => {
        const offered = optionsOf(locs.get(config));
        return {
            id: configId('loc', config)!,
            name: locName(config),
            x: at.x,
            z: at.z,
            level: at.level,
            distance: near(at, g.at),
            optionsWithIndex: offered,
            options: offered.map(o => o.text),
            reachable: true,
        };
    });
}
