// Fresh Iron Man, part 2 (speedrun-route.md legs 8-9): Fishing and Cooking 99 at Catherby, banking the tuna
// and swordfish later legs eat.
// Then Magic 66 and the runes for the teleports of parts 3 and 4.
import { blown } from '@conductor/plans/entrana-glass-ironman';
import { bankHp } from '@conductor/lib/food';
import { defineRoute } from '@conductor/lib/route';
import { BUCKET_STOCK, bucketsOwned, GOUTWEED_EATEN, goutweedHp, owned } from '@conductor/plans/lib/ironman';
import { runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { TELEPORT_VISIT } from '@conductor/plans/guild-runes-teleport';
import { kitCoins } from '@conductor/plans/magic-kit';
import { inRoom, kitReady } from '@conductor/plans/magic-paladins';

/** West of this White Wolf Mountain is crossed: nothing walks back over it to Varrock. */
const MOUNTAIN_WEST = 2820;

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
            until: v => v.level('Magic') >= 66 || kitReady(v) || v.x < MOUNTAIN_WEST || v.level('Agility') > 1,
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
            until: v => bucketsOwned(v) >= BUCKET_STOCK || blown(v),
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
            // The staffs are the dearest things held: a death loses runes and fish, and the plan starts again from the bank.
            restartsOnDeath: 1,
            // Not from among the Paladins, whose fight the plan leaves for the bank first.
            // Part 3 begun, the leg was put off: a restart there does not walk back to it, out of a quest or the course.
            until: v => (v.level('Magic') >= 66 && !inRoom(v)) || v.level('Agility') > 1,
            maxTicks: 6_000, // 1,563 alone from the Ardougne bank, about 2,200 with rivals, 2,190 more after a death
        },
        {
            name: 'guild-runes-teleport',
            plan: 'guild-runes-teleport',
            onlySaves: true,
            coins: v => runesCostEmpty(v, TELEPORT_VISIT),
            // part 3 begun: the runes are being cast, and a second visit would walk back for them
            // the door needs 66: a magic leg put off leaves the runes unbought, and every later walk is on foot
            until: v => owned(v, 'Law rune') > 0 || v.level('Agility') > 1 || v.level('Magic') < 66,
            maxTicks: 1_500, // measured 498 from Edgeville
        },
    ],
});
