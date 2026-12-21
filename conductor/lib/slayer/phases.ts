// The Slayer plans' phases: the tower, gear, key and regear errands, and slayerPhases, which assembles a plan's phase list.
import type { z } from 'zod/v4';
import type { Phase, PhaseOptions, PlanView } from '../plan';
import { phase } from '../plan';
import { guardLabel } from '../interrupts';
import { exactName } from '../util';
import { SLAYER_MASTERS } from '../slayer';
import bank from '../../tasks/bank';
import combat, { NOTHING_REACHED } from '../../tasks/combat';
import interact from '../../tasks/interact';
import items, { WORN_SLOTS } from '../../tasks/items';
import shop from '../../tasks/shop';
import talk from '../../tasks/talk';
import wait from '../../tasks/wait';
import travel from '../../tasks/travel';
import slayerMaster from '../../tasks/slayer-master';
import { registerSlayerSpec } from './coverage';
import {
    type BankId,
    type Gear,
    type SlayerSpot,
    bankArea,
    BARRIER,
    COINS,
    DREZEL,
    DUNGEON_MET,
    DUSTY_KEY,
    EAST_TRAPDOOR,
    FALADOR_VIA,
    inMorytania,
    inPaterdomusDungeon,
    JAIL_KEY,
    SLAYER_GEAR,
    HERB_LOOT,
} from './spots';
import {
    ASSIGN_PHASE,
    bankCoins,
    bankHasFood,
    bankNow,
    BARRIER_PHASE,
    buyPhase,
    CHECK_PHASE,
    coinsPhase,
    DRAMEN_STAFF,
    drezelDue,
    DREZEL_PHASE,
    EXIT_PHASE,
    fightable,
    FIGHT_MAX_FAILS,
    fightOn,
    fightPhase,
    finished,
    FINISH_FOOD_FLOOR,
    FOOD,
    foodLow,
    foodN,
    gearCost,
    GEM_COINS_PHASE,
    gemDue,
    GEM_ITEM,
    GEM_MAX_PRICE,
    GEM_PHASE,
    hasGem,
    insideLadder,
    inZanaris,
    KEEP,
    keyDue,
    KIT_PIECES,
    type KitSlot,
    KIT_SLOTS,
    KIT_TIERS,
    flickReady,
    FLED_PHASE,
    isFightPhase,
    justFled,
    leavingMorytania,
    protectionOf,
    twinName,
    LOST_PHASE,
    lostPhase,
    lossParked,
    RECOVERED_PHASE,
    recovering,
    refillPhase,
    REST_HP_SHARE,
    REST_PHASE,
    REST_TICKS,
    rerollLostPhase,
    MASTER_BANK,
    masterBankNow,
    masterBanksOf,
    MELEE,
    minFood,
    missingGear,
    mustFlee,
    needsGear,
    OPEN_PHASE,
    packKit,
    parkedTask,
    PARK_PHASE,
    rerollable,
    REROLL_PARKED_PHASE,
    rerolls,
    type SlayerPlanSpec,
    slug,
    SPARSE_MAX_FAILS,
    STAFF_GEAR,
    staffWieldable,
    takeAt,
    taskActive,
    taskUnknown,
    tierPieceOk,
    topUpDue,
    towerEntry,
    type TrainPolicy,
    trainSkill,
    unreachable,
    VANNAKA_WEST_X,
    wayInDue,
    worn,
    ZANARIS_EXIT,
} from './predicates';

/**
 * The way into and out of the Slayer Tower's Morytania, in the order they are picked. In: Drezel's barrier talk once a run
 * (stage 60 -> 61; at 61 it ends failed and harmless), then the barrier itself. Out: the temple's east trapdoor (the
 * walker uses the barrier from the east only with the stage the state cannot show), then the dungeon's ladder.
 */
function towerPhases(spec: SlayerPlanSpec): Phase[] {
    return [
        phase(talk, DREZEL, {
            name: DREZEL_PHASE,
            when: v => towerEntry(spec, v) && drezelDue(v),
            onFail: 'continue',
            maxFails: 2,
        }),
        phase(
            interact,
            { ...BARRIER, at: { ...BARRIER.at, met: DUNGEON_MET } },
            {
                name: BARRIER_PHASE,
                when: v => towerEntry(spec, v) && !drezelDue(v),
                onFail: 'continue',
                // A refusal, Drezel's talk, a second refusal (then `denied`).
                maxFails: 3,
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Trapdoor$', option: '^Climb-down$', at: EAST_TRAPDOOR },
            {
                name: EXIT_PHASE,
                when: v => leavingMorytania(spec, v) && (v.lastDone(OPEN_PHASE) || v.lastFailed(OPEN_PHASE)),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Trapdoor$', option: '^Open$', at: EAST_TRAPDOOR },
            // A trapdoor that is already open has no Open option: the climb is tried anyway.
            { name: OPEN_PHASE, when: v => leavingMorytania(spec, v), onFail: 'continue', maxFails: 3 },
        ),
        // Out of the dungeon by its ladder: after a refused barrier, or the trapdoor down from Morytania.
        phase(
            travel,
            { to: { x: 3405, z: 3504 }, tolerance: 2, met: DUNGEON_MET },
            { name: 'leave-paterdomus', when: v => inPaterdomusDungeon(v) && !towerEntry(spec, v), maxFails: 3 },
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

/** Where a master's shop is: the master's tile, as `slayer-master` walks to it. */
const shopAt = (master: SlayerPlanSpec['master']) => ({ x: SLAYER_MASTERS[master].x, z: SLAYER_MASTERS[master].z });

/**
 * The buy-once errand of the Slayer gear: when the task's spot needs a piece the bot does not hold and the pack holds the coins,
 * the master's shop sells it (the pack keeps Coins and the gear through every restock). One phase per piece; a stack
 * (bags of salt) is bought again when fewer than its `min` are left.
 */
/** A combat phase for each melee skill, plain and flicking the protection prayer; `flickReady` picks between them. */
const FLICKS = MELEE.flatMap(skill => [[skill, false] as const, [skill, true] as const]);

/**
 * The combat phases of one fight: one per melee skill (`trainSkill` picks it) and per flick, named `<base>-<skill>` (plus
 * `FLICK_SUFFIX` for a flicking one). The flicking twin names the protection prayer against `attack` as its only `prayers` entry (the flick
 * holds while every prayer on is in `prayers`) and runs when the bot can flick it (`flickReady`), the plain one when it cannot, so `when` is the
 * fight's own condition only.
 */
function combatTwins(
    train: TrainPolicy,
    attack: SlayerSpot['attack'],
    base: string,
    params: Omit<z.input<typeof combat.params>, 'skill' | 'flick' | 'prayers'>,
    opts: Required<Pick<PhaseOptions, 'when'>> & Omit<PhaseOptions, 'name' | 'when'>,
): Phase[] {
    const protection = protectionOf(attack);
    // A monster no prayer stops has no flicking twin.
    return FLICKS.filter(([, flick]) => !flick || protection !== undefined).map(([skill, flick]) => {
        return phase(
            combat,
            {
                ...params,
                skill,
                ...(flick && protection && { flick: protection.prayer, prayers: [protection.prayer] }),
            },
            {
                ...opts,
                name: twinName(base, skill, flick),
                when: v => trainSkill(train, v) === skill && flickReady(attack, v) === flick && opts.when(v),
            },
        );
    });
}

function gearPhases(spec: SlayerPlanSpec, outside: (v: PlanView) => boolean): Phase[] {
    const gears = [...new Map(spec.spots.flatMap(s => (s.gear ?? []).map(g => [g.item, g] as const))).values()];
    if (gears.length === 0) return [];
    const missing = (g: Gear) => (v: PlanView) => outside(v) && missingGear(spec, v)?.item === g.item;
    /** The buy is due once the pack holds the price: the coins errand comes first. */
    const dueFor = (g: Gear) => (v: PlanView) => missing(g)(v) && v.inv(COINS) >= gearCost(g);
    /** The pack is short of the price and the bank may hold it (`gearGettable` says so): withdraw it at the master's bank. */
    const coinsDue = (g: Gear, id: BankId) => (v: PlanView) =>
        missing(g)(v) && !inMorytania(v) && v.inv(COINS) < gearCost(g) && masterBankNow(spec, v) === id;
    const masterBanks = masterBanksOf(spec);
    const phases: Phase[] = [];
    if (spec.master === 'Vannaka') {
        // As `to-vannaka`: the way from the Falador side to Vannaka's trapdoor starts at Falador.
        phases.push(
            phase(
                travel,
                { to: { x: FALADOR_VIA.x, z: FALADOR_VIA.z }, tolerance: 6, flee: true },
                {
                    name: 'to-vannaka-shop',
                    when: v =>
                        gears.some(g => dueFor(g)(v)) &&
                        v.x < VANNAKA_WEST_X &&
                        !v.within({ x: FALADOR_VIA.x, z: FALADOR_VIA.z, radius: 12, level: 0 }),
                    maxFails: 3,
                },
            ),
        );
    }
    for (const g of gears) {
        // Coins in the bank, not the pack (the plans spend only pack coins): taken up to the price, once the task needs the piece.
        for (const id of masterBanks)
            phases.push(
                phase(
                    bank,
                    {
                        area: bankArea(id),
                        withdraw: [
                            {
                                item: COINS,
                                count: gearCost(g),
                                upTo: true,
                                fillTo: { items: [COINS], count: gearCost(g) },
                            },
                        ],
                    },
                    { name: `${coinsPhase(g)}-${id}`, when: coinsDue(g, id), onFail: 'continue', maxFails: 2 },
                ),
            );
    }
    for (const g of gears) {
        phases.push(
            phase(
                shop,
                {
                    npc: spec.master,
                    at: shopAt(spec.master),
                    buy: [{ item: g.item, count: g.take ?? 1, maxUnitPrice: g.cost }],
                },
                {
                    name: buyPhase(g),
                    when: dueFor(g),
                    obtains: [g.item],
                    // A shop that cannot sell (price changed, no stock) makes the piece not gettable (`acquireFailed`): the task is rerolled, or the idle rail ends the plan.
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    }
    return phases;
}

/** The Jail keys in the pack. */
const jail = (v: PlanView) => v.inv(JAIL_KEY);
/**
 * Velrak's cell door was tried this plan: `key-cell` ran (done or not: a door found open fails its use) more often than
 * `key-velrak`, which then goes next, whatever state the door was left in by an earlier plan run.
 */
const cellDone = (v: PlanView) => v.runs('key-cell') > v.runs('key-velrak');
/**
 * The Dusty key of the Taverley gate, from a Jail key (the Jailer's drop) that opens Velrak's cell, and Velrak (wiki/skills/prayer.md).
 * Due for a blue dragon or hellhound task with no key. Velrak's talk ends when the key is in the pack.
 */
function keyPhases(spec: SlayerPlanSpec, train: TrainPolicy): Phase[] {
    if (!spec.spots.some(s => s.item === DUSTY_KEY)) return [];
    const phases: Phase[] = [
        phase(
            talk,
            { npc: '^Velrak the explorer$', choices: ['know anywhere good', 'Yes please'] },
            {
                name: 'key-velrak',
                when: v => keyDue(spec, v) && jail(v) > 0 && cellDone(v),
                until: v => v.inv(DUSTY_KEY) > 0,
                onFail: 'continue',
                maxFails: 3,
                obtains: [DUSTY_KEY],
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                tile: { x: 2931, z: 9690 },
                use: { item: `^${JAIL_KEY}$` },
                at: { x: 2930, z: 9690, tolerance: 1 },
            },
            {
                name: 'key-cell',
                when: v => keyDue(spec, v) && jail(v) > 0 && !cellDone(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
    ];
    for (const skill of MELEE) {
        phases.push(
            phase(
                combat,
                {
                    target: 'Jailer',
                    skill,
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    loot: [JAIL_KEY],
                    area: { x: 2933, z: 9693, radius: 6 },
                    respawnWaitTicks: 40,
                },
                {
                    name: `key-jailer-${skill.toLowerCase()}`,
                    when: v => trainSkill(train, v) === skill && keyDue(spec, v) && jail(v) === 0 && foodN(v) >= 4,
                    until: v => jail(v) > 0,
                    onFail: 'continue',
                    maxFails: 4,
                    obtains: [JAIL_KEY],
                },
            ),
        );
    }
    return phases;
}

/** The gear that takes a kit slot: its own, and for the shield a two-handed weapon. */
const displaces = (g: Gear, slot: KitSlot) => g.slot === slot || (slot === 'shield' && g.twoHanded === true);
/**
 * The bot's own helm, shield and weapon back on once the task does not need the Slayer gear that took their place. The pieces
 * wait in the pack (the restock keeps them); a bot with none of them in the pack has nothing to put back. A slot is only
 * refilled when it is empty or holds Slayer gear: never a worn weapon or helm of the bot's that the kit patterns do not name.
 */
function regearPhases(spec: SlayerPlanSpec, keepStaff: (v: PlanView) => boolean): Phase[] {
    // Chaeldar's plan wields the Dramen staff for Zanaris: it takes the weapon slot like a piece of Slayer gear.
    const staff = spec.master === 'Chaeldar' ? [STAFF_GEAR] : [];
    const all = [...SLAYER_GEAR, ...staff];
    const used = new Set([...spec.spots.flatMap(s => (s.gear ?? []).map(g => g.item)), ...staff.map(g => g.item)]);
    // Only the slots a spot's gear takes: a plan with banshees only has the helm to put back.
    return KIT_SLOTS.flatMap(slot => {
        const gear = all.filter(g => displaces(g, slot));
        if (!gear.some(g => used.has(g.item))) return [];
        const free = (v: PlanView) => {
            const occupant = v.state.equipment.find(i => i.slot === WORN_SLOTS[slot]);
            return occupant === undefined || gear.some(g => exactName(g.item).test(occupant.name));
        };
        // The best piece in the pack the bot can wield: one phase per metal, the highest first (the first whose `when` holds runs).
        return KIT_TIERS.toReversed().flatMap(tier => {
            const pieces = KIT_PIECES[slot].filter(p => tierPieceOk(tier, slot, p));
            if (pieces.length === 0) return [];
            const re = new RegExp(`^${tier.metal} (${pieces.join('|')})$`, 'i');
            return [
                phase(
                    items,
                    { equip: [re.source] },
                    {
                        name: `regear-${slot}-${tier.metal.toLowerCase()}`,
                        when: v =>
                            free(v) &&
                            packKit(v, re) &&
                            v.level(slot === 'weapon' ? 'Attack' : 'Defence') >= tier.level &&
                            (slot !== 'weapon' || tier.quest === undefined || v.questDone(tier.quest)) &&
                            !gear.some(g => needsGear(spec, v, g)) &&
                            !(slot === 'weapon' && keepStaff(v)),
                        onFail: 'continue',
                        maxFails: 2,
                        // The kit is whatever the bot wore into the plan and the restock kept in the pack (never a need of its own).
                        obtains: [re.source.replace(/^\^/, '').replace(/\$$/, '')],
                    },
                ),
            ];
        });
    });
}

/** The phases that work Slayer tasks off, in the order a plan runs them (urgent states first). */
export function slayerPhases(spec: SlayerPlanSpec): Phase[] {
    const banks = [
        ...new Set([
            ...spec.spots.map(s => s.bank),
            MASTER_BANK[spec.master],
            ...(spec.master === 'Vannaka' ? (['falador-west-bank'] as const) : []),
        ]),
    ];
    const ladders = [
        ...new Map(spec.spots.flatMap(s => (s.ladder ? [[s.ladder.name, s.ladder] as const] : []))).values(),
    ];
    /** Not inside a ladder's dungeon: a walk out of one ends `no-connector` (its floor is off the graph). */
    const outside = (v: PlanView) => !ladders.some(l => insideLadder(l, v));
    /** A finish fight applies: the task's monster is within 3 tiles of the bot, outside a ladder, with fish left. */
    const finishable = (v: PlanView) =>
        outside(v) &&
        foodN(v) > FINISH_FOOD_FLOOR &&
        spec.spots.some(s => !s.ladder && v.slayer?.key === s.key && v.npcs(s.target, 3) > 0);
    const train = spec.train ?? 'cutover';
    const assignDue = (v: PlanView) =>
        outside(v) && !taskActive(v) && (v.slayer === null || (v.slayer === undefined && !hasGem(v)));
    /** The gem is wanted (the task is unknown, none held) and the pack lacks its coins: the bank may have them (once). */
    const gemCoinsDue = (v: PlanView) =>
        taskUnknown(v) &&
        !hasGem(v) &&
        v.inv(COINS) < GEM_MAX_PRICE &&
        !inMorytania(v) &&
        bankCoins(v) >= GEM_MAX_PRICE &&
        masterBanksOf(spec).every(id => v.runs(`${GEM_COINS_PHASE}-${id}`) === 0);
    /**
     * Chaeldar's plan: something is due in Zanaris (her task, her shop and the gear she sells, the Zanaris bank), so the staff must be
     * worn for the walk in and kept on in there (the way out asks it too). Out of Zanaris with nothing due the staff comes off
     * (`regear-weapon-<metal>`); in Zanaris with nothing due the bot walks out first (`leave-zanaris`), so no fight is fought with the staff.
     */
    const zanarisDue = (v: PlanView) =>
        spec.master === 'Chaeldar' &&
        outside(v) &&
        (assignDue(v) ||
            gemDue(v) ||
            gemCoinsDue(v) ||
            missingGear(spec, v) !== undefined ||
            (bankNow(spec, v) === MASTER_BANK.Chaeldar && foodLow(spec, v) && bankHasFood(v)));
    const toZanaris = (v: PlanView) => zanarisDue(v) && !inZanaris(v);
    const keepStaff = (v: PlanView) => inZanaris(v) || zanarisDue(v);
    const phases: Phase[] = [
        // After a restart the task is unknown: the gem says it (a first task has no gem, and goes to the master).
        phase(
            slayerMaster,
            { mode: 'check' },
            {
                name: CHECK_PHASE,
                // At the start, or after the gem bought for it (the buy runs only with no gem, so no read came before); and again whenever the master
                // says a task is live that the plan lost (each check is followed by a fight or a new assignment, so it cannot loop).
                when: v => taskUnknown(v) && hasGem(v) && (v.runs(CHECK_PHASE) === 0 || taskActive(v)),
            },
        ),
    ];
    // First, so nothing else takes the turn after a fight lost on `losing-fight`: the latch `recovering` reads (a wait of one tick), the
    // per-monster count that `lossParked` reads, the latch of the recovery's flee, and the latch that ends the recovery.
    const lostSpots = [...new Map(spec.spots.filter(sp => rerolls(spec, sp)).map(sp => [sp.key, sp])).values()];
    const refills = banks.map(refillPhase);
    phases.unshift(
        phase(
            wait,
            { ticks: 1 },
            {
                name: LOST_PHASE,
                when: v =>
                    v.last?.code === 'losing-fight' &&
                    isFightPhase(v.last.phase) &&
                    v.slayer !== null &&
                    v.slayer !== undefined,
            },
        ),
        ...lostSpots.map(sp =>
            phase(
                wait,
                { ticks: 1 },
                { name: lostPhase(sp), when: v => v.last?.phase === LOST_PHASE && v.slayer?.key === sp.key },
            ),
        ),
        // The recovery's flee ended with something still on the bot: the flee is not run again (`mustFlee`), the finish fights take it on.
        phase(
            wait,
            { ticks: 1 },
            {
                name: FLED_PHASE,
                when: v =>
                    recovering(v) &&
                    justFled(v) &&
                    v.state.player?.combat.inCombat === true &&
                    // Only when a finish fight can take the attacker on (the task's monster beside the bot, fish left); else the flee goes on.
                    finishable(v) &&
                    v.runs(FLED_PHASE) < v.runs(LOST_PHASE),
            },
        ),
        phase(
            wait,
            { ticks: 1 },
            {
                name: RECOVERED_PHASE,
                when: v =>
                    recovering(v) &&
                    (v.lastDone(...refills) ||
                        // A refill that failed ends the recovery too (it would otherwise hold the fight off for good).
                        v.lastFailed(...refills) ||
                        // Nothing to refill from: the fight goes on as it did before the loss (its restock fails the plan if it must).
                        (v.state.player?.combat.inCombat !== true && !bankHasFood(v))),
            },
        ),
    );
    // First, so nothing else takes the turn after a fight that reached nothing: the latch `parked` counts (a wait of one tick).
    if (spec.spots.some(sp => rerolls(spec, sp)))
        phases.unshift(
            phase(
                wait,
                { ticks: 1 },
                {
                    name: PARK_PHASE,
                    when: v =>
                        v.last?.code === NOTHING_REACHED &&
                        spec.spots.some(
                            sp =>
                                rerolls(spec, sp) &&
                                v.slayer?.key === sp.key &&
                                (v.lastFailed(...FLICKS.map(([m, flick]) => fightPhase(sp, m, flick))) as boolean),
                        ),
                },
            ),
        );
    if (spec.master === 'Chaeldar')
        phases.push(
            phase(
                travel,
                { to: ZANARIS_EXIT, tolerance: 3 },
                { name: 'leave-zanaris', when: v => inZanaris(v) && !zanarisDue(v), maxFails: 3 },
            ),
            phase(
                items,
                { equip: [`^${DRAMEN_STAFF}$`] },
                {
                    name: 'wield-dramen',
                    when: v => toZanaris(v) && v.inv(DRAMEN_STAFF) > 0 && !worn(v, DRAMEN_STAFF) && staffWieldable(v),
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    // Down to the last fish with something still hitting the bot: run for the bank (or the dungeon's ladder) until out of combat. The
    // restock walk and a ladder climb are refused in combat and the low-hp guard fails a plain walk with no food.
    for (const l of ladders) {
        phases.push(
            phase(
                travel,
                {
                    to: { ...l.foot, ...(l.footLevel !== undefined && { level: l.footLevel }) },
                    tolerance: 2,
                    flee: true,
                },
                {
                    name: `flee-${l.name}`,
                    when: v => insideLadder(l, v) && mustFlee(v),
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        );
    }
    for (const id of banks) {
        phases.push(
            phase(
                travel,
                { to: { x: bankArea(id).x, z: bankArea(id).z, level: bankArea(id).level }, tolerance: 4, flee: true },
                {
                    name: `flee-${id}`,
                    when: v => outside(v) && mustFlee(v) && bankNow(spec, v) === id,
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        );
    }
    for (const l of ladders) {
        const here = spec.spots.filter(s => s.ladder === l);
        // Leave when nothing here is left to fight: the task is done or another, or the fish are low. An attacker is
        // fought off first (the ladder is refused in combat): the task's monster, whichever of them stands beside the bot.
        for (const name of l.defend) {
            phases.push(
                ...combatTwins(
                    train,
                    undefined,
                    `defend-${slug(name.toLowerCase())}`,
                    {
                        target: name,
                        allowMaxed: true,
                        food: FOOD,
                        eatBelow: 0.5,
                        area: here[0]!.area,
                        maxLevelGap: 60,
                    },
                    {
                        when: v =>
                            insideLadder(l, v) &&
                            !here.some(s => fightOn(s, v)) &&
                            v.state.player?.combat.inCombat === true &&
                            v.npcs(name, 3) > 0,
                        until: v => v.state.player?.combat.inCombat !== true,
                        onFail: 'retry',
                        maxFails: 4,
                    },
                ),
            );
        }
        const down = l.down ?? { loc: '^Ladder$', option: '^Climb-down$' };
        const rope = down.rope;
        const ropePhase = `rope-${l.name}`;
        const enterNow = (v: PlanView) => !insideLadder(l, v) && here.some(s => fightOn(s, v));
        phases.push(
            phase(
                interact,
                {
                    target: 'loc',
                    name: l.up?.loc ?? '^Ladder$',
                    option: l.up?.option ?? '^Climb-up$',
                    at: { ...l.foot, level: l.footLevel ?? 0, tolerance: 1 },
                    // After a flee with no fish and low HP the low-HP guard would rest in place and fail: the climb is the way out.
                    escape: true,
                },
                {
                    name: `leave-${l.name}`,
                    when: v => insideLadder(l, v) && !here.some(s => fightOn(s, v)),
                    maxFails: 4,
                },
            ),
            // A rope used on the entrance first (it stays up a while, so the climb that follows needs no second one); a use the
            // entrance answered "already a rope attached" fails, and the climb goes on from there.
            ...(rope === undefined
                ? []
                : [
                      phase(
                          interact,
                          {
                              target: 'loc',
                              name: down.loc,
                              use: { item: rope },
                              at: { ...l.top, level: 0, tolerance: 1 },
                          },
                          {
                              name: ropePhase,
                              when: v =>
                                  enterNow(v) && v.inv(rope) > 0 && !v.lastDone(ropePhase) && !v.lastFailed(ropePhase),
                              onFail: 'continue',
                              maxFails: 3,
                          },
                      ),
                  ]),
            phase(
                interact,
                { target: 'loc', name: down.loc, option: down.option, at: { ...l.top, level: 0, tolerance: 1 } },
                {
                    name: `enter-${l.name}`,
                    when: enterNow,
                    maxFails: 4,
                },
            ),
        );
    }
    // A monster still on the bot when the fight left (a hard one's at its fish buffer: the Tower's bloodveld follow the bot out; or one that
    // follows the bot to the bank in a recovery): the restock walk is refused in combat, so it is fought out first (fish are left: with
    // none, or after the recovery's one flee, the flee phases do not run, these do).
    for (const s of spec.spots.filter(sp => !sp.ladder)) {
        phases.push(
            ...combatTwins(
                train,
                s.attack,
                `finish-${slug(s.key)}`,
                {
                    target: s.target,
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    area: s.area,
                    maxLevelGap: s.gap ?? 60,
                },
                {
                    when: v =>
                        outside(v) &&
                        v.slayer?.key === s.key &&
                        !fightOn(s, v) &&
                        foodN(v) > FINISH_FOOD_FLOOR &&
                        v.state.player?.combat.inCombat === true &&
                        v.npcs(s.target, 3) > 0,
                    // Ends at the last fish: the flee phases (at most that many fish, still hit) take over, then the restock.
                    until: v => v.state.player?.combat.inCombat !== true || foodN(v) <= FINISH_FOOD_FLOOR,
                    onFail: 'retry',
                    maxFails: 4,
                },
            ),
        );
    }
    phases.push(...gearPhases(spec, outside));
    /** The restock's bank task params: up to `take` fish in all, the kinds in preference order. */
    const restockParams = (id: BankId) => {
        const take = takeAt(spec, id);
        // One of each item the way into a spot banked here uses up (`carry`), skipped by the bank task when it has none.
        const carry = [...new Set(spec.spots.filter(s => s.bank === id).flatMap(s => s.carry ?? []))];
        return {
            area: bankArea(id),
            depositAllExcept: KEEP,
            // The shortfall of the first kind the bank holds, then the next.
            withdraw: [
                ...FOOD.map(item => ({ item, count: take, upTo: true, fillTo: { items: FOOD, count: take } })),
                ...carry.map(item => ({ item, count: 1, upTo: true, fillTo: { items: [item], count: 1 } })),
            ],
        };
    };
    // After a lost fight, out of combat: rest until HP is near full (the guard eats on the way if it must), then refill the pack to the
    // full kit at the bank (the best fish first; the pack's own are banked and withdrawn again), and only then is the task fought again.
    phases.push(
        phase(
            wait,
            { ticks: REST_TICKS },
            {
                name: REST_PHASE,
                when: v =>
                    outside(v) &&
                    recovering(v) &&
                    v.state.player?.combat.inCombat !== true &&
                    // With fish in the pack: with none and no bank here, resting in the open is for the aggressors to find.
                    foodN(v) > 0 &&
                    v.runs(REST_PHASE) < v.runs(LOST_PHASE) &&
                    v.hp.current < REST_HP_SHARE * v.hp.max,
                // An aggressor arriving ends the rest (the single-shot bound stays: `runs(REST_PHASE)`).
                until: v => v.hp.current >= REST_HP_SHARE * v.hp.max || v.state.player?.combat.inCombat === true,
            },
        ),
    );
    for (const id of banks) {
        phases.push(
            phase(bank, restockParams(id), {
                name: refillPhase(id),
                when: v =>
                    outside(v) &&
                    recovering(v) &&
                    v.state.player?.combat.inCombat !== true &&
                    bankNow(spec, v) === id &&
                    bankHasFood(v) &&
                    !v.lastFailed(refillPhase(id)),
                // A failing refill ends the recovery (`RECOVERED_PHASE`); twice in a row ends the plan.
                onFail: 'continue',
                maxFails: 2,
            }),
        );
    }
    // Before the way in (the barrier and the walk to the spot): a pack above the spot's minimum but short of its target is
    // topped up while the bank holds fish, instead of going to the fight with the bare minimum. Never for a ladder spot: its enter phase comes first.
    for (const id of banks) {
        phases.push(
            phase(bank, restockParams(id), {
                name: `topup-${id}`,
                when: v =>
                    outside(v) &&
                    topUpDue(spec, v) &&
                    bankNow(spec, v) === id &&
                    !v.lastDone(`restock-${id}`, `topup-${id}`) &&
                    !v.lastFailed(`topup-${id}`),
                onFail: 'continue',
                maxFails: 2,
            }),
        );
    }
    if (spec.spots.some(sp => sp.quest !== undefined)) phases.push(...towerPhases(spec));
    for (const id of banks) {
        phases.push(
            phase(bank, restockParams(id), {
                name: `restock-${id}`,
                when: v =>
                    outside(v) &&
                    bankNow(spec, v) === id &&
                    ((foodLow(spec, v) && bankHasFood(v)) || wayInDue(spec, v)),
            }),
        );
    }
    for (const s of spec.spots.filter(sp => sp.via)) {
        const via = s.via!;
        phases.push(
            phase(
                travel,
                {
                    to: { x: via.x, z: via.z, ...(via.level !== undefined && { level: via.level }) },
                    tolerance: 6,
                    met: via.met ?? [],
                },
                {
                    name: `via-${slug(s.key)}`,
                    when: v => fightOn(s, v) && via.pending(v),
                    maxFails: 3,
                },
            ),
        );
    }
    phases.push(...keyPhases(spec, train), ...regearPhases(spec, keepStaff));
    for (const s of spec.spots) {
        phases.push(
            ...combatTwins(
                train,
                s.attack,
                `fight-${slug(s.key)}`,
                {
                    target: s.target,
                    loot: HERB_LOOT[s.key] ?? [],
                    // The skill is never a 99 one unless all three are (`trainSkill`): then the fight still runs.
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    buryBones: s.bones === true,
                    // Worn at the start of the run, before its walk: a Nose peg is on before the specters are near.
                    wear: (s.gear ?? []).filter(g => g.slot === 'head').map(g => g.item),
                    ...wield(s),
                    finisher: s.finisher === true,
                    area: s.area,
                    maxLevelGap: s.gap ?? 60,
                    respawnWaitTicks: s.respawn ?? 0,
                    // The completion message ends the run `done`; `until` below is the backstop for a plan that
                    // started with the message already said (it reads `v.slayer` from the dialog history too).
                    stopOnTaskComplete: true,
                },
                {
                    when: v => fightOn(s, v) && (!s.ladder || insideLadder(s.ladder, v)),
                    // Also the fish falling under the spot's minimum: the fight is left with that buffer, so the way out to the
                    // bank (down the Tower's stairs, past what hunts there) is made on fish, not at zero where the exit is a death.
                    until: v => finished(v) || foodN(v) < minFood(s, v),
                    // A death ends the plan (the gear and food are gone); anything else (a respawn that took too long) is tried again.
                    // A run that reached nothing is parked (`parked`) when the task can be rerolled; see `unreachable`.
                    onFail: r => (r.endedBy === guardLabel('death') || unreachable(spec, s, r) ? 'fail' : 'retry'),
                    // A spot with few spawns ends a run `no free reachable` after kills (each run did XP), and
                    // plan.ts counts failures in a row, so the spot is given time before the plan gives up.
                    maxFails: (s.respawn ?? 0) >= 60 ? SPARSE_MAX_FAILS : FIGHT_MAX_FAILS,
                },
            ),
        );
    }
    // After the fights: a monster lost too often (`lossParked`) is rerolled at Turael, apart from the parked-task rerolls below (each keeps its own count).
    for (const sp of lostSpots)
        phases.push(
            phase(
                slayerMaster,
                { master: 'Turael', reroll: true },
                {
                    name: rerollLostPhase(sp),
                    when: v => outside(v) && lossParked(sp, v) && foodN(v) >= 4,
                    maxFails: 2,
                },
            ),
        );
    if (spec.reroll) {
        // A parked task (`parked`) first, so a count of rerolls that answered a park is kept apart from the ones for a task with no spot.
        phases.push(
            phase(
                slayerMaster,
                { master: 'Turael', reroll: true },
                {
                    name: REROLL_PARKED_PHASE,
                    when: v => outside(v) && parkedTask(spec, v) && foodN(v) >= 4,
                    maxFails: 2,
                },
            ),
            phase(
                slayerMaster,
                { master: 'Turael', reroll: true },
                {
                    name: 'reroll',
                    when: v => outside(v) && rerollable(spec, v) && !fightable(spec, v) && foodN(v) >= 4,
                    // Turael refuses a task of his own kind, and a refusal repeated would loop.
                    maxFails: 2,
                },
            ),
        );
    }
    // No coins in the pack for the gem a lost task needs (a refused assignment costs a walk and a talk): taken from the bank first.
    for (const id of masterBanksOf(spec))
        phases.push(
            phase(
                bank,
                {
                    area: bankArea(id),
                    withdraw: [
                        {
                            item: COINS,
                            count: GEM_MAX_PRICE,
                            upTo: true,
                            fillTo: { items: [COINS], count: GEM_MAX_PRICE },
                        },
                    ],
                },
                {
                    name: `${GEM_COINS_PHASE}-${id}`,
                    when: v => outside(v) && gemCoinsDue(v) && masterBankNow(spec, v) === id,
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    if (spec.master === 'Vannaka') {
        // The route from the Falador side (and the mine under it) to Vannaka's trapdoor can cross the Wilderness and is
        // refused; the way by Barbarian Village is not, and starts at Falador.
        phases.push(
            phase(
                travel,
                // `flee`: the lesser demons and hellhounds still stand on the bot when the last one falls.
                { to: { x: FALADOR_VIA.x, z: FALADOR_VIA.z }, tolerance: 6, flee: true },
                {
                    name: 'to-vannaka',
                    when: v =>
                        assignDue(v) &&
                        v.x < VANNAKA_WEST_X &&
                        !v.within({ x: FALADOR_VIA.x, z: FALADOR_VIA.z, radius: 12, level: 0 }),
                    maxFails: 3,
                },
            ),
        );
    }
    phases.push(
        phase(
            shop,
            {
                npc: spec.master,
                at: shopAt(spec.master),
                buy: [{ item: GEM_ITEM, count: 1, maxUnitPrice: GEM_MAX_PRICE }],
            },
            // Not gettable (no stock, a price change): the assignment is asked anyway, and a refusal fails it with its code.
            {
                name: GEM_PHASE,
                when: v => outside(v) && gemDue(v),
                obtains: [GEM_ITEM],
                onFail: 'continue',
                maxFails: 2,
            },
        ),
        phase(
            slayerMaster,
            { master: spec.master },
            {
                name: ASSIGN_PHASE,
                when: assignDue,
                // An attacker still on the bot when the task ended refuses the master's talk: tried again once it is gone.
                onFail: 'retry',
                maxFails: 4,
            },
        ),
    );
    return registerSlayerSpec(phases, spec);
}
