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
// cast; it lets go once the caster is more than 10 tiles away. It does not stop a bite, a prayer or a teleport
// (teleport.rs2 asks for the Wilderness level, 20 at most, and the runes). A player may attack only where the levels differ by
// no more than the Wilderness level, so the way out is over at the line where that ends for this attacker.
import type { BotWorldState, InventoryItem, NearbyPlayer } from '../../sdk/types';
import { PRAYER_LEVELS } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import { eatDelayLeft, sendEat } from '../actions/eat';
import { prayerActive, prayerIndex, PRAYERS, PROTECT_STYLE } from '../actions/prayer';
import { castWhenFree, LAW_RUNE, type TeleportResult, TELEPORTS } from '../actions/teleport';
import { walkTo } from '../actions/walk';
import { log, type Op, send, ticks } from '../core/op';
import { escapeSpell } from './epilogue';
import { sureHeal } from './food';
import { attackers, findFood, foodCount, isFood, type GuardRun, recentlyHit, type TaskGuard } from './interrupts';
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
/** Ticks between two bites, as the server takes them. */
const BITE_TICKS = 3;
/** `human_castentangle` and its staff form (seq.pack): Bind, Snare and Entangle. */
export const HOLD_CASTS: readonly number[] = [710, 1161];
/** Ticks of a hold by the spot animation it shows on the bot (spotanim.pack `bind_impact`, `snare_impact`, `entangle_impact`). */
export const HOLDS: Readonly<Record<number, number>> = { 181: 8, 180: 16, 179: 24 };
/** After a hold no other takes for 5 ticks (pvp_magic.rs2); with this many gone a click still lands before one can. */
const AFTER_HOLD_TICKS = 2;
const HELD_MESSAGE = /^a magical force stops you from moving/i;
/** A level-126 player's whip hit 33 unprotected in the recorded death: this share of his level, rounded up. */
const HIT_PER_LEVEL = 0.27;
/** What a protection leaves of the highest hit (pvp_combat_damage.rs2). */
const PROTECTED_SHARE = 0.6;
/** The most ticks one flight goes on: longer than the way out from the deepest place a plan goes to. */
export const AWAY_TICKS = 400;
/** Ticks of a walk before the attack is looked at again; what is due cuts it short anyway. */
const WALK_LEG_TICKS = 20;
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

const skulled = (o: NearbyPlayer) => ((o.headicons ?? 0) & SKULL) !== 0;
const inReach = (s: BotWorldState, o: NearbyPlayer) => o.distance <= ATTACKER_REACH && playerCanAttack(s, o);
/** The client gives a player's target by index and lists every player but the bot: a target not listed is the bot. */
const targetsBot = (s: BotWorldState, o: NearbyPlayer) =>
    o.combatTargetType === 'player' && !s.nearbyPlayers.some(p => p.index === o.combatTargetIndex);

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
    private tick = -Infinity;
    private lastSign = -Infinity;
    private clickAt = -Infinity;
    private bite: { at: number; slot: number; food: number } | null = null;
    private hold: { from: number; until: number } | null = null;
    private spot = -1;
    private readonly lit = new Set<number>();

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
        const near = s.nearbyPlayers.filter(o => skulled(o) && inReach(s, o));
        const cast = HOLDS[s.player.spotanimId];
        const newHold = cast !== undefined && s.player.spotanimId !== this.spot;
        this.spot = s.player.spotanimId;
        const hit = s.player.combat.lastDamageTick > before && this.byPlayer(s, near);
        for (const o of near) if (this.foes.has(o.index) || targetsBot(s, o) || hit || newHold) this.see(o);
        for (const [index, f] of this.foes) {
            const o = s.nearbyPlayers.find(p => p.index === index);
            f.can = !!o && playerCanAttack(s, o);
            if (!o) continue;
            this.see(o);
            f.seenAt = s.tick;
            if (f.can && targetsBot(s, o)) this.lastSign = s.tick;
        }
        if ((hit || newHold) && this.foes.size > 0) this.lastSign = s.tick;
        if (newHold) {
            const half = prayerActive(s, prayerIndex(PROTECT_STYLE.magic)!);
            this.hold = { from: s.tick, until: s.tick + (half ? cast / 2 : cast) };
        } else if (this.foes.size > 0) {
            const told = s.gameMessages.some(m => m.type === 0 && m.tick > before && HELD_MESSAGE.test(m.text));
            // The cast was missed, or it lasts longer than reckoned: looked at again in two ticks.
            if (told && !this.held(s)) this.hold = { from: s.tick, until: s.tick + 2 };
        }
        return this;
    }

    /** Whether a hit of now is a player's: one is near, and no monster at the bot's side that he stands away from. */
    private byPlayer(s: BotWorldState, near: readonly NearbyPlayer[]): boolean {
        if (near.length === 0) return false;
        return attackers(s).length === 0 || near.some(o => (o.animId ?? -1) !== -1 || o.distance <= 1);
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
        this.lastSign = -Infinity;
        this.hold = null;
        this.spot = -1;
    }

    /** A player attacks the bot, or did a moment ago. */
    on(s: BotWorldState): boolean {
        this.note(s);
        return this.foes.size > 0 && s.tick - this.lastSign < PLAYER_QUIET_TICKS;
    }

    /** The bot cannot walk. */
    held(s: BotWorldState): boolean {
        return !!this.hold && s.tick < this.hold.until;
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
        const meetsHold =
            f.style === 'melee' && f.holds && s.tick >= (this.hold?.until ?? -Infinity) + AFTER_HOLD_TICKS;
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
        if (p.hp <= 0 || (b && s.tick - b.at < BITE_TICKS) || eatDelayLeft(s) > 0) return null;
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

    /** A click or a bite is due. */
    due(s: BotWorldState): boolean {
        return this.on(s) && (this.clickDue(s) !== null || this.biteDue(s) !== null);
    }

    /** Sends what is due, and waits for nothing. */
    *act(): Op<void> {
        const s = yield* ticks(0);
        if (!this.on(s)) return;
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
}

const attacks = new WeakMap<object, PlayerAttack>();
/** The run's record: one a context. */
export function playerAttack(ctx: ActionContext): PlayerAttack {
    let a = attacks.get(ctx);
    if (!a) attacks.set(ctx, (a = new PlayerAttack(index => !!ctx.prayerLanding?.(index))));
    return a;
}

const at = (s: BotWorldState) => ({ x: s.player!.worldX, z: s.player!.worldZ });
const exitsFrom = (s: BotWorldState) => {
    const here = at(s);
    if (here.z > 6400) return [DUNGEON_EXIT];
    return EXITS.toSorted((a, b) => chebyshev(here, a) - chebyshev(here, b));
};

/** How a flight ended. `out`: out of the Wilderness; `shaken`: nobody attacks any more; `time`: neither within AWAY_TICKS. */
export type Away = 'out' | 'shaken' | 'time';

/**
 * Gets away from the players that attack: a teleport where the runes and the Wilderness level allow one, else the way out,
 * standing still only while held. Prays and eats on every tick through `playerAttack`.
 */
export function* getAway(ctx: ActionContext, maxTicks = AWAY_TICKS): Op<Away> {
    const attack = playerAttack(ctx);
    const start = ctx.state().tick;
    let exit = 0;
    let refused = false;
    for (;;) {
        yield* attack.act();
        const s = ctx.state();
        if (!s.player || s.player.hp <= 0) return 'time';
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
        if (attack.held(s)) {
            yield* ticks(1);
            continue;
        }
        const exits = exitsFrom(s);
        const to = exits[exit % exits.length]!;
        const w = yield* walkTo(ctx, to.x, to.z, 3, {
            maxTicks: Math.min(WALK_LEG_TICKS, left),
            reserveTicks: 0,
            done: x =>
                attack.due(x) ||
                attack.held(x) ||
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
        if (goesOn && how !== 'time') return;
        return { fail: `${who} attacked at ${where}; ${how} at HP ${now?.hp}`, code: 'attacked' };
    },
});

/** The styles of the players that may be hitting the bot, by one state alone: the strongest first. */
export function playerStyles(s: BotWorldState): PvpStyle[] {
    if (!standsInWilderness(s)) return [];
    const near = s.nearbyPlayers.filter(o => skulled(o) && inReach(s, o) && (targetsBot(s, o) || recentlyHit(s)));
    return near.toSorted((a, b) => b.combatLevel - a.combatLevel).map(weaponStyle);
}
