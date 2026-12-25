// Keeping the bot alive after a run: again and again the first of MOVES that has something to do on the state as it is,
// until one says how it ended. The list is the order of precedence; each move says itself when it is its turn.
import type { BotWorldState, InventoryItem, PlayerState } from '../../../sdk/types';
import type { ActionContext } from '../../actions/context';
import { closeBank } from '../../actions/bank';
import { dismiss } from '../../actions/dismiss';
import { eat, EAT_ATTEMPT_TICKS, eatDelayLeft } from '../../actions/eat';
import { prayerActive, prayerIndex, PRAYERS, PROTECT_STYLE, setPrayer } from '../../actions/prayer';
import { RETALIATE_TRIES, setAutoRetaliate } from '../../actions/retaliate';
import { closeShop } from '../../actions/shop';
import { castWhenFree, LAW_RUNE, TELEPORT_WAIT_TICKS, TELEPORTS } from '../../actions/teleport';
import { walkTo } from '../../actions/walk';
import { log, type Op, send, ticks, wait } from '../../core/op';
import { nearestBank } from '../banks';
import { embattled } from '../calm';
import { UNDERGROUND_Z } from '../connectors';
import { hunterInReach } from '../exposure';
import {
    attackers,
    diedSince,
    findFood,
    inFight,
    isOthersFight,
    lowForAttackers,
    onlyOwnFight,
    ownFight,
    recentlyHit,
} from '../interrupts';
import { getAway, playerAttack } from '../player-guard';
import { isPoisoned } from '../poison';
import { attackable, facingPlayer, hpBelow, isLowHp } from '../threat';
import { chebyshev, countItems } from '../util';
import { wayPrayerAt } from '../way';
import { standsInWilderness, wildernessLevel } from '../wilderness';
import type { EpilogueEnd, EpilogueOptions } from '../epilogue';
import { LOGOUT_COMBAT_TICKS, LOGOUT_COMPONENT, LOGOUT_OVERTIME_TICKS, LogoutWatch, RETRY_WAIT_TICKS } from './logout';
import { antidoteIn, bankRecovery } from './recovery';
import { PRAYER_LAND_TICKS, protectionAgainst } from './styles';
import { castClicks, ESCAPE_SPELLS, escapeSpell, RECOVERY_SPELLS } from './teleport-out';
import { FLEE_TOLERANCE, FLEE_WAYS, fleeDestinations, foeOf, nearestAttackable, type Point, WaysOut } from './ways-out';

/** Ticks one walk leg may take; HP and the fight are re-read between legs. */
export const FLEE_LEG_TICKS = 10;
/** Walk legs before it stands its ground. */
export const MAX_FLEE_LEGS = 6;
/** Ticks one walk leg toward the exit (the nearest bank) may take: its route is planned across floors. */
const EXIT_LEG_TICKS = 30;
/** Ticks before the very end at which the teleport is cast, food or no food: the cast, and an eat begun before. */
const CAST_RESERVE_TICKS = TELEPORT_WAIT_TICKS + EAT_ATTEMPT_TICKS;
/** Ticks after a cast was broken off in which its law rune may still be seen to go. */
const RUNE_LAG_TICKS = 3;
/** Eats that showed no effect before it gives up eating. */
const MAX_EATS = 12;
/** HP lost since a walk leg began, as a fraction of max HP, that counts as the fight following (a teleport). */
const LOSING_FRACTION = 0.15;

/** What a move came to: the pass begins again, the next move has its turn, or it is over. */
type Next = 'again' | 'on' | EpilogueEnd;

/** What a pass goes by: the state it began on, and what that alone says. */
interface Pass {
    s: BotWorldState;
    p: PlayerState;
    /** Ticks past the budget; below 0 while there are some left. */
    over: number;
    /** Ticks a move may take. */
    left: number;
    /** Why the bot cannot be left where it stands (Leave.exposed). */
    unsafe: string | null;
    /** Nothing attacks any more. */
    clear: boolean;
    lowHp: boolean;
    food: InventoryItem | undefined;
}

const MOVES = [
    'getAwayFromPlayers',
    'pray',
    'endIfSafe',
    'stopHittingPlayers',
    'endOutOfTime',
    'eatUp',
    'logOut',
    'waitOutTheHits',
    'teleportOut',
    'fightItsOwnFight',
    'makeForTheBank',
    'standItsGround',
    'walkAway',
] as const satisfies readonly (keyof KeepAlive)[];

/** The bot died on or after `tick`: it lies dead (the server says so some ticks later), or was told so. */
export const deadSince = (s: BotWorldState, tick: number): boolean => s.player?.hp === 0 || diedSince(s, tick);

export class KeepAlive {
    /** What it did, in order (Epilogue.actions). */
    private readonly actions: string[];
    private readonly deadline: number;
    private readonly overtime: number;
    private readonly attack: ReturnType<typeof playerAttack>;

    /** An antipoison was drunk here, whatever the messages show yet. */
    private cured = false;
    private eats = 0;

    private readonly ways: WaysOut;
    /** The planned ways out, best first, and which of them is next. */
    private readonly destinations: Point[];
    private destination = 0;
    /** Ways past the planned ones found closed: the next fresh one is tried. */
    private detour = 0;
    private legs = 0;
    /** A leg was run and the fight came along. */
    private stalled = false;
    /** The HP a leg began with. */
    private hpMark: number;
    /** It holds no more: it was low, or an attacker outlevels it (EpilogueOptions.cautiousHold). */
    private shy = false;
    private held = false;
    private saidNoRetaliation = false;

    private teleported = false;
    /** The law runes before the first cast: fewer later on means it was taken after all. */
    private lawsAtCast: number | null = null;
    /** The tick a cast was broken off to eat. */
    private castCutAt = -Infinity;

    /** Something has shown itself to get away from. */
    private seenFoe = false;
    /** Ways refused since the last leg walked. */
    private refused = 0;
    /** The walk to the bank is under way; refused, or not to be made. */
    private exiting = false;
    private exitClosed = false;

    private retaliateClicks = 0;
    private logoutPressed = false;
    private readonly logout: LogoutWatch;

    /** The protection clicks are not waited for: a wait is a tick with no eat. */
    private prayerSentAt = -Infinity;
    /** The prayers it switched on, or found on for the same end: off again once safe. */
    private readonly prayed: Set<number>;
    /** In the middle of a plan a protection that is on is the plan's to keep: put back if ours replaced it. */
    private readonly plans: string[];

    /** `now` is the state it starts on, `startTick` the epilogue's first. */
    constructor(
        private readonly ctx: ActionContext,
        private readonly o: EpilogueOptions & { actions: string[]; budgetTicks: number },
        now: BotWorldState,
        private readonly startTick: number,
    ) {
        this.actions = o.actions;
        this.logout = o.logout ?? new LogoutWatch(s => this.poisoned(s));
        this.deadline = startTick + o.budgetTicks;
        this.overtime = o.overtimeTicks ?? 0;
        this.attack = playerAttack(ctx);
        this.ways = new WaysOut(ctx.pathfinder);
        this.destinations = fleeDestinations(now, o.safe ?? null);
        this.hpMark = now.player?.hp ?? 0;
        const prayed = new Set((o.prayed ?? []).flatMap(name => prayerIndex(name) ?? []));
        this.prayed = prayed;
        this.plans = o.cautiousHold
            ? Object.values(PROTECT_STYLE).filter(name => {
                  const index = prayerIndex(name)!;
                  return prayerActive(now, index) && !prayed.has(index);
              })
            : [];
    }

    *play(now: BotWorldState): Op<EpilogueEnd> {
        yield* this.clearTheScreen(now);
        let ended = yield* this.getClear();
        yield* this.putPrayersBack();
        if (ended === 'safe' && this.poisoned(this.ctx.state())) ended = yield* this.treatPoison();
        const { leave } = this.o;
        if (leave && (ended === 'safe' || ended === 'poisoned' || ended === 'timeout'))
            ended = yield* this.leaveTheGame(ended);
        // Safe only now.
        if (leave && ended !== 'logged out') yield* this.putPrayersBack();
        return ended !== 'logged out' && deadSince(this.ctx.state(), this.startTick) ? 'died' : ended;
    }

    private *getClear(): Op<EpilogueEnd> {
        for (;;) {
            const next = yield* this.pass();
            if (next !== 'again') return next;
        }
    }

    private *pass(): Op<Exclude<Next, 'on'>> {
        const s = this.ctx.state();
        const p = s.player;
        if (!p) return 'no player in state';
        // Dying clears combat: without this it would read as safe.
        if (this.died(s)) return 'died';
        const pass = this.look(s, p);
        for (const move of MOVES) {
            const turn = this[move](pass);
            const next = typeof turn === 'string' ? turn : yield* turn;
            if (next !== 'on') return next;
        }
        return 'again';
    }

    private look(s: BotWorldState, p: NonNullable<BotWorldState['player']>): Pass {
        const over = s.tick - this.deadline;
        return {
            s,
            p,
            over,
            left: over < 0 ? -over : EXIT_LEG_TICKS,
            unsafe: this.exposed(s),
            clear: !inFight(s),
            lowHp: lowForAttackers(s),
            food: findFood(s),
        };
    }

    // ---- the moves, in order ----

    /** Players that attack come before all else (lib/player-guard.ts). */
    *getAwayFromPlayers({ s, p }: Pass): Op<Next> {
        const { ctx, attack } = this;
        if (!attack.on(s)) return 'on';
        const spare = this.deadline + this.overtime - s.tick;
        if (spare <= 0) return 'timeout';
        const how = yield* getAway(ctx, spare);
        for (const name of attack.leftOn(ctx.state())) this.prayed.add(prayerIndex(name)!);
        this.prayerSentAt = Math.max(this.prayerSentAt, attack.clickedAt);
        this.actions.push(`got away from ${attack.who()} (${how}, hp ${p.hp} to ${ctx.state().player?.hp})`);
        return 'again';
    }

    /** The protection against what hits it. Not when the logout button is about to be pressed: it goes first. */
    *pray({ s: seen }: Pass): Op<Next> {
        if (this.mayLogOut(seen)) return 'on';
        const s = this.ctx.state();
        // One the run left on is turned off once safe too, but not the plan's.
        const wanted = inFight(s) ? protectionAgainst(s) : null;
        if (!this.o.cautiousHold && wanted !== null && prayerActive(s, wanted)) this.prayed.add(wanted);
        const index = this.protectionDue(s);
        if (index === null) return 'on';
        this.prayerSentAt = s.tick;
        this.attack.clicked(s.tick);
        if (!this.prayed.has(index)) yield* log(`epilogue: praying ${PRAYERS[index]}`);
        this.prayed.add(index);
        yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${PRAYERS[index]} on` });
        return 'on';
    }

    /**
     * Out of combat is not safe while hits still land (a ranged attacker out of reach): wait for RECENT_HIT_TICKS
     * without one.
     */
    endIfSafe({ s, clear, unsafe }: Pass): Next {
        return clear && !recentlyHit(s) && !unsafe ? 'safe' : 'on';
    }

    /** Hitting a player back counts against an Iron Man (interrupts.ts playerFightGuard). */
    *stopHittingPlayers({ s }: Pass): Op<Next> {
        if (!s.autoRetaliateEnabled || !standsInWilderness(s) || this.retaliateClicks++ >= RETALIATE_TRIES) return 'on';
        yield* setAutoRetaliate(false);
        return 'again';
    }

    /**
     * Past the budget only while still hit with food to eat, or a teleport to cast once that is gone (`castDue`). One that
     * got clear there waits out the hit-recency window, to end `safe`.
     */
    endOutOfTime({ s, over, clear, food }: Pass): Next {
        if (over < 0) return 'on';
        const goesOn = over < this.overtime && (clear ? recentlyHit(s) : food || this.castDue(s));
        return goesOn ? 'on' : 'timeout';
    }

    *eatUp({ s, p, lowHp, food, left }: Pass): Op<Next> {
        const { ctx } = this;
        // Sticky: a leg away drops the attacker from reach, and its target may stay published a while.
        this.shy ||= !!this.o.cautiousHold && (lowHp || attackers(s).some(n => n.combatLevel > p.combatLevel));
        // The last cast goes first: bites that do not lift HP over the line would take all the time it has.
        if (!food || !this.eatDue(s) || this.castDue(s)) return 'on';
        const r = yield* eat(ctx, food, Math.min(EAT_ATTEMPT_TICKS, left));
        if (r.ok) this.actions.push('ate');
        else this.eats++;
        // The eat's HP is not a fall or a rise of the fight's making.
        this.hpMark = ctx.state().player?.hp ?? this.hpMark;
        return 'again';
    }

    *logOut({ s }: Pass): Op<Next> {
        if (!this.mayLogOut(s)) return 'on';
        return (yield* this.pressLogout()) ? 'logged out' : 'again';
    }

    /**
     * Only the hit-recency window is left (a won fight, no foe in view): there is nothing to flee or teleport from. An
     * exposed spot is still walked out of: the next monster there would hit.
     */
    *waitOutTheHits({ clear, unsafe }: Pass): Op<Next> {
        if (!clear || unsafe) return 'on';
        yield* ticks(1);
        return 'again';
    }

    *teleportOut(pass: Pass): Op<Next> {
        const { ctx } = this;
        const { s, p, over, left, clear, lowHp, food } = pass;
        const stranded = this.stranded(s);
        const atHold = this.atHold(pass);
        // With auto-retaliate off the bot would not defend itself where it stands.
        const defenceless = s.autoRetaliateEnabled === false;
        this.teleported ||= this.lawsAtCast !== null && countItems(s, LAW_RUNE) < this.lawsAtCast;
        if (!clear && atHold && defenceless && !this.saidNoRetaliation) {
            this.saidNoRetaliation = true;
            this.actions.push('retaliate off');
            yield* log('epilogue: retaliate off, the bot would not defend itself where it stands');
        }
        const spell =
            !this.teleported && left >= TELEPORT_WAIT_TICKS
                ? escapeSpell(s, stranded ? RECOVERY_SPELLS : ESCAPE_SPELLS)
                : null;
        if (clear || !spell) return 'on';
        // The fight came along a walk leg when HP fell by a real amount, or is under the eat line and still falling.
        const losing =
            this.legs > 0 &&
            (this.hpMark - p.hp >= Math.ceil(p.maxHp * LOSING_FRACTION) || (lowHp && p.hp < this.hpMark));
        // A bot to be left cannot stand and defend: a logout needs the hits to stop.
        const mustGo =
            this.castDue(s) ||
            (lowHp && !food) ||
            stranded ||
            losing ||
            (!!this.o.leave && over >= 0) ||
            (atHold && (defenceless || this.o.leave));
        if (!mustGo) return 'on';
        // The cast broken off may have been taken: no second one before that would show.
        if (s.tick - this.castCutAt < RUNE_LAG_TICKS) {
            yield* ticks(1);
            return 'again';
        }
        // One click may be lost (a random event that is due eats it), and a second try may come too late.
        const laws = countItems(s, LAW_RUNE);
        this.lawsAtCast = laws;
        const last = this.castDue(s);
        const cut = (x: BotWorldState) => (!last && this.eatDue(x)) || this.died(x);
        const r = yield* castWhenFree(ctx, TELEPORTS[spell], { clicks: castClicks(left), stop: cut });
        // Broken off to eat with no rune gone, it is still to be cast, once the runes have been looked at again.
        const spent = countItems(ctx.state(), LAW_RUNE) < laws;
        this.teleported = r.ok || r.reason !== 'no-teleport' || spent || !cut(ctx.state());
        if (!this.teleported) this.castCutAt = ctx.state().tick;
        if (r.ok) this.actions.push(`teleported ${spell}`);
        else yield* log(`epilogue: ${TELEPORTS[spell].name} failed: ${r.message}`);
        return 'again';
    }

    /** A fight the bot chose and is winning (HP above the eat line): fight on, eating as above. */
    *fightItsOwnFight(pass: Pass): Op<Next> {
        return this.holdsOwn(pass) ? yield* this.hold('fighting its own target with HP fine') : 'on';
    }

    /**
     * Still hit and no way off left, or low on HP: the nearest bank, ladders and all, as somewhere the attacker can be
     * left behind. Only once something has shown itself to get away from, and while it is after the bot.
     */
    *makeForTheBank(pass: Pass): Op<Next> {
        const { s, p, left, clear, lowHp } = pass;
        const { ctx } = this;
        const atHold = this.atHold(pass);
        const foe = foeOf(s);
        this.seenFoe ||= foe !== null;
        if (clear || !(atHold || lowHp) || this.exitClosed || !this.seenFoe) return 'on';
        const here = { x: p.worldX, z: p.worldZ };
        const bank = nearestBank({ level: p.level, ...here });
        // A bank that is deeper from here may not be from where the flee gets to: that alone does not close the way.
        if (!bank || chebyshev(here, bank.stand) <= FLEE_TOLERANCE) {
            this.exitClosed = true;
            return 'on';
        }
        const { stand } = bank;
        // Never deeper into the Wilderness: from deep in it the nearest bank is the Mage Arena's, to the north.
        const deeper = wildernessLevel(p.level, p.worldX, p.worldZ) > 0 && stand.z >= p.worldZ % UNDERGROUND_Z;
        // A low bot with ways left to flee does not walk back past the foe for it.
        const past =
            !atHold && !!foe && (stand.x - here.x) * (here.x - foe.x) + (stand.z - here.z) * (here.z - foe.z) < 0;
        const astray = (x: BotWorldState) => this.letGo(x) || this.astray(x, stand);
        if (deeper || past || astray(s)) return 'on';
        if (!this.exiting) yield* log(`epilogue: making for the bank at (${stand.x},${stand.z})`);
        this.exiting = true;
        const w = yield* walkTo(ctx, stand.x, stand.z, FLEE_TOLERANCE, {
            level: stand.level,
            maxTicks: Math.min(EXIT_LEG_TICKS, left),
            reserveTicks: 0,
            done: x => this.legCut(x) || (!inFight(x) && !recentlyHit(x)) || astray(x),
        });
        yield* this.haltIfLetGo();
        if (w.ok || w.reason === 'timeout') {
            this.actions.push('walked');
            // A leg that ended where it began would spin; one cut to eat or pray acts at once.
            if (!this.legCut(ctx.state())) yield* ticks(1);
        } else {
            this.exitClosed = true;
            yield* log(`epilogue: no way out to the bank at (${stand.x},${stand.z}): ${w.message}`);
        }
        return 'again';
    }

    /**
     * The fight follows (a chasing foe) or no way is open: stand and defend (auto-retaliate), eating or
     * teleporting as above, until it ends or the time is up.
     */
    *standItsGround(pass: Pass): Op<Next> {
        const { s, clear } = pass;
        const canStand = s.autoRetaliateEnabled !== false && !this.o.leave && !this.shy;
        if (clear || !canStand || !this.atHold(pass)) return 'on';
        return yield* this.hold('could not shake the attacker');
    }

    /** One leg away: along the planned ways, then, where standing still would not do, from where the bot is now. */
    *walkAway(pass: Pass): Op<Next> {
        const { ctx } = this;
        const { s, p, left } = pass;
        if (this.mayStay(s)) {
            yield* ticks(1);
            return 'again';
        }
        const onward = pass.clear || this.atHold(pass);
        const goal = onward ? this.freshWay(s) : this.destinations[this.destination];
        if (!goal) {
            yield* ticks(1);
            return 'again';
        }
        const way = this.ways.toward(goal, ctx.state());
        if (!way || this.astray(ctx.state(), way)) {
            // No route, or one to the next foe: the next way, at once. With none left the planned ones are done and it holds where it is.
            this.wayClosed(onward);
            this.refused++;
            // Every turn from here closed: a tick before the next look, from a foe that may have moved.
            if (onward && this.detour % FLEE_WAYS === 0) yield* ticks(1);
            return 'again';
        }
        this.legs++;
        this.hpMark = p.hp;
        const w = yield* walkTo(ctx, way.x, way.z, FLEE_TOLERANCE, {
            maxTicks: Math.min(FLEE_LEG_TICKS, left),
            reserveTicks: 0,
            done: x => this.legCut(x) || this.astray(x, way),
        });
        if (this.astray(ctx.state(), way)) yield* this.haltIfLetGo();
        this.refused = 0;
        if (w.ok || w.reason === 'timeout') {
            this.actions.push('walked');
            // HP fell and the fight is still on: running does not shake it. A leg cut short has not been run.
            const after = ctx.state();
            // Broken off to eat: that leg is not one of the MAX_FLEE_LEGS. Eats are bounded, so the legs still are.
            if (this.eatDue(after)) this.legs--;
            if (!this.legCut(after) && inFight(after) && (after.player?.hp ?? this.hpMark) < this.hpMark)
                this.stalled = true;
        } else {
            this.wayClosed(onward);
            yield* log(`epilogue: could not walk to (${goal.x},${goal.z}): ${w.message}`);
            // A refusal that took no tick must not spin.
            yield* ticks(1);
        }
        return 'again';
    }

    // ---- once clear, or out of time ----

    /** Safe: what it prayed goes off. Still attacked, or where it may be, it stays on, as nothing watches the bot from here. */
    private *putPrayersBack(): Op<void> {
        const { ctx, prayed } = this;
        const s = ctx.state();
        if (!s.inGame || inFight(s) || recentlyHit(s) || this.exposed(s)) return;
        for (const index of prayed) {
            // In the middle of a plan the walk on through a dangerous stretch needs it: that walk switches it off.
            if (this.o.cautiousHold && index === wayPrayerAt(s)) continue;
            const r = yield* setPrayer(ctx, PRAYERS[index]!, false);
            if (!r.ok) yield* log(`epilogue: ${r.message}`);
        }
        for (const name of prayed.size > 0 ? this.plans : []) {
            const r = yield* setPrayer(ctx, name, true);
            if (!r.ok) yield* log(`epilogue: ${r.message}`);
        }
    }

    /** Cures and feeds a poisoned bot nothing attacks, from a bank where the pack holds neither. */
    private *treatPoison(): Op<EpilogueEnd> {
        const { ctx, actions } = this;
        const hp = () => `hp ${ctx.state().player?.hp}/${ctx.state().player?.maxHp}`;
        yield* this.drink();
        yield* this.eatAll();
        // Still poisoned with nothing to eat (no antipoison, or the drink failed).
        if (this.poisoned(ctx.state()) && !findFood(ctx.state())) {
            yield* log(`epilogue: poisoned with no food at ${hp()}: going to a bank`);
            yield* bankRecovery(ctx, this.deadline, actions, this.teleported);
            yield* log(`epilogue: from the bank, ${hp()}`);
            // Food first: the next hit may land before an antipoison does anything for a bot this low.
            yield* this.eatAll();
            yield* this.drink();
            yield* this.eatAll();
        }
        if (this.died(ctx.state())) return 'died';
        return this.poisoned(ctx.state()) ? 'poisoned' : 'safe';
    }

    /** Logs out a bot still poisoned, under attack or exposed: out of the game it is safe (poison waits for the next login). */
    private *leaveTheGame(ended: 'safe' | 'poisoned' | 'timeout'): Op<EpilogueEnd> {
        const { ctx } = this;
        const unsafe = () => {
            const s = ctx.state();
            return this.poisoned(s) || inFight(s) || !!this.exposed(s);
        };
        // Clear only shortly before the budget ran out: the server still refuses the button, so it is waited out past it.
        const until = () => {
            const s = ctx.state();
            const held = this.logout.held(s);
            // A foe on it may hit again at any tick, so its last hit sets no end: walking and pressing still beat being left there.
            const from =
                attackers(s).length > 0 || ownFight(s) ? this.deadline : Math.min(held, this.deadline + this.overtime);
            if (from < 0) return this.deadline;
            const end = Math.max(this.deadline, from + LOGOUT_OVERTIME_TICKS);
            const last = this.deadline + LOGOUT_OVERTIME_TICKS + (this.o.holdOutTicks ?? 0);
            // With food, or a press it lives to see, holding out beats being left beside a foe.
            const holdsOut = (inFight(s) || this.exposed(s)) && (findFood(s) || this.logout.nextPress(s) < last);
            return holdsOut ? Math.max(end, last) : end;
        };
        while (unsafe() && !this.died(ctx.state())) {
            if (this.logout.quiet(ctx.state())) {
                if (yield* this.pressLogout()) return 'logged out';
                const s = ctx.state();
                if (s.player) yield* this.eatUp({ ...this.look(s, s.player), left: EAT_ATTEMPT_TICKS });
            } else yield* this.holdOut(until());
            if (ctx.state().tick >= until()) break;
        }
        // Whatever held it let go of it before a logout took.
        if (ended === 'timeout' && !unsafe() && !recentlyHit(ctx.state()) && !this.died(ctx.state())) return 'safe';
        // Out of combat and still where it may be attacked: neither `safe` nor `timeout`.
        return ended !== 'poisoned' && !inFight(ctx.state()) && this.exposed(ctx.state()) ? 'exposed' : ended;
    }

    /**
     * One turn of the wait for the server to take the logout: protected and fed, out by a teleport if it has one, else on its way
     * as before the budget ran out. But for the teleport, each takes no longer than that wait (`end` at the latest), so that the
     * button is pressed no later for it.
     */
    private *holdOut(end: number): Op<void> {
        const { ctx } = this;
        const s = ctx.state();
        const left = Math.min(end, this.logout.nextPress(s)) - s.tick;
        // Poisoned only, it has nothing to walk from.
        if (s.player && left > 0 && (inFight(s) || this.exposed(s))) {
            const pass = { ...this.look(s, s.player), left };
            yield* this.pray(pass);
            const afterDelay = left - eatDelayLeft(s);
            const bites = afterDelay > 0 && (yield* this.eatUp({ ...pass, left: afterDelay })) !== 'on';
            const casts = !bites && (yield* this.teleportOut({ ...pass, left: end - s.tick })) !== 'on';
            if (!bites && !casts && left > 1) yield* this.walkAway(pass);
        }
        // A bite due too late ends a leg where it begins.
        if (ctx.state().tick === s.tick) yield* ticks(1);
    }

    // ---- what the moves ask and do ----

    private readonly exposed = (s: BotWorldState): string | null => this.o.leave?.exposed(s) ?? null;
    private readonly died = (s: BotWorldState): boolean => diedSince(s, this.startTick);
    private readonly poisoned = (s: BotWorldState): boolean => !this.cured && isPoisoned(s, this.o.poisonSeen);
    /** Poisoned with nothing to eat and no cure: only a bank helps. */
    private readonly stranded = (s: BotWorldState): boolean => this.poisoned(s) && !findFood(s) && !antidoteIn(s);

    /** The run's own eat line only says when to eat: teleports, holding and leaving go by the shared one. */
    private eatDue(s: BotWorldState): boolean {
        const { eatBelow } = this.o;
        const low =
            lowForAttackers(s) || (eatBelow !== undefined && hpBelow(s, eatBelow) && (inFight(s) || recentlyHit(s)));
        return this.eats < MAX_EATS && low && !!findFood(s);
    }

    /**
     * Past the budget, still attacked, and with food no longer what keeps the bot alive: none is left, or only the time of a
     * cast is. Nothing watches the bot from the end on, so a teleport it can still cast is not left uncast.
     */
    private castDue(s: BotWorldState): boolean {
        const over = s.tick - this.deadline;
        return (
            over >= 0 &&
            over < this.overtime &&
            inFight(s) &&
            !this.teleported &&
            (!findFood(s) || over >= this.overtime - CAST_RESERVE_TICKS) &&
            escapeSpell(s) !== null
        );
    }

    /** The server would take the logout now, and the bot may not stay here: a foe on its way need not get to hit it again. */
    private mayLogOut(s: BotWorldState): boolean {
        if (!this.o.leave || !this.logout.quiet(s)) return false;
        if (this.exposed(s)) return true;
        // Pressed with no answer, walking off may still end this one.
        return inFight(s) && !onlyOwnFight(s) && !this.logout.unanswered(s);
    }

    /** A walk leg breaks off for the logout, an eat, a change of prayer or the last cast. */
    private legCut(s: BotWorldState): boolean {
        return this.mayLogOut(s) || this.eatDue(s) || this.protectionDue(s) !== null || this.castDue(s);
    }

    /**
     * Nothing is hitting the bot any more, poison neither, and it has nothing to eat: the logout comes within LOGOUT_COMBAT_TICKS,
     * and another foe met meanwhile is worse than where it is.
     */
    private quiet(s: BotWorldState): boolean {
        return !!this.o.leave && !findFood(s) && !this.poisoned(s) && foeOf(s) === null;
    }

    /** Quiet, and nothing is coming for it either. */
    private letGo(s: BotWorldState): boolean {
        return this.quiet(s) && !facingPlayer(s).some(n => attackable(n) && !isOthersFight(s, n));
    }

    /**
     * Let go of, and nothing in view would come for it here: every way from here, the last safe spot's too, may lead back to what it
     * got away from, which is out of view.
     */
    private mayStay(s: BotWorldState): boolean {
        return this.letGo(s) && !standsInWilderness(s) && !hunterInReach(s, this.o.leave?.hunters);
    }

    /**
     * Quiet, and the way to `to` leads to the next foe. With one coming that is still better than to stand, once a whole turn of
     * other ways has been refused.
     */
    private astray(s: BotWorldState, to: Point): boolean {
        return (
            this.quiet(s) &&
            (this.refused < FLEE_WAYS || this.letGo(s)) &&
            this.ways.leadsToHunter(to, s, this.o.leave?.hunters)
        );
    }

    /** A leg broken off runs on to the tile last clicked: with nothing coming, a click on the bot's own takes the place of that one. */
    private *haltIfLetGo(): Op<void> {
        const s = this.ctx.state();
        if (!s.player || !this.letGo(s)) return;
        yield* send({ type: 'walkTo', x: s.player.worldX, z: s.player.worldZ, running: true, reason: 'stop' });
    }

    /** The protection to click now, null when none is due. Poison's hits are no attack to pray against. */
    private protectionDue(s: BotWorldState): number | null {
        if (!embattled(s)) return null;
        const index = protectionAgainst(s);
        if (index === null || prayerActive(s, index) || s.tick - this.prayerSentAt < PRAYER_LAND_TICKS) return null;
        // A click of the run before may still switch it on: another would switch it off again.
        const landing = this.o.landing?.some(
            c => prayerIndex(c.name) === index && s.tick >= c.at && s.tick - c.at < PRAYER_LAND_TICKS,
        );
        return landing || this.ctx.prayerClicked?.(index) ? null : index;
    }

    /**
     * It fights on where it stands: its own fight alone, HP fine. No fight is worth holding while stranded, whatever HP is
     * left now, nor in an exposed spot: one held there never ends in one the bot can be left in. A bot to be left stops
     * holding while there is still time to walk off and sit out the logout refusal.
     */
    private holdsOwn({ s, over, left, unsafe, lowHp }: Pass): boolean {
        return (
            !lowHp &&
            !this.stranded(s) &&
            !unsafe &&
            onlyOwnFight(s) &&
            (!this.o.leave || (over < 0 && left > LOGOUT_COMBAT_TICKS + FLEE_LEG_TICKS)) &&
            !this.shy
        );
    }

    /** Another's fight, and the planned ways out are spent, or running does not shake it. */
    private atHold(pass: Pass): boolean {
        const spent = !this.destinations[this.destination] || this.legs >= MAX_FLEE_LEGS || this.stalled;
        return spent && !this.holdsOwn(pass);
    }

    private *hold(why: string): Op<Next> {
        if (!this.held) yield* log(`epilogue: ${why}; holding position`);
        this.held = true;
        yield* ticks(1);
        return 'again';
    }

    /** A way out from here, past the leg cap. A shy bot drops the safe spot, which may lie back among the attackers. */
    private freshWay(s: BotWorldState): Point | undefined {
        const ways = fleeDestinations(s, this.shy ? null : (this.o.safe ?? null), foeOf(s) ?? nearestAttackable(s));
        return ways[this.detour % ways.length];
    }

    private wayClosed(onward: boolean): void {
        if (onward) this.detour++;
        else this.destination++;
    }

    private *drink(): Op<void> {
        const { ctx } = this;
        const item = antidoteIn(ctx.state());
        if (!item || this.died(ctx.state())) return;
        const r = yield* eat(ctx, item, Math.min(EAT_ATTEMPT_TICKS, Math.max(1, this.deadline - ctx.state().tick)));
        if (!r.ok) return void (yield* log(`epilogue: ${r.message}`));
        this.cured = true;
        this.actions.push('drank antipoison');
    }

    private *eatAll(): Op<void> {
        const { ctx } = this;
        // A death empties the pack: the food leaving it then is no eat.
        while (isLowHp(ctx.state()) && this.eats < MAX_EATS && !this.died(ctx.state())) {
            const food = findFood(ctx.state());
            if (!food) return;
            this.eats++;
            const r = yield* eat(ctx, food, EAT_ATTEMPT_TICKS);
            if (r.ok && !this.died(ctx.state())) this.actions.push('ate');
        }
    }

    /** Presses the logout button; true once the bot is out. */
    private *pressLogout(): Op<boolean> {
        const { ctx, actions } = this;
        const { leave } = this.o;
        if (!this.logoutPressed) {
            this.logoutPressed = true;
            yield* log(`epilogue: logging out: ${this.exposed(ctx.state()) ?? 'still not safe'}`);
            // The next login does not say it is poisoned: cure it first when the pack can.
            if (this.poisoned(ctx.state())) yield* this.drink();
            if (this.poisoned(ctx.state())) actions.push('left poisoned');
            actions.push('logout');
            leave?.loggingOut?.();
        }
        const { tick: pressed } = ctx.state();
        const held = this.logout.held(ctx.state());
        const waits = this.logout.press(ctx.state());
        yield* send({ type: 'clickComponent', componentId: LOGOUT_COMPONENT, reason: 'log out' });
        // Hit or refused, it stays in the game for now, and has to eat.
        const eats = (s: BotWorldState) => s.tick - pressed >= RETRY_WAIT_TICKS && this.eatDue(s);
        yield* wait('logged out', s => !s.inGame || this.logout.held(s) > held || eats(s), waits);
        return !ctx.state().inGame || !!leave?.gone?.();
    }

    /** Shuts what would swallow the moves. */
    private *clearTheScreen(now: BotWorldState): Op<void> {
        const { ctx } = this;
        // A bank or shop left open (a kill mid-banking) hides the inventory: the server drops the eat and the walk
        // under it. Close it first (dismiss leaves both alone).
        if (now.bank.isOpen) yield* closeBank(ctx);
        if (ctx.state().shop.isOpen) yield* closeShop(ctx);
        // A dialog swallows the eat and the walk; if it will not clear, the passes meet that.
        const cleared = yield* dismiss(ctx);
        if (!cleared.ok && cleared.reason === 'choice') yield* log(`epilogue: ${cleared.message}; proceeding`);
    }
}
