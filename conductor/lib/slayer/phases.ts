// The Slayer plans' phases, in the order a plan tries them (urgent states first). Each is one phase for every task: its params are
// computed from the view (`phase(task, v => ...)`), so what the task is decides the target, the bank, the skill and the prayer, and
// no phase is declared per monster, skill or bank. The rules are in rules.ts, the spot tables in spots.ts.
import { leastBite, nextBite } from '../food';
import { type Area, WORK_REACH } from '../area';
import { bankInView } from '../../actions/bank';
import { BANK_HP_SHARE, BANK_HURT_SHARE, HALE_HP_SHARE } from './food-floor';
import type { CastRule } from '../../actions/context';
import { givenUp } from '../pack-worth';
import { exactName, INVENTORY_SLOTS } from '../util';
import type { Phase, PlanView } from '../plan';
import type { EndedRun, TaskResult } from '../task';
import { phase } from '../plan';
import { guardLabel, isAttacked, ownFight } from '../interrupts';
import { justKilled, SLAYER_MASTERS, type SlayerMaster } from '../slayer';
import bank from '../../tasks/bank';
import combat, { DEFAULT_RESPAWN_WAIT_TICKS } from '../../tasks/combat';
import drink from '../../tasks/drink';
import eat from '../../tasks/eat';
import herblore from '../../tasks/herblore';
import interact from '../../tasks/interact';
import items from '../../tasks/items';
import shop from '../../tasks/shop';
import talk from '../../tasks/talk';
import wait from '../../tasks/wait';
import teleport from '../../tasks/teleport';
import travel from '../../tasks/travel';
import slayerMaster from '../../tasks/slayer-master';
import { place } from '../places';
import {
    RUNE_COINS_TAKEN,
    RUNE_TRIP_LOST,
    runeCoins,
    runeCounts,
    runeOrder,
    runeRoomShort,
    runeStoreFor,
    TELEPORT_RUNES,
} from './runes';
import {
    BREW_FAILED,
    CURE_PAIRS,
    cureBrewable,
    cureInputs,
    cureKitHeld,
    dosesDue,
    heldAntidote,
    STRENGTH_INPUTS,
    STRENGTH_PAIR,
    strengthBrewable,
} from './potions';
import {
    bankArea,
    BARRIER,
    COINS,
    DREZEL,
    DUNGEON_MET,
    ANTI_DRAGON_SHIELD,
    DUSTY_KEY,
    EAST_TRAPDOOR,
    inMorytania,
    inPaterdomusDungeon,
    JAIL_KEY,
    type Leg,
    SLAYER_SPOTS,
    type SlayerSpot,
} from './spots';
import {
    ARDOUGNE_CAST_FAILED,
    ASSIGN_PHASE,
    BARRIER_PHASE,
    CHECK_PHASE,
    ALTAR_PHASE,
    DRINK_FAILED,
    extrasToPutOn,
    deckLeg,
    DRAMEN_STAFF,
    DREZEL_PHASE,
    ENTER_PHASE,
    EXIT_PHASE,
    CAST_OUT_COUNT,
    CAST_OUT_PHASE,
    FIGHT_MAX_FAILS,
    FINISH_FOOD_FLOOR,
    finished,
    FOOD,
    GEM_COINS_PHASE,
    GEAR_MAX_FAILS,
    GEM_ITEM,
    GEM_MAX_PRICE,
    FINISH_MAX_TICKS,
    GEM_PHASE,
    hasGem,
    inCombat,
    LEAVE_CAST_PHASE,
    inZanaris,
    OPEN_PHASE,
    PAY_PHASE,
    fightPrayers,
    tollHp,
    REST_HP_SHARE,
    REST_TICKS,
    RESTOCK_PHASE,
    REGEAR_FAILED,
    RUNE_TRIP_FAILED,
    cureDue,
    DRAGON_TASK,
    EAT_BELOW,
    ANTIDOTE_PHASE,
    BANK_EAT_PHASE,
    POISON_BANK_PHASE,
    MIN_TRIP_FISH,
    slayerRules,
    type SlayerRules,
    SPARSE_MAX_FAILS,
    taskUnknown,
    trainSkill,
    worn,
    NEXT_ROOM_PHASE,
    SPARSE_FIGHT_PHASE,
    KEEP,
    missedKey,
    missedNowKey,
    ZANARIS_EXIT,
    bankHasFood,
    paceOf,
    packFoods,
    poisonedNow,
    MASTER_BANK,
    MELEE,
} from './rules';

const POISON_BANK_TRIES = 3;
/** The phases that may walk far with little to eat: each ends once `POISON_BANK_PHASE` is due. */
const LONG_WALKS: ReadonlySet<string> = new Set([
    'rune-coins',
    'rune-walk',
    'altar',
    'gear-coins',
    RESTOCK_PHASE,
    'via',
    'gem-coins',
    ASSIGN_PHASE,
]);

/** The way into and out of the Slayer Tower's Morytania, in the order they are picked (see spots.ts TOWER_SPOTS). */
function towerPhases(r: SlayerRules): Phase[] {
    const enter = (v: PlanView) => r.towerEntry(v);
    return [
        // Drezel's barrier talk once a run (stage 60 -> 61; at 61 it ends failed and harmless), then the barrier itself.
        phase(talk, DREZEL, {
            name: DREZEL_PHASE,
            when: v => enter(v) && r.drezelDue(v),
            onFail: 'continue',
            maxFails: 2,
        }),
        phase(interact, v => ({ ...BARRIER, at: { ...BARRIER.at, met: DUNGEON_MET, spells: r.walkCasts(v) } }), {
            name: BARRIER_PHASE,
            when: v => enter(v) && !r.drezelDue(v),
            onFail: 'continue',
            maxFails: 3,
        }),
        // Out by a teleport when the pack holds its runes: the trapdoor and the dungeon's ladder cost ~160 ticks.
        phase(teleport, v => ({ spell: r.castOut(v) ?? 'lumbridge' }), {
            name: CAST_OUT_PHASE,
            when: v =>
                (r.leavingMorytania(v) || (inPaterdomusDungeon(v) && !r.towerEntry(v))) && r.castOut(v) !== undefined,
            onFail: 'continue',
            maxFails: 2,
            // Only a cast that landed is a way out of Morytania made (the barrier's refusals are counted against them).
            counts: res => (res.status === 'done' ? [CAST_OUT_COUNT] : []),
        }),
        // Out: the temple's east trapdoor (the walker uses the barrier from the east only with the stage the state cannot show), then the dungeon's ladder.
        phase(
            interact,
            { target: 'loc' as const, name: '^Trapdoor$', option: '^Climb-down$', at: EAST_TRAPDOOR },
            {
                name: EXIT_PHASE,
                when: v => r.leavingMorytania(v) && (v.lastDone(OPEN_PHASE) || v.lastFailed(OPEN_PHASE)),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // A trapdoor that is already open has no Open option: the climb is tried anyway.
        phase(
            interact,
            { target: 'loc' as const, name: '^Trapdoor$', option: '^Open$', at: EAST_TRAPDOOR },
            { name: OPEN_PHASE, when: r.leavingMorytania, onFail: 'continue', maxFails: 3 },
        ),
        phase(
            travel,
            { to: { x: 3405, z: 3504 }, tolerance: 2, met: DUNGEON_MET },
            {
                name: 'leave-paterdomus',
                when: v => inPaterdomusDungeon(v) && !r.towerEntry(v),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
    ];
}

/** The Jailer's room in Taverley Dungeon. */
const JAILER_AREA = { x: 2933, z: 9693, radius: 6 };
/** In Velrak's cell, south of the Jailer's room, and the tile outside its door. */
const inCell = (v: PlanView) => v.x >= 2929 && v.x <= 2935 && v.z >= 9683 && v.z <= 9689;
const CELL_EXIT = { x: 2929, z: 9690 };

const jail = (v: PlanView) => v.inv(JAIL_KEY);
/** Velrak's cell door was tried this plan (`key-cell` ran, done or not) more often than `key-velrak`, which then goes next. */
const cellDone = (v: PlanView) => v.runs('key-cell') > v.runs('key-velrak');

/** The Dusty key of the Taverley gate: the Jailer's Jail key, Velrak's cell door, then Velrak (wiki/skills/prayer.md). */
function keyPhases(r: SlayerRules): Phase[] {
    return [
        // The route graph has no way out of the cell (its door is a gate for the Jail key from outside only), so a longer walk begun
        // in there is planned blind: it was refused at the Dusty key gate and went all the way round (263 ticks).
        phase(
            travel,
            { to: CELL_EXIT, tolerance: 0, flee: true },
            {
                name: 'leave-cell',
                when: v => inCell(v) && v.inv(DUSTY_KEY) > 0,
                until: v => !inCell(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // Velrak hands the key over whatever the pack holds: with no slot free it falls to the ground.
        phase(items, (v: PlanView) => ({ drop: [{ item: `^${leastBite(packFoods(v))!.name}$`, count: 1 }] }), {
            name: 'key-room',
            when: v => r.keyDue(v) && jail(v) > 0 && v.free === 0 && packFoods(v).length > 0,
            onFail: 'continue',
            maxFails: 3,
        }),
        phase(
            talk,
            { npc: '^Velrak the explorer$', choices: ['know anywhere good', 'Yes please'] },
            {
                name: 'key-velrak',
                when: v => r.keyDue(v) && jail(v) > 0 && cellDone(v),
                until: v => v.inv(DUSTY_KEY) > 0,
                onFail: 'continue',
                maxFails: 3,
                obtains: [DUSTY_KEY],
            },
        ),
        phase(
            interact,
            {
                target: 'loc' as const,
                name: '^Door$',
                tile: { x: 2931, z: 9690 },
                use: { item: `^${JAIL_KEY}$` },
                at: { x: 2930, z: 9690, tolerance: 1 },
            },
            {
                name: 'key-cell',
                when: v => r.keyDue(v) && jail(v) > 0 && !cellDone(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            combat,
            v => ({
                target: 'Jailer',
                skill: trainSkill(v),
                thenSkills: [...MELEE],
                allowMaxed: true,
                food: FOOD,
                eatBelow: 0.5,
                loot: [JAIL_KEY],
                // Slayer sets out with a full pack: a fish makes room for the key.
                lootMakeRoom: 'eat' as const,
                area: JAILER_AREA,
                spells: r.walkCasts(v),
                lone: true,
            }),
            {
                name: 'key-jailer',
                when: v => r.keyDue(v) && jail(v) === 0 && r.foodN(v) >= 4,
                until: v => jail(v) > 0,
                onFail: 'continue',
                maxFails: 4,
                obtains: [JAIL_KEY],
            },
        ),
    ];
}

const tripLost = (res: EndedRun) => (res.status === 'done' ? [] : [RUNE_TRIP_LOST]);
/** The teleport runes bought again (lib/slayer/runes.ts): with a task done, on the way to the next one. */
function runePhases(r: SlayerRules): Phase[] {
    const storeNow = (v: PlanView) =>
        finished(v) &&
        r.outside(v) &&
        !inZanaris(v) &&
        !inMorytania(v) &&
        !inPaterdomusDungeon(v) &&
        !inCombat(v) &&
        !r.attackerNear(v) &&
        !poisonedNow(v)
            ? runeStoreFor(v)
            : undefined;
    const coinsShort = (v: PlanView) => v.inv(COINS) < runeCoins(storeNow(v)!, v);
    /** The bank by the shop first: the coins are short, or a rune has no slot. */
    const unready = (v: PlanView) => coinsShort(v) || runeRoomShort(storeNow(v)!, v);
    const away = (v: PlanView) => !v.within({ ...storeNow(v)!.at, radius: 6 });
    // One failure ends no plan: the block goes on and walks.
    const errand = { onFail: 'continue' as const, maxFails: 3 };
    return [
        phase(
            bank,
            v => {
                const store = storeNow(v)!;
                const count = runeCoins(store, v) - v.inv(COINS);
                return {
                    area: { ...place(`bank:${store.bank}`).area(4), level: 0 },
                    depositAllExcept: KEEP,
                    spells: r.walkCasts(v),
                    withdraw: count > 0 ? [{ item: COINS, count }] : [],
                };
            },
            {
                ...errand,
                name: 'rune-coins',
                keeps: KEEP,
                obtains: [COINS],
                when: v => storeNow(v) !== undefined && unready(v),
                counts: (res, v) => {
                    const store = storeNow(v);
                    // a pack that stays full after its bank visit would send the bot there for ever
                    if (res.status !== 'done' || (store && runeRoomShort(store, v))) return [RUNE_TRIP_LOST];
                    return (res.inventoryDelta[COINS] ?? 0) > 0 ? [RUNE_COINS_TAKEN] : [];
                },
            },
        ),
        // The shop task's own walk casts nothing.
        phase(travel, v => ({ to: storeNow(v)!.at, tolerance: 2, spells: r.walkCasts(v) }), {
            ...errand,
            name: 'rune-walk',
            when: v => storeNow(v) !== undefined && !unready(v) && away(v),
            counts: tripLost,
        }),
        phase(
            shop,
            v => {
                const store = storeNow(v)!;
                return {
                    npc: store.npc,
                    // what the shelf has, at once: no wait for more
                    buy: runeOrder(store, v).map(({ item, count, price }) => ({
                        item,
                        count,
                        minCount: 0,
                        maxUnitPrice: price,
                    })),
                    patience: 0,
                };
            },
            {
                ...errand,
                name: 'rune-buy',
                when: v => storeNow(v) !== undefined && !unready(v) && !away(v),
                obtains: TELEPORT_RUNES.map(t => t.item),
                counts: (res, v) => runeCounts(storeNow(v), res, v),
            },
        ),
    ];
}

/** The combat params that wield a spot's gear: the weapon (the spear, which takes the shield off) or the shield. */
const wield = (s: SlayerSpot): { weapon?: string; shield?: string } => {
    const gear = s.gear ?? [];
    const weapon = gear.find(g => g.slot === 'weapon');
    const shield = gear.find(g => g.slot === 'shield');
    return { ...(weapon && { weapon: weapon.item }), ...(shield && { shield: shield.item }) };
};

/** A spot marked with a `respawn` of 60 or more: few spawns, so its runs end `no free reachable` often (`SPARSE_MAX_FAILS`). */
const sparse = (s: SlayerSpot) => (s.respawn ?? 0) >= 60;

/** What a full pack gives up for the shield. */
const roomForShield = (v: PlanView): string | undefined => givenUp(v, FOOD)[0];

/** No restock just ended: a trip for a convenience reason is not made twice in a row. */
const restockLoopGuard = (v: PlanView) => !v.lastFailed(RESTOCK_PHASE) && !v.lastDone(RESTOCK_PHASE);

/** Gem reads in a row that may fail before the plan ends: any but those broken off by an attack away from safety (`readAway`). */
const CHECK_MAX_FAILS = 4;
/**
 * What is counted since the gem last said the task: the reads broken off by an attack away from safety, the walks to safety that answer
 * them, and those of the walks that failed.
 */
const gemKey = (what: 'broken' | 'walked' | 'walk-failed', v: PlanView) => `gem-${what}:${v.timesDone(CHECK_PHASE)}`;
/** A read was broken off so, and the walk to safety has not been made. */
const gemWalkDue = (v: PlanView) => taskUnknown(v) && v.count(gemKey('broken', v)) > v.count(gemKey('walked', v));
const BREW_KIT_PHASE = 'potion-kit';

/** Tiles from a dungeon's rope within which a flee counts as at its foot. */
const ISLE_EXIT_TOLERANCE = 2;

/** Ticks an entry's teleport is waited for (the loc's `p_delay` and the landing). */
const ENTRY_TICKS = 6;
const AWAIT_PHASE = 'await-entry';
/** Ticks the bot waits for the combat flag to drop when nothing it can fight is on it: more than the three poison hits (up to 96 ticks) a poison no message announced takes to prove (lib/poison.ts). */
const SETTLE_TICKS = 100;

/** The phase that takes a bot off a ship's deck. */
const DISEMBARK_PHASE = 'disembark';
const SAIL_HOME_PHASE = 'sail-home';
const LEAVE_ZANARIS_PHASE = 'leave-zanaris';
const SAIL_IN_PHASE = 'sail-in';
/** The sailor's talk: walks to him, pays the fare and sails (the game puts the bot on the destination deck). */
const sail = (leg: Leg, spells: CastRule) => ({
    npc: leg.sailor.npc,
    // A walk from the far side of the map casts its teleport.
    at: { ...leg.sailor.at, spells },
    choices: leg.sailor.choices,
    travels: true,
});

/** The area less the tiles combat stands outside of one without walking back. */
const inside = (a: Area): Area => ({ ...a, radius: a.radius - WORK_REACH });

/** Nothing fights the bot and it fights nothing. */
const unfought = (v: PlanView) => !isAttacked(v.state) && !ownFight(v.state);

/**
 * Between two kills: nothing fights the bot, or one was made this very tick. Among monsters that attack by themselves the first hardly
 * comes: the next one is on the bot at once (Bloodveld, three runs of 1,300 to 2,700 ticks, 2026-12-23: not one such tick when it was due).
 * The phase chosen then takes the fight over.
 */
const betweenKills = (v: PlanView) => unfought(v) || justKilled(v.slayer, v.state.tick);

const MASTER: SlayerMaster = 'Chaeldar';
/** The phases that work Slayer tasks off, in the order a plan runs them. */
export function slayerPhases(): Phase[] {
    const r = slayerRules();
    const spotNow = (v: PlanView) => r.spotOf(v)!;
    /** The spot a finish fight is at: the task's, or the monsters left on the bot when it ended. */
    const finishSpot = (v: PlanView) => r.spotOf(v) ?? r.leftover(v);
    /** A dungeon on an island: the island's boats (`sail-in`, `disembark`, `sail-home`) bring the bot to it; its entry adds the fee and a teleport. */
    const ferried = r.ladders.some(l => SLAYER_SPOTS.some(s => s.ladder === l && s.isle));
    /** The entrance was clicked and the bot has not landed in the dungeon: the payment is spent, the teleport still on its way (only a ferried dungeon has the wait). */
    const entryPending = (v: PlanView) => (ferried ? v.lastDone(ENTER_PHASE, AWAIT_PHASE) : v.lastDone(ENTER_PHASE));
    const shopAt = { x: SLAYER_MASTERS[MASTER].x, z: SLAYER_MASTERS[MASTER].z };
    const quests = SLAYER_SPOTS.some(s => s.quest !== undefined);
    const hasKeys = SLAYER_SPOTS.some(s => s.item === DUSTY_KEY);
    const gears = [...new Map(SLAYER_SPOTS.flatMap(s => (s.gear ?? []).map(g => [g.item, g] as const))).values()];
    const toZanaris = (v: PlanView) => r.zanarisDue(v) && !inZanaris(v);
    /** The restock's triggers besides the runes: recovery, food low, way-in carry. */
    const restockForOther = (v: PlanView) =>
        (r.recovering(v) && !inCombat(v) && bankHasFood(v) && !v.lastFailed(RESTOCK_PHASE)) ||
        ((r.foodLow(v) || v.lastDone(BANK_EAT_PHASE)) && bankHasFood(v)) ||
        // Too few fish anywhere and away from the bank: walk there, where the plan ends on the shortage.
        (r.foodLow(v) && r.fishShort(v) && !r.atRestockBank(v)) ||
        (r.wayInDue(v) && restockLoopGuard(v)) ||
        // bounded by the count of a `done` one and the phase's `maxFails`
        r.gearFetchDue(v);
    /** Counts a recovery's bank trip as made, whatever way it ended, and a failed trip made for the runes alone. */
    /** The nearest bank before any long walk: `POISON_BANK_PHASE` below. Not once that failed too often: something else must go on. */
    const poisonBankDue = (v: PlanView): boolean =>
        r.outside(v) &&
        (r.poisonShort(v) ||
            (poisonedNow(v) && v.lastDone(BANK_EAT_PHASE) && r.foodN(v) < MIN_TRIP_FISH && brewNow(v).count === 0)) &&
        !inCombat(v) &&
        !inPaterdomusDungeon(v) &&
        bankHasFood(v) &&
        !v.lastDone(POISON_BANK_PHASE) &&
        v.runs(POISON_BANK_PHASE) - v.timesDone(POISON_BANK_PHASE) < POISON_BANK_TRIES;
    const restockCounts = (res: EndedRun, v: PlanView) => [
        ...(r.recovering(v) ? ['recovered'] : []),
        ...(res.status === 'done' && !poisonBankDue(v) && r.gearFetchDue(v) ? [r.gearFetchedKey(v)] : []),
        ...(res.status === 'failed' && !restockForOther(v) && r.runesDue(v) ? [RUNE_TRIP_FAILED] : []),
    ];
    // Due for: recovery, low food, the way-in carry, or runes missing from the pack.
    const restockDue = (v: PlanView) => r.outside(v) && (restockForOther(v) || (r.runesDue(v) && restockLoopGuard(v)));

    /** What the bank of a due restock is brewed into first: a cure for the task's poison, then Super strength. */
    const brewNow = (v: PlanView): { inputs: readonly string[]; count: number } => {
        const cures = r.antidoteWanted(v) ? cureBrewable(v) : 0;
        const [inputs, count] = cures > 0 ? [cureInputs(v), cures] : [STRENGTH_INPUTS, strengthBrewable(v)];
        // A slot for each ingredient beside what the restock keeps, one slot left free.
        const kept = v.state.inventory.filter(i => KEEP.includes(i.name)).length;
        return { inputs, count: Math.min(count, Math.floor((INVENTORY_SLOTS - 1 - kept) / inputs.length)) };
    };

    /** Where the phases after `leave-zanaris` go first, in their order: the altar, the bank, the task's spot, Turael. */
    const onward = (v: PlanView): { to: { x: number; z: number; level?: number }; met?: string[] } => {
        const exit = { to: ZANARIS_EXIT };
        if (v.lastFailed(LEAVE_ZANARIS_PHASE)) return exit;
        if (r.altarDue(v)) {
            const { x, z } = r.altarOf(v).at({ tolerance: 2 });
            return { to: { x, z } };
        }
        // Zanaris's own bank is no way out: the ladder is, as for a restock that is not made here.
        if (restockDue(v) || r.topUpDue(v)) {
            if (r.bankNow(v) === MASTER_BANK) return exit;
            const { x, z } = bankArea(r.bankNow(v));
            return { to: { x, z } };
        }
        if (r.rerollDue(v)) return { to: { x: SLAYER_MASTERS.Turael.x, z: SLAYER_MASTERS.Turael.z } };
        if (r.keyDue(v)) return { to: { x: JAILER_AREA.x, z: JAILER_AREA.z } };
        if (r.towerEntry(v)) return { to: { x: BARRIER.at.x, z: BARRIER.at.z }, met: DUNGEON_MET };
        const s = r.spotOf(v);
        if (!s || !r.fightOn(s, v)) return exit;
        if (s.isle) return { to: { x: s.isle.in.sailor.at.x, z: s.isle.in.sailor.at.z } };
        if (s.ladder) return { to: { ...s.ladder.top, level: 0 } };
        if (s.via?.pending(v)) return { to: { x: s.via.x, z: s.via.z }, ...(s.via.met && { met: s.via.met }) };
        return { to: { x: s.area.x, z: s.area.z, ...(s.area.level !== undefined && { level: s.area.level }) } };
    };

    /** A flee's destination: the dungeon's ladder, the island's way off it, else the bank. */
    const fleeEnd = (v: PlanView) => {
        const l = r.ladderHere(v);
        const isle = r.isleHere(v);
        // On an island no walk reaches the bank: the way out is the boat, from the quay; from its dungeon the rope's foot first.
        const exit = isle?.dungeonExit;
        const underground = v.z >= 6400 && exit !== undefined && !v.within({ ...exit, radius: ISLE_EXIT_TOLERANCE });
        const to: { x: number; z: number; level?: number } = underground
            ? exit
            : isle
              ? { ...isle.out.sailor.at, level: 0 }
              : l
                ? { ...l.foot, ...(l.footLevel !== undefined && { level: l.footLevel }) }
                : bankArea(r.fleeBank(v));
        return {
            x: to.x,
            z: to.z,
            ...(to.level !== undefined && { level: to.level }),
            tolerance: l || underground ? 2 : 4,
        };
    };
    const wayOut = (v: PlanView) => {
        const { tolerance, ...to } = fleeEnd(v);
        return { to, tolerance, flee: true };
    };

    /**
     * A gem read an attack broke off, away from where a flee ends: the bot flees there and asks again, however often it happens. Not once
     * that walk has failed: the gem is asked where the bot stands then, and the reads count as any failure.
     */
    const readAway = (res: EndedRun, v: PlanView) =>
        res.code === 'attacked' && v.count(gemKey('walk-failed', v)) === 0 && !v.within(fleeEnd(v));

    const phases: Phase[] = [
        // After a restart the task is unknown: the gem says it (a first task has no gem, and goes to the master).
        phase(slayerMaster, v => ({ mode: 'check' as const, bankBeside: bankInView(v.state) }), {
            name: CHECK_PHASE,
            // At the start, or after the gem bought for it; and again whenever the master says a task is live that the plan lost.
            when: v =>
                taskUnknown(v) &&
                hasGem(v) &&
                !gemWalkDue(v) &&
                (v.runs(CHECK_PHASE) === 0 ||
                    v.lastFailed(CHECK_PHASE) ||
                    v.count(gemKey('broken', v)) > 0 ||
                    v.last?.code === 'task-active'),
            counts: (res, v) => (readAway(res, v) ? [gemKey('broken', v)] : []),
            // An attack broke the read off: it is asked again at the bank or the ladder's foot (`flee`).
            elsewhere: readAway,
            onFail: 'retry',
            maxFails: CHECK_MAX_FAILS,
        }),
    ];
    // The ship's deck (floor 1) after a talk with a sailor: the gangplank leads off it, first of all (nothing else is done on a deck).
    if (r.isles.length)
        phases.push(
            phase(
                interact,
                v => {
                    const l = deckLeg(r.isles, v)!;
                    return {
                        target: 'loc' as const,
                        name: '^Gangplank$',
                        option: '^Cross$',
                        tile: { ...l.gangplank, level: 1 },
                    };
                },
                {
                    name: DISEMBARK_PHASE,
                    when: v => deckLeg(r.isles, v) !== undefined,
                    onFail: 'retry',
                    maxFails: 4,
                },
            ),
        );
    phases.push(
        // Poisoned with a cure in the pack: drunk first, whatever else is due (one click, in a fight too).
        phase(drink, v => ({ potions: [heldAntidote(v)!] }), {
            name: ANTIDOTE_PHASE,
            when: cureDue,
            onFail: 'continue',
            maxFails: 3,
        }),
        // The task over (or its spot not to be fought) and the way on is by a teleport: cast at once, hit or not (a cast is
        // allowed under attack), rather than flee, fight what respawns or walk out of a dungeon or off an island.
        phase(teleport, v => ({ spell: r.leaveCast(v) ?? 'lumbridge' }), {
            name: LEAVE_CAST_PHASE,
            // Not between a paid entrance click and the landing: a cast there would lose the entry.
            when: v => !(entryPending(v) && r.ladderHere(v) === undefined) && r.leaveCast(v) !== undefined,
            atOnce: r.leavingSwarm,
            onFail: 'continue',
            // High: a cast is never chosen right after a failed one and a failure falls through to the flee or the walk out,
            // so this must not be what ends the plan in a fight.
            maxFails: 100,
            counts: (res, v) => {
                if (res.status !== 'done') return r.leaveCast(v) === 'ardougne' ? [ARDOUGNE_CAST_FAILED] : [];
                return [
                    ...(inMorytania(v) ? [CAST_OUT_COUNT] : []),
                    // Out by a cast in a recovery is its flee made.
                    ...(r.recovering(v) ? ['fled'] : []),
                ];
            },
        }),
        // Down to the last fish, or a lost fight, with something still hitting the bot: run for the bank (or the dungeon's ladder) until
        // out of combat. The restock walk is refused in combat (a ladder climb is made under it, `escape`), and the low-hp guard fails a plain walk with no food.
        phase(travel, wayOut, {
            name: 'flee',
            when: v => r.mustFlee(v) || gemWalkDue(v),
            // A plan that ends in a toll zone or among a swarm walks out first: the monsters there never let a fight settle.
            atStop: v => r.inTollZone(v) || r.inSwarm(v),
            atOnce: r.leavingSwarm,
            counts: (res, v) => [
                ...(r.recovering(v) ? ['fled'] : []),
                ...(gemWalkDue(v)
                    ? [gemKey('walked', v), ...(res.status === 'done' ? [] : [gemKey('walk-failed', v)])]
                    : []),
            ],
            onFail: 'continue',
            maxFails: 3,
        }),
        // Still hit after the one finishing fight and no teleport: walk off (the attacker is left behind).
        phase(travel, wayOut, {
            name: 'walk-out',
            when: r.walkOutDue,
            // Arrived still attacked: walk again rather than end the plan there; below the eat line the runner disengages
            // first (lib/plan/escape.ts). maxFails bounds it.
            onFail: 'retry',
            maxFails: 3,
        }),
        // A monster still on the bot when the fight left (a hard one's at its fish buffer; one that follows the bot to the bank in a
        // recovery): the restock walk is refused in combat, so it is fought once (fish are left). Not in a ladder's dungeon: its way up
        // takes the climb while attacked, and the strays there respawn as fast as they die.
        phase(
            combat,
            v => {
                const s = finishSpot(v)!;
                return {
                    target: s.target,
                    ...(s.also && { alsoTargets: [...s.also] }),
                    skill: trainSkill(v),
                    thenSkills: [...MELEE],
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    // A leftover's spot is picked by name, so it may be another place's (two spots hold lesser demons): fought where the bot is.
                    area: v.within(s.area) ? s.area : { x: v.x, z: v.z, level: v.state.player?.level ?? 0, radius: 10 },
                    maxLevelGap: s.gap ?? 60,
                    onlyAttackers: true,
                    kills: 1,
                    maxTicks: FINISH_MAX_TICKS,
                    handOver: true,
                    ...fightPrayers(s, v),
                };
            },
            {
                name: 'finish',
                when: v => {
                    const cur = r.spotOf(v);
                    return (
                        r.ladderHere(v) === undefined &&
                        v.count(r.finishKey(v)) === 0 &&
                        finishSpot(v) !== undefined &&
                        !(cur && r.fightOn(cur, v)) &&
                        r.finishable(v)
                    );
                },
                // Ends at the last fish: the flee phase (at most that many fish, still hit) takes over, then the restock.
                until: v => !inCombat(v) || r.foodN(v) <= FINISH_FOOD_FLOOR,
                counts: (res, v) => [r.finishKey(v), ...r.fightCounts(res, v)],
                onFail: 'retry',
                // Failures add up over the whole run (only a done finish clears them), and `finishKey` already bounds it to one
                // try per assignment and restock: this must not end the plan.
                maxFails: 100,
            },
        ),
        // Hit lately and there is nothing to fight (a poison's hits are not counted, `inCombat`): the walks and the bank are
        // refused under attack, so the bot waits for that to pass instead of failing them.
        phase(
            wait,
            { ticks: SETTLE_TICKS, handOver: true },
            {
                name: 'settle',
                when: v => {
                    const cur = r.spotOf(v);
                    return (
                        inCombat(v) &&
                        r.ladderHere(v) === undefined &&
                        !r.attackerNear(v) &&
                        !r.mustFlee(v) &&
                        !(cur && r.fightOn(cur, v))
                    );
                },
                // Also an attacker arriving: the finish fight takes it on.
                until: v => !inCombat(v) || r.attackerNear(v),
            },
        ),
    );
    // A spot whose way costs HP (`toll`) is walked to and from on enough HP: the low-HP guard would otherwise eat in the middle
    // of the crossing, standing under fire. Before every walk, restock and the way out included; the fight waits for it (`fightOn`).
    if (SLAYER_SPOTS.some(s => s.toll)) {
        const tolled = (v: PlanView) => {
            const cur = r.spotOf(v);
            return cur?.toll ? cur : SLAYER_SPOTS.find(s => s.toll && v.within(s.toll.zone));
        };
        phases.push(
            phase(
                eat,
                v => ({
                    food: nextBite(packFoods(v), v.hp.max - v.hp.current)!.name,
                    to: Math.min(1, tollHp(tolled(v)!, v) / v.hp.max),
                }),
                {
                    name: 'eat-up',
                    when: v => {
                        const s = tolled(v);
                        if (!s?.toll || !r.outside(v) || inCombat(v) || packFoods(v).length === 0) return false;
                        if (v.hp.current >= tollHp(s, v)) return false;
                        // Across already, it is the way out that needs the HP: not between two fights.
                        const cur = r.spotOf(v);
                        return !(v.within(s.toll.zone) && cur && r.fightOn(cur, v));
                    },
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        );
    }
    // At a bank with food in it the bot eats up before it goes on, and the restock then fills the pack again (`restockForOther`).
    phases.push(
        phase(eat, v => ({ food: nextBite(packFoods(v), v.hp.max - v.hp.current)!.name, to: BANK_HP_SHARE }), {
            name: BANK_EAT_PHASE,
            when: v =>
                r.outside(v) &&
                !inCombat(v) &&
                packFoods(v).length > 0 &&
                v.hp.current < (poisonedNow(v) ? HALE_HP_SHARE : BANK_HURT_SHARE) * v.hp.max &&
                r.atBank(v) &&
                bankHasFood(v),
            onFail: 'continue',
            maxFails: 3,
        }),
    );
    if (r.isles.length)
        phases.push(
            // On an island with nothing to fight there (the task is done or not fought here, the fish are low, a fight was lost): the
            // boat back, since no walk leaves it and the bank is on the mainland. Out of combat only: the talk is refused in one.
            phase(talk, v => sail(r.isleHere(v)!.out, r.walkCasts(v)), {
                name: SAIL_HOME_PHASE,
                when: v => {
                    const isle = r.isleHere(v);
                    const s = r.spotOf(v);
                    return (
                        isle !== undefined &&
                        v.floor === 0 &&
                        !inCombat(v) &&
                        // The entry just clicked: the payment is spent and the teleport not landed.
                        !entryPending(v) &&
                        !(s?.isle === isle && r.fightOn(s, v))
                    );
                },
                onFail: 'retry',
                maxFails: 3,
            }),
        );
    phases.push(
        // Ahead of every phase that walks far (runes, gear, the altar, the master, the spot): poisoned, uncured and with too little to
        // eat for such a walk, the bot goes to the nearest bank; and once it has eaten up there, the pack is
        // filled again, unless the bank can be brewed into a cure (`potion-kit` first).
        phase(bank, r.restockParams, {
            name: POISON_BANK_PHASE,
            keeps: KEEP,
            when: poisonBankDue,
            counts: restockCounts,
            onFail: 'continue',
            maxFails: POISON_BANK_TRIES,
        }),
        ...runePhases(r),
    );
    phases.push(
        // Along the way to what comes next, until out of Zanaris: a teleport that way is cast where the bot stands, not after
        // the walk to the ladder (25 ticks). A way that failed once is left by the ladder.
        phase(travel, v => ({ tolerance: 3, spells: r.walkCasts(v), flee: true, ...onward(v) }), {
            name: LEAVE_ZANARIS_PHASE,
            when: v => inZanaris(v) && !r.zanarisDue(v),
            until: v => !inZanaris(v),
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(
            items,
            { equip: [`^${DRAMEN_STAFF}$`] },
            {
                name: 'wield-dramen',
                when: v => toZanaris(v) && v.inv(DRAMEN_STAFF) > 0 && !worn(v, DRAMEN_STAFF) && r.staffWieldable(v),
                onFail: 'continue',
                maxFails: 2,
            },
        ),
    );
    // The points the flick needs are the fight's food: topped up at a mainland altar before the way to the spot.
    phases.push(
        phase(
            interact,
            v => ({
                target: 'loc' as const,
                // The Druids' Circle's is an "Altar of Guthix".
                name: '^Altar( of Guthix)?$',
                option: '^Pray-at$',
                at: { ...r.altarOf(v).at({ tolerance: 2 }), spells: r.walkCasts(v) },
            }),
            {
                name: ALTAR_PHASE,
                when: r.altarDue,
                onFail: 'continue',
                // One try an assignment (`altarFailedKey`) is the bound: the tasks between two failures do not reset the plan's count of them.
                maxFails: 100,
                counts: (res, v) => (res.status === 'done' ? [] : [r.altarFailedKey(v)]),
            },
        ),
    );
    if (ferried) {
        const spotLadder = (v: PlanView) => r.spotOf(v)?.ladder;
        phases.push(
            // The entry clicked, its teleport not landed yet.
            phase(
                wait,
                { ticks: ENTRY_TICKS },
                {
                    name: AWAIT_PHASE,
                    // Again while the teleport has not landed (`maxWaits` bounds it): the entry is pending, so no second payment or click.
                    when: v => entryPending(v) && r.isleHere(v) !== undefined,
                    until: v => r.ladderHere(v) !== undefined,
                },
            ),
            // Saniboch takes the fee each entry (entering clears it): once per entry, with the pack's coins for it.
            phase(
                interact,
                v => {
                    const f = spotLadder(v)!.fee!;
                    return { target: 'npc' as const, name: f.npc, option: f.option, expect: f.expect, at: f.at };
                },
                {
                    name: PAY_PHASE,
                    when: v => {
                        const l = spotLadder(v);
                        return (
                            l?.fee !== undefined &&
                            r.wantsIsland(v) &&
                            v.count('paid') <= v.count('entered') &&
                            !v.lastFailed(PAY_PHASE) &&
                            !entryPending(v)
                        );
                    },
                    counts: res => (res.status === 'done' ? ['paid'] : []),
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    }
    // The dungeons the walker cannot plan into: leave when nothing there is left to fight, enter with a rope used on the entrance first.
    if (r.ladders.length) {
        const ladderOf = (v: PlanView) => r.ladderHere(v) ?? r.spotOf(v)?.ladder;
        const enterNow = (v: PlanView) => {
            const s = r.spotOf(v);
            // Beyond a ship the way in starts on the island (`sail-in` brings the bot there).
            return (
                s?.ladder !== undefined &&
                r.ladderHere(v) === undefined &&
                r.fightOn(s, v) &&
                (s.isle === undefined || (r.isleHere(v) === s.isle && deckLeg(r.isles, v) === undefined))
            );
        };
        const stayNow = (v: PlanView) => {
            const s = r.spotOf(v);
            return s?.ladder !== undefined && r.fightOn(s, v);
        };
        phases.push(
            phase(
                interact,
                v => {
                    const l = ladderOf(v)!;
                    return {
                        target: 'loc' as const,
                        name: l.up?.loc ?? '^Ladder$',
                        option: l.up?.option ?? '^Climb-up$',
                        at: { ...l.foot, level: l.footLevel ?? 0, tolerance: 1 },
                        // After a flee with no fish and low HP the low-HP guard would rest in place and fail: the climb is the way out.
                        escape: true,
                    };
                },
                {
                    name: 'leave-ladder',
                    when: v => r.ladderHere(v) !== undefined && !stayNow(v),
                    // A climb refused or missed under attack is tried again: ending the plan here leaves the bot in the dungeon.
                    onFail: 'retry',
                    maxFails: 4,
                },
            ),
            // A rope used on the entrance first (it stays up a while, so the climb that follows needs no second one); a use the
            // entrance answered "already a rope attached" fails, and the climb goes on from there.
            phase(
                interact,
                v => {
                    const l = ladderOf(v)!;
                    return {
                        target: 'loc' as const,
                        name: l.down!.loc,
                        use: { item: l.down!.rope! },
                        at: { ...l.top, level: 0, tolerance: 1 },
                    };
                },
                {
                    name: 'rope',
                    when: v => {
                        const rope = r.spotOf(v)?.ladder?.down?.rope;
                        return (
                            enterNow(v) &&
                            rope !== undefined &&
                            v.inv(rope) > 0 &&
                            !v.lastDone('rope') &&
                            !v.lastFailed('rope')
                        );
                    },
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
            phase(
                interact,
                v => {
                    const l = ladderOf(v)!;
                    const down = l.down ?? { loc: '^Ladder$', option: '^Climb-down$' };
                    return {
                        target: 'loc' as const,
                        name: down.loc,
                        option: down.option,
                        at: { ...l.top, level: 0, tolerance: 1 },
                    };
                },
                {
                    name: ENTER_PHASE,
                    // Not again while the entry's teleport is landing (`await-entry`): a second payment would be asked for.
                    when: v => enterNow(v) && !entryPending(v),
                    counts: (res, v) =>
                        res.status === 'done' ? ['entered', r.entriesKey(v.slayer?.key ?? '', v)] : [],
                    onFail: 'retry',
                    maxFails: 4,
                },
            ),
        );
    }
    phases.push(
        // A purchase at the master (gear, the gem) with a full pack, or after a failed gear purchase: the bank first.
        // Retried, not skipped: a skip would leave a full pack with no phase.
        phase(bank, r.roomParams, {
            name: 'buy-room',
            keeps: KEEP,
            when: r.roomDue,
            onFail: 'retry',
            maxFails: 3,
        }),
    );
    if (gears.length)
        phases.push(
            // The pack is short of a piece's price and the bank may hold it (`gearGettable` says so): the coins it lacks at the master's bank.
            // What the plan does not keep is banked first (a pack full of leftovers would leave the coins no slot), and the withdrawal is
            // not `upTo`: one the bank cannot fill (too few coins, no room) fails the phase instead of ending `done` with the coins still
            // short. That makes the piece not gettable for a task that can be rerolled; any other is retried (a skip would leave no phase).
            phase(
                bank,
                v => ({
                    area: bankArea(MASTER_BANK),
                    depositAllExcept: KEEP,
                    spells: r.walkCasts(v),
                    withdraw: [{ item: COINS, count: r.gearCoins(r.missingGear(v)!, v, true) - v.inv(COINS) }],
                }),
                {
                    name: 'gear-coins',
                    keeps: KEEP,
                    obtains: [COINS],
                    when: v => {
                        const g = r.missingGear(v);
                        return r.outside(v) && g !== undefined && !inMorytania(v) && v.inv(COINS) < r.gearPurse(g, v);
                    },
                    counts: (res, v) => (res.status === 'done' ? [] : [r.buyFailedKey(v)]),
                    onFail: 'retry',
                    maxFails: GEAR_MAX_FAILS,
                },
            ),
            // The buy-once errand of the Slayer gear (a stack, bags of salt, is bought again when fewer than its `min` are left).
            phase(
                shop,
                v => {
                    const g = r.missingGear(v)!;
                    return {
                        npc: MASTER,
                        at: shopAt,
                        buy: [{ item: g.item, count: g.take ?? 1, maxUnitPrice: r.gearLimit(g) }],
                    };
                },
                {
                    name: 'gear-buy',
                    when: v => {
                        const g = r.missingGear(v);
                        return r.outside(v) && g !== undefined && v.inv(COINS) >= r.gearPurse(g, v) && !r.roomDue(v);
                    },
                    obtains: gears.map(g => g.item),
                    // Tried again after a bank visit (`roomDue`); after `BUY_TRIES` a task that can be is rerolled (`acquireFailed`).
                    counts: (res, v) => (res.status === 'done' ? [] : [r.buyFailedKey(v), r.unsoldKey(v)]),
                    onFail: 'continue',
                    maxFails: GEAR_MAX_FAILS,
                },
            ),
        );
    phases.push(
        // After a lost fight, out of combat: rest until HP is near full (the guard eats on the way), then the restock refills the pack to the full kit.
        phase(
            wait,
            { ticks: REST_TICKS },
            {
                name: 'rest-lost',
                when: v =>
                    r.outside(v) &&
                    r.recovering(v) &&
                    !inCombat(v) &&
                    // A poison takes more than a rest gives.
                    !poisonedNow(v) &&
                    // With fish in the pack: with none and no bank here, resting in the open is for the aggressors to find.
                    r.foodN(v) > 0 &&
                    v.count('rested') < v.count('lost') &&
                    v.hp.current < REST_HP_SHARE * v.hp.max,
                // An aggressor arriving ends the rest (the single-shot bound stays: `rested`).
                until: v => v.hp.current >= REST_HP_SHARE * v.hp.max || inCombat(v),
                counts: () => ['rested'],
            },
        ),
        // At a restock or top-up that is due anyway, first the potions its bank can be brewed into. The kit banks the fish, so
        // the restock is still due after it.
        phase(
            herblore,
            { mode: 'all' as const, pairs: [...CURE_PAIRS, STRENGTH_PAIR] },
            {
                name: 'potion-brew',
                when: v =>
                    v.lastDone(BREW_KIT_PHASE) &&
                    (cureKitHeld(v) || STRENGTH_INPUTS.every(i => v.inv(i) > 0)) &&
                    !inCombat(v),
                counts: res => (res.status === 'done' ? [] : [BREW_FAILED]),
                onFail: 'continue',
            },
        ),
        phase(
            bank,
            v => {
                const { inputs, count } = brewNow(v);
                return {
                    area: bankArea(r.bankNow(v)),
                    depositAllExcept: KEEP,
                    spells: r.walkCasts(v),
                    withdraw: inputs.map(item => ({ item, count, upTo: true })),
                };
            },
            {
                name: BREW_KIT_PHASE,
                keeps: KEEP,
                when: v =>
                    (restockDue(v) || (r.outside(v) && r.topUpDue(v))) &&
                    !inCombat(v) &&
                    !inMorytania(v) &&
                    !inPaterdomusDungeon(v) &&
                    !v.lastDone(BREW_KIT_PHASE) &&
                    !v.lastFailed(BREW_KIT_PHASE) &&
                    brewNow(v).count > 0,
                // Tried once: an errand for a few potions must not be what ends the plan.
                counts: res => (res.status === 'done' ? [] : [BREW_FAILED]),
                onFail: 'continue',
            },
        ),
        // Before the way in: a pack above the spot's minimum but short of its target is topped up while the bank holds fish.
        // Or a bank beside the way, when the slots its stop frees are worth more than the stop.
        phase(bank, v => (r.topUpDue(v) ? r.restockParams(v) : r.passParams(v)), {
            name: 'topup',
            keeps: KEEP,
            when: v =>
                r.outside(v) &&
                (r.topUpDue(v) || (!restockDue(v) && r.passedBank(v) !== undefined)) &&
                !v.lastDone(RESTOCK_PHASE, 'topup') &&
                !v.lastFailed('topup'),
            // One stop in passing and TOPUP_TRIES failed top-ups an assignment (`topUpFailedKey`) are the bound: the tasks between two
            // failures do not reset the plan's count of them.
            counts: (res, v) => [
                r.passKey(v),
                ...(res.status !== 'done' && r.topUpDue(v) ? [r.topUpFailedKey(v)] : []),
            ],
            onFail: 'continue',
            maxFails: 100,
        }),
    );
    if (quests) phases.push(...towerPhases(r));
    phases.push(
        phase(bank, r.restockParams, {
            name: RESTOCK_PHASE,
            keeps: KEEP,
            when: restockDue,
            counts: restockCounts,
            // The gear is fetched before anything else for the task can go on: skipped, no phase may be left.
            onFail: (_res, v) => (r.gearFetchDue(v) ? 'retry' : 'continue'),
            maxFails: 3,
        }),
        // An island spot, stocked and ready on the mainland: the boat over (its fare is in the pack: `carryDue`).
        ...(r.isles.length
            ? [
                  phase(talk, v => sail(r.spotOf(v)!.isle!.in, r.walkCasts(v)), {
                      name: SAIL_IN_PHASE,
                      when: v => {
                          const s = r.spotOf(v);
                          return (
                              s?.isle !== undefined &&
                              r.fightOn(s, v) &&
                              r.isleHere(v) === undefined &&
                              r.ladderHere(v) === undefined &&
                              deckLeg(r.isles, v) === undefined &&
                              !inCombat(v)
                          );
                      },
                      onFail: 'retry',
                      maxFails: 3,
                  }),
              ]
            : []),
        // The gear the way itself needs (a Nose peg past the specters), on before the trip.
        phase(items, v => ({ equip: [`^${spotNow(v).via!.wear}$`] }), {
            name: 'wear-way',
            when: v => {
                const s = r.spotOf(v);
                const wear = s?.via?.wear;
                return s !== undefined && wear !== undefined && r.fightOn(s, v) && s.via!.pending(v) && !worn(v, wear);
            },
            onFail: 'retry',
            maxFails: 2,
        }),
        // The way in that the walker cannot plan: a tile to go to first, by `travel`, while the spot's `via.pending` holds.
        phase(
            travel,
            v => {
                const via = spotNow(v).via!;
                return {
                    to: { x: via.x, z: via.z, ...(via.level !== undefined && { level: via.level }) },
                    tolerance: 6,
                    met: via.met ?? [],
                    spells: r.walkCasts(v),
                };
            },
            {
                name: 'via',
                when: v => {
                    const s = r.spotOf(v);
                    return s?.via !== undefined && r.fightOn(s, v) && s.via.pending(v);
                },
                // A via that says it is close enough ends there: the walk to its tile would double back from a teleport.
                until: v => r.spotOf(v)?.via?.near?.(v) === true,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
    );
    if (hasKeys) phases.push(...keyPhases(r));
    const fightHere = (s: SlayerSpot, v: PlanView) => r.fightOn(s, v) && (!s.ladder || r.ladderHere(v) !== undefined);
    /** The potions due a dose: at the spot only (the walk there would spend the boost). */
    const dosesNow = (v: PlanView) => {
        const s = r.spotOf(v);
        return s !== undefined && v.count(DRINK_FAILED) === 0 && fightHere(s, v) && v.within(s.area) ? dosesDue(v) : [];
    };
    /**
     * A whip was picked up in this fight: `regear` puts it on, and the fight goes on with it. With nothing on the bot only, as no wield
     * starts in a fight (Abyssal demons do not attack first). Not for a task fought with a weapon of its own.
     */
    const whipNow = (v: PlanView) => unfought(v) && r.whipDue(v) && r.regear(v).length > 0;
    const fightEnds = {
        // Also the fish falling under the spot's minimum: the fight is left with that buffer, so the way out is made on fish.
        // And a potion's boost worn down (`drink` runs, then the fight goes on), between two kills only: a run stopped in a fight waits
        // up to 100 ticks for it to end (engine/finish.ts settle), unprotected, for a drink that is worth a few. That kill's drop may be left: one in ~10.
        until: (v: PlanView) =>
            finished(v) ||
            r.fightSpent(spotNow(v), v) ||
            // Other players hold the spot, or the task has turned out too slow: for another spot of the task or a reroll. Not in a fight:
            // the end of the run would stand under its hits with no prayer up, and it is a kill besides.
            (betweenKills(v) && (r.crowdLeft(v) || r.provedSlow(v) || dosesNow(v).length > 0)) ||
            whipNow(v) ||
            // Poisoned with a cure held: between two kills too, and not when only the bot's own target is gone, as it is for a tick
            // behind a flick that sends no attack (a bite is due). After a failed drink this fight runs on until it ends for another
            // reason, and the drink is tried again then: ending it at once would leave no phase to run.
            (betweenKills(v) && !ownFight(v.state) && cureDue(v) && !v.lastFailed(ANTIDOTE_PHASE)),
        pace: (v: PlanView) => paceOf(spotNow(v)),
        counts: r.fightCounts,
        // A death ends the plan (the gear and food are gone), so does a run that reached nothing at a spot whose task is not
        // rerolled (`unreachable`); anything else (a respawn that took too long) is tried again.
        onFail: (res: TaskResult, v: PlanView) => {
            const s = r.spotOf(v);
            return res.endedBy === guardLabel('death') || (s !== undefined && r.unreachable(s, res)) ? 'fail' : 'retry';
        },
    };
    const fightParams = (v: PlanView) => {
        const s = spotNow(v);
        return {
            target: s.target,
            ...(s.also && { alsoTargets: [...s.also] }),
            skill: trainSkill(v),
            thenSkills: [...MELEE],
            ...r.packRoom(s, v),
            allowMaxed: true,
            special: true,
            food: FOOD,
            eatBelow: EAT_BELOW,
            // The next monster is fought while the last one's drop has yet to show (4 ticks, when a swing is due).
            lootInGap: true,
            // Worn at the start of the run, before its walk: a Nose peg is on before the specters are near.
            wear: [
                ...(s.gear ?? []).filter(g => g.slot === 'head').map(g => g.item),
                ...(DRAGON_TASK.test(s.key) && v.inv(ANTI_DRAGON_SHIELD) > 0 ? [ANTI_DRAGON_SHIELD] : []),
                ...extrasToPutOn(v),
            ],
            ...wield(s),
            finisher: s.finisher === true,
            area: s.area,
            ...(s.prefer && { prefer: s.prefer }),
            maxLevelGap: s.gap ?? 60,
            fightBack: s.fightBack === true || s.ladder?.fightBack === true,
            // A task that ends among respawning monsters is left, not waited out: the phases above that leave all act under attack.
            handOver: true,
            respawnWaitTicks: s.respawn ?? DEFAULT_RESPAWN_WAIT_TICKS,
            // The first walk: from Turael to the Dwarves Falador's teleport saves 45 ticks. A walk back in a fight is too short for one.
            spells: r.walkCasts(v),
            // The completion message ends the run `done`; `until` below is the backstop for a plan that started with it said.
            stopOnTaskComplete: true,
            ...fightPrayers(s, v),
            ...(s.shoot && {
                skill: 'Ranged' as const,
                // No melee style on a bow, and what drops lies behind the fence.
                thenSkills: [],
                loot: [],
                lootNear: [],
                weapon: s.shoot.weapon,
                ammo: s.shoot.ammo,
                overFence: true,
            }),
        };
    };
    phases.push(
        // The bot's own helm, shield and weapon back on once the task does not need the Slayer gear that took their place.
        phase(items, v => ({ equip: r.regear(v) }), {
            name: 'regear',
            when: v => r.regear(v).length > 0,
            counts: res => (res.status === 'done' ? [] : [REGEAR_FAILED]),
            onFail: 'continue',
            maxFails: 2,
            // The kit is whatever the bot wore into the plan and the restock kept in the pack (never a need of its own).
            obtains: ['kit'],
        }),
        phase(drink, v => ({ potions: dosesNow(v) }), {
            name: 'drink',
            when: v => dosesNow(v).length > 0,
            // A dose takes nothing from a fight, and the fight goes on after it: with the next monster on the bot it is not waited out.
            atOnce: () => true,
            onFail: 'continue',
            counts: res => (res.status === 'done' ? [] : [DRINK_FAILED]),
        }),
        // A two-handed weapon wielded over a one-handed one and a shield needs a slot for the shield: refused with a full pack.
        phase(items, (v: PlanView) => ({ drop: [{ item: exactName(roomForShield(v) ?? '').source, count: 1 }] }), {
            name: 'shield-room',
            when: v => {
                const s = r.spotOf(v);
                return s !== undefined && fightHere(s, v) && r.shieldInWay(s, v) && roomForShield(v) !== undefined;
            },
            onFail: 'continue',
            maxFails: 3,
        }),
        // Out of a room of the task that others hold, to its other one. The fights end while the bot stands in the held room (`crowdLeft`),
        // so none could begin there: this one ends once out of it with nothing on the bot, and the fight goes on from there.
        // Combat walks back only from past its reach around the area, and the rooms may lie closer than that: by an area smaller by the
        // reach it goes on into the room itself, from the tiles between them too.
        phase(combat, v => ({ ...fightParams(v), area: inside(spotNow(v).area) }), {
            name: NEXT_ROOM_PHASE,
            when: v => {
                const s = r.spotOf(v);
                return s !== undefined && fightHere(s, v) && r.toNextRoom(v);
            },
            until: v => {
                const s = r.spotOf(v);
                if (finished(v) || s === undefined || r.fightSpent(s, v)) return true;
                return !r.toNextRoom(v) && betweenKills(v);
            },
            counts: r.fightCounts,
            onFail: fightEnds.onFail,
            maxFails: FIGHT_MAX_FAILS,
        }),
        phase(combat, fightParams, {
            name: 'fight',
            // A spot not marked sparse (no `respawn` of 60 or more); the sparse ones are `fight-sparse`.
            when: v => {
                const s = r.spotOf(v);
                return s !== undefined && !sparse(s) && fightHere(s, v);
            },
            ...fightEnds,
            maxFails: FIGHT_MAX_FAILS,
        }),
        phase(combat, fightParams, {
            name: SPARSE_FIGHT_PHASE,
            // A spot with few spawns ends a run `no free reachable` after kills (each run did XP), and plan.ts counts failures in
            // a row, so the spot is given time before the plan gives up.
            when: v => {
                const s = r.spotOf(v);
                return s !== undefined && sparse(s) && fightHere(s, v);
            },
            ...fightEnds,
            maxFails: SPARSE_MAX_FAILS,
        }),
    );
    phases.push(
        // Turael: a task with no spot the bot can fight, a monster lost twice, or a spot where nothing was reached or gained or that other players hold.
        phase(
            slayerMaster,
            // A task skipped for its slow rate says so in the run's log (`[slayer-skip]`, lib/slayer/yield.ts).
            v => ({
                master: 'Turael' as const,
                reroll: true,
                spells: r.walkCasts(v),
                note: r.crowdNoteOf(v) ?? r.skipNoteOf(v) ?? r.coinNoteOf(v) ?? r.foodNoteOf(v),
            }),
            {
                name: 'reroll',
                when: r.rerollDue,
                counts: (res, v) =>
                    v.slayer
                        ? [
                              ...r.rerollCounts(v),
                              ...(res.status === 'failed'
                                  ? [missedKey(v.slayer.key), missedNowKey(v.slayer.key, v)]
                                  : []),
                          ]
                        : [],
                onFail: 'retry',
                maxFails: 2,
            },
        ),
    );
    // The gem a lost task needs (a refused assignment costs a walk and a talk): a banked one, or coins for a new one.
    phases.push(
        phase(
            bank,
            v => ({
                area: bankArea(MASTER_BANK),
                depositAllExcept: KEEP,
                spells: r.walkCasts(v),
                withdraw: [
                    { item: GEM_ITEM, count: 1, upTo: true, fillTo: { items: [GEM_ITEM], count: 1 } },
                    { item: COINS, count: GEM_MAX_PRICE, upTo: true, fillTo: { items: [COINS], count: GEM_MAX_PRICE } },
                ],
            }),
            {
                name: GEM_COINS_PHASE,
                keeps: KEEP,
                when: r.gemCoinsDue,
                obtains: [COINS, GEM_ITEM],
                onFail: 'continue',
                maxFails: 2,
            },
        ),
    );
    phases.push(
        phase(
            shop,
            { npc: MASTER, at: shopAt, buy: [{ item: GEM_ITEM, count: 1, maxUnitPrice: GEM_MAX_PRICE }] },
            // Not gettable (no stock, a price change): the assignment is asked anyway, and a refusal fails it with its code.
            {
                name: GEM_PHASE,
                when: v => r.gemDue(v) && !r.roomDue(v),
                obtains: [GEM_ITEM],
                onFail: 'continue',
                maxFails: 2,
            },
        ),
        phase(
            slayerMaster,
            v => ({ master: MASTER, spells: r.walkCasts(v) }),
            // An attacker still on the bot when the task ended refuses the master's talk: tried again once it is gone.
            { name: ASSIGN_PHASE, when: r.assignDue, counts: r.assignCounts, onFail: 'retry', maxFails: 4 },
        ),
    );
    // A poison can show only after the walk was chosen: its first hit came 2 ticks into one to Zanaris's bank, which a bot with 44
    // Hitpoints and no food then walked to its end, with 17 left (c5slay, 2026-12-25). Such a walk ends, and the bank is chosen anew.
    return phases.map(p =>
        LONG_WALKS.has(p.name) ? { ...p, until: v => poisonBankDue(v) || (p.until?.(v) ?? false) } : p,
    );
}
