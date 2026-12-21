// Pirate's Treasure (quest id hunt; server/content/scripts/quests/quest_hunt). Redbeard Frank (Port Sarim pub) wants Karamjan rum.
// Wydin hires you only while wearing a white apron (job needs hunt = 1), so: Frank, apron on, Wydin's job, boat to Karamja.
// On Karamja: Luthas (employment), rum from the Karamja Wines shop, rum into the plantation crate, 10 bananas on it, Luthas pays
// (crate_rum -> 2: the rum rides to Wydin's back room, no customs search since the pack is empty of rum). Boat back, open
// Wydin's back door (apron worn), search the back crate for the rum, rum to Frank for the chest key, Blue Moon Inn chest upstairs
// (3218,3396 level 1) gives the message, Read it, Dig at (2999,3383) in Falador park.
import { phase, type PlanView } from '@conductor/lib/plan';
import { chebyshev } from '@conductor/lib/util';
import { at, buy, F, interactUse, itemOp, locOp, one, talkTo, tile, wear } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { has, lvl, px, pz, ran, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const ID = 'hunt';
const started = (v: PlanView) => questStarted(v, ID);
const mainland = (v: PlanView) => px(v) > 3000 && lvl(v) === 0;
const karamja = (v: PlanView) => px(v) < 2990 && lvl(v) === 0;
const rum = (v: PlanView) => v.inv('Karamjan rum');
const R = F(6);
const gangplank = (name: string, x: number, z: number, when: (v: PlanView) => boolean) =>
    locOp(name, '^Gangplank$', 'Cross', undefined, when, R, { tile: tile(x, z, 1) });

// Banana trees at the Karamja plantation (2x2 locs, five bananas each, then empty for a while).
const TREES = [
    [2912, 3161],
    [2909, 3161],
    [2912, 3158],
    [2909, 3158],
    [2909, 3164],
    [2912, 3164],
] as const;
const treePhase = (x: number, z: number) =>
    locOp(
        `bananas-${x}-${z}`,
        '^Banana Tree$',
        'Search',
        at(2911, 3162, 6),
        v =>
            karamja(v) &&
            ran(v, 'crate-rum') &&
            v.runs('crate-banana') === 0 &&
            v.inv('Banana') < 10 &&
            v.runs(`bananas-${x}-${z}`) < 5,
        F(12),
        { tile: tile(x, z) },
    );

const hasMsg = (v: PlanView) => has(v, 'Pirate message');
const gardenerNear = (v: PlanView) =>
    (v.state.nearbyNpcs ?? []).some(n => /^Gardener$/.test(n.name) && chebyshev(n, { x: 2999, z: 3383 }) <= 10);
const frank = { npc: 'Redbeard Frank', at: at(3053, 3250, 3) };
const luthas = { npc: '^Luthas$', at: at(2939, 3154, 3) };
const CRATE = at(2943, 3152, 2);

export default questPlan(ID, {
    name: 'pirates-treasure',
    description:
        "Pirate's Treasure: Frank, apron + Wydin's job, boat to Karamja, rum and bananas in Luthas's crate, back to Wydin's crate, key, Blue Moon chest, dig in Falador park.",
    // The quest tab and the phases that have run once each, in quest order; the banana and rum fetching is not progress.
    progress: v =>
        [v.quest(ID), ...['apron', 'job', 'luthas', 'pay', 'door', 'read'].map(p => (ran(v, p) ? p : ''))].join('|'),
    phases: [
        ...['', '-b'].flatMap(sfx => [
            phase(
                combat,
                {
                    target: '^Gardener$',
                    skill: 'Strength',
                    allowMaxed: true,
                    food: ['Swordfish'],
                    area: { x: 2999, z: 3383, radius: 10 },
                    maxLevelGap: 10,
                },
                {
                    name: `gardener${sfx}`,
                    when: v => hasMsg(v) && ran(v, 'read') && gardenerNear(v),
                    until: v => !gardenerNear(v),
                    ...R,
                },
            ),
            itemOp(`dig${sfx}`, '^Spade$', 'Dig', v => hasMsg(v) && ran(v, 'read') && !gardenerNear(v), R, {
                at: at(2999, 3383, 1, 0),
            }),
        ]),
        itemOp('read', '^Pirate message$', 'Read', v => has(v, 'Pirate message') && v.runs('read') === 0, R),
        interactUse('chest', '^Chest key$', '^Chest$', at(3219, 3396, 0, 1), v => has(v, 'Chest key'), R, {
            unreachable: true,
        }),
        talkTo('frank-rum', frank, v => started(v) && rum(v) > 0 && mainland(v), R, { choices: ['Ok thanks'] }),
        locOp(
            'take-rum',
            '^Crate$',
            'Search',
            at(3010, 3206, 2),
            v => started(v) && mainland(v) && ran(v, 'crate-rum') && ran(v, 'door') && rum(v) === 0,
            { until: v => rum(v) > 0, ...R },
            { tile: tile(3009, 3207), choices: ['^No'] },
        ),
        locOp(
            'door',
            '^Door$',
            'Open',
            undefined,
            v => started(v) && mainland(v) && ran(v, 'pay') && v.runs('door') === 0,
            R,
            { tile: tile(3012, 3204) },
        ),
        // Boat back from Karamja.
        gangplank('cross-back', 3031, 3217, v => lvl(v) === 1 && px(v) > 3000 && pz(v) < 3300),
        talkTo(
            'sail-back',
            { npc: 'Customs officer', at: at(2956, 3146, 8) },
            v => started(v) && karamja(v) && ran(v, 'pay'),
            R,
            { choices: ['Can I journey', 'Search away', '^Ok'], travels: true },
        ),
        talkTo(
            'pay',
            luthas,
            v => karamja(v) && ran(v, 'crate-banana') && v.inv('Banana') === 0 && v.runs('pay') === 0,
            R,
            { choices: ['Thank you'] },
        ),
        interactUse(
            'crate-banana',
            '^Banana$',
            '^Crate$',
            CRATE,
            v =>
                karamja(v) &&
                has(v, 'Banana') &&
                ran(v, 'crate-rum') &&
                (v.inv('Banana') >= 10 || ran(v, 'crate-banana')),
            { ...R, maxFails: 12 },
        ),
        ...TREES.map(([x, z]) => treePhase(x, z)),
        interactUse(
            'crate-rum',
            '^Karamjan rum$',
            '^Crate$',
            CRATE,
            v => karamja(v) && rum(v) > 0 && ran(v, 'luthas'),
            R,
        ),
        buy(
            'buy-rum',
            'Zambo',
            { x: 2925, z: 3143 },
            one('Karamjan rum'),
            v => karamja(v) && ran(v, 'luthas') && rum(v) === 0 && v.runs('crate-rum') === 0,
            R,
        ),
        talkTo('luthas', luthas, v => started(v) && karamja(v) && v.runs('luthas') === 0, R, {
            choices: ['Could you offer me employment'],
        }),
        // Deck of Karamja after the first sailing.
        gangplank('cross-out', 2956, 3144, v => lvl(v) === 1 && px(v) < 2990),
        talkTo(
            'sail-out',
            { npc: 'Captain Tobias', at: at(3028, 3216, 3) },
            v => started(v) && mainland(v) && ran(v, 'job') && v.runs('luthas') === 0,
            R,
            { choices: ['Yes please'], travels: true },
        ),
        talkTo(
            'job',
            { npc: 'Wydin', at: at(3014, 3204, 3) },
            v => started(v) && mainland(v) && ran(v, 'apron') && v.runs('job') === 0,
            R,
            { choices: ['job'] },
        ),
        wear('apron', ['White apron'], v => started(v) && has(v, 'White apron'), R),
        talkTo('frank-start', frank, v => v.quest(ID) === 'none', R, { choices: ['in search of treasure'] }),
    ],
});
