// Firemaking 1 -> 99 from Catherby: bank junk, steel axe (banked, else Bob's), tinderbox (banked, else Lumbridge
// general), Lumbridge trees to FM 30, Draynor willows chop+burn to FM 99. That leaves Woodcutting at about 775,000 XP:
// the route's yews (about a million) finish it to 99, which takes some 224,000 of them.
//
// With an Adamant axe (plans/yew-kit.ts makes one) it all plays at Seers instead: the axe cuts a willow 1.5 times as
// often as steel at every level (trees.dbrow), the willows, ordinary trees, a bank and a line of 27 open tiles for the
// fires are next to each other, and there is no walk to Bob's.
//
// Ashes for Serum 207 (plans/goutweed-potions.ts) come off the willow fires. A fire's Ashes lie 100 ticks from 100-200 ticks
// after the light, for anyone and with no owner (firemaking.rs2 `obj_addall`), so only the tiles the last burn lit are swept.
// Measured on 18 lines of c5time5 (2026-12-22): 16-18 of 25 lie at once 100 to 175 ticks into the next chop, all seen from
// the willows. So the chop breaks off once for them.
import { offGround } from '@conductor/plans/lib/off-ground';
import { mayTake } from '@conductor/lib/ground-owner';
import { exact, tiers, type Intent } from '@conductor/lib/intents';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import type { EndedRun } from '@conductor/lib/task';
import { bankAt, buy, upTo, walk, SCARCE } from '@conductor/plans/lib/phases';
import { BEAT_KEEP, getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs, hasAxe } from '@conductor/plans/lib/tick3-logs';
import { nearSpot } from '@conductor/plans/lib/view';
import firemaking from '@conductor/tasks/firemaking';
import bank from '@conductor/tasks/bank';
import pickup from '@conductor/tasks/pickup';
import woodcutting from '@conductor/tasks/woodcutting';

const nearLumb = (v: PlanView) => nearSpot(v, { x: 3215, z: 3230 }, 45);
const nearDraynor = (v: PlanView) => nearSpot(v, { x: 3090, z: 3240 }, 30);
/** Worth a trip to the bank or to Bob. */
const GOOD_AXE: Intent = { best: 'axe', where: { tier: { min: 6 } } };
const SEERS_AXE: Intent = { best: 'axe', where: { tier: { min: 31 } } };
/** The last Steel axe of Bob's shelf and a Tinderbox; test/lib/shop-stock.test.ts holds it to the shop's configs. */
export const AXE_COINS = 212;
/** An axe good enough for the willows and the yews is in the pack, worn or banked. */
export const axeForYews = (v: PlanView) => tiers(GOOD_AXE).some(axe => v.held(axe) + (v.bank(axe) ?? 0) > 0);
const kit = (v: PlanView) => hasAxe(v) && v.inv(/^tinderbox$/i) > 0;

const ASHES = 'Ashes';
/** Ashes banked: about what the goutweed Tarromin takes (70 to 90), less what Slayer's demons drop. */
export const FIRE_ASHES = 60;
/**
 * Own Ashes lying, and free slots, that break the chop off (the 3-tick chop holds about 11 logs by then); that send the bot
 * on after the chop has settled, or from the bank, a few tiles off, back for more; and that keep a sweep going.
 */
const SWEEP = { lying: 10, free: 7 };
const SWEEP_AGAIN = { lying: 6, free: 5 };
const SWEEP_ON = { lying: 1, free: 1 };
/** At Seers the sweep comes after a burn, the pack empty of willows (`Site.sweepsPreviousBurn`). */
const SWEEP_AFTER_BURN = { lying: 5, free: 5 };
const BURN = 'burn-willow';
interface Site {
    /** Near enough that the bank, the trees and the fires are a short walk. */
    near: (v: PlanView) => boolean;
    /** Ordinary trees for Firemaking 30 and for the beats' logs, and where those logs are burnt. */
    trees: Area;
    beatTrees: Area;
    logFires: Area;
    leftover: Area;
    willows: Area;
    willowFires: Area;
    bank: string;
    /**
     * The sweep takes the Ashes of the burn before last, between a burn and the next chop, instead of breaking the chop
     * off for the last burn's.
     */
    sweepsPreviousBurn?: boolean;
}
type Area = { x: number; z: number; radius: number };
const DRAYNOR: Site = {
    near: v => nearDraynor(v),
    trees: { x: 3195, z: 3220, radius: 12 },
    beatTrees: { x: 3085, z: 3243, radius: 6 },
    logFires: { x: 3230, z: 3240, radius: 6 },
    leftover: { x: 3088, z: 3247, radius: 6 },
    willows: { x: 3085, z: 3232, radius: 9 },
    // Radius 14 (a straight-line distance) holds 27 open tiles in a row at z=3248 (x 3072..3098): one line takes a
    // full load of 25 logs.
    willowFires: { x: 3085, z: 3247, radius: 14 },
    bank: 'bank:draynor-bank',
};
/**
 * 23 tiles of it at z=3503, 6 south of the willows, are open in a row. The centre is north of that line so that no row
 * reaches the bank floor (z 3497 and south), where no fire can be lit.
 */
const SEERS_FIRES = { x: 2728, z: 3511, radius: 14 };
const SEERS: Site = {
    near: v => nearSpot(v, { x: 2715, z: 3498 }, 35),
    // Wide enough for the trees east of the bank: at 24, half of chop-trees was waiting with one standing 25 tiles off.
    trees: { x: 2710, z: 3488, radius: 28 },
    beatTrees: { x: 2710, z: 3488, radius: 28 },
    logFires: SEERS_FIRES,
    leftover: SEERS_FIRES,
    willows: { x: 2711, z: 3509, radius: 9 },
    willowFires: SEERS_FIRES,
    bank: 'bank:seers-village-bank',
    // The axe fills the pack in about 115 ticks, before the last burn's Ashes lie: c6fresh1 (2026-12-22) had at most 3
    // of them while 7 slots were free. At the end of the next burn 6 to 15 of the burn before lie on its line.
    sweepsPreviousBurn: true,
};
const adamant = (v: PlanView) => v.held(SEERS_AXE) > 0;
const site = (v: PlanView) => (adamant(v) ? SEERS : DRAYNOR);
/** The count that marks a tile the `run`th burn lit. */
const litMark = (run: number, tile: string) => `lit-${run}-${tile}`;
const litMarks = (r: EndedRun, v: PlanView) =>
    ((r.diagnostics?.litTiles as string[] | undefined) ?? []).map(t => litMark(v.runs(BURN), t));
/** Where own Ashes to sweep lie. Two on one tile are left, as `pickup` leaves them: one is from another player's fire. */
const ownAshes = (v: PlanView) => {
    const ashes = v.state.groundItems.filter(g => g.name === ASHES && mayTake(v.state, g));
    const runs = site(v).sweepsPreviousBurn ? [v.runs(BURN), v.runs(BURN) - 1] : [v.runs(BURN)];
    return ashes.filter(
        g =>
            runs.some(run => v.count(litMark(run, `${g.x},${g.z}`)) > 0) &&
            ashes.filter(o => o.x === g.x && o.z === g.z).length === 1,
    );
};
const ashesWanted = (v: PlanView) => FIRE_ASHES - (v.bank(ASHES) ?? 0) - v.inv(ASHES);
const sweepDue = (v: PlanView) => {
    const lying = ownAshes(v).length;
    if (!lying || v.level('Herblore') >= 99 || ashesWanted(v) <= 0) return false;
    const afterBurn = site(v).sweepsPreviousBurn;
    const sweeping = v.lastDone('sweep') || v.lastFailed('sweep');
    if (afterBurn && !sweeping && v.inv('Willow logs') > 0) return false;
    const need = sweeping
        ? SWEEP_ON
        : afterBurn
          ? SWEEP_AFTER_BURN
          : v.lastDone('bank-ashes', 'chop-willow')
            ? SWEEP_AGAIN
            : SWEEP;
    return v.free >= need.free && lying >= need.lying;
};

/** One when no shop has any, off its spawn. */
const tinder = offGround(['Tinderbox'], v => (v.inv('Tinderbox') > 0 ? 0 : 1));

export default definePlan({
    name: 'fm-wc-99',
    description:
        'Firemaking 1-99 on willows, at Seers with an Adamant axe, else Draynor; Woodcutting ends near 95, the yews finish it.',
    requires: { 'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45 },
    until: v => v.level('Firemaking') >= 99,
    phases: [
        // A banked axe and tinderbox are taken. What is missing is bought with up to AXE_COINS (Steel axe 200, or 208 for the last of its shelf, Tinderbox 1)
        // from the bank: no `bankNeeds`, which would ask the coins of an account whose kit is banked.
        bankAt(
            'bank-start',
            undefined,
            {
                keep: ['Coins', ...TELEPORT_KIT, ...BEAT_KEEP, GOOD_AXE],
                take: [GOOD_AXE, upTo('Tinderbox', 1), upTo('Coins', AXE_COINS), upTo('Knife', 1)],
            },
            // a banked Adamant axe is worth the visit to an account that holds another kit
            v => v.runs('bank-start') === 0 && (!kit(v) || (!adamant(v) && (v.bank(SEERS_AXE) ?? 0) > 0)),
            { optionalItems: ['Tinderbox', 'Coins', 'Knife'] },
        ),
        buy(
            'buy-axe',
            'Bob',
            { x: 3232, z: 3203 },
            [
                {
                    item: exact('Steel axe', 'what the coins buy until yew-kit makes the Adamant one'),
                    count: 1,
                    maxUnitPrice: 250,
                },
            ],
            v => !hasAxe(v) && v.runs('bank-start') > 0,
            undefined,
            SCARCE,
        ),
        ...tinder.phases,
        buy(
            'buy-tinderbox',
            'Shop keeper',
            { x: 3212, z: 3247 },
            [{ item: 'Tinderbox', count: 1, maxUnitPrice: 10 }],
            v => v.inv(/^tinderbox$/i) === 0 && hasAxe(v),
            tinder.opts,
        ),
        // Above the burns: a pack the sweep filled goes to the bank, not back to the line.
        phase(
            pickup,
            v => {
                const lying = ownAshes(v);
                // Half of what lies at a time: some go while the others are picked up, and a count never reached fails
                // the run, five of which in a row end the plan.
                const some = Math.floor(Math.min(lying.length, v.free, ashesWanted(v)) / 2);
                return {
                    area: site(v).willowFires,
                    items: [
                        {
                            item: ASHES,
                            tiles: lying.map(({ x, z }) => ({ x, z })),
                            count: v.inv(ASHES) + Math.max(1, some),
                        },
                    ],
                    // one gone meanwhile (its 100 ticks up, or taken) is not waited for
                    maxWaitTicks: 1,
                };
            },
            { name: 'sweep', when: sweepDue, onFail: 'retry', maxFails: 5 },
        ),
        phase(bank, v => ({ area: place(site(v).bank).area(3), deposit: [{ item: ASHES }] }), {
            name: 'bank-ashes',
            when: v => site(v).near(v) && v.inv(ASHES) > 0,
        }),
        phase(firemaking, v => ({ logs: 'Logs', area: site(v).logFires }), {
            name: 'burn-logs',
            when: v => v.full && v.inv('Logs') > 0 && v.level('Firemaking') < 30 && v.inv(/^tinderbox$/i) > 0,
            until: v => v.level('Firemaking') >= 30,
        }),
        phase(firemaking, v => ({ logs: 'Willow logs', area: site(v).willowFires }), {
            name: BURN,
            counts: litMarks,
            when: v => v.inv('Willow logs') > 0 && v.full && v.inv(/^tinderbox$/i) > 0 && v.level('Firemaking') < 99,
            until: v => v.level('Firemaking') >= 99,
        }),
        phase(firemaking, v => ({ logs: 'Logs', area: site(v).leftover }), {
            name: 'burn-leftover',
            when: v =>
                v.runs('beat-logs') === 0 &&
                v.inv('Logs') > 0 &&
                v.inv(/^tinderbox$/i) > 0 &&
                v.level('Firemaking') >= 30 &&
                site(v).near(v),
            until: v => v.inv('Logs') === 0,
        }),
        // For the willows' `tick3`: the knife (the banked one, else at Draynor the Lumbridge spawn), and logs for it once
        // the leftovers are burnt.
        getKnife({ x: 3224, z: 3202 }, v => kit(v) && nearLumb(v) && v.level('Firemaking') < 99),
        walk(
            'to-seers',
            { x: 2715, z: 3500 },
            v => kit(v) && adamant(v) && v.level('Firemaking') < 99 && !SEERS.near(v),
        ),
        walk(
            'to-lumbridge',
            { x: 3200, z: 3222 },
            v => kit(v) && !adamant(v) && v.level('Firemaking') < 30 && !nearLumb(v),
        ),
        phase(woodcutting, v => ({ tree: 'tree' as const, onFull: 'stop' as const, area: site(v).trees }), {
            name: 'chop-trees',
            when: v => kit(v) && v.level('Firemaking') < 30 && (adamant(v) ? SEERS.near(v) : nearLumb(v)),
        }),
        walk(
            'to-draynor',
            { x: 3088, z: 3236 },
            v => kit(v) && !adamant(v) && v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && !nearDraynor(v),
        ),
        beatLogs(
            v => site(v).beatTrees,
            v => v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && site(v).near(v),
        ),
        phase(
            woodcutting,
            v => ({ tree: 'willow' as const, onFull: 'stop' as const, tick3: true, area: site(v).willows }),
            {
                name: 'chop-willow',
                when: v => kit(v) && v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && site(v).near(v),
                until: sweepDue,
            },
        ),
    ],
});
