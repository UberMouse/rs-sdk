// Fresh Iron Man, part 2 (legs 8-9): Fishing and Cooking 99 at Catherby, banking the tuna
// and swordfish later legs eat.
// Then Magic 66 and the runes for the teleports of parts 3 and 4.
import { blown } from '@conductor/plans/entrana-glass-ironman';
import { bankHp } from '@conductor/lib/food';
import { defineRoute } from '@conductor/lib/route';
import { BUCKET_STOCK, bucketsOwned, GOUTWEED_EATEN, goutweedHp, owned } from '@conductor/plans/lib/ironman';
import { runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { stowDue } from '@conductor/plans/guild-runes-bows';
import {
    QUEST_LAWS,
    lawTooDear,
    pastTeleportVisit,
    TELEPORT_ERRAND,
    TELEPORT_VISIT,
} from '@conductor/plans/guild-runes-teleport';
import { kitCoins } from '@conductor/plans/magic-kit';
import { inRoom, kitReady } from '@conductor/plans/magic-paladins';

/** West of Taverley, White Wolf Mountain is begun: nothing walks back to Varrock, from Catherby's shore or Entrana either. */
const MOUNTAIN_EAST = 2900;

/** The teleports from here to the visit for the yews' runes (test/route-casts.test.ts). */
export default defineRoute({
    name: 'ironman-2-fishing',
    spells: true,
    legs: [
        // On the way from Al Kharid to Catherby. One round of the shops: with too little to be had the route goes on, and
        // `magic-kit-late` asks again in part 4.
        {
            name: 'magic-kit',
            plan: 'magic-kit',
            coins: kitCoins,
            until: v => v.level('Magic') >= 66 || kitReady(v) || v.x < MOUNTAIN_EAST || v.level('Agility') > 1,
            enough: () => true,
            maxTicks: 1_500, // about 200 with the walk there (computed)
        },
        {
            name: 'harpoon-99',
            plan: 'harpoon-99',
            coins: v => (owned(v, 'Harpoon') > 0 ? 0 : 100),
            // the banked fish feed every leg from Agility on: once it has begun they are being eaten
            until: v =>
                v.level('Fishing') >= 99 &&
                v.level('Cooking') >= 99 &&
                (bankHp(v, GOUTWEED_EATEN) >= goutweedHp(v) || v.level('Agility') > 1),
            maxTicks: 11_000, // about 4,800
        },
        // Arhein's, by the Catherby bank, for entrana-glass in part 4: a long walk from anywhere the bot is later
        {
            name: 'entrana-buckets',
            plan: 'entrana-buckets',
            coins: 100,
            // Agility begun, the shore is behind: entrana-glass, should it come to that, fetches its own
            until: v => bucketsOwned(v) >= BUCKET_STOCK || blown(v) || v.level('Agility') > 1,
            enough: () => true,
            maxTicks: 1_500,
        },
        // Magic 66 this early (the Magic Guild in part 6 takes it too) opens the Guild's Law runes, the only ones the
        // account can buy: the walks of parts 3 and 4 then teleport. Catherby's fish feed it.
        {
            name: 'magic-to-66-blast',
            plan: 'magic-paladins',
            // The Guild's: until Magic 66 guild-runes-teleport counts as done, and the knights of leg 6 would not hear of it.
            coins: v => (v.level('Magic') >= 66 ? 0 : runesCostEmpty(v, TELEPORT_VISIT)),
            // No staff and too few Air runes: put off to `magic-to-66` in part 4, before the yews need Magic 66.
            deadEnds: ['no-cast'],
            standIn: 'magic-to-66',
            // The staffs are the dearest things held: a death loses runes and fish, and the plan starts again from the bank.
            restartsOnDeath: 1,
            // Not from among the Paladins, whose fight the plan leaves for the bank first.
            // Part 3 begun, the leg was put off: a restart there does not walk back to it, out of a quest or the course.
            until: v => (v.level('Magic') >= 66 && !inRoom(v)) || v.level('Agility') > 1,
            maxTicks: 6_000, // 1,563 alone from the Ardougne bank, about 2,200 with rivals, 2,190 more after a death
        },
        {
            name: 'guild-runes-teleport',
            plan: 'guild-runes-bows',
            onlySaves: true,
            // Part 3 begun, none are earned for it: it buys with what there is, as guild-runes-teleport-late (part 4) does.
            coins: v => (v.level('Agility') > 1 ? 0 : runesCostEmpty(v, TELEPORT_VISIT)),
            // Magic 66 made after the course (a restart, a leg put off): due then too, or the quests of parts 3 and 4 are walked
            // on foot: 990 ticks in the public run of 2026-12-23.
            until: v =>
                !stowDue(v) &&
                (owned(v, 'Law rune') >= QUEST_LAWS ||
                    pastTeleportVisit(v) ||
                    (v.level('Agility') > 1 && (owned(v, 'Law rune') > 0 || lawTooDear(v)))),
            // Six waits bring some 40 Law runes to an empty shelf nobody else buys from; on foot the walks up to the Fletching
            // yews' visit are over 3,000 ticks longer (test/route-casts.test.ts: 2,449 for 17 of the 34 casts).
            waitFor: v => owned(v, 'Law rune') >= QUEST_LAWS,
            enough: () => true, // a shelf others emptied for good: the walks are on foot
            // An empty shelf leaves part 4's visit to try again; after the course this one is as late, and the last: else every
            // restart up to part 4 would go there again.
            once: {
                errand: TELEPORT_ERRAND,
                // not while the Natures are still to bank: the errand closed, part 4's leg would not be played to do it
                made: (v, ran) => !stowDue(v) && (owned(v, 'Law rune') > 0 || (ran === true && v.level('Agility') > 1)),
            },
            maxTicks: 1_500, // measured 498 from Edgeville
        },
    ],
});
