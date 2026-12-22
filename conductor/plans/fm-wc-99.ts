// Firemaking + Woodcutting 1 -> 99 from Catherby: bank junk, steel axe (banked, else Bob's), tinderbox (banked,
// else Lumbridge general), Lumbridge trees to FM 30, Draynor willows chop+burn to FM 99, then Draynor north oaks
// (dropped) to WC 99.
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, buy, upTo, walk } from '@conductor/plans/lib/phases';
import { getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs } from '@conductor/plans/lib/tick3-logs';
import { nearSpot } from '@conductor/plans/lib/view';
import firemaking from '@conductor/tasks/firemaking';
import woodcutting from '@conductor/tasks/woodcutting';

const nearLumb = (v: PlanView) => nearSpot(v, { x: 3215, z: 3230 }, 45);
const nearDraynor = (v: PlanView) => nearSpot(v, { x: 3090, z: 3240 }, 30);
const hasAxe = (v: { inv(i: RegExp): number }) => v.inv(/^(?!broken ).* axe$/i) > 0;
const kit = (v: { inv(i: RegExp): number }) => hasAxe(v) && v.inv(/^tinderbox$/i) > 0;

export default definePlan({
    name: 'fm-wc-99',
    spells: true,
    description: 'Firemaking 1-99 (Lumbridge trees, Draynor willows), then oaks to Woodcutting 99.',
    requires: { 'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45 },
    until: v => v.level('Firemaking') >= 99 && v.level('Woodcutting') >= 99,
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
            { logs: 'Willow logs', area: { x: 3085, z: 3247, radius: 14 } },
            {
                name: 'burn-willow',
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
            },
        ),
        phase(
            woodcutting,
            { tree: 'oak', onFull: 'drop', area: { x: 3095, z: 3283, radius: 16 } },
            {
                name: 'oaks',
                when: v => hasAxe(v) && v.level('Firemaking') >= 99,
                leftOut: [
                    {
                        site: 'tree:misthalin:1',
                        reason: 'the measured cluster is tree:draynor-village:1; these belong to the wood north of it',
                    },
                ],
                until: v => v.level('Woodcutting') >= 99,
            },
        ),
    ],
});
