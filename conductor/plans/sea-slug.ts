// Sea Slug (server scripts: quests/quest_seaslug/scripts/quest_seaslug.rs2, areas/area_ardougne_east/scripts/{caroline,holgart_ardougne}.rs2,
// areas/area_fishing_platform/scripts/{bailey,kennith,kent,holgart_platform,holgart_island}.rs2; varp seaslugquest 0..11 -> complete).
// Route: Caroline (2716,3302) starts; Holgart (2720,3306) wants swamp paste (the start save holds one), then boats to the platform
// (2782,3273); Kennith (Crates, Shout-across) -> Holgart on the platform sails to Kent's island (2800,3320); Kent; Holgart on the
// island back to the platform; Bailey gives a Torch; broken glass (2765,3278) + damp sticks (2784,3289) = dry sticks, rubbed
// (Firemaking 30, random) to light the torch; the ladder (2784,3286) needs the lit torch; Kennith, kick the Loose panel, Kennith,
// rotate the Crane, Holgart home, Caroline.
// Start save: lib:sea-slug-start.
import {
    all,
    type Cond,
    floor,
    get,
    item,
    mix,
    op,
    open,
    posX,
    posZ,
    questSteps,
    did,
    stage,
    talk,
    tally,
    up,
    who,
} from '@conductor/plans/lib/quest-steps';
import { idCount } from '@conductor/plans/lib/view';

const ID = 'seaslug';
const ard = posX.lt(2745);
const island = posZ.ge(3310);
const plat = all(posX.ge(2745), posX.lt(2795), posZ.lt(3305));
const litTorch = tally(v => idCount(v, 594));
const unlitTorch = tally(v => idCount(v, 596));
/** `prev` has run and `next` has not: the step after `prev`, once. */
const after = (prev: string, next: string): Cond[] => [did(prev).some, did(next).none];

const shout = (name: string, when: Cond[]) =>
    op(name, 'Crates', 'Shout-across', [2764, 3286, 1, 1], when, { retry: 4 });
const caroline = who('Caroline', [2716, 3300, 2]);
const holgartArd = who('Holgart', [2720, 3305, 2]);
const holgartPlat = who('Holgart', [2782, 3277, 2, 0]);
const STEPS = [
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
];

export default questSteps(ID, {
    name: 'sea-slug',
    description:
        'Sea Slug: Caroline, Holgart boat with swamp paste, Kennith, Kent on the island, Bailey torch, glass and sticks lit, ladder, panel, crane, home.',
    dialog: true,
    fails: { retry: 3 },
    // The quest tab and the phases that have run once each, in quest order, and the torch lit.
    flags: { ...Object.fromEntries(STEPS.map(p => [p, did(p).some])), torch: litTorch.some },
    steps: [
        talk('caroline-end', caroline, [ard, did('home').some]),
        stage(
            plat,
            talk('home', holgartPlat, after('crane', 'home'), { p: { travels: true } }),
            op('crane', 'Crane', 'Rotate', [2769, 3290], after('kennith3', 'crane'), { retry: 4 }),
            shout('kennith3', after('panel', 'kennith3')),
            op('panel', 'Loose panel', 'Kick', [2765, 3287], after('kennith2', 'panel'), { retry: 4 }),
            shout('kennith2', after('ladder', 'kennith2')),
            up('ladder', [2784, 3285], [litTorch.some, did('ladder').none], { retry: 4 }),
            item('rub', 'Dry sticks', 'Rub-together', ['Dry sticks', unlitTorch.some, litTorch.none], {
                expect: 'torch lights|smoke momentarily|die out',
                skip: 12,
            }),
        ),
        mix('dry', 'Broken glass', 'Damp sticks', 'Dry sticks', ['Broken glass', 'Damp sticks']),
        stage(
            [plat, did('bailey').some, '!Dry sticks', litTorch.none],
            get('sticks', [2784, 3289, 3], [{ item: 'Damp sticks', count: 1 }], '!Damp sticks', { wait: 50 }),
            get('glass', [2765, 3278, 3], [{ item: 'Broken glass', count: 1 }], ['!Broken glass', did('ladder').none], {
                wait: 50,
            }),
        ),
        talk('bailey', who('Bailey', [2763, 3277, 3]), [plat, ...after('back', 'bailey')]),
        stage(
            island,
            talk('back', who('Holgart', [2799, 3319, 2]), after('kent', 'back'), { p: { travels: true } }),
            talk('kent', who('Kent', [2793, 3320, 2]), did('kent').none),
        ),
        stage(
            plat,
            talk('sail', holgartPlat, after('kennith1', 'sail'), { p: { travels: true } }),
            up('up1', [2784, 3285], [floor(0), ...after('holgart2', 'kennith1')], { retry: 4 }),
            open('door', 'Door', [2765, 3284, 1, 1], [floor(1), ...after('up1', 'door'), did('kennith1').none], {
                skip: 3,
            }),
            shout('kennith1', after('holgart2', 'kennith1')),
        ),
        stage(
            ard,
            talk('holgart2', holgartArd, [...after('holgart1', 'holgart2'), 'Swamp paste'], {
                ch: ['lets do it'],
                p: { travels: true },
            }),
            talk('holgart1', holgartArd, after('caroline', 'holgart1')),
            talk('caroline', caroline, did('caroline').none, { ch: ['I suppose so'] }),
        ),
    ],
});
