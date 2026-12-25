// What a run does when another player attacks the bot in the Wilderness, whichever task it is: the only aim is out alive.
// The bot never fights back (interrupts.ts playerFightGuard) and never attacks first, so everybody who attacks it carries the
// skull (server pk_skull.rs2 `deserves_pk_skull`), which is how he is told from a passer-by.
//
// Two shared guards, both on one record of the attack (PlayerAttack, one a run):
// - `player-defence` clicks the protection prayer and eats, beside whatever the run does. It waits for nothing: neither
//   click stops a walk (`clearPendingAction` leaves the way alone), so the run goes on moving. While it is on it is the one
//   sender of prayers: every other guard that clicks one stands back (TaskGuard.clicksPrayer).
// - `player-attack` takes the run over and gets away (`getAway`), then ends it `attacked` for the plan to choose again, or
//   lets a run go on that leads out by itself (TaskDef.whenAttacked).
// The epilogue, and so `disengage`, does the same between runs.
//
// The server (skill_combat/scripts/pvp): a protection takes 40% off the highest hit of its style and one prayer of the three
// is on at a time. A hold lasts 8, 16 or 24 ticks (Bind, Snare, Entangle), half of that with Protect from Magic on when it is
// cast; it lets go for good at a step the bot tries with the caster more than 10 tiles away or gone. It does not stop a bite, a prayer or a teleport
// (teleport.rs2 asks for the Wilderness level, 20 at most, and the runes). A player may attack only where the levels differ by
// no more than the Wilderness level, so the way out is over at the line where that ends for this attacker.
import type { BotWorldState, InventoryItem, NearbyPlayer } from '../../sdk/types';
import { PRAYER_LEVELS } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import { eatDelayLeft, sendEat } from '../actions/eat';
import { prayerActive, prayerIndex, PRAYERS, PROTECT_STYLE } from '../actions/prayer';
import { RETALIATE_OFF, RETALIATE_TRY_TICKS } from '../actions/retaliate';
import { OBSTACLE_FELL } from '../actions/obstacle';
import { castWhenFree, LAW_RUNE, type TeleportResult, TELEPORTS } from '../actions/teleport';
import { walkTo } from '../actions/walk';
import { log, type Op, send, ticks, wait } from '../core/op';
import { escapeSpell } from './epilogue/teleport-out';
import { sureHeal } from './food';
import { facingPlayer, findFood, foodCount, isFood, type GuardRun, recentlyHit, type TaskGuard } from './interrupts';
import { chebyshev, countItems } from './util';
import { playerCanAttack, standsInWilderness } from './wilderness';

export type PvpStyle = keyof typeof PROTECT_STYLE;

/** `^headicon_skull`: the bit of a player's `headicons` for the skull. */
const SKULL = 1;
/** How near he must be to be the one hitting: past a bow's or a spell's reach. */
const ATTACKER_REACH = 14;
/** Ticks without a sign of attack after which it is over. */
export const PLAYER_QUIET_TICKS = 10;
/** Ticks a prayer click is given to show before the state is believed again: it is a toggle, and one more would undo it. */
const PRAYER_LAND_TICKS = 3;
/** Clicks on the auto-retaliate button in a row that did not show before it stops: the server refuses one amid an obstacle. */
const MAX_RETALIATE_CLICKS = 10;
/** Ticks between two bites, as the server takes them. */
const BITE_TICKS = 3;
/** `human_castentangle` and its staff form (seq.pack): Bind, Snare and Entangle. */
export const HOLD_CASTS: readonly number[] = [710, 1161];
/** Every combat spell (seq.pack), by the spells' `anim` and `staffanim`; a monster that casts one shows the same. */
const CASTS: ReadonlySet<number> = new Set([
    708, 710, 711, 716, 717, 718, 724, 727, 728, 729, 811, 1161, 1162, 1163, 1164, 1165, 1166, 1167, 1168, 1169, 1576,
]);
/**
 * Shots and casts at a player (seq.pack), by the weapons' `rangeattack_anim`, the spells' `anim` and `staffanim` and the two
 * specials: bow, crossbow, thrown, the magic shortbow's and the rune thrownaxe's, then every combat spell. A block, a bite or
 * a bone picked up shows an animation as well and is no attack.
 */
const SHOTS: ReadonlySet<number> = new Set([426, 427, 385, 929, 1074, 1068, ...CASTS]);
/**
 * What a spell without a hit shows on its target, in the tick of the cast (spotanim.pack): `failedspell_impact` for any that
 * misses, else Confuse, Weaken, Curse, Vulnerability, Enfeeble and Stun, which do no damage.
 */
const HARMLESS_SPELLS: ReadonlySet<number> = new Set([85, 104, 107, 110, 169, 172, 175]);
/**
 * The longest a shot is under way after it shows, from 10 tiles: Entangle's 75 - 24 + 10 * 10 client ticks at 30 a tick, and
 * one more for a spell (pvp_magic.rs2). An arrow takes 3 at most (pvp_ranged.rs2).
 */
export const SHOT_TICKS = 6;
/**
 * A hit waits while an obstacle's script moves the bot (`strongqueue`): arrows shot onto the course's ridge landed 16 ticks
 * later, at its end. So a shot counts this long while nothing has hit the bot since.
 */
const HELD_SHOT_TICKS = 20;
/** Blocks (the weapons' `defend_anim`), a bite and a thing picked up or buried: shown by who is hit himself or does no harm. */
const HARMLESS: ReadonlySet<number> = new Set([
    378, 383, 387, 388, 389, 397, 398, 399, 403, 404, 411, 415, 420, 424, 425, 430, 431, 434, 435, 1156, 1429, 1659,
    1666, 827, 829,
]);
/** How far off a swing shows that has just hit the bot: both run on in its tick. */
const SWING_REACH = 3;
/** A monster this near that is after the bot, or was so few ticks ago, may be whose hit it is. */
const MONSTER_REACH = 10;
const MONSTER_TICKS = 5;
/** Behind a fall off an obstacle a hit is its own for so long, unless somebody is seen to attack. */
const FALL_TICKS = 10;
/** Ticks of a hold by the spot animation it shows on the bot (spotanim.pack `bind_impact`, `snare_impact`, `entangle_impact`). */
export const HOLDS: Readonly<Record<number, number>> = { 181: 8, 180: 16, 179: 24 };
/**
 * After a hold no other takes for 5 ticks (pvp_magic.rs2). From this many on Magic goes up again: with 2 a click that lands 3 ticks
 * late comes behind the next hold (scripted, 120 fights at 99 HP: 94 died, 54 with 1), with 0 the last swing beside the bot lands bare.
 */
const AFTER_HOLD_TICKS = 1;
/** Past this many tiles from the caster a hold lets go. */
const HOLD_REACH = 10;
/** Ticks between two tries to walk while held: the hold may be over before the reckoning says so. */
const HELD_TRY_TICKS = 2;
const HELD_MESSAGE = /^a magical force stops you from moving/i;
/** A level-126 player's whip hit 33 unprotected in the recorded death: this share of his level, rounded up. */
const HIT_PER_LEVEL = 0.27;
/** What a protection leaves of the highest hit (pvp_combat_damage.rs2). */
const PROTECTED_SHARE = 0.6;
/** The most ticks one flight goes on: longer than the way out from the deepest place a plan goes to. */
export const AWAY_TICKS = 400;
/** Ticks of a walk before the attack is looked at again; what is due cuts it short anyway. */
const WALK_LEG_TICKS = 20;
/** Ticks on one tile after which the bot stands rather than runs. */
const STANDS_TICKS = 3;
/** Where the Wilderness is left, on the surface and from the Edgeville dungeon. */
const EXITS = [
    { x: 3100, z: 3515 },
    { x: 3230, z: 3515 },
] as const;
const DUNGEON_EXIT = { x: 3097, z: 9868 } as const;

const RANGED = /bow$|\b(dart|knife|javelin|throwna?xe|toktz-xil-ul)\b/i;
const STAFF = /staff|\bwand\b/i;
/** The style of the weapon in his hand. */
export const weaponStyle = (o: Pick<NearbyPlayer, 'weaponName'>): PvpStyle => {
    const name = o.weaponName ?? '';
    return RANGED.test(name) ? 'ranged' : STAFF.test(name) ? 'magic' : 'melee';
};

export const skulled = (o: NearbyPlayer) => ((o.headicons ?? 0) & SKULL) !== 0;
const inReach = (s: BotWorldState, o: NearbyPlayer) => o.distance <= ATTACKER_REACH && playerCanAttack(s, o);
/** The client gives a player's target by index and lists every player but the bot: a target not listed is the bot. */
const targetsBot = (s: BotWorldState, o: NearbyPlayer) =>
    o.combatTargetType === 'player' && !s.nearbyPlayers.some(p => p.index === o.combatTargetIndex);
/** His target is somebody else, by the client's list. */
const targetsOther = (s: BotWorldState, o: NearbyPlayer) =>
    o.combatTargetType === 'npc' || (o.combatTargetType === 'player' && !targetsBot(s, o));
/** He faces the bot, shoots, casts or swings beside it. */
const acts = (s: BotWorldState, o: NearbyPlayer) =>
    targetsBot(s, o) ||
    SHOTS.has(o.animId ?? -1) ||
    ((o.animId ?? -1) !== -1 && !HARMLESS.has(o.animId!) && o.distance <= SWING_REACH);
const monsterAfter = (s: BotWorldState) => facingPlayer(s).some(n => n.distance <= MONSTER_REACH);
/**
 * The players a fresh hit on the bot may be from: those that show it by what they do, else, with no monster about it,
 * every skulled one in reach whose target is nobody else. A shot shows before it lands, so one still under way counts:
 * a bow in hand alone says nothing. On a state that no record has seen it has to do. The bot's own fall hurts it too, on
 * the tick of its message or the next: that hit is nobody's.
 */
function hitters(s: BotWorldState, held = false): NearbyPlayer[] {
    const fell = Math.max(
        ...s.gameMessages.filter(m => m.type === 0 && OBSTACLE_FELL.test(m.text)).map(m => m.tick),
        -Infinity,
    );
    const hitAt = s.player!.combat.lastDamageTick;
    // a hold is no fall's, whatever hit was the last
    if (!held && (hitAt - fell === 0 || hitAt - fell === 1)) return [];
    const near = s.nearbyPlayers.filter(o => skulled(o) && inReach(s, o) && !targetsOther(s, o));
    const seen = known.get(s);
    const acting = near.filter(o => acts(s, o) || (seen ? seen.acted.has(o.index) : weaponStyle(o) !== 'melee'));
    const monster = seen?.monster ?? monsterAfter(s);
    return acting.length > 0 || monster || s.tick - fell <= FALL_TICKS ? acting : near;
}
/**
 * The players whose spell shows on the bot without a hit. The graphic stays for 9 ticks and more, so an old one says nothing of a
 * cast at somebody else: it has to be new, with no monster casting at the bot in that tick, or the caster a known attacker.
 */
const missers = (s: BotWorldState, fresh: boolean, attacks: (index: number) => boolean): NearbyPlayer[] =>
    HARMLESS_SPELLS.has(s.player!.spotanimId)
        ? s.nearbyPlayers.filter(
              o =>
                  CASTS.has(o.animId ?? -1) &&
                  skulled(o) &&
                  inReach(s, o) &&
                  !targetsOther(s, o) &&
                  (attacks(o.index) || (fresh && !facingPlayer(s).some(n => CASTS.has(n.animId)))),
          )
        : [];
/** By state, whose shot may land in it and whether a monster was about: the record of a run knows, one state does not. */
const known = new WeakMap<BotWorldState, { acted: ReadonlySet<number>; monster: boolean }>();

interface Attacker {
    name: string;
    level: number;
    style: PvpStyle;
    /** He has cast a hold. */
    holds: boolean;
    /** The last tick he was in view, and whether he could attack then. */
    seenAt: number;
    distance: number;
    can: boolean;
}

/** One run's record of the players attacking the bot. Reading it on the same state again changes nothing. */
export class PlayerAttack {
    private readonly foes = new Map<number, Attacker>();
    /** When each player last shot, cast or swung. */
    private readonly actedAt = new Map<number, number>();
    private monsterAt = -Infinity;
    /** The last hit on the bot, as of the state before. */
    private hitAt = -Infinity;
    private tick = -Infinity;
    private lastSign = -Infinity;
    private clickAt = -Infinity;
    private bite: { at: number; slot: number; food: number } | null = null;
    /** `until` goes by the server's own count, which a new hold waits for too; `released`: the bot walks again before that. */
    private hold: { until: number; triedAt: number; released: boolean } | null = null;
    private spot = -1;
    private tile = '';
    private stoodSince = -Infinity;
    private readonly lit = new Set<number>();
    private retaliateAt = -Infinity;
    private retaliateClicks = 0;

    constructor(private readonly landing: (index: number) => boolean = () => false) {}

    /** Takes in the state; everything else answers from what it has seen. */
    note(s: BotWorldState): this {
        if (s.tick === this.tick || !s.player) return this;
        // A client started again counts from 0.
        if (s.tick < this.tick) this.forget();
        const before = Math.max(s.tick < this.tick ? -1 : this.tick, s.tick - PRAYER_LAND_TICKS);
        this.tick = s.tick;
        if (!standsInWilderness(s)) {
            this.forget();
            return this;
        }
        const tile = `${s.player.worldX},${s.player.worldZ}`;
        if (tile !== this.tile) this.stoodSince = s.tick;
        this.tile = tile;
        for (const o of s.nearbyPlayers) if (acts(s, o) && !targetsOther(s, o)) this.actedAt.set(o.index, s.tick);
        const { hitAt } = this;
        this.hitAt = s.player.combat.lastDamageTick;
        const lately = [...this.actedAt].filter(
            ([, at]) => s.tick - at <= (hitAt <= at ? HELD_SHOT_TICKS : SHOT_TICKS),
        );
        if (monsterAfter(s)) this.monsterAt = s.tick;
        known.set(s, {
            acted: new Set(lately.map(([index]) => index)),
            monster: s.tick - this.monsterAt <= MONSTER_TICKS,
        });
        const cast = HOLDS[s.player.spotanimId];
        const fresh = s.player.spotanimId !== this.spot;
        const newHold = cast !== undefined && fresh;
        this.spot = s.player.spotanimId;
        const hurt = s.player.combat.lastDamageTick > before || newHold ? hitters(s, newHold) : [];
        const by = [...hurt, ...missers(s, fresh, index => this.foes.has(index))];
        // Starting on facing alone runs from some who face another out of view, but waiting for the first blow cost lives: 61 of 240
        // scripted fights against a whip with holds, 44 this way.
        const facing = s.nearbyPlayers.filter(o => skulled(o) && inReach(s, o) && targetsBot(s, o));
        for (const o of new Set([...by, ...facing])) this.see(o);
        for (const [index, f] of this.foes) {
            const o = s.nearbyPlayers.find(p => p.index === index);
            f.can = !!o && playerCanAttack(s, o);
            if (!o) continue;
            this.see(o);
            f.seenAt = s.tick;
            if (f.can && targetsBot(s, o)) this.lastSign = s.tick;
        }
        if (by.length > 0 || (newHold && this.foes.size > 0)) this.lastSign = s.tick;
        if (newHold) {
            const half = prayerActive(s, prayerIndex(PROTECT_STYLE.magic)!);
            this.hold = { until: s.tick + (half ? cast / 2 : cast), triedAt: s.tick, released: false };
        } else if (this.foes.size > 0) {
            const told = s.gameMessages.some(m => m.type === 0 && m.tick > before && HELD_MESSAGE.test(m.text));
            // The cast was missed, or it lasts longer than reckoned: looked at again in two ticks.
            if (told && !this.held(s)) this.hold = { until: s.tick + 2, triedAt: s.tick, released: false };
        }
        if (this.hold && !this.casterNear(s)) this.hold.released = true;
        return this;
    }

    private see(o: NearbyPlayer): void {
        const f = this.foes.get(o.index);
        const now = weaponStyle(o);
        const casts = HOLD_CASTS.includes(o.animId ?? -1);
        if (!f) {
            const rest = { name: o.name, level: o.combatLevel, distance: o.distance, seenAt: this.tick, can: true };
            this.foes.set(o.index, { ...rest, style: now, holds: casts });
            return;
        }
        f.holds ||= casts;
        f.distance = o.distance;
        // A staff taken in hand for a hold is put away again: it says nothing of what he hits with.
        if (!(casts && now === 'magic')) f.style = now;
    }

    private forget(): void {
        this.foes.clear();
        this.actedAt.clear();
        this.monsterAt = this.hitAt = -Infinity;
        this.lastSign = -Infinity;
        this.hold = null;
        this.spot = -1;
    }

    /** A player attacks the bot, or did a moment ago. */
    on(s: BotWorldState): boolean {
        this.note(s);
        return this.foes.size > 0 && s.tick - this.lastSign < PLAYER_QUIET_TICKS;
    }

    /** Somebody who may have cast the hold is still near enough for it to last. */
    private casterNear(s: BotWorldState): boolean {
        const all = [...this.foes].filter(([, f]) => f.holds);
        const casters = new Set((all.length > 0 ? all : [...this.foes]).map(([index]) => index));
        return s.nearbyPlayers.some(o => casters.has(o.index) && o.distance <= HOLD_REACH);
    }

    /** The bot cannot walk, as far as it is known. */
    held(s: BotWorldState): boolean {
        return !!this.hold && !this.hold.released && s.tick < this.hold.until;
    }

    /** Held, it is time to try a step: true once every HELD_TRY_TICKS. */
    tries(s: BotWorldState): boolean {
        if (!this.hold || s.tick - this.hold.triedAt < HELD_TRY_TICKS) return false;
        this.hold.triedAt = s.tick;
        return true;
    }

    /** One of them may still attack the bot where it stands. */
    reachable(s: BotWorldState): boolean {
        this.note(s);
        return [...this.foes.values()].some(f => f.can);
    }

    /** Who attacks, for a reason. */
    who(): string {
        return [...this.foes.values()].map(f => `a level-${f.level} player (${f.style})`).join(' and ') || 'a player';
    }

    /** The one to pray against: of those who can hit, the strongest. Hits do not name their dealer, so nobody is guessed from one. */
    private worst(): Attacker | undefined {
        const all = [...this.foes.values()].filter(f => f.can);
        return all.toSorted((a, b) => b.level - a.level)[0];
    }

    /** The protection wanted, whether it is on or not. Null with none that can be switched on. */
    wanted(s: BotWorldState): number | null {
        const f = this.worst();
        if (!f || s.prayers.prayerPoints <= 0) return null;
        // Between two holds the next one is met with Magic, which halves it; while held, and for the swing he has left
        // beside the bot as a hold ends, the blade is what hurts. In scripts at lag 1 to 3 this beat Melee throughout.
        // A bot that stands beside the blade (at a gate, in a box) takes every swing of it, so the blade goes first there.
        const stands = f.distance <= 1 && s.tick - this.stoodSince >= STANDS_TICKS;
        const meetsHold =
            f.style === 'melee' && f.holds && !stands && s.tick >= (this.hold?.until ?? -Infinity) + AFTER_HOLD_TICKS;
        const style = meetsHold ? 'magic' : f.style;
        const usable = (x: PvpStyle) => {
            const index = prayerIndex(PROTECT_STYLE[x])!;
            return s.prayers.prayerLevel >= (PRAYER_LEVELS[index] ?? 1) ? index : null;
        };
        return usable(style) ?? usable(f.style);
    }

    private clickDue(s: BotWorldState): number | null {
        const index = this.wanted(s);
        if (index === null || s.tick - this.clickAt < PRAYER_LAND_TICKS) return null;
        return prayerActive(s, index) || this.landing(index) ? null : index;
    }

    private biteDue(s: BotWorldState): InventoryItem | null {
        const p = s.player!;
        const b = this.bite;
        const since = b ? s.tick - b.at : Infinity;
        // Behind a bite of its own only the clicks count: "You eat" shows late on a slow line, and counting from it would
        // make every bite wait for that too.
        if (p.hp <= 0 || since < BITE_TICKS || (since >= 3 * BITE_TICKS && eatDelayLeft(s) > 0)) return null;
        // One not seen gone yet still shows in its slot.
        const stale = b && foodCount(s) >= b.food && s.tick - b.at < 2 * BITE_TICKS ? b.slot : -1;
        const food = findFood({ ...s, inventory: s.inventory.filter(i => i.slot !== stale || i.count > 1) });
        if (!food || !isFood(food)) return null;
        const missing = p.maxHp - p.hp;
        const heals = sureHeal(food.name) || 1;
        const f = this.worst();
        const share = f && prayerActive(s, prayerIndex(PROTECT_STYLE[f.style])!) ? PROTECTED_SHARE : 1;
        const blow = Math.ceil((f?.level ?? 0) * HIT_PER_LEVEL * share);
        return missing >= heals || (p.hp <= blow && missing * 2 >= heals) ? food : null;
    }

    /** Hitting him back counts against an Iron Man, and no guard clicks it off in the epilogue. */
    private retaliateDue(s: BotWorldState): boolean {
        if (!s.autoRetaliateEnabled) this.retaliateClicks = 0;
        return (
            !!s.autoRetaliateEnabled &&
            this.retaliateClicks < MAX_RETALIATE_CLICKS &&
            s.tick - this.retaliateAt >= RETALIATE_TRY_TICKS
        );
    }

    /** A click or a bite is due. */
    due(s: BotWorldState): boolean {
        return this.on(s) && (this.clickDue(s) !== null || this.biteDue(s) !== null || this.retaliateDue(s));
    }

    /** Sends what is due, and waits for nothing. */
    *act(): Op<void> {
        const s = yield* ticks(0);
        if (!this.on(s) || !s.player || s.player.hp <= 0) return;
        if (this.retaliateDue(s)) {
            this.retaliateAt = s.tick;
            this.retaliateClicks++;
            yield* send({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'auto retaliate off' });
        }
        const index = this.clickDue(s);
        if (index !== null) {
            this.clickAt = s.tick;
            if (!this.lit.has(index)) yield* log(`${this.who()} attacks: praying ${PRAYERS[index]}`);
            this.lit.add(index);
            yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${PRAYERS[index]} on` });
        }
        const food = this.biteDue(s);
        if (!food) return;
        this.bite = { at: s.tick, slot: food.slot, food: foodCount(s) };
        const r = yield* sendEat(food);
        if (!r.ok) yield* log(`could not eat ${food.name}: ${r.message}`);
    }

    /** The prayers it switched on that may still be: whoever comes next switches them off. */
    leftOn(s: BotWorldState): string[] {
        const landing = s.tick - this.clickAt < PRAYER_LAND_TICKS;
        return [...this.lit].filter(i => landing || prayerActive(s, i)).map(i => PRAYERS[i]!);
    }

    /** The tick of its last click. */
    get clickedAt(): number {
        return this.clickAt;
    }

    /** Somebody else's click in this run, of the same landing time as its own. */
    clicked(at: number): void {
        this.clickAt = Math.max(this.clickAt, at);
    }
}

const attacks = new WeakMap<object, PlayerAttack>();
/** The run's record: one a context. */
export function playerAttack(ctx: ActionContext): PlayerAttack {
    let a = attacks.get(ctx);
    if (!a) attacks.set(ctx, (a = new PlayerAttack(index => !!ctx.prayerClicked?.(index))));
    return a;
}

const at = (s: BotWorldState) => ({ x: s.player!.worldX, z: s.player!.worldZ });
const exitsFrom = (s: BotWorldState) => {
    const here = at(s);
    if (here.z > 6400) return [DUNGEON_EXIT];
    return EXITS.toSorted((a, b) => chebyshev(here, a) - chebyshev(here, b));
};

/** How a flight ended. `out`: out of the Wilderness; `shaken`: nobody attacks any more; `time`: neither within AWAY_TICKS; `died`. */
export type Away = 'out' | 'shaken' | 'time' | 'died';

/** Ticks at 0 HP before the bot stands in Lumbridge: "Oh dear, you are dead!" comes about 4 after the blow (death.rs2). */
const DEATH_TICKS = 12;

/**
 * Gets away from the players that attack: a teleport where the runes and the Wilderness level allow one, else the way out,
 * standing still only while held. Prays and eats on every tick through `playerAttack`. It never ends on the tick it began in:
 * a caller that looks at the attack again would go round on the same state for ever.
 */
export function* getAway(ctx: ActionContext, maxTicks = AWAY_TICKS): Op<Away> {
    const start = ctx.state().tick;
    const how = yield* flee(ctx, maxTicks);
    if (ctx.state().tick === start) yield* ticks(1);
    return how;
}

function* flee(ctx: ActionContext, maxTicks: number): Op<Away> {
    const attack = playerAttack(ctx);
    const start = ctx.state().tick;
    let exit = 0;
    let refused = false;
    for (;;) {
        yield* attack.act();
        const s = ctx.state();
        if (!s.player) return 'time';
        if (s.player.hp <= 0) {
            yield* wait('the respawn', x => (x.player?.hp ?? 0) > 0, DEATH_TICKS);
            return 'died';
        }
        if (!standsInWilderness(s)) return 'out';
        if (!attack.on(s) && !attack.reachable(s)) return 'shaken';
        const left = maxTicks - (s.tick - start);
        if (left <= 0) return 'time';
        const spell: keyof typeof TELEPORTS | null = refused ? null : escapeSpell(s);
        if (spell) {
            const laws = countItems(s, LAW_RUNE);
            const r: TeleportResult = yield* castWhenFree(ctx, TELEPORTS[spell], { stop: x => attack.due(x) });
            // Cut short for a bite it is cast again; with the rune gone the jump is on its way.
            refused = !r.ok && !attack.due(ctx.state()) && countItems(ctx.state(), LAW_RUNE) >= laws;
            if (r.ok) yield* log(`teleported out with ${TELEPORTS[spell].name}`);
            else if (refused) yield* log(`${TELEPORTS[spell].name} failed: ${r.message}`);
            if (ctx.state().tick === s.tick) yield* ticks(1);
            continue;
        }
        const held = attack.held(s);
        if (held && !attack.tries(s)) {
            yield* ticks(1);
            continue;
        }
        const exits = exitsFrom(s);
        const to = exits[exit % exits.length]!;
        const w = yield* walkTo(ctx, to.x, to.z, 3, {
            maxTicks: Math.min(held ? 1 : WALK_LEG_TICKS, left),
            reserveTicks: 0,
            done: x =>
                attack.due(x) ||
                (!held && attack.held(x)) ||
                !standsInWilderness(x) ||
                (!refused && escapeSpell(x) !== null) ||
                (!attack.on(x) && !attack.reachable(x)),
        });
        if (!w.ok && w.reason !== 'timeout') {
            yield* log(`way out to (${to.x},${to.z}): ${w.message}`);
            exit++;
            yield* ticks(1);
        } else if (ctx.state().tick === s.tick) yield* ticks(attack.due(ctx.state()) ? 0 : 1);
    }
}

export const PLAYER_DEFENCE = 'player-defence';
export const PLAYER_ATTACK = 'player-attack';

/** Off for a run that turned both off: `disengage` and every task keep them. */
export const playerDefenceGuard: TaskGuard = {
    name: PLAYER_DEFENCE,
    policy: 'suspend',
    critical: true,
    urgent: true,
    episode: () => ({}),
    when: (s, run) => playerAttack(run).due(s),
    run: (_s, run) => playerAttack(run).act(),
};

/** What a run makes of an attack (TaskDef.whenAttacked), for the state it comes in. */
export type WhenAttacked = 'ends' | 'goes-on' | 'own-way';

/** The code of a run that an attack ended. */
export const ATTACKED_OUTCOME = {
    attacked: 'A player attacked in the Wilderness; the bot got away from him, or out of time trying.',
};

export const playerAttackGuard = (whenAttacked: (s: BotWorldState) => WhenAttacked): TaskGuard => ({
    name: PLAYER_ATTACK,
    policy: 'abort',
    critical: true,
    urgent: true,
    outcomes: ATTACKED_OUTCOME,
    episode: () => ({}),
    when: (s, run) => playerAttack(run).on(s) && whenAttacked(s) !== 'own-way',
    *run(fired, run: GuardRun) {
        const p = fired.player!;
        const where = `(${p.worldX},${p.worldZ}), HP ${p.hp}/${p.maxHp}`;
        const attack = playerAttack(run);
        const who = attack.who();
        yield* log(`${who} attacks at ${where}: getting away`);
        const goesOn = whenAttacked(fired) === 'goes-on';
        const how = yield* getAway(run);
        const now = run.state().player;
        yield* log(`away (${how}) at (${now?.worldX},${now?.worldZ}), HP ${now?.hp}`);
        if (goesOn && (how === 'out' || how === 'shaken')) return;
        return { fail: `${who} attacked at ${where}; ${how} at HP ${now?.hp}`, code: 'attacked' };
    },
});

/** The styles of the players that may be hitting the bot, by one state alone: the strongest first. */
export function playerStyles(s: BotWorldState): PvpStyle[] {
    if (!standsInWilderness(s)) return [];
    const near = recentlyHit(s)
        ? hitters(s)
        : s.nearbyPlayers.filter(o => skulled(o) && inReach(s, o) && targetsBot(s, o));
    return near.toSorted((a, b) => b.combatLevel - a.combatLevel).map(weaponStyle);
}
