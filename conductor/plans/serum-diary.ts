// Herbi Flax's diary, read to its last page: from then on a Tarromin potion and Ashes make Serum 207 (Herblore 15, 1,250
// XP). It lies on a Shelf in the ruined house at the south of Mort'ton, 115 run ticks from the Nature Spirit's grotto. Goes
// after Nature Spirit, whose first stage opens the way over the swamp. The Afflicted and the Loar shades there (levels 30 to 40)
// leave a bot of more than twice their level alone.
//
// Start save: lib:serum-start (in Mort Myre, Nature Spirit done). The Diary is kept: the Varrock Apothecary gives 8,375 Herblore XP for it once a serum is made (plans/goutweed-potions.ts).
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { FOODS } from '@conductor/lib/food';
import { bankAt, search, upTo, walk } from '@conductor/plans/lib/phases';
import items from '@conductor/tasks/items';
import read from '@conductor/tasks/read';

export const DIARY = 'Diary';
const SHELF = { x: 3481, z: 3279 };
/** The tile south of the shelf. */
const STAND = { x: 3481, z: 3278 };
const MET = ['quest:druidspirit>=1', 'quest:priestperil>=61'];

/** Its last page starts Shades of Mort'ton, which is what the potion asks for. */
export const diaryRead = (v: PlanView) => v.quest('mortton') !== 'none';
const inMortton = (v: PlanView) => v.within({ ...STAND, radius: 3 });

/** What Nature Spirit leaves behind that nothing after it uses, then a fish: a slot for the Diary. */
const junk = (v: PlanView) =>
    ['Washing bowl', 'Mirror', 'Journal', 'Druidic spell', 'A used spell', ...FOODS].find(i => v.inv(i) > 0);

export default definePlan({
    name: 'serum-diary',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description: "Reads Herbi Flax's diary in Mort'ton, which lets the bot make Serum 207 of Tarromin and Ashes",
    requires: { 'Nature Spirit begun (it opens Mort Myre)': v => v.quest('druidspirit') !== 'none' },
    until: diaryRead,
    progress: v => `${v.quest('mortton')}|${v.inv(DIARY)}|${inMortton(v)}`,
    phases: [
        phase(
            read,
            { item: `^${DIARY}$`, lastPage: 'Index of Solution' },
            {
                name: 'read',
                when: v => v.inv(DIARY) > 0,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(items, v => ({ drop: [{ item: `^${junk(v)}$`, count: 1 }] }), {
            name: 'make-room',
            when: v => v.full && junk(v) !== undefined,
        }),
        // Banked unread by a run stopped between the shelf and the last page: the shelf gives no second one.
        bankAt('fetch-diary', undefined, { take: [upTo(DIARY, 1)] }, v => (v.bank(DIARY) ?? 0) > 0),
        search('shelf', '^Shelf$', SHELF, undefined, undefined, v => inMortton(v) && !v.full, {
            obtains: [DIARY],
            onFail: 'retry',
            maxFails: 3,
        }),
        walk(
            'to-mortton',
            STAND,
            v => !inMortton(v),
            { onFail: 'retry', maxFails: 3 },
            {
                tolerance: 1,
                flee: true,
                met: MET,
            },
        ),
    ],
});
