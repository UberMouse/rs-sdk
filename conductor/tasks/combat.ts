import { PRAYER_LEVELS, type BotWorldState, type GroundItem } from '../../sdk/types';
import { APPROACH_MAX_ROUTE_TILES } from '../actions/approach';
import { CAST_RESEND_TICKS, cast } from '../actions/cast';
import { setAutoRetaliate } from '../actions/retaliate';
import { drop } from '../actions/drop';
import { eat, EAT_ATTEMPT_TICKS } from '../actions/eat';
import { equip } from '../actions/equip';
import { useItemOnNpc } from '../actions/use';
import { prayerActive, prayerIndex, setPrayer } from '../actions/prayer';
import {
    FLICK_END_PASSES,
    FLICK_SETTLE_TICKS,
    flickAhead,
    prayerFlickGuard,
    withoutFlick,
    withRetake,
} from '../lib/prayer-flick';
import { specialGuard } from '../lib/special';
import { pickup } from '../actions/pickup';
import { log, type Op, rethrowIfCancelled, send, ticks, wait } from '../core/op';
import { areaWatchReport, newAreaWatch, WILDERNESS_MARGIN } from '../lib/area-watch';
import { refuseArea } from '../lib/area';
import {
    WILDERNESS_MAX_WORK_LEVEL,
    WILDERNESS_MAX_WORK_Z,
    wildernessFoodRefusal,
    wildernessWorkRefusal,
    standsInWilderness,
} from '../lib/wilderness';
import { attackers, findFood, foodCount, isUnlockPage, lowForAttackers } from '../lib/interrupts';
import { COMBAT_SPELLS } from '../lib/spells';
import { defineTask, type Outcome } from '../lib/task';
import { ableOf, describe, isIntent, toWield } from '../lib/intents';
import { carried, findEquippable, held, heldCount, isUnwearableTwin, worn } from '../lib/items';
import { exactName, findSkill } from '../lib/util';
import { MAX_XP } from '../lib/xp';
import { questProgress } from '../lib/quests';
import { accountOf, auditSetup, weaponOverStaff } from '../lib/setup-audit';
import { eatStep, foodInInventory, wantsToEat } from '../lib/eat-step';
import {
    ATTACK_RETRY_TICKS,
    BURY_FAILS,
    BURY_WAIT_TICKS,
    CASTS_PER_TARGET_LIMIT,
    type CombatMemory,
    type CombatParams,
    EAT_FAILS,
    EQUIP_FAILS,
    FINISH_FAILS,
    FINISHER_MESSAGE,
    FINISHERS,
    finisherFor,
    KILL_LOOT_WINDOW_TICKS,
    LEVEL_UP_FAILS,
    LEVEL_UP_WAIT_TICKS,
    DROP_LAG_TICKS,
    LOOT_FAIL_LIMIT,
    MAKE_ROOM_FAILS,
    LOOT_GIVE_UP_COOLDOWN_TICKS,
    LOOT_SKIP_TICKS,
    newGroundWatch,
    NO_ATTACKER_GRACE_TICKS,
    NO_FOOD_MAX_NPC_LEVEL,
    NO_PLAYER_WAIT_TICKS,
    NOTHING_REACHED,
    Params,
    PRAYER_FAILS,
    RETALIATE_FAILS,
    SILENT,
    STALL_TICKS,
    STEP_TIMEOUT_MS,
    STYLE_FAILS,
    STYLE_LIST_WAIT_TICKS,
    STYLE_WAIT_TICKS,
    WEAR_SWAP_SLACK,
    weaponOf,
} from './combat/params';
import type { Ctx } from './combat/params';
import {
    BURY_OPTION,
    countBones,
    isBones,
    killDropItems,
    stillListed,
    ammoLeft,
    LOOT_SKIP_TAG,
    packFullLine,
    packSummary,
    lootKey,
    notePackFull,
    observed,
    observeGround,
    packBlocksLoot,
    skippedLootLines,
    listedFood,
    roomFoodReserve,
    roomGift,
    unlootable,
    worthRoom,
    wantedGroundItems,
} from './combat/loot';
import { buryNow, dropDue, gapFoe, gapLoot, gapRoom, goesOn, noteSwing } from './combat/gap';
import { isProtection, prayerChoice, safeUnprotected } from './combat/choices';
import {
    fighting,
    finishDue,
    levelLimit,
    sustained,
    levelWanted,
    matches,
    nothingFighting,
    pickTarget,
    startsInCombat,
    targetLabel,
    taskCompleted,
} from './combat/targets';
import { lookOutside } from './combat/outside';
import { noRefusals, noteAttack } from './combat/refusals';
import {
    attackFailed,
    chooseTarget,
    judgeRefusals,
    othersDoing,
    retryTicks,
    countCast,
    dialogPage,
    dialogText,
    forgetGoneCastTarget,
    keptDialog,
    killsSoFar,
    noteEngaged,
    refuseSpell,
    returnToArea,
    setFightTarget,
    settleKill,
    skillNow,
    styleFor,
    taskOver,
    attackLost,
    UNLOCK_PAGE_TICKS,
    waitForKill,
    walkAndAttack,
    backToFight,
} from './combat/fight';

export {
    AFTER_WALK_TICKS,
    ATTACK_RETRY_TICKS,
    DEFAULT_RESPAWN_WAIT_TICKS,
    FINISH_COOLDOWN_TICKS,
    FINISHERS,
    KILL_LOOT_WINDOW_TICKS,
    MAX_RESPAWN_WAIT_TICKS,
    NO_FREE_REACHABLE,
    NOTHING_REACHED,
    SLAYER_TASK_COMPLETE,
} from './combat/params';
export { startsInCombat } from './combat/targets';

/** Why a `wilderness` run may not start (its range, work area or food), or null. */
function wildernessRefusal(s: BotWorldState, p: CombatParams): string | null {
    if (p.targetRange !== 'area')
        return '`wilderness` needs targetRange "area" so the fight stays inside its bounded area';
    return wildernessWorkRefusal(p.area) ?? wildernessFoodRefusal(foodCount(s), p.minFood, 'a Wilderness fight');
}

/** The run's failure for wanted loot the pack cannot take. */
function packFullFail(ctx: Ctx, name: string, why: string): Outcome {
    settleKill(ctx);
    notePackFull(ctx);
    return { fail: `pack full: can't loot ${name} (${why}), ${ctx.memory.kills} kills`, code: 'pack-full' };
}

/** With `roomFood`, loot is left lying rather than eaten for once nothing above it is left to give. */
const roomSpent = ({ params: p, state }: Ctx) => p.roomFood !== undefined && !roomGift(state(), p);

/** The `make-room` and `no-room` steps' condition: wanted loot the full pack cannot take, `lootMakeRoom` set to one of `modes`. */
const needsRoom = (ctx: Ctx, modes: readonly CombatParams['lootMakeRoom'][]) =>
    ctx.params.onFull === 'continue' &&
    modes.includes(ctx.params.lootMakeRoom) &&
    !roomSpent(ctx) &&
    nothingFighting(ctx) &&
    worthRoom(ctx).length > 0;

/**
 * Picks up one wanted item. A failed pickup leaves it alone for LOOT_SKIP_TICKS. LOOT_FAIL_LIMIT failures with no
 * success between give the failing names up for LOOT_GIVE_UP_COOLDOWN_TICKS and the fight goes on, as long as the run
 * has picked something up since the last give-up; otherwise its loot is not coming and it fails, so a run made for the
 * loot does not fight on for nothing.
 */
/**
 * Auto-retaliate on again after a Magic run. Not over a dialog `stopOnDialog` keeps, which the click would close:
 * the next combat run turns it on.
 */
function* restoreRetaliate(ctx: Ctx): Op<void> {
    const s = ctx.state();
    if (ctx.params.skill !== 'Magic' || s.autoRetaliateEnabled !== false || standsInWilderness(s)) return;
    if (ctx.params.stopOnDialog && keptDialog(s, isUnlockPage(s))) {
        yield* log('dialog open, leaving auto retaliate off');
        return;
    }
    const r = yield* setAutoRetaliate(true);
    if (!r.ok) yield* log(r.message);
}

function* takeLoot(ctx: Ctx, item: GroundItem): Op<Outcome> {
    const m = ctx.memory;
    // Run-scoped, not a streak: loot stops applying between failures (skipped items), which would reset a streak;
    // only a successful pickup clears it.
    const lootFails = ctx.counter('lootFails');
    settleKill(ctx);
    const r = yield* withRetake(ctx.params, item, ctx.state(), pickup(ctx, item));
    if (r.ok) {
        m.lootPicked++;
        lootFails.reset();
        m.lootFailing.clear();
        return;
    }
    const tick = ctx.state().tick;
    m.lootSkipped.set(lootKey(item), tick + LOOT_SKIP_TICKS);
    m.lootFailing.add(item.name);
    yield* log(`${LOOT_SKIP_TAG} ${item.name}: pickup failed: ${r.message}`);
    if (lootFails.add() < LOOT_FAIL_LIMIT) return;
    if (m.lootPicked === m.lootPickedAtGiveUp)
        return { fail: `looting keeps failing (last: ${r.message})`, code: 'loot-failing' };
    for (const name of m.lootFailing) {
        const times = (m.lootGivenUp.get(name.toLowerCase())?.times ?? 0) + 1;
        m.lootGivenUp.set(name.toLowerCase(), { name, until: tick + LOOT_GIVE_UP_COOLDOWN_TICKS, times });
        yield* log(
            `${LOOT_SKIP_TAG} ${name}: ${LOOT_FAIL_LIMIT} pickups in a row failed, leaving it for ${LOOT_GIVE_UP_COOLDOWN_TICKS} ticks`,
        );
    }
    m.lootPickedAtGiveUp = m.lootPicked;
    m.lootFailing.clear();
    lootFails.reset();
}

export default defineTask({
    name: 'combat',
    description:
        'Trains a combat skill by fighting one kind of NPC. It wields the given weapon and shield, sets the attack ' +
        'style for `skill`, attacks the nearest reachable matching NPC not fighting someone else, waits for the ' +
        'kill, and repeats; an NPC already attacking the bot is fought first. ' +
        `Targets and loot within ${WILDERNESS_MARGIN} tiles of the Wilderness are never taken. Fails ` +
        'out of ammo or runes. Ends done after `kills` kills or `maxTicks` or, with ' +
        '`stopOnTaskComplete`, on Slayer completion; `finisher` uses a Rock hammer (gargoyle) or ' +
        'Bag of salt (rockslug) at low HP; `wear` puts on Slayer gear. ' +
        'Refuses a Wilderness area unless `wilderness`. ' +
        'With a full pack, `lootMakeRoom` ignores wanted loot, fails (`pack-full`) or makes room. ' +
        `Loot is only what first appears beside a fight or a kill of the last ${KILL_LOOT_WINDOW_TICKS} ticks. ` +
        'Failing loot is left a while, or the run fails `loot-failing` if nothing has been picked up since.',
    rules: [
        `\`wilderness\` needs \`targetRange\` "area" with an \`area\` that reaches no surface Wilderness and nothing deeper than Wilderness level ${WILDERNESS_MAX_WORK_LEVEL} (z ${WILDERNESS_MAX_WORK_Z}), and food held at the start; the Wilderness guard stands down, so PvP and aggressive NPCs there are the plan's risk (carry only food and worn gear). A fight with no XP for ${STALL_TICKS} ticks steps back to the area centre, and attackers casting from range are fought first.`,
        `With no target reachable, a melee run opens the shut door to one (same floor, at most ${APPROACH_MAX_ROUTE_TILES} tiles); a bow and Magic stay put.`,
        'Ranged needs `weapon` (a bow) and `ammo`; Magic needs `spell`, the Magic level for it and its runes.',
        '`overFence` needs `skill` Ranged: a target with no route is shot (the server walks in as far as the shot needs) and one with no line of fire is passed over for a while.',
        "A Magic run turns auto-retaliate off (a melee swing would take the next cast's turn) and on again as it ends; every other run turns it on if it finds it off.",
        `A cast of Wind Strike takes ${Object.entries(COMBAT_SPELLS['Wind Strike'].runes)
            .map(([rune, n]) => `${n} ${rune}`)
            .join(' and ')}.`,
        '`weapon`, `shield`, `ammo` and `wear` items must be worn or in the inventory, and the bot must meet their wield requirement.',
        "NPCs more than `maxLevelGap` levels above the bot's combat level are refused. The engine waits out low HP " +
            `when there is no food, so without food (unless \`foodless\`, behind \`flick\`) the task refuses NPCs above combat level ${NO_FOOD_MAX_NPC_LEVEL}.`,
        '`level` cannot be combined with `minLevel` / `maxLevel`, and `minLevel` must not be above `maxLevel`.',
        'Each of `prayers` needs its Prayer level, and the bot needs prayer points left to start. `flick` must be named there; every prayer there is flicked with it, so a prayer on that is not in `prayers` makes the flick drain. Only Protect from Melee, Missiles and Magic and the melee boosts exist in this revision: no Sharp Eye, Hawk Eye or Mystic Will.',
        '`finisher` needs `target` to be a gargoyle or rockslug and the item carried at the start; no other Slayer monster is finished by item in this game revision.',
        "Preflight audits the setup against the live account and the server's data (armour that costs the style's accuracy, a better weapon or ammo held, a missing protection or offensive melee prayer, food a flick makes spare, Attack or Defence trained at 99); the findings are `setupWarnings` in the RESULT's diagnostics and never refuse the run.",
        'A melee run that names no `weapon` and starts with a staff in hand wields the better melee weapon carried.',
        "A Slayer assignment is read from the master's dialog (`talk`), not by this task: a plan sets `target`, `kills` or `stopOnTaskComplete` per monster.",
    ],
    outcomes: {
        dialog: 'With `stopOnDialog`, a dialog opens after a fight and is left open for the next phase (done).',
        kills: 'With `kills`, that many targets were killed this run (done).',
        'no-attackers': 'With `onlyAttackers`, the current fight is over and no `target` faces the bot (done).',
        'time-up': '`maxTicks` passed (done).',
        'task-complete': 'With `stopOnTaskComplete`, the Slayer task completion message arrived (done).',
        'no-finisher':
            'With `finisher`, the target is at finishing HP and the finisher item is no longer carried (failed).',
        [NOTHING_REACHED]:
            'No free reachable target stood in the area for the whole run, and nothing was attacked or killed (failed).',
        'out-of-prayer':
            'The unprotected hits are not survivable and either the prayer points are spent with no prayer potion held, or a protection prayer click does not take twice (failed).',
        'fight-too-long': 'One fight ran past `fightTicks`, or its casts past their limit, without a kill (failed).',
        'losing-fight':
            'With `fightBack`, an attacker outside the area holds the bot in single combat and the trips out for it gain no XP (failed); a plan may flee on it.',
        'out-of-ammo': 'The `ammo` is used up, with none left to pick up (failed).',
        'out-of-runes': 'The runes for `spell` are used up (failed).',
        'loot-failing': `${LOOT_FAIL_LIMIT} pickups in a row failed and none has succeeded since the run began or the last give-up (failed).`,
        'pack-full':
            'Wanted loot lies in reach, the pack has no room for it and `lootMakeRoom` cannot make any (failed).',
        'too-strong':
            'The only matching NPCs in reach are above the level limit; raise `maxLevelGap` or train first (failed).',
    },
    spots: [
        'Lumbridge chickens: `area` {x:3231,z:3295,radius:8}; fenced coop with a gate; verified.',
        'Edgeville dungeon chaos druids (herbs): `area` {x:3113,z:9936,radius:23}, `wilderness: true`, Wilderness level 1-5.',
        'Lumbridge cows: `area` {x:3253,z:3290,radius:12}; south gate at 3253,3266; unverified.',
    ],
    params: Params,
    diagnostics(ctx) {
        // The run can end on the tick the last kill lands, before any step settles it; settleKill is idempotent.
        settleKill(ctx, ctx.state(), true);
        const { kills, lootPicked, fullPackTicks } = ctx.memory;
        const area = areaWatchReport(ctx.memory.areaWatch, ctx.params.area);
        const warnings = [...area.warnings];
        if (ctx.params.prayers.length > 0 && ctx.state().prayers.prayerPoints <= 0)
            warnings.push(
                'noPrayer: the prayer points are spent and the run fights without its prayers; restock or recharge',
            );
        if (ctx.params.flick !== undefined && ctx.params.prayers.length >= 3)
            warnings.push(
                `flick: ${ctx.params.prayers.length} prayers are flicked together; a flick is 2 clicks per prayer and the server takes 5 a tick, so the third and the re-attack land a tick late: only behind a swing the bot sees is that before the next one`,
            );
        const { skippedLoot } = ctx.memory;
        if (ctx.params.onFull === 'continue' && skippedLoot.size > 0) {
            const names = [...new Set(skippedLoot.values())].join(', ');
            warnings.push(
                `fullPackLoot: ${names} in reach while the pack was full, possibly left on the ground (${skippedLoot.size} distinct ${skippedLoot.size === 1 ? 'drop' : 'drops'}, ` +
                    `fullPackTicks ${fullPackTicks}); set onFull: "stop" to end the run for a bank phase, or free slots first`,
            );
        }
        const { setupWarnings, lootGivenUp } = ctx.memory;
        const givenUp = [...lootGivenUp.values()];
        if (givenUp.length > 0)
            warnings.push(
                `lootGivenUp: pickups kept failing, so it was left on the ground for ${LOOT_GIVE_UP_COOLDOWN_TICKS} ticks: ` +
                    givenUp.map(g => `${g.name} x${g.times}`).join(', '),
            );
        return {
            diagnostics: {
                ...area.diagnostics,
                kills,
                lootPicked,
                fullPackTicks,
                ...(givenUp.length > 0 && { lootGivenUp: Object.fromEntries(givenUp.map(g => [g.name, g.times])) }),
                ...(setupWarnings.length > 0 && { setupWarnings }),
            },
            warnings,
        };
    },
    // No re-attack on a Magic run (it would replace the manual cast) nor with an eat due, the task's or the low-HP
    // guard's (any food, its own line): the attack would hold the eat back a tick.
    guardsFor: p => {
        const special = p.special ? [specialGuard(p)] : [];
        if (!p.flick) return special;
        const reattack = (s: BotWorldState) =>
            p.skill !== 'Magic' && !wantsToEat(s, p) && !(lowForAttackers(s) && findFood(s));
        return [prayerFlickGuard(p.prayers, p, p.flick, { reattack }), ...special];
    },
    memory: (): CombatMemory => ({
        setupWarnings: [],
        weapon: undefined,
        areaWatch: newAreaWatch(),
        loneTriedAt: null,
        ground: newGroundWatch(),
        fightStartedAtTick: null,
        noAmmoSinceTick: null,
        xpMark: null,
        lootSkipped: new Map(),
        lootSkipLogged: new Map(),
        castTarget: null,
        lastCast: null,
        fought: false,
        outside: null,
        refusals: noRefusals(),
        levelUpClickedAtTick: null,
        prayersTurnedOn: [],
        prayerPending: false,
        fightTarget: null,
        finishedUse: null,
        swing: { tick: -Infinity, xp: null, killTick: null, slayerXp: 0, companyTick: -Infinity },
        kills: 0,
        lootPicked: 0,
        lootFailing: new Set(),
        lootGivenUp: new Map(),
        lootPickedAtGiveUp: 0,
        fullPackTicks: 0,
        fullPackNotedAt: null,
        skippedLoot: new Map(),
    }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    startInCombat: startsInCombat,
    handsOver: ctx =>
        ctx.params.handOver &&
        (ctx.params.onlyAttackers || ctx.params.maxTicks !== undefined || taskCompleted(ctx.state(), ctx.startTick)),
    allowWilderness: p => p.wilderness,
    retaliatesOff: p => p.skill === 'Magic',
    // The dialog is kept open past the end of the run, so neither the low-hp eat nor the engine's fight settle and
    // eat before leaving may close it (the engine only holds above its HP floor).
    holdsDialog: (p, s) => p.stopOnDialog && keptDialog(s, isUnlockPage(s)),
    // With `stopOnDialog` the run ends when a dialog opens and leaves it for the next phase: the shared dialog
    // guard would click through it or answer a choice with its decline pattern ("No. He deserves to die.").
    allowGuards: p => (p.stopOnDialog ? ['dialog'] : []),

    // A Magic run that ends in a fight would wait it out without ever hitting back.
    beforeSettle: restoreRetaliate,

    /**
     * The prayers this run turned on, off again, whatever ended the run (done, a stop, a failure); the points
     * drain while one is on. Not with `stopOnDialog`'s quest dialog open: every prayer click starts with
     * `if_close`, which would close the dialog left for the next phase (the prayers are named in its reason).
     * Without `stopOnDialog` no dialog is the run's to keep, so the click may close whatever is open.
     * `keepPrayersOn` leaves them on whatever ended the run (the plan's explicit choice), `'next-fight'` only when the
     * plan's next phase takes the fight: a run then finds them on, and they are its own to switch off all the same.
     */
    *onEnd(ctx, { fightTaken }) {
        // On between two Magic runs in one fight, the next hit starts a melee swing in place of a cast. Any other phase that
        // takes the fight turns it on itself (lib/interrupts.ts retaliateGuard, the `retaliate` step).
        if (!fightTaken) yield* restoreRetaliate(ctx);
        // A flick's off and on may straddle a game tick: reading in between would see the prayer off and leave it on and
        // draining, so with a flick the settle is always waited out. A flick's late on (a set of three or more) can
        // also land after our off, so with a flick the state is read once more a tick after the offs and any prayer
        // of the set found on again is turned off again. So too for a click on that the run's end cut off: it lands after it.
        const flick = ctx.params.flick !== undefined || ctx.memory.prayerPending;
        const passes = flick ? FLICK_END_PASSES : 1;
        const own = ctx.params.keepPrayersOn === 'next-fight' ? ctx.params.prayers : ctx.memory.prayersTurnedOn;
        let s = flick ? yield* ticks(FLICK_SETTLE_TICKS) : ctx.state();
        for (let pass = 0; pass < passes; pass++) {
            const on = own.filter(n => prayerActive(s, prayerIndex(n) ?? -1));
            if (on.length === 0) return;
            if (ctx.params.keepPrayersOn === true || (ctx.params.keepPrayersOn === 'next-fight' && fightTaken)) {
                yield* log(`keepPrayersOn: ${on.join(', ')} stays on, ${s.prayers.prayerPoints} points`);
                return;
            }
            const clicked = ctx.memory.levelUpClickedAtTick;
            const unlock = clicked !== null && s.tick - clicked <= UNLOCK_PAGE_TICKS && isUnlockPage(s);
            if (ctx.params.stopOnDialog && keptDialog(s, unlock)) {
                yield* log(`dialog open, leaving prayers on: ${on.join(', ')}`);
                return;
            }
            for (const name of on) {
                const r = yield* setPrayer(ctx, name, false);
                if (!r.ok) yield* log(`could not turn ${name} off: ${r.message}`);
            }
            if (flick) s = yield* ticks(1);
        }
        if (flick) {
            const left = own.filter(n => prayerActive(s, prayerIndex(n) ?? -1));
            if (left.length > 0) yield* log(`prayers still on after the run: ${left.join(', ')}`);
        }
    },

    preflight(ctx) {
        const s = ctx.state();
        const p = ctx.params;
        const { weapon } = p;
        if (isIntent(weapon)) {
            ctx.memory.weapon = toWield(weapon, { ...ableOf(s), held: name => heldCount(s, exactName(name)) });
            if (!ctx.memory.weapon) return `no ${describe(weapon)} held that the bot can wield`;
        }
        const named = weaponOf(ctx);
        for (const item of [named, p.shield, p.ammo, ...p.wear]) {
            if (!item || held(s, item)) continue;
            const unstrung = s.inventory.some(i => exactName(item).test(i.name) && isUnwearableTwin(i));
            return unstrung
                ? `${item} in the inventory is unstrung (no Wield option) and none is worn`
                : `${item} is neither worn nor in the inventory`;
        }
        if (!p.finisher && finisherFor(p.target))
            return `${p.target} is finished by item (${finisherFor(p.target)?.item}): set \`finisher: true\``;
        if (p.finisher) {
            const fin = finisherFor(p.target);
            if (!fin) return `\`finisher\` has no item for ${p.target} (known: ${Object.keys(FINISHERS).join(', ')})`;
            if (!carried(s, fin.item)) return `${fin.item} (the finisher for ${p.target}) is not in the inventory`;
        }
        if (!s.player) return 'no player state';
        if (p.overFence && p.skill !== 'Ranged') return '`overFence` needs Ranged: only a bow reaches over a fence';
        if (p.skill === 'Ranged' && (!p.weapon || !p.ammo)) return 'Ranged needs `weapon` (a bow) and `ammo`';
        if (p.skill !== 'Magic' && !p.allowMaxed) {
            const xp = findSkill(s, p.skill)?.experience ?? 0;
            if (xp >= MAX_XP && skillNow(s, p) === p.skill)
                return `${p.skill} is level 99; pick an unmaxed skill (allowMaxed: true to override)`;
        }
        if (p.skill === 'Magic') {
            const refusal = refuseSpell(s, p);
            if (refusal) return refusal;
        }
        for (const name of p.prayers) {
            const i = prayerIndex(name) ?? 0;
            if (s.prayers.prayerLevel < (PRAYER_LEVELS[i] ?? 1))
                return `${name} needs Prayer ${PRAYER_LEVELS[i]}, the bot has ${s.prayers.prayerLevel}`;
        }
        if (p.prayers.length > 0 && s.prayers.prayerPoints <= 0) return 'no prayer points left for prayers';
        const seen = s.nearbyNpcs.filter(n => matches(n, p) && levelWanted(n, p));
        const lowest = Math.min(...seen.map(n => n.combatLevel));
        const limit = levelLimit(s, p);
        if (seen.length > 0 && lowest > limit)
            return `${targetLabel(p)} is level ${lowest}, above the limit ${limit} (combat ${s.player.combatLevel} + ${p.maxLevelGap}${sustained(s, p) ? '' : `, capped at ${NO_FOOD_MAX_NPC_LEVEL} without food`})`;
        const refusedArea = p.wilderness ? wildernessRefusal(s, p) : refuseArea(p.area);
        if (refusedArea) return refusedArea;
        // Warn only: a failed audit must not refuse a run.
        try {
            const bank = ctx.bank;
            const account = accountOf(s, bank ? n => bank.call(ctx, n) : null, id => questProgress(s, id) === 'done');
            ctx.memory.weapon ??= weaponOverStaff({ ...p, weapon: named }, account);
            ctx.memory.setupWarnings = auditSetup({ ...p, weapon: weaponOf(ctx) }, account);
        } catch (e) {
            rethrowIfCancelled(e);
            ctx.memory.setupWarnings = [];
            ctx.log(`setup audit failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        return null;
    },

    steps: [
        {
            name: 'dialog-open',
            when: ctx => ctx.params.stopOnDialog && ctx.state().dialog.isOpen,
            *run(ctx) {
                const s = ctx.state();
                // A level-up lands mid-fight like any other fight's; it is not what the plan waits for. Nor is
                // the unlock page that follows its click.
                const clicked = ctx.memory.levelUpClickedAtTick;
                const unlock = clicked !== null && s.tick - clicked <= UNLOCK_PAGE_TICKS && isUnlockPage(s);
                if (keptDialog(s, unlock)) {
                    if (!ctx.memory.fought) return { fail: `dialog open before any fight: ${dialogText(s)}` };
                    const left = ctx.memory.prayersTurnedOn.filter(n => prayerActive(s, prayerIndex(n) ?? -1));
                    return {
                        done: `dialog opened: ${dialogText(s)}${left.length ? `; prayers still on: ${left.join(', ')}` : ''}`,
                        code: 'dialog',
                    };
                }
                // One page at a time, not `dismiss`: the last hit's level-up can sit in front of the quest
                // dialog, and clicking on past its pages would answer or skip the very dialog left open.
                const page = dialogPage(s);
                const sent = yield* send({
                    type: 'clickDialogOption',
                    optionIndex: s.dialog.options[0]?.index ?? 0,
                    reason: 'continue level-up dialog',
                });
                // A click the client rejects usually met a dialog that had just closed under a stale state: look again.
                const moved = sent.success
                    ? yield* wait(
                          'level-up page',
                          st => !st.dialog.isOpen || dialogPage(st) !== page,
                          LEVEL_UP_WAIT_TICKS,
                      )
                    : null;
                if (moved?.kind === 'met') {
                    ctx.memory.levelUpClickedAtTick = s.tick;
                    LEVEL_UP_FAILS.clear(ctx);
                    return;
                }
                const failed = LEVEL_UP_FAILS.missWith(
                    ctx,
                    `level-up dialog would not clear${sent.success ? '' : `: ${sent.message}`}`,
                );
                if (failed) return failed;
                yield* ticks(1);
            },
        },
        {
            // A Magic run trains by manual casts, and a hit with auto-retaliate on starts a melee swing that takes the
            // next cast's turn. Every other run needs it on, also after a Magic run that was killed before its cleanup.
            name: 'retaliate',
            // For the Wilderness it stays off (playerFightGuard).
            when: ctx => {
                const s = ctx.state();
                if (ctx.params.skill === 'Magic') return s.autoRetaliateEnabled === true;
                return s.autoRetaliateEnabled === false && !ctx.params.wilderness && !standsInWilderness(s);
            },
            *run(ctx) {
                const r = yield* setAutoRetaliate(ctx.params.skill !== 'Magic');
                if (r.ok) RETALIATE_FAILS.clear(ctx);
                else return RETALIATE_FAILS.miss(ctx, r.message);
            },
        },
        {
            name: 'equip',
            when: ctx => {
                const s = ctx.state();
                const { shield, ammo, wear } = ctx.params;
                const weapon = weaponOf(ctx);
                const pending = (n?: string) => !!n && !worn(s, n) && carried(s, n);
                // Carried ammo is wielded even with some already worn: arrows picked up land in the inventory.
                return pending(weapon) || pending(shield) || wear.some(pending) || (!!ammo && carried(s, ammo));
            },
            *run(ctx) {
                const { shield, ammo, wear } = ctx.params;
                const weapon = weaponOf(ctx);
                const swaps = ctx.counter('wearEquips');
                for (const n of [weapon, shield, ...wear, ammo]) {
                    // Fresh state per item: equipping the weapon may have moved the shield's slot.
                    const s = ctx.state();
                    if (!n || (worn(s, n) && n !== ammo)) continue;
                    const item = findEquippable(s, n);
                    if (!item) continue;
                    const r = yield* equip(ctx, item);
                    if (r.ok) {
                        // Two items of one slot take each other off: bound the loop (each equip is progress to the watchdog).
                        if (wear.includes(n) && swaps.add() > wear.length + WEAR_SWAP_SLACK)
                            return {
                                fail: `\`wear\` items keep replacing each other (${wear.join(', ')}): they share a slot`,
                            };
                        continue;
                    }
                    // An item with no equip option (an unstrung bow) never will: fail now, not after the streak.
                    if (r.reason === 'no-option') return { fail: `cannot equip ${n}: ${r.message}` };
                    const failed = EQUIP_FAILS.missWith(ctx, `cannot equip ${n}: ${r.message}`);
                    if (failed) return failed;
                }
            },
        },
        {
            name: 'set-style',
            when: ctx => {
                // A manual cast ignores the combat style.
                if (ctx.params.skill === 'Magic') return false;
                const s = ctx.state();
                const style = styleFor(s, skillNow(s, ctx.params));
                // No style for `skill` (wrong weapon, or a style list not loaded yet) also runs the step.
                return style ? s.combatStyle?.currentStyle !== style.index : !!s.combatStyle;
            },
            *run(ctx) {
                const s = ctx.state();
                const cs = s.combatStyle;
                const style = styleFor(s, skillNow(s, ctx.params));
                if (!style) {
                    if (cs?.known && cs.styles.length > 0)
                        return {
                            fail: `no combat style trains ${ctx.params.skill} with ${weaponOf(ctx) ?? 'current weapon'}`,
                        };
                    // The client has not published a real style list yet (login, or lagging the equip step).
                    const failed = STYLE_FAILS.missWith(ctx, 'combat style list never loaded');
                    if (failed) return failed;
                    yield* ticks(STYLE_LIST_WAIT_TICKS);
                    return;
                }
                // No op sets the combat style: one send, and the effect is checked on the combat tab below.
                const sent = yield* send({
                    type: 'setCombatStyle',
                    style: style.index,
                    reason: `combat style ${style.name}`,
                });
                const set = sent.success
                    ? yield* wait(
                          `combat style ${style.name}`,
                          st => st.combatStyle?.currentStyle === style.index,
                          STYLE_WAIT_TICKS,
                      )
                    : null;
                if (set?.kind === 'met') {
                    yield* log(`combat style ${style.name} (${style.type}) for ${skillNow(s, ctx.params)}`);
                } else {
                    return STYLE_FAILS.missWith(
                        ctx,
                        `could not set combat style ${style.name} for ${ctx.params.skill}`,
                    );
                }
            },
        },
        returnToArea,
        {
            name: 'prayer-on',
            // Turned on once a target is picked (before the fight step walks to it and attacks) or a fight is on; a
            // restore and the stop for want of points do not wait for one.
            when: ctx => {
                const s = ctx.state();
                const choice = prayerChoice(s, ctx.params);
                if (choice.kind !== 'turn-on') return choice.kind !== 'none';
                return fighting(s) || attackers(s).length > 0 || !!pickTarget(s, ctx.params).target;
            },
            *run(ctx) {
                const choice = prayerChoice(ctx.state(), ctx.params);
                const outOfPrayer = { fail: 'out of prayer points', code: 'out-of-prayer' };
                if (choice.kind === 'stop') return outOfPrayer;
                if (choice.kind === 'drink') {
                    const r = yield* eat(ctx, choice.item);
                    if (r.ok) return void PRAYER_FAILS.clear(ctx);
                    return PRAYER_FAILS.missWith(ctx, `could not drink ${choice.item.name}: ${r.message}`);
                }
                if (choice.kind !== 'turn-on') return;
                for (const name of choice.names) {
                    // A protection the fight is not safe without: one retry of a click that does not take.
                    const needed = () => isProtection(name) && !safeUnprotected(ctx.state(), ctx.params);
                    // Noted ahead of the click: whatever cuts this step off, `onEnd` switches off what was clicked on.
                    if (!ctx.memory.prayersTurnedOn.includes(name)) ctx.memory.prayersTurnedOn.push(name);
                    ctx.memory.prayerPending = true;
                    let r = yield* setPrayer(ctx, name, true);
                    if (!r.ok && (r.reason === 'timeout' || r.reason === 'send-failed') && needed()) {
                        yield* ticks(1);
                        r = yield* setPrayer(ctx, name, true);
                    }
                    ctx.memory.prayerPending = false;
                    if (r.ok) {
                        PRAYER_FAILS.clear(ctx);
                        yield* log(`prayer ${name} on`);
                        continue;
                    }
                    // The points ran out under the click: the next look chooses again.
                    if (r.reason === 'no-points') return;
                    if (r.reason === 'level') return { fail: r.message };
                    // The retry missed too: the bot stays unprotected.
                    if (needed()) return { ...outOfPrayer, fail: `could not turn ${name} on: ${r.message}` };
                    const failed = PRAYER_FAILS.missWith(ctx, `could not turn ${name} on: ${r.message}`);
                    if (failed) return failed;
                }
            },
        },
        eatStep<CombatParams, CombatMemory>({
            wants: wantsToEat,
            food: foodInInventory,
            streak: EAT_FAILS,
            failText: (food, r) => `could not eat ${food.name}: ${r.message}`,
        }),
        {
            name: 'finish',
            // The fight's wait wakes on this too, so the use lands while the target is still at finishing HP.
            when: ctx => !!finishDue(ctx, ctx.state()),
            *run(ctx) {
                const due = finishDue(ctx, ctx.state());
                if (!due) return;
                // The item may kill before any wait saw the fight: the kill still counts.
                noteEngaged(ctx, ctx.state());
                const item = ctx.state().inventory.find(i => exactName(due.item).test(i.name));
                if (!item)
                    return {
                        fail: `out of ${due.item} with a ${due.npc.name} at ${due.npc.hp} HP`,
                        code: 'no-finisher',
                    };
                const r = yield* useItemOnNpc(ctx, item, due.npc, FINISHER_MESSAGE);
                if (r.ok) {
                    FINISH_FAILS.clear(ctx);
                    ctx.memory.finishedUse = { index: due.npc.index, tick: ctx.state().tick };
                    yield* log(`${item.name} used on ${due.npc.name} at ${due.npc.hp} HP`);
                    return;
                }
                const failed = FINISH_FAILS.miss(ctx, r.message);
                if (failed) return failed;
                yield* ticks(ATTACK_RETRY_TICKS);
            },
        },
        {
            name: 'bury-bones',
            when: ctx => ctx.params.buryBones && buryNow(ctx, ctx.state()),
            *run(ctx) {
                const s = ctx.state();
                const bones = s.inventory.find(i => isBones(ctx.params, i));
                const opt = bones?.optionsWithIndex.find(o => BURY_OPTION.test(o.text));
                if (!bones || !opt) return { fail: 'bones have no Bury option' };
                const before = countBones(ctx.params, s);
                const foe = gapFoe(ctx);
                // The bury delays the player, and a flick sent meanwhile is lost: flick first (lib/prayer-flick.ts).
                yield* flickAhead(ctx.params, s);
                // No op buries: one send, and the effect (one bone fewer) is checked below.
                const sent = yield* send({
                    type: 'useInventoryItem',
                    slot: bones.slot,
                    optionIndex: opt.opIndex,
                    reason: `${opt.text} ${bones.name}`,
                });
                const buried = sent.success
                    ? yield* wait('bury bones', st => countBones(ctx.params, st) < before, BURY_WAIT_TICKS)
                    : null;
                if (buried?.kind !== 'met') return BURY_FAILS.missWith(ctx, 'bones did not bury');
                BURY_FAILS.clear(ctx);
                return yield* backToFight(ctx, foe);
            },
        },
        {
            name: 'pack-full',
            // Loot in reach but no slot to take it: end for the plan's bank phase, once the fight is over.
            when: ctx => ctx.params.onFull === 'stop' && nothingFighting(ctx) && packBlocksLoot(ctx),
            run(ctx) {
                const left = unlootable(ctx, true).length;
                settleKill(ctx);
                notePackFull(ctx);
                return { done: `pack full: ${left} wanted ground item(s) left, ${ctx.memory.kills} kills` };
            },
        },
        {
            name: 'make-room',
            // A wanted item in reach and no slot for it: give one item up (eat or drop junk) so `loot` can take it.
            // `lootInGap`: also between two swings, as an NPC that turns on the bot at once would keep it from ever being made.
            when: ctx => needsRoom(ctx, ['eat', 'drop-junk']) || !!gapRoom(ctx, ctx.state()),
            *run(ctx) {
                const item = worthRoom(ctx)[0]!;
                const state = ctx.state();
                const p = ctx.params;
                const mode = p.lootMakeRoom;
                const gift = roomGift(state, p);
                if (!gift) {
                    const none =
                        mode === 'eat'
                            ? `no spare food (reserve ${roomFoodReserve(p)}, ${listedFood(state, p)} held; food ${JSON.stringify(p.food)})`
                            : `no junk to drop (lootJunk ${JSON.stringify(p.lootJunk)})`;
                    return packFullFail(ctx, item.name, `${none}; pack ${packSummary(state)}`);
                }
                const { item: give, how } = gift;
                const foe = gapFoe(ctx);
                yield* log(packFullLine(item, `${mode === 'eat' ? how : mode} ${give.name} to make room`));
                // A drop frees the whole slot: a stack of junk goes as a stack.
                const r =
                    how === 'eat'
                        ? yield* eat(ctx, give, EAT_ATTEMPT_TICKS)
                        : yield* drop(ctx, exactName(give.name), 1);
                if (r.ok) {
                    MAKE_ROOM_FAILS.clear(ctx);
                    return yield* backToFight(ctx, foe);
                }
                const why = `${how} ${give.name} failed: ${r.message}`;
                // An eat with no effect is sent again: the server drops one while the player is held.
                const final = how !== 'eat' || MAKE_ROOM_FAILS.missWith(ctx, why);
                if (final) return packFullFail(ctx, item.name, why);
            },
        },
        {
            name: 'no-room',
            // The `fail` mode: a wanted item in reach and no slot for it ends the run instead of fighting on unnoticed.
            when: ctx => needsRoom(ctx, ['fail']),
            *run(ctx) {
                const item = worthRoom(ctx)[0]!;
                yield* log(packFullLine(item, 'no room'));
                return packFullFail(ctx, item.name, `no room; pack ${packSummary(ctx.state())}`);
            },
        },
        {
            name: 'gap-loot',
            // `lootInGap`: the last kill's drop, from the next fight, with the bot's own swing just made.
            when: ctx => !!gapLoot(ctx, ctx.state()),
            *run(ctx) {
                observeGround(ctx, ctx.state());
                const item = gapLoot(ctx, ctx.state());
                if (!item) return;
                const foe = gapFoe(ctx);
                const failed = yield* takeLoot(ctx, item);
                if (failed) return failed;
                return yield* backToFight(ctx, foe);
            },
        },
        {
            name: 'kill-drop',
            // `takeDrop`: this kill's drop before anything else, attacked or not: left to `loot`, an NPC that
            // auto-retaliate has turned to would keep it on the ground.
            // With nothing fighting and the drop already in view, `loot` takes it.
            when: ctx => dropDue(ctx) && !(nothingFighting(ctx) && wantedGroundItems(ctx).length > 0),
            *run(ctx) {
                const kill = ctx.memory.ground.lastKill!;
                // Before choosing, as `loot` does: a pile another entry joined since the last look is no longer ours.
                observeGround(ctx, ctx.state());
                if (killDropItems(ctx).length === 0) {
                    // The drop spawns as the NPC leaves the list, a few ticks after it shows 0 HP.
                    const w = yield* wait(
                        'drop after the kill',
                        s => {
                            noteSwing(ctx, observed(ctx, s));
                            return killDropItems(ctx, s).length > 0 || !stillListed(s, kill) || goesOn(ctx, s);
                        },
                        Math.max(1, DROP_LAG_TICKS - (ctx.state().tick - kill.tick)),
                    );
                    observeGround(ctx, w.state);
                }
                const item = killDropItems(ctx)[0];
                return item ? yield* takeLoot(ctx, item) : undefined;
            },
        },
        {
            name: 'loot',
            // Never walk off to loot while fighting, or while another NPC is attacking the bot.
            when: ctx => nothingFighting(ctx) && wantedGroundItems(ctx).length > 0,
            *run(ctx) {
                // Expired skips are dropped here, not in `when`/wantedGroundItems, which stay pure.
                const tick = ctx.state().tick;
                for (const [key, until] of ctx.memory.lootSkipped)
                    if (until <= tick) ctx.memory.lootSkipped.delete(key);
                observeGround(ctx, ctx.state());
                const item = wantedGroundItems(ctx)[0];
                if (!item) return;
                return yield* takeLoot(ctx, item);
            },
        },
        {
            name: 'time-up',
            when: ctx => {
                const { maxTicks } = ctx.params;
                return maxTicks !== undefined && ctx.state().tick - ctx.startTick >= maxTicks;
            },
            run(ctx) {
                settleKill(ctx);
                return { done: `${ctx.params.maxTicks} ticks up; ${ctx.memory.kills} kills`, code: 'time-up' };
            },
        },
        {
            name: 'kills-reached',
            // After `loot`, so the last kill's drops are taken first; not while a fight is on, unless the caller leaves it.
            when: ctx => {
                const { kills, handOver } = ctx.params;
                return (
                    kills !== undefined && (handOver || !fighting(ctx.state())) && killsSoFar(ctx, ctx.state()) >= kills
                );
            },
            run(ctx) {
                settleKill(ctx);
                return { done: `${ctx.memory.kills} kills of ${ctx.params.target}`, code: 'kills' };
            },
        },
        {
            name: 'no-attackers',
            // `onlyAttackers`: the fight is over and no target of the task faces the bot any more.
            when: ctx =>
                ctx.params.onlyAttackers && !fighting(ctx.state()) && !pickTarget(ctx.state(), ctx.params).target,
            *run(ctx) {
                // They arrive one after another: another may turn on the bot a moment after the last fell.
                const w = yield* wait(
                    'another attacker',
                    s => pickTarget(s, ctx.params).target !== undefined,
                    NO_ATTACKER_GRACE_TICKS,
                );
                if (w.kind === 'met') return;
                settleKill(ctx);
                return {
                    done: `no ${ctx.params.target} attacks the bot; ${ctx.memory.kills} kills`,
                    code: 'no-attackers',
                };
            },
        },
        {
            name: 'task-complete',
            when: ctx =>
                taskOver(ctx, ctx.state()) ||
                (ctx.params.stopOnTaskComplete && !fighting(ctx.state()) && taskCompleted(ctx.state(), ctx.startTick)),
            run(ctx) {
                settleKill(ctx);
                return {
                    done: `Slayer task complete (${ctx.params.target})`,
                    code: 'task-complete',
                };
            },
        },
        {
            name: 'out-of-ammo',
            // Fallen arrows that `loot` would collect are worth a kill and a pickup first: mid-fight the step
            // waits for the kill (the fight timeout bounds it) when the arrow is on the loot list.
            when: ctx => {
                const { skill, ammo, loot } = ctx.params;
                if (skill !== 'Ranged' || !ammo || ammoLeft(ctx.state(), ammo) > 0) return false;
                if (ctx.state().player?.combat.inCombat) return !loot.some(n => exactName(n).test(ammo));
                return wantedGroundItems(ctx).length === 0;
            },
            run: ctx => ({ fail: `out of ${ctx.params.ammo}`, code: 'out-of-ammo' }),
        },
        {
            name: 'cast',
            when: ctx => ctx.params.skill === 'Magic',
            *run(ctx) {
                const { spell: name } = ctx.params;
                // Unreachable: preflight refuses Magic without a spell. Kept to narrow the type.
                if (!name) return { fail: 'no spell to cast' };
                const state = ctx.state();
                const p = state.player;
                if (!p) {
                    yield* ticks(NO_PLAYER_WAIT_TICKS);
                    return;
                }
                observeGround(ctx, state);
                settleKill(ctx, state);
                notePackFull(ctx);
                for (const line of skippedLootLines(ctx)) yield* log(line);
                forgetGoneCastTarget(ctx, state);
                // The wait is here, not after the cast, so what the steps above do falls inside the server's delay.
                const last = ctx.memory.lastCast;
                const early = last ? last.tick + CAST_RESEND_TICKS - state.tick : 0;
                if (last && early > 0 && state.nearbyNpcs.some(n => n.index === last.index)) {
                    yield* wait(
                        'cast delay',
                        s => !observed(ctx, s).nearbyNpcs.some(n => n.index === last.index),
                        early,
                    );
                    return;
                }
                // Keep casting at the NPC the bot is already fighting; else pick a free one.
                const engaged =
                    p.combat.targetType === 'npc'
                        ? state.nearbyNpcs.find(n => n.index === p.combat.targetIndex && matches(n, ctx.params))
                        : undefined;
                const chosen = yield* chooseTarget(ctx, engaged);
                if (!('target' in chosen)) return chosen.outcome;
                const { target } = chosen;
                setFightTarget(ctx, state, target);
                observeGround(ctx, state);

                ctx.memory.fought = true;
                noteAttack(ctx.memory.refusals, ctx.state(), target);
                // A prayer click drops a cast that waits (out of range, or sent after its target died early): none
                // while it is on, one just before it.
                const attempt = cast(ctx, target, COMBAT_SPELLS[name].component, name);
                const r = yield* ctx.params.flick ? withoutFlick(ctx.params, ctx.state(), attempt) : attempt;
                yield* judgeRefusals(ctx, !r.ok && r.reason === 'cant-reach');
                if (r.ok) {
                    const casts = countCast(ctx, target);
                    if (casts >= CASTS_PER_TARGET_LIMIT)
                        return {
                            fail: `${casts} casts did not kill ${target.name} at (${target.x},${target.z})`,
                            code: 'fight-too-long',
                        };
                    ctx.memory.lastCast = { tick: ctx.state().tick, index: target.index };
                    return;
                }
                if (r.reason === 'no-runes')
                    return { fail: `out of runes for ${name}: ${r.message}`, code: 'out-of-runes' };
                if (r.reason === 'level') return { fail: r.message };
                yield* log(`cast ${name} on ${target.name} failed: ${r.message}`);
                const failed = attackFailed(ctx, othersDoing(r.reason), r.message);
                if (failed) return failed;
                yield* ticks(retryTicks(ctx));
            },
        },
        {
            name: 'fight',
            when: () => true,
            *run(ctx) {
                const state = ctx.state();
                const p = state.player;
                if (!p) {
                    yield* ticks(NO_PLAYER_WAIT_TICKS);
                    return;
                }
                settleKill(ctx, state);
                const fruitless = lookOutside(ctx, state);
                if (fruitless) return fruitless;
                notePackFull(ctx);
                for (const line of skippedLootLines(ctx)) yield* log(line);
                if (fighting(state) && !attackLost(ctx, state)) return yield* waitForKill(ctx);
                ctx.memory.fightStartedAtTick = null;

                const chosen = yield* chooseTarget(ctx);
                if (!('target' in chosen)) return chosen.outcome;
                const { target } = chosen;

                const result = yield* walkAndAttack(ctx, target);
                // Begun is not yet a gain: the refusal may still come, once the bot is there (chooseTarget).
                if (result.ok) return;
                yield* log(`attack ${target.name} failed: ${result.message}`);
                const failed = attackFailed(ctx, othersDoing(result.reason), result.message);
                if (failed) return failed;
                yield* ticks(retryTicks(ctx));
            },
        },
    ],
});
