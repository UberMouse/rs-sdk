// Sea Slug (server scripts: quests/quest_seaslug/scripts/quest_seaslug.rs2, areas/area_ardougne_east/scripts/{caroline,holgart_ardougne}.rs2,
// areas/area_fishing_platform/scripts/{bailey,kennith,kent,holgart_platform,holgart_island}.rs2; varp seaslugquest 0..11 -> complete).
// Route: Caroline (2716,3302) starts; Holgart (2720,3306) wants swamp paste (the start save holds one), then boats to the platform
// (2782,3273); Kennith (Crates, Shout-across) -> Holgart on the platform sails to Kent's island (2800,3320); Kent; Holgart on the
// island back to the platform; Bailey gives a Torch; broken glass (2765,3278) + damp sticks (2784,3289) = dry sticks, rubbed
// (Firemaking 30, random) to light the torch; the ladder (2784,3286) needs the lit torch; Kennith, kick the Loose panel, Kennith,
// rotate the Crane, Holgart home, Caroline.
// Start save: lib:sea-slug-start.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, combine, dialog, F, itemOp, ladderUp, locOp, openLoc, talkTo } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, has, idCount, lvl, px, pz, ran } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'seaslug';
const ard = (v: PlanView) => px(v) < 2745;
const island = (v: PlanView) => pz(v) >= 3310;
const plat = (v: PlanView) => px(v) >= 2745 && px(v) < 2795 && pz(v) < 3305;
const litTorch = (v: PlanView) => idCount(v, 594);
const unlitTorch = (v: PlanView) => idCount(v, 596);
const M3 = { maxFails: 3 };
const M4 = { maxFails: 4 };

const shout = (name: string, when: (v: PlanView) => boolean) =>
    locOp(name, '^Crates$', '^Shout-across$', at(2764, 3286, 1, 1), when, M4);
const caroline = { npc: '^Caroline$', at: at(2716, 3300, 2) };
const holgartArd = { npc: '^Holgart$', at: at(2720, 3305, 2) };
const holgartPlat = { npc: '^Holgart$', at: at(2782, 3277, 2, 0) };

export default questPlan(ID, {
    name: 'sea-slug',
    description:
        'Sea Slug: Caroline, Holgart boat with swamp paste, Kennith, Kent on the island, Bailey torch, glass and sticks lit, ladder, panel, crane, home.',
    // The quest tab and the phases that have run once each, in quest order, and the torch lit.
    progress: v =>
        [
            v.quest(ID),
            ...[
                'caroline',
                'holgart1',
                'holgart2',
                'kennith1',
                'sail',
                'kent',
                'back',
                'bailey',
                'ladder',
                'kennith2',
                'panel',
                'kennith3',
                'crane',
                'home',
            ].map(p => (ran(v, p) ? p : '')),
            litTorch(v) > 0 ? 'torch' : '',
        ].join('|'),
    phases: [
        dialog('dialog', v => dialogOpen(v), { onFail: 'continue' }),
        talkTo('caroline-end', caroline, v => ard(v) && ran(v, 'home'), M3),
        talkTo('home', holgartPlat, v => plat(v) && ran(v, 'crane') && !ran(v, 'home'), M3, { travels: true }),
        locOp(
            'crane',
            '^Crane$',
            '^Rotate$',
            at(2769, 3290),
            v => plat(v) && ran(v, 'kennith3') && !ran(v, 'crane'),
            M4,
        ),
        shout('kennith3', v => plat(v) && ran(v, 'panel') && !ran(v, 'kennith3')),
        locOp(
            'panel',
            '^Loose panel$',
            '^Kick$',
            at(2765, 3287),
            v => plat(v) && ran(v, 'kennith2') && !ran(v, 'panel'),
            M4,
        ),
        shout('kennith2', v => plat(v) && ran(v, 'ladder') && !ran(v, 'kennith2')),
        ladderUp('ladder', at(2784, 3285), v => plat(v) && litTorch(v) > 0 && !ran(v, 'ladder'), M4),
        itemOp(
            'rub',
            '^Dry sticks$',
            '^Rub-together$',
            v => plat(v) && has(v, 'Dry sticks') && unlitTorch(v) > 0 && litTorch(v) === 0,
            F(12),
            { expect: 'torch lights|smoke momentarily|die out' },
        ),
        combine(
            'dry',
            { use: '^Broken glass$', on: '^Damp sticks$', product: '^Dry sticks$' },
            v => has(v, 'Broken glass') && has(v, 'Damp sticks'),
            M3,
        ),
        phase(
            pickup,
            { area: { x: 2784, z: 3289, radius: 3 }, items: [{ item: 'Damp sticks', count: 1 }], maxWaitTicks: 50 },
            {
                name: 'sticks',
                when: v =>
                    plat(v) &&
                    ran(v, 'bailey') &&
                    v.inv('Damp sticks') === 0 &&
                    v.inv('Dry sticks') === 0 &&
                    litTorch(v) === 0,
                ...M3,
            },
        ),
        phase(
            pickup,
            { area: { x: 2765, z: 3278, radius: 3 }, items: [{ item: 'Broken glass', count: 1 }], maxWaitTicks: 50 },
            {
                name: 'glass',
                when: v =>
                    plat(v) &&
                    ran(v, 'bailey') &&
                    v.inv('Broken glass') === 0 &&
                    v.inv('Dry sticks') === 0 &&
                    litTorch(v) === 0 &&
                    !ran(v, 'ladder'),
                ...M3,
            },
        ),
        talkTo(
            'bailey',
            { npc: '^Bailey$', at: at(2763, 3277, 3) },
            v => plat(v) && ran(v, 'back') && !ran(v, 'bailey'),
            M3,
        ),
        talkTo(
            'back',
            { npc: '^Holgart$', at: at(2799, 3319, 2) },
            v => island(v) && ran(v, 'kent') && !ran(v, 'back'),
            M3,
            { travels: true },
        ),
        talkTo('kent', { npc: '^Kent$', at: at(2793, 3320, 2) }, v => island(v) && !ran(v, 'kent'), M3),
        talkTo('sail', holgartPlat, v => plat(v) && ran(v, 'kennith1') && !ran(v, 'sail'), M3, { travels: true }),
        ladderUp('up1', at(2784, 3285), v => plat(v) && lvl(v) === 0 && ran(v, 'holgart2') && !ran(v, 'kennith1'), M4),
        openLoc(
            'door',
            '^Door$',
            at(2765, 3284, 1, 1),
            v => plat(v) && lvl(v) === 1 && ran(v, 'up1') && !ran(v, 'door') && !ran(v, 'kennith1'),
            F(3),
        ),
        shout('kennith1', v => plat(v) && ran(v, 'holgart2') && !ran(v, 'kennith1')),
        talkTo(
            'holgart2',
            holgartArd,
            v => ard(v) && ran(v, 'holgart1') && !ran(v, 'holgart2') && has(v, 'Swamp paste'),
            M3,
            { choices: ['lets do it'], travels: true },
        ),
        talkTo('holgart1', holgartArd, v => ard(v) && ran(v, 'caroline') && !ran(v, 'holgart1'), M3),
        talkTo('caroline', caroline, v => ard(v) && !ran(v, 'caroline'), M3, { choices: ['I suppose so'] }),
    ],
});
