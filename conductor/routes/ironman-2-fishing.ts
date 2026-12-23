// Fresh Iron Man, part 2 (speedrun-route.md legs 8-9): Fishing and Cooking 99 at Catherby, banking the tuna
// and swordfish later legs eat.
// Then Magic 66 and the runes for the teleports of parts 3 and 4.
import { blown } from '@conductor/plans/entrana-glass-ironman';
import { bankHp, FOODS, KEBAB, packFish } from '@conductor/lib/food';
import { defineRoute } from '@conductor/lib/route';
import type { PlanView } from '@conductor/lib/plan';
import { BUCKET_STOCK, bucketsOwned, GOUTWEED_EATEN, goutweedHp, owned } from '@conductor/plans/lib/ironman';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { TELEPORT_VISIT } from '@conductor/plans/guild-runes-teleport';
import { MAGIC_COINS } from '@conductor/plans/magic-blast-giants';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';
import { TROUT } from '@conductor/plans/lib/named';

/**
 * Fish for the walk to Varrock over White Wolf Mountain at about 31 Hitpoints and Defence 1. At combat 70 the level-38
 * white wolves (at most 4 a hit) and the Big Wolf (at most 7) hunt the bot; the most recorded is 16 HP in 4 hits, which
 * stopped a bot without food (learnings/hazards.md). Six Swordfish heal 84, six Salmon 54.
 */
const CROSSING_FISH = 6;
/** Not the Trout, which Death Plateau takes. */
const CROSSING_KINDS = FOODS.filter(f => f !== TROUT && f !== KEBAB);
const holdsStaff = (v: PlanView) => v.held('Staff of air') > 0 || v.held('Staff of fire') > 0;
const CROSSING_KEPT: string[] = ['Coins', ...TELEPORT_KIT, ...FOODS];
/** East of this the mountain has begun: a restart goes on over it. */
const MOUNTAIN_WEST = 2820;

export default defineRoute({
    name: 'ironman-2-fishing',
    spells: true,
    legs: [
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
        // account can buy: the walks of parts 3 and 4 then teleport.
        {
            name: 'magic-to-66-blast',
            plan: 'magic-blast-giants',
            // with a staff held part of it is paid
            coins: v => (v.level('Magic') >= 66 || holdsStaff(v) ? 0 : MAGIC_COINS),
            prep: [
                {
                    name: 'magic-coins',
                    plan: 'knight-coins-magic',
                    until: v => v.level('Magic') >= 66 || holdsStaff(v) || owned(v, 'Coins') >= MAGIC_COINS,
                    maxTicks: 5_000,
                },
                {
                    name: 'crossing-fish',
                    task: bank,
                    params: {
                        depositAllExcept: CROSSING_KEPT,
                        withdraw: CROSSING_KINDS.map(item => ({
                            item,
                            count: CROSSING_FISH,
                            upTo: true,
                            fillTo: { items: [...FOODS], count: CROSSING_FISH },
                        })),
                    },
                    until: v =>
                        v.level('Magic') >= 66 ||
                        holdsStaff(v) ||
                        v.x > MOUNTAIN_WEST ||
                        // only once nothing else is held: met halfway through a deposit, it would stop the bank run there
                        (v.state.inventory.every(i => CROSSING_KEPT.includes(i.name)) &&
                            (packFish(v) >= CROSSING_FISH || CROSSING_KINDS.every(f => v.bank(f) === 0))),
                    maxTicks: 800,
                },
                // the plan's own walk to Varrock goes by Lumbridge: get there directly first
                {
                    name: 'to-varrock-east',
                    task: travel,
                    params: { to: { x: 3254, z: 3420, level: 0 }, tolerance: 3 },
                    until: v => v.level('Magic') >= 66 || holdsStaff(v) || v.within({ x: 3254, z: 3420, radius: 20 }),
                    maxTicks: 1_500,
                },
            ],
            // The rare runes and Zaff's shelf are what other players leave; with none to be had the leg is put off to
            // `magic-to-66` in part 4, before the yews need Magic 66.
            deadEnds: ['runes-short'],
            // Not from among the giants; a distance, as later legs are underground too.
            // Part 3 begun, the leg was put off: a restart there does not walk back to it, out of a quest or the course.
            until: v =>
                (v.level('Magic') >= 66 && !v.within({ x: 3107, z: 9834, radius: 40 })) || v.level('Agility') > 1,
            maxTicks: 14_000, // from Magic 1 about 2,400 with Death runes, 3,200 on Mind alone, 3,000 more of waiting
        },
        {
            name: 'guild-runes-teleport',
            plan: 'guild-runes-teleport',
            coins: v => runesCostEmpty(v, TELEPORT_VISIT),
            // part 3 begun: the runes are being cast, and a second visit would walk back for them
            // the door needs 66: a magic leg put off leaves the runes unbought, and every later walk is on foot
            until: v => owned(v, 'Law rune') > 0 || v.level('Agility') > 1 || v.level('Magic') < 66,
            maxTicks: 1_500, // measured 498 from Edgeville
        },
    ],
});
