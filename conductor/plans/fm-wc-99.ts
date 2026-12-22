// Firemaking 1 -> 99 from Catherby: bank junk, steel axe (banked, else Bob's), tinderbox (banked, else Lumbridge
// general), Lumbridge trees to FM 30, Draynor willows chop+burn to FM 99. That leaves Woodcutting at about 775,000 XP:
// the route's yews (about a million) finish it to 99, which takes some 224,000 of them.
//
// Ashes for Serum 207 (plans/goutweed-potions.ts) come off the willow fires. A fire's Ashes lie 100 ticks from 100-200 ticks
// after the light, for anyone and with no owner (firemaking.rs2 `obj_addall`), so only the tiles the last burn lit are swept.
// Measured on 18 lines of c5time5 (2026-12-22): 16-18 of 25 lie at once 100 to 175 ticks into the next chop, all seen from
// the willows. So the chop breaks off once for them.
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import type { TaskResult } from '@conductor/lib/task';
import { bankAt, buy, upTo, walk } from '@conductor/plans/lib/phases';
import { getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs } from '@conductor/plans/lib/tick3-logs';
import { nearSpot } from '@conductor/plans/lib/view';
import firemaking from '@conductor/tasks/firemaking';
import bank from '@conductor/tasks/bank';
import pickup from '@conductor/tasks/pickup';
import woodcutting from '@conductor/tasks/woodcutting';

const nearLumb = (v: PlanView) => nearSpot(v, { x: 3215, z: 3230 }, 45);
const nearDraynor = (v: PlanView) => nearSpot(v, { x: 3090, z: 3240 }, 30);
const hasAxe = (v: { inv(i: RegExp): number }) => v.inv(/^(?!broken ).* axe$/i) > 0;
const kit = (v: { inv(i: RegExp): number }) => hasAxe(v) && v.inv(/^tinderbox$/i) > 0;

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
const BURN = 'burn-willow';
const WILLOW_FIRES = { x: 3085, z: 3247, radius: 14 };
/** The count that marks a tile the `run`th burn lit. */
const litMark = (run: number, tile: string) => `lit-${run}-${tile}`;
const litMarks = (r: TaskResult, v: PlanView) =>
    ((r.diagnostics?.litTiles as string[] | undefined) ?? []).map(t => litMark(v.runs(BURN), t));
/** Where the last burn's Ashes lie. Two on one tile are left, as `pickup` leaves them: one is from another player's fire. */
const ownAshes = (v: PlanView) => {
    const ashes = v.state.groundItems.filter(g => g.name === ASHES);
    return ashes.filter(
        g =>
            v.count(litMark(v.runs(BURN), `${g.x},${g.z}`)) > 0 &&
            ashes.filter(o => o.x === g.x && o.z === g.z).length === 1,
    );
};
const ashesWanted = (v: PlanView) => FIRE_ASHES - (v.bank(ASHES) ?? 0) - v.inv(ASHES);
const sweepDue = (v: PlanView) => {
    const lying = ownAshes(v).length;
    if (!lying || v.level('Herblore') >= 99 || ashesWanted(v) <= 0) return false;
    const need =
        v.lastDone('sweep') || v.lastFailed('sweep')
            ? SWEEP_ON
            : v.lastDone('bank-ashes', 'chop-willow')
              ? SWEEP_AGAIN
              : SWEEP;
    return v.free >= need.free && lying >= need.lying;
};

export default definePlan({
    name: 'fm-wc-99',
    spells: true,
    description: 'Firemaking 1-99 (Lumbridge trees, Draynor willows); Woodcutting ends near 95, the yews finish it.',
    requires: { 'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45 },
    until: v => v.level('Firemaking') >= 99,
    phases: [
        // A banked axe and tinderbox are taken. What is missing is bought with up to 201 gp (Steel axe 200, Tinderbox 1)
        // from the bank: no `bankNeeds`, which would ask the coins of an account whose kit is banked.
        bankAt(
            'bank-start',
            undefined,
            {
                keep: ['Coins', ...TELEPORT_KIT],
                take: [upTo('Steel axe', 1), upTo('Tinderbox', 1), upTo('Coins', 201)],
            },
            v => v.runs('bank-start') === 0 && !kit(v),
            { optionalItems: ['Steel axe', 'Tinderbox', 'Coins'] },
        ),
        buy(
            'buy-axe',
            'Bob',
            { x: 3232, z: 3203 },
            [{ item: 'Steel axe', count: 1, maxUnitPrice: 250 }],
            v => !hasAxe(v) && v.runs('bank-start') > 0,
        ),
        buy(
            'buy-tinderbox',
            'Shop keeper',
            { x: 3212, z: 3247 },
            [{ item: 'Tinderbox', count: 1, maxUnitPrice: 10 }],
            v => v.inv(/^tinderbox$/i) === 0 && hasAxe(v),
        ),
        // Above the burns: a pack the sweep filled goes to the bank, not back to the line.
        phase(
            pickup,
            v => {
                const lying = ownAshes(v);
                return {
                    area: WILLOW_FIRES,
                    items: [
                        {
                            item: ASHES,
                            tiles: lying.map(({ x, z }) => ({ x, z })),
                            count: v.inv(ASHES) + Math.max(1, Math.min(lying.length, v.free, ashesWanted(v))),
                        },
                    ],
                    // one gone meanwhile (its 100 ticks up, or taken) is not waited for
                    maxWaitTicks: 1,
                };
            },
            { name: 'sweep', when: sweepDue, onFail: 'retry', maxFails: 5 },
        ),
        phase(
            bank,
            { area: place('bank:draynor-bank').area(3), deposit: [{ item: ASHES }] },
            { name: 'bank-ashes', when: v => nearDraynor(v) && v.inv(ASHES) > 0 },
        ),
        phase(
            firemaking,
            { logs: 'Logs', area: { x: 3230, z: 3240, radius: 6 } },
            {
                name: 'burn-logs',
                when: v => v.full && v.inv('Logs') > 0 && v.level('Firemaking') < 30 && v.inv(/^tinderbox$/i) > 0,
                until: v => v.level('Firemaking') >= 30,
            },
        ),
        // Radius 14 (a straight-line distance) holds 27 open tiles in a row at z=3248 (x 3072..3098): one line takes a
        // full load of 25 logs.
        phase(
            firemaking,
            { logs: 'Willow logs', area: WILLOW_FIRES },
            {
                name: BURN,
                counts: litMarks,
                when: v =>
                    v.inv('Willow logs') > 0 && v.full && v.inv(/^tinderbox$/i) > 0 && v.level('Firemaking') < 99,
                until: v => v.level('Firemaking') >= 99,
            },
        ),
        phase(
            firemaking,
            { logs: 'Logs', area: { x: 3088, z: 3247, radius: 6 } },
            {
                name: 'burn-leftover',
                when: v =>
                    v.runs('beat-logs') === 0 &&
                    v.inv('Logs') > 0 &&
                    v.inv(/^tinderbox$/i) > 0 &&
                    v.level('Firemaking') >= 30 &&
                    nearDraynor(v),
                until: v => v.inv('Logs') === 0,
            },
        ),
        // For the willows' `tick3`: the knife that spawns in Lumbridge, and logs for it by Draynor once the leftovers
        // are burnt.
        getKnife({ x: 3224, z: 3202 }, v => kit(v) && nearLumb(v) && v.level('Firemaking') < 99),
        walk('to-lumbridge', { x: 3200, z: 3222 }, v => kit(v) && v.level('Firemaking') < 30 && !nearLumb(v)),
        phase(
            woodcutting,
            { tree: 'tree', onFull: 'stop', area: { x: 3195, z: 3220, radius: 12 } },
            {
                name: 'chop-trees',
                when: v => kit(v) && v.level('Firemaking') < 30 && nearLumb(v),
                leftOut: [
                    {
                        site: 'tree:lumbridge-trees:0',
                        reason: '10 trees feed one chopper; the rest of the wood is farther out',
                    },
                ],
            },
        ),
        walk(
            'to-draynor',
            { x: 3088, z: 3236 },
            v => kit(v) && v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && !nearDraynor(v),
        ),
        beatLogs(
            { x: 3085, z: 3243, radius: 6 },
            v => v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && nearDraynor(v),
        ),
        phase(
            woodcutting,
            { tree: 'willow', onFull: 'stop', tick3: true, area: { x: 3085, z: 3232, radius: 9 } },
            {
                name: 'chop-willow',
                when: v => kit(v) && v.level('Firemaking') >= 30 && v.level('Firemaking') < 99 && nearDraynor(v),
                until: sweepDue,
            },
        ),
    ],
});
