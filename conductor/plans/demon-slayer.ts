// Demon Slayer (server/content/scripts/quests/quest_demon, quest id demon, varp demonstart 0..30; areas/area_varrock/scripts/
// gypsy.rs2, sir_prysin.rs2, captain_rovin.rs2, areas/area_draynor/scripts/traiborn.rs2), start to done.
//  - Gypsy Aris (Varrock square 3203,3424) takes 1 coin (stage 1); Sir Prysin (palace 3204,3473) names the three keys (stage 2);
//  - key 1 (obj 2399): Wizard Traiborn (Wizards' Tower, level 1, 3112,3162) for 25 Bones (stage 3..28, one per bone);
//  - key 2 (obj 2400): Captain Rovin (palace top floor, 3204,3496 L2) once told of the demon;
//  - key 3 (obj 2401): a Bucket of water used on the Drain (3225,3495, outside the palace kitchen) washes the key down to
//    the Varrock Sewers, where it lies on the floor at (3225,9897) for about 300 ticks; the sewer manhole is at (3237,3458);
//  - Sir Prysin takes the keys and gives Silverlight (obj 2402, stage 29). Wield it: Delrith (stone circle 3229,3369) cannot be
//    attacked otherwise. At low HP he turns into Weakened Delrith and the bot is asked for the incantation, which is FIXED
//    (delrith.rs2:19-31): Carlem Aber Camerinthum Purchai Gabindo (option 4 of 4).
// The bones are carried from the start (25 slots), so the bucket and the swordfish wait in the bank (Varrock West) until they are
// delivered. Start save: lib:demon-slayer-start.
import { one } from '@conductor/plans/lib/phases';
import { heldId } from '@conductor/plans/lib/quest-facts';
import {
    any,
    bank,
    begun,
    type Cond,
    cont,
    dialogOpen,
    did,
    fight,
    get,
    heard,
    inv,
    just,
    not,
    posZ,
    questSteps,
    stage,
    started,
    talk,
    use,
    wear,
    who,
} from '@conductor/plans/lib/quest-steps';

const ID = 'demon';
const KEY1 = 2399;
const KEY2 = 2400;
const KEY3 = 2401;
const SILVERLIGHT = 2402;
const BUCKET = 1925;
const BUCKET_WATER = 1929;
/** An item of that obj id in the pack. */
const armed: Cond = v => v.state.equipment.some(i => i.id === SILVERLIGHT);
const underground = posZ.ge(6000);
const bones = inv('Bones');
const prysin = who('Sir Prysin', [3204, 3473, 3]);
const traiborn = who('Traiborn', [3112, 3162, 3, 1]);

export default questSteps(ID, {
    name: 'demon-slayer',
    description:
        'Demon Slayer: the Gypsy, Sir Prysin, Traiborn (25 bones), Captain Rovin, the kitchen drain key in the sewers, Silverlight, Delrith.',
    fails: { retry: 3 },
    // The quest tab and the keys and sword gathered; underground trips and bone fetching do not count.
    flags: {
        key1: heldId(KEY1),
        key2: heldId(KEY2),
        key3: heldId(KEY3),
        sword: any(heldId(SILVERLIGHT), armed),
    },
    steps: [
        // The incantation page (and the story pages after it) once Delrith has been brought low.
        cont('incantation', [armed, dialogOpen, just('delrith')], {
            ch: ['Carlem Aber Camerinthum Purchai Gabindo'],
            skip: 4,
        }),
        fight('delrith', 'Delrith', [3229, 3369, 10], [armed, started(ID)], {
            p: {
                skill: 'Strength',
                allowMaxed: true,
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 30,
                stopOnDialog: true,
            },
            retryUnhurt: 3,
        }),
        wear('wield', ['^Silverlight$'], [heldId(SILVERLIGHT), not(armed)]),
        // The Silverlight arrives about 4 ticks after Sir Prysin's dialog closes (p_delay 2 twice): a talk with no dialog
        // open waits a few ticks and fails, which keeps the plan from ending on "no phase applies".
        cont('sword-wait', [not(armed), not(heldId(SILVERLIGHT)), just('prysin-sword', 'sword-wait')], { skip: 8 }),
        stage(
            started(ID),
            // All three keys: Sir Prysin gives Silverlight (the sewers are left by the walk to him).
            talk('prysin-sword', prysin, [
                heldId(KEY1),
                heldId(KEY2),
                heldId(KEY3),
                not(heldId(SILVERLIGHT)),
                not(armed),
            ]),
            stage(
                [heldId(KEY1), heldId(KEY2), not(heldId(KEY3))],
                // The key washed down the drain lies in the sewers for a few minutes: take it at once.
                get('sewer-key', [3225, 9897, 3], [{ item: 'Key', count: 3 }], heard(/washed the key/i), { wait: 50 }),
                use(
                    'drain',
                    { id: BUCKET_WATER },
                    'Drain',
                    [3225, 3496, 2, 0],
                    [heldId(BUCKET_WATER), not(underground)],
                    {
                        expect: 'washed the key',
                    },
                ),
                use('fill', { id: BUCKET }, 'Sink', [3224, 3493, 2, 0], [heldId(BUCKET), not(heldId(BUCKET_WATER))], {
                    expect: 'fill',
                }),
            ),
            talk('rovin', who('Captain Rovin', [3204, 3496, 3, 2]), [heldId(KEY1), not(heldId(KEY2)), heldId(BUCKET)], {
                ch: ['this is important', 'demon who wants'],
            }),
            // Bones are gone: fetch the bucket and the food from the bank.
            bank(
                'bank',
                { x: 3185, z: 3436, radius: 6 },
                { take: [...one('Bucket'), { item: 'Swordfish', count: 15 }] },
                [heldId(KEY1), not(heldId(BUCKET)), not(heldId(BUCKET_WATER)), not(heldId(KEY2))],
            ),
            talk('traiborn-bones', traiborn, [did('traiborn-ask').some, bones.some, not(heldId(KEY1))]),
            talk('traiborn-ask', traiborn, [did('prysin-keys').some, did('traiborn-ask').none, bones.some], {
                ch: ['need to get a key', 'any keys', 'get the bones'],
            }),
            talk(
                'prysin-keys',
                prysin,
                [
                    did('prysin-keys').none,
                    did('prysin-sword').none,
                    not(heldId(KEY1)),
                    not(heldId(KEY2)),
                    not(heldId(SILVERLIGHT)),
                ],
                {
                    ch: [
                        'Gypsy Aris said',
                        'find Silverlight',
                        'crystal ball',
                        'give me the keys',
                        'Captain Rovin',
                        'key hunting',
                    ],
                },
            ),
        ),
        talk('gypsy', who('Gypsy', [3203, 3424, 3]), not(begun(ID)), {
            ch: [
                'here you go',
                'Very interesting',
                'Who.s Delrith',
                'How am I meant',
                'Where can I find Silverlight',
                'Okay, thanks',
            ],
        }),
    ],
});
