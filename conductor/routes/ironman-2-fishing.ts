// Fresh Iron Man, part 2 (speedrun-route.md legs 8-9): Fishing and Cooking 99 at Catherby, banking the sharks and
// swordfish later legs eat.
// Then Magic 66 and the runes for the teleports of parts 3 and 4.
import { blown } from '@conductor/plans/entrana-glass-ironman';
import { defineRoute } from '@conductor/lib/route';
import { BUCKET_STOCK, bucketsOwned, owned } from '@conductor/plans/lib/ironman';
import { MAGIC_COINS } from '@conductor/plans/magic-blast-giants';
import travel from '@conductor/tasks/travel';

/** Of the 104 a run banked by Cooking 85: Agility's 24, and the quests' and the Magic leg's withdrawals after it. */
const SWORDFISH = 80;

export default defineRoute({
    name: 'ironman-2-fishing',
    legs: [
        {
            name: 'catherby-swordfish',
            plan: 'catherby-swordfish',
            // fly-85 may end at both levels: the Swordfish are asked for too, as Agility's laps start with 20 and Merlin's
            // Crystal with 8. Eaten from Agility on.
            until: v =>
                v.level('Fishing') >= 80 &&
                v.level('Cooking') >= 85 &&
                (owned(v, 'Swordfish') >= SWORDFISH || v.level('Agility') > 1),
            maxTicks: 13_000,
        },
        {
            name: 'catherby-shark',
            plan: 'catherby-shark-fallback',
            until: v => v.level('Fishing') >= 99 && v.level('Cooking') >= 99,
            maxTicks: 6_500,
        },
        // Arhein's, by the Catherby bank, for entrana-glass in part 4: a long walk from anywhere the bot is later
        {
            name: 'entrana-buckets',
            plan: 'entrana-buckets',
            until: v => bucketsOwned(v) >= BUCKET_STOCK || blown(v),
            maxTicks: 1_500,
        },
        // Magic 66 this early (the Magic Guild in part 6 takes it too) opens the Guild's Law runes, the only ones the
        // account can buy: the walks of parts 3 and 4 then teleport.
        {
            name: 'magic-to-66-blast',
            plan: 'magic-blast-giants',
            prep: [
                {
                    name: 'magic-coins',
                    plan: 'knight-coins-magic',
                    until: v =>
                        v.level('Magic') >= 66 || v.held('Staff of air') > 0 || owned(v, 'Coins') >= MAGIC_COINS,
                    maxTicks: 5_000,
                },
                // the plan's own walk to Varrock goes by Lumbridge: get there directly first
                {
                    name: 'to-varrock-east',
                    task: travel,
                    params: { to: { x: 3254, z: 3420, level: 0 }, tolerance: 3 },
                    until: v =>
                        v.level('Magic') >= 66 ||
                        v.held('Staff of air') > 0 ||
                        v.within({ x: 3254, z: 3420, radius: 20 }),
                    maxTicks: 1_500,
                },
            ],
            // Not from among the giants; a distance, as later legs are underground too.
            until: v => v.level('Magic') >= 66 && !v.within({ x: 3107, z: 9834, radius: 40 }),
            maxTicks: 8_000, // from Magic 1: 1,000 striking, 900 blasting, the walks and banks
        },
        {
            name: 'guild-runes-teleport',
            plan: 'guild-runes-teleport',
            // part 3 begun: the runes are being cast, and a second visit would walk back for them
            until: v => owned(v, 'Law rune') > 0 || v.level('Agility') > 1,
            maxTicks: 1_500, // measured 498 from Edgeville
        },
    ],
});
