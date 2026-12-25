import type { BotWorldState } from '../../sdk/types';
import { APPROACH_MAX_ROUTE_TILES } from '../actions/approach';
import { newAreaWatch, WILDERNESS_MARGIN } from '../lib/area-watch';
import { eatStep, foodInInventory, wantsToEat } from '../lib/eat-step';
import { findFood, isUnlockPage, lowForAttackers } from '../lib/interrupts';
import { prayerFlickGuard } from '../lib/prayer-flick';
import { specialGuard } from '../lib/special';
import { COMBAT_SPELLS } from '../lib/spells';
import { defineTask } from '../lib/task';
import { WILDERNESS_MAX_WORK_LEVEL, WILDERNESS_MAX_WORK_Z } from '../lib/wilderness';
import { castSpell, fight, finishByItem } from './combat/attack-steps';
import { dialogOpen, keptDialog } from './combat/dialog';
import { killsReached, noAttackers, outOfAmmo, taskComplete, timeUp } from './combat/end-steps';
import { returnToArea } from './combat/fight';
import { restoreRetaliate, setRetaliate, setStyle, wearGear } from './combat/gear';
import {
    buryBones,
    killDrop,
    lootAfterFight,
    lootBetweenSwings,
    makeRoom,
    noRoom,
    packFull,
} from './combat/loot-steps';
import {
    type CombatMemory,
    type CombatParams,
    EAT_FAILS,
    KILL_LOOT_WINDOW_TICKS,
    LOOT_FAIL_LIMIT,
    newGroundWatch,
    NO_FOOD_MAX_NPC_LEVEL,
    NOTHING_REACHED,
    Params,
    SILENT,
    STALL_TICKS,
    STEP_TIMEOUT_MS,
} from './combat/params';
import { endPrayers, prayersOn } from './combat/prayers';
import { preflight } from './combat/preflight';
import { noRefusals } from './combat/refusals';
import { fightReport } from './combat/report';
import { noteAlive, startsInCombat, taskCompleted } from './combat/targets';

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
    diagnostics: fightReport,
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
        prayerPending: null,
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
    sees: noteAlive,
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
    *onEnd(ctx, end) {
        // On between two Magic runs in one fight, the next hit starts a melee swing in place of a cast. Any other phase that
        // takes the fight turns it on itself (lib/interrupts.ts retaliateGuard, the `retaliate` step).
        if (!end.fightTaken) yield* restoreRetaliate(ctx);
        yield* endPrayers(ctx, end);
    },

    holdsPrayers: p => p.prayers,
    keepGoingWithoutFood: p => p.lastStand,
    failsToPlan: p => p.lastStand,

    preflight,

    // The order is the task: on every look the first step that applies runs.
    steps: [
        dialogOpen,
        setRetaliate,
        wearGear,
        setStyle,
        returnToArea,
        prayersOn,
        eatStep<CombatParams, CombatMemory>({
            wants: wantsToEat,
            food: foodInInventory,
            streak: EAT_FAILS,
            failText: (food, r) => `could not eat ${food.name}: ${r.message}`,
        }),
        finishByItem,
        buryBones,
        packFull,
        makeRoom,
        noRoom,
        lootBetweenSwings,
        killDrop,
        lootAfterFight,
        timeUp,
        killsReached,
        noAttackers,
        taskComplete,
        outOfAmmo,
        castSpell,
        fight,
    ],
});
