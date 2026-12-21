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
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, dialog, F, interactUse, one, talkTo, wear } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, hasId as has, heard, lastIs, pz, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import pickup from '@conductor/tasks/pickup';

const ID = 'demon';
const KEY1 = 2399;
const KEY2 = 2400;
const KEY3 = 2401;
const SILVERLIGHT = 2402;
const BUCKET = 1925;
const BUCKET_WATER = 1929;
const worn = (v: PlanView, id: number) => v.state.equipment.some(i => i.id === id);
const started = (v: PlanView) => questStarted(v, ID);
const underground = (v: PlanView) => pz(v) >= 6000;
const armed = (v: PlanView) => worn(v, SILVERLIGHT);
const M3 = { maxFails: 3 };
const prysin = { npc: '^Sir Prysin$', at: at(3204, 3473, 3) };
const traiborn = { npc: '^Traiborn$', at: at(3112, 3162, 3, 1) };

export default questPlan(ID, {
    name: 'demon-slayer',
    description:
        'Demon Slayer: the Gypsy, Sir Prysin, Traiborn (25 bones), Captain Rovin, the kitchen drain key in the sewers, Silverlight, Delrith.',
    // The quest tab and the keys and sword gathered; underground trips and bone fetching do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['key1', w => has(w, KEY1)],
            ['key2', w => has(w, KEY2)],
            ['key3', w => has(w, KEY3)],
            ['sword', w => has(w, SILVERLIGHT) || armed(w)],
        ]),
    phases: [
        // The incantation page (and the story pages after it) once Delrith has been brought low.
        dialog('incantation', v => armed(v) && dialogOpen(v) && lastIs(v, 'delrith'), F(4), {
            choices: ['Carlem Aber Camerinthum Purchai Gabindo'],
        }),
        phase(
            combat,
            {
                target: 'Delrith',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3229, z: 3369, radius: 10 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 30,
                stopOnDialog: true,
            },
            { name: 'delrith', when: v => armed(v) && started(v), ...M3 },
        ),
        wear('wield', ['^Silverlight$'], v => has(v, SILVERLIGHT) && !armed(v), M3),
        // The Silverlight arrives about 4 ticks after Sir Prysin's dialog closes (p_delay 2 twice): a talk with no dialog
        // open waits a few ticks and fails, which keeps the plan from ending on "no phase applies".
        dialog('sword-wait', v => !armed(v) && !has(v, SILVERLIGHT) && lastIs(v, 'prysin-sword', 'sword-wait'), F(8)),
        // All three keys: Sir Prysin gives Silverlight (the sewers are left by the walk to him).
        talkTo(
            'prysin-sword',
            prysin,
            v => started(v) && has(v, KEY1) && has(v, KEY2) && has(v, KEY3) && !has(v, SILVERLIGHT) && !armed(v),
            M3,
        ),
        // The key washed down the drain lies in the sewers for a few minutes: take it at once.
        phase(
            pickup,
            { area: { x: 3225, z: 9897, radius: 3 }, items: [{ item: 'Key', count: 3 }], maxWaitTicks: 50 },
            {
                name: 'sewer-key',
                when: v => started(v) && has(v, KEY1) && has(v, KEY2) && !has(v, KEY3) && heard(v, /washed the key/i),
                ...M3,
            },
        ),
        interactUse(
            'drain',
            { id: BUCKET_WATER },
            '^Drain$',
            at(3225, 3496, 2, 0),
            v => started(v) && has(v, KEY1) && has(v, KEY2) && !has(v, KEY3) && has(v, BUCKET_WATER) && !underground(v),
            M3,
            { expect: 'washed the key' },
        ),
        interactUse(
            'fill',
            { id: BUCKET },
            '^Sink$',
            at(3224, 3493, 2, 0),
            v => started(v) && has(v, KEY1) && has(v, KEY2) && !has(v, KEY3) && has(v, BUCKET) && !has(v, BUCKET_WATER),
            M3,
            { expect: 'fill' },
        ),
        talkTo(
            'rovin',
            { npc: '^Captain Rovin$', at: at(3204, 3496, 3, 2) },
            v => started(v) && has(v, KEY1) && !has(v, KEY2) && has(v, BUCKET),
            M3,
            { choices: ['this is important', 'demon who wants'] },
        ),
        // Bones are gone: fetch the bucket and the food from the bank.
        bankAt(
            'bank',
            { x: 3185, z: 3436, radius: 6 },
            { take: [...one('Bucket'), { item: 'Swordfish', count: 15 }] },
            v => started(v) && has(v, KEY1) && !has(v, BUCKET) && !has(v, BUCKET_WATER) && !has(v, KEY2),
            M3,
        ),
        talkTo(
            'traiborn-bones',
            traiborn,
            v => started(v) && v.runs('traiborn-ask') > 0 && v.inv('Bones') > 0 && !has(v, KEY1),
            M3,
        ),
        talkTo(
            'traiborn-ask',
            traiborn,
            v => started(v) && v.runs('prysin-keys') > 0 && v.runs('traiborn-ask') === 0 && v.inv('Bones') > 0,
            M3,
            { choices: ['need to get a key', 'any keys', 'get the bones'] },
        ),
        talkTo(
            'prysin-keys',
            prysin,
            v =>
                started(v) &&
                v.runs('prysin-keys') === 0 &&
                v.runs('prysin-sword') === 0 &&
                !has(v, KEY1) &&
                !has(v, KEY2) &&
                !has(v, SILVERLIGHT),
            M3,
            {
                choices: [
                    'Gypsy Aris said',
                    'find Silverlight',
                    'crystal ball',
                    'give me the keys',
                    'Captain Rovin',
                    'key hunting',
                ],
            },
        ),
        talkTo('gypsy', { npc: '^Gypsy$', at: at(3203, 3424, 3) }, v => v.quest(ID) === 'none', M3, {
            choices: [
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
