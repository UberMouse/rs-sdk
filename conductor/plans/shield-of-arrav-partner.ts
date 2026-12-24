// Shield of Arrav for the partner account, in the Black Arm Gang; the other side of plans/shield-of-arrav.ts. The Tramp
// and Katrine, then he waits by the Phoenix weapon store until the main account hands him its key and the Phoenix half;
// two crossbows from the store (the Weaponsmaster, level 23, must die first), Katrine (joined), the Black Arm half
// upstairs, both halves to the Curator for two certificates, one of them to the main account before the king, King Roald.
//
// It can be run up to the first deal days before: no step before it needs the main account. He must not be done with the
// quest when the halves meet: the cupboard is then bare and the Curator deaf.
// Needs a weapon and food for the Weaponsmaster. Room for the key, both halves and the crossbows it makes at a bank.
import { stageIs, stageStale } from '@conductor/lib/quest-stage';
import { AT_KING, AT_STORE, CERTIFICATE, HALF_AND_KEY, holds, ID, KEEP, shows } from '@conductor/plans/lib/arrav';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    down,
    fight,
    fightFirst,
    fromBank,
    roomFor,
    floor,
    get,
    inBox,
    inv,
    just,
    not,
    open,
    questSteps,
    search,
    stage,
    stairs,
    started,
    talk,
    task,
    up,
    use,
    who,
} from '@conductor/plans/lib/quest-steps';
import { partnerItemId } from '@conductor/lib/partner';
import { SWORDFISH } from '@conductor/plans/lib/named';
import handOver from '@conductor/tasks/hand-over';
import journal from '@conductor/tasks/journal';

const MOVERS = ['tramp', 'katrine-start', 'katrine-crossbows'];
const toKatrine = stageIs(ID, 'blackarmgang_started');
const toStore = stageIs(ID, 'blackarmgang_spoken_katrine');
const joined = stageIs(ID, 'blackarmgang_joined');

const KATRINE = who('Katrine', [3186, 3385, 4, 0]);
const crossbows = inv('Phoenix crossbow');
const key = holds('phoenixkey2');
const phoenixHalf = holds('arravshield1');
const blackArmHalf = holds('arravshield2');
const certificates = holds('arravcertificate');
/** The weapon store, both floors; its door is on the north side. */
const inStore = inBox(3242, 3254, 3378, 3385);
const DOOR = { on: [3251, 3385, 0] as const };
const inBackRoom = inBox(3182, 3189, 3388, 3392, 0);
const upstairs = inBox(3182, 3189, 3381, 3392, 1);
const HQ_DOOR = { on: [3185, 3388, 0] as const };
const CUPBOARD = [3188, 3385, 1] as const;

const guarded: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Weaponsmaster');

/** One wait for the main account; he takes PATIENCE of them in a row, as nothing else is there to do. */
const WAIT = 1500;
const PATIENCE = 10;

/** The main account has its certificate, from this run. */
const given: Cond = v => v.timesDone('certificate') > 0;
const waitedOut: Cond = v => v.runs('take-half') >= PATIENCE;
/**
 * One certificate, and nobody knows of the other: given away, or lost in a death. Were he to finish on it, the main account
 * could never: he is the only one with the other half. So he waits by the store for as long as he ever waits: a main account
 * without its certificate brings key and half again, and the Curator writes two more.
 */
const oneLeft = all(certificates.is(1), not(given), not(waitedOut));
const forHalves = all(joined, any(certificates.none, oneLeft));
const room = roomFor({
    keep: KEEP,
    // The two halves are a "Broken shield" each, and make way for the two certificates.
    ahead: [
        // The main account gives a key with every half, also when he has kept the first.
        [2, any(all(toStore, key.none, crossbows.lt(2)), all(forHalves, phoenixHalf.none))],
        [v => Math.max(0, 2 - crossbows(v)), toStore],
        [1, all(forHalves, blackArmHalf.none)],
    ],
});
const indoors = any(inStore, inBackRoom, upstairs);

export default questSteps(ID, {
    name: 'shield-of-arrav-partner',
    description:
        'Shield of Arrav in the Black Arm Gang, for the partner account of shield-of-arrav: waits for the weapon store key and the Phoenix half, does the rest and hands a certificate back.',
    // Not `skip`: most steps have no other beside them, and the plan would end on the first failure.
    fails: { retry: 6 },
    flags: {
        katrine: toKatrine,
        store: toStore,
        key: key.some,
        crossbows: crossbows.some,
        joined,
        phoenixHalf: phoenixHalf.some,
        blackArmHalf: blackArmHalf.some,
        certificates: certificates.some,
        one: certificates.is(1),
    },
    steps: [
        cont('dialog', dialogOpen, { skip: true }),
        fightFirst(ID),
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 6 }),
        fromBank(
            'tramp',
            {
                certificates: {
                    item: 'Certificate',
                    id: partnerItemId('arravcertificate'),
                    count: 2,
                    wanted: joined,
                },
                key: { item: 'Key', id: partnerItemId('phoenixkey2'), wanted: all(toStore, crossbows.lt(2)) },
                'phoenix-half': {
                    item: 'Broken shield',
                    id: partnerItemId('arravshield1'),
                    wanted: any(toStore, all(joined, certificates.none)),
                },
                'black-arm-half': {
                    item: 'Broken shield',
                    id: partnerItemId('arravshield2'),
                    wanted: all(joined, certificates.none),
                },
            },
            KEEP,
            not(indoors),
        ),
        room.steps(not(indoors)),
        talk('king', who('King Roald', [3222, 3475, 4, 0]), [
            certificates.some,
            any(given, waitedOut),
            not(inBackRoom),
            not(upstairs),
        ]),
        talk('tramp', who('Tramp', [3208, 3391, 4, 0]), not(begun(ID)), {
            ch: ['Is there anything down this alleyway', 'Do you think they would let me join'],
        }),
        talk('katrine-start', KATRINE, toKatrine, {
            ch: [
                "I've heard you're the Black Arm Gang",
                "I'd rather not reveal my sources",
                'I want to become a member of your gang',
                'Well, you can give me a try',
                'Ok, no problem',
            ],
        }),
        down(
            'store-down',
            [3251, 3384, 1, 1],
            [inStore, floor(1), any(crossbows.ge(2), not(toStore), key.none, room.short)],
            {
                on: [3252, 3384, 1],
            },
        ),
        open(
            'store-out',
            'Door',
            [3251, 3385, 1],
            [inStore, floor(0), any(crossbows.ge(2), not(toStore), key.none, room.short)],
            DOOR,
        ),
        stage(
            [toStore, crossbows.lt(2), key.some, not(all(inStore, room.short))],
            use('store-in', { id: partnerItemId('phoenixkey2') }, 'Door', [3251, 3386, 1], not(inStore), DOOR),
            up('store-up', [3252, 3383, 1], [inStore, floor(0)]),
            fight(
                'weaponsmaster',
                'Weaponsmaster',
                [3247, 3383, 7, 1],
                [floor(1), guarded, not(just('weaponsmaster'))],
                {
                    p: { kills: 1, food: [SWORDFISH], maxLevelGap: 40 },
                    retryUnhurt: 4,
                },
            ),
            // Another player's lying on a spawn tile looks like the spawn, and one take of it ends the account's status:
            // each is taken only once it is proven the map's (lib/spawn-proof.ts), some 310 ticks of watching.
            get('crossbows', [3245, 3384, 6, 1], [{ item: 'Phoenix crossbow', count: 2 }], floor(1), { wait: 700 }),
        ),
        talk('katrine-crossbows', KATRINE, [toStore, crossbows.ge(2)]),
        stage(
            joined,
            // The gang's back room and the floor above it: no walk knows its door.
            stage(
                [blackArmHalf.none, any(certificates.none, all(oneLeft, phoenixHalf.some)), not(room.short)],
                open('hq-in', 'Door', [3185, 3387, 1], [floor(0), not(inBackRoom)], HQ_DOOR),
                stairs('hq-up', 'Staircase', 'Climb-up', [3187, 3389, 1], inBackRoom, { on: [3188, 3389, 0] }),
                open('cupboard', 'Cupboard', [3187, 3386, 1, 1], not(shows(CUPBOARD, 'Search')), { on: CUPBOARD }),
                search('search-cupboard', 'Cupboard', [3187, 3386, 1, 1], shows(CUPBOARD, 'Search'), { on: CUPBOARD }),
            ),
            stairs('hq-down', 'Staircase', 'Climb-down', [3187, 3390, 1, 1], upstairs, { on: [3188, 3390, 1] }),
            open('hq-out', 'Door', [3185, 3388, 1], inBackRoom, HQ_DOOR),
            task(
                'certificate',
                handOver,
                { area: AT_KING, give: [...CERTIFICATE], waitTicks: WAIT },
                [certificates.ge(2), not(given)],
                { retry: PATIENCE },
            ),
            talk('curator', who('Curator', [3255, 3446, 4, 0]), [phoenixHalf.some, blackArmHalf.some]),
        ),
        task(
            'take-half',
            handOver,
            { area: AT_STORE, get: [...HALF_AND_KEY], waitTicks: WAIT },
            any(
                all(toStore, key.none, crossbows.lt(2)),
                all(phoenixHalf.none, any(all(joined, certificates.none), oneLeft)),
            ),
            { retry: PATIENCE + 1 },
        ),
    ],
    maxIdlePhases: 12,
    noGain: { ticks: 18_000, why: 'he waits 15,000 ticks for the main account, with nothing to gain' },
});
