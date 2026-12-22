// Fresh Iron Man, part 9 (conductor5's body-rc route): law runes, a Body talisman, Plague City for the Ardougne
// Teleport, then the teleport loop to Runecraft 99 (plans/body-runecraft.ts), whose essence also ends Mining. It is last
// because it takes two thirds of the law runes, which the Magic Guild needs the Slayer block to restock.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { owned, runecraftDone as done, runecraftRunes } from '@conductor/plans/lib/ironman';
import { runesMet } from '@conductor/plans/lib/guild-runes';
import { RC_VISIT } from '@conductor/plans/guild-runes-rc';
import { RC_COINS } from '@conductor/plans/knight-coins-rc';
import { plagueKitHeld } from '@conductor/plans/plague-kit';
import { begun } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import travel from '@conductor/tasks/travel';

const SCROLL = 'A magic scroll';
const lawBought = (v: PlanView) => done(v) || owned(v, 'Law rune') >= runecraftRunes(v);

export default defineRoute({
    name: 'ironman-9-runecraft',
    legs: [
        {
            name: 'rc-coins',
            plan: 'knight-coins-rc',
            prep: [
                {
                    name: 'leave-dungeon',
                    task: travel,
                    params: { to: { x: 2657, z: 3285, level: 0 }, tolerance: 4, flee: true },
                    until: v => lawBought(v) || v.z < 6400,
                    maxTicks: 2_000,
                },
            ],
            until: v => lawBought(v) || owned(v, 'Coins') >= RC_COINS,
            maxTicks: 20_000,
        },
        {
            name: 'rc-runes',
            plan: 'guild-runes-rc',
            until: v => done(v) || runesMet(v, RC_VISIT),
            maxTicks: 3_000,
        },
        {
            name: 'body-talisman',
            plan: 'body-talisman',
            until: v => done(v) || owned(v, 'Body talisman') > 0,
            maxTicks: 6_000, // measured 3,159
        },
        {
            name: 'plague-kit',
            plan: 'plague-kit',
            until: v => begun(v, 'elena') || plagueKitHeld(v),
            maxTicks: 4_000,
        },
        {
            name: 'plague-city',
            plan: 'plague-city',
            prep: [
                {
                    name: 'to-east-ardougne',
                    task: travel,
                    params: { to: { x: 2575, z: 3333, level: 0 }, tolerance: 8 },
                    until: v => begun(v, 'elena') || v.within({ x: 2575, z: 3333, radius: 100 }),
                    maxTicks: 2_000,
                },
            ],
            until: v => v.questDone('elena'),
            maxTicks: 8_000, // measured 2,668 with two reruns
        },
        {
            name: 'read-scroll',
            task: interact,
            params: { target: 'item', name: `^${SCROLL}$`, option: 'Read' },
            until: v => v.questDone('elena') && v.inv(SCROLL) === 0,
            maxTicks: 200, // measured 13
        },
        {
            name: 'body-runecraft-99',
            plan: 'body-runecraft',
            until: done,
            maxTicks: 90_000, // 176 ticks a trip measured, about 220 trips
        },
        {
            name: 'mining-99',
            plan: 'iron-varrock-99',
            until: v => v.level('Mining') >= 99,
            maxTicks: 30_000,
        },
    ],
});
