// Troll Romance (quest id troll_love; server/content/scripts/quests/quest_troll_love). Ug and Aga in the Stronghold, Tenzing
// and Dunstan for the sled, the flower on Trollweiss Mountain, and Arrg. The wax is mixed before anybody asks for it: the
// server only looks at the pack. Both sleds are named "Sled" and tell apart by their id alone.
// Up by Trollheim Teleport (Magic 61, Eadgar's Ruse) or else by the secret path and the Secret Door; down by Falador
// Teleport where the first does not serve. Without runes everything is walked.
import type { TeleportName } from '@conductor/actions/teleport';
import { ANY_FOOD, FIGHT_FOOD, foodHp, foodShort, meals, moreFood, stuffed } from '@conductor/plans/lib/meals';
import { against } from '@conductor/plans/lib/weapon';
import { prayersNow } from '@conductor/lib/attack-prayers';
import { place } from '@conductor/lib/places';
import type { PlanView } from '@conductor/lib/plan';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { CLIMBING_BOOTS } from '@conductor/plans/lib/named';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import { free, heldId, prayerPoints } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    cont,
    did,
    eat,
    fight,
    flee,
    floor,
    fromBank,
    inBox,
    inv,
    item,
    just,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    raw,
    readJournal,
    saidPage,
    stack,
    stage,
    type Step,
    talk,
    task,
    wear,
    who,
    wieldBest,
    written,
} from '@conductor/plans/lib/quest-steps';
import { bootsAtHut, toHut } from '@conductor/plans/lib/troll-path';
import teleport from '@conductor/tasks/teleport';

const ID = 'troll_love';

// ---- what it takes ----
const WEAPON = against('trollromance_arrg_attackable');
const SLED = { id: 4083, name: 'Sled' };
const WAXED = { id: 4084, name: 'Sled' };
const LOGS = /^(yew|maple) logs$/i;
const LOG_NAMES = ['Maple logs', 'Yew logs'];
const FLOWER = 'Trollweiss';
const WAX = 'Wax';
const TO_MIX = ['Bucket of wax', 'Swamp tar', 'Cake tin'];
const flower: Cond = v => v.held(FLOWER) > 0;
const riding: Cond = v => v.state.equipment.some(e => e.id === WAXED.id);
const waxed = any(heldId(WAXED.id), riding);
const sled = any(waxed, heldId(SLED.id));

// ---- how far the quest is ----
const arena = inBox(2900, 2928, 3600, 3625, 0);
/** Arrg as he fights: he stands there for nobody but who has to defeat him. */
const arrgHere: Cond = v => arena(v) && v.state.nearbyNpcs.some(n => n.name === 'Arrg' && n.combatLevel > 0);
/** What the journal says at each stage (troll_love_journal.rs2), and what else shows that it is reached. */
const STAGES: readonly [journal: RegExp, seen: Cond][] = [
    [/I should speak to Aga/i, saidPage(/I will go and talk to Aga/i)],
    [/I should ask someone about Trollweiss/i, saidPage(/if he love Aga he will get Trollweiss/i)],
    [/I should talk to Dunstan about the sled/i, saidPage(/Why don't you ask Dunstan/i)],
    [/I need some yew or maple logs/i, saidPage(/I should have my designs ready/i)],
    [/I need to get wax, swamp tar/i, saidPage(/Dunstan takes the materials/i)],
    [/I need to get the Trollweiss/i, waxed],
    [/I should give the Trollweiss/i, flower],
    [/I have to defeat Arrg/i, any(saidPage(/I suppose I am a bit of a legend/i), arrgHere)],
    [/I should talk to Ug to get my reward/i, did('arrg').some],
];
const reached = STAGES.map(([journal, seen]) => any(written(ID, journal), seen));
/** 0 not begun, 1 off to Aga, 2 to Tenzing, 3 to Dunstan, 4 his materials, 5 the sled, 6 waxed, 7 the flower, 8 Arrg, 9 he fell. */
const stageOf = (v: PlanView) => reached.findLastIndex(r => r(v)) + 1;
/** Begun, but nothing says how far: a client started again in a fight, where no journal opens. No step guesses. */
const unknown: Cond = v => begun(ID)(v) && stageOf(v) === 0;
const at =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) === n;
const before =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) < n;
const from =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) >= n;

// ---- places ----
const stronghold = inBox(2810, 2910, 10030, 10120);
const iceCave = inBox(2760, 2815, 10170, 10240, 0);
const wayOutCave = inBox(2760, 2812, 10125, 10169, 0);
const top = inBox(2760, 2815, 3830, 3903, 0);
const flowers = inBox(2760, 2815, 3772, 3829, 0);
const foot = inBox(2770, 2815, 3712, 3771, 0);
const snow = any(iceCave, wayOutCave, top, flowers, foot);
/** North of the rocks: the plateau, the way to the Secret Door and Trollheim's own mountain. */
const mountain = all(floor(0), posX.ge(2816), posZ.ge(3566), posZ.lt(3800), posX.lt(2900));
const CAVE = [2822, 3744, 1, 0] as const;

// ---- what is still to be had ----
const flowerless = all(before(8), not(flower));
const wantsSled = all(flowerless, not(sled));
const wantsWax = all(flowerless, not(waxed), not(WAX));
const mixable = all(...TO_MIX);
const sledParts = all(stack(LOGS).some, 'Iron bar', 'Rope');
const boots: Cond = v => v.held(CLIMBING_BOOTS) > 0;
/** Arrg and the way up to him: three Lobsters' worth. */
const FED = 36;
const fed = foodHp.ge(FED);
/** What it starts with: that, and what the mountain takes twice. */
const START_FOOD = 84;
const KEEP = [
    WEAPON,
    CLIMBING_BOOTS,
    'Coins',
    'Law rune',
    'Air rune',
    'Water rune',
    'Fire rune',
    'Yew logs',
    'Maple logs',
    'Iron bar',
    'Rope',
    ...TO_MIX,
    WAX,
    'Sled',
    FLOWER,
];
/** Plain and waxed, both are named Sled. */
const MOST = { Sled: 2 };
const short = any(
    all(wantsSled, not(sledParts)),
    all(wantsWax, not(mixable)),
    all(not(fed), moreFood),
    all(not(boots), inv('Coins').lt(12)),
);

const MELEE = 'Protect from Melee';
const FEW_POINTS = 10;
const DANGER = { escape: true, handOver: true, retry: 6 } as const;
const tunnel = (
    name: string,
    loc: string,
    stand: readonly [number, number],
    on: readonly [number, number],
    when: Cond[],
) => op(name, loc, 'Enter', [...stand, 1, 0], when, { on, ...DANGER });
/** With the sled and no flower: up to the crevasse and down the slope. */
const goesUp = all(from(6), flowerless, waxed, not(all(snow, stuffed)));
const FALADOR: TeleportName = 'falador';
const TROLLHEIM: TeleportName = 'trollheim';
const canTrollheim: Cond = v =>
    v.level('Magic') >= 61 && v.questDone('eadgar') && v.inv('Law rune') >= 2 && v.inv('Fire rune') >= 2;
/** What comes next is in the Stronghold or by the ice cave. */
const nextUp = any(before(2), goesUp, all(at(7), flower), at(8), at(9));
const runes = all('Law rune', 'Water rune', inv('Air rune').ge(3));
const ride = (n: number, stand: readonly [number, number], when: Cond[]): Step[] => [
    op(`slide-${n}`, 'slope', 'Slide', [...stand, 1, 0], [...when, riding], {
        on: [stand[0], stand[1] - 1],
        ...DANGER,
    }),
    // Not within ten ticks of a fight.
    item(`sled-on-${n}`, '^Sled$', '^Ride$', [...when, not(riding), heldId(WAXED.id)], { retry: 12, escape: true }),
];

/** What no step can fetch, said in a place where a run may end. */
const lacking = (v: PlanView): string[] => {
    if (any(unknown, snow, stronghold, mountain, arena)(v)) return [];
    if (begun(ID)(v)) return at(9)(v) ? [] : foodShort(v, FED, 'the trolls');
    return any(did('kit').none, just('kit'))(v) ? foodShort(v, START_FOOD, 'the quest') : [];
};

export default questSteps(ID, {
    name: 'troll-romance',
    description:
        'Troll Romance from Falador: Ug, Aga, Tenzing and Dunstan, the sled waxed and ridden to the Trollweiss, back up to Ug, and Arrg beaten.',
    fails: { retry: 4 },
    maxIdlePhases: 16,
    spells: {},
    requires: {
        'Troll Stronghold done': v => v.questDone('troll'),
        'Prayer 43 (Protect from Melee against Arrg)': v => v.level('Prayer') >= 43,
        'Agility 28 (the slope)': v => v.level('Agility') >= 28,
        // `bankNeeds` cannot judge a run that goes on: it asks before the journal has said how far the quest is.
        "the sled's logs, Iron bar and Rope": any(not(just('kit')), unknown, not(wantsSled), sledParts),
        "the sled's Bucket of wax, Swamp tar and Cake tin": any(not(just('kit')), unknown, not(wantsWax), mixable),
    },
    bankNeeds: [
        { item: LOGS, label: 'Yew or Maple logs' },
        { item: 'Iron bar' },
        { item: 'Rope' },
        { item: 'Bucket of wax' },
        { item: 'Swamp tar' },
        { item: 'Cake tin' },
        { item: 'Coins', count: 50 },
        { item: 'Law rune', count: 7, optional: true },
        { item: 'Fire rune', count: 6, optional: true },
    ],
    needsUnless: begun(ID),
    lacks: lacking,
    lacksUnread: true,
    healAtBank: healsAfterDeath([fishLeft(1, 2)]),
    progress: v => [stageOf(v), sled(v), waxed(v), flower(v), v.inv(WAX)].join(' '),
    steps: [
        raw(toHeal),
        // Dunstan has made the sled and asks on.
        cont(
            'dunstan-bye',
            v => v.state.dialog.isOpen && v.state.dialog.options.some(o => /What else do I need/i.test(o.text)),
            {
                ch: ['What else do I need', 'See you'],
            },
        ),
        readJournal(ID, 'ug'),
        flee('unread-leave', { x: 2857, z: 3609, level: 0 }, [unknown, not(arrgHere)], { tol: 3 }),

        // ---- the end first ----
        talk('ug-end', who('Ug', [2827, 10064, 3, 1]), at(9), { retry: 5 }),
        // The sled took its hand.
        wieldBest('wield', WEAPON, [from(7), not(snow), not(arena)], { skip: 2 }),
        stage(
            [at(8), arena],
            fight('arrg', 'Arrg', [2914, 3611, 14], arrgHere, {
                retryUnhurt: 4,
                atOnce: () => true,
                p: v => ({
                    skill: 'Strength',
                    allowMaxed: true,
                    food: FIGHT_FOOD,
                    maxLevelGap: 120,
                    kills: 1,
                    fightTicks: 480,
                    ...prayersNow(v, [MELEE, 'Ultimate Strength', 'Incredible Reflexes'], MELEE),
                }),
            }),
        ),

        // ---- the bank: before the first way up, and for what a death took ----
        // Put off halfway, another leg banks the pack: Dunstan makes no second sled while one lies there.
        fromBank(
            'ug',
            {
                sled: { item: 'Sled', wanted: all(from(5), wantsSled) },
                wax: { item: WAX, wanted: wantsWax },
                flower: { item: FLOWER, wanted: all(from(7), flowerless) },
            },
            v => few(v, KEEP, MOST),
            [begun(ID), not(unknown), not(stronghold), not(snow), not(mountain)],
        ),
        bank(
            'kit',
            undefined,
            v =>
                few(v, KEEP, MOST, [
                    topUp('Coins', 200),
                    // Three times up, and once down to Falador.
                    topUp('Law rune', 7),
                    topUp('Fire rune', 6),
                    topUp('Air rune', 3),
                    topUp('Water rune', 1),
                    ...(boots(v) ? [] : [topUp(CLIMBING_BOOTS, 1)]),
                    ...(wantsSled(v)
                        ? [
                              // Either serves; which the bank has shows only once it is open.
                              ...(stack(LOGS).some(v) ? [] : LOG_NAMES.map(i => topUp(i, 1))),
                              ...['Iron bar', 'Rope'].filter(i => !v.inv(i)).map(i => ({ item: i, count: 1 })),
                          ]
                        : []),
                    ...(wantsWax(v) ? TO_MIX.filter(i => !v.inv(i)).map(i => ({ item: i, count: 1 })) : []),
                    meals(14),
                ]),
            [not(stronghold), not(snow), not(mountain), short, did('kit').lt(3)],
            {
                retry: 3,
                optionalItems: [...LOG_NAMES, 'Law rune', 'Fire rune', 'Air rune', 'Water rune', CLIMBING_BOOTS],
            },
        ),
        // By Dunstan's. The fight takes few points, but without one it is not begun under a prayer.
        op(
            'altar',
            /^Altar/,
            /^Pray/,
            place('altar:druids-circle').at({ tolerance: 2 }),
            [
                prayerPoints.lt(FEW_POINTS),
                before(9),
                not(stronghold),
                not(snow),
                not(mountain),
                not(arena),
                did('altar').lt(3),
            ],
            { skip: 2 },
        ),
        mix('wax-mix', 'Bucket of wax', 'Swamp tar', WAX, [wantsWax, mixable]),
        mix('wax-sled', { id: 4085, name: WAX }, SLED, undefined, [flowerless, heldId(SLED.id), WAX], {
            until: waxed,
        }),

        // ---- Trollweiss Mountain ----
        eat('room', ANY_FOOD, [snow, free.none, foodHp.some]),
        stage(
            [snow, goesUp],
            op('flower', /^Rare Flowers$/, 'Pick', [2780, 3786, 3, 0], [flowers], { ...DANGER, until: flower }),
            ...ride(1, [2773, 3836], [top]),
            tunnel('crevasse', 'Crevasse', [2771, 10232], [2772, 10233], [iceCave]),
        ),
        // Its landing needs the boots for the rocks beside it.
        task(
            'up',
            teleport,
            { spell: TROLLHEIM, escape: true },
            [
                canTrollheim,
                nextUp,
                boots,
                not(stronghold),
                not(arena),
                not(mountain),
                any(not(snow), not(goesUp)),
                not(just('up')),
            ],
            { skip: 3 },
        ),
        task(
            'leave-snow',
            teleport,
            { spell: FALADOR, escape: true },
            [snow, not(goesUp), runes, not(just('leave-snow'))],
            { skip: 4 },
        ),
        // Without the runes: down the second slope and through the hill to Rellekka's side.
        stage(
            [snow, not(goesUp)],
            tunnel('out-rellekka', 'Tunnel', [2772, 10161], [2771, 10161], [wayOutCave]),
            tunnel('out-foot', 'Tunnel', [2795, 3719], [2795, 3717], [foot]),
            ...ride(2, [2786, 3772], [flowers]),
            tunnel('out-top', 'Tunnel', [2778, 3869], [2779, 3868], [top]),
            tunnel('out-ice', 'Tunnel', [2803, 10187], [2802, 10185], [iceCave]),
        ),
        tunnel(
            'cave-in',
            'Cave entrance',
            [CAVE[0], CAVE[1]],
            [2820, 3743],
            [goesUp, not(snow), inBox(2816, 2830, 3738, 3748, 0)],
        ),

        // ---- Tenzing's boots for the rocks ----
        toHut(all(not(boots), not(stronghold), not(snow), inv('Coins').ge(12))),
        ...bootsAtHut(all(not(stronghold), not(snow), inv('Coins').ge(12))),
        wear('boots', [CLIMBING_BOOTS], [v => v.inv(CLIMBING_BOOTS) > 0]),

        flee('to-cave', { x: CAVE[0], z: CAVE[1], level: 0 }, [goesUp, not(snow)], { tol: 1 }),

        // ---- Ug, Aga, Tenzing, Dunstan ----
        talk('ug', who('Ug', [2827, 10064, 3, 1]), at(0), { ch: ['you poor troll', "Don't worry now"], retry: 5 }),
        talk('aga', who('Aga', [2828, 10104, 3, 1]), at(1), { ch: ['love life', 'got to go'], retry: 5 }),
        talk('tenzing', who('Tenzing', [2820, 3555, 2, 0]), at(2), {
            ch: ['find Trollweiss', 'What would I need'],
            retry: 5,
        }),
        talk('dunstan', who('Dunstan', [2919, 3574, 3, 0]), at(3), { ch: ['I need a sled', 'Yes'], retry: 5 }),
        talk('dunstan-sled', who('Dunstan', [2919, 3574, 3, 0]), [at(4), wantsSled], { until: sled, retry: 5 }),
        talk('dunstan-lost', who('Dunstan', [2919, 3574, 3, 0]), [at(5), wantsSled], {
            ch: ['lost my sled'],
            until: sled,
            retry: 5,
        }),
        talk('dunstan-another', who('Dunstan', [2919, 3574, 3, 0]), [from(6), wantsSled], {
            ch: ['make me another sled'],
            until: sled,
            retry: 5,
        }),
        talk('ug-flower', who('Ug', [2827, 10064, 3, 1]), [at(7), flower], { retry: 5 }),
        talk('arrg-out', who('Arrg', [2828, 10095, 3, 1]), [at(8), not(arena)], {
            ch: ['here to kill you'],
            p: { travels: true },
            retry: 5,
        }),
        // He is gone after 500 ticks, or was never seen here.
        flee('arena-leave', { x: 2857, z: 3626, level: 0 }, [at(8), arena, not(arrgHere)], { tol: 4 }),
    ],
});
