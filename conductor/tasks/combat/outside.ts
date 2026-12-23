// An attacker that can only be hit from outside the area (`targetRange: "area"`): a Thrower Troll that follows the bot stands
// off and throws, and single-way combat refuses every other target while it does. Where the spot asks for it (`fightBack`) a
// melee bot goes out for it and stays out until it is dead or lets go: the pick and the walk back both read this, so the bot
// never swings between the two. Anywhere else (an aberrant specter at the Slayer Tower) it walks back in, out of its reach.
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { inArea } from '../../lib/area';
import { facingPlayer } from '../../lib/interrupts';
import type { CombatParams, Ctx } from './params';
import { fightable, fighting, nearWilderness, needsReach, npcDead, othersFight } from './targets';

/** Ticks out there with no XP after which such attackers are left alone, for as long again; the second time in a row ends the run. */
export const OUTSIDE_STALL_TICKS = 100;

/** The XP a fight gives. Prayer's (bones buried, an ectofuntus) says nothing about it. */
const FIGHT_SKILLS = new Set(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Magic', 'Slayer']);
const fightXp = (s: BotWorldState): number =>
    s.skills.reduce((n, k) => n + (FIGHT_SKILLS.has(k.name) ? k.experience : 0), 0);

export interface Outside {
    /** The attacker gone for last; null once it is dead, out of view, another's or facing nobody. */
    index: number | null;
    /** The fight's XP at the last look and the tick it was first seen: one clock for them all, so two taking turns do not restart it. */
    xp: number;
    tick: number;
    /** The bot has been after one since `tick`. */
    out: boolean;
    /** Times in a row it was after them until the clock ran out. */
    fruitless: number;
}

/** `wilderness` keeps its fight inside the area, whatever hits the bot from outside; a bow or spell mostly hits it from there. */
const applies = (p: CombatParams) => p.targetRange === 'area' && p.fightBack && !p.wilderness && needsReach(p);

const idleTicks = (o: Outside, s: BotWorldState) => (fightXp(s) === o.xp ? s.tick - o.tick : 0);

/** The second trip in a row that gained nothing has run out. */
const spent = (o: Outside, s: BotWorldState) => o.out && o.fruitless > 0 && idleTicks(o, s) > OUTSIDE_STALL_TICKS;

/** No XP for a while: such attackers are not gone for now. */
const givenUp = (o: Outside | null, s: BotWorldState): boolean =>
    !!o && !spent(o, s) && idleTicks(o, s) > OUTSIDE_STALL_TICKS && idleTicks(o, s) <= 2 * OUTSIDE_STALL_TICKS;

/** Given up after a trip out, not after a mere lull. */
export const triedInVain = ({ memory: { outside: o } }: Ctx, s: BotWorldState) => givenUp(o, s) && o?.out === true;

/** The state as the pick sees it: without the attackers outside the area while they are given up. */
export function withoutGivenUp(ctx: Ctx, s: BotWorldState): BotWorldState {
    if (!givenUp(ctx.memory.outside, s)) return s;
    const facing = new Set(facingPlayer(s));
    return { ...s, nearbyNpcs: s.nearbyNpcs.filter(n => !facing.has(n) || inArea(ctx.params.area, n)) };
}

/** The NPC `index` while it lives and is the bot's own fight: it faces the bot, or the bot fights it. */
function ours(s: BotWorldState, index: number | null): NearbyNpc | undefined {
    const npc = s.nearbyNpcs.find(n => n.index === index);
    if (!npc || npcDead(npc) || othersFight(s, npc)) return undefined;
    const c = s.player?.combat;
    const fought = fighting(s) && c?.targetType === 'npc' && c.targetIndex === index;
    return fought || facingPlayer(s).includes(npc) ? npc : undefined;
}

/** The attacker outside the area the bot is out for, while it may be fought there. While there is one the bot does not walk back. */
export function heldOutside(ctx: Ctx, s: BotWorldState): NearbyNpc | undefined {
    const o = ctx.memory.outside;
    if (!o || givenUp(o, s)) return undefined;
    const npc = ours(s, o.index);
    return npc && fightable(s, ctx.params, npc) && !nearWilderness(s, npc) ? npc : undefined;
}

/** The bot goes for `target`, which stands outside the area; `home`: it stands in its area. Only a trip that starts there counts: on its way in the bot walks on. */
export function noteOutside(ctx: Ctx, s: BotWorldState, target: NearbyNpc, home: boolean) {
    const o = ctx.memory.outside;
    if (!applies(ctx.params) || !facingPlayer(s).includes(target)) return;
    const running = !!o && idleTicks(o, s) <= OUTSIDE_STALL_TICKS;
    if (!home && !running) return;
    ctx.memory.outside = {
        index: target.index,
        xp: fightXp(s),
        tick: running && fightXp(s) === o.xp ? o.tick : s.tick,
        out: true,
        fruitless: !o || fightXp(s) !== o.xp ? 0 : o.fruitless + (!running && o.out ? 1 : 0),
    };
}

/**
 * Once a pass of the fight: lets go of an attacker that is no longer the bot's (its index may come back as a respawn or a
 * stranger), and starts the clock again on XP of the fight. Returns the run's end after the second trip in a row that gained
 * nothing: `losing-fight`, which a plan answers with a flee and a bank trip rather than with the same fight again.
 */
export function lookOutside(ctx: Ctx, s: BotWorldState): { fail: string; code: string } | undefined {
    const o = ctx.memory.outside;
    if (!o) return undefined;
    const index = ours(s, o.index)?.index ?? null;
    const gained = fightXp(s) !== o.xp;
    ctx.memory.outside = gained
        ? { index, xp: fightXp(s), tick: s.tick, out: index !== null, fruitless: 0 }
        : { ...o, index };
    if (!spent(ctx.memory.outside, s)) return undefined;
    const p = s.player;
    const fail = `two trips out for attackers outside the area gained no XP, ${OUTSIDE_STALL_TICKS} ticks each, at (${p?.worldX},${p?.worldZ})`;
    return { fail, code: 'losing-fight' };
}
