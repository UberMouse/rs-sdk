// A fight with the npcs of an area, for kills or loot.
import { type Live, VIEW, RESPAWN, same } from './acts';
import { dropChance, dropOf, near, npcLevel, npcName, objName, objs } from './data';
import type { Game } from './game';
import { dropsAtDeath } from './heard';
import type { Params } from './tasks';

/** What a fight under a protection prayer takes of the prayer points, about. */
const PRAYER_A_FIGHT = 10;
/** Kills after which a hunt for a drop is given up. */
const MAX_KILLS = 200;

export function fight(g: Game, p: Params): string | null {
    const is = (n: Pick<Live, 'npc'>) => same(npcName(n.npc), p.target);
    if (!p.onlyAttackers && !g.foes().some(is)) {
        const why = g.walk({ x: p.area.x, z: p.area.z, level: g.floorOf(p.area) }, p.area.radius);
        if (why) return why;
    }
    const want = ((p.loot as string[] | undefined) ?? []).flatMap(l =>
        [...objs.keys()].filter(o => same(objName(o), l) && !objs.get(o)!.certlink),
    );
    let looted = false;
    for (let kills = 1; kills <= MAX_KILLS; kills++) {
        // Of several kinds of one name (one of which has the key), whichever is free.
        const foes = g.foes().filter(is);
        // A hunt goes on once one is back.
        if (!p.onlyAttackers && !foes.length && g.dead.some(is) && !g.around().some(is)) g.clock += RESPAWN;
        const any = foes.length ? foes : g.around().filter(is);
        const foe = any[Math.floor(g.rng() * any.length)];
        if (!foe) {
            if (p.onlyAttackers || kills > 1) return null;
            // On another floor or raised by what no fact knows: a recorded fight tells.
            g.unknown = true;
            return `no free reachable ${p.target}`;
        }
        g.clock += 25;
        // Hit by hit, the bot eating at half of its hit points as the task does.
        for (let hits = Math.floor(g.rng() * 5); hits > 0; hits--) {
            // Armour and Defence turn most of a weak npc's blows.
            if (g.rng() * g.levels.Defence! > npcLevel(foe.npc)) continue;
            g.hp -= Math.floor(g.rng() * (npcLevel(foe.npc) / 10 + 1));
            if (g.hp <= 0) return (g.die(), 'died');
            while (g.hp < g.maxHp / 2 && g.eat());
        }
        if (p.prayers?.length) {
            const points = (g.current.Prayer ?? g.levels.Prayer!) - PRAYER_A_FIGHT;
            g.current.Prayer = Math.max(0, points);
            if (points <= 0) g.praying.clear();
        }
        g.kill(foe);
        const scripted = dropsAtDeath(
            foe.npc,
            g.ways().map(w => w.src),
        );
        for (const obj of scripted) g.ground.push({ obj, at: { ...g.at } });
        const lies = g.ground.find(lying => want.includes(lying.obj) && near(lying.at, g.at) <= VIEW);
        const drops =
            lies !== undefined || (want.length > 0 && !scripted.length && g.rng() < dropChance(foe.npc, want));
        if (lies) g.ground = g.ground.filter(lying => lying !== lies);
        if (drops && g.free() < 1) g.eat();
        if (drops) g.give(lies?.obj ?? dropOf(foe.npc, want, g.rng())!);
        looted ||= drops;
        // With nothing to end it, a fight goes on until the phase's own end holds.
        g.unfinished = p.kills === undefined && !want.length && !p.onlyAttackers && g.shows !== 'dialog';
        if (p.kills === undefined ? looted || !want.length : kills >= p.kills) return null;
    }
    return `stopped after ${MAX_KILLS} kills`;
}
